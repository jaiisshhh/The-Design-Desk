# Quorums, Leader Election and Consensus

The primer's replication lessons ([master-slave](#master-slave-replication), [master-master](#master-master-replication)) assume something decides which node is the master and that replicas agree on the order of writes. It also notes that "additional logic is needed to promote a slave to a master". This lesson covers that logic: quorums, leader election and consensus protocols such as Raft and Paxos.

## Why agreement is hard

* Messages can be delayed, duplicated or lost, and a slow node looks exactly like a dead one.
* If two nodes both believe they are the master (**split brain**), both accept writes and the data diverges.
* Clocks on different machines disagree, so "the latest write" cannot be decided by wall-clock time alone (see [conflict resolution](supp:conflict-resolution)).

## Majorities

Most agreement protocols rely on a simple fact: **two majorities of the same group always overlap in at least one node.** If every decision needs a majority, two conflicting decisions cannot both succeed.

| Cluster size | Majority | Failures tolerated |
|---|---|---|
| 3 | 2 | 1 |
| 4 | 3 | 1 |
| 5 | 3 | 2 |
| 7 | 4 | 3 |

A cluster of `2f + 1` nodes tolerates `f` failures. Even sizes add cost without adding tolerance, which is why consensus clusters usually have 3 or 5 members.

## Read and write quorums

In leaderless (Dynamo-style) replication, each key has `N` replicas. A write succeeds when `W` replicas acknowledge it; a read queries `R` replicas and takes the newest version it sees.

If **`W + R > N`**, every read set overlaps every successful write set (the `W` replicas that stored the write and the `R` replicas asked by the read cannot be disjoint, because together they would need more than `N` distinct replicas), so a read sees at least one copy of the latest successful write.

| N | W | R | Behaviour |
|---|---|---|---|
| 3 | 2 | 2 | Balanced; tolerates one slow or failed replica for both reads and writes |
| 3 | 3 | 1 | Fast reads, but writes fail if any replica is down |
| 3 | 1 | 3 | Fast writes, but reads are slow and fail if any replica is down |
| 3 | 1 | 1 | Fast and available, but reads may be stale (`W + R ≤ N`) |

Cassandra exposes this per request as consistency levels such as `ONE`, `QUORUM` and `ALL`.

Caveats:

* Quorums alone do not make a system *linearizable* (see [consistency models](supp:consistency-models-and-pacelc)): concurrent writes, partially failed writes and clock-based conflict resolution can still produce surprising results.
* **Sloppy quorums** with *hinted handoff* (Dynamo) accept writes on substitute nodes during failures. This improves availability but breaks the overlap guarantee until the hints are delivered.
* Replicas that missed writes are repaired by **read repair** (fix stale replicas noticed during reads) and **anti-entropy** (background comparison, e.g. with Merkle trees in Dynamo).

## Leader election

Single-leader systems (the primer's master-slave model) need exactly one leader at a time.

* Nodes exchange heartbeats; when the leader is silent for longer than a timeout, an election starts.
* A new leader must be confirmed by a **majority**, so a minority partition cannot elect its own leader.
* The old leader may still be alive but cut off. It must stop acting as leader, which is why leadership is often a **lease** that expires. Leases assume clocks run at roughly the same speed, and a process paused (for example by garbage collection) can wake up still believing it holds the lease, so leases alone are not enough.
* **Fencing tokens**: each new leader gets a higher number, and storage rejects writes carrying an older number. This prevents a paused old leader from corrupting data after it wakes up.

In practice you rarely implement this yourself: you use a coordination service such as **ZooKeeper**, **etcd** or **Consul** (the primer mentions them under [service discovery](#service-discovery)), or Google's **Chubby** (listed in the primer's [real world architectures](#real-world-architectures)).

## Consensus and replicated logs

*Consensus* means a group of nodes agrees on a value — in practice on the **order of an ever-growing log of commands**. If every replica applies the same commands in the same order, every replica ends in the same state (a *replicated state machine*).

A theoretical result (Fischer, Lynch and Paterson, 1985) shows no deterministic algorithm can guarantee consensus in a fully asynchronous network if even one process may crash. Practical protocols stay **safe** always and make **progress** once the network behaves well enough, using timeouts.

### Raft in five steps

Raft (2014) was designed to be easier to understand than Paxos.

1. Every node is a **follower**, **candidate** or **leader**. Time is divided into numbered **terms**.
2. A follower that hears nothing from a leader for a randomized **election timeout** (the paper suggests 150–300 ms) becomes a candidate, increments the term and asks for votes.
3. A node votes for at most one candidate per term, and only for a candidate whose log is at least as up to date as its own. A candidate with votes from a majority becomes leader.
4. The leader appends client commands to its log and replicates them to followers. An entry is **committed** once the leader has stored it on a majority; then it is applied to the state machine and the client is answered. (One subtlety from the paper: a leader decides commitment by counting replicas only for entries from its *own* term; entries left over from earlier terms become committed when a later entry of the current term does.)
5. If a leader fails, a new election happens. The voting rule guarantees the new leader already has every committed entry.

Randomized timeouts make it unlikely that two candidates split the vote repeatedly.

**Paxos** (Lamport) solves the same problem and underlies systems such as Google's Chubby and Spanner; **Zab** is ZooKeeper's protocol; **etcd** and **Consul** use Raft.

### Disadvantage(s): consensus

* Every committed write needs a round trip to a majority — expensive across regions (compare the cross-continent round trip in the primer's [latency numbers](#latency-numbers-every-programmer-should-know)).
* The leader handles all writes and can become a bottleneck; large systems run many independent consensus groups, one per shard.
* A minority partition cannot make progress: consensus systems choose consistency over availability during partitions (CP in [CAP](#cap-theorem) terms).
* Implementations are subtle; use a proven library or service.

## Using it in an interview

* "Use ZooKeeper/etcd for leader election, configuration and locks; don't build consensus from scratch."
* For a key-value store, describe `N`, `W`, `R` and what happens when a replica is down.
* Explain why a cluster has 3 or 5 nodes and how fencing prevents split brain.

## Source(s) and further reading

* [Raft consensus algorithm (website and paper)](https://raft.github.io/)
* [The Secret Lives of Data: Raft visualization](http://thesecretlivesofdata.com/raft/)
* [Paxos Made Simple (Lamport)](https://lamport.azurewebsites.net/pubs/paxos-simple.pdf)
* [Dynamo: Amazon's highly available key-value store](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) — linked from the primer
* [Chubby lock service](http://static.googleusercontent.com/external_content/untrusted_dlcp/research.google.com/en/us/archive/chubby-osdi06.pdf) — linked from the primer
* [How to do distributed locking (fencing tokens)](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
