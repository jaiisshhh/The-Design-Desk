# Authoring guide for supplementary content

Supplementary content is **original writing for The Design Desk**. It is never copied from the System Design Primer or any other source, and it is always shown with a "Supplementary" label. The content pipeline (`web/scripts/build-content.mjs`) reads these files; `npm run validate` fails on broken links.

**Ground rules**

1. Write in your own words. Never reproduce third-party text beyond a short quote (< 15 words, in quotation marks, attributed). Never invent statistics, company claims, quotes or "this is asked at company X" frequencies. If you state a number about a real system, it must be well established and cited in "Source(s) and further reading".
2. Be technically precise. Prefer standard, verifiable facts. Do the arithmetic in estimates carefully and show it.
3. Cite only URLs you are confident exist (official docs, RFCs, well-known papers, Wikipedia, primer links). No made-up URLs.
4. Plain, friendly, exam-ready English. Use tables for comparisons, short lists, and code where it clarifies.
5. Python code must be correct and idiomatic (Python 3.10+). OOD solutions must run: include a `if __name__ == "__main__":` block with asserts and run it with `python -I <file>` before finishing.
6. Never edit files outside the folder you were assigned. Never edit the original repository (the folder above `web/`).

## Two separate tracks

The site has two tracks that never mix (DECISIONS D-030): **System Design** (primer lessons, topic lessons, worked SD problems, paper notes) and **Low-Level Design** (OOD fundamentals, OOP lessons, design patterns, OOD and LLD problems). A new item belongs to exactly one track:
* Its `prerequisites` must come from the same track. Cross-track pointers go in prose links only.
* The Topic map (`web/curriculum/asdr.mjs`) may only map to System Design items. The build fails otherwise.
* A system design problem stays at the architecture level; class design belongs to the LLD track.

## Link schemes (inside Markdown)

| Write | Links to |
|---|---|
| `[text](#cap-theorem)` | A heading in the same file, otherwise a primer README section (anchors listed at the end of this guide) |
| `[text](primer:solutions/system_design/pastebin/README.md)` | A primer file (solution READMEs, OOD notebooks such as `primer:solutions/object_oriented_design/lru_cache/lru_cache.ipynb`) |
| `[text](supp:consistent-hashing)` / `[text](supp:problems/chat-system#step-2-create-a-high-level-design)` | Another supplementary file (path below `web/supplementary/`, no `.md`), optionally with a heading anchor |
| `[text](/toolkit/rate-limiter)` | An app route |
| `[text](https://…)` | External site (opens in a new tab) |

Heading anchors are GitHub-style: lower-case, spaces → `-`, punctuation removed (`## Step 2: Create a high level design` → `#step-2-create-a-high-level-design`).

## Architecture diagrams (```diagram blocks)

Images are not used. Draw architecture diagrams as a fenced code block with the language `diagram` containing **valid JSON**. The app renders it as a real diagram (and learners can open it in the drawing board).

````text
```diagram
{
  "title": "High-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client", "x": 0, "y": 2 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 2 },
    { "id": "api", "type": "service", "label": "Write API", "x": 4, "y": 1 },
    { "id": "db", "type": "sql", "label": "SQL Primary", "x": 6, "y": 1 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api", "label": "HTTPS" },
    { "from": "api", "to": "db" }
  ]
}
```
````

* `x` is a column from 0 to 9, `y` a row from 0 to 7 (integers). Keep data flowing left → right, ≤ 14 nodes, no two nodes in the same cell.
* `type` must be one of: `client`, `dns`, `cdn`, `lb`, `web`, `service`, `worker`, `queue`, `stream`, `cache`, `sql`, `nosql`, `object-store`, `search`, `analytics`, `external`, `scheduler`, `monitor`.
* `label` ≤ 22 characters. Edge `label` optional, ≤ 18 characters. Every `from`/`to` must be an existing node id.

## Content types and file locations

### A. Worked system design problem — `web/supplementary/problems/<slug>.md` + `<slug>.json`

The Markdown must follow the primer's four-step solution structure **exactly** (the app relies on these headings for practice mode: use-case checklist, hidden calculations, hints):

```text
# Design <the system>

*One-paragraph framing of the problem, in your words.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** …            (4–8 bullet points; these become the practice checklist)

#### Out of scope

* …

### Constraints and assumptions

#### State assumptions

* … (traffic, data sizes, read:write ratio, latency/availability goals)

#### Calculate usage

* … (show arithmetic: QPS, storage per day/year, bandwidth; round sensibly)

## Step 2: Create a high level design

(one ```diagram block + a short walkthrough)

## Step 3: Design core components

### Use case: <first core use case>
… data model (SQL table or key layout in a code block), API (REST/gRPC sketch), algorithms, code where useful …

### Use case: <second core use case>
…

## Step 4: Scale the design

(a second ```diagram block for the scaled design, then the bottlenecks and how each is addressed, with trade-offs;
link to primer/supplementary lessons for each building block)

## Additional talking points

### Follow-up questions
* (4–6 "what if…" questions an interviewer might ask, each with a one-line answer)

### Common mistakes
* …

## Source(s) and further reading

* [Title](https://…)
```

Sidecar `<slug>.json`:

```json
{
  "id": "sd-x-chat-system",
  "title": "Design a Chat System (WhatsApp / Messenger)",
  "difficulty": "advanced",
  "solvingMinutes": 50,
  "prerequisites": ["real-time-communication", "message-task-queues", "sharding"],
  "takeaways": ["…", "…", "…"]
}
```

* `id` must start with `sd-x-`. `title` must equal the `# ` heading text exactly.
* `difficulty`: `beginner` | `intermediate` | `advanced`. `prerequisites`: 3–7 existing item ids (list below).
* Length: roughly 1,800–3,000 words per problem.

### B. Object-oriented design problem — `web/supplementary/ood/<slug>.md` + `<slug>.py` + `<slug>.json`

Markdown:

```text
# Design <thing>

## Constraints and assumptions

* <clarifying question>?
    * <assumed answer>
… (6–10 Q/A pairs, primer style)

## Approach

Entities, responsibilities and relationships in prose and a table; which design patterns apply and why.

## Solution walkthrough

Explain the key classes and the main flows (reference the Python file by name).

## Extensions

Follow-up requirements and how the design would change.

## Source(s) and further reading
```

The Python file holds the complete solution (no stubs, no `pass` bodies except abstract methods) and a `__main__` block with asserts that exercise it. Run `python -I <file>` — it must exit 0.

Sidecar: `{ "id": "ood-x-<slug>", "title": "<exact # heading>", "difficulty": "...", "solvingMinutes": 30, "related": ["<item ids>"] }`.

### C. Supplementary lesson — `web/supplementary/<name>.md` + `<name>.meta.json`

Lesson structure: `# <Title>` (must equal `title` in the sidecar), an intro that says how it relates to the primer, `## ` sections, an optional `### Disadvantage(s): …` section, and a final `## Source(s) and further reading`.

Sidecar:

```json
{
  "id": "url-to-page",
  "title": "What Happens When You Type a URL",
  "difficulty": "beginner",
  "prerequisites": ["dns", "tcp", "http"],
  "tags": ["interview"],
  "takeaways": ["…", "…", "…"],
  "checks": [{ "q": "…?", "options": ["…", "…", "…", "…"], "answer": 1 }],
  "placement": { "after": "cdn" }
}
```

`placement` is one of `{ "after": "<item id>" }`, `{ "module": "<module id>", "chapter": { "id": "…", "title": "…" } }` (appends a chapter; lessons with the same chapter id are grouped in file-name order), or `{ "newModule": "paper-notes" }`.

### D. Data files

* `web/supplementary/data/flashcards.json` — `[{ "id": "sx-001", "front": "question", "back": "answer in Markdown", "lessonId": "<item id>" }]`.
* `web/supplementary/data/estimation.json` — `[{ "id": "est-01", "title": "…", "level": "beginner|intermediate|advanced", "prompt": "…", "givens": ["…"], "answer": { "value": 1234, "unit": "requests/s", "tolerancePct": 50 }, "steps": ["Markdown step", "…"], "lessonIds": ["back-of-the-envelope"] }]`. Answers are order-of-magnitude estimates: state the assumptions in `givens` so a single answer is well defined, and make `steps` reproduce it exactly.
* `web/supplementary/data/glossary.json` — `[{ "term": "p99 latency", "definition": "one or two plain sentences", "lessonId": "<item id or null>", "aliases": ["99th percentile"] }]`, alphabetical.

### E. Low-level design pattern note — `web/supplementary/lld-patterns/<pattern>.md` (+ optional `<pattern>.py`)

Each of the 22 design-pattern pages pairs this note with the upstream example code from awesome-low-level-design (vendored unmodified in `sources/`; never edit it, never run it). `<pattern>` is the upstream folder name (`chainofresponsibility`, `templatemethod`, …); the page id `lld-pattern-<pattern>` comes from `web/curriculum/lld.mjs`, so no `.json` sidecar is needed.

```
# <Pattern> Pattern

<one-paragraph summary: category (creational / structural / behavioral) and what it is for>

## Intent
## When to use it
## When not to use it
## How the example works
## In interviews
## Related patterns
## Source(s) and further reading
```

* **How the example works** describes the code on the page, naming files, classes and methods exactly as they are written.
  * If the upstream example has no problems, describe it directly.
  * If it does, the page also shows a corrected version, `<pattern>.py`. In that case, walk through the corrected file, then add a short `### The upstream example` subsection that says what upstream's files do and what is wrong with them. That way the reader understands the unmodified code shown above. Also add the pattern to `KNOWN_ISSUES` in `web/curriculum/lld.mjs`.
* **The corrected version** is one self-contained file (standard library only) and keeps upstream's scenario and names where they were not the bug.
  * Its module docstring starts with "Corrected version of the <Pattern> example (written for The Design Desk)", credits upstream (GPL-3.0), and lists every fix under a `What changed:` line as `- ` bullets. The page renders that list, and the build fails without it.
  * It ends with an `if __name__ == "__main__":` demo whose `assert`s prove each fix. `npm run check-supplementary` runs it with `python -I`.
* Python claims that are not common knowledge cite docs.python.org under "Source(s) and further reading". Internal links use `supp:lld-patterns/<pattern>`.

### F. In-depth topic lesson — `web/supplementary/topics/<name>.md` + `<name>.meta.json`

The Topic map (`/topics`) follows awesome-system-design-resources (vendored in `sources/`, mapped in `web/curriculum/asdr.mjs`). Where the primer is concise, an in-depth topic lesson explains the topic fully. Use format C, with these additions:

* **Length and depth.** 1,600–2,600 words. Cover mechanisms step by step, trade-offs, failure modes, numbers that are well established, and an "In an interview" section. Include at least one comparison table and a diagram or code where it helps.
* **Links and overlap.** The intro names the primer section(s) it deepens. Link to existing lessons instead of repeating them.
* **Topic map.** Map the lesson to its README entries in `TOPICS` in `web/curriculum/asdr.mjs`. A primer lesson mapped to the same entry then shows a "Go deeper" link to it.
* **Third-party articles.** The articles the upstream list links to (mostly algomaster.io) are copyrighted third-party pages. Never copy or paraphrase them. You may list one under "Source(s) and further reading" as `[AlgoMaster: <title>](url)`.
* **Upstream implementations with bugs.** The implementations shown under a lesson come from `asdr.mjs` `CODE`. A buggy one gets a note there and a corrected version in `web/supplementary/asdr-code/<file>.py`. That version uses the same docstring format as section E ("Corrected version of …", a GPL-3.0 credit, a `What changed:` list) plus asserts under `if __name__ == "__main__":`. Inject the clock so the tests never sleep.

## Existing item ids (for prerequisites, related, lessonId)

Lessons: welcome, topic-index, study-guide, start-here, performance-vs-scalability, latency-vs-throughput, cap-theorem, consistency-patterns, availability-patterns, availability-in-numbers, communication-osi, http, tcp, udp, dns, cdn, load-balancer, lb-layer-4-7, horizontal-scaling, reverse-proxy, application-layer, microservices, rdbms-acid, master-slave-replication, master-master-replication, replication-tradeoffs, federation, sharding, consistent-hashing, unique-id-generation, scatter-gather, denormalization, sql-tuning, nosql-basics, key-value-store, document-store, wide-column-store, graph-database, sql-or-nosql, storage-engines, object-storage, geospatial-indexing, probabilistic-data-structures, cache-fundamentals, cache-locations, cache-what-to-cache, cache-aside, write-through, write-behind, refresh-ahead, cache-eviction-failures, asynchronism-overview, message-task-queues, back-pressure, event-driven-architecture, batch-stream-processing, consensus-quorums, consistency-models, distributed-transactions, conflict-resolution, rpc, rest, rpc-vs-rest, api-design-practices, real-time-communication, security, authentication-authorization, rate-limiting, resilience-patterns, observability, containers-orchestration, multi-region-dr, interview-approach, interview-design-steps, back-of-the-envelope, powers-of-two, latency-numbers, sd-questions-overview, additional-questions, ood-overview, real-world-architectures, company-architectures, company-engineering-blogs, anki-flashcards, under-development, contributing, credits-license.

Topic lessons: networking-fundamentals, http-and-https, dns-in-depth, load-balancing-algorithms, cdn-in-depth, scaling-in-depth, transactions-isolation, replication-in-depth, partitioning-in-depth, distributed-caching, messaging-in-depth, api-gateway-graphql-webhooks, membership-and-discovery, distributed-locking, reliability-fault-tolerance, architectural-styles, design-tradeoffs. Extra lessons: url-to-page, interview-strategy.

Primer problems: sd-scaling-aws, sd-pastebin, sd-query-cache, sd-social-graph, sd-web-crawler, sd-twitter, sd-mint, sd-sales-rank. Primer OOD: ood-hash-map, ood-lru-cache, ood-deck-of-cards, ood-call-center, ood-parking-lot, ood-online-chat.

Low-level design (generated by `web/curriculum/lld.mjs` from the vendored source): `lld-<problem>` (e.g. lld-parking-lot), `lld-pattern-<pattern>` (e.g. lld-pattern-observer), `lld-oop-<concept>` (e.g. lld-oop-encapsulation), lld-patterns-index.

Module ids: getting-started, core-tradeoffs, networking, web-tier, relational-databases, nosql, caching, asynchronism, distributed-systems, apis-security, reliability-operations, interview-method, system-design-problems, object-oriented-design, real-world, reference.

## Primer README anchors usable as `#anchor`

performance-vs-scalability, latency-vs-throughput, cap-theorem, consistency-patterns, weak-consistency, eventual-consistency, strong-consistency, availability-patterns, fail-over, active-passive, active-active, availability-in-numbers, domain-name-system, content-delivery-network, push-cdns, pull-cdns, load-balancer, layer-4-load-balancing, layer-7-load-balancing, horizontal-scaling, reverse-proxy-web-server, application-layer, microservices, service-discovery, database, relational-database-management-system-rdbms, master-slave-replication, master-master-replication, disadvantages-replication, federation, sharding, denormalization, sql-tuning, use-good-indices, nosql, key-value-store, document-store, wide-column-store, graph-database, sql-or-nosql, cache, client-caching, cdn-caching, web-server-caching, database-caching, application-caching, caching-at-the-database-query-level, caching-at-the-object-level, when-to-update-the-cache, cache-aside, write-through, write-behind-write-back, refresh-ahead, asynchronism, message-queues, task-queues, back-pressure, communication, hypertext-transfer-protocol-http, transmission-control-protocol-tcp, user-datagram-protocol-udp, remote-procedure-call-rpc, representational-state-transfer-rest, rpc-and-rest-calls-comparison, security, appendix, powers-of-two-table, latency-numbers-every-programmer-should-know, additional-system-design-interview-questions, real-world-architectures, company-architectures, company-engineering-blogs, under-development, how-to-approach-a-system-design-interview-question, study-guide.
