# Distributed Locks and Leases

The primer does not have a section on locking. It does mention ZooKeeper and Consul under [service discovery](#service-discovery) and Google's Chubby lock service among its [real world architectures](#real-world-architectures). The [quorums, leader election and consensus](supp:consensus-and-quorums) lesson introduces leases and fencing tokens in a few lines, as the way to stop a deposed leader from doing damage. This lesson goes further. It covers why distributed locks are needed, how the common implementations work, the exact ways they fail, the Redlock debate, and the alternatives that often make a lock unnecessary.

It pairs with [distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency), which covers the other half of coordinating writes across machines, and with [heartbeats, service discovery and gossip](supp:topics/membership-and-discovery), which explains leases and failure detection in general.

## Why you need a distributed lock

Inside one process, a mutex makes sure only one thread runs a critical section. Across machines there is no shared memory, so "only one worker at a time" must be enforced by some shared service. Typical cases:

* Only one instance runs the nightly billing job or a scheduled cron task.
* Only one worker processes a given upload, order or account at a time.
* Only one node acts as the leader for a partition (leader election is a lock that is held for a long time).
* Two requests must not both decrement the last item in stock.

### Efficiency locks vs correctness locks

Martin Kleppmann's 2016 article draws the distinction that decides everything else:

| | Efficiency lock | Correctness lock |
|---|---|---|
| Purpose | Avoid doing the same work twice | Prevent conflicting writes that corrupt data |
| If two holders overlap | Wasted work: a report is computed twice, or a user gets a duplicate email | Data loss, double spending, a corrupted file |
| Required safety | "Usually exclusive" is fine | Must be safe under pauses, clock problems and network delays |
| Reasonable tools | A single Redis node, a database row | Consensus-backed service plus fencing, or a design without locks |

Ask which kind you need before you choose an implementation. Most of the arguments about distributed locks come from mixing the two.

## The single-node Redis lock

### Acquire

```text
SET lock:invoice:42 <random-token> NX PX 30000
```

* `NX` sets the key only if it does not already exist, so only one client succeeds.
* `PX 30000` makes the key expire after 30 seconds. This is the **lease**: if the holder crashes, the lock frees itself instead of staying held forever.
* The value is a **random token** unique to this acquisition, such as a UUID. It records *who* holds the lock.

### Release safely with a check-and-delete script

A plain `DEL` is wrong. Suppose client A's lock expires while A is slow, and client B then acquires it. If A now finishes and calls `DEL`, it deletes **B's** lock. A `GET` followed by a `DEL` is also wrong, because the key can expire and be re-acquired between the two commands. The check and the delete must be atomic, which Redis provides by running a Lua script:

```lua
-- KEYS[1] = lock key, ARGV[1] = the token this client stored
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
```

Redis 8.4 added a `DELEX key IFEQ token` command that performs the same check-and-delete without a script; the Lua version works on every version. A long-running holder can extend its lease with the same pattern, replacing `del` with `pexpire` and passing the new TTL as `ARGV[2]`. Using the script from Python with redis-py:

```python
import uuid

import redis

RELEASE = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
"""

r = redis.Redis()
release_script = r.register_script(RELEASE)


def acquire(name: str, ttl_ms: int = 30_000) -> str | None:
    token = uuid.uuid4().hex
    return token if r.set(name, token, nx=True, px=ttl_ms) else None


def release(name: str, token: str) -> bool:
    return release_script(keys=[name], args=[token]) == 1
```

### Disadvantage(s): single-node Redis lock

* The Redis node is a single point of failure. With a replica, replication is asynchronous: if the primary crashes after granting a lock but before the key reaches the replica, the promoted replica has no lock and grants it again.
* The TTL is a guess. If it is too short, the lock expires while work is still in progress. If it is too long, a crashed holder blocks everyone until the lock expires.
* It is perfectly adequate as an **efficiency** lock.

## How locks fail: the paused client

Every lock that expires automatically, which is every practical distributed lock, has the same hole. The client checks that it holds the lock, then does its work, and those are two separate moments in time:

1. Client 1 acquires the lock with a 30-second lease.
2. Client 1 enters a stop-the-world **garbage-collection pause**, or its VM is suspended, or the process is swapped out, or a network packet carrying its write sits in a queue. The pause lasts 40 seconds.
3. The lease expires. Client 2 acquires the lock and starts writing.
4. Client 1 resumes. From its point of view no time has passed, and its next instruction writes to storage, overwriting client 2's work.

Checking "do I still hold the lock?" right before the write does not help, because the pause can happen between the check and the write. **Clock jumps** cause the same effect from the other direction: if the lock server's clock is stepped forward (by NTP or by an operator), a lease expires early. Leases only work if processes pause for less time than the lease, network delays are bounded, and clocks run at about the same rate. None of these is guaranteed.

### Fencing tokens

The fix is to let the **storage** reject stale writers, because the client cannot reliably know it is stale. Every time the lock service grants the lock, it also returns a **fencing token**, a number that strictly increases with each grant. The client sends the token with every write. The storage remembers the highest token it has accepted and rejects anything lower.

| Step | Client 1 | Lock service | Client 2 | Storage (highest token seen) |
|---|---|---|---|---|
| 1 | Acquires the lock | Grants it with token **33**, lease 30 s | | 32 |
| 2 | Long GC pause begins | | | 32 |
| 3 | *(paused)* | Lease expires | Requests the lock | 32 |
| 4 | *(paused)* | Grants it with token **34** | Acquires the lock | 32 |
| 5 | *(paused)* | | `write(file, token=34)` | Accepts, now 34 |
| 6 | Wakes, `write(file, token=33)` | | | **Rejects**: 33 < 34 |

The storage check must itself be atomic. In SQL:

```sql
UPDATE documents
SET    body = :body, fence = :token
WHERE  id = :id AND fence <= :token;  -- 0 rows updated means a stale holder
```

Where tokens come from:

* In **ZooKeeper**, the creation zxid (`czxid`) of the lock node increases with each grant. It is safer than the node's sequence number, which is a per-parent counter that restarts if the lock directory is recreated.
* In **etcd**, the revision at which the lock key was created serves as the token.
* In **Chubby**, the lock holder can request a **sequencer**, a string that includes the lock's generation number, and pass it to servers to check.

Fencing requires that the resource **cooperates**. If the "storage" is a third-party API that cannot check tokens, no lock can make the operation safe. Then you need idempotency or a conditional write that the API does support.

### The Redlock debate

**Redlock** is the Redis documentation's algorithm for a lock that survives the failure of individual Redis nodes. It uses `N` independent masters, typically 5, with no replication between them:

1. Read the current time.
2. Send `SET key token NX PX ttl` to all `N` nodes (in parallel, ideally), using a per-node timeout that is short compared with the TTL so that a dead node does not stall the attempt.
3. The lock is acquired if a majority (3 of 5) succeeded **and** the total time spent is less than the TTL.
4. The remaining validity is the TTL minus the elapsed time, minus an allowance for clock drift.
5. If acquisition failed, release the key on all nodes.

**Kleppmann's critique** ("How to do distributed locking", 2016):

* Redlock produces **no fencing token**. Its random value is unique but not increasing, so the storage cannot order holders, and the paused-client problem above is unsolved.
* Its safety depends on **timing assumptions**: bounded network delay, bounded process pauses and bounded clock error. For example, with nodes A–E, client 1 locks A, B and C. Then C's clock jumps forward and its key expires, so client 2 can lock C, D and E. Both clients now believe they hold a majority. A node that crashes and restarts without having persisted the key to disk causes the same problem.
* His conclusion: for efficiency, a single Redis node is simpler and good enough. For correctness, use a consensus system with fencing. Redlock is "neither" in his framing.

**antirez's reply** ("Is Redlock safe?", 2016):

* Fencing requires the storage to reject stale writes atomically. A storage system that can do that can also check the unique random token (a check-and-set on "is this still the current holder's token?"), so the lock does not need to produce increasing numbers.
* Redlock does not need synchronized clocks, only clocks that advance at roughly the same **rate**. Operators should configure time synchronization to adjust clocks gradually instead of stepping them, and restarted nodes should stay out of the cluster for at least the maximum TTL (or persist every write) to avoid the crash scenario.
* Step 3 above detects long delays *during* acquisition. Pauses *after* acquisition affect every lock with automatic expiry, ZooKeeper's included.

**Where this leaves you.** Both sides agree that an auto-expiring lock cannot by itself protect a resource from a paused holder; the resource has to check something. The practical rule: if correctness matters, make the protected write conditional (a fencing token or a compare-and-set) and prefer a coordination service built on consensus. If it does not, a single Redis node is fine and Redlock's extra machinery buys little. The Redis documentation itself now recommends fencing tokens and warns that Redis TTLs follow the wall clock, so a clock step can let two clients hold the lock.

## Consensus-backed locks

These services replicate lock state with a consensus protocol (see [consensus and quorums](supp:consensus-and-quorums)). A minority failure loses no lock, and the service never grants the lock to two clients at once by its own reckoning. A paused holder can still wrongly believe it holds an expired lock, so fencing is still needed.

### ZooKeeper: ephemeral sequential znodes

The lock recipe from the ZooKeeper documentation:

1. Create a node `/locks/invoice-42/lock-` with the **EPHEMERAL** and **SEQUENTIAL** flags. ZooKeeper appends a monotonically increasing counter, giving for example `lock-0000000007`. Because the node is ephemeral, it is deleted automatically when the client's session ends.
2. List the children of `/locks/invoice-42`.
3. If your node has the **lowest** sequence number, you hold the lock.
4. Otherwise, set a watch on the node **immediately before yours** (for example `lock-0000000006`) and wait.
5. When that node disappears, go back to step 2. It may have been the holder releasing the lock, or a waiter ahead of you giving up.

To release the lock, delete your node.

**Herd effect.** A naive version has every waiter watch the lock node itself, or the parent directory. Every release then wakes *all* waiters, which all rush to re-check, and all but one go back to sleep. With hundreds of waiters, that is a burst of hundreds of requests per release. Watching only your predecessor forms a queue: each release wakes exactly one client, and locks are granted in FIFO order.

Two caveats:

* The ZooKeeper session is itself a lease. A client that pauses longer than the session timeout loses its ephemeral node, and the lock, without knowing. It still needs fencing, and the creation zxid (`czxid`) of its node is a safer token than the sequence number, which restarts if the lock directory is recreated.
* If the create request succeeds but the response is lost, the client does not know its node's name. Libraries such as Apache Curator embed a unique id in the node name so they can find and reclaim it.

### etcd leases

1. Grant a **lease** with a TTL and keep it alive with periodic `KeepAlive` calls.
2. Write a key under the lock prefix, attached to the lease, for example `/locks/invoice-42/<lease-id>`.
3. The holder is the key with the **lowest create revision**. Waiters watch the key just ahead of theirs, the same queue idea as in ZooKeeper.
4. If the holder dies, the lease expires and etcd deletes its key.

`etcdctl lock` and the client libraries' concurrency packages implement this. The lock key's revision is the fencing token. If the protected data lives in etcd itself, a transaction can compare against it atomically: "apply this write only if my lock key still exists".

### Chubby

Google's Chubby (Burrows, OSDI 2006) inspired ZooKeeper. A Chubby cell typically has five replicas that agree with Paxos. Clients hold **sessions** kept alive by KeepAlive messages, and locks are **advisory** and **coarse-grained**: they are meant to be held for hours or days, for example to elect the master of GFS or Bigtable, not acquired thousands of times per second. Chubby offers two answers to the paused-holder problem:

* **Sequencers**: fencing tokens that servers can check.
* **Lock-delay**: for servers that cannot check sequencers, a lock released by a failed holder cannot be re-acquired for a configurable delay (the paper bounds it at one minute). This gives in-flight requests from the old holder time to drain.

## Alternatives to a distributed lock

The best lock is often no lock.

* **Database row locks.** `SELECT ... FOR UPDATE` inside a transaction locks the rows until commit. If the protected data lives in the same database, the lock and the write are atomic, with no separate lease to expire. `FOR UPDATE SKIP LOCKED` turns a table into a work queue in which each worker claims different rows ([transactions and isolation](supp:topics/transactions-isolation)).
* **Advisory locks.** PostgreSQL's `pg_advisory_lock(key)` and `pg_try_advisory_lock(key)`, and MySQL's `GET_LOCK(name, timeout)`, lock an arbitrary application-defined name. Session-level locks are released when the connection closes, which breaks under connection poolers that share connections between clients. PostgreSQL's transaction-level `pg_advisory_xact_lock` avoids that. These locks are lost if the database fails over.
* **Optimistic concurrency (compare-and-set).** Do not lock. Read a version number, and write with `WHERE version = :read_version`, retrying on conflict. DynamoDB condition expressions, HTTP `If-Match` with ETags, and etcd transactions are the same idea. This works well when conflicts are rare.
* **Idempotency.** If doing the work twice is harmless, because an idempotency key or a unique constraint makes the second attempt a no-op, an occasional double holder costs only wasted effort ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)).
* **Single-writer partitioning.** Route every operation for a key to one owner, such as one Kafka partition consumed by one consumer in the group, or one shard leader chosen by [consistent hashing](supp:consistent-hashing). Ownership changes still need fencing. Kafka, for example, fences "zombie" transactional producers with an epoch number that increases each time a new producer instance registers the same transactional id ([partitioning in depth](supp:topics/partitioning-in-depth), [messaging in depth](supp:topics/messaging-in-depth)).

## Comparison

| Approach | Survives a node failure | Fencing token | Typical latency | Main risk | Use for |
|---|---|---|---|---|---|
| Single Redis `SET NX PX` | No (async replica may lose the lock) | No | Sub-millisecond | Lock lost on failover; lease expiry while paused | Efficiency locks, de-duplicating jobs |
| Redlock (5 Redis masters) | Yes, a minority | No | A few round trips | Timing assumptions (pauses, clock jumps) | Contested; prefer one of the neighbours |
| ZooKeeper recipe | Yes (Zab) | Yes (creation zxid) | A consensus write | Session expiry while paused; operational weight | Correctness locks, leader election |
| etcd lease lock | Yes (Raft) | Yes (key revision) | A consensus write | Same as ZooKeeper | Correctness locks, Kubernetes-native systems |
| DB row / advisory lock | Only as well as the database | Row version can act as one | One DB round trip | Poolers; locks lost on DB failover | Data that lives in the same database |
| Optimistic CAS / conditional write | Inherits the store's guarantees | The version number is the check | One conditional write | Retry storms under high contention | Low-contention updates |
| Single-writer partitioning | Needs an ownership mechanism | Epoch numbers on reassignment | None per operation | Hot partitions | High-throughput per-key ordering |

## In an interview

* When you say "acquire a lock", say which kind: "this is an efficiency lock, so Redis `SET NX PX` with a token-checked release is enough", or "this protects money, so I'll use a conditional write or a fencing token checked by the database".
* Draw the paused-client timeline and the fencing table. They show you understand that leases expire without the holder noticing.
* Prefer designs without locks: idempotency keys, unique constraints, compare-and-set, or partitioning so that each key has one writer.
* If asked about Redlock, summarize both sides in one sentence each and state your rule: fencing for correctness, a single node for efficiency.
* For leader election, use ZooKeeper or etcd rather than building your own ([consensus and quorums](supp:consensus-and-quorums)).

## Source(s) and further reading

* [How to do distributed locking (Martin Kleppmann, 2016)](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
* [Is Redlock safe? (antirez, 2016)](http://antirez.com/news/101)
* [Distributed locks with Redis (Redis documentation)](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/)
* [ZooKeeper recipes and solutions: locks](https://zookeeper.apache.org/doc/r3.9.3/recipes.html)
* [The Chubby lock service for loosely-coupled distributed systems](http://static.googleusercontent.com/external_content/untrusted_dlcp/research.google.com/en/us/archive/chubby-osdi06.pdf) — linked from the primer
* [PostgreSQL explicit locking (row-level and advisory locks)](https://www.postgresql.org/docs/current/explicit-locking.html)
* [Apache Curator recipes](https://curator.apache.org/)
