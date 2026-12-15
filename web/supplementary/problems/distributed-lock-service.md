# Design a Distributed Lock Service (Chubby / ZooKeeper)

*Distributed systems keep needing the same small, critical decisions: who is the leader, who holds this lock, which servers are alive, what the configuration is. Getting them wrong causes split brain and corrupted data, so teams share one **coordination service**, such as Google's Chubby, Apache ZooKeeper or etcd. [Distributed Locks and Leases](supp:topics/distributed-locking) explains how to *use* one; this problem designs the service itself: a replicated state machine with sessions, ephemeral nodes, watches, fencing tokens, read scaling, client caching and disaster recovery.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Client** opens a session and keeps it alive; if the client dies, the session expires
* **Client** creates, reads, updates and deletes small nodes in a hierarchical namespace (`/locks/billing/leader`), including **ephemeral** nodes that disappear with their session
* **Client** sets a **watch** on a node and is notified once when it changes
* **Client** acquires and releases a lock and receives a **fencing token** to pass to the resources it protects
* **Service** never loses an acknowledged write and stays available while a majority of its replicas is up
* **Service** serves many more reads than writes, from many clients, with a clear consistency contract
* **Operator** can recover the service after losing a whole cell

#### Out of scope

* Storing large data: the service is for small coordination data (kilobytes per node), not a database
* High-frequency, fine-grained locks (thousands of acquisitions per second per lock); those belong in the application, partitioned by coarse locks from this service, as the Chubby paper recommends
* Byzantine (malicious) failures; we assume servers fail by crashing
* Implementing Raft or Paxos internals (see [Raft in five steps](supp:consensus-and-quorums#raft-in-five-steps))

### Constraints and assumptions

#### State assumptions

* One **cell** of **5 replicas** per region, spread over 3 availability zones as 2 + 2 + 1
* **50,000** client processes, each with one session; session timeout **12 seconds**, and an idle client sends a keep-alive every **4 seconds** (one third of the timeout, as ZooKeeper's client library does)
* **1 million** nodes with ~1 KB of data each
* **2,000 writes per second** on average (lock acquire and release, ephemeral registrations, configuration changes, session open and close), bursting to 10× when a large fleet restarts
* Reads dominate: with client caching, about **20,000 reads per second** reach the servers
* **500,000** watches registered at any time
* Assumed network and disk: ~1 ms round trip between AZs, ~1 ms for an SSD `fsync`

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Keep-alives: 50,000 sessions / 4 s = **12,500 per second**. That is six times the write rate: session maintenance, not locking, is the largest steady load
* State size: 1 million × ~1 KB ≈ **1 GB**, held entirely in memory on **every** replica (plus ~100 bytes × 500,000 ≈ 50 MB of watch tables)
* Replication log: 2,000 writes/s × ~1.2 KB (data plus header) ≈ 2.4 MB/s ≈ **207 GB per day** before compaction; a snapshot every ~100,000 transactions (every ~50 s at the average rate) lets older log segments be deleted
* Leader fan-out: each write goes to 4 followers, so 2.4 MB/s × 4 ≈ 10 MB/s of replication traffic: small
* Write latency: leader `fsync` + one round trip to followers + their `fsync` ≈ **3–10 ms** in-region; a write needs 3 of 5 replicas, so the cell tolerates **2 failures**
* Recovery: sending a 1 GB snapshot to a new replica at 100 MB/s takes ~10 s, plus replaying the log since the snapshot
* Herd risk: one change to a node watched by 50,000 clients means 50,000 notifications and up to 50,000 immediate reads (Step 4)

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Lock service: one 5-replica cell",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients + library", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "DNS: cell members", "x": 0, "y": 0 },
    { "id": "f1", "type": "service", "label": "Follower 1 (AZ b)", "x": 3, "y": 1 },
    { "id": "f2", "type": "service", "label": "Follower 2 (AZ c)", "x": 3, "y": 5 },
    { "id": "leader", "type": "service", "label": "Leader (AZ a)", "x": 5, "y": 3 },
    { "id": "f3", "type": "service", "label": "Follower 3 (AZ a)", "x": 7, "y": 1 },
    { "id": "f4", "type": "service", "label": "Follower 4 (AZ b)", "x": 7, "y": 5 },
    { "id": "backup", "type": "object-store", "label": "Snapshot backups", "x": 9, "y": 3 }
  ],
  "edges": [
    { "from": "dns", "to": "client", "label": "server list" },
    { "from": "client", "to": "f1", "label": "session, reads" },
    { "from": "client", "to": "f2", "label": "session, reads" },
    { "from": "f1", "to": "leader", "label": "forward writes" },
    { "from": "f2", "to": "leader", "label": "forward writes" },
    { "from": "leader", "to": "f3", "label": "propose/commit" },
    { "from": "leader", "to": "f4", "label": "propose/commit" },
    { "from": "leader", "to": "backup", "label": "periodic" }
  ]
}
```

* Every replica holds the **whole** namespace in memory, a write-ahead log and periodic snapshots on local SSD. The replicas elect a **leader** with a consensus protocol (Zab in ZooKeeper, Paxos in Chubby, Raft in etcd).
* **Writes** go to the leader, which appends them to the replicated log; once a majority has the entry on disk it is committed and every replica applies it, in log order, to its in-memory tree. That makes the service a **replicated state machine** ([consensus and replicated logs](supp:consensus-and-quorums#consensus-and-replicated-logs)).
* Clients find servers through DNS and keep one connection to one server. The **client library** handles keep-alives, reconnects, watch re-registration, caching and lock recipes.
* Chubby sends every request to the master; ZooKeeper lets any server answer reads. That choice drives the consistency trade-off in Step 3.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Service stores the namespace as a replicated state machine

```text
node "/locks/billing/lock-0000000042"
  data            bytes (≤ 1 MB, typically < 1 KB)
  version         incremented on every setData        (enables compare-and-set)
  czxid, mzxid    transaction ids of creation and last change
  ephemeral_owner session id, or 0 for persistent nodes
  cversion        child-list version; also feeds the SEQUENTIAL suffix counter
  acl             who may read, write, create children, admin
```

```text
create(path, data, flags[EPHEMERAL|SEQUENTIAL]) → actual path
get(path, watch?) → (data, stat)          exists(path, watch?) → stat | none
set(path, data, expected_version)         delete(path, expected_version)
children(path, watch?) → names            multi([ops])  (atomic batch)
sync(path)                                (catch this server up with the leader)
```

Every committed write gets a **transaction id (zxid)**: a 64-bit number made of the leader's **epoch** (high bits, incremented at every leader change) and a counter (low bits). zxids are strictly increasing across the cell's whole history, so they order all changes and make good fencing tokens. Updates are conditional on `expected_version`, so clients can build compare-and-set without locks.

Two ordering guarantees, as in the ZooKeeper paper, make the client recipes possible: **writes are linearizable**, and **each client's requests run in the order it sent them**. Writes are idempotent state changes keyed by zxid, so replaying a log over a "fuzzy" snapshot taken while writes continued is safe.

### Use case: Client opens a session and keeps it alive

A session is a **lease** ([leases](supp:topics/membership-and-discovery#leases)):

1. `open_session(timeout=12 s)` is a write: the leader assigns a session id, and every replica learns about it.
2. The client's server tracks its keep-alives. Followers forward "session X is alive" to the leader in **batches**, so 12,500 keep-alives per second become a few hundred messages per second at the leader.
3. If nothing arrives for the timeout, the **leader** proposes `close_session(X)` as a log entry. Applying it deletes X's **ephemeral nodes** on every replica at the same log position, so all replicas agree on exactly when a lock was released.
4. The client library times the lease conservatively from when it *sent* its last successful keep-alive. If it hears nothing for 2/3 of the timeout it switches to another server. When the lease may be over, it tells the application that the session is **in jeopardy** and stops trusting cached data, as Chubby's library does.
5. On reconnecting to a different server, the client presents the last zxid it has seen, and the server refuses to serve it until its own state has caught up to that zxid. A client therefore never goes back in time.

**Leader failover without mass expiry.** If the leader dies, a new one takes a few seconds to be elected (the Chubby paper reports elections typically take a few seconds (6 s and 4 s in two recent cases), occasionally up to 30 s; ZooKeeper's paper measured under 200 ms in its tests). Clients whose keep-alives went unanswered must not all be expired by the new leader. The new leader therefore treats every session as freshly renewed when it takes over, and Chubby gives clients a **grace period** (45 seconds by default) to find the new master before they give up. Election time is invisible to well-behaved clients.

### Use case: Client watches nodes for changes

* A read with `watch=true` registers a **one-time trigger** in the memory of the client's server; watches are not replicated (500,000 cost ~50 MB, spread across servers).
* When that server applies a write affecting the node, it notifies the client ("`/config/db` changed") and drops the watch. The notification carries no data: the client re-reads and re-arms in one call. Intermediate changes are not delivered separately, but the re-read returns the latest state, which is what matters.
* A client sees the notification **before** it can see the new data, because the server sends notifications in log order on the same connection.
* After moving to another server, the library re-registers its watches with the last zxid it saw, and the server fires at once for anything changed in between. Session events (disconnected, expired) also reach watchers.

### Use case: Client acquires a lock with a fencing token

The lock recipe itself (an ephemeral sequential node, then wait for the predecessor's node to disappear) is explained in [ZooKeeper: ephemeral sequential znodes](supp:topics/distributed-locking#zookeeper-ephemeral-sequential-znodes). The service's job is to make it safe:

* **Ephemeral nodes** release the lock automatically when the holder's session expires.
* **Sequential nodes** form a FIFO queue in which each waiter watches only its predecessor, so a release wakes **one** client, not all of them.
* **Fencing tokens.** A holder whose session expired during a long pause may still believe it holds the lock ([the paused client](supp:topics/distributed-locking#how-locks-fail-the-paused-client)). The service returns a token with each grant, and the protected resource rejects tokens lower than the highest it has seen ([fencing tokens](supp:topics/distributed-locking#fencing-tokens)). Use the lock node's `czxid` rather than its per-directory sequence number: the zxid keeps increasing even if the lock directory is deleted and recreated. Chubby packages the same idea as a **sequencer** (lock name, mode and generation number) and adds a **lock-delay** of up to one minute for resources that cannot check tokens.

A minimal lock table with session leases, ephemeral ownership, FIFO hand-off and fencing, and a resource that checks tokens:

```python
from collections import deque


class SessionExpired(Exception):
    pass


class StaleToken(Exception):
    pass


class LockTable:
    """The lock part of the replicated state machine (what every replica applies).

    Sessions are leases kept alive by keep-alives. Locks are ephemeral: they
    vanish with their session. Each grant gets a fencing token from one counter
    that never goes backwards, like a zxid. Tokens are assigned at grant time in
    this sketch, whereas a real czxid is fixed when the waiter enqueues (creates
    its node); both increase under FIFO hand-off. Waiters queue in FIFO order and only
    the next one is woken (no herd). In the real service the leader turns
    "session X expired" into a log entry so all replicas agree.
    """

    def __init__(self, clock, session_ttl=12.0):
        self.clock, self.ttl = clock, session_ttl
        self.sessions = {}       # session id -> lease expiry time
        self.holders = {}        # lock name -> (session id, token)
        self.queues = {}         # lock name -> deque of waiting session ids
        self.last_token = 0
        self.notifications = []  # (session id, lock name, token) wake-ups sent
        self._next_session = 1

    def open_session(self):
        sid, self._next_session = self._next_session, self._next_session + 1
        self.sessions[sid] = self.clock() + self.ttl
        return sid

    def keep_alive(self, sid):
        if sid not in self.sessions:
            raise SessionExpired(sid)
        self.sessions[sid] = self.clock() + self.ttl

    def acquire(self, sid, name):
        """Return a fencing token if granted now, else queue and return None."""
        self.keep_alive(sid)
        if name not in self.holders:
            return self._grant(name, sid)
        if self.holders[name][0] != sid and sid not in self.queues.setdefault(name, deque()):
            self.queues[name].append(sid)
        return None

    def release(self, sid, name):
        if self.holders.get(name, (None,))[0] == sid:
            del self.holders[name]
            self._wake_next(name)

    def expire_sessions(self):
        now = self.clock()
        for sid in [s for s, exp in self.sessions.items() if exp <= now]:
            del self.sessions[sid]
            for q in self.queues.values():
                if sid in q:
                    q.remove(sid)
            for name in [n for n, (owner, _) in self.holders.items() if owner == sid]:
                self.release(sid, name)        # ephemeral: the lock dies with the session

    def _grant(self, name, sid):
        self.last_token += 1
        self.holders[name] = (sid, self.last_token)
        return self.last_token

    def _wake_next(self, name):
        q = self.queues.get(name)
        while q:
            sid = q.popleft()
            if sid in self.sessions:           # skip waiters whose session already died
                token = self._grant(name, sid)
                self.notifications.append((sid, name, token))
                return


class FencedStore:
    """A resource that remembers the highest token per key and rejects older ones."""

    def __init__(self):
        self.data, self.highest = {}, {}

    def write(self, key, value, token):
        if token < self.highest.get(key, 0):
            raise StaleToken(f"token {token} < {self.highest[key]}")
        self.highest[key], self.data[key] = token, value


if __name__ == "__main__":
    now = [0.0]
    locks, store = LockTable(clock=lambda: now[0], session_ttl=12.0), FencedStore()
    a, b, c = locks.open_session(), locks.open_session(), locks.open_session()

    t_a = locks.acquire(a, "invoice-42")
    assert t_a == 1
    assert locks.acquire(b, "invoice-42") is None and locks.acquire(c, "invoice-42") is None
    store.write("invoice-42", "written by A", t_a)

    # A stalls (GC pause) and sends no keep-alives; B and C keep theirs.
    for _ in range(4):
        now[0] += 4.0
        locks.keep_alive(b); locks.keep_alive(c)
        locks.expire_sessions()
    assert a not in locks.sessions
    t_b = locks.holders["invoice-42"][1]
    assert locks.holders["invoice-42"][0] == b and t_b == 2
    assert locks.notifications == [(b, "invoice-42", 2)]   # only B woke, not C (no herd)
    store.write("invoice-42", "written by B", t_b)

    # A wakes up still believing it holds the lock: the store rejects it.
    try:
        store.write("invoice-42", "late write by A", t_a)
        raise AssertionError("stale write accepted")
    except StaleToken:
        pass
    assert store.data["invoice-42"] == "written by B"
    try:
        locks.keep_alive(a)
        raise AssertionError("expired session revived")
    except SessionExpired:
        pass

    locks.release(b, "invoice-42")
    assert locks.holders["invoice-42"] == (c, 3)               # FIFO hand-off to C
    locks.release(c, "invoice-42")
    assert "invoice-42" not in locks.holders

    d = locks.open_session()                                   # lock recreated later:
    assert locks.acquire(d, "invoice-42") == 4                 # the token still only grows
    print("all assertions passed")
```

### Use case: Clients read at scale

The ZooKeeper paper reports read-to-write ratios between 10:1 and 100:1 for a busy production workload, so where reads are served is the main design choice:

| Read path | Consistency | Read capacity | Used by |
|---|---|---|---|
| Leader only, under a **leader lease** | Linearizable: the lease guarantees no other leader exists | One machine | Chubby (master serves all reads) |
| Leader confirms leadership with a quorum first | Linearizable | Any member: it obtains a read index from the leader (one quorum heartbeat), waits until it has applied that index, then reads locally | etcd's default (linearizable) reads |
| **ZooKeeper local read** | Possibly stale, but never older than what this client has seen (zxid check on reconnect); per-client order preserved | Grows with replicas | ZooKeeper reads |
| **etcd serializable read** | Possibly stale, and can go back in time across members unless the client tracks revisions | Grows with replicas | etcd `serializable` reads |
| `sync`, then a follower read | Up to date as of the `sync` (costs about a light write) | Grows with replicas | ZooKeeper when freshness matters |

Our cell serves reads from any replica and offers `sync` and linearizable reads for callers that need them. The trade-off to state: a follower read can miss a write another client made a few milliseconds ago. That is fine for configuration and membership, which are protected by watches anyway. For anything correctness-critical, use a conditional write or a fencing token rather than a read ([consistency models](supp:consistency-models-and-pacelc#session-guarantees-client-centric)).

**Client-side caching, Chubby style.** Chubby clients cache node data and metadata, and the cache is kept **consistent**, not merely "fresh within a TTL":

1. The master records which clients cache which nodes.
2. On a write, it sends **invalidations** to those clients (piggybacked on keep-alive replies) and **blocks the write** until each has acknowledged or its lease has expired.
3. Clients drop the entry and re-fetch on the next read.

Reads then mostly never leave the client. Server traffic is dominated by KeepAlives (93% of RPCs in the paper's sample cell), and writes are well under 1% even with aggressive caching. The cost: a write to a widely cached node waits for many acknowledgements, up to a lease timeout if a client is unreachable. ZooKeeper leaves caching to applications, which combine a cache with watches; that is simpler for the server but only eventually consistent.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Lock service: scaled and replicated",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients (50k sessions)", "x": 0, "y": 3 },
    { "id": "proxy", "type": "lb", "label": "Proxies (keep-alives)", "x": 2, "y": 5 },
    { "id": "obs", "type": "service", "label": "Observers (no vote)", "x": 2, "y": 1 },
    { "id": "cellA", "type": "service", "label": "Cell A: 5 voters", "x": 4, "y": 3 },
    { "id": "cellB", "type": "service", "label": "Cell B (other subtree)", "x": 4, "y": 6 },
    { "id": "global", "type": "service", "label": "Global cell (regions)", "x": 6, "y": 0 },
    { "id": "mirror", "type": "worker", "label": "Mirroring", "x": 6, "y": 2 },
    { "id": "backup", "type": "object-store", "label": "Snapshot backups", "x": 6, "y": 4 },
    { "id": "standby", "type": "service", "label": "Standby cell (DR)", "x": 8, "y": 4 },
    { "id": "mon", "type": "monitor", "label": "Session + lag alerts", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "obs", "label": "reads, watches" },
    { "from": "client", "to": "proxy" },
    { "from": "proxy", "to": "cellA", "label": "batched" },
    { "from": "obs", "to": "cellA", "label": "forward writes" },
    { "from": "client", "to": "cellB" },
    { "from": "global", "to": "mirror", "label": "config files" },
    { "from": "mirror", "to": "cellA" },
    { "from": "cellA", "to": "backup", "label": "every few hours" },
    { "from": "backup", "to": "standby", "label": "restore" },
    { "from": "cellA", "to": "mon" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Herd effects.** Coordination services fail most often from synchronized clients, not from data volume.

* **Lock waiters:** the predecessor-watch queue wakes one waiter per release, never all of them.
* **Hot watched nodes:** 50,000 clients watching `/config/db` all re-read within milliseconds of a change. Spread them over observers, have the library add a random delay (0–2 s) before re-reading non-urgent data, or watch a small version node and fetch large data from elsewhere.
* **Reconnect and session storms:** after a server restarts, its clients reconnect to the others with jittered exponential backoff ([retries with jitter](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)). After a leader change, the grace period stops the new leader from expiring everyone, and expirations are rate-limited, so a network blip does not delete thousands of ephemeral nodes at once.
* **Throttling:** each server caps outstanding requests and per-client rates, so one buggy client polling in a loop cannot starve the cell.

**2. Read and keep-alive scaling: followers, observers and proxies.** Adding voters does *not* add capacity: every write must reach a majority, so the ZooKeeper paper measured lower write throughput with more servers. Instead:

* **Observers** (a later ZooKeeper feature) are non-voting replicas: they receive committed transactions, serve reads, watches and sessions locally, and forward writes. They add read capacity without slowing writes, and can sit in other AZs or regions because losing one does not affect the quorum.
* **Proxies** (Chubby) handle keep-alives and cached reads for thousands of clients each. With N clients behind a proxy, the cell sees one keep-alive stream instead of N, which matters because keep-alives are the largest load here.

**3. Write scaling: more cells, not bigger ones.** One consensus group has one leader, which caps write throughput. Partition the namespace: different subtrees (`/billing`, `/search`) live in different cells, and a team's lock and its fencing tokens stay inside one cell. Both papers describe this: Chubby with many cells and an optional partitioned namespace, ZooKeeper by splitting data across ensembles.

**4. Typical capacity limits.** Know the published ceilings rather than inventing new ones:

| Limit | Published figure |
|---|---|
| Data per node | ZooKeeper: 1 MB by default; whole tree held in memory |
| Request size and total data (etcd) | 1.5 MiB per request; 2 GiB storage by default, 8 GiB suggested maximum |
| Throughput | ZooKeeper paper: tens to hundreds of thousands of operations per second for read-dominated workloads |
| Clients per cell | Chubby paper: 90,000 clients talking directly to one master |

Our 1 GB and 2,000 writes per second fit comfortably. Treat the service as a control plane: reject large values and polling, and store only pointers and versions for bulk data.

**5. Disaster recovery.** Placing the 5 replicas as 2 + 2 + 1 across 3 AZs survives the loss of any one AZ (at least 3 replicas remain); losing two AZs stops writes. For larger disasters ([RTO and RPO](supp:multi-region-and-disaster-recovery#rto-and-rpo)):

* **Backups.** Snapshot the state every few hours to object storage in another region; Chubby writes snapshots to a GFS cell in a different building every few hours, chosen so that the backup does not depend on the cell it protects ([backups are not replicas](supp:multi-region-and-disaster-recovery#backups-are-not-replicas)).
* **Restore without reusing tokens.** A restored cell has lost writes made after the snapshot, so its zxid counter would restart *below* fencing tokens already handed out, and a resource could then accept a stale holder. Restore with an epoch **higher than any the old cell could have used**. Record the current epoch outside the cell (for example, with each backup and in monitoring), or jump it by a large margin, so every new token exceeds every old one. All sessions are gone, so clients must re-create ephemeral nodes and re-acquire locks.
* **Standby and mirroring.** Keep a standby cell in another region, loaded from recent snapshots. For rarely written global configuration, use a **global cell** with replicas in several regions and mirror its files into regional cells, as Chubby does; its cross-region writes are slow, so nothing latency-sensitive uses it.

**6. Observability.** Alert on leader changes, commit latency (p99), follower lag in zxids, session expiration rate, outstanding requests, snapshot age and number of watches ([observability](supp:observability)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why 5 replicas and not 3 or 7?** Five tolerate two failures, so one replica can be down for maintenance while another fails; seven tolerate three but slow every write.
* **Why not run consensus across regions for one global cell?** Every write would pay a cross-region round trip; keep regional cells and a small global cell for rarely written data.
* **Leader election on top of the service?** Each candidate creates an ephemeral sequential node; the lowest is leader and the zxid of its node is the leader's fencing epoch ([leader election](supp:consensus-and-quorums#leader-election)).
* **Service discovery?** Each instance registers an ephemeral node under `/services/payments/`; clients list and watch the children ([membership and discovery](supp:topics/membership-and-discovery#service-discovery)).
* **Why are watches one-shot?** The server keeps no unbounded queue per client; the client re-reads current state and re-arms, which is always correct even if it missed intermediate changes.
* **Can the session timeout be short, say 1 second?** Then a GC pause or a brief network blip expires sessions and drops locks; Chubby even lengthens leases under heavy load to reduce keep-alive traffic.

### Common mistakes

* Treating the coordination service as a database or a message queue (large values, high write rates, polling).
* Adding more voting replicas to "scale" and slowing down every write.
* Assuming follower reads are linearizable, or that holding a lock makes a write safe without a fencing token.
* Letting every waiter watch the lock node, so each release wakes the whole herd.
* Expiring all sessions after a leader change.
* Restoring from backup without bumping the epoch, so fencing tokens go backwards.

## Source(s) and further reading

* [The Chubby lock service for loosely-coupled distributed systems (Burrows, OSDI 2006)](http://static.googleusercontent.com/external_content/untrusted_dlcp/research.google.com/en/us/archive/chubby-osdi06.pdf) (linked from the primer): five-replica cells, master leases, sessions and KeepAlives (12 s default lease, 45 s grace period), invalidation-based caching, sequencers and lock-delay, proxies, backups, 90,000 clients
* [ZooKeeper: Wait-free coordination for Internet-scale systems (Hunt et al., USENIX ATC 2010)](https://www.usenix.org/legacy/event/usenix10/tech/full_papers/Hunt.pdf): linearizable writes and FIFO client order, local reads and `sync`, one-time watches, the herd-free lock recipe, fuzzy snapshots, throughput figures
* [ZooKeeper Programmer's Guide](https://zookeeper.apache.org/doc/r3.9.3/zookeeperProgrammers.html) and [ZooKeeper Observers](https://zookeeper.apache.org/doc/r3.9.3/zookeeperObservers.html)
* [etcd system limits](https://etcd.io/docs/v3.5/dev-guide/limit/) and [etcd API guarantees (linearizable vs serializable reads)](https://etcd.io/docs/v3.5/learning/api_guarantees/)
* [How to do distributed locking (Martin Kleppmann, 2016)](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
* [Distributed Locks and Leases](supp:topics/distributed-locking), [Quorums, Leader Election and Consensus](supp:consensus-and-quorums) and [Heartbeats, Service Discovery and Gossip](supp:topics/membership-and-discovery)
