# Paper Notes: Cassandra

*Lakshman and Malik, LADIS 2009 (also published in ACM SIGOPS Operating Systems Review, 2010).* The primer names Cassandra as a [wide column store](#wide-column-store) from Facebook and links to its architecture documentation. The original paper is short and interesting mainly because of what it combines: the **distribution design of [Dynamo](supp:papers/4-dynamo)** with the **data model and storage engine of [Bigtable](supp:papers/3-bigtable)**. Read those two notes first; this one focuses on what Cassandra took from each and what it changed.

## The problem it solved

Facebook built Cassandra for **Inbox Search**: letting users search the messages in their inbox, by keywords and by the people they corresponded with. The workload had three demanding properties:

* **Very high write throughput.** Every message sent produced index updates for every recipient, adding up to billions of writes per day.
* **Geographic distribution.** Data had to be replicated across data centers to keep search latency low for users far from the main site.
* **Constant failure.** Running on thousands of commodity servers across data centers, components fail continuously; the system had to treat that as normal and keep serving.

Relational databases sharded by hand were a poor fit for the write rate and operational burden. Dynamo offered the availability and decentralization but only a key/blob interface; Bigtable offered a richer data model and a write-optimized engine but depended on a master, GFS and Chubby. Cassandra aimed for both: no single point of failure and a structured, column-oriented model.

## Key design ideas

### Data model (from Bigtable)

* A table is a distributed multidimensional map indexed by a **row key**: a string with no size restriction, typically 16–36 bytes long.
* Values live in **columns** grouped into **column families**, declared up front, much as in Bigtable. Cassandra also had **super column families**, which nest a column family inside a column (an extra level of map), useful for the inbox index.
* **Every operation on a single row key is atomic per replica**, however many columns it touches.
* Columns within a family can be sorted by name or by time; Inbox Search used time-sorted columns so the most recent messages come first.

The API in the paper is minimal: `insert(table, key, rowMutation)`, `get(table, key, columnName)` and `delete(table, key, columnName)`.

### Partitioning (from Dynamo, with a twist)

Keys are placed on a ring with **consistent hashing** using an **order-preserving hash function**, so data can be kept in key order. Each node owns the range between its predecessor's position and its own. Unlike Dynamo, the paper does **not** use virtual nodes; instead it addresses uneven load by **analyzing load on the ring and moving lightly loaded nodes** to relieve heavily loaded ones. (Later versions of Cassandra added virtual nodes anyway; see [consistent hashing](supp:consistent-hashing).)

### Replication

Each row is replicated on `N` nodes. The node owning the key's range acts as **coordinator** and also sends the data to `N − 1` others, chosen by a replication policy: *Rack Unaware* (the next `N − 1` nodes on the ring), *Rack Aware* or *Datacenter Aware*. For the rack- and datacenter-aware policies, Cassandra elects a **leader using ZooKeeper**, and the leader tells nodes which ranges they replicate. Every node therefore knows every other node's ranges, so any node can route any request.

### Membership and failure detection

Membership spreads by **gossip** (an efficient anti-entropy gossip protocol called Scuttlebutt). Failure detection uses a modified **Φ accrual failure detector**: instead of a yes/no "node is down", each node computes a suspicion level from the observed distribution of heartbeat arrival times, and the system acts when that level crosses a threshold. This adapts automatically to network conditions. Seeds help new nodes join the ring.

### Local persistence (from Bigtable's tablet design)

Each node writes data in a log-structured way:

1. Append the write to a **commit log** on a dedicated disk (so log writes stay sequential).
2. Apply it to an **in-memory structure** (a memtable).
3. When the in-memory structure crosses a size or count threshold, **flush it to disk** as an immutable, sorted file with an index.
4. **Merge files in the background** (compaction).

Reads check memory first, then the files from newest to oldest. A **Bloom filter** per file summarizes its keys so most files can be skipped, and column indexes let a read jump to the right block within a large row. This is the [LSM-tree](supp:storage-engines-and-indexes) design.

## Architecture

```diagram
{
  "title": "Cassandra write path",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client", "x": 0, "y": 3 },
    { "id": "coord", "type": "nosql", "label": "Coordinator node", "x": 2, "y": 3 },
    { "id": "r1", "type": "nosql", "label": "Replica, same DC", "x": 4, "y": 1 },
    { "id": "r2", "type": "nosql", "label": "Replica, remote DC", "x": 4, "y": 5 },
    { "id": "zk", "type": "service", "label": "ZooKeeper leader", "x": 2, "y": 0 },
    { "id": "log", "type": "object-store", "label": "Commit log", "x": 6, "y": 1 },
    { "id": "mem", "type": "cache", "label": "Memtable", "x": 6, "y": 3 },
    { "id": "sst", "type": "object-store", "label": "Sorted data files", "x": 8, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "coord", "label": "insert(key)" },
    { "from": "zk", "to": "coord", "label": "range ownership" },
    { "from": "coord", "to": "r1", "label": "replicate" },
    { "from": "coord", "to": "r2", "label": "replicate" },
    { "from": "r1", "to": "log", "label": "append" },
    { "from": "r1", "to": "mem", "label": "apply" },
    { "from": "mem", "to": "sst", "label": "flush" }
  ]
}
```

The implementation (in Java) is organized around a partitioning module, a membership and failure-detection module, and the storage engine, with request processing structured as stages connected by queues (a staged event-driven architecture). Writes never read before writing and never update files in place, so the write path is almost entirely sequential I/O. At the time of the paper, Inbox Search ran on a cluster of about 150 nodes spread over data centers on the US east and west coasts, storing more than 50 TB.

## Consistency and availability choices

* **Availability first.** There is no master in the read/write path; any node can coordinate any request, and replicas in several data centers keep serving through node and link failures. Like Dynamo, it is an [AP](#cap-theorem) system with [eventual consistency](#eventual-consistency).
* **Tunable consistency.** In the paper, writes wait for a quorum of replicas (or, for throughput-sensitive systems, are replicated asynchronously), and reads go either to the closest replica or to all replicas while waiting for a quorum, depending on the consistency the client asks for. Later versions expose this per request as consistency levels (`ONE`, `QUORUM`, `LOCAL_QUORUM`, `ALL`), so the same cluster can trade latency for consistency per operation ([quorums](supp:consensus-and-quorums)).
* **Conflict resolution by timestamp.** Instead of Dynamo's vector clocks and client-side merging, the paper's read path simply picks the **newest response by timestamp**; Apache Cassandra applies this rule per column (cell), i.e. **last write wins**. The paper notes that Dynamo's approach needs a read before every write to maintain vector clocks, which would hurt a write-heavy workload. Last write wins is simpler for developers but can silently drop concurrent updates ([conflict resolution](supp:conflict-resolution)).
* **Read repair.** When a read finds replicas holding older data, the coordinator schedules a repair of those replicas, as in Dynamo; later versions add background (anti-entropy) repair.

## What to borrow in interviews

* **Mix and match**: Cassandra shows that partitioning/replication and the storage engine are separate design decisions. In an interview you can say "ring-based partitioning like Dynamo, LSM storage like Bigtable" and justify each half.
* **Write-heavy workloads** (messaging indexes, activity feeds, time series, IoT): an append-only commit log + memtable + sorted files sustains very high write rates.
* **Design the partition key and clustering order for the query**, for example `(user_id)` as the partition key with messages sorted by time, so "latest N messages for a user" reads one partition sequentially. Avoid partitions that grow without bound.
* **Multi-datacenter replication** with datacenter-aware placement and local quorums keeps latency low while surviving the loss of a site ([multi-region and disaster recovery](supp:multi-region-and-disaster-recovery)).
* **Adaptive failure detection** (Φ accrual) is a good answer to "how do you decide a node is dead?"

## Limitations and criticisms

* **Last-write-wins** depends on synchronized clocks and loses concurrent updates; counters and read-modify-write operations need special support (Cassandra later added counters and Paxos-based lightweight transactions).
* **Order-preserving partitioning** makes range scans possible but invites hot spots for sequential keys and requires active load balancing; later versions defaulted to random (hash) partitioning with virtual nodes.
* **Eventual consistency** and tombstones for deletes make some workloads tricky: deleted data can reappear if a replica misses a delete and repair does not run before tombstones are purged.
* **Operational complexity**: compaction tuning, repairs and JVM memory management became well-known pain points.
* The paper is short and light on evaluation (a single table of production read latencies); much of what people know as "Cassandra" today (CQL, vnodes, lightweight transactions) came later from the Apache project.

## How it relates to other topics

* [Wide column store](#wide-column-store) and [SQL or NoSQL](#sql-or-nosql) in the primer: Cassandra is the typical choice for very high write volume with simple query patterns.
* [Dynamo](supp:papers/4-dynamo) (ring, gossip, quorums, hinted handoff) and [Bigtable](supp:papers/3-bigtable) (column families, memtables, SSTables) are its two parents.
* [Probabilistic data structures](supp:probabilistic-data-structures) for the per-file Bloom filters.

## Source(s) and further reading

* [Cassandra: A Decentralized Structured Storage System (Lakshman and Malik, LADIS 2009)](https://www.cs.cornell.edu/projects/ladis2009/papers/lakshman-ladis2009.pdf)
* [Cassandra architecture](http://docs.datastax.com/en/cassandra/3.0/cassandra/architecture/archIntro.html) — linked from the primer
* [Apache Cassandra documentation](https://cassandra.apache.org/doc/latest/)
