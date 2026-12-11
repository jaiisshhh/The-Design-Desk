# Architecture

## 1. Content pipeline (`web/scripts/`)

| Module | Responsibility |
|---|---|
| `lib/markdown.mjs` | remark-parse + GFM; split mdast into heading sections with GitHub anchors and stable heading-path keys. |
| `lib/render.mjs` | Section mdast → HAST (`remark-rehype` → `rehype-raw` → `rehype-sanitize`), figure detection, image/link resolution, build-time highlighting (`lowlight`), measurement for reading time. |
| `lib/assets.mjs` | Image resolution (relative, Imgur, camo), copying to `public/content-assets/`, dimensions, asset registry. |
| `lib/anki.mjs` | `.apkg` unzip (`fflate`) + SQLite read (`node:sqlite`), HTML sanitizing, image mapping. |
| `lib/ood.mjs` | Notebook reading, `%%writefile` splitting, Python class/method scanning (no execution), stub detection. |
| `build-content.mjs` | Orchestration, section ownership, link resolution, estimates, problems/OOD/flashcards/resources/search/revision/toolkit data, planning inventories. |
| `validate-content.mjs` | Coverage checks + `planning/coverage-report.md`. Non-zero exit on blocking problems. |

Ownership algorithm: each curriculum reference targets a section (`tree` or `self` mode). For every section we walk up its ancestors; the first targeted ancestor-or-self (respecting mode) owns it. Duplicate targeting or unowned sections are errors.

Link resolution: `#anchor` → owning item route + `#anchor`; relative repo paths → problem/OOD/doc routes or `/downloads/*`; absolute GitHub URLs of the primer → same as relative; everything else is external (`target=_blank rel=noopener`).

Change detection: `CONTENT_MAP.json` stores a hash per section; the next run lists added/modified/removed sections in the coverage report.

## 2. Frontend (`web/src/`)

```
src/
  main.jsx, App.jsx            router + providers
  routes/                      route table (lazy pages)
  context/                     CatalogContext, ProgressContext, PreferencesContext, SearchContext
  services/progress/           ProgressRepository, LocalStorageAdapter, schema/migrations, StudyTimer
  services/                    content loaders (import.meta.glob), search index, planner, srs
  components/
    layout/                    AppShell, TopNav, Footer, MobileNav
    navigation/                CurriculumSidebar, Breadcrumbs, PathSelector
    markdown/                  HastRenderer, CodeBlock, Diagram (zoom/pan dialog), TableWrap, SmartLink
    learning/                  LessonHeader, LessonFooter, TocRail, KnowledgeCheck, Takeaways, StatusPill
    progress/                  ProgressBar, ProgressRing, StudyTimerWidget
    interview/                 ProblemCard, PracticePanel, StepNav
    simulations/               LoadBalancerSim, CacheSim, ShardingSim, ReplicationSim, QueueSim, CapSim, CdnSim
    common/                    Badge, Button, Card, EmptyState, Dialog, Tabs, Toast
  pages/                       Home, Roadmap, Paths, Learn, Lesson, Interview, Problem, Ood, OodProblem,
                               Resources, Revision, Flashcards, Bookmarks, Dashboard, Toolkit, Planner,
                               Settings, About, Doc, Coverage, NotFound
  styles/                      tokens.css, base.css, layout.css, content.css, components.css, pages.css, hljs.css
```

Data loading: `catalog.json` is imported eagerly (~200 KB, metadata only). Item bodies (`items/*.json`), docs, flashcards, resources, revision and search documents are loaded with dynamic `import()` through `import.meta.glob`, giving one chunk per item.

Rendering: `HastRenderer` uses `toJsxRuntime(hast, { components })` mapping `a` → `SmartLink` (router navigation for internal links), `img` → `Diagram`, `pre` → `CodeBlock`, `table` → `TableWrap`, `section` → styled source section (disadvantages / sources variants).

## 3. Progress & persistence

```
components ──► useProgress() ──► ProgressContext ──► ProgressRepository ──► StorageAdapter
                                                                    ├─ LocalStorageAdapter (Phase 2)
                                                                    └─ ApiAdapter (Phase 3, same interface)
```

Document (`sda.progress.v1`):
```
{ version: 1, updatedAt,
  lessons: { [itemId]: { status: 'not-started'|'in-progress'|'completed', firstVisitedAt, lastVisitedAt, completedAt,
                         readingPosition: { anchor, ratio }, studySeconds, check: { correct, total, answeredAt } } },
  bookmarks: { [itemId]: { createdAt, type } },
  notes: { [itemId]: { text, updatedAt } },
  sessions: [ { itemId, start, end, seconds } ]      // capped, one entry per contiguous study span
  daily: { 'YYYY-MM-DD': seconds },
  interview: { [itemId]: { status: 'attempted'|'completed', attempts, practiceSeconds, notes, checklist: {}, revisit } },
  flashcards: { [cardId]: { box, ease, interval, due, reviews, lapses, lastReviewedAt, known, revision } },
  revisionTopics: { [itemId]: createdAt },
  lastVisited: { itemId, at }, activePath: 'complete', plan: {...} }
```
Preferences (`sda.prefs.v1`): theme, font scale, content width, sidebar state, expanded modules, timer settings.

## 4. Phase 3 readiness
- Server: Node + Express (or Fastify) with a single `progress` document per user, or normalized collections as listed in the brief (users, lesson_progress, bookmarks, study_sessions, interview_progress, flashcard_progress, notes) with unique `(userId, itemId)` constraints.
- Auth: username + password (Argon2id/bcrypt), HTTP-only session cookie, CSRF protection, per-user authorization on every query.
- Client: implement `ApiAdapter` with the same methods; on first login, `exportProgress()` from local storage → `POST /api/progress/import` (merge by latest timestamp, max of study seconds) → switch adapter.
- Config: `VITE_API_BASE_URL` (see `web/.env.example`).

## 5. Deployment readiness
Static build (`web/dist`), no absolute paths. SPA fallback needed: `public/_redirects` (Netlify/Cloudflare Pages) and `vercel.json` are included.
