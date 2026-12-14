# Design a Code Deployment System

*An engineer merges a change, and later that change runs on tens of thousands of machines around the world. In between, a deployment system builds the commit into an immutable artifact, copies it to every machine that needs it, swaps the running version a slice at a time while watching health metrics, and restores the old version automatically if things go wrong. Every step must be safe to retry, two deployments of one service must never overlap, and auditors must see who shipped what, where and when. The [containers and orchestration lesson](supp:containers-and-orchestration#deployment-strategies) introduces the rollout strategies; this problem designs the system that runs them for a whole company.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Engineer** pushes a commit; **Service** builds it automatically into an immutable, content-addressed artifact
* **Service** distributes the artifact quickly to every target host worldwide, even for very large fleets
* **Engineer** starts a rolling, blue/green or canary deployment that proceeds in waves across regions
* **Service** analyzes canary health automatically and promotes the release or halts it
* **Service** rolls back automatically when health analysis fails; an engineer can also pause, resume or roll back by hand
* **Service** keeps each deployment as a state machine in a strongly consistent store: one deployment per service at a time, safe across controller crashes
* **Auditor** views a tamper-evident trail of every build, approval, state change and rollback

#### Out of scope

* Hosting repositories and running test suites
* Provisioning machines and placing containers on them (a cluster manager's job)
* Database schema migrations and feature flags (covered as talking points)
* Secrets management and configuration-only changes

### Constraints and assumptions

#### State assumptions

* **100,000 hosts** in **10 regions** (10,000 per region), running **3,000 services**
* **20,000 builds per day**, 80% of them inside a 10-hour working window; a typical build takes **10 minutes**
* **2,000 production deployments per day**, touching **500 hosts** on average; the largest service runs on **50,000 hosts**
* Artifacts are container images averaging **500 MB**, of which about **100 MB** (20%) are new layers per build; the largest service ships a **1 GB** artifact that changes almost entirely each release
* The largest artifact must be **pre-staged on all of its hosts within 10 minutes**; a rollback must reach every host within **10 minutes**
* Hosts have 10 Gbps network cards and keep the last 3 versions on local disk
* Audit records are kept for **7 years**

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Builds
    * In working hours: 16,000 builds / 36,000 s ≈ **0.44 builds per second**
    * Concurrent builds (Little's law, L = λ × W): 0.44 × 600 s ≈ **267**; plan about 2× for peaks, so **~550 build slots**
* Artifact storage
    * New bytes: 20,000 × 100 MB = **2 TB per day**
    * Kept 90 days for unreleased builds: 2 TB × 90 = **180 TB**; keeping everything would be 2 TB × 365 ≈ **730 TB per year** before the object store's own replication
* Distribution, everyday traffic
    * Host updates: 2,000 deployments × 500 hosts = **1 million per day**
    * Bytes: 1 million × 100 MB = 100 TB per day (plus up to 50 TB on days the largest service ships); 100 TB / 86,400 s ≈ 1.16 GB/s ≈ **9.3 Gbps on average**
* Distribution, worst case (largest service)
    * 1 GB × 50,000 hosts = **50 TB** within 600 s ≈ 83 GB/s ≈ **667 Gbps** of aggregate download bandwidth
    * One host at line rate: 8 Gb / 10 Gbps = **0.8 s**, so the limit is the sources, not the hosts
* Control plane
    * 100,000 agents long-polling with a 60 s timeout: 100,000 / 60 ≈ **1,700 requests per second**
    * Host-level progress: ~4 state changes per host update × 1 million ≈ 4 million per day ≈ **46 writes per second** on average; one 10% batch of the largest service is 5,000 hosts × 4 states = 20,000 writes in a minute or two, **a few hundred per second**
    * Deployment-level transitions: ~10 per deployment × 2,000 ≈ **20,000 per day**, well under one per second
* Audit: (20,000 + 4 million) events × 200 bytes ≈ **0.8 GB per day** ≈ 300 GB per year ≈ **2 TB over 7 years**

Request rates are small. The hard parts are **moving 50 TB in minutes** without overloading one cluster or the inter-region links, and **never letting a bad release or a confused controller take down every region at once**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Code deployment system: high-level design",
  "nodes": [
    { "id": "dev", "type": "client", "label": "Engineers", "x": 0, "y": 3 },
    { "id": "git", "type": "external", "label": "Git Host", "x": 1, "y": 1 },
    { "id": "trigger", "type": "service", "label": "Build Trigger", "x": 2, "y": 1 },
    { "id": "bq", "type": "queue", "label": "Build Queue", "x": 3, "y": 1 },
    { "id": "bw", "type": "worker", "label": "Build Workers", "x": 4, "y": 1 },
    { "id": "art", "type": "object-store", "label": "Artifact Store (CAS)", "x": 6, "y": 1 },
    { "id": "ctrl", "type": "service", "label": "Deploy Controller", "x": 3, "y": 4 },
    { "id": "state", "type": "sql", "label": "Deployment State DB", "x": 3, "y": 6 },
    { "id": "hosts", "type": "worker", "label": "Host Agents", "x": 8, "y": 4 },
    { "id": "mon", "type": "monitor", "label": "Metrics & Health", "x": 6, "y": 6 }
  ],
  "edges": [
    { "from": "dev", "to": "git", "label": "push" },
    { "from": "git", "to": "trigger", "label": "webhook" },
    { "from": "trigger", "to": "bq" },
    { "from": "bq", "to": "bw" },
    { "from": "bw", "to": "art", "label": "chunks + manifest" },
    { "from": "dev", "to": "ctrl", "label": "deploy / approve" },
    { "from": "ctrl", "to": "state", "label": "transitions" },
    { "from": "ctrl", "to": "hosts", "label": "desired version" },
    { "from": "art", "to": "hosts", "label": "pull" },
    { "from": "hosts", "to": "mon", "label": "metrics" },
    { "from": "mon", "to": "ctrl", "label": "health verdict" }
  ]
}
```

* The **Git host** sends a webhook for every push; the **Build Trigger** records a build and queues it.
* **Build Workers** run the build in a sandbox and upload the output to the **Artifact Store** as chunks named by their SHA-256 hash, plus a manifest whose hash is the artifact's id.
* An engineer or pipeline asks the **Deploy Controller** to deploy an artifact digest. The controller keeps the deployment's state machine in the **Deployment State DB** and advances it one wave at a time.
* A **Host Agent** on every machine asks "which version should I run?", downloads and verifies missing chunks, swaps versions and reports back. The controller only changes desired versions.
* **Metrics & Health** compares new-version and old-version hosts and returns promote, wait or roll back.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Engineer pushes a commit and the service builds an artifact

Webhooks arrive at least once, so a unique key on `(repo, commit_sha, target)` turns a duplicate into a no-op.

```sql
CREATE TABLE builds (
  build_id         BIGSERIAL    PRIMARY KEY,
  repo             VARCHAR(200) NOT NULL,
  commit_sha       CHAR(40)     NOT NULL,
  target           VARCHAR(200) NOT NULL,     -- the service or binary to build
  priority         SMALLINT     NOT NULL,     -- release branch > main > pull request
  status           VARCHAR(10)  NOT NULL,     -- QUEUED, RUNNING, SUCCEEDED, FAILED
  worker_id        VARCHAR(64),
  lease_expires_at TIMESTAMPTZ,
  artifact_digest  CHAR(71),                  -- 'sha256:' + 64 hex characters
  UNIQUE (repo, commit_sha, target)
);

CREATE TABLE artifacts (
  digest      CHAR(71)     PRIMARY KEY,       -- sha256 of the manifest
  service     VARCHAR(100) NOT NULL,
  manifest    JSONB        NOT NULL,          -- ordered list of chunk digests and sizes
  size_bytes  BIGINT       NOT NULL,
  source      JSONB        NOT NULL,          -- repo, commit, build_id, builder image
  signature   BYTEA        NOT NULL,          -- signed by the build system's key
  created_at  TIMESTAMPTZ  NOT NULL
);
```

Workers claim builds with a lease and heartbeat; a reaper requeues builds whose lease expired, as in the [job scheduler](supp:problems/job-scheduler#use-case-workers-execute-jobs-at-least-once). Separate queues per priority keep a burst of pull-request builds from delaying a release build.

**Content addressing.** The worker splits the output into chunks (image layers, with large layers split further, say into 4 MB pieces) and names each chunk by the SHA-256 of its bytes ([content-addressable storage](https://en.wikipedia.org/wiki/Content-addressable_storage)). That gives:

* **Deduplication.** An unchanged layer has the same digest in every build, so it is stored and downloaded once; that is why a build adds only ~100 MB ([chunking and deduplication](supp:blob-and-object-storage#deduplication-and-chunking)).
* **Immutability.** A digest means exactly one set of bytes, so a rollback target cannot change underneath you.
* **Integrity.** Any host can verify a chunk, whether it came from the store, a cache or a peer.

The worker uploads only digests the store lacks, then the manifest last, so retries are harmless. The build system signs the artifact digest and hosts refuse unsigned artifacts ([SLSA](https://slsa.dev/) describes this kind of build provenance).

### Use case: Service distributes the artifact to many hosts quickly

Deployment has two phases: **stage** (download and verify) and **activate** (switch versions). Staging does not touch traffic, so it starts on every target host immediately, while the canary is still being analyzed. Activation then takes seconds, and so does rollback, because hosts keep previous versions on disk.

The worst case needs about 667 Gbps of aggregate source bandwidth. Three ways to provide it:

| Approach | Load on the source | Cross-region traffic | Weakness |
|---|---|---|---|
| Every host pulls from the central store | 50 TB from one cluster | 50 TB | That cluster and the inter-region links |
| Regional pull-through caches | 10 GB centrally (1 GB × 10 regions); 5 TB per regional cache | 10 GB | Each cache must serve ~67 Gbps (5 TB / 600 s) |
| Regional caches plus peer-to-peer | A few copies of each chunk per rack | 10 GB | More moving parts; needs a tracker |

**Regional caches** work like a CDN's [origin shield](supp:topics/cdn-in-depth#origin-shield-and-tiered-caching): the first request for a chunk in a region goes to the global store, later ones are served locally, and simultaneous misses for the same chunk are collapsed into one upstream fetch. 67 Gbps is roughly four nodes with 25 Gbps cards at 70% utilization; we would run six to eight, spread over racks.

**Peer-to-peer distribution** makes capacity grow with the fleet, because every host that has a chunk can serve it. A regional **tracker** knows which hosts hold which chunks; a host gets peers from it (same rack first), fetches different chunks from different peers in parallel, and serves each chunk once verified. The cache becomes a seed of last resort, and digest checks mean a bad peer cannot corrupt a deployment. Uber's Kraken and Twitter's Murder are open-source examples. It pays off only for the biggest artifacts and fleets. Either way, hosts download with a bandwidth cap and low network priority so staging never starves production traffic.

### Use case: Engineer starts a rollout

```
POST /v1/deployments
Idempotency-Key: 6c1e…
{ "service": "checkout", "environment": "prod",
  "artifact": "sha256:9f2c…", "strategy": "CANARY",
  "waves": [ { "scope": "region:eu-west", "canary_percent": 1, "analysis_minutes": 30 },
             { "scope": "region:eu-west", "max_unavailable_percent": 10, "bake_minutes": 20 },
             { "scope": "region:us-east", "max_unavailable_percent": 10, "bake_minutes": 20 },
             { "scope": "remaining", "max_unavailable_percent": 10, "bake_minutes": 20 } ] }
→ 202 { "deployment_id": "d_81f0…", "state": "QUEUED" }
```

QUEUED means "waiting for a controller to pick it up", not "waiting behind another deployment": the unique index below counts a QUEUED deployment as live, so a second request for the same service and environment while one is live gets `409 Conflict` (or goes into a separate per-service queue table that feeds the controller).

The strategies differ in how the new version replaces the old:

| Strategy | Mechanism | Extra capacity | Rollback speed | Good for |
|---|---|---|---|---|
| Rolling | Replace hosts in batches (at most N% unavailable) | None (or one batch) | Another pass; fast if the old version is cached | Most stateless services |
| Blue/green | Bring up a full second set, then switch the load balancer | 2× during the switch | Instant: switch back | Small services; mixed versions unsafe |
| Canary | Move a small slice first, compare it with the rest, then roll | Small | Fast: only a slice is affected | Large, high-traffic services |

Usually the canary is the first wave and later waves are rolling batches, ordered by **blast radius** (one slice, one region, then more regions), with bake time so slow-burning problems such as memory leaks surface early ([failure domains and blast radius](supp:topics/reliability-fault-tolerance#failure-domains-and-blast-radius)).

**Host activation** is a reconciliation loop on each host:

1. The agent long-polls `GET /v1/hosts/{host_id}/desired?since=<version>` and learns its target digest.
2. It makes sure the artifact is staged and verified.
3. It **drains**: leaves the load balancer and lets in-flight requests finish.
4. It starts the new version and waits for **readiness** ([liveness vs readiness](supp:resilience-patterns#health-checks-liveness-vs-readiness)).
5. It rejoins the load balancer and reports `ACTIVE`.

A host that fails readiness reports `FAILED` and stays drained; if too many hosts in a batch fail, the controller stops the wave at once.

### Use case: Service analyzes canary health and rolls back automatically

Comparing the canary with "how the service looked yesterday" is noisy, because traffic varies by hour and day. Instead the controller starts a **baseline** group of the same size on the **old** version, at the same time and in the same region, and compares the two. Fresh baseline hosts also remove differences caused by warm caches and uptime ([Google's canarying chapter](https://sre.google/workbook/canarying-releases/) and [Netflix's Kayenta](https://netflixtechblog.com/automated-canary-analysis-at-netflix-with-kayenta-3260bc7acc69) describe this approach).

The analyzer checks each service's metrics (error rate, p99 latency, CPU, memory, restarts, key business counters) and returns PASS, FAIL or INCONCLUSIVE. For the error rate, a one-sided confidence interval for the difference (canary minus baseline) is compared with a tolerance: FAIL if even its low end is above the tolerance, PASS if even its high end is below it, and otherwise keep collecting data:

```python
from math import sqrt


def error_rate_verdict(base_errors, base_total, canary_errors, canary_total,
                       tolerance=0.001, z=2.326, min_requests=20_000):
    """Three-way verdict on the canary's excess error rate, using a one-sided
    99% confidence interval (z = 2.326) with an unpooled standard error."""
    if min(base_total, canary_total) < min_requests:
        return "INCONCLUSIVE"                       # not enough traffic yet: wait
    p_base = base_errors / base_total
    p_canary = canary_errors / canary_total
    se = sqrt(p_base * (1 - p_base) / base_total
              + p_canary * (1 - p_canary) / canary_total)
    diff = p_canary - p_base
    lo, hi = diff - z * se, diff + z * se
    if lo > tolerance:
        return "FAIL"                               # surely worse than allowed
    if hi < tolerance:
        return "PASS"                               # surely within the tolerance
    return "INCONCLUSIVE"                           # could be either: wait


if __name__ == "__main__":
    assert error_rate_verdict(50, 100_000, 300, 100_000) == "FAIL"   # 0.05% -> 0.30%
    assert error_rate_verdict(50, 100_000, 60, 100_000) == "PASS"    # within noise
    assert error_rate_verdict(50, 100_000, 140, 100_000) == "INCONCLUSIVE"  # too close
    assert error_rate_verdict(1, 500, 9, 500) == "INCONCLUSIVE"      # too little data
```

Set `min_requests` from the baseline rate, so each group expects at least ~10 errors (at a 0.05% baseline that is 20,000 requests; with fewer, the normal approximation behind the interval breaks down), and make the tolerance relative to the baseline, for example 50% of it. Re-running the test every minute and stopping at the first FAIL is repeated peeking, which inflates false alarms, so analyze a fixed window or use a sequential test designed for repeated looks.

Real analyzers test each metric (Kayenta uses the Mann-Whitney U test) and combine the results into a score; a metric marked critical can fail the canary on its own. Later waves keep simpler **guardrails**: SLO alerts, crash loops and the fraction of failed hosts ([SLOs and error budgets](supp:topics/reliability-fault-tolerance#slis-slos-slas-and-error-budgets)).

**Automatic rollback.** On FAIL, the controller moves the deployment to `ROLLING_BACK` and sets every upgraded host's desired version back to `previous_digest`. This is a fast path: no canary, large batches (say 25% unavailable) and no download, since the old version is still on disk. Further deployments of the service are frozen until a human acknowledges. Rollback only works if both versions can run side by side, so database changes follow **expand, migrate, contract** ([containers lesson](supp:containers-and-orchestration#deployment-strategies)).

### Use case: Service keeps deployment state as a state machine

Each deployment is a row whose `state` can only move along allowed edges. Strategies without a canary go from STAGING straight to ROLLING, and blue/green's load-balancer switch is a single ROLLING wave:

```python
ALLOWED = {
    "QUEUED":       {"STAGING", "CANCELLED"},
    "STAGING":      {"CANARY", "ROLLING", "PAUSED", "FAILED", "CANCELLED"},  # no canary: straight to ROLLING
    "CANARY":       {"ROLLING", "PAUSED", "ROLLING_BACK"},
    "ROLLING":      {"ROLLING", "PAUSED", "SUCCEEDED", "ROLLING_BACK"},  # ROLLING -> ROLLING: next wave
    "PAUSED":       {"CANARY", "ROLLING", "ROLLING_BACK", "CANCELLED"},
    "ROLLING_BACK": {"ROLLED_BACK", "FAILED"},
}                    # SUCCEEDED, ROLLED_BACK, FAILED, CANCELLED are terminal


class Conflict(Exception):
    """Someone else changed the deployment first: re-read and decide again."""


def transition(row, expected_version, new_state, actor, reason, audit_log):
    if row["version"] != expected_version:
        raise Conflict(row["id"])
    if new_state not in ALLOWED.get(row["state"], set()):
        raise ValueError(f"illegal transition {row['state']} -> {new_state}")
    audit_log.append({"deployment": row["id"], "from": row["state"], "to": new_state,
                      "wave": row["wave"], "actor": actor, "reason": reason})
    row.update(state=new_state, version=row["version"] + 1)


if __name__ == "__main__":
    log, d = [], {"id": "d_81f0", "state": "CANARY", "wave": 0, "version": 7}
    transition(d, 7, "ROLLING_BACK", "canary-analyzer", "p99 latency FAIL", log)
    try:
        transition(d, 7, "ROLLING", "alice", "manual promote", log)   # stale version
    except Conflict:
        pass
    assert d["state"] == "ROLLING_BACK" and len(log) == 1
    bg = {"id": "d_92ab", "state": "STAGING", "wave": 0, "version": 3}
    transition(bg, 3, "ROLLING", "controller", "blue/green: switch traffic", log)
    assert bg["state"] == "ROLLING" and len(log) == 2
```

In the database the same rule is a single statement: a compare-and-set on `version` (and on the controller's fencing token), with the audit insert fed by its result, so a lost race inserts nothing:

```sql
CREATE TABLE deployments (
  deployment_id   UUID        PRIMARY KEY,
  service         VARCHAR(100) NOT NULL,
  environment     VARCHAR(20)  NOT NULL,
  artifact_digest CHAR(71)     NOT NULL,
  previous_digest CHAR(71),
  strategy        VARCHAR(12)  NOT NULL,     -- ROLLING, BLUE_GREEN, CANARY
  plan            JSONB        NOT NULL,     -- waves, batch sizes, bake times, metrics
  state           VARCHAR(16)  NOT NULL,
  current_wave    INT          NOT NULL DEFAULT 0,
  version         BIGINT       NOT NULL DEFAULT 0,
  fencing_token   BIGINT       NOT NULL DEFAULT 0,  -- bumped by each controller that takes the lease
  created_by      VARCHAR(64)  NOT NULL
);
-- At most one unfinished deployment per service and environment (QUEUED counts).
CREATE UNIQUE INDEX one_active_deployment ON deployments (service, environment)
  WHERE state NOT IN ('SUCCEEDED', 'ROLLED_BACK', 'FAILED', 'CANCELLED');

BEGIN;
WITH moved AS (
  UPDATE deployments SET state = 'ROLLING_BACK', version = version + 1
   WHERE deployment_id = :id AND version = :expected AND fencing_token = :token
  RETURNING deployment_id, current_wave
)
INSERT INTO deployment_events (deployment_id, seq, from_state, to_state, wave, actor, reason, prev_hash, hash)
SELECT deployment_id, :seq, :from_state, 'ROLLING_BACK', current_wave, :actor, :reason, :prev_hash, :hash
  FROM moved;
-- 0 rows inserted: lost the race; ROLLBACK and re-read
COMMIT;
```

**Why strongly consistent?** The dangerous races are a human clicking "promote" while the analyzer decides "roll back", and a new controller taking over while the old one is paused but still thinks it is in charge. With a stale read, wave 2 could start after a rollback was decided. With linearizable reads and compare-and-set writes, exactly one competing transition wins and the loser re-reads. The partial unique index enforces one deployment per service without a lock service; that works on PostgreSQL, and on stores without partial unique indexes a per-service lock row, updated with the same compare-and-set, does the job. Under one transition per second, the latency of a consensus-replicated store (etcd, Spanner, or PostgreSQL with synchronous replication plus a consensus-managed failover such as Patroni) is affordable ([consensus and quorums](supp:consensus-and-quorums)). Controllers are stateless, hold a lease per deployment and write with a fencing token: taking over the lease bumps `fencing_token`, and every write checks it in its `WHERE` clause, so a paused controller's late writes match no rows ([fencing tokens](supp:topics/distributed-locking#fencing-tokens)).

### Use case: Auditor views the trail

Every transition writes its `deployment_events` row **in the same transaction** as the state change, so no change goes unrecorded; build and approval events go into the same chained log. Each row stores `hash = SHA-256(prev_hash || canonical event)`, a hash chain: editing or deleting an old row breaks every later hash. A relay copies events to write-once storage (for example S3 Object Lock) for the 7 years, and to a search index for incident questions such as "what was deployed to payments between 14:00 and 15:00?". The chain alone does not catch truncating the latest events or deleting a deployment's whole chain, and anyone who can write to the database can recompute the hashes. Detection therefore needs an anchor outside the database: the relay periodically writes the latest hash of each chain (or a Merkle root over all chains) to the Object Lock bucket, and a verifier recomputes the chains against those anchors. Build records link each digest to its commit, so the trail runs from a line of code to a host.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Code deployment system: scaled design",
  "nodes": [
    { "id": "git", "type": "external", "label": "Git Host", "x": 0, "y": 1 },
    { "id": "dev", "type": "client", "label": "Engineers", "x": 0, "y": 4 },
    { "id": "trigger", "type": "service", "label": "Build Trigger", "x": 1, "y": 1 },
    { "id": "bq", "type": "queue", "label": "Build Queues", "x": 2, "y": 1 },
    { "id": "bw", "type": "worker", "label": "Build Workers", "x": 3, "y": 1 },
    { "id": "cas", "type": "object-store", "label": "Global Artifact Store", "x": 5, "y": 1 },
    { "id": "rcache", "type": "cache", "label": "Regional Caches", "x": 7, "y": 1 },
    { "id": "hosts", "type": "worker", "label": "Hosts + P2P Agents", "x": 9, "y": 3 },
    { "id": "ctrl", "type": "service", "label": "Global Deploy Ctrl", "x": 2, "y": 4 },
    { "id": "store", "type": "sql", "label": "Consensus State Store", "x": 2, "y": 6 },
    { "id": "audit", "type": "object-store", "label": "Audit Log (WORM)", "x": 4, "y": 7 },
    { "id": "rdep", "type": "service", "label": "Regional Deployers", "x": 5, "y": 4 },
    { "id": "canary", "type": "service", "label": "Canary Analyzer", "x": 5, "y": 6 },
    { "id": "mon", "type": "monitor", "label": "Metrics Pipeline", "x": 7, "y": 6 }
  ],
  "edges": [
    { "from": "git", "to": "trigger", "label": "webhook" },
    { "from": "trigger", "to": "bq" },
    { "from": "bq", "to": "bw" },
    { "from": "bw", "to": "cas", "label": "new chunks" },
    { "from": "cas", "to": "rcache", "label": "pull-through" },
    { "from": "rcache", "to": "hosts", "label": "seed chunks" },
    { "from": "dev", "to": "ctrl", "label": "deploy / approve" },
    { "from": "ctrl", "to": "store", "label": "CAS transitions" },
    { "from": "store", "to": "audit", "label": "event relay" },
    { "from": "ctrl", "to": "rdep", "label": "wave plan" },
    { "from": "rdep", "to": "hosts", "label": "desired version" },
    { "from": "hosts", "to": "mon", "label": "metrics" },
    { "from": "mon", "to": "canary" },
    { "from": "canary", "to": "ctrl", "label": "verdict" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. Build capacity and fairness.** Demand swings between night and afternoon, so autoscale the ~550 build slots on queue depth per priority, and cap concurrent builds per repository ([task queues](#task-queues)). A **remote build cache** keyed by the hash of each step's inputs lets workers skip steps another build already ran ([Bazel remote caching](https://bazel.build/remote/caching)).

**2. Artifact distribution.** Beyond Step 3, the global store pre-pushes new artifacts to every region's cache before the rollout arrives, using idle cross-region bandwidth. Garbage collection never deletes chunks of a running version or a rollback target ([object storage](supp:blob-and-object-storage)).

**3. The control plane and 100,000 agents.** The global controller hands each wave to a **regional deployer**, which picks batches, writes desired versions to a regional store and tracks host progress (~46 writes per second on average, a few hundred per second during one large batch such as 50,000 hosts in 10% batches × 4 states; regional and cheap). Agents long-poll their regional deployer, so no host depends on a cross-region call. Only wave-level transitions use the global strongly consistent store.

**4. Global coordination without a global outage.** The system that deploys everything can also break everything, so it limits its own blast radius:

* No two regions activate at once until the release has passed one full region.
* A deployment freeze (holidays, incidents) is a row the controller checks before every transition.
* **Fail static**: a regional deployer that loses the global controller finishes the current batch (or rollback) and holds; it never starts new waves alone. Isolated hosts keep their current version.
* The state store is replicated across at least three regions, so losing one keeps a majority ([multi-region](supp:multi-region-and-disaster-recovery)), and deployers and caches run in every region ([single points of failure](supp:topics/reliability-fault-tolerance#finding-single-points-of-failure)).
* The system deploys itself through the same waves, with a "break glass" manual rollback.

**5. Capacity during a rollout.** Draining 10% of hosts removes 10% of capacity, so `max_unavailable` must fit the service's headroom, or the deployer surges new instances first. For cluster-managed services the orchestrator replaces pods ([orchestration](supp:containers-and-orchestration#orchestration-kubernetes)) and our controller only sequences clusters and regions.

**6. Noisy health signals.** A low-traffic canary may never reach `min_requests`; use a longer bake or synthetic load. Tag metrics with the artifact digest so the analyzer compares the right hosts ([observability](supp:observability)).

**7. Security.** Fresh sandboxes per build, signatures verified on every host, and a second approver for sensitive services.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How do you deploy a database schema change?** Separately from code, in expand, migrate, contract steps, so both versions work at every point and code rollback stays possible.
* **How do feature flags change the picture?** Code ships dark through the same waves; the risky part becomes a runtime flag flip with its own gradual rollout and instant off switch.
* **What if the rollback itself fails?** Hosts that cannot start the old version stay drained, a human is paged, and the deployment ends in `FAILED` with those hosts listed.
* **Why pull (agents) rather than push (SSH from a central server)?** Pull scales to 100,000 hosts, tolerates hosts that are offline, and lets each host converge on its desired state after a reboot.
* **How do you stop dependent services breaking each other?** Keep APIs backward compatible across one version, so deploy order does not matter.
* **Can you ship a hotfix faster?** Yes, with an emergency plan: shorter bakes and bigger batches, but still a canary, an approval and an audit record.

### Common mistakes

* Building on every host, or deploying a mutable tag such as `latest` instead of an immutable digest.
* Pulling a 1 GB artifact from one central bucket to 50,000 hosts at once.
* Deploying to every region in parallel, so a bad release becomes a global outage.
* Keeping deployment state in a controller's memory or an eventually consistent store.
* Comparing the canary against historical metrics instead of a concurrent baseline.
* Treating rollback as a rebuild instead of a fast, pre-staged path.

## Source(s) and further reading

* [Canarying releases (Google SRE Workbook)](https://sre.google/workbook/canarying-releases/)
* [Automated canary analysis at Netflix with Kayenta](https://netflixtechblog.com/automated-canary-analysis-at-netflix-with-kayenta-3260bc7acc69)
* [Martin Fowler: BlueGreenDeployment](https://martinfowler.com/bliki/BlueGreenDeployment.html) and [CanaryRelease](https://martinfowler.com/bliki/CanaryRelease.html)
* [Kubernetes Deployments (rolling updates and rollback)](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)
* [Uber Kraken: peer-to-peer Docker registry](https://github.com/uber/kraken) and [Twitter Murder: BitTorrent deploys](https://github.com/lg/murder)
* [OCI image specification (content-addressed layers)](https://github.com/opencontainers/image-spec)
* [Content-addressable storage](https://en.wikipedia.org/wiki/Content-addressable_storage) and [Mann-Whitney U test](https://en.wikipedia.org/wiki/Mann%E2%80%93Whitney_U_test)
* [Bazel remote caching](https://bazel.build/remote/caching) and [SLSA build provenance](https://slsa.dev/)
* [Amazon S3 Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)
* [Containers and orchestration](supp:containers-and-orchestration) and [Reliability and fault tolerance](supp:topics/reliability-fault-tolerance)
