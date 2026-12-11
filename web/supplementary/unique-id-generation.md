# Unique ID Generation

Almost every design needs identifiers: paste short links, tweet ids, order numbers. On a single database an auto-incrementing primary key is enough. Once data is [sharded](#sharding) or [federated](#federation), each database would generate its own `1, 2, 3 …` and ids collide. The primer lists "Design a random ID generation system" among its [additional questions](#additional-system-design-interview-questions) and links to Twitter's Snowflake; this lesson covers the options and their trade-offs.

## What do we need from an ID?

Clarify these requirements before choosing a scheme:

* **Uniqueness** across every server, forever.
* **Size:** 64-bit integers fit in a `BIGINT` column and index compactly; 128-bit UUIDs are twice as large.
* **Ordering:** are ids roughly sortable by creation time? Time-ordered ids keep B-tree inserts at the "right edge" of the index and allow cheap "newest first" queries.
* **Coordination:** can each server generate ids on its own, or does every id require a network call?
* **Throughput** per server and in total.
* **Predictability:** sequential ids reveal volume and are easy to enumerate (`/orders/1001`, `/orders/1002`, …).

## The main approaches

### Single database counter

`AUTO_INCREMENT` / sequences. Simple and compact, but the database becomes a bottleneck and a single point of failure, and the ids leak how many records exist.

### Multiple counters with offsets ("ticket servers")

Run two or more dedicated id databases, each with a different starting offset and the same increment: server A issues `1, 3, 5, …`, server B issues `2, 4, 6, …`. Flickr described this approach. It removes the single point of failure but ids are no longer strictly ordered, and adding a server means changing the increment everywhere.

### Range (block) allocation

A central service hands out blocks of ids (for example 1,000 at a time). Each application server issues ids from its block locally and asks for a new block when it runs out. This reduces coordination to one call per block. If a server crashes, the unused part of its block is simply skipped, so ids have gaps.

### UUID version 4

122 random bits in a 128-bit value. No coordination at all and collisions are vanishingly unlikely. But random ids scatter inserts across a B-tree index (more page splits and poorer cache locality — see [Storage engines and indexes](supp:storage-engines-and-indexes)) and they are not sortable.

### UUID version 7 and ULID

Both put a **millisecond timestamp in the most significant bits** followed by random bits, so ids sort roughly by creation time and index inserts land near the right edge of the index (ids created within the same millisecond are ordered randomly unless the generator adds a counter):

* **UUIDv7** (standardized in RFC 9562, 2024): 48-bit Unix millisecond timestamp, 4 version bits and 2 variant bits, leaving 74 bits of random data (or an optional counter), still 128 bits wide.
* **ULID**: 48-bit timestamp + 80 random bits, written as 26 characters of Crockford base32.

### Snowflake (64-bit, time-ordered)

Twitter's Snowflake packs an id into a signed 64-bit integer:

```text
 0 | 41 bits: milliseconds since a custom epoch | 10 bits: worker id | 12 bits: sequence
 └ sign bit (always 0)
```

* 41 bits of milliseconds last about 69 years from the chosen epoch.
* 10 bits identify up to 1,024 generator processes.
* 12 bits allow 4,096 ids per millisecond per worker (about 4 million per second).

Ids from one worker increase monotonically; ids from different workers are *roughly* time-ordered ("k-sorted"). No network call is needed per id.

```python
import threading
import time


class Snowflake:
    WORKER_BITS = 10
    SEQUENCE_BITS = 12
    MAX_WORKER = (1 << WORKER_BITS) - 1
    MAX_SEQUENCE = (1 << SEQUENCE_BITS) - 1

    def __init__(self, worker_id, epoch_ms=1_704_067_200_000):  # 2024-01-01T00:00:00Z
        if not 0 <= worker_id <= self.MAX_WORKER:
            raise ValueError("worker_id out of range")
        self.worker_id = worker_id
        self.epoch_ms = epoch_ms
        self.last_ms = -1
        self.sequence = 0
        self.lock = threading.Lock()

    @staticmethod
    def _now_ms():
        return int(time.time() * 1000)

    def next_id(self):
        with self.lock:
            now = self._now_ms()
            if now < self.last_ms:
                raise RuntimeError("clock moved backwards; refusing to generate ids")
            if now == self.last_ms:
                self.sequence = (self.sequence + 1) & self.MAX_SEQUENCE
                if self.sequence == 0:            # 4,096 ids already issued this millisecond
                    while now <= self.last_ms:    # wait for the next millisecond
                        now = self._now_ms()
            else:
                self.sequence = 0
            self.last_ms = now
            return ((now - self.epoch_ms) << (self.WORKER_BITS + self.SEQUENCE_BITS)) \
                | (self.worker_id << self.SEQUENCE_BITS) | self.sequence
```

Two operational details matter:

* **Worker ids must be unique.** Assign them from configuration or lease them from a coordination service such as ZooKeeper or etcd.
* **Clocks can move backwards** (for example after an NTP correction). The generator above raises an error instead of issuing ids until the clock has caught up with the last timestamp it used; issuing ids anyway could create duplicates.

## Comparison

| Approach | Size | Time-ordered | Coordination per id | Main drawback |
|---|---|---|---|---|
| Single DB sequence | 64 bit | Yes | Yes (database) | Bottleneck, single point of failure |
| Ticket servers with offsets | 64 bit | Loosely | Yes (one of N servers) | Hard to add servers |
| Block allocation | 64 bit | Loosely | Once per block | Gaps after crashes |
| UUIDv4 | 128 bit | No | None | Index locality, size |
| UUIDv7 / ULID | 128 bit | Yes (ms) | None | Size |
| Snowflake | 64 bit | Yes (k-sorted) | None (after worker id assignment) | Clock and worker-id management |

## Short codes for URL shorteners

The [Pastebin / Bit.ly solution](primer:solutions/system_design/pastebin/README.md) needs a short, URL-safe code rather than a large integer. Two common options:

* **Encode a unique integer** (from any scheme above) in base62 (`0-9a-zA-Z`). Seven base62 characters give 62⁷ ≈ 3.5 trillion codes.
* **Hash some input and keep a prefix**: the primer's solution takes the MD5 hash of the user's IP address plus a timestamp, base62-encodes it and keeps the first 7 characters. Because a prefix can collide, check the database before using a code and retry with different input if it is taken.

Because sequential codes are easy to enumerate, never treat an id as a secret: private resources still need [authorization](supp:authentication-and-authorization).

## Using it in an interview

State the requirements (64-bit? sortable? throughput?), pick Snowflake-style ids for high-volume, time-ordered entities such as tweets or messages, UUIDv7 when 128 bits are acceptable and you want zero coordination, and mention clock-skew handling and worker-id assignment.

## Source(s) and further reading

* [Announcing Snowflake (archived copy)](https://web.archive.org/web/20170325173707/https://blog.twitter.com/2010/announcing-snowflake) — linked from the primer's additional questions
* [twitter-archive/snowflake on GitHub (snowflake-2010 tag)](https://github.com/twitter-archive/snowflake/tree/snowflake-2010) — the README describes the 41/10/12-bit layout (linked from the primer as `twitter/snowflake`)
* [Ticket servers: distributed unique primary keys on the cheap (Flickr)](https://code.flickr.net/2010/02/08/ticket-servers-distributed-unique-primary-keys-on-the-cheap/)
* [RFC 9562: Universally Unique IDentifiers (UUIDs), including UUIDv7](https://www.rfc-editor.org/rfc/rfc9562)
* [ULID specification](https://github.com/ulid/spec)
