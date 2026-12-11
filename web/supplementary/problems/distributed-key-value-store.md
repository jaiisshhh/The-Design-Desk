# Design a Distributed Key-Value Store (Dynamo-style)

*Design a key-value store that keeps accepting reads and writes while machines fail, disks die and the network splits, and that grows by adding servers without downtime. The primer's [key-value store](#key-value-store) section and its [CAP theorem](#cap-theorem) discussion set the scene; this problem asks you to build the AP side of the trade-off yourself, in the spirit of Amazon's Dynamo paper and the systems it inspired (Cassandra, Riak, Voldemort). Expect to talk about partitioning, replication, quorums, versioning, and how replicas heal.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Client** writes a value for a key (`put`), and the write succeeds even while some replicas are down
* **Client** reads the value of a key (`get`) with low latency
* **Client** chooses the consistency/latency trade-off per request (tunable `N`, `W`, `R`)
* **Service** detects concurrent, conflicting writes and returns them to the client instead of silently losing one
* **Service** scales horizontally: adding or removing a node moves only a small fraction of the data
* **Service** detects failed nodes and repairs replicas that missed writes
* **Service** is highly available (writes are "always on") and durable

#### Out of scope

* Range scans, secondary indexes and multi-key transactions
* Strong consistency / linearizability (we will note how to approximate it)
* Authentication and multi-tenancy quotas
* Values larger than about 1 MB (large objects belong in an object store)

### Constraints and assumptions

#### State assumptions

* 10 billion keys; keys up to 256 bytes, values average **1 KB** (max 1 MB)
* Peak traffic: **100,000 reads/s** and **50,000 writes/s**; average is half of peak
* Replication factor `N = 3`; default `W = 2`, `R = 2`
* p99 latency under 10 ms within a data center
* Servers fail every day somewhere in the fleet; network partitions happen
* All nodes are peers: no single master

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Data size
    * 10 billion keys × ~1 KB = **~10 TB** of unique data (keys and version metadata add a few percent)
    * × 3 replicas = **~30 TB** stored
* Writes per day at the average rate: 25,000/s × 86,400 s = **2.16 billion writes per day**
* Write bandwidth at peak: 50,000 × 1 KB = 50 MB/s from clients, **150 MB/s** after replication to 3 nodes
* Replica operations at peak
    * Reads: 100,000 × `R` (2) = 200,000 (more if the coordinator queries all `N` replicas)
    * Writes: 50,000 × `N` (3) = 150,000
    * Total ≈ **350,000 replica operations per second**
* Node count (assumptions: 4 TB SSD per node kept at most 50% full for compaction and rebalancing headroom; ~20,000 operations/s per node)
    * Storage: 30 TB / 2 TB = 15 nodes
    * Throughput: 350,000 / 20,000 ≈ 18 nodes
    * Plan for **~27 nodes**, 9 in each of 3 availability zones (one replica of every key per zone), so that losing a whole zone still leaves 18 nodes, enough for the peak load

Throughput, not disk, is the tighter constraint at this size; both grow linearly, which is exactly what a peer-to-peer partitioned design gives us.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Dynamo-style key-value store: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "App + Client Library", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "coord", "type": "service", "label": "Coordinator Node", "x": 4, "y": 3 },
    { "id": "a", "type": "nosql", "label": "Replica A", "x": 6, "y": 1 },
    { "id": "b", "type": "nosql", "label": "Replica B", "x": 6, "y": 3 },
    { "id": "c", "type": "nosql", "label": "Replica C (down)", "x": 6, "y": 5 },
    { "id": "d", "type": "nosql", "label": "Node D (holds hint)", "x": 8, "y": 5 },
    { "id": "gossip", "type": "monitor", "label": "Gossip Membership", "x": 4, "y": 6 },
    { "id": "repair", "type": "worker", "label": "Merkle Anti-entropy", "x": 8, "y": 2 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "get / put" },
    { "from": "lb", "to": "coord" },
    { "from": "coord", "to": "a", "label": "replicate" },
    { "from": "coord", "to": "b", "label": "replicate" },
    { "from": "coord", "to": "d", "label": "hinted write" },
    { "from": "d", "to": "c", "label": "handoff later" },
    { "from": "gossip", "to": "coord", "label": "ring state" },
    { "from": "a", "to": "repair" },
    { "from": "repair", "to": "b", "label": "sync ranges" }
  ]
}
```

* Every node runs the same software. The node that receives a request acts as the **coordinator** for it.
* Keys are placed on a **hash ring**; each key is stored on the first `N` distinct nodes clockwise from its hash (its *preference list*).
* The coordinator sends the operation to all `N` replicas and answers the client after `W` (writes) or `R` (reads) of them respond.
* If a replica is unreachable, another node temporarily holds its writes with a **hint** and hands them back later.
* Nodes learn about each other through **gossip** and repair diverged replicas in the background with **Merkle trees**.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Service partitions and replicates keys across nodes

Hashing `key mod number_of_nodes` would move almost every key when a node is added. Instead we use [consistent hashing](supp:consistent-hashing):

* Hash each key (e.g. the first 64 bits of MD5) onto a ring of 2^64 positions.
* Each physical node owns many **virtual nodes** (for example 256 tokens), which evens out load and lets a bigger machine take more tokens.
* A key's **preference list** is found by walking clockwise from its hash and collecting the first `N` **distinct physical** nodes, preferably in different availability zones.
* Adding a node gives it a share of tokens; it streams just those ranges from their previous owners, about `1/number_of_nodes` of the data.

Each node stores its data in a local **LSM-tree** engine: an append-only commit log for durability, an in-memory memtable, and immutable sorted files with Bloom filters, compacted in the background ([storage engines](supp:storage-engines-and-indexes#lsm-trees)). LSM-trees suit the write-heavy, "always writable" goal.

On disk, each stored version looks like:

```text
key        -> bytes (≤ 256 B)
value      -> bytes (≤ 1 MB) or a tombstone marker for deletes
clock      -> version vector, e.g. {nodeA: 3, nodeB: 1}
timestamp  -> wall clock at write (used only to prune old clock entries and tombstones)
```

### Use case: Client writes a value for a key

API (exposed over a binary protocol or gRPC; shown here as HTTP for readability):

```
PUT /v1/kv/user:42:cart
Body: { "value": "<base64>", "context": "<opaque version vector from the last get>" }
→ 200 { "context": "<new version vector>" }
```

Write path on the coordinator:

1. Compute the preference list for the key. If the coordinator is not on it, forward to a node that is (or let a smart client do this directly, see Step 4).
2. Build the new **version vector**: take the client's `context` and increment the coordinator's own entry.
3. Write locally (commit log + memtable), then send the write to the other `N − 1` replicas in parallel.
4. Reply success once **`W`** replicas (including itself) have acknowledged. Late acknowledgements are still applied.
5. If a replica on the list is down, use a **sloppy quorum**: send the write to the next healthy node beyond the first `N`, tagged with a hint ("this belongs to C"). That node keeps hinted writes in a separate store and replays them to C when gossip says C is back (**hinted handoff**).

```python
def put(key, value, context):
    replicas = ring.preference_list(key, n=N)                 # first N distinct nodes
    targets, used = [], set(replicas)
    for r in replicas:
        if r.is_up():
            targets.append((r, None))
        else:                                                 # sloppy quorum: substitute + hint
            sub = ring.next_healthy_node(key, exclude=used)   # walk past the first N
            used.add(sub)
            targets.append((sub, r))
    clock = dict(context.clock)
    clock[SELF] = clock.get(SELF, 0) + 1
    acks = send_in_parallel(
        targets,
        lambda node, hint_for: node.store(key, value, clock, hint_for=hint_for),
        timeout_ms=50,
    )
    if len(acks) >= W:
        return Context(clock)
    raise QuorumNotReached(acks=len(acks), needed=W)           # client may retry with the same context
```

A failed write that reached fewer than `W` nodes may still be present on some of them; it is not rolled back. That is acceptable because later reads reconcile versions, but it is one reason quorums are not the same as transactions ([read and write quorums](supp:consensus-and-quorums#read-and-write-quorums)).

**Deletes** are writes of a tombstone with a version vector. Tombstones must be kept longer than the maximum time a replica can be away (hint lifetime plus repair interval); otherwise a replica that missed the delete would resurrect the old value during repair.

### Use case: Client reads the value of a key

```
GET /v1/kv/user:42:cart
→ 200 { "values": ["<v1>", "<v2>"], "context": "<merged version vector>" }
```

1. The coordinator asks all `N` replicas (or `R` of them plus a "digest" request to the rest) and waits for **`R`** responses.
2. It compares the versions using their vectors. A version whose vector is dominated by another is obsolete; only **concurrent** versions survive.
3. One survivor → return it. Several survivors (**siblings**) → return all of them with a merged context. The client merges them (for a shopping cart, a union of items) and writes the result back, which supersedes all siblings.
4. **Read repair**: replicas that returned an obsolete version are sent the newest one asynchronously.

```python
def descends(a: dict, b: dict) -> bool:
    """True if version vector `a` has seen every event recorded in `b`."""
    return all(a.get(node, 0) >= counter for node, counter in b.items())


def reconcile(versions):
    """Drop versions that another version supersedes; more than one result means siblings."""
    survivors = []
    for clock, value in versions:
        superseded = any(descends(other, clock) and other != clock for other, _ in versions)
        if not superseded and (clock, value) not in survivors:
            survivors.append((clock, value))
    return survivors


assert reconcile([({"A": 2}, "x"), ({"A": 1}, "old")]) == [({"A": 2}, "x")]
assert len(reconcile([({"A": 2, "B": 1}, "x"), ({"A": 2, "C": 1}, "y")])) == 2  # concurrent
```

Why vector clocks rather than timestamps? With **last write wins**, two concurrent cart updates on different replicas would silently drop one, and skewed clocks can even drop the later write ([conflict resolution](supp:conflict-resolution#vector-clocks-version-vectors)). Vector clocks detect concurrency precisely; the price is that clients must handle siblings, and vectors grow with the number of coordinators. Dynamo bounds that growth by dropping the oldest entry once the vector exceeds a threshold, accepting occasional false siblings. Some systems (Cassandra) choose LWW per column for simplicity; say which you pick and why.

Quorum settings per request:

| Setting | Effect |
|---|---|
| `N=3, W=2, R=2` | Default. `W + R > N`, tolerates one slow or failed replica on both paths |
| `N=3, W=1, R=1` | Lowest latency, highest availability, reads can be stale |
| `N=3, W=3, R=1` | Fast reads; writes fail if any replica is down (sloppy quorum would mask this) |
| `N=3, W=1, R=3` | Writes need only one replica; reads are slow and fail if any replica is down |

With a sloppy quorum the `W + R > N` overlap is not guaranteed during failures, because the `W` nodes may include substitutes outside the `R` nodes a reader contacts. That is the deliberate availability-over-consistency choice ([eventual consistency](#eventual-consistency)).

### Use case: Service detects failures and repairs replicas

**Membership and failure detection.** Each node keeps a membership table (node, tokens, heartbeat counter, status). Once per second it gossips its table with a random peer; both keep the newer entries. Information reaches all nodes in a number of rounds that grows with the logarithm of the cluster size. A node whose heartbeat has not advanced for a while is marked *suspect* locally, and requests route around it. **Temporary** failures (a reboot) are handled by hinted handoff; a node is only removed from the ring **permanently** by an explicit administrative action, so a short network blip does not trigger a costly rebalance. A few **seed nodes** that every node contacts at start-up keep the gossip graph from splitting into islands.

**Anti-entropy with Merkle trees.** Hinted handoff fails if the substitute node also dies. To catch everything else, replicas compare data in the background. Each node maintains a **Merkle tree** per token range: leaves are hashes of buckets of keys, parents are hashes of their children.

```text
                 root = H(h12 + h34)
               /                     \
       h12 = H(h1 + h2)          h34 = H(h3 + h4)
        /        \                 /        \
   h1:bucket1  h2:bucket2    h3:bucket3  h4:bucket4
```

Two replicas exchange roots. Equal roots mean the whole range matches, so they are done after one comparison. Different roots → compare children and descend only into differing subtrees, finally exchanging just the keys in the mismatched leaf buckets. The amount of data transferred is proportional to the differences, not to the range size. Trees are rebuilt when token ranges move, and repair runs throttled so it does not compete with client traffic.

Together these give three layers of repair: **read repair** for hot keys, **hinted handoff** for short outages, and **Merkle anti-entropy** for everything else.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Key-value store: scaled, multi-data-center design",
  "nodes": [
    { "id": "app1", "type": "client", "label": "Apps (DC 1)", "x": 0, "y": 1 },
    { "id": "app2", "type": "client", "label": "Apps (DC 2)", "x": 0, "y": 6 },
    { "id": "lib1", "type": "service", "label": "Token-aware Driver", "x": 1, "y": 2 },
    { "id": "lib2", "type": "service", "label": "Token-aware Driver 2", "x": 1, "y": 5 },
    { "id": "d1a", "type": "nosql", "label": "DC1 Replica 1", "x": 3, "y": 0 },
    { "id": "d1b", "type": "nosql", "label": "DC1 Replica 2", "x": 4, "y": 2 },
    { "id": "d1c", "type": "nosql", "label": "DC1 Replica 3", "x": 3, "y": 3 },
    { "id": "d2a", "type": "nosql", "label": "DC2 Replica 1", "x": 3, "y": 4 },
    { "id": "d2b", "type": "nosql", "label": "DC2 Replica 2", "x": 4, "y": 5 },
    { "id": "d2c", "type": "nosql", "label": "DC2 Replica 3", "x": 3, "y": 7 },
    { "id": "repair", "type": "scheduler", "label": "Repair Scheduler", "x": 6, "y": 3 },
    { "id": "backup", "type": "object-store", "label": "Snapshots", "x": 8, "y": 2 },
    { "id": "mon", "type": "monitor", "label": "Metrics & Alerts", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "app1", "to": "lib1" },
    { "from": "app2", "to": "lib2" },
    { "from": "lib1", "to": "d1a", "label": "LOCAL_QUORUM" },
    { "from": "lib1", "to": "d1b" },
    { "from": "lib1", "to": "d1c" },
    { "from": "lib2", "to": "d2a" },
    { "from": "lib2", "to": "d2b", "label": "LOCAL_QUORUM" },
    { "from": "lib2", "to": "d2c" },
    { "from": "d1c", "to": "d2a", "label": "async cross-DC" },
    { "from": "d1b", "to": "repair" },
    { "from": "d2b", "to": "repair" },
    { "from": "d1b", "to": "backup" },
    { "from": "repair", "to": "mon" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Load test, find the bottleneck, fix it, repeat.

**Extra hop through a coordinator.** A load balancer sends a request to a random node, which often has to forward it. A **token-aware client library** downloads the ring (from gossip via any node) and sends each request straight to a replica on the preference list, removing a hop and a load balancer from the data path. Keep the [load balancer](#load-balancer) only for clients that cannot run the library.

**Tail latency.** With `R = 2`, one slow replica (garbage collection, compaction) can set the p99. Send reads to all three and use the first two answers, or send a *hedged* request to the third replica only if the first two are late. Monitor compaction backlog and throttle it.

**Hot keys.** Consistent hashing balances the number of keys, not the traffic. A single extremely popular key still lands on three nodes. Add a small in-process or [application cache](#application-caching) for hot reads, and for hot counters split the key (`likes:42#0 … likes:42#7`) and sum on read ([hot keys](supp:cache-eviction-and-failures)).

**Growing the cluster.** New nodes take tokens from many existing nodes in parallel (one benefit of virtual nodes), streaming ranges with a bandwidth cap. Watch disk headroom: compaction and streaming both need free space, hence the 50% fill target.

**Multiple data centers.** Place replicas per data center (for example 3 in each) and let clients use **local quorums**: wait for 2 of the 3 local replicas while replication to the remote DC proceeds asynchronously. This keeps cross-continent round trips out of the request path ([latency numbers](#latency-numbers-every-programmer-should-know)) at the price of cross-DC staleness; vector clocks still detect conflicts between DCs. See [multi-region architecture](supp:multi-region-and-disaster-recovery) and the [active-active](#active-active) pattern.

**Operational safety.** Gossip-based membership with seed nodes scales to hundreds of nodes; beyond that, or when strict agreement on ring changes is needed, store ring metadata in a consensus service such as ZooKeeper or etcd ([consensus](supp:consensus-and-quorums)). Take periodic **snapshots** (SSTables are immutable, so snapshots are cheap) to an [object store](supp:blob-and-object-storage); replicas protect against node loss, not against a bad deploy that corrupts data. Expose per-node metrics: pending hints, repair progress, compaction backlog, p99 per operation ([observability](supp:observability)).

**Approximating strong consistency.** Use `W + R > N` with strict (not sloppy) quorums when a request needs to read its own writes, or move such data to a CP store built on consensus. Be explicit that quorums alone are not linearizable.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **What happens during a network partition?** Both sides keep accepting writes (sloppy quorum); vector clocks record concurrent versions and clients merge siblings after the partition heals.
* **How would you support a compare-and-set?** It needs a single serialization point per key: route it to a leader replica or run a consensus round (Cassandra's lightweight transactions use Paxos), at a latency cost.
* **Why not use a leader per partition?** Leaders give simpler consistency, but writes stall during leader failover; the Dynamo design trades consistency for writes that never wait for an election.
* **How large can a value be?** Keep values small (≤ 1 MB): large values slow replication, compaction and repair. Store big blobs in an object store and keep a pointer here.
* **How do you test it?** Fault injection: kill nodes, partition the network, skew clocks, and check invariants such as "no acknowledged write is lost when `W ≥ 2` and only one replica fails".
* **How do you expire data automatically?** Store an expiry time with each value; reads treat an expired value as deleted, and compaction turns it into a tombstone and later drops it after the grace period, so no extra write is needed at expiry time.

### Common mistakes

* Using `hash(key) mod N` and then discussing how to "rebalance everything" when a node is added.
* Claiming `W + R > N` makes the system strongly consistent, or forgetting that sloppy quorums weaken the overlap.
* Resolving conflicts with wall-clock timestamps without acknowledging lost updates.
* Removing a node from the ring on the first missed heartbeat, causing rebalancing storms.
* Deleting data immediately instead of with tombstones, which lets repair resurrect deleted keys.
* Forgetting the per-node storage engine and how data reaches disk durably.

## Source(s) and further reading

* [Dynamo: Amazon's highly available key-value store](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) — linked from the primer
* [Apache Cassandra documentation](https://cassandra.apache.org/doc/latest/)
* [Merkle tree](https://en.wikipedia.org/wiki/Merkle_tree)
* [Gossip protocol](https://en.wikipedia.org/wiki/Gossip_protocol)
* [Consistent hashing](supp:consistent-hashing) and [Quorums, leader election and consensus](supp:consensus-and-quorums)
* [Conflict resolution: clocks, versions and CRDTs](supp:conflict-resolution)
