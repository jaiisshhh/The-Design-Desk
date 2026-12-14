# Heartbeats, Service Discovery and Gossip

The primer's [service discovery](#service-discovery) section names Consul, etcd and ZooKeeper and says health checks "help verify service integrity". Its [active-passive fail-over](#fail-over) pattern starts with heartbeats sent between servers. Both rest on the same question: **which machines are alive right now, and where are they?** This lesson covers failure detectors, leases, service discovery and gossip.

Leader election builds on failure detection and is covered in [quorums, leader election and consensus](supp:consensus-and-quorums). Kubernetes basics are in [containers and orchestration](supp:containers-and-orchestration), and locking with leases is in [distributed locks and leases](supp:topics/distributed-locking).

## Failure detection with heartbeats

### You cannot tell slow from dead

In an asynchronous network, a message can be delayed for any length of time. When node A hears nothing from node B, B may have crashed, be paused (garbage collection, VM migration), be overloaded, or be cut off by a network that drops packets in one direction. A itself may also be too busy to process B's messages. From A's point of view these cases look identical, so every practical system uses **timeouts**: after enough silence, A *suspects* B. A failure detector is always a guess. The theory of failure detectors (Chandra and Toueg, 1996) trades two properties against each other:

* **Completeness**: every crashed node is eventually suspected.
* **Accuracy**: live nodes are not suspected (or rarely are).

Completeness is easy to achieve: suspect anything that is silent for long enough. Accuracy is the hard part.

### Push vs pull

| | Push (heartbeats) | Pull (probing / health checks) |
|---|---|---|
| How | The monitored node sends "I'm alive" every interval | The monitor sends a request and expects a reply |
| What it proves | The process is running and can reach the monitor | The node can receive and answer a request, possibly after running deeper checks |
| Typical use | Cluster membership, leader heartbeats in Raft, agents reporting to a registry | Load balancer health checks, Kubernetes probes, SWIM's ping |
| Weakness | A process can keep heartbeating while its real work is broken | The monitor does work per target; many monitors probing many targets adds load |
### Timeouts: detection speed vs false positives

Say each node sends a heartbeat every interval `h`, and a peer is suspected after `k` missed heartbeats. The timeout is then about `k × h`, and the worst-case detection time is roughly `k × h` plus the network delay.

* With `h = 1 s` and `k = 3`, a crash is noticed in about 3–4 seconds.
* A 5-second garbage-collection pause or a short network blip also causes a **false positive**. The live node is declared dead, its work is reassigned, and it may come back still believing it owns that work.

Shorter timeouts mean faster failover and more false alarms. A false alarm is not free: it triggers failover and data movement, adding load just when the system may be struggling. Many systems therefore separate **suspect** from **confirmed dead**, and wait longer before expensive actions such as re-replicating data.

### Topology matters too

* **Centralized**: every node heartbeats to one monitor, which becomes a bottleneck and a single point of failure.
* **All-to-all**: `O(N²)` messages per interval. This is fine for 5 nodes and impossible for 5,000.
* **Gossip-style**: each node keeps a heartbeat *counter* per peer, increments its own, and merges tables with a few random peers. A peer whose counter stops increasing is suspected. Per-node load stays roughly constant (see [gossip protocols](#gossip-protocols)).

### Phi accrual failure detectors

A fixed timeout ignores how the network actually behaves: a 2-second silence is alarming on a quiet LAN and normal on a congested WAN link. The **φ (phi) accrual failure detector** (Hayashibara, Défago, Yared and Katayama, 2004) outputs a continuous **suspicion level** instead of a yes/no verdict:

1. Record the arrival times of recent heartbeats in a sliding window, and estimate the distribution of the gaps between them (mean and variance).
2. When asked about the peer, measure the time `t` since the last heartbeat.
3. Compute `φ = −log10(P_later(t))`, where `P_later(t)` is the probability, under the estimated distribution, that a heartbeat arrives more than `t` after the previous one.
4. Each application picks its own threshold: a node is treated as failed when `φ` exceeds it.

The scale is easy to read. `φ = 1` means about a 10% chance that the suspicion is wrong (under the model), `φ = 2` means about 1%, and `φ = 3` means about 0.1%.

Worked example, assuming normally distributed gaps with a mean of 1,000 ms and a standard deviation of 100 ms:

* After 1,300 ms of silence (3 standard deviations), `P_later ≈ 0.00135`, so `φ ≈ 2.9`.
* After 1,500 ms (5 standard deviations), `P_later ≈ 2.9 × 10⁻⁷`, so `φ ≈ 6.5`.

If the network becomes jittery, the measured variance grows and the same silence produces a lower φ, so the detector adapts automatically. Cassandra uses a modified accrual detector, configured with `phi_convict_threshold` (see the [Cassandra paper notes](supp:papers/5-cassandra)), and Akka Cluster uses one as well.

## Leases

A **lease** is a claim valid for a limited time: "you hold this role or resource until time T, unless you renew it" (Gray and Cheriton, 1989). A client obtains a lease with a time to live (TTL), say 10 seconds, and renews it well before expiry, often every third of the TTL, so that one lost renewal is not fatal. If the client crashes or is partitioned away, the renewals stop and the lease expires. The coordinator then releases whatever was attached to it (a registry entry, a lock, a leadership role). It grants it to someone else only after expiry plus a margin for clock-rate differences.

Unlike plain heartbeats, leases tell the **holder** when it must stop acting: a leader whose lease has expired steps down even if it cannot reach anyone. But a paused process does not notice time passing. One that pauses for 15 seconds wakes up still "holding" a lease that expired 5 seconds earlier. That is why [distributed locks and leases](supp:topics/distributed-locking) adds fencing tokens.

Leases appear everywhere: etcd leases, ZooKeeper sessions (ephemeral nodes disappear when the session times out), Chubby sessions, Kubernetes node heartbeats (`Lease` objects in the `kube-node-lease` namespace), and the GFS master's chunk leases ([GFS paper notes](supp:papers/1-gfs)).

## Service discovery

In a fleet that autoscales, deploys continuously and replaces failed machines, instance addresses change constantly. Service discovery maps a logical name (`payments`) to the current set of healthy `host:port` endpoints.

```diagram
{
  "title": "Client-side vs server-side discovery",
  "nodes": [
    { "id": "caller", "type": "service", "label": "Checkout (caller)", "x": 0, "y": 3 },
    { "id": "registry", "type": "monitor", "label": "Service registry", "x": 3, "y": 1 },
    { "id": "router", "type": "lb", "label": "Router / LB", "x": 3, "y": 5 },
    { "id": "p1", "type": "service", "label": "Payments #1", "x": 6, "y": 2 },
    { "id": "p2", "type": "service", "label": "Payments #2", "x": 6, "y": 3 },
    { "id": "p3", "type": "service", "label": "Payments #3", "x": 6, "y": 4 },
    { "id": "checker", "type": "scheduler", "label": "Health checker", "x": 8, "y": 1 }
  ],
  "edges": [
    { "from": "caller", "to": "registry", "label": "1. look up" },
    { "from": "caller", "to": "p2", "label": "2. call directly" },
    { "from": "caller", "to": "router", "label": "or call via LB" },
    { "from": "router", "to": "registry", "label": "watch" },
    { "from": "router", "to": "p3" },
    { "from": "p1", "to": "registry", "label": "register + renew" },
    { "from": "checker", "to": "p1", "label": "probe" },
    { "from": "checker", "to": "registry", "label": "mark unhealthy" }
  ]
}
```

### Client-side vs server-side discovery

* **Client-side discovery**: the caller queries the registry (or its cached copy), picks an instance with its own load-balancing policy (zone affinity, least outstanding requests) and connects directly, as with Netflix's Eureka and its client library. There is no extra hop, but every language needs a discovery library, and a bug in it is a bug in every service.
* **Server-side discovery**: the caller sends requests to a stable address, and a router that watches the registry forwards them. The router can be a cloud load balancer, a Kubernetes Service or a service-mesh sidecar. Clients stay simple and language-agnostic, at the cost of one more component and possibly an extra hop (a sidecar on the same host keeps that cheap).

### Registration: self vs third party

* **Self-registration**: the instance registers on start-up, renews with heartbeats or a lease, and deregisters on shutdown. It is simple, but discovery code lives in every service, and a hung instance may keep renewing.
* **Third-party registration**: the orchestrator or a host agent (such as Consul's) watches instances and registers or removes them, so services stay unaware of discovery. Kubernetes controllers do this based on pod readiness.

### Service registries

| Registry | Consistency model | How liveness is tracked | Notes |
|---|---|---|---|
| ZooKeeper | CP (Zab consensus) | Ephemeral znodes vanish when the client's session expires | Clients set watches on a parent node; classic watches fire once and must be re-armed |
| etcd | CP (Raft) | Keys attached to a lease with a TTL | `watch --prefix` streams changes; also the store behind Kubernetes |
| Consul | CP catalog (Raft on the servers) plus gossip between all agents | Local agents run HTTP, TCP, script or TTL checks; gossip detects dead agents | Built-in DNS interface (`payments.service.consul`), multi-datacenter |
| Eureka | AP (peer-to-peer replication) | Clients renew every 30 s and refresh their cached registry every 30 s; an instance is evicted after 90 s without renewal (nominal), so changes can take up to about 2 minutes to reach all clients | Clients cache the registry and keep working if Eureka is down; "self-preservation" stops mass expiry during network trouble |

The CP/AP split matters during a partition. The minority side of a CP registry stops accepting registrations, while an AP registry keeps answering, possibly with stale data. For discovery, a slightly stale list is usually fine, because clients retry another instance. Discovering nothing is not fine, so even CP-based setups cache the last known list on the client.

Self-registration with etcd, using a lease:

```bash
# Grant a 10-second lease; etcd prints its id, e.g. 694d77aa9e38260f
etcdctl lease grant 10
# Register this instance under the lease
etcdctl put --lease=694d77aa9e38260f /services/payments/10.0.0.7:8080 '{"zone":"a"}'
# Keep renewing; if this process dies, the key disappears within about 10 s
etcdctl lease keep-alive 694d77aa9e38260f
# Callers (or a router) follow changes to the whole service
etcdctl watch --prefix /services/payments/
```

### Health checking

Registration says an instance *exists*. Health checks say whether it should *receive traffic*.

* **Active** checks probe `/healthz`. **Passive** checks (outlier detection) eject an instance after consecutive errors on real traffic.
* Check the instance's own critical path, not shared dependencies. If every check calls the same database, a database blip removes the whole fleet. Liveness vs readiness is covered in [resilience patterns](supp:resilience-patterns).
* Use hysteresis (several failures to remove, several successes to restore) so that instances do not flap.

### DNS-based discovery and its TTL limits

DNS is the universal discovery mechanism, because every client already speaks it ([DNS in depth](supp:topics/dns-in-depth)). An `A` record maps a name to IPs, and an `SRV` record (RFC 2782) adds port, priority and weight. Its limits come from caching:

* Resolvers and clients cache answers for the **TTL**, so callers keep reaching a dead instance for up to the TTL, or longer if something ignores it.
* **Connection pooling** makes it worse: a client holding a persistent connection never re-resolves.
* Short TTLs reduce staleness but multiply queries, and some resolvers enforce a minimum TTL.
* Plain DNS carries no health information unless the authoritative server filters out unhealthy targets (Consul's DNS interface, health-checked managed DNS).
* Load balancing is crude: clients get a list of IPs and pick one.

So DNS suits slowly changing endpoints, such as a load balancer's address, but not rapidly churning instances.

### Kubernetes Services as a worked example

1. A **Service** selects pods by label (`app=payments`).
2. Controllers keep **EndpointSlices** listing the Service's pods, each with a `ready` condition that reflects its **readiness probe**; only ready endpoints receive traffic. This is third-party registration plus active health checks.
3. The Service gets a stable virtual **ClusterIP** and a DNS name such as `payments.prod.svc.cluster.local`. The ClusterIP never changes, so DNS caching does no harm.
4. On every node, **kube-proxy** (or an eBPF replacement) rewrites traffic for the ClusterIP to a ready pod's IP. This is server-side discovery, load-balanced on the caller's own node.
5. A **headless Service** (`clusterIP: None`) returns pod IPs straight from DNS, for client-side discovery and StatefulSets. It brings the DNS caveats back.

## Gossip protocols

Registries are centralized (if replicated). Systems such as Cassandra and Consul's agent layer also spread membership by **gossip**, also called epidemic dissemination. It was formalized by Demers et al. at Xerox PARC in 1987 for replicated database maintenance.

### How a rumor spreads, step by step

1. Node A learns something new, for example "node X joined, heartbeat 42".
2. Every round (say, every second), each node that knows the update picks one or more random peers (the **fanout**) and sends it to them.
3. Recipients merge the update into their own state, using version numbers so that newer information wins, and start spreading it themselves in the next round.
4. Soon almost every node has it, without any node having talked to more than a few others per round.

### Why it converges in O(log N) rounds

While few nodes are informed, each round roughly doubles the number that know the update, so reaching half the cluster takes about `log₂ N` rounds. The last few uninformed nodes are found more slowly, by chance. For simple push gossip with one target per round, the classic analysis (Pittel, 1987) gives about `log₂ N + ln N` rounds to reach everyone:

| Cluster size N | log₂ N | ln N | ≈ rounds to reach all | At 1 round/s |
|---|---|---|---|---|
| 100 | 6.6 | 4.6 | ~11 | ~11 s |
| 1,000 | 10.0 | 6.9 | ~17 | ~17 s |
| 10,000 | 13.3 | 9.2 | ~23 | ~23 s |

Multiplying the cluster by 100 only doubles the time. Each node still sends a constant number of messages per round, and the protocol tolerates lost messages and crashed nodes naturally, because there are many redundant paths. Larger fanout and **push-pull** exchanges (both sides send what the other lacks) converge faster.

### Anti-entropy vs rumor mongering

| | Anti-entropy | Rumor mongering |
|---|---|---|
| What is exchanged | Whole state, or a digest of it (version vectors, Merkle trees) | Only recent "hot" updates |
| When it stops | Never; it runs continuously in the background | A node stops spreading a rumor after it keeps meeting peers that already know it |
| Guarantee | Eventually every node converges, even after long partitions | Fast, cheap spread, but a small fraction of nodes may miss an update |
| Cost | Higher per exchange (reduced with digests) | Low |
| Used for | Repairing replicas (Dynamo and Cassandra repair), membership tables | Spreading membership changes and events quickly |

Real systems combine the two: rumor mongering for speed, plus periodic anti-entropy to catch anything the rumors missed. (Anti-entropy for replica *data* also appears in the [consensus and quorums](supp:consensus-and-quorums) lesson.)

### SWIM

SWIM ("Scalable Weakly-consistent Infection-style process group Membership", Das, Gupta and Motivala, 2002) separates failure detection from dissemination, so neither costs `O(N²)`:

1. **Probe**: every protocol period, each member pings one randomly chosen member and waits for an ack. (The paper's refined version walks a shuffled member list round-robin, which bounds the worst-case detection time.)
2. **Indirect probe**: if no ack arrives within a short timeout, it asks `k` other random members to ping the target on its behalf (`ping-req`). This avoids blaming the target for a problem on the prober's own network path.
3. **Suspect**: if nobody gets an ack, the target is marked *suspect* rather than dead, and the suspicion is spread to the group.
4. **Refute or confirm**: a suspected member that hears the rumor refutes it by broadcasting "alive" with a higher **incarnation number**. If no refutation arrives before the suspicion timeout, it is confirmed dead.
5. **Piggyback**: membership updates (joined, suspect, alive, dead) ride on the ping and ack messages that are sent anyway. This is infection-style dissemination with no extra messages.

Each member sends a constant number of messages per period, regardless of group size, and the expected time to first detect a failure does not grow with N. HashiCorp's **memberlist** library implements SWIM with extensions (Lifeguard) that make a node that is itself overloaded less likely to accuse healthy peers. **Serf** and **Consul** build on memberlist. Consul runs a LAN gossip pool inside each datacenter and a WAN pool between servers in different datacenters.

### Gossip in Cassandra

Every second, each Cassandra node gossips with up to three others. They exchange versioned state (liveness, load, schema version, token ownership) about themselves and the nodes they know. A **generation** number, bumped on every restart, distinguishes a rebooted node from stale information about it. **Seed** nodes give newcomers a starting point and stop the cluster from splitting into islands. The φ accrual detector reads the heartbeat arrivals that gossip delivers. A node marked down is routed around, and it leaves the ring only when an operator removes it. ([Dynamo paper notes](supp:papers/4-dynamo) and [Cassandra paper notes](supp:papers/5-cassandra).)

### Disadvantage(s): gossip

* Convergence is probabilistic and eventual: for a few seconds, different nodes hold different views of the membership.
* Debugging is hard, because there is no single place to ask "who is in the cluster?".
* Membership state that grows with N is sent repeatedly; very large clusters need digests or partial views.
* Without authentication, a single misbehaving node can spread bad state everywhere.

## In an interview

* When you draw microservices, say how they find each other: "instances register with a lease in etcd or Consul, and a sidecar watches the registry", or "Kubernetes Services".
* When you say "the node is dead", say how you detect it, what the timeout is, and what a false positive costs. Mention phi accrual as the adaptive option.
* For a Dynamo-style store, use gossip plus seeds instead of a central registry, and explain the `O(log N)` convergence.
* Push back on DNS-only discovery for fast-changing fleets because of TTL and client caching.
* If you use leases for leadership or locking, mention clock pauses and fencing ([distributed locks and leases](supp:topics/distributed-locking)).

## Source(s) and further reading

* [Internode communications (gossip), DataStax Cassandra documentation](https://docs.datastax.com/en/cassandra-oss/3.x/cassandra/architecture/archGossipAbout.html)
* Boris Pittel, "On Spreading a Rumor", SIAM Journal on Applied Mathematics 47(1), 1987
* Tushar Chandra and Sam Toueg, "Unreliable Failure Detectors for Reliable Distributed Systems", Journal of the ACM 43(2), 1996
* [AlgoMaster: Heartbeats in Distributed Systems](https://blog.algomaster.io/p/heartbeats-in-distributed-systems)
* [AlgoMaster: Service Discovery in Distributed Systems](https://blog.algomaster.io/p/service-discovery-in-distributed-systems)
* [High Scalability: Gossip Protocol Explained](http://highscalability.com/blog/2023/7/16/gossip-protocol-explained.html)
* Hayashibara, Défago, Yared and Katayama, "The φ Accrual Failure Detector", IEEE SRDS 2004.
* [Das, Gupta and Motivala, "SWIM: Scalable Weakly-consistent Infection-style Process Group Membership Protocol", IEEE DSN 2002](https://www.cs.cornell.edu/projects/Quicksilver/public_pdfs/SWIM.pdf)
* Demers et al., "Epidemic Algorithms for Replicated Database Maintenance", ACM PODC 1987.
* Gray and Cheriton, "Leases: An Efficient Fault-Tolerant Mechanism for Distributed File Cache Consistency", ACM SOSP 1989.
* [Gossip protocol (Wikipedia)](https://en.wikipedia.org/wiki/Gossip_protocol)
* [RFC 2782: DNS SRV records](https://www.rfc-editor.org/rfc/rfc2782)
* [Kubernetes Services](https://kubernetes.io/docs/concepts/services-networking/service/) and [DNS for Services and Pods](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/)
* [ZooKeeper Programmer's Guide (sessions, ephemeral nodes, watches)](https://zookeeper.apache.org/doc/r3.9.3/zookeeperProgrammers.html)
* [Understanding Eureka client/server communication (Netflix Eureka wiki)](https://github.com/Netflix/eureka/wiki/Understanding-eureka-client-server-communication)
* [hashicorp/memberlist (SWIM implementation used by Serf and Consul)](https://github.com/hashicorp/memberlist)
* [Service discovery patterns (microservices.io)](https://microservices.io/patterns/client-side-discovery.html)
