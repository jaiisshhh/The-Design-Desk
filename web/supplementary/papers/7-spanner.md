# Paper Notes: Spanner

*Corbett, Dean, Epstein and others, OSDI 2012.* The primer lists Spanner as a globally distributed database from Google in its [real world architectures](#real-world-architectures). Several supplementary lessons refer to it: TrueTime in [conflict resolution](supp:conflict-resolution), two-phase commit over Paxos groups in [distributed transactions](supp:distributed-transactions-and-idempotency), and "external consistency" in [consistency models](supp:consistency-models-and-pacelc). This note explains how those pieces fit together, and why a database decided to expose clock uncertainty as an API.

## The problem it solved

[Bigtable](supp:papers/3-bigtable) scaled well but offered only single-row transactions and eventual consistency between data centers, which made complex, evolving applications hard to write. Megastore, Google's layer on top of Bigtable, added schemas and synchronous replication but had poor write throughput. Meanwhile Google's advertising backend (F1) ran on manually sharded MySQL, and resharding it was a long, risky project.

Applications wanted: **SQL-like queries and schemas**, **general-purpose transactions across rows and machines**, **synchronous replication across data centers** for high availability and disaster tolerance, control over where data is placed for latency, and automatic resharding as data grows. Spanner set out to provide all of that at global scale.

## Key design ideas

* **Data is split into many Paxos groups.** Data is divided into *tablets* (here, a set of key ranges stored with timestamps), and each tablet is replicated across data centers by its own **Paxos** state machine. Each Paxos group has a long-lived **leader** holding a time-based lease (10 seconds by default). Writes go through the leader and are committed once a majority of replicas have logged them ([quorums, leader election and consensus](supp:consensus-and-quorums)).
* **Multi-version data with timestamps.** Every value is stored with a commit timestamp, so reads can be served as of any recent point in time without locks.
* **Two-phase locking and two-phase commit on top of Paxos.** The leader of each group holds a lock table for concurrency control. A transaction that touches several groups runs **two-phase commit**, where each participant is itself a Paxos group. Because the coordinator and participants are replicated, 2PC no longer blocks for long when one machine fails, which removes its classic weakness.
* **TrueTime.** A clock API that returns an **interval** instead of a single time:
    * `TT.now()` returns `[earliest, latest]`, guaranteed to contain the true absolute time;
    * `TT.after(t)` is true if `t` has definitely passed; `TT.before(t)` is true if `t` has definitely not arrived.
  It is implemented with **GPS receivers and atomic clocks** as time masters in every data center (two independent failure modes), and a daemon on each machine that polls several masters. The uncertainty `ε` (half the interval width) grows between polls as local clock drift is assumed at a conservative rate, then shrinks after each poll; the paper reports it was typically between about 1 and 7 ms.
* **Commit wait.** The coordinator chooses a commit timestamp `s` no smaller than `TT.now().latest`, then **waits until `TT.after(s)` is true** before letting anyone see the commit. After the wait, `s` is guaranteed to be in the past everywhere, so any transaction that starts afterwards gets a larger timestamp. The paper puts the expected wait at no less than `2ε̄` (twice the average uncertainty), and it is typically overlapped with Paxos communication.
* **Directories and placement.** Keys sharing a common prefix form a *directory*, the unit of data placement. Directories can be moved between Paxos groups in the background (for load or to bring data closer to users), and applications can specify replication and placement policies (how many replicas, in which regions).
* **A semi-relational data model.** Tables have schemas, primary keys and a SQL-like query language. Child tables can be **interleaved** in their parent (`INTERLEAVE IN PARENT`), so a customer's rows and their orders are stored together in one directory and most transactions stay local.

## Architecture

```diagram
{
  "title": "Spanner transaction across two Paxos groups",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client", "x": 0, "y": 3 },
    { "id": "proxy", "type": "lb", "label": "Location proxy", "x": 2, "y": 3 },
    { "id": "coord", "type": "sql", "label": "Group A leader (coord)", "x": 4, "y": 2 },
    { "id": "part", "type": "sql", "label": "Group B leader", "x": 4, "y": 5 },
    { "id": "a2", "type": "sql", "label": "Group A replica (EU)", "x": 7, "y": 1 },
    { "id": "b2", "type": "sql", "label": "Group B replica (Asia)", "x": 7, "y": 6 },
    { "id": "tt", "type": "monitor", "label": "TrueTime masters", "x": 6, "y": 3 },
    { "id": "colossus", "type": "object-store", "label": "Colossus storage", "x": 9, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "proxy", "label": "locate data" },
    { "from": "client", "to": "coord", "label": "commit" },
    { "from": "client", "to": "part", "label": "commit" },
    { "from": "part", "to": "coord", "label": "prepared (ts)" },
    { "from": "coord", "to": "a2", "label": "Paxos" },
    { "from": "part", "to": "b2", "label": "Paxos" },
    { "from": "coord", "to": "tt", "label": "TT.now()" },
    { "from": "a2", "to": "colossus" },
    { "from": "b2", "to": "colossus" }
  ]
}
```

In the diagram the client has buffered its writes, picked group A as coordinator, and sent a commit message to the leader of every group involved. Group B's leader takes its write locks, logs a prepare record through Paxos and reports its prepare timestamp to A. A then chooses a commit timestamp no smaller than every prepare timestamp, logs the commit through Paxos, performs commit wait, and the participants apply the writes and release their locks.

A Spanner deployment is a **universe** divided into **zones**, one or more per data center (a zone is the unit of administrative deployment and of physical isolation). Each zone has a *zonemaster* that assigns data to between one hundred and several thousand *spanservers*, which serve the data, and *location proxies* that tell clients which spanserver holds their data. Each spanserver hosts between 100 and 1,000 tablets, storing their B-tree-like files and write-ahead logs in **Colossus**, the successor to [GFS](supp:papers/1-gfs). A *placement driver* moves data between zones automatically.

### Transaction types

| Type | Concurrency control | Where it can run |
|---|---|---|
| **Read-write transaction** | Pessimistic two-phase locking at the leaders (wound-wait to avoid deadlock); writes buffered at the client until commit; 2PC if several groups are involved; commit wait | Leaders only |
| **Read-only transaction** | Lock-free, at a system-chosen timestamp that is guaranteed to see every committed transaction | Any replica that is sufficiently up to date |
| **Snapshot read** | Lock-free, at a timestamp chosen by the client (for example "10 seconds ago") | Any sufficiently up-to-date replica |

Each replica tracks a **safe time**: the highest timestamp up to which it knows its data is complete. A replica can serve a read at timestamp `t` if `t` is at or below its safe time, so most reads avoid both locks and the leader.

## Consistency and availability choices

* **External consistency** (strict serializability): if transaction T1 commits before T2 starts in real time, T2's commit timestamp is larger, and every reader sees them in that order. This is the strongest guarantee on the [consistency spectrum](supp:consistency-models-and-pacelc), obtained across the globe.
* Spanner is a **CP** system: a Paxos group that loses its majority cannot accept writes. It achieves very high practical availability by replicating across several zones and regions, so losing one data center does not lose a majority. Eric Brewer later argued that, because Google controls its network and Spanner's measured availability exceeds five nines, Spanner can claim to be "effectively CA" while remaining technically CP (see the further reading).
* In **PACELC** terms it chooses consistency over latency even without partitions: every write pays for a Paxos majority round trip (possibly across regions) plus commit wait.
* Clock uncertainty is a correctness input: if TrueTime's bounds were violated, external consistency could break. That is why the time infrastructure uses two independent sources and machines with misbehaving clocks are evicted.

## What to borrow in interviews

* **Shard + consensus per shard**: "each shard is a Raft/Paxos group, and cross-shard transactions use 2PC between group leaders" is the standard design for a distributed SQL database (Spanner, CockroachDB, YugabyteDB, TiDB).
* **Read-only work without locks** using multi-version data and snapshot timestamps.
* **Co-locate data that is used together** (interleaved tables, directories) so most transactions touch one group.
* **Make uncertainty explicit**: rather than pretending clocks are synchronized, bound the error and wait it out. Without atomic clocks, systems use hybrid logical clocks and other techniques with weaker guarantees ([conflict resolution](supp:conflict-resolution)).
* **Know the cost**: global strong consistency means write latency of at least one cross-region majority round trip. Use it for money, inventory and identity, not for view counters ([multi-region and disaster recovery](supp:multi-region-and-disaster-recovery)).

## Limitations and criticisms

* **Write latency** is bounded below by Paxos round trips across the replicas' regions plus commit wait; geographically spread configurations are slow for writes.
* **Specialized hardware**: TrueTime depends on GPS and atomic clocks and careful operations, which most organisations cannot replicate. Open-source alternatives trade some guarantees or latency instead.
* **Complexity**: Paxos, 2PC, locking, leases, safe time and resharding all interact; the paper itself is dense, and its SQL support was limited at the time (later expanded considerably).
* **Pessimistic locking** for read-write transactions can limit throughput for highly contended rows, and long-running transactions hold locks across wide-area round trips.

## How it relates to other topics

* [CAP theorem](#cap-theorem) and [strong consistency](#strong-consistency) in the primer.
* [Quorums, leader election and consensus](supp:consensus-and-quorums) for Paxos and leases; [distributed transactions](supp:distributed-transactions-and-idempotency) for 2PC and why Spanner can use it.
* [Bigtable](supp:papers/3-bigtable) is its predecessor; [Dynamo](supp:papers/4-dynamo) is the opposite end of the design space (always writeable, eventually consistent).
* [Sharding](#sharding) and [federation](#federation): Spanner automates the resharding that F1's MySQL deployment had to do by hand.

## Source(s) and further reading

* [Spanner: Google's Globally-Distributed Database (Corbett et al., OSDI 2012)](http://research.google.com/archive/spanner-osdi2012.pdf) — linked from the primer
* [Spanner, TrueTime and the CAP Theorem (Brewer, 2017)](https://research.google/pubs/spanner-truetime-and-the-cap-theorem/)
* [Paxos Made Simple (Lamport)](https://lamport.azurewebsites.net/pubs/paxos-simple.pdf)
* [Consistency models (Jepsen)](https://jepsen.io/consistency)
* [Spanner (Wikipedia)](https://en.wikipedia.org/wiki/Spanner_(database))
