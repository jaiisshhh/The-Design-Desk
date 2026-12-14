# The Design Desk (web)

A structured, interactive learning platform built on [The System Design Primer](https://github.com/donnemartin/system-design-primer) (CC BY 4.0, Donne Martin and contributors). The primer — the repository one folder up — is the single source of truth; this app reorganizes it into a prerequisite-ordered curriculum with progress tracking, practice mode, flashcards and simulations.

> Phase 2 (frontend + local progress) only. Accounts, a database and deployment are deliberately not implemented yet — see [Future phases](#future-phases).

## Quick start

Requirements: Node.js ≥ 22.5 (uses the built-in `node:sqlite` to read the Anki decks). Developed on Node 26.

```bash
cd web
npm install
npm run dev          # generates content on first run, then serves http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run content` | Content pipeline: reads the repository, writes `src/content/generated/`, `public/content-assets/`, `public/downloads/` and the inventories in `../planning/`. |
| `npm run validate` | Coverage checks; writes `../planning/coverage-report.md`; exits 1 on unmapped sections, broken internal links or missing assets. |
| `npm run dev` | Vite dev server (runs the pipeline first if generated content is missing). |
| `npm test` | Vitest unit tests (progress repository, timer, schema migrations, SRS, planner, calculators, search relevance). |
| `npm run build` | `content` + `validate` + production build into `dist/` + `dist/offline-manifest.json` (for offline downloads). |
| `npm run check-supplementary` | Lints `web/supplementary/` (ids, links, diagram blocks, data banks) and runs every supplementary `.py` solution with `python -I`. |
| `npm run check-links` | Checks every external resource URL (one request at a time per site, HEAD then GET, retries on 429/403, Wayback lookup for dead links), writes `../planning/link-check.json`, then regenerates content. Hand-verified results in `../planning/link-check-manual.json` override it. Dead links get an "[archived copy]" link in lessons. Contacts external sites. |
| `npm run preview` | Serve `dist/` locally. |

## Technology

React 19 · Vite 8 · React Router 8 · plain CSS with design tokens · lucide-react icons · MiniSearch (client-side search) · hast-util-to-jsx-runtime (renders pre-built HAST). Build-time only: unified/remark/rehype, lowlight (syntax highlighting), github-slugger, fflate + node:sqlite (Anki), Vitest.

No TypeScript, no backend, no external API, no paid service.

## Project structure

```
web/
  curriculum/curriculum.mjs   ← hand-authored curriculum: modules, chapters, lessons, refs, paths, estimates
  scripts/
    build-content.mjs         ← content pipeline (entry)
    validate-content.mjs      ← coverage verification + report
    ensure-content.mjs        ← generate-on-first-dev helper
    lib/markdown.mjs          ← mdast parsing, GitHub-compatible section anchors
    lib/render.mjs            ← mdast → sanitized HAST, links, images, highlighting, measurements
    lib/assets.mjs            ← image resolution (relative / Imgur / camo → local copies)
    lib/anki.mjs              ← .apkg extraction
    lib/ood.mjs               ← notebook + Python class scanning (never executed)
  src/
    content/catalog.js        ← catalog access + lazy loaders (import.meta.glob per item)
    content/generated/        ← pipeline output (git-ignored, regenerate with npm run content)
    services/progress/        ← ProgressRepository, LocalStorageAdapter, schema/migrations, StudyTimer
    services/                 ← stats, srs, planner, calculators, search
    context/                  ← Preferences (theme, reading), Progress, UI (toasts, search)
    components/               ← layout, markdown renderer, learning, search, toolkit, simulations, common
    pages/                    ← one file per route
    styles/                   ← tokens, base, layout, content, components, pages, toolkit, search, hljs
  tests/                      ← vitest
```

## How the curriculum is defined

`curriculum/curriculum.mjs` lists modules → chapters → lessons. A lesson never contains original prose; it references source sections:

```js
{
  id: 'cache-aside',                 // permanent id (progress is keyed by it)
  slug: 'cache-aside',               // URL: /learn/<module.slug>/<slug>
  title: 'Cache-Aside',
  refs: ['when-to-update-the-cache!', 'cache-aside'],
  difficulty: 'intermediate',
  prerequisites: ['cache-what-to-cache'],
  tags: ['interview', 'revision'],
  toolkit: ['cache'],               // links to /toolkit/cache
  takeaways: [...], checks: [...],  // supplementary, rendered with a label
}
```

Reference syntax (README.md unless prefixed): `"anchor"` = section and its sub-sections; `"anchor!"` = section only; `"anchor > Child title"` = a named sub-section; `"file:path/README.md"` = a whole file. Each source section is owned by its most specific reference. The pipeline fails if any section is unowned or owned twice.

### Adding or moving a lesson
1. Add an entry to the right chapter in `curriculum.mjs` with a new, unique `id` and its `refs`.
2. If you moved content away from another lesson, remove those refs there.
3. Optional: add it to learning paths in `paths`.
4. `npm run content && npm run validate`.

Never rename an `id`. If you must, keep the old one in `aliases: ['old-id']` so stored progress migrates automatically.

## Supplementary lessons

Topics the primer does not cover are written as Markdown in `web/supplementary/` (one file per lesson, starting with `# <exact lesson title>`) and placed in the curriculum by `curriculum/supplementary.mjs`. In that Markdown:

- `[text](#anchor)` links to a section of the same lesson, falling back to a primer README anchor (e.g. `#sharding`);
- `[text](primer:solutions/system_design/pastebin/README.md)` links to primer content by repository path;
- `[text](supp:other-file#anchor)` links to another supplementary lesson;
- `[text](/toolkit/cache)` links to an app route.

The pipeline flags these items `supplementary: true`; the UI labels them and coverage metrics exclude them. Broken links fail `npm run validate`.

Further supplementary content is discovered from sidecar files (full spec: `supplementary/AUTHORING.md`):

| Folder | Content | Sidecar |
|---|---|---|
| `supplementary/problems/` | Worked system design problems (`/interview/<slug>`) | `<slug>.json` (id `sd-x-…`, difficulty, prerequisites, related) |
| `supplementary/ood/` | OOD problems with a runnable `.py` solution (`/ood/x-<slug>`) | `<slug>.json` (id `ood-x-…`) |
| `supplementary/ood-fundamentals/`, `lessons-extra/`, `papers/` | Lessons placed after a given lesson, in a given chapter, or in the Paper Notes module | `<name>.meta.json` with `placement` |
| `supplementary/data/` | `glossary.json`, `flashcards.json` (supplementary deck), `estimation.json` (estimation practice) | — |

A ```` ```diagram ```` code block holding JSON (`{"nodes":[{"id","type","label","x","y"}],"edges":[{"from","to","label"}]}`) is rendered as an interactive architecture diagram that can be opened on the drawing board.

## Updating the original repository

1. Pull the new primer version into the parent folder (do not edit it by hand).
2. `npm run content` — the pipeline compares section hashes with the previous `planning/CONTENT_MAP.json` and reports added / modified / removed sections.
3. `npm run validate` — fix any unmapped sections or broken links by updating `curriculum.mjs`.
4. Lesson ids are independent of the source text, so existing progress keeps working.

## Progress tracking

All learner data lives in the browser (`localStorage` key `sda.progress.v1`, preferences in `sda.prefs.v1`) and is accessed only through `ProgressRepository` (`src/services/progress/`):

- completion status, first/last visit, completion time per item (stable ids);
- reading position (nearest heading + scroll ratio), separate from completion;
- active study time per item and per day, plus study sessions;
- bookmarks, notes, revision list, interview practice (attempts, checklist, plan, hints, revisit), flashcard scheduling (SM-2), study plan;
- highlights and inline notes, cheat-sheet pins, weekly goals, mock interviews, drawing boards, daily-review question scheduling, estimation attempts and the review log.

The study timer counts only while the tab is visible, the learner was active within the inactivity window (Settings, default 3 min), the timer is not paused, and the tab holds a cross-tab lease — so two tabs never double count. Time is flushed every 5 seconds and on `pagehide`.

Documents are versioned and validated on load; malformed fields are repaired, corrupt JSON is backed up (`sda.progress.v1.corrupt.<timestamp>`) and replaced with an empty document. Settings → Export/Import moves progress between browsers (merge or replace).

## Future phases

**Phase 3 — accounts & database (needs approval).** Implement an `ApiAdapter` exposing the same `load/save/subscribe` contract (or move to per-entity endpoints behind the same `ProgressRepository` methods). Proposed backend: Node + Express with SQLite/PostgreSQL or MongoDB, username + password (Argon2id/bcrypt), HTTP-only session cookies, per-user authorization, unique `(userId, itemId)` constraints. On first sign-in, upload the local export (`exportProgress()`) and merge it server-side using the same rules as `importProgress(…, { mode: 'merge' })`. Configure the API with `VITE_API_BASE_URL` (see `.env.example`).

**Deployment.** The site is hosted on **Vercel** (import the GitHub repository, set **Root Directory = `web`**, keep "Include source files outside of the Root Directory" enabled; everything else comes from `vercel.json`: Node 22, `npm ci`, `npm run build`, output `dist`). Every push to `main` redeploys. `/api/*` is proxied to the sync backend on Cloudflare (`npm run deploy` deploys backend changes). See `planning/sync.md` and D-024.

## Known limitations

- External links are checked only when `npm run check-links` is run; many sites block automated requests, which shows as "could not verify" rather than broken.
- Two images exist only remotely (latency visualization; an old reverse-proxy diagram used by one flashcard) and load from their original URLs with a fallback.
- Five OOD implementations contain stub methods in the original repository; they are shown as-is and flagged.
- 13 of the 22 design-pattern examples in awesome-low-level-design have upstream defects (Visitor has no code; five do not run as published). They are shown unmodified, flagged on each page and explained in the notes, and each page adds a corrected, runnable version written for this site.
- Reading-time and solving-time estimates are heuristics tuned to overestimate (see `planning/DECISIONS.md` D-007).
- Supplementary lessons, problems, paper notes, glossary, flashcards and estimation exercises are original writing, reviewed against their cited sources but not externally reviewed.
- Offline mode and the service worker work only in production builds (`npm run build` + `npm run preview` or a deployment).
- Read-aloud uses the browser's built-in speech voices, which vary by browser and operating system.
- Progress is per browser unless you sign in to sync (D-018).

## Attribution

Content © 2017 Donne Martin and contributors, licensed CC BY 4.0. Low-level design content (problems, class diagrams, Python solutions, OOP notes, design-pattern examples) from [awesome-low-level-design](https://github.com/ashishps1/awesome-low-level-design) by Ashish Pratap Singh and contributors, licensed GPL-3.0, vendored unmodified in `../sources/` (see `../sources/README.md`). The Topic map follows [awesome-system-design-resources](https://github.com/ashishps1/awesome-system-design-resources) by Ashish Pratap Singh (GPL-3.0, also vendored; the algomaster.io articles it links to are not reproduced). Because the app includes that code, The Design Desk is licensed GPL-3.0 (`LICENSE`; overview in `../LICENSING.md`). This project is not affiliated with or endorsed by any of the authors. Supplementary material is labelled in the UI.

### Low-level design source (D-027)
- `curriculum/lld.mjs` discovers the items from the vendored files: problems from the upstream README's easy/medium/hard lists, OOP lessons, the patterns index and 22 patterns. It also lists which pattern examples have known upstream issues.
- Pattern pages combine a supplementary note (`supplementary/lld-patterns/<pattern>.md`, same format and lint as other supplementary content) with the upstream code. Where the upstream example is flawed, `supplementary/lld-patterns/<pattern>.py` holds a corrected version (one runnable file; its docstring's "What changed:" list is shown on the page; `npm run check-supplementary` runs it).
- To update the source, follow `../sources/README.md`, then run `npm run content && npm run validate`; the pipeline warns about new or missing problems and folders.

## Cross-device sync (D-018)

Optional accounts sync progress between devices via Cloudflare Pages Functions + D1. Local: `npm run build:app && npm run api:dev` (site + API on http://127.0.0.1:8788). Deploy: see `planning/sync.md`.
