# Probabilistic Data Structures: Bloom Filters, HyperLogLog and Count-Min Sketch

Some questions are expensive to answer exactly at scale: "have we crawled this URL before?", "how many unique visitors did this paste get?", "which search queries are most frequent right now?". Probabilistic data structures answer them in a tiny, fixed amount of memory by accepting a small, **known** error. They appear naturally in several primer problems: the [web crawler](primer:solutions/system_design/web_crawler/README.md) checks whether pages were already crawled, [Pastebin](primer:solutions/system_design/pastebin/README.md) tracks monthly visit statistics, and the additional questions include trending topics and "return the top k requests during a time interval".

## Bloom filters — "definitely not" or "probably yes"

A Bloom filter is an array of `m` bits and `k` hash functions.

* **Add** an item: compute its `k` bit positions and set them to 1.
* **Query** an item: if any of its `k` bits is 0, the item was **definitely never added**. If all are 1, it was **probably** added — the bits may have been set by other items (a *false positive*).
* No false negatives. Items cannot be removed (a *counting* Bloom filter or a *cuckoo filter* supports deletion).

For `n` items, the false-positive rate is approximately `(1 − e^(−kn/m))^k`. Sizing for a target rate `p`:

```text
bits      m = −n · ln(p) / (ln 2)²
hashes    k = (m / n) · ln 2
```

For a 1% false-positive rate that is about **9.6 bits per item** and **7 hash functions** — roughly 1.2 MB for a million items, regardless of how large each item is. Try other values in the [Bloom filter calculator](/toolkit/bloom).

```python
import hashlib
import math


class BloomFilter:
    def __init__(self, expected_items, false_positive_rate=0.01):
        n, p = expected_items, false_positive_rate
        self.m = math.ceil(-n * math.log(p) / math.log(2) ** 2)
        self.k = max(1, round(self.m / n * math.log(2)))
        self.bits = bytearray((self.m + 7) // 8)

    def _positions(self, item):
        digest = hashlib.sha256(item.encode()).digest()
        h1 = int.from_bytes(digest[:8], "big")
        h2 = int.from_bytes(digest[8:16], "big") | 1
        return [(h1 + i * h2) % self.m for i in range(self.k)]   # double hashing

    def add(self, item):
        for pos in self._positions(item):
            self.bits[pos // 8] |= 1 << (pos % 8)

    def __contains__(self, item):
        return all(self.bits[pos // 8] & (1 << (pos % 8)) for pos in self._positions(item))
```

Where Bloom filters are used:

* **LSM-tree databases** (Cassandra, RocksDB, HBase) keep one per data file so reads skip files that cannot contain a key ([storage engines](supp:storage-engines-and-indexes)).
* **Cache penetration** defence: reject lookups for keys that definitely do not exist ([cache failure modes](supp:cache-eviction-and-failures)).
* **Web crawlers**: a compact first check for "seen this URL?" before consulting the database.

## HyperLogLog — counting distinct items

HyperLogLog estimates the number of **distinct** elements (cardinality).

* Intuition: hash every item. Seeing a hash that starts with many zero bits is unlikely unless you have seen many different items. HyperLogLog keeps many small registers (each records the longest run of leading zeros for a subset of hashes) and combines them with a harmonic mean.
* Standard error is about `1.04 / √m` for `m` registers. Redis's implementation uses 16,384 registers, so 1.04 / √16384 ≈ 0.81% standard error, in at most 12 KB per counter (small counters use a compact sparse encoding) — whether you count a thousand or a billion items.
* Sketches **merge**: the union of per-shard or per-day counters is just a register-wise maximum, so unique visitors per month can be computed from daily sketches.

Use for: unique visitors, distinct search queries, distinct IPs per endpoint.

## Count-min sketch — approximate frequencies

A count-min sketch is a table of `d` rows × `w` counters, with one hash function per row.

* **Increment** an item: add 1 to one counter in each row.
* **Estimate** its count: take the **minimum** of its `d` counters.
* As long as counts only increase, estimates never undercount, only overcount (other items collide into the same counters). With `w = ⌈e/ε⌉` and `d = ⌈ln(1/δ)⌉`, the overcount is at most `ε × total` with probability at least `1 − δ`.

Combine it with a small min-heap of the current top `k` items to track **heavy hitters**: trending hashtags, most-requested URLs, hot keys in a cache.

## Others worth naming

* **Cuckoo filter**: like a Bloom filter but supports deletion.
* **t-digest** and similar sketches: mergeable latency percentiles for [observability](supp:observability).
* **MinHash**: estimates the similarity of two sets — useful for detecting near-duplicate web pages, complementing the page signatures in the primer's web crawler solution.

| Structure | Answers | Error | Memory | Mergeable |
|---|---|---|---|---|
| Bloom filter | Is *x* in the set? | False positives only | ~10 bits per item at 1% | Yes (bitwise OR, same size and hashes) |
| HyperLogLog | How many distinct items? | ~0.8% standard error with 12 KB (1.04/√m) | Kilobytes, fixed | Yes (register-wise max) |
| Count-min sketch | How often did *x* occur? | Overestimates only | Fixed `w × d` counters | Yes (add tables) |

### Disadvantage(s): probabilistic structures

* Answers are approximate; never use them where an exact answer is required (billing, balances).
* Items cannot be listed back out, and many structures (plain Bloom filters, HyperLogLog) cannot delete.
* Parameters must be sized up front from the expected number of items.

## Source(s) and further reading

* [Bloom filter](https://en.wikipedia.org/wiki/Bloom_filter)
* [HyperLogLog: the analysis of a near-optimal cardinality estimation algorithm (Flajolet et al.)](https://algo.inria.fr/flajolet/Publications/FlFuGaMe07.pdf)
* [HyperLogLog (Redis documentation)](https://redis.io/docs/latest/develop/data-types/probabilistic/hyperloglogs/)
* [Count–min sketch](https://en.wikipedia.org/wiki/Count%E2%80%93min_sketch)
* [Implementing real-time trending topics with a distributed rolling count algorithm in Storm](http://www.michael-noll.com/blog/2013/01/18/implementing-real-time-trending-topics-in-storm/) — linked from the primer
