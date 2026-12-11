# Master Plan — System Design Academy

## Goal
Turn the System Design Primer repository into a structured, interactive learning platform with complete, auditable content coverage. Phase 1 (analysis + curriculum) and Phase 2 (frontend + local progress) are in scope now. Phase 3 (accounts + database) and Phase 4 (deployment) wait for the owner's approval.

## Phases & milestones

| Phase | Milestone | Status |
|---|---|---|
| 1 | Repository analysis (`repository-analysis.md`) | done |
| 1 | Content pipeline + inventories (`content-inventory.json`, `asset-inventory.json`, `external-resources.json`, `CONTENT_MAP.json`) | done |
| 1 | Curriculum + dependencies (`curriculum.md`, `topic-dependencies.json`) | done |
| 1 | Coverage verification (`coverage-report.md`) | done (re-run on every content build) |
| 2 | Design system, layout, theming | done |
| 2 | Core pages: home, roadmap, paths, learn, lesson | done |
| 2 | Interview + OOD sections, practice mode | done |
| 2 | Progress, timer, bookmarks, notes, dashboard, planner | done |
| 2 | Flashcards (SRS), revision center, resource library, search | done |
| 2 | Toolkit: calculators + simulations | done |
| 2 | QA: unit tests, browser tests, responsive, build | done (see TEST_REPORT.md) |
| 3 | Accounts, server-side progress (needs approval) | not started |
| 4 | Deployment (needs approval) | not started |

## Architecture (summary — details in `architecture.md`)

```
repository (source of truth)
   │  npm run content  (web/scripts/build-content.mjs)
   ▼
curriculum.mjs ──► section mapping ──► HAST per item (sanitized, highlighted, links/images resolved)
                                   ├─► catalog.json (modules, items, paths, stats)  — eager
                                   ├─► items/<id>.json, docs/<id>.json             — lazy per route
                                   ├─► search-docs.json, flashcards.json, resources.json, revision.json — lazy
                                   └─► planning/*.json|md (inventories, coverage)
   │  npm run validate (fails on unmapped sections, broken links, missing assets)
   ▼
React SPA (Vite) ── CatalogContext ── ProgressRepository(LocalStorageAdapter) ── PreferencesContext
```

## Curriculum structure
Learning path → Module (14) → Chapter (25) → Item (65 lessons + 8 system design problems + 6 OOD problems) → Source sections (376) → Supporting resources (334 unique external links, 59 local diagrams, 56 flashcards).
Generated listing: `curriculum.md`. Dependency graph: `topic-dependencies.json`.

## Learning paths
`complete` (all 79 items), `beginner` (46), `interview` (61), `revision` (27). All reference canonical item IDs.

## Routes
`/`, `/roadmap`, `/paths`, `/paths/:pathId`, `/learn`, `/learn/:moduleSlug`, `/learn/:moduleSlug/:lessonSlug`, `/interview`, `/interview/:slug`, `/interview/:slug/practice`, `/ood`, `/ood/:slug`, `/resources`, `/revision`, `/flashcards`, `/bookmarks`, `/dashboard`, `/toolkit`, `/toolkit/:toolId`, `/planner`, `/settings`, `/about`, `/docs/:docId`, `/dev/coverage` (dev only), `*` (not found).

## Risks
- Remote-only images may disappear → fallback link + listed in coverage report.
- External links rot → `not-checked` status, archived links flagged; a link checker can be added in Phase 4.
- localStorage limits (~5 MB) → notes and sessions are compact; export/import provided.
