# Distributed Caching

The primer's [cache](#cache) section explains where caches live, and its [application caching](#application-caching) and [when to update the cache](#when-to-update-the-cache) sections describe Memcached, Redis and the four update strategies one at a time. It does not say what changes when one cache server is no longer enough: how keys are spread over many nodes, what happens when a node dies, how the strategies compare side by side, or how to keep many cache copies consistent with the database. This lesson covers those questions. Eviction, stampedes, avalanches and hot keys are covered in [Cache Eviction, Stampedes and Hot Keys](supp:cache-eviction-and-failures) and are not repeated here.

## Why one cache node stops being enough

A single Redis or Memcached server is often all you need. It runs out in three ways:

1. **Memory.** The working set (data read often enough to be worth caching) outgrows one machine's RAM.
2. **Throughput and bandwidth.** One process and one network card handle only so many operations and bytes per second; large values often saturate the network first, as the sizing example shows.
3. **Availability.** When the only node restarts, every request misses and the database takes the full read load (the [cache avalanche](supp:cache-eviction-and-failures#failure-mode-2-cache-avalanche)).

The fixes are the ones used for databases ([partitioning](supp:topics/partitioning-in-depth), [replication](supp:topics/replication-in-depth)): **partition** keys for memory and throughput, and **replicate** each partition to survive failures. Many nodes acting as one key space form a **distributed cache**.

## Local, remote and distributed caches

| | Local (in-process) | Remote (one server) | Distributed (cluster) |
|---|---|---|---|
| Where the data lives | The application's own heap, e.g. Caffeine (Java) or a Python dict with a TTL | A separate cache server | Many cache servers sharing one key space |
| Read latency | Memory access, about 100 ns | A network round trip, about 0.5 ms inside one data centre | Same as remote, plus routing |
| Capacity | A slice of each app server's RAM | One machine's RAM | Sum of all nodes |
| Shared between app servers | No: each server has its own copy | Yes | Yes |
| Consistency problem | N copies to invalidate, one per app server | One copy | One copy per key (plus replicas) |

The latencies are from the primer's [latency numbers](#latency-numbers-every-programmer-should-know) (main memory reference about 100 ns, same-data-centre round trip about 500 µs). That gap of more than three orders of magnitude is why local caches matter even next to a fast remote cache.

### Two-level caching

Large systems often combine both: a small **L1** cache in each application process and a large shared **L2** cluster behind it. Read L1 (nanoseconds); on a miss read L2 (one round trip) and copy the value into L1; on an L2 miss load the database and fill both.

The hard part is invalidation: deleting from L2 is one call, but every app server holds its own L1 copy. Common answers:

* A **very short L1 TTL** (a few seconds), accepting that much staleness. Simple, and fine for hot read-mostly data such as configuration, feature flags or a viral post.
* **Broadcast invalidations** on a pub/sub channel every app server subscribes to. Messages can be lost, so keep a short TTL too.
* Keep only **immutable or versioned** keys in L1 (`product:42:v17`): a new version is a new key, so nothing needs invalidating.

L1 is also the standard defence against a [hot key](supp:cache-eviction-and-failures#failure-mode-4-hot-keys): thousands of app servers serving a celebrity profile from memory take the load off the one shard that owns it.

## Partitioning keys across nodes

Every request must answer: which node holds this key? There are three common designs.

### Client-side hashing

The client library hashes the key and picks the node, usually with [consistent hashing](supp:consistent-hashing) so that adding a node moves only about 1/N of the keys. This is the classic Memcached deployment: servers know nothing about each other. It is the fastest path (one hop), but every client in every language must use the same hash function and learn about membership changes at the same moment; clients that disagree send one key to different nodes and create stale duplicates.

### A proxy in the middle

Clients talk to a proxy that speaks the cache protocol and forwards each request, such as Twitter's **twemproxy** (Memcached and Redis) or Facebook's **mcrouter** (Memcached). Clients stay simple, membership lives in one place, and the proxy pools connections, so thousands of app processes do not each open connections to every cache node. The costs are an extra hop per request and a proxy tier that must itself scale and stay available.

### Cluster mode (Redis Cluster)

The servers own the partitioning. **Redis Cluster** splits the key space into **16384 hash slots**; a key's slot is `CRC16(key) mod 16384`, and each primary owns a range of slots.

* A cluster-aware client caches the slot-to-node map and sends commands straight to the owner. A node that does not own the slot replies `MOVED` with the correct address, and the client refreshes its map.
* Resharding moves whole slots between nodes. During a migration a node answers `ASK` for keys already moved, sending the client to the new owner for that one request.
* Multi-key commands (`MGET`, transactions, Lua scripts) work only within **one slot**. **Hash tags** force this: only the part inside the first `{…}` is hashed, so `{user:42}:profile` and `{user:42}:cart` live together. Overusing one tag creates a hot slot.

| | Client-side hashing | Proxy (twemproxy, mcrouter) | Cluster mode (Redis Cluster) |
|---|---|---|---|
| Who knows the topology | Every client | The proxy | The servers; clients cache a copy |
| Network hops | 1 | 2 | 1 (2 after a redirection) |
| Multi-key operations | Client must split them | Proxy splits some of them | Same slot only (use hash tags) |
| Rebalancing | Change every client's server list | Change the proxy configuration | Move slots online |
| Failover | Up to the client | Up to the proxy | Built in (replica promotion) |

## Replication and failover

Losing a cache node loses no data, but it loses **warmth**: as the primer notes under cache-aside, the replacement starts empty and every key it owns misses until reloaded. How much that hurts decides how much replication you need.

* **No replication (classic Memcached).** A dead node's keys are remapped to the survivors, which miss on all of them. Facebook's memcache paper adds a small **Gutter** pool: clients that cannot reach a server retry against it, and its entries have short TTLs, shielding the database while the server is replaced.
* **Primary–replica (Redis).** Each primary streams writes to replicas, like [master-slave replication](#master-slave-replication). Redis Sentinel (single primary) or Redis Cluster (replicas per slot range) detects a failed primary and promotes a replica; in Cluster, the other primaries vote on it.
* **Replication is asynchronous.** A primary acknowledges writes before replicas have them, so a promoted replica may miss the last few, and the Redis Cluster docs state that it does not guarantee strong consistency. For a cache, a lost write is just a miss or a stale value until the TTL. It is not acceptable when Redis holds the only copy of a lock or a balance (see [distributed locking](supp:topics/distributed-locking)).
* **Reading from replicas** adds throughput but returns slightly older data: fine for hot read-mostly keys, wrong for values a user just wrote.

Rule of thumb: if the database survives the cluster restarting empty, replication is a latency optimisation. If it does not, replicate, warm new nodes before they take traffic, and apply the avalanche defences in the [failures lesson](supp:cache-eviction-and-failures).

## Choosing an update strategy

The primer explains [cache-aside](#cache-aside), [write-through](#write-through), [write-behind](#write-behind-write-back) and [refresh-ahead](#refresh-ahead) separately. **Read-through** is the read-side twin of write-through: the application asks only the cache, and on a miss the cache (or a library with a loader function) fetches from the database; cache-aside does the same steps in application code.

| Strategy | Read path | Write path | Staleness | Write latency | Risk | Good fit |
|---|---|---|---|---|---|---|
| Cache-aside | App checks cache, loads DB on miss, fills cache | App writes DB, then deletes the key | Until the delete (races possible, see below) | DB write only | Stale entries if a delete is lost | General default; Memcached-style deployments |
| Read-through | Cache loads DB on miss | Usually paired with write-through or invalidation | Same as its write path | Not applicable | Cache layer must know how to load data | Libraries or caches with loaders; keeps app code simple |
| Write-through | Reads hit the cache | Write goes to cache and DB synchronously | Low, but concurrent writers can leave an older value in the cache (use versioned values, see below) | DB write plus cache write | Caches data nobody reads (add a TTL) | Read-after-write heavy data such as profiles or settings |
| Write-behind | Reads hit the cache | Write to cache; DB updated later in batches | Cache is fresher than DB | Lowest | **Data loss** if the cache dies before flushing | Counters, metrics, very write-heavy data that tolerates loss |
| Refresh-ahead | Reads hit the cache | Independent | Low for keys it predicts | Not applicable | Wasted refreshes on keys that are never read | Small set of known hot keys with expensive loads |

The usual default is **cache-aside plus delete-on-write plus a TTL**. Choose write-through when users must see their own writes immediately; choose write-behind only when you can name the data you are willing to lose.

## Keeping the cache consistent with the database

### Invalidate, don't update

After a database write you can **update** the cached value or **delete** it so the next read reloads it. Deleting is safer, because updates from concurrent writers can land in the wrong order:

1. Writer A sets price = 10 in the database.
2. Writer B sets price = 12 in the database (the database now says 12).
3. Writer B sets the cache to 12.
4. Writer A, delayed by a garbage-collection pause, sets the cache to 10.

The database says 12, but the cache serves 10 until the key expires. Two deletes in any order leave the same result, an empty key, so the next read loads 12. Facebook's memcache paper chooses deletes for exactly this reason: they are idempotent.

### Delete after the commit, not before

* **Delete before writing** (or inside the transaction): a reader can miss before the commit, read the old row and put it back in the cache, where it stays.
* **Delete after the commit** is correct, but a smaller race remains: a slow reader writes back a value it read before the commit. That interleaving and its fixes (leases, versioned values, a delayed second delete) are in [failure mode 5](supp:cache-eviction-and-failures#failure-mode-5-stale-data-from-races).

A related trap is the **lost delete**: the commit succeeds but the delete fails (cache unreachable, process crash). That is a [dual-write problem](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox); retrying deletes from a queue helps, and change data capture removes it.

### TTL as the safety net

Give every entry a TTL even when invalidation is in place: invalidation handles the normal case, and the TTL caps how long any bug, race or lost delete can serve wrong data. Derive it from business tolerance ("a price may be up to 60 seconds old"), and add jitter.

### Versioned values

Store the row version (or update timestamp) with each cached value and never overwrite a newer version with an older one. In Redis the check must be atomic, so it is a small Lua script or a `WATCH`/`MULTI` transaction. This fixes ordering races for writers that update the cache directly.

### CDC-driven invalidation

Instead of relying on every code path that writes the database to delete the right keys, read the database's own change log:

```diagram
{
  "title": "Two-level cache with CDC invalidation",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "app", "type": "service", "label": "App + L1 cache", "x": 3, "y": 3 },
    { "id": "s1", "type": "cache", "label": "Redis shard A", "x": 5, "y": 1 },
    { "id": "s2", "type": "cache", "label": "Redis shard B", "x": 5, "y": 3 },
    { "id": "s3", "type": "cache", "label": "Redis shard C", "x": 5, "y": 5 },
    { "id": "db", "type": "sql", "label": "Primary DB", "x": 7, "y": 3 },
    { "id": "cdc", "type": "stream", "label": "Change log (CDC)", "x": 8, "y": 5 },
    { "id": "inv", "type": "worker", "label": "Invalidator", "x": 7, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "app" },
    { "from": "app", "to": "s1", "label": "slot owner" },
    { "from": "app", "to": "s2" },
    { "from": "app", "to": "s3" },
    { "from": "app", "to": "db", "label": "miss / write" },
    { "from": "db", "to": "cdc", "label": "binlog / WAL" },
    { "from": "cdc", "to": "inv" },
    { "from": "inv", "to": "s3", "label": "DEL key" }
  ]
}
```

1. The application writes only to the database.
2. A CDC connector (Debezium is a common open-source choice) reads committed changes from the MySQL binlog or PostgreSQL write-ahead log and publishes them to a stream.
3. An invalidator maps each changed row to its cache keys, deletes them, and can broadcast L1 invalidations.

Facebook's memcache paper describes the same idea: daemons called mcsqueal read the MySQL commit log and send the deletes. **Every** writer is covered (batch jobs, migrations, manual fixes), deletes happen only after commit, and failed deletes are retried from the stream. The costs are a short lag after each commit and the work of mapping rows to keys, which is hard for cached query results or aggregates. CDC mechanics are covered in [message queues, pub/sub and CDC](supp:topics/messaging-in-depth#change-data-capture).

## Redis vs Memcached

| | Redis | Memcached |
|---|---|---|
| Data model | Strings, hashes, lists, sets, sorted sets, streams, bitmaps, HyperLogLog | Opaque strings (byte blobs) |
| Max value size | 512 MB per string | 1 MB by default (configurable) |
| Threading | Commands run on one main thread (extra I/O threads since Redis 6) | Multithreaded |
| Persistence | Optional: RDB snapshots and/or append-only file | None |
| Replication and failover | Built in (replicas, Sentinel, Cluster) | None between servers; done by clients, external proxies, or Memcached's optional built-in proxy (1.6.23+) |
| Partitioning | Redis Cluster (16384 slots) or client/proxy | Client-side or proxy |
| Extras | Lua scripts, transactions, pub/sub, TTL per key, atomic counters | Simple `get`/`set`/`cas`/`incr`/`decr`, TTL per key |
| Pick it when | You need data structures (leaderboards, rate-limit counters, queues), persistence or built-in failover | You want a simple, very fast, memory-efficient cache for blobs and plan to scale by adding nodes |

Valkey, a fork of Redis created in 2024 after Redis changed its licence, speaks the same protocol, and most managed cloud caches offer one or both.

## Sizing a cache: a worked example

Assumptions (state them out loud in an interview):

* 50 million products at about 2 KB each; the hottest 20% should all be cached.
* Peak 200,000 reads per second, 95% hit rate.
* About 100 bytes of per-entry overhead (key, metadata, allocator); measure the real figure with Redis `MEMORY USAGE` on sample keys.
* About 100,000 simple operations per second per node, a conservative planning figure; benchmark your own hardware and value sizes.

**Memory:** 50 M × 20% = 10 M entries; 10 M × (2,000 + 100) bytes ≈ 21 GB. Using at most about 70% of RAM, to leave room for fragmentation, replication buffers and growth: 21 / 0.7 ≈ 30 GB.

**Throughput:** 200,000 / 100,000 = 2 primaries; round up to **3 primaries** for headroom (growth and uneven slot load). With replicas, a failed primary is replaced by its replica, so the survivors are not overloaded.

**Bandwidth:** 200,000 × 2 KB = 400 MB/s ≈ 3.2 Gbit/s, about 1.1 Gbit/s per primary. That exceeds a 1 Gbit/s network card, so the **network is the real limit**: use 10 Gbit/s networking, compress values or cache smaller objects.

**Database load:** 5% × 200,000 = 10,000 misses per second reach the database, with a much larger spike after a cold start. Raising the hit rate to 99% cuts that to 2,000 per second; the last few percent of hit rate is often worth more than a faster cache.

**Result:** 3 primaries holding about 10 GB each, on 16 GB+ machines with 10 Gbit/s networking, plus one replica each: 6 nodes.

### Disadvantage(s): distributed caching

* Another distributed system to operate: membership, rebalancing, failover and client configuration can all go wrong.
* Consistency with the database is never perfect; you choose a staleness bound and enforce it with TTLs.
* Multi-key operations, transactions and scans become limited once keys are spread across nodes.
* Asynchronous replication can lose recent writes on failover, so nothing that must survive should live only in the cache.

## In an interview

* Introduce the cache with numbers: working set, read QPS, target hit rate, remaining database load. The sizing above takes two minutes.
* Name the partitioning ("Redis Cluster, 16384 hash slots" or "consistent hashing in the client") and the replication ("one async replica per shard, automatic failover, small loss window accepted").
* State the invalidation rule in one sentence ("cache-aside, delete after commit, 5-minute TTL as a safety net"), then volunteer the race and how you bound it.
* For data that must be fresh, read the writer's own data from the database, use write-through, or skip the cache.
* Answer hot-key and stampede follow-ups with the [failures lesson](supp:cache-eviction-and-failures), and "what if a node dies?" with warm replicas and database protection.

## Source(s) and further reading

* [Scaling Memcache at Facebook](http://www.cs.bu.edu/~jappavoo/jappavoo.github.com/451/papers/memcache-fb.pdf): deletes vs updates, Gutter pools, mcsqueal invalidation from the commit log (linked from the primer)
* [Redis cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/): hash slots, `MOVED`/`ASK`, hash tags and failover
* [Scale with Redis Cluster](https://redis.io/docs/latest/operate/oss_and_stack/management/scaling/): consistency guarantees and write loss during failover
* [Redis replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/)
* [Memcached wiki](https://github.com/memcached/memcached/wiki)
* [twemproxy](https://github.com/twitter/twemproxy) and [mcrouter](https://github.com/facebook/mcrouter)
* [Debezium documentation](https://debezium.io/documentation/)
* [AWS ElastiCache: caching strategies](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html) (the primer links an older address of this page)
* [AlgoMaster: What is Caching?](https://algomaster.io/learn/system-design/what-is-caching)
* [AlgoMaster: Caching Strategies](https://algomaster.io/learn/system-design/caching-strategies)
* [AlgoMaster: Distributed Caching](https://blog.algomaster.io/p/distributed-caching)
* [AlgoMaster: Read-Through vs Write-Through Cache](https://blog.algomaster.io/p/59cae60d-9717-4e20-a59e-759e370db4e5)
