# Tasks

Status: `[x]` done · `[~]` in progress · `[ ]` pending. Verification commands run from `web/`.

## Phase 1 — Analysis & curriculum
- [x] **T-101 Inventory repository** — deps: none — accept: all 139 files classified — files: `planning/content-inventory.json` — verify: `npm run validate` (files 139/139).
- [x] **T-102 Section parser with GitHub anchors** — accept: README anchors match GitHub (incl. duplicates) — files: `scripts/lib/markdown.mjs` — verify: README internal links resolve (0 broken).
- [x] **T-103 Curriculum definition** — deps: T-102 — accept: 14 modules, every section owned once — files: `curriculum/curriculum.mjs` — verify: validate reports 376/376.
- [x] **T-104 Asset inventory + Imgur/camo mapping** — accept: every image local or explicitly remote-only — files: `scripts/lib/assets.mjs`, `planning/asset-inventory.json`.
- [x] **T-105 External resources extraction** — accept: all occurrences preserved, deduped library — files: `planning/external-resources.json`.
- [x] **T-106 Anki extraction** — accept: 56 cards from 3 decks — files: `scripts/lib/anki.mjs`.
- [x] **T-107 OOD extraction** — accept: 6 problems, notebook vs .py compared, stubs reported — files: `scripts/lib/ood.mjs`.
- [x] **T-108 Coverage report** — accept: two metrics, problems listed — files: `scripts/validate-content.mjs`, `planning/coverage-report.md`.
- [x] **T-109 Planning docs** — files: `planning/*.md`, `AGENTS.md`.

## Phase 2 — Website
- [x] **T-201 App scaffold, router, providers** — accept: all routes lazy-load; refresh works — verify: browser.
- [x] **T-202 Design system + themes** — accept: light/dark/system persisted; readable code/tables/diagrams in both.
- [x] **T-203 HAST renderer + content components** — accept: code copy/expand/line numbers, diagram zoom/pan/fullscreen, responsive tables, internal links via router.
- [x] **T-204 Progress repository + local adapter** — accept: versioned, migrations, malformed-data handling, export/import — verify: `npm test`.
- [x] **T-205 Study timer** — accept: pauses on hidden tab/inactivity; single-tab lease; survives refresh — verify: unit tests + browser.
- [x] **T-206 Home page** — accept: real stats, roadmap preview, paths, continue, interview + resources preview.
- [x] **T-207 Roadmap** — accept: graph with prerequisites, filters, status, mobile list.
- [x] **T-208 Learn + lesson pages** — accept: 3-column, sidebar w/ path selector & progress, TOC scrollspy, header/footer, focus mode, reading position restore, notes, knowledge checks.
- [x] **T-209 Learning paths pages**.
- [x] **T-210 Interview catalog + problem page + practice mode**.
- [x] **T-211 OOD catalog + problem page (file tabs, class model)**.
- [x] **T-212 Search (Ctrl/Cmd+K)**.
- [x] **T-213 Dashboard** — accept: real data only, empty states.
- [x] **T-214 Bookmarks, Revision center, Resource library**.
- [x] **T-215 Flashcards + spaced repetition**.
- [x] **T-216 Toolkit: capacity, availability, latency explorer, unit converter**.
- [x] **T-217 Simulations: load balancer, cache, sharding, replication, queue, CAP, CDN**.
- [x] **T-218 Study planner**.
- [x] **T-219 Settings, About, Docs, dev coverage page, 404**.
- [x] **T-220 QA** — unit tests, browser checks at 375/768/~1000/1440 px (430/1024/1920 not individually checked — see report), production build — files: `planning/TEST_REPORT.md`.
- [x] **T-221 README for web/** — install, commands, curriculum editing, future DB.

## Phase 2b — Supplementary topics (owner request)
- [x] **T-301 Pipeline support for supplementary sources** — `supp:` refs, `primer:`/`supp:` links, flags, separate coverage — files: `scripts/build-content.mjs`, `scripts/lib/util.mjs`, `scripts/validate-content.mjs`.
- [x] **T-302 Tier 1 lessons (6)** — files: `web/supplementary/*.md`.
- [x] **T-303 Tier 2 lessons (6)**.
- [x] **T-304 Tier 3 lessons (10)**.
- [x] **T-305 Curriculum placement, takeaways, knowledge checks, paths** — `curriculum/supplementary.mjs`.
- [x] **T-306 UI labelling** — banner, badges, sidebar/roadmap markers, resource and revision labels, About section.
- [x] **T-307 Tools** — rate limiter simulator, Bloom filter calculator.
- [x] **T-308 Verification** — `tests/supplementary.test.js` (10 tests), route smoke test of 34 routes, build.

## Phase 2c — Practice features and more content (owner request)
- [x] **T-401 Authoring spec + lint** — `web/supplementary/AUTHORING.md`, `scripts/check-supplementary.mjs`.
- [x] **T-402 Sidecar discovery + pipeline** — supplementary problems/OOD, diagram blocks, data banks (glossary, flashcards, estimation).
- [x] **T-403 Content** — 17 worked problems, OOD fundamentals (4) + 9 OOD problems incl. circular array, URL-to-page and interview-strategy lessons, 7 paper notes, glossary, supplementary flashcard deck, estimation bank.
- [x] **T-404 Drawing board** — editor, read-only diagrams, toolkit tool, practice mode, mock interviews.
- [x] **T-405 Mock interview mode** — `/mock`, phases, follow-ups, rubric, history.
- [x] **T-406 Daily review, weak areas, weekly goals** — `/review`, dashboard cards.
- [x] **T-407 Highlights, notes, notebook export, pins, cheat sheet** — `/notebook`, `/cheatsheet`.
- [x] **T-408 Read aloud, print/PDF, module print view** — `/print/module/:slug`.
- [x] **T-409 "Where this is used" panel; A–Z glossary**.
- [x] **T-410 Offline (PWA)** — `public/sw.js`, manifest, offline manifest, Settings section.
- [x] **T-411 Link checker** — `scripts/check-links.mjs`, status on the Resources page.
- [x] **T-412 Tests** — `tests/practice.test.js`.

## Phase 2d — Low-level design (owner request, D-027)
- [x] **T-501 Vendor the source** — `sources/awesome-low-level-design` (byte-identical subset of commit `965c735`), `sources/README.md`.
- [x] **T-502 Licensing** — `web/LICENSE` (GPL-3.0), `LICENSING.md`, package license, credits in footer, About, source notes and print view.
- [x] **T-503 Curriculum** — `web/curriculum/lld.mjs`: OOP lessons, patterns index, 22 patterns, 33 problems, "Low-Level Design" path.
- [x] **T-504 Pattern notes** — `web/supplementary/lld-patterns/*.md` (22, supplementary, sourced).
- [x] **T-505 Pipeline** — `file:` lesson sources, LLD problem/pattern builder, link mapping (pinned-commit fallback), file classification, separate LLD metrics, missing-upstream image handling.
- [x] **T-506 UI** — `/ood` regrouped (primer, LLD by difficulty, patterns, OOP), LLD-aware problem page (file picker, known issues, no-code pages), nav label "LLD".
- [x] **T-507 Tests** — `tests/lld.test.js`; axe, mobile and route sweeps (TEST_REPORT §10).
- [x] **T-508 Corrected pattern examples** — 13 files in `web/supplementary/lld-patterns/*.py`, shown after the upstream code (D-028, TEST_REPORT §11).
- [x] **T-509 LLD review** — independent review of the 22 notes and 13 corrected files; 12 findings fixed (TEST_REPORT §12).

## Phase 2e — Topic map and in-depth lessons (owner request, D-029)
- [x] **T-601 Vendor awesome-system-design-resources** — README, LICENSE, diagrams, Python implementations (commit `a2b0517`).
- [x] **T-602 Topic map** — `web/curriculum/asdr.mjs` (141 README links mapped), `/topics` page, README document page, "Go deeper" links on primer lessons.
- [x] **T-603 In-depth lessons** — 17 lessons in `web/supplementary/topics/` + 68 flashcards.
- [x] **T-604 Reference implementations** — shown under 3 lessons with notes; 3 corrected versions in `web/supplementary/asdr-code/`.
- [x] **T-606 Independent review** — five reviewers, 69 findings fixed (TEST_REPORT §14).

## Phase 2f — Two tracks and the remaining interview problems (owner request, D-030, D-031)
- [x] **T-701 Tracks** — `web/curriculum/tracks.mjs`: every module/item in `system-design` or `lld`; per-track numbering, paths and active path (`activeLldPath`).
- [x] **T-702 LLD restructure** — three LLD modules (Foundations, Design Patterns, Interview Problems) and the "LLD Interview Essentials" path; URLs unchanged.
- [x] **T-703 Two roadmaps** — `/roadmap` (System Design) and `/roadmap/lld`; track-aware Home, Learn, LLD hub, Paths, Dashboard, sidebar, nav and selects.
- [x] **T-704 Nine worked problems** — Spotify, Tinder, Reddit, Shopify, code editor, Zoom, code deployment, parking garage (SD), vending fleet (SD); SD problems grouped by difficulty.
- [x] **T-705 Review and tests** — independent review of the nine problems; `tests/tracks.test.js` (TEST_REPORT §15).
- [x] **T-706 Fifteen dedicated problems** — the prompts previously answered by a related problem or lesson (D-032), independently reviewed (TEST_REPORT §16).
- [x] **T-605 Tests and checks** — `tests/topics.test.js`, search per-item cap, axe, mobile, link check (TEST_REPORT §13).

