# Partitioning and Sharding in Depth

The primer's [sharding](#sharding) section explains the payoff of splitting data across databases (less traffic per database, smaller indexes, parallel writes) and warns about lopsided shards, rebalancing and cross-shard joins. Its [federation](#federation) section splits databases by function instead. This lesson goes underneath both: the main partitioning strategies and their trade-offs, how to choose a shard key, what happens to secondary indexes, how data is rebalanced and requests routed, how to handle cross-shard queries, and how to reshard a system that cannot go offline. It ends with a worked example. Consistent hashing and scatter-gather have their own lessons and are linked rather than repeated.

## Partitioning vs sharding: terminology

* **Partitioning** is the general idea: split one dataset into disjoint pieces so that each record belongs to exactly one piece. It can happen *inside* one database server (PostgreSQL's declarative table partitioning splits a big table into child tables on the same machine, mainly for pruning and easy deletion of old data).
* **Sharding** usually means horizontal partitioning *across machines*, where each shard is a separate database server (or replica set) holding a subset of rows.

Systems use different words for the same unit: a *shard* in MongoDB and Elasticsearch, a *partition* in Kafka, a *region* in HBase, a *tablet* in Bigtable, a *token range* or *vnode* in Cassandra, a *hash slot* in Redis Cluster. Partitioning is almost always combined with [replication](supp:topics/replication-in-depth): each partition has its own leader and followers, so one machine typically holds the leader of some partitions and followers of others.

## Vertical vs horizontal partitioning

| | Vertical partitioning | Horizontal partitioning (sharding) |
|---|---|---|
| Splits by | Columns or whole tables | Rows |
| Example | Move rarely read `bio` and `avatar_blob` columns out of `users`; or put `forums`, `users`, `products` in separate databases (the primer's federation) | Users with ids in partition 0–1023 on shard A, 1024–2047 on shard B |
| Helps with | Wide rows, mixed hot and cold columns, separating teams' data | Tables too large or write-heavy for one machine |
| Limit | One table can still outgrow a machine | Cross-shard queries, joins, transactions |

Most large systems do both: federate by function first, then shard the few tables that keep growing.

## Partitioning strategies

**Range partitioning** assigns contiguous key ranges to partitions (`A–F`, `G–M`, … or dates by month). Keys stay sorted, so range scans touch few partitions. Bigtable, HBase and MongoDB's ranged sharding work this way.

**Hash partitioning** applies a hash function to the key and assigns hash ranges (or `hash mod P` for a fixed `P`) to partitions. Even, skew-free spread of keys, but neighbouring keys land far apart, so range queries must ask every partition. Cassandra and MongoDB's hashed sharding use it.

**Consistent hashing** is hash partitioning designed so that adding or removing a node moves only about `1/N` of the keys; see [Consistent hashing](supp:consistent-hashing).

**Directory (lookup-based) partitioning** keeps an explicit table `key → shard`, often per tenant or per logical partition. Any placement is possible, and individual keys can be moved, but the directory must be highly available, fast (cached) and consistent.

**Geographic partitioning** places each user's data in a region near them (the primer's example of sharding users by location). It cuts latency and can satisfy data-residency laws, but regions differ wildly in size and users travel.

**Compound keys** combine strategies. In Cassandra's `PRIMARY KEY ((user_id), created_at)`, `user_id` is hashed to choose the partition and rows within it are sorted by `created_at`, so "latest 20 posts of a user" is one sequential read on one node. DynamoDB's partition key plus sort key works the same way.

| Strategy | Pros | Cons | Good fit |
|---|---|---|---|
| Range | Efficient range scans; easy to split hot ranges | Sequential keys (timestamps, auto-increment ids) send all inserts to the last partition; needs metadata | Time series with a bucketed prefix, ordered scans |
| Hash | Even distribution of keys | Range queries scatter; `mod N` breaks when N changes | Point lookups by id |
| Consistent hashing | Adding a node moves ~1/N of keys; vnodes smooth load | Still no range queries; membership must be agreed | Caches, key-value stores |
| Directory | Full control, per-key moves, uneven tenants | Extra lookup; directory is a critical dependency | Multi-tenant SaaS, mixed tenant sizes |
| Geo | Latency, data residency | Uneven sizes; cross-region queries are slow | Region-bound users and laws |

## Choosing a shard key

The shard key decides almost everything else. Check it against these criteria:

1. **High cardinality**: many distinct values. Sharding by country gives at most about 200 partitions, and a few of them dominate.
2. **Even frequency**: no single value should hold a large share of rows or traffic.
3. **Not monotonic** (for range partitioning): a timestamp or auto-increment key directs every new write to the newest range.
4. **Query isolation**: the most frequent queries should include the key so that they hit one shard. If 95% of queries are "by user", shard by user.
5. **Co-location**: rows that are read or updated together (a tenant's projects, users and invoices) should share the key, so that joins and transactions stay on one shard.
6. **Stability**: a row whose key changes must move to another shard.

### Hot spots, celebrity keys and salting

Hashing spreads **keys**, not **load**. A celebrity account or a viral post is still one key on one shard. Options:

* **Cache and replicate** hot data for reads ([Distributed caching](supp:topics/distributed-caching)).
* **Salt hot keys for writes**: append a suffix, `post123#0` … `post123#15`, and write to a random one. Writes now spread over 16 partitions, but reads must fetch all 16 and combine them, so salt only keys known to be hot (keep a small hot-key list) rather than every key.
* **Prefix sequential keys** in range-partitioned stores: `bucket(hash(id) mod 16) + timestamp` turns one hot "latest" range into 16 warm ones, at the cost of 16 queries for a time-range scan.

## Secondary indexes

Partitioning by one key makes queries by another key expensive. The two designs, **local** (each partition indexes its own rows) and **global** (the index is itself partitioned by the indexed value), are compared in [Scatter-gather](supp:scatter-gather#local-vs-global-secondary-indexes). The practical consequences:

* A **local index** keeps writes cheap and the index consistent with the row, but every query by the secondary key is a scatter-gather to all partitions, and adding partitions adds work to every such query. MongoDB, Elasticsearch and Cassandra's built-in secondary indexes are local.
* A **global index** makes reads hit one index partition, but one row write may update several index partitions on other machines. Doing that synchronously needs a distributed transaction, so it is usually **asynchronous**: Amazon DynamoDB documents that global secondary indexes are updated asynchronously and are eventually consistent, so a query on one can miss a write that just succeeded.
* A **global uniqueness constraint** on a non-shard-key column (unique email for users sharded by id) needs its own table partitioned by that column, written before or with the user row.

## Rebalancing

Partitions must move when nodes are added, removed or overloaded. Goals: balanced load afterwards, service continues during the move, and only the necessary data moves.

**Why `hash(key) mod N` fails.** When `N` changes, a key stays put only if both moduli agree, which holds for roughly `1/(N+1)` of keys; adding a fifth node to four moves about 80% of the data ([details](supp:consistent-hashing#the-problem-with-hashkey-mod-n)).

**Fixed number of partitions.** Create many more logical partitions than nodes at the start (for example 4,096 for 16 nodes) and never change the count. A key's partition (`hash(key) mod 4096`) never changes; only the partition-to-node map does. A new node *steals whole partitions* from existing ones. Redis Cluster uses 16,384 hash slots this way, and an Elasticsearch index's primary shard count is fixed when the index is created. Too few partitions limits growth; too many adds per-partition overhead.

**Dynamic splitting.** A range partition that grows beyond a size threshold splits in two, and one half can move to another node; tiny neighbours can merge. HBase regions and Bigtable tablets work this way, and MongoDB's balancer similarly migrates ranges of a sharded collection between shards. An empty database starts with one partition, so bulk loads are often **pre-split**.

**Partitions proportional to nodes.** Each node owns a fixed number of ranges (Cassandra's virtual nodes); a joining node splits random existing ranges and takes half of each.

Run rebalancing with throttling, and be careful about **fully automatic** rebalancing: if an overloaded node is wrongly declared dead, moving its data adds load to the rest of the cluster and can cascade. Many operators let the system propose moves and approve them.

## Request routing

Something must map "key 42" to "node 7" using the current partition map.

| Approach | How | Examples | Trade-off |
|---|---|---|---|
| Client-side (partition-aware client) | The client library caches the map and connects directly | Redis Cluster clients (servers reply `MOVED` with the new location if the map is stale, `ASK` during a slot migration); Cassandra token-aware drivers | Lowest latency; every client language needs a smart library |
| Routing tier (proxy) | Clients talk to a proxy that knows the map | MongoDB `mongos`, Vitess VTGate | Simple clients; an extra hop and a tier to scale |
| Any node as coordinator | Client contacts any node, which forwards the request | Cassandra coordinators | No extra tier; an extra internal hop |

The authoritative map lives in a coordination service such as ZooKeeper or etcd (see [Quorums, leader election and consensus](supp:consensus-and-quorums)) or is spread by gossip among the nodes. Routers watch it for changes.

```diagram
{
  "title": "Sharded storage with a routing tier",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "app", "type": "service", "label": "App servers", "x": 2, "y": 3 },
    { "id": "router", "type": "lb", "label": "Shard router", "x": 4, "y": 3 },
    { "id": "map", "type": "nosql", "label": "Partition map (etcd)", "x": 4, "y": 6 },
    { "id": "s1", "type": "sql", "label": "Shard 1 + replicas", "x": 7, "y": 1 },
    { "id": "s2", "type": "sql", "label": "Shard 2 + replicas", "x": 7, "y": 3 },
    { "id": "s3", "type": "sql", "label": "Shard N + replicas", "x": 7, "y": 5 },
    { "id": "idx", "type": "nosql", "label": "Global hashtag index", "x": 9, "y": 7 },
    { "id": "cdc", "type": "worker", "label": "Index updater (CDC)", "x": 9, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "app" },
    { "from": "app", "to": "router" },
    { "from": "map", "to": "router", "label": "map updates" },
    { "from": "router", "to": "s1", "label": "by user_id" },
    { "from": "router", "to": "s2" },
    { "from": "router", "to": "s3" },
    { "from": "s2", "to": "cdc", "label": "change log" },
    { "from": "cdc", "to": "idx", "label": "async" },
    { "from": "router", "to": "idx", "label": "by hashtag" }
  ]
}
```

## Cross-shard joins and transactions

Avoid them by design, then handle what remains:

* **Co-locate** related rows under the same key (everything for a tenant on the tenant's shard).
* **Denormalize** ([denormalization](#denormalization)): store the author's name in the post row instead of joining `users`.
* **Replicate small reference tables** (countries, currencies, plans) to every shard so joins against them stay local; Citus calls these reference tables.
* **Application-side joins**: fetch ids from one shard, then batch-fetch the related rows from others.
* **Scatter-gather** for occasional reporting queries ([Scatter-gather](supp:scatter-gather)), or better, stream changes into a data warehouse ([Batch and stream processing](supp:batch-and-stream-processing)).
* **Cross-shard transactions**: distributed SQL databases run two-phase commit internally; across services, use sagas and idempotent steps. Both are explained in [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency); single-shard isolation is in [Transactions: ACID and isolation levels](supp:topics/transactions-isolation).

## Resharding a live system, step by step

Suppose a single database (or a `mod N` scheme) must become a new layout with zero downtime.

1. **Prepare.** Build the new shards. Put all data access behind a routing layer that can send each partition to the old or the new location. Make sure ids do not depend on the shard count ([Unique ID generation](supp:unique-id-generation)).
2. **Start copying new writes.** Either dual-write from the application (old store remains the source of truth) or, more robustly, stream the old store's change log into the new shards with change data capture. Application dual writes can half-fail; a log-based stream does not.
3. **Backfill** existing rows in key-range batches from a consistent snapshot, throttled to protect production. Apply every copy as an **upsert that never overwrites a newer version** (compare a version or `updated_at`), so the backfill and the live stream can interleave in any order. Propagate deletes as versioned tombstones (or soft deletes) and keep them until the backfill finishes; otherwise a late backfill copy resurrects a row the stream already deleted.
4. **Verify.** Compare row counts and checksums per range; run **shadow reads** that query both stores and log mismatches until they reach zero.
5. **Cut reads over gradually**: 1%, 10%, 100%, per partition or per tenant, with a switch to roll back. Reads served from the new store lag the old one by the stream delay, so keep reads that need read-your-writes on the old store until writes cut over.
6. **Cut writes over.** For each partition, block writes briefly (or set the old copy read-only), wait for the stream to drain, flip the map so the new shard is the source of truth, and resume. Optionally replicate new → old for a rollback window.
7. **Clean up**: stop the old stream or dual writes, and delete the moved data after a retention period.

## Worked example: sharding a photo-sharing app's posts

**Assumptions:** 500 million users, 10 billion posts of about 1 KB each (metadata only; images live in [object storage](supp:blob-and-object-storage)). Main queries: a user's posts (most traffic), a post by id, posts by hashtag.

**Size:** 10 × 10⁹ × 1 KB = 10 TB, or 30 TB with three replicas. Aiming for well under 1 TB per shard leaves room for growth and indexes, so start with **16 shards** (about 625 GB each).

**Shard key:** `user_id`. The dominant query hits one shard, and a user's posts are co-located. Use **4,096 fixed logical partitions** mapped to the 16 physical shards (256 each) through a small directory.

**Post ids** embed the partition, so "post by id" needs no lookup:

```python
import hashlib

NUM_PARTITIONS = 4096   # fixed for the life of the system

def partition_of(user_id: int) -> int:
    digest = hashlib.blake2b(str(user_id).encode(), digest_size=8).digest()
    return int.from_bytes(digest, "big") % NUM_PARTITIONS

# Directory: logical partition -> physical shard. Only this map changes when data moves.
partition_to_shard = {p: f"db-{p % 16:02d}" for p in range(NUM_PARTITIONS)}

def shard_for_user(user_id: int) -> str:
    return partition_to_shard[partition_of(user_id)]

# 64-bit post id: 41 bits of milliseconds since a custom epoch (about 69 years of range) | 12 bits of partition | 10 bits of sequence.
def make_post_id(ms_since_epoch: int, partition: int, seq: int) -> int:
    return (ms_since_epoch << 22) | (partition << 10) | (seq & 0x3FF)

def partition_from_post_id(post_id: int) -> int:
    return (post_id >> 10) & 0xFFF
```

**Hashtag queries** use a separate global index table partitioned by hashtag, filled asynchronously from the posts' change log (the diagram above). A few seconds of delay is acceptable here.

**Celebrities:** a celebrity's posts are few, so they are a *read* hot spot, served by caches and replicas. Likes on a viral post are a *write* hot spot: salt the like counter of known-hot posts into 16 rows and sum them on read.

**Growth to 32 shards:** each new shard takes 128 partitions from one old shard. Half the data moves (5 TB), the minimum possible when doubling. Each new shard receives 128 × (10 TB ÷ 4,096 ≈ 2.44 GB) ≈ 312 GB; at an assumed throttled 100 MB/s that takes about 3,125 s, roughly 52 minutes, with all 16 pairs copying in parallel. No key changes its partition, so no application change is needed. Try uneven shards and rebalancing in the [sharding visualizer](/toolkit/sharding).

### Disadvantage(s): partitioning

* Queries that do not include the shard key become scatter-gather, with tail latency and load on every shard.
* Cross-shard joins, transactions and unique constraints need extra machinery or denormalization.
* Rebalancing and resharding are long, risky operations that need tooling and verification.
* A poor shard key is very expensive to change later; hot keys can overload one shard regardless of the cluster's size.

## In an interview

* Shard only when the numbers show that data size or write throughput exceeds one well-tuned machine and its replicas.
* Name the shard key and justify it against the main query; say what happens to the other queries (local vs global index).
* Say "fixed logical partitions mapped to physical shards" or "consistent hashing" when asked about adding nodes, and explain why `mod N` fails.
* Address hot keys explicitly: caching for read hot spots, salting for write hot spots.
* If asked to migrate, outline: route through a layer, stream changes, backfill with version-checked upserts, verify, cut over reads then writes.

## Source(s) and further reading

* [Shard (database architecture)](https://en.wikipedia.org/wiki/Shard_(database_architecture)) and [The coming of the shard](http://highscalability.com/blog/2009/8/6/an-unorthodox-approach-to-database-design-the-coming-of-the.html) — linked from the primer
* [Table partitioning (PostgreSQL documentation)](https://www.postgresql.org/docs/current/ddl-partitioning.html)
* [Sharding (MongoDB documentation)](https://www.mongodb.com/docs/manual/sharding/)
* [Redis Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/) — hash slots, `MOVED` and `ASK` redirections
* [Using global secondary indexes (Amazon DynamoDB documentation)](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html) — asynchronous, eventually consistent index updates
* [Vitess documentation](https://vitess.io/docs/)
* [Bigtable: a distributed storage system for structured data](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf) — range partitioning into tablets (linked from the primer)
* [AlgoMaster: Database Partitioning](https://algomaster.io/learn/system-design/database-partitioning)
* [AlgoMaster: Sharding](https://algomaster.io/learn/system-design/sharding)
