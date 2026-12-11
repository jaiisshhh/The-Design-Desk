# System Design Interview Strategy and Rubric

The primer's [four-step approach](#how-to-approach-a-system-design-interview-question) tells you *what* to cover: use cases and constraints, a high-level design, core components, and scaling. This lesson covers *how* to run the conversation in a typical 45-minute slot: how to budget time, what interviewers generally look for, how expectations change with seniority, how to handle hints and pushback, and a rubric you can use to grade your own practice sessions.

Everything here is practical advice, not an official standard. Every company runs its interviews differently and most do not publish their scoring sheets, so treat the dimensions below as common patterns in how system design interviews are evaluated, not as any particular employer's rubric.

## A 45-minute time plan

The plan below assumes 45 minutes of design time, the same split the app's mock interview uses. Real interviews often lose a few minutes to introductions and questions at the end; if you have only 35–40 minutes, shrink each phase proportionally. A plan keeps you from spending 25 minutes on requirements or never reaching scaling.

| Minutes | Phase | What you produce |
|---|---|---|
| 0–5 | **Requirements** | 3–5 core use cases, explicit out-of-scope list, non-functional goals (scale, latency, availability, consistency) |
| 5–10 | **Estimation + API** | Only the numbers that drive decisions (QPS, storage, read:write ratio); a few API calls or a data model sketch |
| 10–20 | **High-level design** | One diagram covering every core use case end to end |
| 20–35 | **Deep dives** | Two components in depth: data model, algorithms, the hardest part of the problem |
| 35–42 | **Scale and failure** | Bottlenecks, sharding, caching, replication, failure modes, trade-offs |
| 42–45 | **Wrap-up** | Summary, what you would do next, open risks |

Adjust it to the signals you get. If the interviewer says "assume the numbers", skip estimation. If they jump straight to a component ("how would you store the timeline?"), follow them: the plan is a default, not a script.

Two habits help keep time:

* **Say the plan out loud** at the start: "I'll spend a few minutes on requirements, sketch an end-to-end design, then go deep on the feed and storage. Does that work for you?" It invites the interviewer to redirect you early.
* **Checkpoint at transitions**: "That covers the high-level flow. I'd like to dig into how we generate short codes next, unless you'd prefer something else."

## What interviewers typically evaluate

Published interview guides and typical feedback cover broadly similar ground. This lesson groups it into seven dimensions, the same ones the app's mock-interview rubric scores.

1. **Requirements and scope.** Did you ask questions that change the design (read-heavy or write-heavy? global users? how fresh must data be?) and write down what you assumed? Did you separate functional from non-functional requirements and leave sensible things out of scope?
2. **Estimation.** Can you turn users into requests per second, storage and bandwidth, and does the result *influence* the design? A number that changes nothing is wasted time. See [back-of-the-envelope calculations](#appendix) and the primer's [powers of two](#powers-of-two-table) and [latency numbers](#latency-numbers-every-programmer-should-know).
3. **High-level design.** Is there a coherent end-to-end path for each use case, with appropriate building blocks (load balancers, stateless services, caches, queues, the right storage)? Could the interviewer follow a request through the diagram?
4. **Deep dive.** Can you go below the boxes: data models and keys, indexes, algorithms (ID generation, ranking, fan-out), concurrency and consistency? Depth on the *hard* part of the problem counts more than depth on an easy part.
5. **Scalability and bottlenecks.** Do you find the real bottleneck (hot keys, a single write primary, fan-out to millions), handle failures (replication, retries, idempotency, failover) and know how you would observe the system in production?
6. **Trade-offs.** Do you present alternatives and choose between them for stated reasons ([SQL or NoSQL](#sql-or-nosql), push or pull, strong or eventual consistency), instead of asserting one right answer?
7. **Communication.** Is the conversation structured, collaborative and easy to follow? Do you listen, adapt to hints and manage the time?

## Expectations by level

The same question is often used at several levels; what changes is how much of the conversation you are expected to drive and how deep you go. These are general tendencies, not fixed rules.

| Level | Usually expected | Common gap |
|---|---|---|
| **Junior / new grad** | A working high-level design with standard components; sensible requirements with some prompting; basic knowledge of caching, databases and load balancing | Jumping to components before understanding the problem |
| **Mid-level** | Drives the structure with little help; reasonable estimates; at least one solid deep dive; names main trade-offs | Generic designs that would be identical for any problem |
| **Senior** | Leads the whole interview; finds the hard part early; several deep dives with concrete data models; quantifies bottlenecks; handles failure modes and operations | Breadth without justification, or depth without connecting it back to requirements |
| **Staff and above** | Frames the problem in terms of the product and organisation; weighs evolution, cost, migration and team boundaries; anticipates second-order effects; explains which decisions are reversible | Spending the time on textbook details while missing the strategic trade-offs |

## Driving the conversation

The primer says the interview is an open-ended conversation that **you are expected to lead**. Leading looks like this:

* **Write things down.** Keep a visible list of requirements, numbers and decisions. It anchors the conversation and lets you point back ("we said reads are 100× writes, so…").
* **Design end to end before optimizing.** A simple design that works for every use case beats a perfect cache for one use case and no write path.
* **Choose the deep dives yourself** and explain why: "The interesting part here is fan-out for celebrity accounts, so I'd like to spend time there."
* **Narrate your reasoning.** Silence while you think is fine for a few seconds; ten minutes of silent drawing is not. Say what you are considering and what you are ruling out.
* **Use concrete examples.** Walk one request through the system ("user 42 posts a tweet; the write API…"). It exposes gaps quickly.
* **Close loops.** When you defer something ("I'll come back to the ID scheme"), come back to it.

## Useful phrases for trade-offs

Trade-off language shows you know alternatives exist and you are choosing deliberately.

* "We could do **A** or **B**. A gives us … at the cost of …; B is the opposite. Given that we're read-heavy, I'd pick A."
* "This is a **consistency vs latency** choice: users can tolerate a few seconds of staleness in the feed, so I'll use asynchronous replication, but the author should always see their own post." ([consistency models and PACELC](supp:consistency-models-and-pacelc))
* "I'll start with the **simplest thing that meets the numbers**, a single primary with read replicas, and shard only when writes exceed what one machine handles."
* "The **failure mode** I'm worried about is … ; to handle it I'd …"
* "This decision is **easy to reverse** later, so I won't over-invest; the storage schema is harder to change, so let's get that right."
* "I'm **assuming** … ; if that's wrong, the design changes like this: …"

## Handling hints and pushback

Interviewers give hints to steer you toward the parts they want to evaluate, and they push back to see how you reason. Neither is a sign you are failing.

* **Treat a question as a hint.** "What happens if this key gets a million reads per second?" usually means "you have a hot-key problem". Acknowledge it and address it ([cache eviction, stampedes and hot keys](supp:cache-eviction-and-failures)).
* **When challenged, first restate the concern**, then evaluate it honestly. If they are right, say so and adjust: changing your mind for a good reason is a strength. If you still prefer your choice, explain why, and name the condition under which you would switch.
* **Do not argue for the sake of it,** and do not silently abandon a design either; explain what changes and why.
* **If you don't know something**, say what you do know and reason from first principles: "I haven't used that system, but if it's log-structured I'd expect fast writes and compaction overhead."
* **If you get stuck**, step back to the requirements and the numbers, or ask a clarifying question. Talking through the constraint often unlocks the next step.

## Common mistakes

* Starting to draw boxes before clarifying what the system must do.
* Estimating everything to three significant figures, then never using the numbers.
* Naming technologies instead of explaining properties ("use Kafka") without saying why: ordering, retention, replay, throughput.
* Adding [microservices](#microservices), sharding and multi-region replication to a system that fits on a few machines.
* A diagram with no data flow: boxes without arrows, or arrows nobody can explain.
* Ignoring the write path, failure handling, or how data gets into the cache in the first place.
* Spending the whole interview on one component and never reaching scale or failures.
* Ignoring the interviewer's hints because they don't fit your prepared answer.
* Claiming certainty about real companies' internals instead of reasoning about the design in front of you.

## Self-assessment rubric

Use this after each practice session (alone, with a peer, or by reviewing a recording). Score each dimension from 1 to 4, then pick the lowest one or two to work on next time. A balanced 3 across the board is usually a stronger result than a mix of 4s and 1s.

| Dimension | 1 — Needs work | 2 — Developing | 3 — Solid | 4 — Strong |
|---|---|---|---|---|
| **Requirements & scope** | Starts designing immediately; no stated assumptions | Asks generic questions; scope partly unclear | Clear use cases, out-of-scope list and non-functional goals | Questions target what changes the design; priorities agreed with the interviewer |
| **Estimation** | No numbers, or wrong by orders of magnitude | Numbers computed but not used | Correct QPS, storage and bandwidth, used to size components | Quick, rounded and decisive; identifies which number drives the design |
| **High-level design** | Missing core flows or key components | Covers flows but with gaps or misplaced components | Coherent end-to-end design for every use case | Clean, minimal design that is easy to evolve; each component justified |
| **Deep dive** | Stays at box level | Some detail, mostly on easy parts | Concrete data model, keys and algorithms for the core component | Finds and solves the hardest part; discusses edge cases and alternatives |
| **Scalability & bottlenecks** | No bottlenecks or failures discussed | Generic "add a cache, add shards" | Real bottlenecks found and addressed; basic failure handling | Quantified bottlenecks; failure modes, idempotency, observability and operations covered |
| **Trade-offs** | One option, no reasons | Mentions alternatives without choosing well | Compares options and chooses for stated reasons | Connects every major choice to requirements; knows when the choice would flip |
| **Communication** | Hard to follow; ignores hints | Some structure; reacts late to hints | Structured, collaborative, on time | Leads the session; checkpoints, adapts to feedback, crisp summary |

Pair the rubric with the [time plan](#a-45-minute-time-plan): if you regularly score low on scalability and bottlenecks, the cause is often a requirements phase that runs long rather than missing knowledge.

## A practice routine

* Work through the primer's [solved problems](primer:solutions/system_design/pastebin/README.md) with a 45-minute timer before reading the solution; then compare and score yourself.
* Practise estimation separately until it takes under five minutes ([powers of two](#powers-of-two-table), [latency numbers](#latency-numbers-every-programmer-should-know)).
* For each building block, prepare a one-sentence *why* and one *drawback*: [rate limiting](supp:rate-limiting), [consistent hashing](supp:consistent-hashing), [event-driven architecture](supp:event-driven-architecture), [resilience patterns](supp:resilience-patterns).
* Do mock interviews with someone who interrupts and pushes back; solo practice rarely trains the conversation part.

### Disadvantage(s): following a script

* A rigid plan can make you ignore the interviewer's direction; follow their lead when they steer.
* Rubrics reward visible behaviours. Don't perform them mechanically (for example, listing trade-offs you don't believe); explain real reasoning.

## Source(s) and further reading

* [How to approach a system design interview question](https://github.com/donnemartin/system-design-primer#how-to-approach-a-system-design-interview-question) — the primer's four steps
* [How to ace a systems design interview](https://web.archive.org/web/20210505130322/https://www.palantir.com/2011/10/how-to-rock-a-systems-design-interview/) — linked from the primer
* [The system design interview](http://www.hiredintech.com/system-design) — linked from the primer
* [Use back of the envelope calculations](http://highscalability.com/blog/2011/1/26/google-pro-tip-use-back-of-the-envelope-calculations-to-choo.html) — linked from the primer
