# Consistent Hashing

The primer's [sharding](#sharding) lesson recommends "a sharding function based on consistent hashing" to reduce the amount of data transferred when shards are rebalanced, and lists consistent hashing as a topic [under development](#under-development). This lesson explains how it works, why it matters, and the alternatives you can mention in an interview.

## The problem with `hash(key) mod N`

The simplest way to spread keys over `N` servers is:

```text
server = hash(key) mod N
```

It balances well, but it breaks down the moment `N` changes. A key stays on the same server only if `hash(key) mod N == hash(key) mod (N + 1)`, which is true for roughly **1 in N + 1** keys. Everything else moves.

| Change | Keys that keep their server | Keys that move |
|---|---|---|
| 4 → 5 servers | ~20% | ~80% |
| 10 → 11 servers | ~9% | ~91% |
| 100 → 101 servers | ~1% | ~99% |

For a cache cluster this means an almost-total cache miss storm that lands on the database (see [cache](#cache)). For a sharded database it means copying nearly the whole data set just to add one machine. You can try this in the [sharding visualizer](/toolkit/sharding): switch to `hash(id) mod N` and change the shard count from 4 to 5.

## The hash ring

Consistent hashing maps **both servers and keys onto the same circular hash space**, for example the integers `0 … 2^32 − 1` arranged in a circle: after the largest value, the ring wraps back to 0.

```text
Ring cut open at 0 and laid out as a line (positions 0–99 for readability;
a real ring uses 0 … 2^32 − 1). Moving right = moving clockwise.

  0 ──── 10 ──── 25 ──── 40 ──── 55 ──── 70 ──── 90 ──── (wraps back to 0)
         A       k2      B       k3      C       k1

  k2 (25) → next server clockwise is B (40)
  k3 (55) → C (70)
  k1 (90) → no server before the end, so wrap past 0 → A (10)
```

* A key is stored on its **successor**: the first server position clockwise from `hash(key)`.
* **Adding** a server only takes over the keys between its predecessor and itself. Nothing else moves.
* **Removing** a server only hands its keys to its successor.

With `K` keys and `N` servers, adding or removing one server moves about `K / N` keys on average instead of nearly all of them. (In the example, adding a server D at position 60 would take over only k3, which lies between D's predecessor B (40) and D; k1 and k2 stay put.)

## Virtual nodes

With only a few servers placed at random points, the arcs between them have very different lengths, so some servers own far more keys than others. And when a server fails, its entire load lands on a single neighbour.

The standard fix is **virtual nodes** (also called *vnodes* or *tokens*): each physical server is placed on the ring many times, e.g. at `hash("serverA#0")`, `hash("serverA#1")`, … `hash("serverA#99")`.

* More points per server smooths out the distribution of keys.
* When a server leaves, its many small arcs are spread across many different servers.
* **Heterogeneous hardware:** give a bigger machine more virtual nodes so it receives proportionally more keys.
* The cost is a larger ring to store and search (`N × V` entries).

Amazon's Dynamo uses virtual nodes, and Cassandra exposes the idea as the `num_tokens` setting.

## A small implementation

```python
import bisect
import hashlib


def _hash(value):
    return int(hashlib.md5(value.encode()).hexdigest(), 16)


class HashRing:
    def __init__(self, nodes=(), vnodes=100):
        self.vnodes = vnodes
        self._positions = []   # sorted hash positions on the ring
        self._owners = {}      # position -> physical node
        for node in nodes:
            self.add(node)

    def add(self, node):
        for i in range(self.vnodes):
            pos = _hash(f"{node}#{i}")
            bisect.insort(self._positions, pos)
            self._owners[pos] = node

    def remove(self, node):
        for i in range(self.vnodes):
            pos = _hash(f"{node}#{i}")
            self._positions.remove(pos)
            del self._owners[pos]

    def get(self, key):
        if not self._positions:
            raise KeyError("the ring is empty")
        # First position clockwise from the key (wrapping around to the start).
        idx = bisect.bisect(self._positions, _hash(key)) % len(self._positions)
        return self._owners[self._positions[idx]]
```

A lookup is a binary search over `N × V` positions, i.e. `O(log(N·V))`. MD5 is used here only for its even spread, not for security.

## Replication on the ring

To keep `R` copies of each key, store it on its successor and continue clockwise until `R` **distinct physical** servers have been found (skipping additional virtual nodes of servers already chosen). Dynamo calls this list of servers the *preference list*. How many of those replicas must acknowledge a write or answer a read is a quorum decision, covered in [Quorums, leader election and consensus](supp:consensus-and-quorums).

## Alternatives worth knowing

| Technique | How it works | Good for | Watch out for |
|---|---|---|---|
| Consistent hashing with virtual nodes | Ring of server positions; key goes clockwise | Caches, key-value stores, partitioned queues | Range scans become scatter-gather |
| Rendezvous (highest random weight) hashing | For each key compute `hash(key, server)` for every server and pick the highest | Small clusters; no ring to maintain | `O(N)` work per lookup |
| Jump consistent hash | A short arithmetic algorithm maps a key to a bucket `0 … N−1` with no memory | Storage shards numbered sequentially | Buckets can only be added or removed at the end |
| Fixed number of partitions | Create many more partitions than servers (e.g. 1,024) and move *whole partitions* between servers via a lookup table | Databases and search clusters | The partition count is hard to change later |
| Range partitioning with a directory | Contiguous key ranges assigned to servers; hot ranges split (Bigtable, HBase regions) | Range queries, ordered scans | Needs a directory/metadata service; sequential keys create hot ranges |

### Disadvantage(s): consistent hashing

* Hashing destroys key order, so a range query (`created_at BETWEEN …`) must ask every server — see [Scatter-gather](supp:scatter-gather).
* It balances the **number of keys**, not the **traffic** per key. A single celebrity key still overloads one server; see hot keys in [Cache eviction, stampedes and hot keys](supp:cache-eviction-and-failures).
* Every client or router must agree on the ring membership. This is usually handled by gossip or a coordination service such as ZooKeeper or etcd.
* Rebalancing still copies data; it has to be throttled so it does not starve live traffic.

## Using it in an interview

* Mention it whenever you shard a cache or a key-value store: "partition with consistent hashing and virtual nodes so adding a node moves only about 1/N of the keys."
* Pair it with replication ("store each key on the next 3 distinct nodes") and with a way to learn membership.
* If the workload needs range queries, prefer range partitioning instead and say why.

## Source(s) and further reading

* [Consistent hashing](https://en.wikipedia.org/wiki/Consistent_hashing) — overview and history (Karger et al., 1997)
* [The magic of consistent hashing](http://www.paperplanes.de/2011/12/9/the-magic-of-consistent-hashing.html) — the article the primer links from its sharding lesson
* [Dynamo: Amazon's highly available key-value store](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) — sections on partitioning, virtual nodes and preference lists
* [A Fast, Minimal Memory, Consistent Hash Algorithm (jump consistent hash)](https://arxiv.org/abs/1406.2294)
* [Rendezvous hashing](https://en.wikipedia.org/wiki/Rendezvous_hashing)
