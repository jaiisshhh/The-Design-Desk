# Test Report

_Run on 2026-12-11, Windows 10, Node 26.14, built-in browser pane (Chromium) via the Claude desktop app._

## 1. Automated tests — `npm test` (Vitest): **76 passed, 0 failed** (48 before Phase 2c)

| Suite | Tests | Covers |
|---|---|---|
| `tests/progress.test.js` | 17 | ProgressRepository: complete/incomplete, immutable snapshots, bookmarks, study time per item/day and session joining, reading position independent of completion, notes, export/import (merge keeps max study time; replace), interview practice; schema repair of malformed data, v0→v1 migration, id aliases; LocalStorageAdapter corrupt-JSON quarantine and round-trip; StudyTimer counting, pause on hidden tab, pause on inactivity, cross-tab lease, manual pause/resume, clock-jump protection. |
| `tests/services.test.js` | 14 | SM-2 scheduling; planner prerequisite ordering, budget, revision days, partial coverage with prerequisites kept, completed items skipped; scope progress and recommendations; duration formatting; calculators reproduce the primer's availability table (99.9% → 8h 45m 57s/yr, 86.4 s/day), sequence/parallel availability (99.8%, 99.9999%), capacity math, the 2.5 M s/month shortcut (4 and 40 req/s for Pastebin), decimal vs binary units. |
| `tests/supplementary.test.js` | 10 | 22 supplementary lessons flagged and sourced from `web/supplementary`; coverage metrics exclude them; no broken links; every prerequisite precedes its dependent in curriculum order (caught and fixed two ordering bugs); Beyond-the-Primer path; fixed-window boundary burst, sliding log, sliding counter, token bucket, leaky bucket; Bloom sizing (9.59 bits/item, k = 7 at 1%). |
| `tests/search.test.js` | 7 | Relevance on the real index: "database replication" → replication lessons, "cache-aside", "CAP", "url shortener" → Pastebin, "lb" → load balancer, typo "shardng", OOD and flashcard indexing. |

## 2. Content verification — `npm run validate`: **0 blocking problems**

- 376/376 source sections mapped; 139/139 repository files classified.
- 0 broken internal links (README anchors, relative links, absolute GitHub links to the primer, solution cross-links).
- 59/61 images served locally; 2 remote-only by design (documented).
- 41/41 downloadable originals copied.
- Warning (expected, handled): 5 OOD `.py` files differ from their notebook cells — both versions are shown.

A bug found and fixed during validation: GitHub-style unquoted `href` attributes (`<a href=http://…>1</a>`) were mis-parsed into links ending in `>1` (11 broken links). Fixed by normalizing attribute quoting before parsing (DECISIONS D-011).

## 3. Build

- `npm run build` (content → validate → vite build): **passes**.
- `vite preview` smoke test: `/`, `/learn/caching/cache-aside`, `/interview/pastebin/practice`, an unknown route → 200 `index.html` (SPA fallback); a diagram PNG and an `.apkg` download → 200.
- No absolute filesystem paths in the bundle (grep of `dist/assets/*.js`).
- Largest lazy chunks: flashcards (1.0 MB / 116 KB gzip, loaded only on the flashcards/revision pages), search documents (384 KB / 82 KB gzip, loaded on first search). Initial JS: app 279 KB + React 315 KB (≈153 KB gzip).

## 4. Browser testing (built-in browser pane, dev server)

### Route smoke test — all 38 routes rendered with **zero console errors**
`/`, `/roadmap`, `/paths`, `/paths/interview`, `/learn`, `/learn/caching`, a lesson, `/interview`, a solution, a practice page, `/ood`, two OOD pages (incl. "try first"), `/resources`, `/revision`, `/flashcards`, `/bookmarks`, `/dashboard`, `/toolkit` and all 11 tools, `/planner`, `/settings`, `/about`, `/docs/readme-ja`, `/docs/contributing-guidelines`, `/dev/coverage`, and an unknown route (404 page).

### Functional checks (performed)
| Feature | Result |
|---|---|
| Lesson rendering (headings, lists, tables, code with line numbers/copy, figures with captions, source sections) | Pass |
| Deep link to a section (`#cache-aside`, solution use-case anchors) | Pass |
| Mark complete → sidebar, module counter and toast update; Undo | Pass |
| Bookmark toggle | Pass |
| Persistence after reload: completion, bookmark, study seconds, daily total, sessions, last visited | Pass |
| Study timer counts while active and resumes from stored total after reload | Pass |
| Search (Ctrl+K), results with type, module, snippet, difficulty; keyboard navigation | Pass (ranking issue found and fixed: "replication" fuzzy-matched "application") |
| Flashcards: reveal, grade "Good" → interval 1 day stored, next card shown | Pass |
| Planner: 14-day interview preset → 100% coverage, practice and revision days | Pass |
| Practice mode: calculations hidden, use-case checklist, hints, notes | Pass |
| All 61 gallery images load (including 2 remote) — no fallbacks triggered | Pass |
| Load balancer simulator runs and updates | Pass |

### Responsive & theme checks (performed)
| Width | Checked | Result |
|---|---|---|
| 375 px (mobile) | lesson page, HTTP verb table, roadmap | Pass after fix: top bar overflowed (theme button clipped) — brand text hidden ≤480 px, search becomes an icon. Table scrolls horizontally; roadmap switches to stage list; curriculum opens in a drawer. |
| 768 px (tablet) | home page, light theme | Pass |
| ~1000 px | home, lesson, roadmap graph, practice page (dark theme) | Pass |
| 1440 px | lesson with code and diagram, light theme, 3-column layout with scroll-spy TOC | Pass |

### Not performed (honest gaps)
- 430 px, 1024 px and 1920 px were not individually screenshotted (layouts are fluid between the tested breakpoints).
- Real browser restart (only page reloads were tested; localStorage survives restarts by design).
- Multi-tab timer behaviour in a real second tab (covered by unit tests with a simulated lease only).
- Progress export/import through the file picker in the browser (logic covered by unit tests).
- Cross-browser testing (Firefox/Safari), screen-reader testing, and automated accessibility audits (axe/Lighthouse) were not run.
- External link availability: checked on 2026-12-11 with `npm run check-links` (see section 6).

## 5. Supplementary lessons (Phase 2b)

- `npm run validate`: 0 problems; all `supp:`, `primer:` and README-anchor links in the 22 lessons resolve.
- Route smoke test (34 routes: every supplementary lesson, both new modules, the new path, both new tools, roadmap, resources filtered to supplementary, revision, about, home, learn, dashboard): all rendered, every supplementary lesson and module shows the supplementary banner, **0 console errors**.
- Visual check: Consistent Hashing lesson (badge, source note, banner, sidebar markers); rate limiter simulator with a 25-request burst (token bucket absorbs more of the burst than the window algorithms, as the lesson states).
- `npm run build`: passes.
- Not performed: expert review of the new lesson text; external link checks for the new citations.

## 6. Practice features and content expansion (Phase 2c)

- `npm run check-supplementary`: 112 files, **no issues**; every supplementary `.py` solution (9 OOD problems) runs its assertion block under `python -I`.
- `npm run content`: 140 items (100 lessons, 25 SD problems, 15 OOD); `npm run validate`: sections 376/376, files 139, **0 problems**.
- `npm test`: 73 passed. New `tests/practice.test.js` (13): schema fields, highlights/pins/boards in the repository, merge-import of the new fields, review queue (lesson gating, first review a day after completion, SRS rescheduling), weak areas, mock rubric/score, weekly goals (Monday week), estimation parsing/tolerance. `tests/supplementary.test.js` extended to the 61 supplementary items, the deck, glossary and estimation bank.
- `npm run build`: passes; `dist/offline-manifest.json` lists 316 files (24.1 MB).
- Route smoke test (dev server): **79 routes** — all 61 supplementary items (35 lessons, 17 problems, 9 OOD) plus Practice, Review, Mock, Estimation, Notebook, Cheat sheet, Drawing board, Dashboard, Revision, Interview, OOD, Paper Notes module, module print view, Settings, Flashcards, Resources (incl. `?status=problem`) and Home — all rendered with a heading and **0 console errors**.
- Functional checks (performed): text selection → Highlight toolbar → CSS highlight + stored + side panel; drawing board palette/add/save; mock interview start (phase timer, board, follow-ups); all new pages render (Practice, Review, Mock, Estimation, Notebook, Cheat sheet, Board, Print module).
- **Offline (production preview):** "Download for offline use" cached 316 files; with the preview server stopped, an unvisited lesson (Spanner paper notes, with its diagram) loaded fully. First attempt failed — module scripts are requested with an `Origin` header and the server answers `Vary: Origin`, so cached copies never matched; fixed with `ignoreVary` in `sw.js`.
- **Link check** (`npm run check-links`, 542 URLs): 435 OK, 42 redirected, 51 blocked automated checks (mostly HTTP 403/429, e.g. rfc-editor.org rate limits), 8 not found, 5 unreachable, 1 other. One dead supplementary citation (LinkedIn "The Log") now points to its web.archive.org snapshot; primer links are never edited.
- Fixed during testing: sidecar discovery was never invoked (no new items appeared); supplementary download sizes resolved against the wrong root (build crash); checker rejected single-word ids; read-only diagrams too small to read (now cropped and enlarged); header nav clipped at ~1000 px; duplicate React key on OOD method lists; "Supplementary lesson" banner on problems.
- Not performed: expert review of the new content; running the Redis Lua script in the API rate limiter problem (no Redis available); read-aloud audio (needs speech voices; only the control was rendered); printing to a real printer/PDF dialog.

## 7. Content review, link verification and reading times (2026-12-11, owner request)

**Content review.** Six independent technical reviews covered all 61 supplementary items and the data banks (each reviewer owned a disjoint set of files, checked facts against primary sources, recomputed every estimate, ran every Python snippet/solution and fixed problems in place). Highlights of what was wrong and is now fixed:
- *Topic lessons:* PostgreSQL described as storing tables as B-trees (it uses a heap); isolation-level table (read uncommitted prevents dirty writes; write skew/phantoms under read committed); "global top-k is always among local top-k" (only when each item lives on one shard); Pastebin ID generation misattributed; S3 strong consistency scope (objects, not bucket configuration); Lambda pricing (requests + GB-seconds, not per invocation); Kubernetes requests vs limits; a percentile example where p99 would not actually show the outlier; geohash neighbour-search conditions; JWT verification (RS256/ES256 vs HS256).
- *Worked problems:* payments (incomplete idempotent retry states, double payouts, over-refunds, webhook dedup not transactional, impossible "one shard per journal entry"); key-value store (27 nodes needed to survive losing a zone, not 24); leaderboard (idempotency marker not atomic with the score); job scheduler (duplicate wheel entries, misfire handling); hotel reservation (off-by-one overbooking formula, double release on retried cancel); chat (non-atomic fan-out, unfenced sequence ownership, inbox pointer could not locate messages); file sync (block-hash access control, GC race, moves not journalled); ride-hailing (accepted offers never assigned the driver); ticket booking (duplicate webhook could refund a valid booking); notification backoff never reached its cap; typeahead prefix count.
- *OOD solutions:* real bugs in 6 of 9 `.py` files (sliding-window counter float comparison let through 2× the limit; hold queue gave two copies to one member; ATM wrong-PIN counter reset by re-inserting the card; async logger could hang `flush()`; negative split shares; deadlock on self-transfer in the concurrency lesson) — each fixed with a new assertion; LSP and DIP restated precisely; GIL/free-threading facts updated.
- *Paper notes / data:* Spanner commit wait (≥ 2ε̄), zones per data centre and 2PC flow diagram; Bigtable Bloom filters per locality group; GFS master recovery; Cassandra paper vs Apache Cassandra behaviour; Kafka citation moved to the Microsoft Research copy; url-to-page TLS revocation, ALPN/HTTP/3 discovery and RTT claims; interview-strategy rubric aligned with the app's mock-interview rubric (the app rubric now also mentions failure handling); 7 flashcards and 2 glossary entries corrected. All 25 estimation answers recomputed and correct.
- After the review: `check-supplementary` clean (112 files), all 9 OOD solutions pass under `python -I`, `validate` 0 problems, 75 tests pass, build passes.

**Links.** `check-links.mjs` was rewritten to be polite and accurate (one request at a time per host, longer gaps for rate-limited hosts, Retry-After handling, browser-like retry on 403, Wayback lookups for dead links). Sites that refuse automated checks were verified legitimately: 11 Stack Exchange links via the official Stack Exchange API (all exist; 5 closed), 12 Wayback snapshots via the availability API or a single direct request, and a handful of pages opened in a real browser (no bot challenge was interacted with; Cloudflare-challenged, refused or unapproved sites were left unverified). Result for 570 resources: **501 OK, 41 redirected, 16 dead or moved** (all primer links; every one has an archived copy shown next to it in lessons and on the Resources page), **12 could not be verified** (Quora ×7, Sitepoint, wildbunny, aiddroid, the old Netflix and Twitter engineering blog home pages). Reviewers also replaced or confirmed every external source in the supplementary files.

**Reading times.** Re-tuned to overestimate (D-007): 130 wpm, 8 code lines/min, 75/180 s per diagram, 10 s per table row, ×1.15 margin, always rounded up; study time = reading × 2. Every estimate grew ×1.5–3 (median ×2); total reading ≈ 37 h (was ≈ 19 h), total study ≈ 89 h (was ≈ 55 h).

## 8. Robustness check of the live site (2026-12-12)

Site: https://the-design-desk-sd.vercel.app (Vercel; `/api` proxied to the Cloudflare sync backend).

**Serving.** All 366 files the app can request (the 316 in `offline-manifest.json` plus the downloadable originals) return 200 with correct content types; text assets are Brotli-compressed; hashed assets are cached for a year, the service worker and manifests are `no-cache`, `/api` is `no-store`; security headers present. `/api/me` → 401 through the proxy.

**Every page.** 255 routes (all 140 items, practice modes of all 25 problems, 17 module pages and their print views, 6 paths, 13 documents, every app page, all 14 tools, an unknown URL) rendered in the live app with a heading and no console errors. The unknown URL shows the app's own "page does not exist" page.

**Features (live, real browser).** Bookmark, knowledge check, notes, highlighting, mark complete, search (4 queries, relevant results), theme toggle, flashcard grading, estimation answer (correctly graded "not within tolerance"), drawing board, mock interview start, daily review, dashboard and notebook — each verified by reading the saved progress. All test data was removed afterwards.

**Sync end to end (local backend, throwaway accounts).** Two simulated devices: register, duplicate username → 409, wrong password → 401, save on A → pull on B, save on B, stale save on A → 409 with the server copy (no silent overwrite), anonymous read → 401, logout invalidates only that device, 1.6 MB document → 413, 10 failed logins → 429 with Retry-After 900. Through the real Account page: create account, complete a lesson + bookmark, automatic push, sign out, wipe local data, sign in → progress restored. Test accounts deleted afterwards. *Found:* the local test database had never been migrated (every call → 500); fixed with `wrangler d1 migrations apply --local` — local-environment only, production applies migrations on deploy. *Not tested on the live site:* creating an account (would write to the production database).

**Phones (375 px).** All 254 pages checked for horizontal overflow. Fixed: comparison tables stretching cards (grid items now shrink), long URLs/file paths/method lists (now wrap), screen-reader-only labels escaping table scroll boxes (scroll boxes are now positioned), path headers and progress summaries (now wrap), long "Start: …" / "Next: …" buttons (now wrap on phones), the load-balancer option buttons (now wrap). Result: **0 pages overflow**.

**Accessibility (axe-core 4.14, 24 pages × light and dark themes).** Before: colour contrast (`--faint` 2.4–3.7:1 in both themes, light `--muted` and syntax colours slightly under 4.5:1, a badge at 1.7:1), links in text distinguishable by colour only, accessible names not matching visible text (search button, roadmap nodes, flashcard), keyboard-inaccessible scrollable diagrams/board/OOD table, invalid `aria-controls`, an unlabeled select, `aria-label` on a plain div, duplicate region names, empty table headers, a skipped heading level, and no `<main>` landmark on most pages. After the fixes: **0 violations** in both themes. (Measured with CSS transitions disabled; the hidden browser pane pauses transitions, which otherwise produces false contrast readings mid-theme-switch.)

**Performance.** First contentful paint 0.37 s and largest contentful paint 1.6 s on a repeat visit (served from the offline cache). Cumulative layout shift was **0.69 ("poor")**; causes: footers visible while content loaded, the "On this page" button appearing late, diagrams without reserved space, scrollbar appearance. After fixes: **0** on lesson and problem pages. The catalog no longer ships the unused `sourceSections` field: main bundle 638 → 347 KB (118 → 90 KB gzip).

**Small fixes found along the way.** Prerequisite tooltips showed internal ids instead of titles; the sync indicator said "Synced just now" while changes were still waiting (new "Changes waiting to sync" state + unit test).

**Not covered.** Real iOS/Android devices and Safari/Firefox (Chromium only); screen-reader walkthrough (automated audit only); load testing of the sync backend.

## 9. Smoothness and navigation pass (2026-12-14)

**Reported bug reproduced on the live site:** after clicking a nav link the URL changed immediately but the previous page stayed visible for 17–409 ms (seconds on slow networks; indefinitely after a deploy). Fixed (D-026): URL and page now change together, with a progress bar during loading. Verified: after a click the old page is visible only for the few milliseconds React takes to render.

**Measured on a production build (local preview):**
| | Before | After |
|---|---|---|
| Tool pages (e.g. drawing board, simulators) | 326 ms (React's 300 ms minimum spinner) | 15–25 ms |
| Translated README pages | one 911 ms freeze | progressive rendering, longest task 105 ms |
| First lesson visit (cache-aside) | 190 ms, 153 ms freeze | 77 ms, no freeze |
| Home | 120 ms | 20 ms |
| First search (Ctrl+K) | 195 ms freeze while indexing | no freeze (indexed in chunks, warmed on hover) |
| Dashboard / Revision card data | full 1.24 MB deck | 13 KB index |
| Chunk names changed by a no-op rebuild | 87 / 253 | 0 / 253 |

**Bugs found and fixed along the way:**
- Estimation page stuck on "Loading…" forever when its data had been loaded by another component first (race in the new data hook) — fixed and re-tested across six page sequences.
- Pages that spun forever or went blank when content failed to load (Revision, Review, OOD problems, documents, estimation, flashcards, resources, module print, calculators) now show "We couldn't load … — Try again"; lessons/problems no longer show raw error text.
- Scrolling re-rendered the whole lesson page (including the 140-item sidebar) on every scroll event; the reading-progress bar and "Read N%" are now isolated components, scroll handlers run at most once per frame, and the bar uses a GPU transform.
- Back/Forward always jumped to the top; positions are now restored.
- Flashcards subtitle omitted the supplementary deck.

**Self-healing after deploys (simulated):** a missing lesson content chunk triggered exactly one automatic reload, the loop guard held, and the page ended on the friendly error (the file was still missing); with the file restored it loads. A missing page-code chunk was never even requested — idle prefetching had already loaded it.

**Sweeps:** 256 routes in the development build with React warnings captured: **0 warnings, 0 errors**. Unit tests: 76 passed. Validate: 0 problems.

**Live site after deploy (https://the-design-desk-sd.vercel.app):** URL and page change together on every tested nav link (0 samples of a new URL over the old page on 4 of 5, one 5 ms sample on the fifth), progress bar shown while code loads; with code prefetched, navigations take 22–48 ms on all 8 main sections; a fresh lesson load paints at 0.55 s (0.26 s of it network) with layout shift 0. Test data removed afterwards.


## 10. Low-level design section (2026-12-14)

**Pipeline:** `npm run content` and `npm run validate`: 0 problems; primer sections 376/376, awesome-low-level-design sections 508/508, all 764 repository files classified (every vendored file is presented on a page, downloadable, or a package marker). `npm run check-supplementary` passes (134 files, including the 22 pattern notes). `npm run build` succeeds. The main-bundle catalog stays at 407 KB (LLD file paths and downloads are kept out of it).

**Unit tests:** 84 passed (8 new in `tests/lld.test.js`: item counts and licensing, pinned-commit links, every problem has requirements, code and a class diagram, the one missing-upstream diagram, pattern notes and known issues, coverage of every LLD section and file, primer metrics unaffected, paths and prerequisite order).

**Browser (development build):**
- All 65 LLD pages render (problems, patterns, OOP lessons, patterns index) with no console errors; the upstream README renders as a document with its two images and 33 links to the problem pages.
- Accessibility (axe-core): 0 violations on `/ood`, two LLD problems, three pattern pages (including Visitor with no code), an OOP lesson, the patterns index, the upstream README and `/about`. Fixed during testing: skipped heading levels on LLD problem pages (upstream h4 links under an h2) and a missing page heading on the README document.
- Phone width (375 px): no page-level horizontal overflow on `/ood`, problem and pattern pages, the README and `/about`. Fixed: long file paths pushed the code block's Download button out of view (the header now wraps).
- Navigation: opening a problem from the scrolled list starts at the top; Back returns to the previous position.

**Not tested:** the LLD Python code is not executed (upstream ships no tests; known defects are documented from reading the code); no human review of the 22 pattern notes beyond the source checks done while writing them.

## 11. Corrected design-pattern examples (2026-12-14)

- 13 corrected files (`web/supplementary/lld-patterns/*.py`, 128–291 lines each): every file exits 0 under `python -I`; each ends with assertions that prove its fixes (for example: memento undo reaches the empty document; command undo twice reverses two different commands; state charges each purchase exactly once and every cent inserted is sold or returned; singleton's thread-safe variants create one instance under 32 threads released by a barrier; iterator works with `for`, `iter()`/`next()`, `list()` and `zip()`; flyweight glyphs are shared objects). `npm run check-supplementary`: 147 files, no issues. No upstream file was run or changed (`git status sources/` empty).
- Pipeline: validate 0 problems; 85 unit tests pass (new: every flagged pattern has a corrected version with a "What changed" list and a download, kept apart from the upstream files).
- Browser (development build): the corrected section renders after the upstream code with its "What changed" list and download; the Visitor page shows the new example as "Example code"; `/ood` labels the 13 patterns "Corrected version" / "Example written for this site"; axe: 0 violations on `/ood`, Memento and Visitor.
- Notes follow-up: the 13 rewritten notes pass `check-supplementary`; a script confirmed every class/method name in their walkthroughs exists in the corrected file; all 64 URLs cited by the pattern notes return OK in `npm run check-links` (run on those URLs only); axe 0 violations on Command, Singleton, Template Method and Visitor.

## 12. Independent review of the LLD pattern work (2026-12-14, owner request)

- A separate reviewer read all 22 upstream pattern folders, the 22 notes and the 13 corrected files. It did not run upstream code; it did run the corrected files and small probes. It confirmed every "broken" and "flawed" claim in `KNOWN_ISSUES` and found the corrected code and its "What changed" lists accurate.
- 12 findings, all fixed:
  - One wrong statement: Singleton's upstream demo prints the two constructor messages before failing, rather than failing "before printing anything".
  - One behaviour fix: the corrected `PlaylistIterator` now stays exhausted after `StopIteration`, even if songs are added later, as the iterator protocol requires. A new assert covers this.
  - Two upstream documentation defects are now pointed out: the patterns index swaps Adapter and Abstract Factory, and the adapter README disagrees with its code.
  - Builder: its body-for-POST/PUT rule is labelled as the example's own choice (HTTP allows empty bodies), the query-parameter wording is corrected, and a comment notes that the frozen dataclass is not hashable.
  - Chain of Responsibility: its "rate limit" is now described as a lifetime quota.
  - Template Method: the upstream exporters do print the report; what is missing is the saved file.
  - Composite: "recursed forever" now says Python raises `RecursionError`.
  - Facade: the `time.sleep` list is corrected.
  - `sources/README.md` now lists every known upstream defect.
- After the fixes: `check-supplementary` OK, and every corrected file passes under `python -I`.

## 13. Topic map and in-depth lessons (2026-12-14, D-029)

- **Vendoring:** 26 upstream files were copied and their git blob hashes compared with upstream commit `a2b0517`: 0 mismatches. The Java folder was then removed, leaving 15 vendored files. Nothing under `sources/` was run.
- **Pipeline:**
  - The README parses into 17 groups and 141 links, and all are mapped. A README with CRLF line endings first parsed as a single link; this was fixed and is covered by a test that counts the README's list links.
  - validate: 0 problems; primer 376/376 and LLD 508/508 unchanged; all 779 repository files classified.
- **Content:** 17 topic lessons (about 2,300–2,700 words each; reading estimates 24–39 min) and 68 flashcards.
  - `check-supplementary`: 187 files, no issues. This covers headings, sidecars, diagram JSON and link targets.
  - The 3 corrected implementations pass under `python -I`. Their asserts use an injected clock and cover each bug: the counter after an idle gap, the leaky bucket's fractional leak, and starvation in least response time.
- **Link check:** the 268 URLs not checked before (lesson sources plus the topic map's links) were run through `npm run check-links`.
  - 253 OK and 4 redirected.
  - 7 blocked: Medium and Cloudflare refuse automated requests.
  - 2 ZooKeeper doc URLs returned 404. They were replaced with the pinned 3.9.3 docs, which return OK.
  - 2 upstream links are dead: AlgoMaster "Vertical vs Horizontal Scaling" (404) and one Medium API-design post (unreachable). The topic map marks both and links an archived copy.
- **Unit tests:** 90 pass. They include 5 new topic-map tests:
  - every link is mapped to existing items;
  - every concept topic is taught here;
  - there are 17 lessons with checks;
  - "Go deeper" only links primer to supplementary lessons;
  - all 11 implementations are shown, with fixes for the 3 buggy ones.

  Two search behaviours were also checked:
  - **Per-item cap:** search now shows at most two sections of one item before other items get a turn. Without it, the query "database replication" returned 10 sections of one new lesson.
  - **Prerequisite order:** some prerequisites appear later in curriculum order. These moved to `related` so that the rule "prerequisites come first" holds.
- **Browser (dev build):**
  - All 17 lessons render with the right titles, tables and diagrams.
  - The topic map renders 141 rows with progress, filter and group jump links. At 375 px there is no horizontal overflow, the jump row scrolls, and `#group` links scroll into place.
  - DNS shows its "Go deeper" box.
  - Rate Limiting shows its 5 implementations, with notes and corrected versions.
  - axe found 0 violations on `/topics`, DNS in Depth, Rate Limiting, the DNS primer lesson and the upstream README page.
  - The production build passes.

## 14. Independent review of the 17 topic lessons (2026-12-14, owner request)

**Method.**
- Five reviewers, each given 3–4 lessons, worked independently. They did not see the writers' reports.
- Each one checked every factual claim, redid all arithmetic, ran the code, and verified each knowledge-check answer. They checked the cited sources and fetched official docs where a claim depended on them. They did not open algomaster.io.
- One reviewer also checked the 3 corrected implementations and all 11 notes on the upstream code.

**Results.**
- All worked examples were arithmetically correct.
- All 51 knowledge checks have exactly one correct, marked answer.
- All 11 upstream-code notes were confirmed.
- The reviewers made 69 findings. All were applied, after spot-verifying the two that contradicted long-standing facts (Lambda's limit, Kafka share groups) against the live docs.

**Factually wrong (5, all fixed).**
- **AWS Lambda timeout:** the lesson said 15 minutes. It is now 30 minutes, confirmed on the AWS quotas page.
- **NGINX passive health checks:** by default they do not count HTTP 500s, only errors and timeouts.
- **Fencing-token SQL:** the check `fence < token` rejected a valid holder's second write. It is now `<=`.
- **Isolation-level table:** lock-based Repeatable Read prevents write skew on existing rows (Berenson et al.).
- **Backend-for-frontend:** the pattern was named by Phil Calçado, not Sam Newman.

**Code (fixed).**
- *least_response_time:* the EWMA was blended with the decayed value, which dragged a slow server's average to about a third of its real latency. The in-flight weighting also did nothing at cold start.
- *leaky_bucket:* it could still bank credit when idle time was shorter than one leak interval.
- *DataLoader example:* it built a module-level loader (a cross-user cache) and used the wrong node-postgres result shape.
- *Asyncio example:* it blocked the event loop. It now uses `run_in_executor`.
- New asserts prove each fix. The leaky-bucket test was confirmed to fail without the fix.

**Misleading or dated (fixed).**
- **TLS and HTTP:** OCSP stapling as the main revocation method; retry rules for 429 and non-idempotent requests; the post-quantum key share now used by default.
- **TCP:** the slow-start exit and the TIME_WAIT/MSL wording.
- **CDN:** origin-shield and micro-caching arithmetic.
- **Discovery and locks:** Kubernetes EndpointSlices; Eureka propagation; consensus-lock guarantees.
- **Replication:** sloppy quorums, which Riak uses by default and Cassandra only at `ANY`; `NOW()` under statement-based replication.
- **Partitioning:** resharding deletes need tombstones.
- **Messaging:**
  - Kafka 4.2 share groups, also noted in the event-driven lesson and a flashcard.
  - SQS ordering and the idempotent-producer default.
  - Little's-law lag arithmetic and RabbitMQ overflow.
- **Caching and webhooks:** write-through staleness, which contradicted the lesson's own race section; webhook SSRF/DNS rebinding; GitHub's unsigned timestamps.

**Weak (fixed).** Missing citations were added: RFC 9460, Azar et al., Pittel, Chandra–Toueg, the DataStax gossip docs, BEP 9, RFC 6265 and Stone–Partridge. The CDN lesson now links to the HTTP lesson instead of repeating its caching table.

**After the fixes.**
- `check-supplementary`: 190 files, no issues.
- validate: 0 problems.
- Unit tests: 90 pass.
- The production build passes.
- The 5 newly cited URLs all return OK.

## 15. Two tracks and nine new worked problems (2026-12-14, D-030, D-031)

**Tracks**
- `tests/tracks.test.js` (6 tests) checks four things:
  - every module and item is in exactly one track, with System Design modules first;
  - modules are numbered within their own track;
  - every path stays inside one track, and LLD has 2 paths;
  - the topic map and all prerequisites stay inside their track.

  It also tests the progress migration: an old LLD active path moves to `activeLldPath`.
- `tests/lld.test.js` now checks the three LLD modules. It also confirms that no System Design path contains an LLD item.
- Browser (dev build):
  - `/roadmap` shows 146 System Design topics; `/roadmap/lld` shows 85 LLD topics in 3 stages.
  - An LLD lesson's sidebar lists only the 3 LLD modules and the 2 LLD paths, and its breadcrumb says "Low-Level Design".
  - The nav highlights "LLD" on LLD lessons under `/learn/` and "System Design" on SD modules.
  - Module prev/next links stay within the track.
  - Home, Learn, the LLD hub, Paths, Dashboard, Flashcards, Resources and Planner all render without errors.
  - axe found 0 violations on Home, `/roadmap/lld`, `/ood`, `/paths`, the Design Patterns module and the Dashboard.
  - At 375 px there is no horizontal overflow. The top nav fits at 1024, 1150, 1280 and 1460 px: the longer "System Design" label first clipped "Dashboard", and the search button now shows only its icon up to 1440 px.
- One bug was found and fixed while testing: module pages crashed because a leftover reference to `modules` remained after the per-track change.

**Nine new worked problems** (Spotify, Tinder, Reddit, Shopify, online code editor, Zoom, code deployment, parking garage reservations, vending fleet)
- Writers checked their diagrams and code.
- Three independent reviewers then redid every calculation and ran every code block, and checked claims against the cited sources (Shopify engineering posts, Firecracker docs, RFCs, Reddit's `_sorts.pyx`, the MQTT 5 spec and others). All usage arithmetic was correct, apart from one parking figure.
- The reviewers made 57 findings (15 + 15 + 27), all applied. The factual or design errors among them:
  - **Tinder:** a like after a pass silently lost the match. It is fixed, and an assert now covers it. The S2 token was the wrong level; it was recomputed independently.
  - **Shopify:** stock was double-counted when reloading the stock gate. The idempotency key now stays the same across timeout retries. The shop-move cutover now uses the writer lock described in Shopify's post.
  - **Code deployment:**
    - The canary test could never say INCONCLUSIVE; it is now a three-way decision on a confidence interval.
    - The compare-and-set could log an audit event even after losing the race.
    - The state machine blocked rolling and blue/green deployments.
  - **Parking:** reservation arithmetic; transaction-abort handling in PostgreSQL; a late-payment path that hit a primary-key collision; and a pass check that a crafted QR code could crash.
  - **Vending:**
    - A broker acknowledgement was treated as end-to-end durability.
    - Sequence numbers could repeat after a board reset.
    - Per-machine config documents defeated the CDN, and each document contained its own hash.
    - Delayed captures were voided too early.
  - **Code editor and Zoom:** host sizing ignored hyperthreading, and the output limit was smaller than the expected outputs. A dead SFU is now handled with a new peer connection rather than an ICE restart, and the latency budget states its high end honestly.
- Parking and vending were re-rated to intermediate.

**Final checks**
- `check-supplementary`: 208 files, no issues.
- validate: 0 problems.
- 96 unit tests pass.
- The production build passes.
- 73 new URLs checked: 69 OK; 4 are on Medium or the Netflix blog, which block automated checks.

## 16. Fifteen dedicated problems for prompts covered by related material (2026-12-15, D-032)

**What was added.** Fifteen problems: Instagram, Facebook feed, Google Search, Amazon marketplace, flight booking, DoorDash, UPI, digital wallet, Google Maps, CDN, load balancer, distributed cache, authentication/SSO, S3 and a lock service.

**Writing.** Five writers produced the problems. Each writer checked its own diagrams, ran its code under `python -I` and confirmed its links resolve.

**Review.**
- Five independent reviewers took three problems each. Every reviewer:
  - redid all the arithmetic;
  - ran every code block, adding probes to find failing cases;
  - checked claims against primary sources: the NPCI UPI circular (section by section), RFCs 6238/6749/7636/9000/9700, the OWASP cheat sheets, the Maglev NSDI 2016 paper, the Chubby and ZooKeeper papers, Redis and etcd docs, S3 docs, Meta's 2021 feed-ranking post, TAO, Percolator, Brin & Page, Uber DeepETA, Stripe docs, and the Cloudflare 2019 and Fastly 2021 post-mortems.
- They made 93 numbered findings (12 + 23 + 18 + 23 + 17), and all were applied. Where a fixer found a review suggestion itself inaccurate, it corrected the suggestion and said so. Examples: a signing-rate estimate (≈15,000/s, not 10,000), a durability ratio (≈870×, not 1000×), replica sizing, and committing the stock line by line across separate databases.

**Correctness and safety bugs fixed.**
- UPI: a "deemed" reversal could credit money twice. The beneficiary bank now marks the credit as returned (RET) before the debit is reversed, and an assert checks that the money total is conserved.
- Wallet: a lost reply made the saga release the hold, which created money. Now only a definitive rejection releases it.
- Marketplace: a confirmed order's stock hold could expire and be resold, and a multi-line reservation leaked its holds when a later line failed.
- Auth: a forged old-generation token could revoke a whole token family. The MAC is now checked before any revocation.
- News feed: a story could leak a post the viewer is not allowed to see.
- CDN: clock skew could serve stale content after a purge. Purges now use sequence numbers, and the freshness bound is passed upstream.
- Load balancer: the claim that flows survive when membership changes was too strong, and the QUIC connection-ID claim was wrong.
- Maps: probes were partitioned by cell, which breaks map matching. A closed road crashed the ETA code.

**Fixed for accuracy.** Many other points: S3's 5 MiB minimum part size, archive tiers versus lazy renditions, BM25 statistics across tiers, the flight-fare TTL estimator (which oscillated), the pickup-time formula, Kafka-style partitioning, Chubby's traffic mix, follower reads in etcd, an epoch on disaster-recovery restore, AZ-outage placement, and certificate lifetimes, which shrink in 2027–28.

**Difficulty changes.** The distributed cache and the load balancer were re-rated to advanced.

**Lesson consistency.** The distributed-locking lesson, its takeaway and a flashcard now name the creation zxid as the ZooKeeper fencing token, matching the lock-service problem.

**Final checks.**
- `check-supplementary`: 238 files, no issues.
- validate: 0 problems.
- Unit tests: 96 passed.
- The production build passes.
- The topic map points 129 of its 141 links at material on this site, and every interview prompt has its own worked problem.
- 71 newly cited URLs were checked. 68 are OK. Three (Uber's DeepETA post, the DoorDash dispatch post and Stanford's IR book site) refuse automated checks. Writers confirmed the first two through other means, and the third is linked from the primer.
