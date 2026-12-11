# Paper Notes: The Google File System

*Ghemawat, Gobioff and Leung, SOSP 2003.* The primer lists the Google File System among its [real world architectures](#real-world-architectures), and it sits underneath the next two papers in this module: MapReduce read its input from GFS, and Bigtable stored its logs and data files there. These notes summarize the design in our own words and pull out what is useful in an interview.

## The problem it solved

In the early 2000s Google was crawling and indexing the web on thousands of cheap commodity machines. Existing distributed file systems were designed around assumptions that did not match this workload, so the GFS team started from their own observations:

* **Failures are normal, not exceptional.** With thousands of disks and machines, something is always broken: disks, memory, network, power, operating system bugs and human mistakes. Monitoring, error detection and automatic recovery must be built in.
* **Files are huge.** Multi-gigabyte files holding many application objects were common; billions of tiny files were not the target.
* **Most writes append.** Files were mostly written once by appending large sequential records (crawl results, logs, intermediate data) and then read, usually sequentially. Random overwrites were rare.
* **Many producers append to the same file at once**, for example many workers writing results into one output file used as a queue.
* **Sustained bandwidth matters more than latency** for these batch workloads.

They also controlled both the file system and its applications, so they could relax the POSIX interface and push some responsibility (for example tolerating duplicate records) up into application libraries.

## Key design ideas

* **Large, fixed-size chunks.** Files are split into **64 MB chunks**, each identified by a globally unique 64-bit *chunk handle* and stored as an ordinary Linux file on a *chunkserver*. Large chunks mean fewer metadata entries, fewer client-to-master interactions, and long-lived TCP connections to chunkservers. The downside is that a small file is a single chunk, which can become a hot spot if many clients read it.
* **Replication.** Each chunk is stored on several chunkservers, **three by default**, placed across racks so a rack switch or power failure cannot take out every copy.
* **A single master for metadata.** One master keeps the namespace, the file-to-chunk mapping and the location of every replica **in memory**. That makes metadata operations fast and global decisions (placement, re-replication, rebalancing) simple. Less than 64 bytes of metadata per chunk keeps the in-memory approach viable.
* **Keep the master off the data path.** Clients ask the master which chunkservers hold a chunk, cache the answer, then read and write data directly with chunkservers. The master never relays file data, so a single master does not become a bandwidth bottleneck.
* **Chunk locations are not persisted.** The master learns them by asking chunkservers at start-up and through regular heartbeat messages. The chunkserver is the authority on what it stores, which removes a whole class of consistency problems between master and chunkservers.
* **Operation log + checkpoints.** Namespace and file-to-chunk changes are recorded in an operation log, replicated to remote machines and flushed before the client sees success. The master periodically checkpoints its state so recovery only replays the recent log. This is the [write-ahead log](supp:storage-engines-and-indexes) idea applied to metadata.

## Architecture

```diagram
{
  "title": "GFS read and write paths",
  "nodes": [
    { "id": "client", "type": "client", "label": "GFS client library", "x": 0, "y": 3 },
    { "id": "master", "type": "service", "label": "GFS master", "x": 3, "y": 1 },
    { "id": "oplog", "type": "sql", "label": "Operation log", "x": 5, "y": 0 },
    { "id": "shadow", "type": "service", "label": "Shadow master", "x": 5, "y": 2 },
    { "id": "primary", "type": "object-store", "label": "Primary replica", "x": 4, "y": 4 },
    { "id": "sec1", "type": "object-store", "label": "Secondary replica A", "x": 6, "y": 4 },
    { "id": "sec2", "type": "object-store", "label": "Secondary replica B", "x": 8, "y": 4 }
  ],
  "edges": [
    { "from": "client", "to": "master", "label": "chunk locations" },
    { "from": "master", "to": "oplog", "label": "log mutations" },
    { "from": "oplog", "to": "shadow", "label": "replay" },
    { "from": "client", "to": "primary", "label": "data + write" },
    { "from": "primary", "to": "sec1", "label": "pipelined data" },
    { "from": "sec1", "to": "sec2", "label": "pipelined data" },
    { "from": "master", "to": "primary", "label": "lease" }
  ]
}
```

**Reads.** The client converts (file name, byte offset) into a chunk index, asks the master for the chunk handle and replica locations, caches them, and reads from the closest replica.

**Writes and leases.** For each chunk being mutated, the master grants a **lease** (initially 60 seconds, renewable) to one replica, which becomes the **primary**. The primary picks a serial order for all mutations to that chunk, and the secondaries apply them in the same order. Leases let the master delegate ordering without being involved in every write, and if the primary disappears the master simply waits for the lease to expire before granting a new one, avoiding two primaries.

**Separating data flow from control flow.** The client pushes the data to all replicas first, along a chain of chunkservers chosen by network distance, with each server forwarding bytes as soon as it receives them (pipelining). Only then does the client send the write request to the primary. This uses every machine's outbound bandwidth instead of making the client send three copies.

**Record append.** Instead of writing at an offset the client chooses, the client says "append this record" and GFS picks the offset. GFS guarantees the record is appended **atomically at least once**. If an append fails on some replica, the client retries, so some replicas may contain duplicates or padding. Applications cope by adding checksums and unique record ids and skipping duplicates when reading.

**Housekeeping.** Deleted files are renamed to a hidden name and reclaimed lazily by background garbage collection (after three days by default). Chunk **version numbers** let the master detect stale replicas that missed mutations while their server was down. Each chunkserver checksums its data in 64 KB blocks to detect corruption. Snapshots use copy-on-write. "Shadow" masters replay the log to offer read-only access if the primary master is down.

## Consistency and availability choices

GFS deliberately offers a **relaxed consistency model**. Metadata changes are atomic and ordered by the master. For file data, the paper distinguishes regions that are *consistent* (all clients see the same bytes) from those that are also *defined* (clients see exactly what one mutation wrote). Concurrent successful writes can leave a region consistent but undefined (a mix of fragments), and failed writes can leave it inconsistent. Record append gives a defined record at least once, possibly with duplicates around it.

This is a conscious trade: simpler, faster mutation logic and high availability, in exchange for pushing duplicate handling into applications. Availability comes from replication, fast restart of the master and chunkservers, shadow masters, and automatic re-replication when chunkservers fail.

## What to borrow in interviews

* **Separate metadata from data.** A small, strongly consistent metadata service plus a large fleet of dumb storage nodes is the shape of most blob stores and distributed file systems ([blob and object storage](supp:blob-and-object-storage)).
* **Keep the coordinator off the hot path.** Clients fetch locations once, cache them, and talk to storage nodes directly.
* **Leases for single-writer ordering.** A time-bounded lease is a cheap way to give one node authority while avoiding split brain ([quorums, leader election and consensus](supp:consensus-and-quorums)).
* **Design for failure as the normal case:** replication across racks, checksums, versioning to spot stale replicas, and background re-replication.
* **At-least-once plus idempotent readers** is often simpler than exactly-once ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).

## Limitations and criticisms

* **The single master** limits the number of files (all metadata must fit in one machine's memory) and the rate of metadata operations. It worked for a modest number of huge files, but workloads with many small files and latency-sensitive applications strained it. Google later replaced GFS with a successor system, Colossus, which distributes metadata.
* **Master fail-over depended on machinery outside GFS**: shadow masters were read-only, and if the master's machine failed, external monitoring infrastructure had to start a new master elsewhere from the replicated operation log.
* **The relaxed consistency model** pushes complexity to every application; duplicates and padding are surprising to developers used to POSIX semantics.
* **Small files gain nothing from 64 MB chunks**: a one-chunk file lives on only a few chunkservers, which become hot spots when many clients read it at once (the paper's workaround was a higher replication factor for such files).
* **Batch-oriented**: optimized for throughput, not for low-latency random access.

## How it relates to other topics

* **HDFS** (Hadoop's file system, also linked from the primer) follows the same design: a NameNode for metadata, DataNodes for blocks, large blocks and three replicas by default.
* [Master-slave replication](#master-slave-replication) and [fail-over](#fail-over): the primary/secondary replica roles and the master's lease mechanism.
* [Availability patterns](#availability-patterns): designing so that individual machine failures are invisible.
* Later papers in this module build on GFS: [MapReduce](supp:papers/2-mapreduce) schedules work near GFS replicas, and [Bigtable](supp:papers/3-bigtable) stores its SSTables and commit logs in GFS.

## Source(s) and further reading

* [The Google File System (Ghemawat, Gobioff and Leung, SOSP 2003)](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/gfs-sosp2003.pdf) — linked from the primer
* [HDFS architecture (Apache Hadoop documentation)](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HdfsDesign.html)
* [Google File System (Wikipedia)](https://en.wikipedia.org/wiki/Google_File_System)
