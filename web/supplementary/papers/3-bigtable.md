# Paper Notes: Bigtable

*Chang, Dean, Ghemawat and others, OSDI 2006.* The primer's [wide column store](#wide-column-store) lesson introduces Bigtable as the first wide column store and the ancestor of HBase and (in its data model) Cassandra. This note explains the paper's design: a sorted, sparse map split into tablets, stored as immutable files in [GFS](supp:papers/1-gfs) and coordinated through the Chubby lock service.

## The problem it solved

Google had many applications with very different needs: the web index (huge rows, batch updates, throughput-oriented), Google Earth imagery, Google Analytics, personalized search and others. Some needed bulk processing over petabytes; others needed millisecond lookups to serve users. Building and operating a separate storage system for each did not scale, and a commercial relational database was not designed for this size or for thousands of commodity machines.

Bigtable aimed to be one storage system that is widely applicable, scales to petabytes and thousands of servers, performs well, and stays available, while offering a deliberately simpler data model than a full relational database.

## Key design ideas

### The data model

The paper describes a Bigtable as a sparse, distributed, persistent, multi-dimensional **sorted map**:

```text
(row key: string, column key: string, timestamp: int64) → value: uninterpreted bytes
```

* **Rows.** Row keys are arbitrary strings (up to 64 KB). Every read or write under a single row key is **atomic**, however many columns it touches; there are no general multi-row transactions. Rows are kept in **lexicographic order**, and the row range is dynamically split into **tablets**, the unit of distribution and load balancing. Clients exploit the ordering: the paper's *Webtable* example stores pages under reversed host names (`com.cnn.www`) so all pages of a domain are adjacent and cheap to scan.
* **Column families.** Columns are grouped into families (`anchor:`, `contents:`), written as `family:qualifier`. Families are declared up front and kept few in number; qualifiers within a family are unlimited and created on the fly, which is why tables are *sparse*. Access control and disk/memory accounting happen per family.
* **Timestamps.** Each cell can hold multiple versions indexed by a 64-bit timestamp, newest first. Per-family garbage-collection settings keep the last *n* versions or only versions newer than some age.

### Building blocks

* **GFS** stores the commit logs and data files, providing replication and durability.
* **SSTables**: Google's immutable file format, a persistent ordered map from keys to values, made of blocks (64 KB by default) plus a block index loaded into memory. A lookup needs at most one disk seek once the index is in memory.
* **Chubby**, a highly available lock service built on Paxos with five replicas. Bigtable uses it to ensure there is **at most one active master**, to store the bootstrap location of the data, to discover and track tablet servers, and to store schema and access-control information. If Chubby is unavailable for long, Bigtable becomes unavailable too.

## Architecture

```diagram
{
  "title": "Bigtable serving path",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client library", "x": 0, "y": 3 },
    { "id": "chubby", "type": "service", "label": "Chubby (Paxos)", "x": 2, "y": 0 },
    { "id": "master", "type": "scheduler", "label": "Bigtable master", "x": 4, "y": 0 },
    { "id": "meta", "type": "nosql", "label": "METADATA tablets", "x": 2, "y": 2 },
    { "id": "ts1", "type": "service", "label": "Tablet server 1", "x": 4, "y": 3 },
    { "id": "ts2", "type": "service", "label": "Tablet server 2", "x": 4, "y": 5 },
    { "id": "mem", "type": "cache", "label": "Memtable", "x": 6, "y": 2 },
    { "id": "gfs", "type": "object-store", "label": "GFS: log + SSTables", "x": 7, "y": 4 }
  ],
  "edges": [
    { "from": "client", "to": "chubby", "label": "root location" },
    { "from": "client", "to": "meta", "label": "find tablet" },
    { "from": "client", "to": "ts1", "label": "read / write" },
    { "from": "master", "to": "ts1", "label": "assign tablets" },
    { "from": "master", "to": "ts2", "label": "assign tablets" },
    { "from": "chubby", "to": "master", "label": "master lock" },
    { "from": "ts1", "to": "mem" },
    { "from": "ts1", "to": "gfs", "label": "commit log" },
    { "from": "mem", "to": "gfs", "label": "minor compaction" }
  ]
}
```

**Components.** A client library, one **master**, and many **tablet servers**. The master assigns tablets to tablet servers, detects servers joining and leaving (through Chubby), balances load, garbage-collects unused GFS files and handles schema changes. Each tablet server manages roughly ten to a thousand tablets and splits tablets that grow too large (each tablet holds roughly 100–200 MB by default). Clients read and write directly with tablet servers and **never send data through the master**, so the master is lightly loaded.

**Finding a tablet.** Tablet locations form a three-level hierarchy, similar to a B+ tree: a Chubby file points to the **root tablet**, which indexes the **METADATA tablets**, which index every user tablet. Clients cache locations and only walk the hierarchy on a miss or a stale entry.

**Writes.** A mutation is checked for authorization, appended to the tablet server's **commit log** in GFS (group commit batches small writes), and then inserted into an in-memory sorted buffer, the **memtable**.

**Reads.** A read merges the memtable with the tablet's SSTables. Because both are sorted, the merge is efficient.

**Compactions.**

* **Minor compaction**: when the memtable reaches a size threshold, it is frozen and written to GFS as a new SSTable, which bounds memory use and the amount of log to replay after a crash.
* **Merging compaction**: periodically merges a few SSTables and the memtable into one, bounding how many files a read must consult.
* **Major compaction**: rewrites all SSTables of a tablet into exactly one, finally dropping deleted data (deletes are recorded as markers until then).

This is the **LSM-tree** structure described in [storage engines and indexes](supp:storage-engines-and-indexes).

**Refinements.** *Locality groups* store chosen column families in separate SSTables so a scan reads only what it needs, and can be kept in memory. Other refinements include per-group **compression**, a two-level cache (a scan cache for key/values and a block cache for SSTable blocks), and optional **Bloom filters** on the SSTables of a locality group that let a read skip SSTables that cannot contain a row/column pair ([probabilistic data structures](supp:probabilistic-data-structures)). To avoid many small log files in GFS, each tablet server writes **one commit log** shared by all its tablets; on recovery the log is sorted by tablet so each new owner reads only its part. Because SSTables are immutable, reads need no locking on them, and splitting a tablet just lets the children share the parent's files.

## Consistency and availability choices

* **Single-row atomicity** is the only transactional guarantee. That keeps the system simple and fast and suffices for many applications, but cross-row invariants are the application's problem.
* Each tablet is served by **exactly one tablet server** at a time, so reads of a row are strongly consistent; there is no conflict resolution between replicas at the Bigtable level, because durability is delegated to GFS replication.
* The price is **availability during reassignment**: when a tablet server dies, its tablets are unavailable until the master reassigns them and the new server replays the log. Chubby is a hard dependency; the paper reports a small fraction of server hours affected by Chubby unavailability. In CAP terms this is a consistency-first (CP) design.

## What to borrow in interviews

* **Design the row key for the access pattern.** Sorted keys allow range scans; reversed domains, prefixes like `user_id#timestamp`, and salting to avoid hot ranges are classic wide-column interview points.
* **Range partitioning with automatic splits** and a metadata index is the main alternative to [consistent hashing](supp:consistent-hashing); it keeps order at the cost of a directory service and potential hot ranges.
* **Delegate durability**: a stateless-ish serving layer on top of a replicated file system makes fail-over a matter of reassigning ownership.
* **Use a coordination service** (Chubby, ZooKeeper, etcd) for master election and membership rather than inventing your own ([quorums, leader election and consensus](supp:consensus-and-quorums)).
* **Memtable + immutable sorted files + compaction** is the go-to answer for write-heavy storage.

## Limitations and criticisms

* **No multi-row or cross-table transactions and no secondary indexes**, which pushed complexity into applications. Google later built Megastore and Percolator on top of Bigtable, and [Spanner](supp:papers/7-spanner) partly to fill this gap.
* **Single-server ownership** means recovery time after a tablet server failure, and hot rows cannot be spread across servers.
* **Dependency on Chubby and GFS**: an outage of either affects Bigtable.
* **Sequential row keys** (timestamps) concentrate writes on the last tablet.
* Schema design is unusual for developers used to SQL; poor key design is the most common performance problem.

## How it relates to other topics

* [Wide column store](#wide-column-store) and [NoSQL](#nosql): Bigtable is the reference design. **HBase** is the open-source clone on HDFS; **Cassandra** borrowed its data model and storage engine but used [Dynamo](supp:papers/4-dynamo)'s ring for distribution ([Cassandra paper notes](supp:papers/5-cassandra)).
* [Sharding](#sharding) by key range, and [denormalization](#denormalization): Bigtable schemas store data in the shape it will be read.
* [MapReduce](supp:papers/2-mapreduce) jobs read from and write to Bigtable for bulk processing.

## Source(s) and further reading

* [Bigtable: A Distributed Storage System for Structured Data (Chang et al., OSDI 2006)](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf) — linked from the primer
* [The Chubby lock service for loosely-coupled distributed systems](http://static.googleusercontent.com/external_content/untrusted_dlcp/research.google.com/en/us/archive/chubby-osdi06.pdf) — linked from the primer
* [Apache HBase reference guide](https://hbase.apache.org/book.html)
