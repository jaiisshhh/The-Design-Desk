# Database Replication in Depth

The primer introduces [master-slave](#master-slave-replication) and [master-master](#master-master-replication) replication and lists their [disadvantages](#disadvantages-replication): possible data loss if the master fails before replicating, replicas bogged down replaying writes, growing lag, and extra logic to promote a slave. This lesson explains the machinery behind those bullets: when a write counts as replicated, how followers apply the leader's log, how a new follower joins, what really happens during failover, which anomalies replication lag causes and how to fix them, and how read replicas are used to scale reads. In this lesson, *leader/follower* means the same as the primer's *master/slave*. Quorum mathematics and conflict resolution have their own lessons and are only summarized here.

## Why replicate

* **Availability**: if one machine or zone fails, another copy can take over ([fail-over](#fail-over)).
* **Durability**: a committed write that exists on two machines survives the loss of one disk.
* **Read scaling**: many replicas can serve reads that one machine could not.
* **Latency**: a replica near the user (another region) answers reads faster; see [Multi-region architecture and disaster recovery](supp:multi-region-and-disaster-recovery).

Replication is **not a backup**: an accidental `DELETE` or a corrupting bug is replicated faithfully within milliseconds. You still need point-in-time backups.

## Synchronous, asynchronous and semi-synchronous

The key question is **when the leader tells the client "committed"**.

* **Synchronous**: the leader waits until the follower confirms it has the change. A committed write is on at least two machines.
* **Asynchronous**: the leader commits locally and answers immediately; followers catch up when they can.
* **Semi-synchronous**: a middle ground, with two common meanings. (1) One follower is synchronous and the rest asynchronous; if the synchronous one becomes slow, another is promoted to that role. (2) MySQL's semi-synchronous replication: the leader waits until at least one replica has written the transaction's events to its relay log and flushed them to disk (not applied them), and **falls back to asynchronous** if no acknowledgement arrives within `rpl_semi_sync_source_timeout` (10 seconds by default).

| Mode | Commit waits for | If the leader dies right after commit | Write latency | If followers are down |
|---|---|---|---|---|
| Asynchronous | Local disk only | Recent writes can be **lost** | Lowest | Leader keeps going |
| Semi-synchronous | One follower to receive (or apply) | Survives on that follower, unless it had fallen back to async | Plus one round trip to the fastest follower | Leader keeps going (after a timeout, as async) |
| Fully synchronous (all followers) | Every follower | No loss | Plus the round trip to the **slowest** follower | Writes **stop** |

Using the primer's [latency numbers](#latency-numbers-every-programmer-should-know), a round trip within one datacenter is about 0.5 ms, so a synchronous standby in the same region costs little. A cross-continent round trip is about 150 ms, which a synchronous cross-region standby adds to *every* commit. That is the "else, latency vs consistency" half of PACELC ([Consistency models and PACELC](supp:consistency-models-and-pacelc)).

PostgreSQL makes the waiting point configurable through `synchronous_commit`: `remote_write` (the standby received the WAL and handed it to its operating system), `on` (the standby flushed it to disk) and `remote_apply` (the standby replayed it, so reads there see it). `synchronous_standby_names` can require acknowledgements from a set of standbys, for example `ANY 1 (s1, s2)`, so that one slow standby does not block commits.

## Single-leader replication

All writes go to the leader. The leader records each change in a log and streams it to followers, which apply the changes in the same order. Followers serve reads only.

```diagram
{
  "title": "Single-leader replication with read replicas",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "app", "type": "service", "label": "App servers", "x": 2, "y": 3 },
    { "id": "primary", "type": "sql", "label": "Leader (primary)", "x": 4, "y": 1 },
    { "id": "router", "type": "lb", "label": "Read router", "x": 4, "y": 5 },
    { "id": "sync", "type": "sql", "label": "Sync standby", "x": 7, "y": 0 },
    { "id": "r1", "type": "sql", "label": "Async replica 1", "x": 7, "y": 3 },
    { "id": "r2", "type": "sql", "label": "Async replica 2", "x": 7, "y": 5 },
    { "id": "r3", "type": "sql", "label": "Cascaded replica", "x": 9, "y": 6 },
    { "id": "mgr", "type": "monitor", "label": "Failover manager", "x": 2, "y": 0 }
  ],
  "edges": [
    { "from": "client", "to": "app" },
    { "from": "app", "to": "primary", "label": "writes" },
    { "from": "app", "to": "router", "label": "reads" },
    { "from": "primary", "to": "sync", "label": "WAL, sync" },
    { "from": "primary", "to": "r1", "label": "WAL, async" },
    { "from": "primary", "to": "r2", "label": "WAL, async" },
    { "from": "r2", "to": "r3", "label": "relayed WAL" },
    { "from": "router", "to": "r1" },
    { "from": "router", "to": "r2" },
    { "from": "mgr", "to": "primary", "label": "health checks" }
  ]
}
```

### How followers apply the log

| Method | What is shipped | Strengths | Weaknesses |
|---|---|---|---|
| **Statement-based** | The SQL statements themselves | Compact | Non-deterministic statements (`RAND()`, `UUID()`, `SYSDATE()`, `LIMIT` without `ORDER BY`, triggers with side effects) can produce different data on each replica unless the engine pins their values (MySQL logs the timestamp, so `NOW()` replicates safely) |
| **Physical / WAL shipping** | The storage engine's own log: byte changes to pages (PostgreSQL streaming replication) | Exact copy, low overhead, replicas identical down to the page | Tied to the storage format: PostgreSQL does not support log shipping between different major versions, which complicates upgrades; replicas cannot have different indexes or tables |
| **Logical / row-based** | One record per changed row: inserted values, new values for updates, the key for deletes (MySQL `binlog_format=ROW`, PostgreSQL logical replication) | Independent of storage layout; works across versions; consumable by other systems (change data capture into search indexes, caches, warehouses) | Larger log for bulk updates; schema changes need care |

MySQL's default binary log format is row-based; its mixed mode logs most statements as statements and switches to rows for ones it considers unsafe. Logical logs are also how the [transactional outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox) is often relayed via change data capture.

### Adding a new follower without downtime

Copying the data files while the leader keeps writing would produce an inconsistent copy, and locking the leader is unacceptable. Instead:

1. Take a **consistent snapshot** of the leader that is tied to an exact **log position** (PostgreSQL's log sequence number, MySQL's binlog coordinates or GTID set). Tools such as `pg_basebackup` do this online.
2. Copy the snapshot to the new machine and restore it.
3. The follower connects to the leader and requests every change **after that log position**. The leader must retain that much log (PostgreSQL uses replication slots or WAL retention settings for this).
4. When the follower has applied the backlog it is **caught up** and starts streaming like the others. Only then add it to the read pool.

The same procedure rebuilds a failed follower and seeds a replica in a new region.

### Failover

Follower failure is easy: it reconnects and requests changes since the last position it applied. **Leader** failure needs failover, done manually by an operator or automatically:

1. **Detect** that the leader is dead. There is no reliable detector, only timeouts on heartbeats. A short timeout fails over needlessly during a load spike or network blip (and a failover adds load at the worst moment); a long one extends the outage.
2. **Choose a new leader**: usually the follower with the most up-to-date log, chosen by a majority vote or by a controller backed by a consensus store. Patroni, for example, manages PostgreSQL failover using etcd, ZooKeeper or Consul. The mechanics are in [Quorums, leader election and consensus](supp:consensus-and-quorums).
3. **Reconfigure**: point writes at the new leader (update the service-discovery record, virtual IP or proxy), re-point the other followers to stream from it, and make sure the old leader becomes a follower when it returns.

#### What goes wrong

* **Lost writes.** With asynchronous replication, the new leader may lack the last writes the old leader acknowledged. When the old leader returns, its unreplicated writes conflict with the new history and are usually **discarded**, although clients were told they were committed. Your recovery point objective is effectively the replication lag at the time of failure.
* **Collateral damage from discarded writes.** If an auto-increment counter on the new leader reissues ids the old leader had already handed out, and those ids were also stored in a cache or another system, records in different stores now point at different rows.
* **Split brain.** If the old leader was only partitioned, not dead, both nodes may accept writes and the data diverges. Defences: require a majority to hold leadership, use leases, **fence** the old leader (revoke its storage or network access, or reject writes carrying an outdated *fencing token*), or shut it down forcibly (STONITH, "shoot the other node in the head").
* **Flapping**: repeated failovers back and forth when the health check itself is unreliable.

Because of these risks, some teams keep failover manual for the primary database and automate only detection and alerting.

## Replication lag and its anomalies

With asynchronous followers, lag is usually small on a healthy network but **unbounded**: a long-running query on a replica, a burst of writes, a single-threaded apply process or a network problem can push it to seconds or minutes. The definitions of the session guarantees are in [Consistency models and PACELC](supp:consistency-models-and-pacelc#session-guarantees-client-centric); here is what each anomaly looks like and how it is engineered away.

| Anomaly | What the user sees | Fixes |
|---|---|---|
| **Read-your-writes** violated | Edits their profile, reloads, sees the old version | Read the user's *own* data from the leader; or route all of a user's reads to the leader for a window after any write (longer than typical lag); or have the client remember the log position of its last write and read only from a replica that has applied it |
| **Monotonic reads** violated | A new comment appears, then disappears on refresh (second read hit a more-lagged replica) | Route each user to the same replica, for example by hashing the user id; fail over to another replica only when that one is unhealthy |
| **Consistent prefix** violated | Sees an answer before the question it replies to | Matters when data is partitioned and partitions replicate independently: keep causally related writes in the same partition, or track causal dependencies |

Log-position tokens are concrete: after a write, PostgreSQL can return `pg_current_wal_insert_lsn()` (safer than `pg_current_wal_lsn()` when `synchronous_commit` is off); a replica can report `pg_last_wal_replay_lsn()` and the router waits or picks another replica until it has caught up. MySQL offers `WAIT_FOR_EXECUTED_GTID_SET()` for the same purpose. Cross-device read-your-writes (written on a phone, read on a laptop) needs the token to live on the server side, keyed by user.

Monitor lag (PostgreSQL's `pg_stat_replication` view, MySQL's replica status) and alert on it; remove replicas from the read pool when their lag exceeds what the product tolerates.

## Multi-leader replication

Several nodes accept writes and replicate to each other (the primer's master-master). It suits **multi-datacenter** deployments (each region writes locally), **offline clients** (every device is a "leader") and collaborative editing. The cost is **write conflicts**: two leaders can accept changes to the same record concurrently, and they must be detected and resolved by last-write-wins, merging, CRDTs or by avoiding them (route each user's writes to a home region). All of that is covered in [Conflict resolution](supp:conflict-resolution). Topologies (ring, star, all-to-all) affect how writes travel: ring and star break if one node fails, and all-to-all can deliver causally related writes out of order.

## Leaderless replication

Dynamo-style systems (Cassandra, Riak) have no leader. The client, or a coordinator node acting for it, sends each write to all `N` replicas of a key and treats it as successful after `W` acknowledgements; reads query `R` replicas and use the newest version, with `W + R > N` making the read and write sets overlap. During failures, some of these systems (Riak by default; Cassandra only at consistency level `ANY`) use **sloppy quorums**: substitute nodes accept writes and pass them on later (**hinted handoff**), which keeps writes available but breaks the `W + R > N` overlap until the hints are delivered. Cassandra also stores hints, but they do not count toward the consistency level. In all of them, replicas that missed writes are fixed by **read repair** and background anti-entropy. The arithmetic and caveats are in [Quorums, leader election and consensus](supp:consensus-and-quorums#read-and-write-quorums); concurrent writes are resolved with version vectors as in [Conflict resolution](supp:conflict-resolution).

| | Single-leader | Multi-leader | Leaderless |
|---|---|---|---|
| Who accepts writes | One leader | Several leaders | Any replica (quorum) |
| Write conflicts | None (one order) | Yes, must be resolved | Yes, resolved by versions/LWW |
| Leader failure | Failover required | Other leaders continue | No failover concept |
| Strong consistency possible | Yes (read from leader / sync) | Hard | Limited, even with quorums |
| Typical systems | PostgreSQL, MySQL, MongoDB replica sets | Multi-region active-active setups, offline-first apps | Cassandra, Riak |

## Read replicas for scaling reads

Read-heavy workloads (often 10:1 or more reads to writes in interview problems) can add followers to serve reads.

* **Routing**: the application or a proxy sends writes and read-your-writes-sensitive reads to the leader, everything else to replicas, using one of the fixes above.
* **Replicas do not scale writes.** Every replica replays every write, so if the leader is write-bound, replicas do not help; that needs [partitioning](supp:topics/partitioning-in-depth). The primer's point that replicas can get "bogged down" replaying writes is why some replicas are reserved for analytics or failover only.
* **Apply throughput**: the leader executes many transactions in parallel, but a follower may apply them with far less parallelism (a primer disadvantage). MySQL replicas can apply transactions with multiple worker threads; PostgreSQL replays physical WAL in a single process, which keeps up well because it applies page changes rather than re-running queries. Either way, a write-heavy leader can outrun its replicas.
* **Fan-out**: each follower streams from the leader, consuming its network and CPU. Beyond a handful, use **cascading replicas** (followers of followers, the primer's tree), accepting extra lag per hop.
* **Replicas vs caches**: a cache in front of the database ([Distributed caching](supp:topics/distributed-caching)) absorbs hot reads more cheaply; replicas suit queries too varied to cache. Large systems use both.

You can watch lag, stale reads and failover data loss in the [replication visualizer](/toolkit/replication).

### Disadvantage(s): replication

* Asynchronous replication trades durability for latency: acknowledged writes can be lost on failover.
* Synchronous replication couples write availability and latency to the replicas.
* Failover is the riskiest moment in the system's life: split brain, lost writes and misjudged timeouts.
* Every replica adds hardware, monitoring and operational work, and stale reads become a product decision.

## In an interview

* State the mode explicitly: "one synchronous standby in another zone for zero data loss on failover, two asynchronous read replicas for read scaling."
* When you add read replicas, immediately address **read-your-writes**: "a user's own profile reads go to the leader for a few seconds after they write."
* Describe failover in three steps (detect, elect, reconfigure) and name the two dangers: lost writes with async replication and split brain, prevented by majority-based election and fencing.
* Know when to leave single-leader: multiple write regions or offline clients (multi-leader), or very high write availability with tunable consistency (leaderless).
* Do the arithmetic: a 50,000 reads/s workload with replicas that each handle about 10,000 reads/s needs at least five replicas, plus headroom for one failure.

## Source(s) and further reading

* [Log-shipping standby servers: streaming and synchronous replication (PostgreSQL documentation)](https://www.postgresql.org/docs/current/warm-standby.html)
* [Logical replication (PostgreSQL documentation)](https://www.postgresql.org/docs/current/logical-replication.html)
* [Semisynchronous replication (MySQL documentation)](https://dev.mysql.com/doc/refman/8.0/en/replication-semisync.html) and [Replication formats](https://dev.mysql.com/doc/refman/8.0/en/replication-formats.html)
* [Patroni: PostgreSQL high availability with a distributed configuration store](https://github.com/patroni/patroni)
* [Dynamo: Amazon's highly available key-value store](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) — linked from the primer
* [Multi-master replication](https://en.wikipedia.org/wiki/Multi-master_replication) and [Scalability, availability, stability, patterns](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/) — linked from the primer
* [AlgoMaster: Database Replication](https://algomaster.io/learn/system-design/database-replication)
* [AlgoMaster: How to Scale a Database](https://blog.algomaster.io/p/system-design-how-to-scale-a-database)
