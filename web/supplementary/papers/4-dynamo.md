# Paper Notes: Dynamo

*DeCandia, Hastorun, Jampani and others, SOSP 2007.* Dynamo is the paper behind most "design a key-value store" answers. The primer links it from its [key-value store](#key-value-store), [document store](#document-store) and [real world architectures](#real-world-architectures) sections, and several supplementary lessons draw on it: [consistent hashing](supp:consistent-hashing), [quorums](supp:consensus-and-quorums) and [conflict resolution](supp:conflict-resolution). This note puts those pieces back together the way the paper does.

## The problem it solved

Amazon's e-commerce platform was built from many services, and some of them only needed to store and fetch objects by primary key: shopping carts, session state, best-seller lists, product catalog data. Running them on a relational database wasted its features and made scaling and availability harder.

The overriding requirement was **availability for writes**: customers should always be able to add an item to their cart, even when disks fail, network links flap or a whole data center is unreachable. A rejected write is lost revenue and trust. Amazon also measured performance at the **99.9th percentile** of latency, not the average, because the experience of every customer mattered. Dynamo ran inside Amazon's trusted network on commodity hardware, so it did not need to defend against malicious nodes.

## Key design ideas

The interface is tiny: `get(key)` returns one object or a list of conflicting versions plus an opaque *context*, and `put(key, context, object)` writes a new version. Objects are usually small (under 1 MB). Within that interface, the paper combines a set of well-known techniques, each matched to a problem:

| Problem | Technique | Advantage |
|---|---|---|
| Partitioning | Consistent hashing with virtual nodes | Nodes can be added one at a time |
| High availability for writes | Vector clocks, reconciliation during reads | Version metadata does not grow with the number of updates |
| Handling temporary failures | Sloppy quorum and hinted handoff | Reads and writes continue while some replicas are down |
| Recovering from permanent failures | Anti-entropy with Merkle trees | Divergent replicas are repaired in the background |
| Membership and failure detection | Gossip-based membership and failure detection | Every node is equal; no central registry |

* **Partitioning.** Keys are hashed (MD5) onto a ring. Each physical node owns many **virtual nodes** (tokens), which evens out load, spreads a failed node's load across many others, and lets bigger machines take more tokens. The paper also compares several token-assignment strategies and ends up preferring equal-sized partitions with a fixed number of tokens per node, because it balances better and makes bootstrapping and backups simpler.
* **Replication.** Each key is stored on `N` nodes: its coordinator (the first node clockwise) plus the next `N − 1` **distinct physical** nodes. This list is the **preference list**, and it spans data centers.
* **Tunable quorums.** A write needs acknowledgements from `W` replicas and a read gathers answers from `R`; choosing `R + W > N` makes read and write sets overlap. A common configuration was `(N, R, W) = (3, 2, 2)`. Lower `W` favours write availability and latency; lower `R` favours fast reads.
* **Sloppy quorum and hinted handoff.** Reads and writes go to the first `N` **healthy** nodes on the preference list, not strictly the first `N` nodes. If a replica is down, a node further along the ring accepts the write with a *hint* naming the intended owner, keeps it in a separate store, and hands it back when the owner recovers.
* **Vector clocks.** Every version carries a vector clock of (node, counter) pairs. If one clock dominates another, the older version is discarded automatically (*syntactic reconciliation*). If they are concurrent, Dynamo keeps both and returns them to the client on the next read, which merges them (*semantic reconciliation*) and writes the result back. For the shopping cart, merging means taking the union of items, which is why a deleted item can occasionally reappear. To bound size, the clock is truncated when it exceeds a threshold (about ten entries), dropping the oldest pair.
* **Anti-entropy with Merkle trees.** Each node keeps a Merkle tree per key range. Two replicas compare tree roots and descend only into subtrees whose hashes differ, so they find and transfer the few out-of-sync keys without comparing everything.
* **Gossip.** Nodes exchange membership and token information with random peers every second, so the whole ring converges without a master. A few **seed** nodes known to everyone prevent the ring from splitting into isolated groups. Failure detection is local: a node that does not answer is treated as unavailable and routed around.

## Architecture

```diagram
{
  "title": "Dynamo write with one replica down",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load balancer", "x": 2, "y": 3 },
    { "id": "coord", "type": "nosql", "label": "Coordinator node A", "x": 4, "y": 3 },
    { "id": "b", "type": "nosql", "label": "Replica node B", "x": 6, "y": 1 },
    { "id": "c", "type": "nosql", "label": "Node C (down)", "x": 6, "y": 3 },
    { "id": "d", "type": "nosql", "label": "Node D (hint for C)", "x": 6, "y": 5 },
    { "id": "gossip", "type": "monitor", "label": "Gossip membership", "x": 8, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "put(key)" },
    { "from": "lb", "to": "coord" },
    { "from": "coord", "to": "b", "label": "replicate" },
    { "from": "coord", "to": "d", "label": "hinted write" },
    { "from": "d", "to": "c", "label": "handoff later" },
    { "from": "b", "to": "gossip" },
    { "from": "d", "to": "gossip" }
  ]
}
```

Every node runs the same software and can act as a coordinator: there is no master. A request reaches a coordinator either through a generic load balancer (which may forward it again to a node in the key's preference list) or via a partition-aware client library that routes directly and saves a hop. For a write, the coordinator generates the new vector clock, stores the version locally, sends it to the other healthy nodes on the preference list and replies once `W − 1` of them acknowledge. For a read, it requests all versions from the preference list, waits for `R` responses, returns every causally unrelated version, and repairs stale replicas it noticed (**read repair**).

Each node's local storage engine is pluggable (Berkeley DB, MySQL and an in-memory buffer with persistent backing were mentioned), chosen per application by object size and access pattern.

## Consistency and availability choices

Dynamo is the canonical **AP** system in [CAP](#cap-theorem) terms, and in [PACELC](supp:consistency-models-and-pacelc) terms it also chooses latency over consistency in normal operation.

* It is **always writeable**: conflicts are resolved on read, not prevented on write. That moves the burden to the application, which must know how to merge versions.
* It offers **eventual consistency**. Even with `R + W > N`, sloppy quorums mean a read set may not overlap a write set that landed on substitute nodes, so stale reads remain possible until hints are delivered and anti-entropy runs.
* Applications tune durability, consistency and latency through `N`, `R` and `W`, and can choose simpler reconciliation such as last-write-wins by timestamp when lost updates are acceptable.
* In practice divergence was rare: in the paper's 24-hour measurement of the shopping cart service, 99.94% of requests saw exactly one version.

## What to borrow in interviews

For "design a distributed key-value store", the Dynamo recipe is a complete answer outline:

1. Partition with consistent hashing and virtual nodes.
2. Replicate to `N` distinct nodes along the ring, across data centers.
3. Expose `N`, `R`, `W` and explain `R + W > N`.
4. Handle temporary failures with sloppy quorums and hinted handoff; permanent ones with Merkle-tree anti-entropy; small inconsistencies with read repair.
5. Detect concurrent writes with vector clocks and explain who merges them.
6. Use gossip for membership and failure detection; no single point of failure.
7. Measure latency at p99.9, not the mean ([observability](supp:observability)).

## Limitations and criticisms

* **Application-level merging** is hard to get right; the shopping cart's "deleted items come back" anomaly is the classic example. Many later systems chose last-write-wins or CRDTs instead ([conflict resolution](supp:conflict-resolution)).
* **No transactions or secondary indexes**, only single-key operations.
* **Sloppy quorums weaken guarantees** in ways that surprise developers who read `R + W > N` as "strong consistency".
* **Full membership on every node** (each node routes using the whole ring) suits clusters of hundreds of nodes; the paper notes that scaling it to tens of thousands of nodes would need changes such as hierarchical routing.
* Vector clock truncation can, in theory, lose causality information and create false conflicts.
* Amazon's later managed **DynamoDB** service shares the name and goals but uses a different design: each partition is replicated by a leader-based Multi-Paxos group rather than the leaderless scheme described here (see the 2022 DynamoDB paper below).

## How it relates to other topics

* [Consistent hashing](supp:consistent-hashing), [quorums](supp:consensus-and-quorums) and [vector clocks and CRDTs](supp:conflict-resolution) each cover one piece in depth.
* [Eventual consistency](#eventual-consistency) and [availability patterns](#availability-patterns) in the primer: Dynamo is the extreme "accept writes, reconcile later" point.
* [Cassandra](supp:papers/5-cassandra) adopted Dynamo's ring, gossip and tunable consistency, combined with [Bigtable](supp:papers/3-bigtable)'s data model. Riak and Voldemort are other open-source descendants.

## Source(s) and further reading

* [Dynamo: Amazon's Highly Available Key-value Store (DeCandia et al., SOSP 2007)](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) — linked from the primer
* [Amazon DynamoDB: A Scalable, Predictably Performant, and Fully Managed NoSQL Database Service (Elhemali et al., USENIX ATC 2022)](https://www.usenix.org/conference/atc22/presentation/elhemali)
* [Merkle tree (Wikipedia)](https://en.wikipedia.org/wiki/Merkle_tree)
* [Vector clock (Wikipedia)](https://en.wikipedia.org/wiki/Vector_clock)
