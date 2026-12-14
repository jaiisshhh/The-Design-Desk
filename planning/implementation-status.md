# Implementation Status

_Last updated: 2026-12-14 (topic map) — **Phases 1–2, supplementary lessons (2b), cross-device sync (D-018), practice features + content expansion (2c) the low-level design section (D-027) and the topic map with in-depth lessons (D-029) complete; awaiting owner review.** Live at https://the-design-desk-sd.vercel.app (Vercel; sync API on Cloudflare, D-024)._

## Completed
- **Phase 1:** repository analysis (`repository-analysis.md`), content pipeline, inventories (`content-inventory.json`, `asset-inventory.json`, `external-resources.json`, `CONTENT_MAP.json`), curriculum (`curriculum.md`, 14 modules / 25 chapters / 79 items), dependency graph (`topic-dependencies.json`), coverage verification (`coverage-report.md`, 0 blocking problems).
- **Phase 2:** React/Vite app in `web/` with home, roadmap (graph + stages), learning paths, learn/module/lesson pages (3-column, sidebar, scroll-spy TOC, focus mode, timer, reading-position restore, notes, takeaways, knowledge checks), interview catalog + solution pages + practice mode, OOD pages (object model, notebook vs .py), resource library, revision center, flashcards with SRS, bookmarks/notes, dashboard, toolkit (4 calculators, 7 simulations), study planner, settings (theme, reading, timer, export/import/reset), about/license/translations/downloads, repository documents and translations, dev coverage inspector, 404.
- Phase 2b: 22 supplementary lessons in `web/supplementary/` (two new modules: Distributed Systems Deep Dive, Reliability & Operations; placements in existing modules; "Beyond the Primer" path), rate limiter simulator, Bloom filter calculator. See DECISIONS D-017.
- Phase 2c (owner request "add all the features"): 17 supplementary worked SD problems, 4 OOD fundamentals lessons, 9 OOD problems (incl. the primer's unsolved circular array) with runnable Python, "What happens when you type a URL" and interview-strategy lessons, 7 paper notes (new Paper Notes module), 237-term supplementary glossary (A–Z with the primer's), 150 supplementary flashcards, 25 estimation exercises. Features: drawing board (toolkit, practice mode, mock interviews; JSON diagrams in content), mock interview mode with rubric, daily review, weak areas, weekly goals, highlights + inline notes, notebook export, cheat-sheet pins, read-aloud, print/PDF + module print view, "where this is used", offline (PWA), link checker. See DECISIONS D-019 … D-022.
- Low-level design (D-027, 2026-12-14): awesome-low-level-design vendored unmodified in `sources/` (GPL-3.0; the site is now GPL-3.0, see `LICENSING.md`); 65 new items — 33 LLD problems with class diagrams and Python solutions, 22 design patterns (supplementary note + upstream code, known issues flagged), 9 OOP lessons, the patterns index — plus a "Low-Level Design" path and a regrouped `/ood` page (nav label "LLD").
- Corrected versions (D-028): the 13 flawed upstream pattern examples each have a runnable, self-checking corrected file written for this site, shown after the unmodified upstream code; the notes walk through the corrected code and explain the upstream version (AUTHORING.md §E).
- Topic map (D-029, 2026-12-14): awesome-system-design-resources vendored unmodified; `/topics` maps all 141 of its links to lessons here; 17 in-depth topic lessons (`web/supplementary/topics/`, 68 flashcards) deepen the concise primer topics, and primer lessons link to them ("Go deeper"); its 11 Python implementations are shown under the matching lessons, with corrected versions of the 3 buggy ones. algomaster.io articles are linked, never copied.
- LLD review (2026-12-14): an independent review of the pattern notes and corrected files found 12 issues (mostly wording; one behavioural, the iterator's exhaustion rule); all fixed.
- Tests: 90 unit tests passing (5 for the topic map, 9 for LLD) (previously 48); live-site robustness check 2026-12-12 (TEST_REPORT §8): 255 pages, phone layouts, accessibility (0 axe violations, both themes), layout shift 0, sync end to end; route smoke test (38 routes, 0 console errors); functional and responsive checks — see `TEST_REPORT.md`.

## Current task
- None. Waiting for owner review of the website.

## Remaining (after approval)
- Phase 3: cross-device sync implemented (D-018, `planning/sync.md`).
- Phase 4: deployed on Vercel at https://the-design-desk-sd.vercel.app (auto-deploys from `main`); sync API on Cloudflare via proxy (`planning/sync.md`).

## Important decisions
- See `DECISIONS.md` (D-001 … D-029). Reading times were revised to deliberately overestimate (D-007).

## Known issues / limitations
- Two images are remote-only (latency visualization; an older reverse-proxy diagram used by one flashcard).
- External links (570 resources, checked 2026-12-11 with `npm run check-links` + hand verification in `planning/link-check-manual.json`): 501 OK, 41 redirected, 16 dead or moved (all primer links, each shown with an archived copy), 12 could not be verified (Quora, Sitepoint and a few blogs refuse automated access).
- Supplementary content was reviewed on 2026-12-11 by six independent technical reviews (facts, arithmetic, code, knowledge checks, links); dozens of corrections were applied (see TEST_REPORT §7). It has not been reviewed by a human expert; a few cited URLs were not fetched by the writers (all pass the link checker or are labelled by it).
- Offline mode needs a production build; the dev server never registers the service worker.
- Five OOD implementations in the original repo contain stub methods (flagged in the UI).
- awesome-low-level-design: 13 of 22 design-pattern examples have upstream defects (flagged on each page, explained in the notes; upstream code unmodified, a corrected version written for this site follows it, D-028); 4 LLD solutions have a stub method; the traffic-signal problem's class diagram is missing upstream. LLD Python code is shown, never run or tested.
- awesome-system-design-resources: its README links mostly to algomaster.io; those articles are not reproduced (copyrighted). 19 of its 141 links have no lesson here (resource lists, plus interview prompts with no worked solution here, such as Spotify, Tinder, Reddit, Shopify, Zoom, an online code editor and code deployment). The 17 topic lessons were written by AI writers and then checked by five independent AI reviewers (69 findings, all fixed; TEST_REPORT §14). They have not been reviewed by a human expert.
- Not tested: 430/1024/1920 px individually, real multi-tab timer, browser-level import dialog, cross-browser, automated a11y audit.

## Resume
```
cd web
npm install
npm run content && npm run validate
npm run dev        # http://localhost:5173
npm test
npm run build
```
