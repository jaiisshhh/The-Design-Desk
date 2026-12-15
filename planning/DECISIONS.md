# Architectural Decisions

Each decision: context → decision → consequences. Newest last.

### D-001 — Keep the original repository untouched; build in `web/` and `planning/`
The workspace root *is* the primer. All app code lives in `web/`, all plans in `planning/`. The pipeline only reads repository files and writes to `web/src/content/generated`, `web/public/content-assets`, `web/public/downloads` and `planning/`.

### D-002 — Section-level content mapping with GitHub-compatible anchors
The README is one 1,839-line file covering ~65 topics. Lessons reference heading anchors (`github-slugger`, identical to GitHub). Each section is owned by the most specific reference (nearest ancestor-or-self), so every section has exactly one owner and coverage is auditable. Unmapped sections fail the build.

### D-003 — Build-time Markdown → sanitized HAST, rendered with `hast-util-to-jsx-runtime`
Parsing, sanitizing raw HTML (`rehype-raw` + `rehype-sanitize`), syntax highlighting (`lowlight`), link and image resolution all happen in Node. The browser receives JSON HAST per lesson (code-split via `import.meta.glob`) and maps elements to React components (diagram viewer, code block, router links). No Markdown parser or highlighter ships to the client; no untrusted HTML is injected.

### D-004 — JavaScript + React + Vite + React Router, plain CSS with design tokens
Per the brief. No TypeScript, no Next.js, no global state library: React Context for catalog/progress/preferences. Plain CSS with custom properties (one tokens file + component styles) instead of Tailwind to keep long-form typography and theming centralized.

### D-005 — Curriculum order differs from README order where pedagogy requires it
Networking protocols (HTTP/TCP/UDP) move before load balancing because layer 4/7 balancing depends on them; RPC/REST stay later with API design. Estimation references (powers of two, latency numbers) join the interview-methodology module. Appendix material gets dedicated lessons (never optional).

### D-006 — Canonical item IDs shared by all learning paths
Paths are lists of item IDs. Progress is keyed by item ID, so completing a lesson in one path completes it everywhere. IDs are permanent; renames use `aliases` which the progress layer migrates.

### D-007 — Reading-time heuristic (configurable in `curriculum.mjs → estimation`)
**Revised 2026-12-11 at the owner's request to overestimate.** `(prose words / 130 wpm + code lines / 8 lpm + 75 s per simple diagram + 180 s per complex diagram (≥180 KB PNG, and every interactive diagram) + 10 s per table row + 3 s per external link) × 1.15`, always rounded **up**, minimum 2 min. Code and table text are excluded from prose counts. Problems report statement reading, independent solving (per-problem config) and solution review (solution reading × 1.5) separately. Study time for lessons = reading × 2. (Previously 190 wpm, 15 lpm, 45/120 s, 6 s, 2 s, nearest minute, × 1.5 / × 1.3; the revision roughly doubles every estimate: total reading ≈ 37 h instead of ≈ 19 h.)

### D-008 — Progress behind a repository interface with a versioned localStorage adapter
`ProgressRepository` exposes domain methods; `LocalStorageAdapter` persists a versioned document (`sda.progress.v1`). Malformed data is quarantined (backed up) and reset; older versions migrate. A future `ApiAdapter` can implement the same interface (see `planning/architecture.md`).

### D-009 — Study timer with visibility, inactivity and cross-tab ownership
Time accrues only while the tab is visible, the user was active within the inactivity window (default 3 min) and this tab holds the timer lease (`localStorage` heartbeat, 4 s). Time is flushed every 5 s and on `pagehide`, so refreshes lose at most a few seconds and multiple tabs never double count.

### D-010 — Supplementary content is always labelled
Key takeaways, knowledge checks, module "why/outcomes", hints (derived from solution headings), simulations and calculators are platform content. They render with a "Supplementary" badge and never inside the original-content block.

### D-011 — Normalize unquoted `href` attributes before parsing
GitHub accepts `<a href=http://x>1</a>`; micromark does not and would autolink `http://x>1`. The pipeline quotes such attribute values before parsing (`normalizeHtmlCompat`). Content is unchanged.

### D-012 — Remote Imgur/camo diagrams mapped to local copies
Solution READMEs and Anki cards point at Imgur (directly or via camo). Identical images ship locally, so the app serves local copies (offline-capable, no third-party requests). Two images exist only remotely and are loaded from the original URL with a fallback.

### D-013 — OOD notebooks and `.py` files are shown separately when they differ
Five of six differ. Merging would misrepresent the source; both are shown with a clear label, and stub methods are reported ("partial implementation").

### D-014 — No link checking without explicit action
External resources are marked `not-checked`. The brief forbids claiming verification that did not happen.
_Superseded by D-022 for the resource library: the owner asked for a link checker, which is run explicitly (`npm run check-links`)._

### D-015 — Custom SVG roadmap and charts instead of React Flow / Recharts
The roadmap is a layered DAG of ~80 nodes; a small custom layout (longest-path layering) with SVG edges and an accessible list fallback on mobile is lighter and more controllable than a graph library. Dashboard charts are simple SVG/CSS bars and a calendar heatmap.

### D-016 — Search: MiniSearch index built lazily in the browser from pre-extracted documents
The pipeline emits ~800 section-level documents (lessons, problem sections, OOD, flashcards, resources, definitions). The client loads them on first search (`Ctrl/Cmd+K`) and builds a fuzzy, prefix-enabled MiniSearch index (~100 ms). No server or third-party service.

### D-017 — Supplementary lessons live outside the repository and outside the coverage metrics
At the owner's request, 22 lessons were added for topics the primer lacks (Tier 1: consistent hashing, unique IDs, rate limiting, cache failure modes, batch/stream processing, scatter-gather; Tier 2: quorums/consensus, consistency models/PACELC, distributed transactions/idempotency, conflict resolution/CRDTs, storage engines/indexes, event-driven architecture; Tier 3: resilience, observability, real-time communication, API design, authn/authz, multi-region/DR, object storage, geospatial indexing, probabilistic data structures, containers/orchestration).
- Text is original platform writing in `web/supplementary/*.md`, never added to the primer repository. Curriculum placement is in `web/curriculum/supplementary.mjs` (two new modules + placements in existing modules + a "Beyond the Primer" path).
- Items are flagged `supplementary: true`; the UI shows a badge, a banner, sidebar/roadmap markers and a distinct source note. They are excluded from glossary extraction ("verbatim primer definitions") and from every coverage metric; the coverage report lists them separately.
- Each lesson cites external sources and links to related primer lessons (`primer:` and `supp:` link schemes resolved by the pipeline; broken links fail validation).
- New tools: rate limiter simulator and Bloom filter calculator.
- The added ordering test caught a pre-existing curriculum bug (Write-Behind required Message Queues, which come later); the queue lesson is now a related topic instead.

### D-018 — Cross-device sync on Cloudflare Pages Functions + D1
Owner chose Cloudflare. One progress document per user (whole-document sync, local-first, optimistic concurrency with merge on conflict); username + PBKDF2 hash only; HttpOnly session cookie; same-origin check; login rate limit; `ALLOW_SIGNUP` switch. Details: `planning/sync.md`.

### D-019 — Supplementary problems, OOD problems, extra lessons and paper notes are discovered from sidecar files
`web/supplementary/problems/*.json|md`, `ood/*.json|md|py` and `**/*.meta.json` declare their own id, title, difficulty, placement and related ids; `applyDiscovered` in `curriculum/supplementary.mjs` places them (new chapters "Supplementary worked problems" and "Supplementary OOD problems", a "Paper Notes" module, a "Problem Practice" path). Authors follow `web/supplementary/AUTHORING.md`; `npm run check-supplementary` lints ids, links, diagrams and runs each `.py` file with `python -I` (each solution has an assertion-based `__main__` block). Supplementary OOD routes use an `x-` slug prefix so they can never collide with primer problems.

### D-020 — Architecture diagrams as data, not images
Supplementary problems draw their diagrams as ```` ```diagram ```` JSON (typed nodes on a 10×8 grid + labelled edges). The pipeline turns them into `figure.arch-diagram`; the app renders them as SVG with the same component as the drawing board, so a reader can open any diagram on the board and modify it. No image files are created and no external diagram service is used.

### D-021 — Practice features are local, deterministic and labelled
Mock interviews (timed phases, follow-up prompts, 7-dimension rubric), daily review (SM-2 for flashcards *and* knowledge-check questions, first due one day after completing a lesson), weak areas (only from real activity: wrong answers, forgotten cards, low rubric scores, revision marks), weekly goals, highlights (CSS Custom Highlight API — the rendered lesson DOM is never mutated), pins/cheat sheet and notebook export all live in the progress document (new fields merged on import) and therefore sync with D-018. No AI grading or external API.

### D-022 — Offline support and link checking are explicit actions
A service worker is registered in production builds only (never in `npm run dev`). It caches the shell and hashed assets as they are used; a "Download for offline use" button in Settings fills a separate cache from `dist/offline-manifest.json` (generated after `vite build`, excludes the large downloadable originals). Link checking (`npm run check-links`) sends one HEAD (fallback GET) request per external resource with a generic user agent, writes `planning/link-check.json`, and the pipeline attaches the status; the UI distinguishes "broken" from "could not verify" because many sites block automated requests.

### D-023 — Dead links are flagged, never rewritten; hand-verified results are kept separately
Primer text is never edited, so a dead primer link stays as written. When the last link check found it dead (404/410, unreachable, server error, or "moved" to a generic home page), the pipeline marks the anchor (`data-link-status`) and attaches the closest Wayback Machine snapshot (`data-archive`); the lesson shows a dashed link plus an "[archived copy]" link, and the Resources page shows the status badge and the snapshot year. Sites that refuse automated checks (Cloudflare/Quora/Stack Overflow, archive.org rate limits) are verified by other legitimate means — the Stack Exchange API, the Wayback availability API, or opening the page in a real browser without interacting with any bot challenge — and recorded in `planning/link-check-manual.json`, which overrides `link-check.json` and survives re-runs. Links that could not be verified either way stay labelled "could not verify". Dead links cited only by supplementary content are replaced with working sources or confirmed snapshots in the supplementary Markdown itself.

### D-024 — Site on Vercel, sync API stays on Cloudflare behind a same-origin proxy
Owner's choice (2026-12-11). `vercel.json` proxies `/api/*` to the existing Cloudflare Pages Functions + D1 deployment, so no backend change, no new database and no data migration were needed, and cookies/CSRF stay same-origin. Alternatives considered: Vercel without sync (simplest, loses accounts) and porting the API to Vercel Functions with a new hosted database (more work, re-registration). Known trade-off: login rate-limiting sees Vercel's egress addresses (see `planning/sync.md`).


### D-025 — Primer README moved to PRIMER.md
Owner approved (2026-12-11): the repository root README now describes The Design Desk website; the primer's original README.md was moved with `git mv` to `PRIMER.md` (content unchanged, history kept). The pipeline reads `PRIMER.md` and treats links to `README.md` (translations, GitHub URLs) as pointing to it. Coverage unchanged: 376/376 sections.

### D-026 — Navigation: route-level lazy loading, prefetching, self-healing chunks
Reported problem: clicking a link changed the URL but the old page stayed until a refresh. Cause: pages were `React.lazy` components rendered inside a transition, so React kept the old page (no feedback) while the code loaded, and after a deploy an open tab requested chunk files that no longer existed. Changes:
- Pages use React Router's route `lazy`: the router loads a page's code *before* committing, so URL and page change together; `useNavigation()` drives a slim progress bar (shown after 120 ms).
- Code (and lesson/problem/document content) is prefetched on hover/focus/touch; all page code is prefetched in idle time after the first page settles.
- Chunk-load failures (code or content) trigger one automatic reload (guarded to once per minute); otherwise a friendly "couldn't load — Try again" message. Vite's `vite:preloadError` is handled the same way.
- No build timestamp in files that ship to the browser, so chunk names only change when their content changes (a no-op rebuild renamed 87 of 253 chunks before, 0 after).
- Code-split widgets (tools, search dialog) are preloaded and rendered without Suspense: React keeps a Suspense fallback visible for ≥300 ms, which made 10 ms loads feel slow.
- `useAsync` returns already-loaded data synchronously (no loading flash on revisits) and never shows the previous page's data; combined loads use one cached promise (`loadAll`).
- `ScrollRestoration`: new pages start at the top, Back/Forward restore the previous position.


### D-027 — Low-level design from awesome-low-level-design; the site becomes GPL-3.0
Owner request (2026-12-14): add low-level design using https://github.com/ashishps1/awesome-low-level-design (GPL-3.0, Ashish Pratap Singh and contributors). Owner decisions: include the content and release The Design Desk under GPL-3.0 ("Include it, app goes GPL"), and use the Python code only.
- **Vendored, unmodified:** the subset the site uses is copied byte-for-byte from upstream commit `965c735` into `sources/awesome-low-level-design/` (README, LICENSE, `images/`, `problems/*.md`, `class-diagrams/*.png`, `solutions/python/**/*.py`, `design-patterns/python/**`, `oop/python/**`). `sources/README.md` records the commit, subset and update procedure. Files under `sources/` are never edited (same rule as the primer); upstream defects are shown as they are and explained.
- **Licensing:** `web/LICENSE` (GPL-3.0), `web/package.json` `"license": "GPL-3.0-only"`, and a root `LICENSING.md` that says which license covers which part. The primer's text keeps CC BY 4.0. Every LLD page credits the source and links to the file at the pinned commit; the footer and About page credit both repositories and state that neither author endorses the site.
- **Curriculum:** the OOD module is renamed "Low-Level Design (OOD)" (id unchanged) and gains 65 items discovered from the vendored files (`web/curriculum/lld.mjs`): 9 OOP lessons, the patterns index, 22 pattern pages and 33 problems in upstream's easy/medium/hard groups. New "Low-Level Design" path; the problems join the interview and problem-practice paths. Item ids are `lld-*` and permanent.
- **Pattern pages** pair a supplementary note written for this site (`web/supplementary/lld-patterns/*.md`, labelled, with sources) with the upstream example code. 13 examples have problems the note describes; the page shows a "known issues" box (no code: Visitor; does not run as published: Flyweight, Iterator, Mediator, Observer, Singleton; runs with flaws: Builder, Chain of Responsibility, Command, Composite, Memento, State, Template Method). The code is not fixed.
- **Links:** links into vendored files go to their pages on this site; links into parts that are not vendored (other languages) go to GitHub at the pinned commit and are not listed in the resource library.
- **Metrics stay separate:** primer coverage and statistics exclude the vendored source (primer 376/376 sections; LLD 508/508 reported in its own section of the coverage report). LLD diagrams are kept out of the primer's Revision diagram library, glossary and comparison tables.
- **One upstream reference is broken:** `problems/traffic-signal.md` points to a class diagram that does not exist upstream. The similarly named diagram shows a different design, so nothing is substituted; the page says the diagram is missing upstream and validation accepts only this documented case.

### D-028 — Corrected versions of the flawed design-pattern examples
Owner request (2026-12-14): "fix the broken pattern examples with your own versions". The upstream files stay unmodified (AGENTS rule 10); each of the 13 flagged patterns gets one self-contained file written for this site, `web/supplementary/lld-patterns/<pattern>.py`, shown on the pattern page after the upstream code under "Corrected version" with the Supplementary label (Visitor, which has no upstream code, shows it as "Example code"). Each file keeps upstream's scenario and class names where they were not the bug, lists its fixes in a "What changed:" docstring section (the page shows that list), and ends with a `__main__` block of assertions that prove each fix; `npm run check-supplementary` runs every file with `python -I`. The files are derived from GPL-3.0 code and are GPL-3.0. Follow-up (same day, owner request): the 13 notes' "How the example works" sections now walk through the corrected file, with a short "The upstream example" subsection explaining the unmodified code shown above it; every code name they mention exists in the corrected file, and Python claims cite docs.python.org. The format is documented in `web/supplementary/AUTHORING.md` (section E).

### D-029 — Topic map from awesome-system-design-resources, in-depth topic lessons
Owner request (2026-12-14): integrate https://github.com/ashishps1/awesome-system-design-resources (GPL-3.0, Ashish Pratap Singh), "detailed explanation of important topics and better structure", "everything at one place".
- **What the repository is:** a curated README of about 150 links (most to algomaster.io articles), two images and 22 small reference implementations (11 Python, 11 Java). It contains no written notes; the detailed explanations the owner saw are algomaster.io articles.
- **Not copied:** the owner then asked to use algomaster.io's article text. Declined. Those articles are the author's copyrighted course material on a commercial site, and the repository's GPL covers only the repository's own files. Paraphrasing them closely would have the same problem. The site links to them as further reading and never reproduces them; writers of the new lessons were told not to open them.
- **Vendored, unmodified:** `sources/awesome-system-design-resources/` holds README, LICENSE, `diagrams/` and `implementations/python/**` from commit `a2b0517` (the Java copies are not vendored; Python only, as in D-027). `sources/README.md` records the commit, subset and known upstream defects.
- **Topic map (`/topics`, nav "Topics"):** generated from the README by the pipeline. Every one of its 141 links is mapped in `web/curriculum/asdr.mjs` `TOPICS` to the lessons, worked problems and paper notes that teach it here (122 mapped; the rest are resource lists or interview prompts with no worked solution here). The build fails if a README link is unmapped or maps to an unknown item. The README itself is rendered unmodified on `/docs/awesome-system-design-resources`.
- **In-depth topic lessons:** 17 new supplementary lessons (`web/supplementary/topics/`, about 2,300–2,700 words each, with checks, takeaways, diagrams and 68 flashcards) fill every concept on the map that only had a concise primer treatment: networking (OSI/IP/TCP/UDP), HTTP and HTTPS, DNS, load-balancing algorithms and proxies, CDNs, scaling, transactions and isolation, replication, partitioning, distributed caching, messaging and CDC, API gateways/GraphQL/webhooks, heartbeats/discovery/gossip, distributed locks, reliability and failover, architectural styles, and design trade-offs. Each is placed right after the primer section it deepens; prerequisites that come later in the curriculum are listed as `related` instead.
- **"Go deeper":** a primer lesson mapped to the same topic as an in-depth lesson links to it at the top of the page (derived from the topic map).
- **Reference implementations:** the 11 Python files are shown, unmodified, under Rate Limiting, Load Balancing Algorithms and Consistent Hashing, each with a note. Three have real bugs: the sliding window counter keeps a stale count after idle gaps; the leaky bucket drains slower than its rate; least response time can starve a server. They get corrected, self-testing versions in `web/supplementary/asdr-code/` (same format as D-028). Upstream code is never run.
- **Metrics and licensing:** primer and LLD metrics are unchanged; coverage reports the topic map separately (`coverage.asdr`). The source is GPL-3.0 like the site; footer, About, LICENSING.md and every page that shows its files credit it and state it does not endorse the site.
- **Search:** results now show at most two sections of one item before other items get a turn. Without this, the long new lessons filled the whole result list (e.g. "database replication" returned ten sections of one lesson).

### D-030 — Two separate tracks: System Design and Low-Level Design
Owner request (2026-12-14): "make the course more structured with the addition of the new additions. keep LLD and SD separate don't mix them. keep them two separate roadmap!"
- **Tracks:** every module and item has a `track`, `system-design` or `lld` (`web/curriculum/tracks.mjs`, run after all content is merged). The two tracks share nothing structural: separate modules (numbered within each track), separate roadmaps (`/roadmap` and `/roadmap/lld`), separate learning paths, separate sidebars, and an active path remembered per track (`activePath`, new `activeLldPath`; an old LLD choice moves to the LLD slot on load). Progress itself stays keyed by item id, so nothing is lost.
- **LLD structure:** the single 85-item "Low-Level Design (OOD)" module became three modules:
  - **LLD Foundations:** how LLD interviews work, OOD fundamentals, OOP building blocks and the patterns overview. It keeps id and slug `object-oriented-design`, so lesson URLs are unchanged.
  - **Design Patterns:** grouped into creational, structural and behavioral.
  - **LLD Interview Problems:** primer OOD problems, classic problems written for this site, then easy/medium/hard.
  Pattern and problem URLs (`/ood/…`) are unchanged.
- **LLD paths:** "Complete Low-Level Design", plus a new "LLD Interview Essentials" (foundations, the ten most-used patterns, a ladder of problems).
- **System Design structure:** System Design paths no longer contain any LLD or OOD item. The "Complete" path is now "every System Design item" rather than every item. Worked problems are grouped as primer problems, then supplementary problems by difficulty (beginner, intermediate, advanced).
- **UI:**
  - Nav says "System Design" (was "Learn") and "LLD", and highlights by track: LLD lessons under `/learn/` light up LLD.
  - Home shows two track cards. Learn is System Design only. The LLD hub (`/ood`) shows the LLD modules, its roadmap and continue button.
  - Paths, Dashboard, Planner, Flashcards and Resources list each track separately.
  - Module pages link prev/next only within their track.
- **Topic map:** it is System Design only. The build fails if a topic maps to an LLD item. "Design Parking Garage" and "Design Vending Machine" now map to new system design problems instead of the LLD class-design problems, and the LLD items under Digital Wallet and Food Delivery were dropped.

### D-031 — Worked solutions for the uncovered interview problems
Owner request (2026-12-14): "add worked solutions for the uncovered interview problems". Nine new worked problems (`web/supplementary/problems/`, section A format, 2,800–3,000 words of prose each, original writing; no YouTube or algomaster.io material was used):
- the 7 topic-map problems that had no lesson: Spotify (music streaming), Tinder (dating app), Reddit (social news site), Shopify (multi-tenant e-commerce), online code editor/runner, Zoom (video conferencing) and code deployment;
- system design versions of the two prompts that had been mapped to LLD class-design problems: a parking garage reservation system and a vending machine fleet management system.
The topic map now teaches 129 of its 141 links. Each problem was independently reviewed (TEST_REPORT §15).

### D-032 — Dedicated worked problems for prompts covered only by related material
Owner request (2026-12-15): "Write the related problems". Fifteen interview prompts on the topic map were answered only by a related problem or by a lesson. Each now has its own worked problem (`web/supplementary/problems/`, section A format, original writing):
- Previously answered by a related problem: Instagram (`photo-sharing`), Facebook's ranked feed (`news-feed`), Google Search (`web-search-engine`), an Amazon-style marketplace (`ecommerce-marketplace`), flight booking, DoorDash (`food-delivery`), UPI (`upi-payments`) and digital wallets.
- Previously taught only by a lesson: Google Maps (`maps-navigation`), CDN (`content-delivery-network`), load balancer, distributed cache (`distributed-cache-service`), authentication/SSO (`authentication-service`), S3 (`object-storage-service`) and a distributed lock service.
The topic map lists the dedicated problem first and keeps the related problem or lesson after it. Each problem links to its related material for shared building blocks rather than repeating it. All 15 were independently reviewed (TEST_REPORT §16).
