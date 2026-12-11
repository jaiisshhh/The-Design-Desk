# Multi-Region Architecture and Disaster Recovery

The primer covers [fail-over](#fail-over) between servers, [availability in numbers](#availability-in-numbers), and DNS routing by latency or geography ([domain name system](#domain-name-system)); its [scaling on AWS](primer:solutions/system_design/scaling_aws/README.md) solution spreads servers across multiple availability zones. Its additional questions include designing a system that serves data from multiple data centers. This lesson covers what changes when you run in more than one region, and how to plan for disasters.

## Failure domains

Things fail together in nested groups:

```text
process ⊂ host ⊂ rack ⊂ availability zone (one or more data centers) ⊂ region ⊂ cloud provider
```

* Spreading across **availability zones** (separate power, cooling and networking, a few milliseconds apart) protects against most infrastructure failures and allows synchronous replication.
* Spreading across **regions** (hundreds or thousands of kilometres apart) protects against regional outages and natural disasters and puts servers near global users — at the cost of tens to hundreds of milliseconds per round trip (the primer's latency table lists ~150 ms for California → Netherlands → California).

## RTO and RPO

* **RTO — recovery time objective**: how long the service may be down after a disaster.
* **RPO — recovery point objective**: how much data (measured in time) may be lost.

They drive cost. RPO = 0 requires synchronous replication to another location; RTO ≈ 0 requires capacity already running there.

## Disaster recovery strategies

These four strategies are commonly described (for example in AWS's disaster recovery guidance), in increasing cost. The RTO / RPO figures are rough orders of magnitude, not guarantees — the real values depend on how often you back up, your replication lag and how automated the failover is:

| Strategy | What runs in the recovery region | Rough RTO / RPO | Cost |
|---|---|---|---|
| Backup and restore | Only backups; infrastructure is rebuilt from code on demand | Hours / time since the last backup | Lowest |
| Pilot light | Data replicated continuously; app servers off until needed | Tens of minutes / the replication lag (seconds to minutes) | Low |
| Warm standby | A scaled-down but working copy that only needs scaling up | Minutes / the replication lag | Medium |
| Multi-site active-active | Full capacity serving live traffic | Near zero / near zero with asynchronous replication (zero only with synchronous) | Highest |

Replication does not help against data corruption or accidental deletion: for those, the recovery point is your last good backup, whatever strategy you run (see [backups are not replicas](#backups-are-not-replicas)).

## Active-passive vs active-active across regions

The primer's [active-passive and active-active](#fail-over) patterns apply across regions too:

* **Active-passive**: one region serves traffic; the other receives replicated data and takes over on failure. Simple data model; failover takes time and the standby may lag (data loss up to the replication lag — the primer's [replication disadvantages](#disadvantages-replication)).
* **Active-active**: every region serves users. Lower latency and no cold standby, but concurrent writes in different regions must be reconciled ([conflict resolution](supp:conflict-resolution)) or avoided.

Common ways to make active-active manageable:

* **Home region per user** (partition by geography, like sharding by location in the primer's [sharding](#sharding) lesson): each user's writes go to one region; others read replicated copies.
* **Globally consistent databases** (e.g. Google Spanner) pay cross-region consensus latency on writes in exchange for strong consistency ([consensus](supp:consensus-and-quorums)).
* **Conflict-free replicated data types (CRDTs)** for counters and sets, which merge concurrent updates automatically.

## Routing users between regions

* **Latency- or geo-based DNS** sends each user to the nearest healthy region.
* **Anycast** announces the same IP address from many locations; the network routes users to the nearest one (common for CDNs and global load balancers).
* Health checks remove a failed region. With DNS-based failover, cached records delay the switch for up to their TTL — the primer notes DNS caches can become stale — so keep TTLs short for records you may need to change quickly. Some resolvers and clients hold records longer than the TTL, so expect a tail of traffic to keep reaching the old region; anycast-based routing avoids this caching problem.

## Backups are not replicas

Replication copies mistakes too: an accidental `DELETE` or a corrupting bug is replicated within seconds. You still need **backups**:

* Point-in-time recovery (continuous log archiving), plus periodic snapshots.
* The **3-2-1** rule: three copies, on two different media, one off-site (another region or account).
* Immutable or write-protected backups to survive ransomware and operator errors.
* **Test restores regularly**; an untested backup is a hope, not a plan.

## Operating for disasters

* Automate failover, but rehearse it: run **game days / DR drills** that actually fail over a region.
* Keep **runbooks** and dashboards that work even if the primary region (and its tooling) is down.
* Plan **failback** — returning to the original region — which is often harder than failing over.
* Watch for **hidden shared dependencies** (a single global configuration service, an identity provider, a DNS provider) that make "independent" regions fail together.

## Availability math with regions

Using the primer's formula for components **in parallel**, two independent regions at 99.9% each give `1 − (0.001 × 0.001) = 99.9999%`. Real regions are not perfectly independent — shared deployments, configuration pushes and dependencies cause correlated failures — so treat this as an upper bound. Try it in the [availability calculator](/toolkit/availability).

### Disadvantage(s): multi-region

* Higher cost (duplicate capacity, cross-region data transfer).
* Data consistency becomes a design decision for every feature.
* Deployments, migrations and debugging span regions.
* Legal **data residency** requirements may restrict which data can be replicated where.

## Source(s) and further reading

* [Disaster recovery options in the cloud (AWS whitepaper)](https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html)
* [Data Integrity: What You Read Is What You Wrote (Google SRE book)](https://sre.google/sre-book/data-integrity/)
* [How Google serves data from multiple datacenters](http://highscalability.com/blog/2009/8/24/how-google-serves-data-from-multiple-datacenters.html) — linked from the primer
* [Spanner: Google's globally-distributed database](http://research.google.com/archive/spanner-osdi2012.pdf) — linked from the primer
