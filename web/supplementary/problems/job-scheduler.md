# Design a Distributed Job Scheduler

*Teams want to say "run this task at 09:00 every weekday", "send this reminder in 3 days" or "retry this export every hour until it succeeds", and trust that it happens, on time, even when machines fail. Cron on a single server cannot give that: the server is a single point of failure and cannot hold millions of schedules. Design a multi-tenant service that stores schedules durably, fires each due job within a couple of seconds, hands it to a fleet of workers, and executes it **at least once**, with retries, timeouts and visibility into every run. The primer's [task queues](#task-queues) section covers running background work; the scheduler decides **when** that work enters the queue.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** schedules a one-off job for a specific time, or a recurring job with a cron expression and time zone
* **Service** starts each due job within ~2 seconds of its scheduled time (p99)
* **Service** executes every job **at least once**, even if schedulers or workers crash
* **Service** retries failed or timed-out executions with backoff, up to a limit, then reports them
* **User** pauses, resumes or cancels a job, and views the history and status of its executions
* **Service** is highly available and scales horizontally with the number of jobs

#### Out of scope

* Workflows with dependencies between jobs (DAGs), covered as a follow-up
* Placing jobs on machines by CPU/memory (a cluster manager's job)
* Packaging and deploying job code (workers already have the handlers)
* Exactly-once execution of side effects (impossible in general; we require idempotent handlers)

### Constraints and assumptions

#### State assumptions

* **10 million** recurring job definitions, plus **50 million** one-off jobs created per day
* **200 million** executions per day in total
* Schedules cluster on round times: **10%** of each hour's executions are due at second 0 of minute 0
* Average job runtime **30 seconds**; a job declares a timeout (default 5 minutes)
* Job definition ~1 KB; execution record ~200 bytes; execution history kept 30 days
* About 100 million jobs are scheduled but not yet due at any time

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Average firing rate: 200,000,000 / 86,400 ≈ **2,315 executions per second**
* Top-of-the-hour burst
    * Executions per hour: 200 million / 24 ≈ 8.33 million
    * 10% due at the same second ≈ **833,000 jobs due at once**, 360 times the average rate
* Concurrently running jobs (Little's law, L = λ × W): 2,315/s × 30 s ≈ **69,000** on average
* Storage
    * Scheduled jobs: ~100 million × 1 KB ≈ **100 GB**
    * Execution history: 200 million × 200 bytes = **40 GB per day**; × 30 days = **1.2 TB**
* Database writes to fire a job: ~3 (insert execution, advance schedule, outbox row) → ~7,000 writes per second on average, far more during the burst unless smoothed

The average rate is modest; the hard parts are **never missing or doubling a fire** when schedulers fail, and surviving the **top-of-the-hour spike**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Distributed job scheduler: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Users / Services", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Job API", "x": 2, "y": 3 },
    { "id": "db", "type": "sql", "label": "Jobs DB", "x": 4, "y": 1 },
    { "id": "sched", "type": "scheduler", "label": "Scheduler Shards", "x": 4, "y": 4 },
    { "id": "coord", "type": "service", "label": "Coordinator (etcd)", "x": 4, "y": 6 },
    { "id": "queue", "type": "queue", "label": "Ready Queue", "x": 6, "y": 4 },
    { "id": "workers", "type": "worker", "label": "Workers", "x": 8, "y": 4 },
    { "id": "reaper", "type": "worker", "label": "Lease Reaper", "x": 8, "y": 1 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "db", "label": "create / cancel" },
    { "from": "db", "to": "sched", "label": "due soon" },
    { "from": "coord", "to": "sched", "label": "shard leases" },
    { "from": "sched", "to": "queue", "label": "enqueue" },
    { "from": "queue", "to": "workers" },
    { "from": "workers", "to": "db", "label": "heartbeat, result" },
    { "from": "db", "to": "reaper", "label": "expired leases" },
    { "from": "reaper", "to": "queue", "label": "retry" }
  ]
}
```

* The **Job API** validates schedules and stores jobs in the **Jobs DB**, each assigned to one of 1,024 logical **shards** by `hash(job_id)`.
* **Scheduler** nodes own shards through **leases** held in a coordination service such as etcd. Each loads jobs that fall due in the next minute into an in-memory **timing wheel** and fires them on time.
* Firing creates an execution record and puts a message on the **Ready Queue**; **workers** take messages, run the handler, heartbeat while running and report the result.
* A **Lease Reaper** finds executions whose worker stopped heartbeating and schedules a retry.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User schedules a one-off or recurring job

```
POST /v1/jobs
{ "name": "daily-invoice-export",
  "schedule": { "cron": "0 9 * * MON-FRI", "timezone": "Europe/Berlin" },
  "handler": "billing.export_invoices", "args": { "format": "csv" },
  "timeout_s": 600, "max_attempts": 5, "misfire_policy": "run_once" }
→ 201 { "job_id": "j_5f2c…", "next_run_at": "2026-12-14T08:00:00Z" }
```

```sql
CREATE TABLE jobs (
  job_id         UUID PRIMARY KEY,
  owner_id       BIGINT       NOT NULL,
  shard_id       SMALLINT     NOT NULL,        -- hash(job_id) mod 1024
  cron_expr      VARCHAR(100),                 -- NULL for one-off jobs
  timezone       VARCHAR(40)  NOT NULL DEFAULT 'UTC',
  next_run_at    TIMESTAMPTZ,                  -- NULL when paused, cancelled or finished
  handler        VARCHAR(100) NOT NULL,
  args           JSONB        NOT NULL,
  timeout_s      INT          NOT NULL DEFAULT 300,
  max_attempts   INT          NOT NULL DEFAULT 3,
  misfire_policy VARCHAR(12)  NOT NULL DEFAULT 'run_once',   -- run_once, run_all, skip
  status         VARCHAR(10)  NOT NULL,        -- ACTIVE, PAUSED, CANCELLED, DONE
  version        INT          NOT NULL DEFAULT 0
);
CREATE INDEX jobs_due ON jobs (shard_id, next_run_at) WHERE status = 'ACTIVE';

CREATE TABLE executions (
  job_id           UUID        NOT NULL,
  scheduled_for    TIMESTAMPTZ NOT NULL,
  attempt          INT         NOT NULL DEFAULT 1,
  status           VARCHAR(12) NOT NULL,       -- QUEUED, RUNNING, SUCCEEDED, FAILED, DEAD
  worker_id        VARCHAR(64),
  lease_expires_at TIMESTAMPTZ,
  fencing_token    BIGINT      NOT NULL DEFAULT 0,
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  error            TEXT,
  PRIMARY KEY (job_id, scheduled_for)          -- one execution per occurrence
);
```

The API computes `next_run_at` from the cron expression **in the job's time zone** and stores it in UTC. Daylight-saving transitions need a rule: a 02:30 job is skipped or moved on the spring-forward day and must not run twice on the fall-back day. Pausing sets `next_run_at` to NULL; cancelling sets `status = 'CANCELLED'`.

### Use case: Service triggers due jobs on time

**Two-level timing.** Polling the database every second for "everything due now" across 100 million rows would be slow and imprecise. Instead each scheduler, for each shard it owns:

1. Every ~10 seconds, loads jobs due within the next **60 seconds**: `SELECT job_id, next_run_at FROM jobs WHERE shard_id = ? AND status = 'ACTIVE' AND next_run_at < now() + interval '60 seconds'`, served by the partial index.
2. Puts them into an in-memory **timing wheel**: a circular array with one slot per second. Adding a timer is O(1) and each tick costs O(1) plus the timers it fires, regardless of how many timers are waiting. Because consecutive loads overlap (each covers 60 s, every 10 s), the scheduler remembers which `(job_id, next_run_at)` pairs are already in the wheel and skips them; the compare-and-set below would stop a duplicate fire anyway, but there is no reason to attempt one. Hierarchical wheels (seconds, minutes, hours) extend the horizon; we only need one minute because the database holds the rest.
3. Every tick, fires the jobs in the current slot.

```python
class TimingWheel:
    """Hashed timing wheel: one slot per tick, covering `slots` ticks ahead."""

    def __init__(self, now_s, tick_s=1, slots=128):
        self.tick_s = tick_s
        self.slots = [[] for _ in range(slots)]
        self.current = int(now_s // tick_s)          # last tick already processed

    def add(self, due_s, job_id):
        tick = max(int(due_s // self.tick_s), self.current + 1)   # overdue → next tick
        if tick - self.current > len(self.slots):
            raise ValueError("beyond the wheel's horizon; leave it in the database")
        self.slots[tick % len(self.slots)].append(job_id)

    def advance_to(self, now_s):
        """Return the jobs whose tick has passed, in due order."""
        fired = []
        while self.current < int(now_s // self.tick_s):
            self.current += 1
            slot = self.current % len(self.slots)
            fired.extend(self.slots[slot])
            self.slots[slot] = []
        return fired
```

**Firing must be safe to repeat.** A scheduler may crash after enqueuing but before recording progress, or two schedulers may briefly both believe they own a shard. One local transaction makes each fire idempotent:

```sql
BEGIN;
-- 1. Advance the schedule only if nobody else already did (compare-and-set on next_run_at).
UPDATE jobs SET next_run_at = :next_occurrence, version = version + 1
 WHERE job_id = :job_id AND next_run_at = :due AND status = 'ACTIVE';
-- If 0 rows were updated: cancelled, paused or already fired → ROLLBACK and stop.
-- 2. Record the occurrence; the primary key rejects a second copy.
INSERT INTO executions (job_id, scheduled_for, status) VALUES (:job_id, :due, 'QUEUED')
ON CONFLICT (job_id, scheduled_for) DO NOTHING;
-- 3. Outbox row; a relay publishes it to the Ready Queue.
INSERT INTO outbox (topic, payload) VALUES ('ready', '{"job_id": "...", "scheduled_for": "..."}');
COMMIT;
```

The **transactional outbox** avoids the dual-write problem between the database and the queue ([outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)). For one-off jobs, `next_occurrence` is NULL and the status becomes `DONE` when the execution succeeds.

**Misfires.** If a shard was unowned for five minutes, its overdue jobs are fired late on the next load (the wheel puts overdue timers in the next tick). For recurring jobs, the `misfire_policy` decides whether to run once for all missed occurrences, run each one, or skip to the next. For `run_once` and `skip`, the compare-and-set advances `next_run_at` to the first occurrence after *now*, not the one after `:due`, or the job would replay every missed occurrence anyway.

### Use case: Workers execute jobs at least once

Workers pull from the Ready Queue (pull gives natural [back pressure](#back-pressure)). For each message:

1. **Claim** the execution with a lease and a new fencing token:
   `UPDATE executions SET status='RUNNING', worker_id=:me, lease_expires_at=now()+'30 s', fencing_token=fencing_token+1 WHERE job_id=:j AND scheduled_for=:t AND status IN ('QUEUED') RETURNING fencing_token`.
   Zero rows means another worker already has it, so drop the duplicate message.
2. **Heartbeat** every 10 seconds to extend `lease_expires_at` while the handler runs; stop the handler if the job's own timeout is exceeded.
3. **Complete**: `UPDATE executions SET status='SUCCEEDED', finished_at=now() WHERE … AND fencing_token = :my_token`. If the token no longer matches, this worker lost its lease and a newer attempt owns the execution; its result is discarded.
4. Acknowledge the queue message only after the database update.

The **Lease Reaper** scans for `status='RUNNING' AND lease_expires_at < now()` (a crashed or partitioned worker), and for failed executions. In one transaction it sets `attempt = attempt + 1`, `status = 'QUEUED'` and writes an outbox row whose message becomes visible only after an **exponential backoff with jitter** (for example 10 s, 20 s, 40 s… ±20%) ([retries](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)). After `max_attempts` the execution becomes `DEAD`, goes to a dead-letter queue, and the owner is notified.

**Why handlers must be idempotent.** A worker can finish the side effect (send the invoice email) and die before recording success; the retry will run it again. Exactly-once *execution* is impossible here, so we provide **at-least-once execution plus an idempotency key**: every handler receives `idempotency_key = job_id + ":" + scheduled_for`, stable across attempts. Handlers use it to deduplicate (a unique constraint on "invoice sent for key X") or pass it to downstream APIs that support idempotency keys ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)). The fencing token protects shared resources from a "zombie" worker that wakes up after its lease expired ([fencing tokens](supp:consensus-and-quorums#leader-election)).

### Use case: User views job status and history

```
GET /v1/jobs/j_5f2c…/executions?limit=20
→ [ { "scheduled_for": "2026-12-11T08:00:00Z", "attempt": 1, "status": "SUCCEEDED",
      "started_at": "2026-12-11T08:00:01Z", "finished_at": "2026-12-11T08:00:37Z" }, … ]
```

Status reads go to [read replicas](#master-slave-replication). History older than 7 days moves to cheaper storage, keeping the hot table small.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Distributed job scheduler: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Users / Services", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Job API (xN)", "x": 2, "y": 3 },
    { "id": "coord", "type": "service", "label": "etcd (shard leases)", "x": 2, "y": 6 },
    { "id": "db", "type": "sql", "label": "Jobs DB shards", "x": 4, "y": 1 },
    { "id": "sched", "type": "scheduler", "label": "Scheduler Nodes", "x": 4, "y": 4 },
    { "id": "replica", "type": "sql", "label": "Read Replicas", "x": 6, "y": 0 },
    { "id": "queue", "type": "queue", "label": "Task Queues (per tier)", "x": 6, "y": 4 },
    { "id": "reaper", "type": "worker", "label": "Lease Reaper", "x": 6, "y": 6 },
    { "id": "history", "type": "nosql", "label": "Execution History", "x": 8, "y": 1 },
    { "id": "mon", "type": "monitor", "label": "Schedule-lag Alerts", "x": 9, "y": 2 },
    { "id": "workers", "type": "worker", "label": "Worker Pools", "x": 8, "y": 4 },
    { "id": "dlq", "type": "queue", "label": "Dead-letter Queue", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "db" },
    { "from": "coord", "to": "sched", "label": "leases + tokens" },
    { "from": "db", "to": "sched", "label": "next 60 s" },
    { "from": "db", "to": "replica" },
    { "from": "db", "to": "history", "label": "archive" },
    { "from": "sched", "to": "queue" },
    { "from": "queue", "to": "workers" },
    { "from": "workers", "to": "mon", "label": "start lag" },
    { "from": "db", "to": "reaper", "label": "expired leases" },
    { "from": "reaper", "to": "queue", "label": "retry" },
    { "from": "reaper", "to": "dlq", "label": "max attempts" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Shard ownership and failover.** 1,024 logical shards are spread over scheduler nodes. Each node holds a **lease** per shard in etcd or ZooKeeper, renewed every few seconds ([leader election](supp:consensus-and-quorums#leader-election)). If a node dies, its leases expire and other nodes take its shards over, reload "due in the next 60 s" and continue, so the worst-case extra delay is the lease timeout. Because firing is a compare-and-set on `next_run_at`, a slow former owner that has not yet noticed it lost the lease cannot double-fire. Logical shards also make rebalancing easy when nodes are added: move whole shards, not jobs ([consistent hashing](supp:consistent-hashing)).

**Database load.** Map logical shards onto several physical databases ([sharding](#sharding)). The `(shard_id, next_run_at)` partial index keeps "due soon" queries cheap. Send status reads to replicas, and archive execution history to a [wide-column store](#wide-column-store) or object storage.

**The top-of-the-hour spike.** 833,000 jobs due at the same second is the real bottleneck:

* **Pre-load**: schedulers load jobs up to a minute ahead, so the database reads are spread over the preceding minute; at the tick, firing writes can be batched (one multi-row transaction per few hundred jobs).
* **Fire ahead**: ~833,000 × 3 ≈ 2.5 million writes cannot all happen in one second. For the known burst, run the firing transaction during the preceding minute with a `not_before` time in the message, and let a queue with delayed delivery (or the worker) hold it until that second. Only delivery then happens at :00.
* **Queue as a buffer**: the [message queue](#message-queues) absorbs the burst; workers drain it as fast as they can. Starting 833,000 jobs within ~2 seconds needs that many free worker slots (about 12 times the 69,000 average concurrency); with fewer, schedule lag grows and the p99 target is missed at the top of the hour. Since schedules are known in advance, **scale workers up just before** known peaks, or agree with the interviewer that the 2-second target applies outside such bursts.
* **Smear**: let users opt into a start window ("between 09:00 and 09:05") and spread such jobs with a deterministic hash of the job id; recommend it for jobs that do not truly need :00.
* **Fairness**: separate queues per priority tier and per-tenant concurrency limits, so one tenant's 500,000 jobs do not delay everyone else's ([rate limiting](supp:rate-limiting)).

**Workers.** Run separate worker pools per job class (short vs long jobs, CPU vs I/O) so long jobs do not block short ones ([bulkheads](supp:resilience-patterns#bulkheads)). Workers are stateless and [horizontally scaled](#horizontal-scaling) on queue depth.

**Observability.** The key SLI is **schedule lag** = actual start − scheduled time; alert on its p99 per shard, on queue depth, on dead-letter growth and on shards without an owner ([observability](supp:observability)).

**Multiple regions.** Home each job in one region and replicate the Jobs DB to a standby region; on regional failover the standby schedulers acquire leases and fire overdue jobs according to each job's misfire policy ([disaster recovery](supp:multi-region-and-disaster-recovery)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you support job dependencies (B runs after A)?** Store a DAG per workflow; when A succeeds, a coordinator marks it done and enqueues the children whose parents are all complete; that is a workflow engine on top of this scheduler.
* **Could you skip the database and keep timers only in memory?** Only for the next minute; memory is lost on crash, so the durable schedule must live in a replicated database.
* **How do you run a job "at most once" instead?** Mark the execution started before running and never retry, accepting that a crash loses that run; useful when a duplicate is worse than a miss.
* **What about a delay queue instead of a scheduler?** Fine for short delays (minutes); for long delays and recurring schedules you still need durable storage, cancellation and editing, which queues do poorly.
* **How do you prevent overlap when a run takes longer than the interval?** A per-job concurrency policy: skip the new occurrence, queue it, or allow overlap; check for a `RUNNING` execution of the same job at fire time.
* **How accurate is "on time"?** Bounded by the tick (1 s), clock synchronization via NTP, queue wait and worker availability, which is why schedule lag is measured and alerted on.

### Common mistakes

* A single cron server or a single scheduler leader without failover.
* Firing jobs by polling the whole table every second.
* Enqueuing and updating the database as two separate steps (lost or duplicate fires).
* Claiming exactly-once execution instead of designing idempotent handlers.
* Ignoring time zones and daylight-saving transitions in cron schedules.
* Forgetting the top-of-the-hour thundering herd.

## Source(s) and further reading

* [cron](https://en.wikipedia.org/wiki/Cron)
* [Kubernetes CronJob documentation](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)
* [Amazon SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html)
* [How to do distributed locking (fencing tokens)](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
* [Little's law](https://en.wikipedia.org/wiki/Little%27s_law)
* [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency) and [Resilience patterns](supp:resilience-patterns)
