# Conflict Resolution: Clocks, Versions and CRDTs

The primer notes that in [master-master replication](#master-master-replication) "conflict resolution comes more into play as more write nodes are added and as latency increases", and that AP systems let writes "take some time to propagate when the partition is resolved" ([CAP theorem](#cap-theorem)). It does not say *how* conflicts are resolved. This lesson covers the tools: physical and logical clocks, version vectors, merge strategies and CRDTs.

## When do conflicts happen?

Whenever two replicas accept writes to the same data without coordinating first:

* multi-master or multi-region active-active databases;
* AP systems during a network partition;
* offline-capable apps (mobile, collaborative editors) that sync later.

## Wall-clock time is not enough

It is tempting to keep the write with the latest timestamp — **last write wins (LWW)**. It is simple and Cassandra uses it per column, but:

* Clocks on different machines drift; NTP corrections can move them backwards. A write that happened *later* can carry an *earlier* timestamp and be discarded.
* With truly concurrent writes, LWW **silently drops** one of them. That is acceptable for a "last seen" time, not for a shopping cart or a bank balance.

## Logical clocks

### Lamport timestamps

Each node keeps a counter. It increments the counter for every event and attaches it to messages; on receiving a message it sets `counter = max(local, received) + 1`.

* If event A happened before B (same node earlier, or A's message was received before B, or a chain of such steps), then `L(A) < L(B)`.
* The converse is not true: `L(A) < L(B)` does **not** mean A caused B. Lamport timestamps give a total order (ties broken by node id) but cannot detect concurrency.

### Vector clocks (version vectors)

Each version carries a vector of counters, one per node that has modified it. Comparing two vectors tells you whether one version descends from the other or whether they are **concurrent**:

```python
def compare(a, b):
    """Compare two vector clocks given as {node: counter} dicts."""
    nodes = a.keys() | b.keys()
    a_le_b = all(a.get(n, 0) <= b.get(n, 0) for n in nodes)
    b_le_a = all(b.get(n, 0) <= a.get(n, 0) for n in nodes)
    if a_le_b and b_le_a:
        return "equal"
    if a_le_b:
        return "before"      # b descends from a: keep b
    if b_le_a:
        return "after"       # a descends from b: keep a
    return "concurrent"      # conflict: keep both versions and merge
```

The Dynamo paper walks through a shopping-cart example like this:

| Version | Written by | Vector clock | Relationship |
|---|---|---|---|
| D1 | Sx | `{Sx: 1}` | — |
| D2 | Sx | `{Sx: 2}` | descends from D1 |
| D3 | Sy | `{Sx: 2, Sy: 1}` | descends from D2 |
| D4 | Sz | `{Sx: 2, Sz: 1}` | descends from D2, **concurrent with D3** |
| D5 | Sx (after the client merged D3 and D4) | `{Sx: 3, Sy: 1, Sz: 1}` | descends from both |

Dynamo and Riak return all concurrent versions ("siblings") to the client, which merges them and writes the result back.

### Physical clocks done carefully

* **Hybrid logical clocks** (used by CockroachDB) combine wall-clock time with a logical counter so timestamps stay close to real time but still respect causality.
* **TrueTime** in Google Spanner exposes clock *uncertainty* as an interval and waits out that uncertainty before committing, which lets Spanner order transactions globally.

## Strategies for resolving a conflict

| Strategy | Example | Risk |
|---|---|---|
| Last write wins | User's "last active" timestamp | Lost updates |
| Application merge | Union of two shopping carts (Dynamo) | Deleted items can reappear |
| Ask the user | Document edit conflicts, Git merge conflicts | Friction |
| Keep all versions | Comment threads (append-only) | Storage, UI complexity |
| CRDTs | Counters, sets, collaborative text | Limited data types, metadata overhead |
| Avoid conflicts | Route each user's writes to one "home" region | Higher latency for travelling users |

## CRDTs

**Conflict-free replicated data types** are data structures designed so that replicas can be updated independently and merged in any order, any number of times, always converging to the same value. In the *state-based* kind shown here, replicas exchange their whole state and the merge function is commutative, associative and idempotent, so duplicated or reordered syncs are harmless. (*Operation-based* CRDTs instead send individual operations, which must commute and usually need a delivery layer that does not drop or duplicate them.)

A **grow-only counter (G-Counter)** keeps one count per node; merging takes the per-node maximum:

```python
class GCounter:
    def __init__(self, node_id):
        self.node_id = node_id
        self.counts = {}

    def increment(self, n=1):
        self.counts[self.node_id] = self.counts.get(self.node_id, 0) + n

    def value(self):
        return sum(self.counts.values())

    def merge(self, other):
        for node, count in other.counts.items():
            self.counts[node] = max(self.counts.get(node, 0), count)
```

Other common CRDTs:

* **PN-Counter**: two G-Counters (increments and decrements) — likes that can be removed.
* **G-Set / 2P-Set / OR-Set**: sets that support adds, or adds and removes (in an OR-Set a concurrent add wins over a remove).
* **LWW-Register**: a single value with last-write-wins semantics.
* **Sequence CRDTs** (RGA, and libraries such as Automerge and Yjs) for collaborative text editing.

Collaborative editors historically use **Operational Transformation** (OT), which rewrites each incoming edit to account for concurrent edits it had not seen (for example shifting an insert position). Production OT systems usually rely on a central server to order operations; CRDTs let replicas merge directly with each other, without a central server. The primer's additional question "Design Google Docs" links to *differential synchronization*, a third approach.

### Disadvantage(s): conflict resolution techniques

* Vector clocks grow with the number of writers and need pruning.
* Application-level merges push complexity to every client.
* CRDTs cover specific data types and can carry significant metadata (e.g. tombstones for removed elements).

## Source(s) and further reading

* [Time, Clocks, and the Ordering of Events in a Distributed System (Lamport, 1978)](https://lamport.azurewebsites.net/pubs/time-clocks.pdf)
* [Dynamo: Amazon's highly available key-value store](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) — section on versioning and vector clocks (linked from the primer)
* [Vector clock](https://en.wikipedia.org/wiki/Vector_clock)
* [Conflict-free replicated data type](https://en.wikipedia.org/wiki/Conflict-free_replicated_data_type) and [crdt.tech](https://crdt.tech/)
* [Differential synchronization](https://neil.fraser.name/writing/sync/) — linked from the primer
* [Spanner: Google's globally-distributed database](http://research.google.com/archive/spanner-osdi2012.pdf) — TrueTime (linked from the primer)
