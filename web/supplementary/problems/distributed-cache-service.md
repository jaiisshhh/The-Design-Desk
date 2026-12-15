# Design a Distributed Cache Service

*Most designs say "put Redis in front of the database" and move on. Here you build that box: a Redis- or Memcached-like cache service shared by many teams. It must answer in well under a millisecond, hold terabytes in RAM across hundreds of nodes, survive node failures, expire keys on time, and stop one tenant from hurting the others. How applications should *use* a cache (cache-aside, invalidation, stampedes) is covered in [Distributed Caching](supp:topics/distributed-caching) and [Cache Eviction, Stampedes and Hot Keys](supp:cache-eviction-and-failures); the primer's [query cache](primer:solutions/system_design/query_cache/README.md) is one application's cache. This problem designs the service underneath.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Client** gets, sets and deletes binary values by key, with an optional TTL per key
* **Service** evicts keys when a node reaches its memory limit, using an approximate LRU policy
* **Service** spreads keys across many nodes and lets clients find the owner of any key in one hop
* **Service** replicates each partition and fails over automatically when a primary dies
* **Service** survives hot keys that receive a large share of all reads
* **Tenant** can choose persistence (none, snapshots or an append-only log) so a restart does not start empty
* **Operator** gives each tenant a memory quota and a request-rate limit

#### Out of scope

* Rich data types (lists, sorted sets, streams) and server-side scripts; we store opaque byte strings
* Transactions across keys, and strong consistency (replication is asynchronous)
* Cross-region replication (one region with three availability zones)
* How applications keep the cache consistent with their database (see [the caching lesson](supp:topics/distributed-caching#keeping-the-cache-consistent-with-the-database))

### Constraints and assumptions

#### State assumptions

* One shared platform in one region with 3 availability zones (AZs)
* **5 billion** live items: average value 1,000 bytes, key 50 bytes, about 70 bytes of per-item metadata (hash bucket pointer, LRU clock, expiry, sizes), so ~1,120 bytes per item
* **20 million** operations per second at peak, 90% reads; the daily average is half the peak
* Average TTL **1 hour**
* p99 latency under **1 ms** for a client in the same AZ; 99.99% availability
* Planning figures for one node (assumptions, to be benchmarked): a 64 GB machine with a **48 GB** memory limit for data (the rest is reserved for fork copy-on-write, replication buffers and allocator fragmentation), filled to at most **44 GB** of live data, serving about **200,000 operations per second**, with a 10 Gbit/s network card
* About 50,000 client processes across all tenants

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Data: 5 billion × 1,120 bytes = 5.6 × 10¹² bytes = **5.6 TB** of live data
* Primaries needed for memory: 5.6 TB / 44 GB ≈ 127, so **128 primaries** (about 43.75 GB each)
* Primaries needed for throughput: 20 million / 200,000 = 100. Memory, not CPU, decides the size
* Per primary at peak: 20 million / 128 ≈ **156,000 operations per second**, so peak is planned at about 80% of the 200,000 benchmark figure, leaving headroom for uneven slots and failover
* With one replica per primary in a different AZ: **256 nodes**, 256 × 64 GB ≈ 16.4 TB of RAM for 11.2 TB of copies
* Network
    * Reads: 18 million/s × ~1 KB ≈ 18 GB/s; writes: 2 million/s × 1.1 KB ≈ 2.2 GB/s
    * About 20 GB/s ≈ 160 Gbit/s in total, or 1.25 Gbit/s per primary, plus a 2.2 GB/s / 128 ≈ 17 MB/s replication stream each. A 10 Gbit/s card leaves roughly 8× headroom for uneven slots and hot keys
* Expiry: with a 1-hour average TTL, 5 billion / 3,600 s ≈ **1.4 million keys expire per second** (assuming every item carries a TTL and expires before it is evicted), about 10,900 per primary: a continuous background workload
* Append-only log for persistent tenants: 17 MB/s per shard ≈ 1.5 TB per shard per day if never compacted, against 44 GB of live data, so periodic log rewriting is mandatory
* Connections: if all 50,000 clients connect to all 128 primaries, that is 6.4 million connections, about 50,000 per node: too many without pooling or a proxy tier (Step 4)

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Distributed cache service: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "App + cache client", "x": 0, "y": 3 },
    { "id": "cm", "type": "service", "label": "Cluster Manager", "x": 2, "y": 0 },
    { "id": "cfg", "type": "nosql", "label": "Config Store (etcd)", "x": 4, "y": 0 },
    { "id": "s1", "type": "cache", "label": "Shard 1 primary", "x": 4, "y": 2 },
    { "id": "s2", "type": "cache", "label": "Shard 2 primary", "x": 4, "y": 4 },
    { "id": "s3", "type": "cache", "label": "Shard 128 primary", "x": 4, "y": 6 },
    { "id": "rep", "type": "cache", "label": "Replicas (other AZ)", "x": 7, "y": 4 },
    { "id": "disk", "type": "object-store", "label": "Snapshots + logs", "x": 9, "y": 4 }
  ],
  "edges": [
    { "from": "client", "to": "cm", "label": "fetch slot map" },
    { "from": "cm", "to": "cfg", "label": "map + epoch" },
    { "from": "client", "to": "s1", "label": "GET/SET by slot" },
    { "from": "client", "to": "s2" },
    { "from": "client", "to": "s3" },
    { "from": "cm", "to": "s1", "label": "health, promote" },
    { "from": "s1", "to": "rep", "label": "async stream" },
    { "from": "s2", "to": "rep" },
    { "from": "s3", "to": "rep" },
    { "from": "rep", "to": "disk", "label": "persist" }
  ]
}
```

* The key space is split into **16,384 hash slots** (`CRC16(key) mod 16384`, the Redis Cluster scheme). Each slot belongs to one **shard**: a primary plus one replica in another AZ.
* The **Cluster Manager** owns the **cluster map** (slot → shard → node addresses) and stores it, with a version number called the **epoch**, in a small strongly consistent config store such as etcd. It also runs failure detection and failover.
* A **smart client library** caches the map, hashes each key to its slot and talks directly to the owner: one network hop.
* **Cache nodes** hold their slots' items in RAM, enforce a memory limit with approximate LRU eviction, expire keys, stream writes to their replica, and optionally persist to local disk with copies in object storage.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Client gets, sets and deletes keys on one node

A simple binary protocol over persistent, pipelined TCP connections:

```text
SET <key> <value> [TTL <seconds>]   → OK | ERR quota_exceeded | MOVED <slot> <addr>
GET <key>                           → <value> | NIL | MOVED <slot> <addr>
DEL <key>                           → 1 | 0
MGET <k1> <k2> ...                  → values (all keys must be in the same slot)
```

Inside a node:

**Hash table.** A chained hash table maps key → item. Growing it in one step would stall the node for seconds, so (like Redis's dictionary) it **rehashes incrementally**: old and new tables coexist, a few buckets move on every operation, and lookups check both. Each item stores the key, the value, an absolute expiry, a 24-bit access clock, flags and the tenant id: the ~70 bytes of metadata from Step 1, which is why tiny values are expensive.

**Exact vs approximate LRU.** Exact LRU threads a doubly linked list through all items (16 bytes of pointers × 5 billion = 80 GB cluster-wide) and moves an item on every read, serializing readers on the list. Redis instead keeps an access clock per item and, to evict, **samples a few keys** (`maxmemory-samples`, default 5) and evicts the oldest, keeping a pool of good candidates; its documentation shows this comes close to true LRU. LFU uses the same sampling with a decaying frequency counter ([eviction policies](supp:cache-eviction-and-failures#eviction-policies)).

**Memory accounting and slab allocation.** The node counts every byte it allocates (items and connection buffers) and evicts when the count reaches the limit. With a general-purpose allocator such as jemalloc, freed memory can stay fragmented, so real memory exceeds the count; track the ratio and keep the Step 1 reserve. Memcached's **slab allocator** carves memory into 1 MB pages, each assigned to a **size class** whose fixed-size chunks grow geometrically (for example ×1.25). Allocation is O(1) and fragmentation is bounded, at the cost of slack inside chunks and **calcification**: when value sizes shift, pages stuck in the old class cannot serve the new sizes, so pages must be moved between classes in the background (newer Memcached versions do this). Each class keeps its own LRU. We use size classes with background page rebalancing.

The core node logic (lazy expiry on reads, LRU eviction under a byte budget, sampled active expiry):

```python
import random
from collections import OrderedDict


class LRUTTLCache:
    """Hash table in LRU order with a byte budget and per-key TTLs.
    `clock` returns seconds; tests inject a fake clock so nothing sleeps."""

    OVERHEAD = 64  # assumed per-entry metadata bytes

    def __init__(self, max_bytes, clock):
        self.max_bytes, self.clock, self.used = max_bytes, clock, 0
        self.items = OrderedDict()  # key -> (value, expires_at | None), LRU first
        self.volatile = set()       # keys with a TTL, sampled by active expiry

    def _size(self, key, value):
        return len(key) + len(value) + self.OVERHEAD

    def _remove(self, key):
        value, _ = self.items.pop(key)
        self.volatile.discard(key)
        self.used -= self._size(key, value)

    def _expired(self, key):
        expires_at = self.items[key][1]
        return expires_at is not None and expires_at <= self.clock()

    def get(self, key):
        if key not in self.items:
            return None
        if self._expired(key):           # lazy expiry on access
            self._remove(key)
            return None
        self.items.move_to_end(key)      # most recently used
        return self.items[key][0]

    def set(self, key, value, ttl=None):
        size = self._size(key, value)
        if size > self.max_bytes:
            raise ValueError("value larger than the cache")
        if key in self.items:
            self._remove(key)
        while self.used + size > self.max_bytes:
            self._remove(next(iter(self.items)))   # evict least recently used
        self.items[key] = (value, None if ttl is None else self.clock() + ttl)
        self.used += size
        if ttl is not None:
            self.volatile.add(key)

    def active_expire(self, sample=20, threshold=0.25, max_rounds=16, rng=random):
        """Delete expired keys from random samples; go on while > threshold were dead."""
        removed = 0
        for _ in range(max_rounds):
            if not self.volatile:
                break
            keys = rng.sample(sorted(self.volatile), min(sample, len(self.volatile)))
            dead = [k for k in keys if self._expired(k)]
            for k in dead:
                self._remove(k)
            removed += len(dead)
            if len(dead) <= threshold * len(keys):
                break
        return removed


if __name__ == "__main__":
    now = [1000.0]
    c = LRUTTLCache(max_bytes=3 * (1 + 3 + 64), clock=lambda: now[0])  # fits 3 entries
    c.set("a", b"AAA"); c.set("b", b"BBB"); c.set("c", b"CCC")
    assert c.get("a") == b"AAA"                # "a" becomes most recently used
    c.set("d", b"DDD")                         # evicts "b", the LRU entry
    assert c.get("b") is None and c.get("a") == b"AAA" and c.used <= c.max_bytes
    c.set("t", b"TTT", ttl=10)                 # evicts "c"
    now[0] += 9.9
    assert c.get("t") == b"TTT"
    now[0] += 0.2
    assert c.get("t") is None and "t" not in c.volatile   # lazily expired

    big = LRUTTLCache(max_bytes=10**7, clock=lambda: now[0])
    for i in range(1000):
        big.set(f"k{i}", b"v", ttl=5 if i % 2 else None)  # 500 keys with a TTL
    now[0] += 6
    assert big.active_expire(max_rounds=100, rng=random.Random(7)) == 500
    assert len(big.items) == 500 and not big.volatile
    big.set("k0", b"longer", ttl=1); big.set("k0", b"v")    # overwrite drops the TTL
    assert "k0" not in big.volatile
    assert big.used == sum(big._size(k, v) for k, (v, _) in big.items.items())
    print("all assertions passed")
```

The `OrderedDict` gives exact LRU for clarity; a production node replaces `move_to_end` with an access-clock update and sampled eviction.

### Use case: Service expires keys on time

Expiry is stored as an **absolute timestamp**, so a node restart or a snapshot restore does not extend TTLs. Two mechanisms work together, as in Redis:

* **Lazy expiry.** Every read checks the timestamp and deletes an expired key. Free, but keys never read again would stay forever.
* **Active expiry.** A background task samples keys that have a TTL, deletes the expired ones, and repeats while a large fraction of the sample was dead, within a CPU budget per cycle. It must keep up with ~10,900 expirations per primary per second, working harder when many keys are dying.

Replicas must not expire keys on their own clocks, or primary and replica would disagree about what exists. The primary expires a key and sends an explicit `DEL` down the replication stream and into the append-only log, as Redis does; a replica serving reads still hides logically expired keys until that `DEL` arrives.

**Expiry storms.** A million keys loaded with the same TTL all expire in the same second and hit the tenant's database together (a [cache avalanche](supp:cache-eviction-and-failures#failure-mode-2-cache-avalanche)), so the client library adds ±10% TTL jitter by default.

### Use case: Clients find the owner of a key

**Hash slots and the cluster map.** 16,384 slots are far more than 128 shards, so slots, not keys, are the unit of placement and movement ([request routing](supp:topics/partitioning-in-depth#request-routing)). The map is small:

```text
cluster_map (epoch 4182)
  slots 0–127      → shard 1:   primary 10.0.1.11:6379 (az-a), replica 10.0.2.11:6379 (az-b)
  slots 128–255    → shard 2:   primary 10.0.2.12:6379 (az-b), replica 10.0.3.12:6379 (az-c)
  ...
tenant t42: memory_quota 200 GB, ops_quota 500,000/s, key_prefix "t42:"
```

* Clients hash the full key (which starts with the tenant prefix) with CRC16 and look up the slot in their cached map. **Hash tags** (`{user:42}:cart`) let a tenant co-locate keys for `MGET`, as in [Redis Cluster](supp:topics/distributed-caching#cluster-mode-redis-cluster).
* A node that receives a key for a slot it does not own answers `MOVED <slot> <addr>`; the client updates that slot and refreshes the whole map from the Cluster Manager in the background.
* **Resharding** moves one slot at a time: the target imports the slot, the source streams its keys, and keys already moved get `ASK` redirects for that one request. When the source is empty for that slot, the Cluster Manager commits the new owner with a higher epoch.

Why a separate config store instead of gossip between nodes (Redis Cluster's design)? A single consensus-backed source of truth makes the epoch unambiguous and easy to audit. The cost is that the control plane must be available to *change* the map, but not to serve reads and writes, because clients keep using their cached map.

### Use case: Service replicates partitions and fails over

* **Asynchronous replication.** The primary acknowledges a write, then streams it to its replica with a monotonically increasing **replication offset**. A brief network blip resumes from the offset; a long one triggers a full resync from a snapshot ([synchronous vs asynchronous replication](supp:topics/replication-in-depth#synchronous-asynchronous-and-semi-synchronous)).
* **Failure detection.** Several health-checkers in different AZs ping every node every second. The Cluster Manager declares a primary dead only when a majority of checkers have lost it for, say, 5 seconds, to avoid failing over during a short stall ([timeouts](supp:topics/membership-and-discovery#timeouts-detection-speed-vs-false-positives)).
* **Promotion.** It promotes the replica, increments the shard's epoch and publishes the new map. To avoid two primaries for one slot, each primary holds a **lease** from the Cluster Manager (say 4 seconds) and stops accepting writes when it cannot renew it; the manager promotes only after the old lease has run out (assuming bounded clock drift). A partitioned former primary learns the newer epoch on reconnect and demotes itself ([leases](supp:topics/membership-and-discovery#leases)).
* **The loss window.** Writes acknowledged by the old primary but not yet streamed are lost: typically milliseconds of writes. For a cache, a lost write is just a future miss. Tenants who need less loss can call `WAIT 1 <timeout>` after important writes to block until the replica has them, at the cost of an extra round trip.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Distributed cache service: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "App + L1 near cache", "x": 0, "y": 2 },
    { "id": "legacy", "type": "client", "label": "Simple clients", "x": 0, "y": 5 },
    { "id": "proxy", "type": "lb", "label": "Proxy tier (pooling)", "x": 2, "y": 5 },
    { "id": "cm", "type": "service", "label": "Cluster Manager", "x": 2, "y": 0 },
    { "id": "cfg", "type": "nosql", "label": "Config Store (etcd)", "x": 4, "y": 0 },
    { "id": "hc", "type": "monitor", "label": "Health checkers x3 AZ", "x": 6, "y": 0 },
    { "id": "a", "type": "cache", "label": "Primaries (AZ a/b/c)", "x": 4, "y": 3 },
    { "id": "r", "type": "cache", "label": "Replicas (other AZ)", "x": 6, "y": 3 },
    { "id": "hot", "type": "analytics", "label": "Hot-key detector", "x": 6, "y": 6 },
    { "id": "obj", "type": "object-store", "label": "Snapshot archive", "x": 8, "y": 3 },
    { "id": "mon", "type": "monitor", "label": "Per-tenant metrics", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "cm", "label": "slot map" },
    { "from": "client", "to": "a", "label": "by slot" },
    { "from": "legacy", "to": "proxy" },
    { "from": "proxy", "to": "a" },
    { "from": "cm", "to": "cfg", "label": "epochs" },
    { "from": "hc", "to": "cm", "label": "node down" },
    { "from": "a", "to": "r", "label": "async repl" },
    { "from": "r", "to": "obj", "label": "RDB snapshots" },
    { "from": "a", "to": "hot", "label": "key samples" },
    { "from": "hot", "to": "mon" },
    { "from": "a", "to": "mon", "label": "quota usage" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Hot keys.** A celebrity profile read 1 million times per second lands on one primary that handles about 156,000 per second at peak. Adding shards does not help, because one key lives in one slot.

* **Detect.** Each node samples requests into a small top-K structure (a count-min sketch plus a heap, see [count-min sketch](supp:probabilistic-data-structures#count-min-sketch--approximate-frequencies)) and reports keys above a threshold, for example 20,000 reads per second.
* **Local replicas in clients.** The client library keeps a small **L1 near cache** for keys flagged hot, with a short TTL (1–5 seconds). Server-assisted invalidation, like Redis 6 client-side caching, where the server remembers which connections read a key and pushes an invalidation when it changes, removes most of the staleness ([two-level caching](supp:topics/distributed-caching#two-level-caching)).
* **Server-side copies.** For keys too hot even for that, store `k` copies under `key#1 … key#k` in different slots; readers pick one at random and writers update or delete all of them. Replicas can also serve reads for flagged keys, accepting replication lag.
* **Hot writes** (a global counter) cannot be copied; split the value into `counter#1 … counter#k` and sum on read ([hot keys](supp:cache-eviction-and-failures#failure-mode-4-hot-keys)).

**2. Persistence: snapshot vs append-only log.** A restarted node without persistence starts empty and pushes all its misses onto tenants' databases. Tenants choose per namespace (in practice, a namespace is placed on shards configured for its persistence mode):

| | No persistence | Snapshot (RDB-style) | Append-only log (AOF-style) |
|---|---|---|---|
| How | Recover from the replica | Fork; the child writes a point-in-time copy using copy-on-write pages | Append every write; `fsync` every second by default |
| Data lost on crash | Everything on that node, unless the replica survives | Writes since the last snapshot (minutes) | About 1 second with `everysec` |
| Restart time (44 GB) | Full resync from the replica | Fast: load one compact file | Slower: replay, unless the log starts with a snapshot |
| Costs | None | Fork pause and copy-on-write memory (why we keep a reserve) | Disk bandwidth (17 MB/s per shard) and periodic log rewriting |
| Fit | Pure caches | Caches that should restart warm | Session stores and other data that tolerates only seconds of loss |

A node that restarts without its data never resumes as primary. It rejoins as a replica, and its shard fails over if it was primary. Otherwise an empty primary would replicate its emptiness and wipe the surviving copy.

Snapshots are taken on the **replica**, not the primary, so the fork never stalls client traffic, and they are copied to object storage in another region for disaster recovery ([backups are not replicas](supp:multi-region-and-disaster-recovery#backups-are-not-replicas)). Redis recommends combining both for the strongest safety; even then this remains a cache with asynchronous replication, not a database.

**3. Multi-tenant quotas and isolation.**

* **Memory quota.** Nodes keep per-tenant byte counters (each item carries its tenant id). A tenant over its share on a node is evicted **from its own items first**, so its churn cannot evict another tenant's working set. Quotas are split per node (quota × the tenant's share of slots) to avoid a global counter on the hot path.
* **Rate quota.** A [token bucket](supp:rate-limiting#token-bucket) per tenant per node; over-limit requests get `THROTTLED` and the client backs off.
* **Placement.** Small tenants share shards under key prefixes; large or latency-sensitive tenants get dedicated shard groups, because one tenant's big values or `MGET`s can saturate a shared node's network.
* **Guardrails.** Maximum value size (1 MB by default, as in Memcached), keys per `MGET`, and connections per tenant.

**4. Connection count.** Step 1 found about 50,000 connections per node. Large tenants run a **proxy tier** (like mcrouter or twemproxy) that pools connections, splits multi-key requests by slot and hides resharding from simple clients, at the cost of one extra hop. Latency-critical tenants keep the smart client ([client-side hashing vs proxy vs cluster mode](supp:topics/distributed-caching#partitioning-keys-across-nodes)).

**5. Failover storms, cold nodes and rebalancing.** If an AZ fails, a third of the primaries fail over at once; the Cluster Manager rate-limits promotions. Replacement nodes **sync from their peer before joining the map**, so none takes traffic empty. As tenants grow, it moves a few slots at a time off nodes whose memory or CPU is well above the cluster average (for example 15% above), or above 90% of the node's limits, throttling migration traffic ([rebalancing](supp:topics/partitioning-in-depth#rebalancing)).

**6. Observability.** Per tenant: hit rate, evictions, expirations, memory against quota, throttling, p99 latency. Per node: fragmentation ratio, replication lag, fork time ([observability](supp:observability)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not consistent hashing instead of slots?** Both work; fixed slots make the map tiny, migrations explicit (one slot at a time) and ownership easy to version with an epoch ([consistent hashing](supp:consistent-hashing)).
* **How would you make it strongly consistent?** Replicate each shard with a consensus protocol (Raft) and acknowledge only after a majority has the write: correct, but slower writes and more nodes; at that point it is a key-value store, not a cache.
* **Should replicas serve reads?** Only for keys or tenants that accept staleness; a client reading its own write right after setting it should go to the primary.
* **How do you upgrade nodes without a miss storm?** Upgrade replicas first, fail over to them deliberately, then upgrade the former primaries: no node ever restarts empty while serving.
* **What if values are 100 KB or more?** The network, not RAM, becomes the limit: compress, split large values, or store them in object storage and cache only a reference.
* **Memcached or Redis as the engine?** Memcached's multithreaded slab design suits simple, very high-throughput blob caching; Redis adds data types, replication and persistence ([Redis vs Memcached](supp:topics/distributed-caching#redis-vs-memcached)).

### Common mistakes

* Sizing only by memory and forgetting network bandwidth, connection counts and fork headroom.
* Implementing exact LRU with a global linked list and lock on every read.
* Expiring keys only lazily, so dead keys fill memory.
* Letting replicas expire keys on their own clocks.
* Claiming no data loss on failover with asynchronous replication.
* Giving all tenants one shared eviction pool, so a noisy tenant evicts everyone else's data.

## Source(s) and further reading

* [Redis cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/): hash slots, `MOVED`/`ASK`, epochs and failover
* [Redis key eviction](https://redis.io/docs/latest/develop/reference/eviction/): `maxmemory`, approximated LRU, `maxmemory-samples`, LFU
* [Redis `EXPIRE` and how Redis expires keys](https://redis.io/docs/latest/commands/expire/): passive and active expiry, `DEL` sent to replicas and the AOF
* [Redis persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/): RDB vs AOF, `appendfsync everysec`, log rewriting
* [Redis client-side caching reference](https://redis.io/docs/latest/develop/reference/client-side-caching/): tracking and invalidation messages
* [Memcached internals (slabs, pages, chunks)](https://github.com/memcached/memcached/wiki/UserInternals)
* [Scaling Memcache at Facebook](http://www.cs.bu.edu/~jappavoo/jappavoo.github.com/451/papers/memcache-fb.pdf) (linked from the primer)
* [Distributed Caching](supp:topics/distributed-caching), [Cache Eviction, Stampedes and Hot Keys](supp:cache-eviction-and-failures) and the primer's [query cache](primer:solutions/system_design/query_cache/README.md)
