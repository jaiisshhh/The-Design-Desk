# Design an Online Code Editor and Runner

*A coding-interview and online-judge platform lets anyone type a program in the browser, press "Run" to try it on sample input, and press "Submit" to have it judged against hidden test cases. The service therefore executes **arbitrary code from strangers** on its own machines, thousands of times a second. The editor is the easy part. The design is about isolation that hostile code cannot escape, hard resource limits, sandboxes ready fast enough that a run feels instant, fair judging against tests the user never sees, and streaming results back. The primer's [task queues](#task-queues) and [security](#security) sections are the starting point; here they meet a threat model where every job is assumed to be malicious.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** writes code in a browser editor in one of ~20 languages; drafts are autosaved
* **User** runs code against sample or custom input and sees stdout, stderr, time and memory
* **User** submits code; the **service** judges it against hidden test cases and returns a verdict (Accepted, Wrong Answer, Time/Memory Limit Exceeded, Runtime Error, Compile Error)
* **Service** streams progress (compiling, test 7 of 40 passed) and the final result back to the user
* **Service** runs untrusted code safely: no escape from the sandbox, no network, strict CPU, memory, process, disk and output limits
* **Interviewer and candidate** edit the same code together in a live interview session
* **Service** stays responsive during contest spikes and blocks abuse (mining, flooding, probing)

#### Out of scope

* Problem authoring and test-case generation tools
* Plagiarism detection (covered as a follow-up)
* Contest rankings ([leaderboards](supp:problems/leaderboard-top-k) are a separate problem)
* Video and audio in interviews ([video conferencing](supp:problems/video-conferencing) is a separate problem)
* Full IDE features such as language servers, debuggers and multi-file projects

### Constraints and assumptions

#### State assumptions

* **2 million** daily active users; each triggers **15 executions** per day on average (10 runs, 5 submissions)
* Peak traffic (contest starts, evening practice) is **5×** the daily average
* A sandbox is occupied for **3 seconds** on average per execution: start, compile, then 1 test for a run or ~40 tests for a submission
* Each sandbox gets **1 dedicated vCPU** and up to **512 MB** of memory
* Source code ≤ 64 KB, ~2 KB on average; stored result metadata ~1 KB
* Only submissions are kept permanently; run output is kept for 24 hours
* 3,000 problems × 40 hidden tests × ~100 KB per test ≈ 12 GB of test data
* Target: p95 time from "Submit" to the first progress event under 1 second; no sandbox escape, ever

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Executions: 2 million × 15 = **30 million per day**
    * 30,000,000 / 86,400 s ≈ **350 executions per second** on average
    * Peak: 5 × 350 ≈ **1,750 executions per second**
* Concurrent sandboxes (Little's law, L = λ × W)
    * Average: 350/s × 3 s ≈ **1,050**
    * Peak: 1,750/s × 3 s ≈ **5,250**, i.e. 5,250 dedicated vCPUs
* Hosts: if a host has 32 physical cores with SMT disabled (or hyperthread siblings never split across sandboxes) and leaves 28 cores for sandboxes, the peak needs 5,250 / 28 ≈ **190 hosts**, plus headroom for warm sandboxes. Counting 32 hyperthreads as 32 vCPUs would halve the usable slots
* Storage
    * Submissions: 2 million × 5 = 10 million per day × 3 KB (source + result) = **30 GB per day**; × 365 ≈ **11 TB per year**
    * Run outputs: 20 million per day × ~4 KB ≈ 80 GB, kept 24 hours
    * Test data: ~12 GB in total, small enough to cache on every host's local disk
* Bandwidth: 350/s × 2 KB ≈ 0.7 MB/s of source inbound on average; result events are a few KB per execution. Bytes are trivial; **CPU-seconds and sandbox start-up time are the scarce resources**

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Online code runner: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Browser Editor", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Submission API", "x": 3, "y": 3 },
    { "id": "db", "type": "sql", "label": "Submissions DB", "x": 3, "y": 1 },
    { "id": "queue", "type": "queue", "label": "Run Queues (per lang)", "x": 5, "y": 3 },
    { "id": "workers", "type": "worker", "label": "Sandbox Hosts", "x": 7, "y": 3 },
    { "id": "tests", "type": "object-store", "label": "Test Case Store", "x": 9, "y": 3 },
    { "id": "events", "type": "stream", "label": "Result Events", "x": 7, "y": 5 },
    { "id": "rgw", "type": "service", "label": "Results Gateway", "x": 3, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "HTTPS" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "db", "label": "store source" },
    { "from": "api", "to": "queue", "label": "enqueue" },
    { "from": "queue", "to": "workers", "label": "pull" },
    { "from": "tests", "to": "workers", "label": "hidden tests" },
    { "from": "workers", "to": "db", "label": "final verdict" },
    { "from": "workers", "to": "events", "label": "progress" },
    { "from": "events", "to": "rgw" },
    { "from": "rgw", "to": "client", "label": "SSE stream" }
  ]
}
```

* The **Submission API** authenticates the user, applies rate limits, stores the source in the **Submissions DB**, puts a job on a **per-language run queue** and returns a `submission_id` immediately. It never waits for the code to finish.
* **Sandbox hosts** pull jobs when they have a free, pre-started sandbox for that language. Each job runs in a **fresh, isolated sandbox** with no network. Hidden tests come from the **Test Case Store**, cached on the host.
* The host compiles the code, runs each test, compares outputs **outside** the sandbox, publishes progress to **Result Events**, and writes the final verdict to the database.
* The **Results Gateway** streams events to the browser over Server-Sent Events, so the user sees each test complete.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User runs or submits code

```
POST /v1/submissions
{ "problem_id": "two-sum", "language": "python3.12", "mode": "submit",
  "source": "def solve(): ...", "custom_input": null }
→ 202 { "submission_id": "s_8c41…", "events_url": "/v1/submissions/s_8c41…/events" }

GET /v1/submissions/s_8c41…           → final status and verdict (polling fallback)
GET /v1/submissions/s_8c41…/events    → text/event-stream of progress events
```

```sql
CREATE TABLE submissions (
  submission_id  BIGINT PRIMARY KEY,          -- time-ordered unique id
  user_id        BIGINT      NOT NULL,
  problem_id     VARCHAR(64) NOT NULL,
  problem_rev    INT         NOT NULL,        -- which version of the tests judged it
  language       VARCHAR(24) NOT NULL,        -- pinned toolchain, e.g. python3.12
  mode           VARCHAR(8)  NOT NULL,        -- run | submit
  source_ref     TEXT        NOT NULL,        -- inline if small, else object-store key
  status         VARCHAR(12) NOT NULL,        -- QUEUED, RUNNING, DONE
  verdict        VARCHAR(4),                  -- AC, WA, TLE, MLE, OLE, RE, CE
  failed_test    INT,
  max_cpu_ms     INT,
  max_mem_kb     INT,
  created_at     TIMESTAMPTZ NOT NULL,
  finished_at    TIMESTAMPTZ
);
CREATE INDEX submissions_by_user ON submissions (user_id, problem_id, created_at DESC);
```

The queue message carries only `submission_id`, language, mode and priority. Priority classes keep the product fair: **live interviews** first (a person is waiting on a call), then **contests**, then practice. Messages are acknowledged only after the verdict is written, so a crashed host's job is redelivered ([acknowledgements and redelivery](supp:topics/messaging-in-depth#acknowledgements-and-redelivery)). The visibility timeout must exceed the worst-case judging time, and after N deliveries the job goes to a dead-letter queue with the verdict "Internal Error", so a submission that crashes hosts cannot be retried forever. Judging is repeatable, and the final write is conditional (`UPDATE … WHERE status <> 'DONE'`), so a duplicate run is harmless.

### Use case: Service executes untrusted code in a sandbox

**Choosing the isolation boundary.** Assume every submission is an attacker probing for a way out. A normal container shares the host kernel, so a single kernel bug reachable from one of its system calls can compromise the host and every other user's code on it ([containers vs virtual machines](supp:containers-and-orchestration#containers-vs-virtual-machines)).

| Option | Isolation boundary | Attack surface exposed to user code | Start-up | Trade-offs |
|---|---|---|---|---|
| Container + seccomp | Namespaces and cgroups on the **shared host kernel**; a seccomp filter blocks dangerous syscalls | The host kernel, minus filtered syscalls | Sub-second (assumption) | Simplest and densest; one kernel bug away from escape |
| gVisor | A user-space kernel (the Sentry) implements Linux syscalls and uses only a small set of host syscalls itself | gVisor's own code plus a narrow slice of the host kernel | Close to a container (assumption) | Drop-in OCI runtime (`runsc`); slower on syscall- and I/O-heavy code; not every syscall is supported |
| Firecracker microVM | Hardware virtualization (KVM): each sandbox has its **own guest kernel** and a minimal virtual device model | The virtual devices and the KVM interface | Boots in under 125 ms with under 5 MiB of overhead per VM, per Firecracker's site | Strongest boundary of the three; needs KVM (bare metal or nested virtualization); a guest kernel per sandbox |
| Full VM | Hypervisor with a full device model | Larger device emulation | Tens of seconds (assumption) | Strong but too slow and heavy per execution |

**Choice: Firecracker microVMs**, each run under Firecracker's *jailer* (chroot, namespaces, cgroups, dropped privileges), with Firecracker's own seccomp filters on the VMM threads. Inside the guest the program also runs as an unprivileged user with a seccomp filter. Every layer would have to fail for an escape; Firecracker's own site describes the jailer as a second line of defence should the virtualization barrier be compromised. gVisor is a sound alternative where hosts cannot use KVM. Plain containers are acceptable only for trusted code, for example the platform's own checkers.

**Limits, enforced at several layers.**

| Resource | Limit (example) | Enforced by |
|---|---|---|
| CPU | 1 dedicated vCPU; per test CPU time = problem limit × language factor (e.g. 2 s × 3 for Python) | vCPU pinning; RLIMIT_CPU / cgroup accounting in the guest |
| Wall clock | 3 × CPU limit, so `sleep()` cannot hold a sandbox | Host agent kills the process, then the VM |
| Memory | 256 MB for the program; the VM itself is capped at 512 MB | cgroup `memory.max` in the guest; VM memory size |
| Processes | 64 (stops fork bombs) | cgroup `pids.max` |
| Disk | 64 MB scratch on tmpfs; read-only root image | tmpfs size, RLIMIT_FSIZE |
| Output | Read for judging up to max(2 × expected output, 1 MB) (example); more is "Output Limit Exceeded". Only the first 64 KB is stored or shown to the user | Host agent stops reading and kills |
| Network | **None**: the microVM has no network device at all | VM configuration; host firewall as backup |
| Compile | 10 s wall, 512 MB | Same mechanisms, applied to the compiler |

Code and stdin enter the guest, and stdout leaves it, over a **vsock** channel to the host agent, so no network stack is needed.

**Lifecycle and the warm pool.** Starting a microVM and then a language runtime (a JVM, say) on every request would add latency to every "Run". Each host's agent therefore keeps a **warm pool** of booted, never-used sandboxes per language image. A job takes one, compiles once, runs every test as a fresh process inside it (killing every process in the cgroup and wiping scratch space between tests), and the sandbox is **destroyed** afterwards. It is never reused for another submission, because a reused sandbox could carry state or a planted backdoor to the next user. The pool refills in the background. Firecracker can also restore a microVM from a **snapshot** taken after the runtime has initialized, which shortens refills. Clones of one snapshot share memory state, so reseed randomness and regenerate identifiers after restore (Firecracker's snapshot documentation flags this), and authenticate snapshot files.

Pool size follows from the refill time. If language L receives λ jobs per second and a replacement takes R seconds to become ready, the pool target (idle plus refilling) must be at least λ × R, because that many are being refilled at any moment (Little's law), plus a margin of idle sandboxes for bursts. For example, if Java is 25% of the peak (≈ 440/s) and a Java sandbox takes 2 s to prepare (an assumption), the fleet needs ~880 warm Java sandboxes; Python at 40% (≈ 700/s) with a 0.5 s refill needs ~350. Hosts **pull** from a language's queue only while they hold a warm sandbox for it, which gives natural [back pressure](#back-pressure).

### Use case: Service judges against hidden test cases

Hidden tests must stay hidden. The host agent fetches the problem's tests by `(problem_id, problem_rev)` from the Test Case Store into a local, content-addressed cache. It streams **only the input** of one test at a time into the sandbox. Expected outputs never enter the guest, and comparison happens in the trusted host agent:

```python
from dataclasses import dataclass


@dataclass
class RunResult:                    # reported by the sandbox for one test
    exit_code: int
    cpu_ms: int
    peak_mem_kb: int
    stdout: str
    killed_by: str | None = None    # "cpu", "wall", "memory", "output" or None


@dataclass
class Limits:
    cpu_ms: int
    mem_kb: int


def normalize(text: str) -> list[str]:
    """Ignore trailing spaces on each line and trailing blank lines."""
    lines = [line.rstrip() for line in text.splitlines()]
    while lines and not lines[-1]:
        lines.pop()
    return lines


def verdict_for(r: RunResult, expected: str, limits: Limits) -> str:
    # Resource verdicts first: a killed program's partial output means nothing.
    if r.killed_by in ("cpu", "wall") or r.cpu_ms > limits.cpu_ms:
        return "TLE"
    if r.killed_by == "memory" or r.peak_mem_kb > limits.mem_kb:
        return "MLE"
    if r.killed_by == "output":
        return "OLE"
    if r.exit_code != 0:
        return "RE"
    return "AC" if normalize(r.stdout) == normalize(expected) else "WA"


def judge(run_in_sandbox, tests, limits):
    """Yield one progress event per test, then the final verdict.

    run_in_sandbox(stdin) -> RunResult runs inside the sandbox; the expected
    outputs stay on the trusted host side and are compared here.
    """
    worst_cpu = 0
    for number, (stdin, expected) in enumerate(tests, start=1):
        result = run_in_sandbox(stdin)
        worst_cpu = max(worst_cpu, result.cpu_ms)
        verdict = verdict_for(result, expected, limits)
        yield {"type": "test", "n": number, "verdict": verdict}
        if verdict != "AC":                          # stop at the first failure
            yield {"type": "final", "verdict": verdict, "failed_test": number}
            return
    yield {"type": "final", "verdict": "AC", "max_cpu_ms": worst_cpu}
```

* **Checkers.** Problems with many valid answers (any shortest path, floating-point results) use a problem-specific **checker** instead of exact comparison. Checkers are written by the platform's own problem setters, so they can run on the trusted side with a time limit.
* **What the user sees.** For hidden tests, only the verdict and the failing test's number, never its input or expected output. Samples and custom input show full output.
* **Fair timing.** Measure **CPU time**, pin each sandbox to its own core, and re-run a test that lands within a few percent of the limit before declaring TLE. Pinned toolchains (`python3.12`) and `problem_rev` make rejudges reproducible; when tests change, rejudge accepted submissions at the lowest priority.

### Use case: User sees results stream back

The browser opens `GET /v1/submissions/{id}/events` as soon as it has the id ([Server-Sent Events](supp:real-time-communication#server-sent-events-sse)). SSE fits because traffic is one-way and it reconnects automatically:

```text
id: 1
data: {"type":"status","status":"compiling"}

id: 2
data: {"type":"test","n":1,"verdict":"AC","cpu_ms":12}

id: 9
data: {"type":"final","verdict":"WA","failed_test":7}
```

* Host agents append events to a per-submission stream (for example a Redis Stream keyed `events:{submission_id}` with a one-hour TTL). Any gateway node can serve any submission, and a reconnecting browser sends `Last-Event-ID` to replay what it missed.
* The final verdict is also written to the database, so a client that comes back after the TTL simply reads `GET /v1/submissions/{id}`.
* Compile errors and stdout are truncated before they are published.

### Use case: Interviewer and candidate edit together

An interview session is a shared document with two or three editors, so reuse the collaborative editor's machinery: an operation log, OT or a CRDT, and cursors over a WebSocket ([collaborative editor](supp:problems/collaborative-editor#use-case-users-edit-the-same-document-concurrently)). Buffers are a few KB, so one server can own each session. "Run" submits a **snapshot** of the buffer at a known revision, and its events are broadcast to everyone in the session.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Online code runner: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Browser Editor", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Edge + Rate Limits", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Submission API (xN)", "x": 3, "y": 3 },
    { "id": "db", "type": "sql", "label": "Submissions DB", "x": 3, "y": 1 },
    { "id": "abuse", "type": "service", "label": "Abuse Detection", "x": 3, "y": 5 },
    { "id": "queue", "type": "queue", "label": "Priority Queues", "x": 5, "y": 3 },
    { "id": "pool", "type": "scheduler", "label": "Warm-pool Manager", "x": 5, "y": 5 },
    { "id": "hosts", "type": "worker", "label": "MicroVM Hosts", "x": 7, "y": 3 },
    { "id": "cache", "type": "cache", "label": "Host Test Cache", "x": 7, "y": 1 },
    { "id": "tests", "type": "object-store", "label": "Test Case Store", "x": 9, "y": 1 },
    { "id": "events", "type": "stream", "label": "Result Events", "x": 7, "y": 6 },
    { "id": "rgw", "type": "service", "label": "Results Gateway (SSE)", "x": 3, "y": 7 },
    { "id": "mon", "type": "monitor", "label": "Fleet Metrics", "x": 9, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "db", "label": "store source" },
    { "from": "api", "to": "queue", "label": "enqueue" },
    { "from": "queue", "to": "hosts", "label": "pull" },
    { "from": "pool", "to": "hosts", "label": "pre-boot" },
    { "from": "tests", "to": "cache", "label": "fetch by rev" },
    { "from": "cache", "to": "hosts" },
    { "from": "hosts", "to": "db", "label": "verdict" },
    { "from": "hosts", "to": "events", "label": "progress" },
    { "from": "events", "to": "rgw" },
    { "from": "rgw", "to": "client", "label": "stream" },
    { "from": "events", "to": "abuse", "label": "usage" },
    { "from": "hosts", "to": "mon", "label": "queue wait, starts" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. Sandbox capacity and cold starts.** The fleet is sized in vCPUs: ~5,250 busy at peak plus the warm pools. A **warm-pool manager** sets per-host, per-language pool targets from recent demand (λ × R plus a margin). Hosts are [autoscaled](supp:topics/scaling-in-depth#autoscaling) on queue wait time and pool deficit, not on CPU alone. Contests are scheduled in advance, so **pre-scale** and pre-warm the contest's languages a few minutes before the start, and pre-load its test data into host caches. The trade-off is cost: warm sandboxes hold memory while idle, so pools shrink off-peak, and rarely used languages get a small pool and accept a slower first run.

**2. Queue spikes and fairness.** At a contest start thousands of people press Submit at once. The queue absorbs the burst ([message queues](#message-queues)), and the client shows "queued, position N".

* Allow **one in-flight submission per user** and per-user token buckets ([rate limiting](supp:rate-limiting#token-bucket)), so one user cannot fill the queue.
* Use separate priority queues (interview > contest > practice). Under extreme load, **shed** practice "Run" requests with a clear retry-after message rather than delaying interviews ([load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)).
* Split queues by **language** too, so a slow-to-start Java backlog does not block Python jobs.

**3. Abuse and sandbox escape.** This is the risk that matters most, so defend in depth:

* **Escape attempts.** Use microVM isolation plus the jailer, plus an unprivileged user and seccomp in the guest. Hosts sit in an isolated network segment with **no credentials** and no route to internal services, so even a successful escape reaches nothing valuable. Patch the host kernel, KVM and Firecracker promptly, and rebuild hosts from an immutable image regularly. Alert on guest kernel panics and seccomp violations.
* **Side channels.** Code from different users shares a physical CPU. Follow the hypervisor's host-hardening guidance (CPU vulnerability mitigations, and not sharing a physical core's hyperthreads between different sandboxes).
* **Resource abuse.** Crypto-mining and long computations hit the CPU limit; repeated limit-hitting and daily **per-account CPU budgets** feed an abuse score. Fork bombs hit `pids.max`, disk fillers hit tmpfs, and output floods hit the 64 KB cap.
* **Network abuse.** With no network device, sandboxes cannot be used to scan, spam or attack third parties. This is also why "pip install" at run time is not offered: libraries are baked into the language image.
* **Probing hidden tests.** Users may encode test data into the verdict (crash if the first number is even). Rate limits make this slow; contests can hide even the failing test number.
* **Account farming.** Require sign-in to submit, with stricter quotas for new accounts; suspend accounts whose usage looks like mining rather than practice.

**4. Test data distribution.** Tests are **immutable per revision**, so hosts cache them by `(problem_id, problem_rev)` on local SSD. At ~12 GB in total every host can hold the whole set; pre-fetching before contests avoids a thundering herd on the object store.

**5. Data tier.** [Shard](#sharding) submissions by `user_id` (the dominant query is "my submissions for this problem"), keep large sources in object storage, and send history reads to replicas. Run output lives only in the event stream with a TTL.

**6. Regions.** Run independent execution **cells** per region and route users to the nearest one ([global load balancing](supp:topics/load-balancing-algorithms#global-load-balancing)); an outage only shifts load. An interview session and its runs stay in one region.

**7. Observability.** Track queue wait p99 per language and priority, sandbox start time, warm-pool hit rate, verdict mix per problem (a jump in TLEs after a deploy suggests a slower toolchain or noisy hosts) and security signals ([observability](supp:observability)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not run the code in the browser with WebAssembly?** It works for "Run" in some languages and saves servers, but judging must happen server-side, because a client can fake any verdict.
* **How would you support interactive problems, where the program converses with a judge?** Run the trusted interactor on the host side and connect it to the sandboxed program's stdin and stdout through the agent, with limits on both sides.
* **How would you detect plagiarism?** Offline batch jobs that tokenize submissions and compare fingerprints (the winnowing technique behind tools like MOSS), flagging pairs for human review rather than judging inline.
* **What about long-lived sessions, like a REPL or notebook?** Keep a sandbox per session with an idle timeout. Concurrency then follows session length rather than run length, so capacity planning and quotas change completely.
* **Why not plain Docker with the default seccomp profile?** It blocks many dangerous syscalls but still shares the host kernel with every other user's code: fine for trusted workloads, not hostile ones.

### Common mistakes

* Treating a default container as a security boundary for untrusted code.
* Reusing a sandbox across users, or mounting expected outputs inside the sandbox.
* Leaving the network enabled "for package installs".
* Limiting only wall time, or only CPU time (one lets miners run, the other lets `sleep` hold sandboxes).
* Holding the HTTP request open until judging finishes instead of returning an id and streaming events.
* Forgetting compile-time limits, output caps, per-user rate limits, or warm pools to hide cold starts.

## Source(s) and further reading

* [Firecracker](https://firecracker-microvm.github.io/) and its paper, [Firecracker: Lightweight Virtualization for Serverless Applications (NSDI 2020)](https://www.usenix.org/conference/nsdi20/presentation/agache)
* [gVisor documentation](https://gvisor.dev/docs/)
* [Linux kernel: Seccomp BPF](https://www.kernel.org/doc/html/latest/userspace-api/seccomp_filter.html)
* [Linux kernel: Control Group v2](https://docs.kernel.org/admin-guide/cgroup-v2.html)
* [Docker: Seccomp security profiles](https://docs.docker.com/engine/security/seccomp/)
* [isolate, the sandbox used by the International Olympiad in Informatics](https://github.com/ioi/isolate)
* [HTML Living Standard: Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
* [Little's law](https://en.wikipedia.org/wiki/Little%27s_law)
* [Containers, Orchestration and Autoscaling](supp:containers-and-orchestration) and [Rate Limiting](supp:rate-limiting)
