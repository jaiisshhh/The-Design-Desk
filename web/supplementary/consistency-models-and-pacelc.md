# Consistency Models and PACELC

The primer describes three [consistency patterns](#consistency-patterns) — weak, eventual and strong — and frames the trade-off with the [CAP theorem](#cap-theorem). Real systems and interview discussions use a finer vocabulary. This lesson maps the most useful consistency models, separates them from database isolation levels, and introduces PACELC, which adds the latency trade-off that exists even when the network is healthy.

## A spectrum, not three boxes

From strongest to weakest (simplified):

| Model | Guarantee | Typical way to get it | Cost |
|---|---|---|---|
| **Linearizability** (strong, atomic) | Every operation appears to take effect instantly at some point between its start and end; once any read sees a new value, all later reads do | Single leader with synchronous replication or consensus ([Raft](supp:consensus-and-quorums)) | Coordination on every write; unavailable on the minority side of a partition |
| **Sequential consistency** | All nodes see operations in the same order, consistent with each client's own order (but not necessarily real time) | Total order broadcast | Similar coordination costs |
| **Causal consistency** | Operations that are causally related (a reply after the message it answers) are seen in that order by everyone; unrelated operations may appear in different orders | Tracking dependencies, e.g. with version vectors | Metadata; still allows divergence for concurrent writes |
| **Session guarantees** | Per-client promises (below) | Sticky sessions, tracking the client's last write | Cheap |
| **Eventual consistency** | If writes stop, all replicas eventually converge | Asynchronous replication | Reads can be arbitrarily stale |

Causal consistency can stay available during a network partition as long as each client keeps talking to the same replica ("sticky available"), and a slightly stronger real-time variant has been proven to be the strongest model achievable in an always-available system. Linearizability and sequential consistency cannot stay available on the minority side of a partition.

### Session guarantees (client-centric)

These four guarantees fix most user-visible anomalies of eventual consistency at low cost:

* **Read your writes**: after you update your profile, *you* always see the update. Implementation: read your own data from the leader for a short time after writing, or remember the timestamp/version of your last write and only read from replicas that have caught up.
* **Monotonic reads**: you never see newer data and then older data (e.g. a comment that appears and then disappears). Implementation: route each user to the same replica.
* **Monotonic writes**: your writes are applied in the order you made them.
* **Writes follow reads**: if you reply to a comment you read, your reply is ordered after that comment.

The primer's [master-slave replication](#master-slave-replication) with read replicas gives eventual consistency by default; adding read-your-writes is a common interview follow-up.

## Consistency ≠ isolation

The "C" in CAP and the "C" in ACID are different ideas, and the "I" (isolation) in [ACID](#relational-database-management-system-rdbms) is yet another axis:

* **Replica consistency** is about copies of the same data on different machines.
* **Isolation** is about concurrent *transactions* touching several items on one logical database.

| Isolation level | Prevents (in addition to the rows above) | Still allows |
|---|---|---|
| Read uncommitted | Dirty writes (overwriting another transaction's uncommitted write) | Dirty reads, and everything below |
| Read committed | Dirty reads | Non-repeatable reads, lost updates, write skew, phantoms |
| Repeatable read / snapshot isolation | Non-repeatable reads | Write skew; phantoms and lost updates in some databases |
| Serializable | All of the above | — |

Each database implements these names a little differently (PostgreSQL's "repeatable read" is snapshot isolation, for example), so check its documentation rather than relying on the label.

*Serializability* (transactions behave as if run one at a time) plus *linearizability* (real-time order) is called **strict serializability**; Google Spanner calls its version *external consistency*.

## From CAP to PACELC

CAP's precise statement is narrow: C means linearizability, A means every request to a non-failing node gets a response, and the choice only applies **during a network partition**. Two practical problems follow:

* Partitions are rare, but replication **latency** is always present.
* Most systems are neither purely CP nor purely AP; behaviour depends on configuration and the operation.

**PACELC** (Daniel Abadi, 2012) states the trade-off in two parts:

> If there is a **P**artition, choose **A**vailability or **C**onsistency; **E**lse (normal operation), choose **L**atency or **C**onsistency.

| System (as classified in Abadi's 2012 paper; configurations vary) | During a partition | Normally |
|---|---|---|
| Dynamo, Cassandra, Riak (default settings) | Availability | Latency |
| VoltDB / H-Store, fully synchronous systems | Consistency | Consistency |
| Yahoo PNUTS | Consistency | Latency |
| MongoDB (default settings at the time) | Availability | Consistency |

Synchronous replication to a replica in another region costs a cross-region round trip on every write even when nothing is broken — that is the "EL vs EC" choice. Try the partition half of the story in the [CAP demonstration](/toolkit/cap).

## Choosing a model in an interview

* Money, inventory counts, unique usernames, leader election → **linearizable** operations (or serializable transactions).
* Social feeds, likes, view counts, product catalogs → **eventual** consistency with **read-your-writes** for the author.
* Chat and comment threads → **causal** ordering matters (replies after messages).
* Say what the user would notice: "a user might not see a friend's post for a second, but always sees their own."

## Source(s) and further reading

* [Consistency models (Jepsen)](https://jepsen.io/consistency) — map of models and their relationships; see also its [causal consistency](https://jepsen.io/consistency/models/causal) page for availability under partitions
* [Consistency Tradeoffs in Modern Distributed Database System Design (PACELC, Abadi)](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf)
* [CAP twelve years later: how the "rules" have changed (Brewer)](https://www.infoq.com/articles/cap-twelve-years-later-how-the-rules-have-changed/)
* [Please stop calling databases CP or AP (Kleppmann)](https://martin.kleppmann.com/2015/05/11/please-stop-calling-databases-cp-or-ap.html)
* [CAP theorem revisited](https://robertgreiner.com/cap-theorem-revisited/) — linked from the primer
* [Consistency model](https://en.wikipedia.org/wiki/Consistency_model)
* [Transaction isolation (PostgreSQL documentation)](https://www.postgresql.org/docs/current/transaction-iso.html) — how one database maps the isolation level names to behaviour
