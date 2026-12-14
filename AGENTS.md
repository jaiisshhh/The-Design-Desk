# AGENTS.md — instructions for coding agents

Read this file, then `planning/implementation-status.md`, before changing anything.

## Project
**The Design Desk** (formerly "System Design Academy"; internal ids such as the `sda.*` storage keys, the export format id and the Cloudflare project name keep the old name for compatibility): a React/Vite learning platform built on the System Design Primer, which is the repository at this folder's root. The app lives in `web/`; planning documents live in `planning/`.

## Hard constraints
1. **Never modify, move or delete original repository files** (`README*.md`, `images/`, `solutions/`, `resources/`, `LICENSE.txt`, etc.). They are the source of truth.
   - One exception, approved by the owner (DECISIONS D-025): the primer's original `README.md` was moved unchanged to `PRIMER.md`, and the root `README.md` now describes The Design Desk. `PRIMER.md` is covered by this rule; do not edit it and do not move it back.
2. Never paste original prose into React components or the curriculum file. Content flows only through the pipeline (`web/scripts/build-content.mjs`).
3. Every source section must have exactly one owner in `web/curriculum/curriculum.mjs`. `npm run validate` must pass (0 problems).
4. Supplementary content (takeaways, checks, hints, simulations) must be grounded in the source and rendered with the "Supplementary" label.
5. Item IDs are permanent. Renames → add the old ID to `aliases`.
6. Progress access goes through `src/services/progress/` only — no direct `localStorage` calls from components.
7. Phase 3/4 (auth, database, deployment, paid services) require explicit owner approval.
8. Preserve CC BY 4.0 attribution (Donne Martin) and never imply endorsement. The same applies to awesome-low-level-design (GPL-3.0, Ashish Pratap Singh and contributors) and awesome-system-design-resources (GPL-3.0, Ashish Pratap Singh; the algomaster.io articles it links to are copyrighted and must never be copied or paraphrased into the site); because the site includes that code, The Design Desk is GPL-3.0 (`LICENSING.md`, DECISIONS D-027).
9. Supplementary content (original platform writing: lessons, problems, OOD solutions, paper notes, glossary, flashcards, estimation exercises) lives only in `web/supplementary/` (format: `web/supplementary/AUTHORING.md`) and `web/curriculum/supplementary.mjs`. They must stay labelled, cite sources, and remain excluded from coverage metrics. Never move supplementary text into the primer's files or present it as primer content.
10. **Never modify files under `sources/`** (vendored third-party sources: awesome-low-level-design and awesome-system-design-resources). They are byte-identical copies of an upstream commit recorded in `sources/README.md`; to update, re-vendor from upstream as that file describes. Show upstream defects as they are and explain them in supplementary notes; never fix vendored code in place. Do not execute vendored code.

## Commands (run in `web/`)
```
npm install
npm run content     # regenerate content + planning inventories
npm run validate    # coverage checks; writes planning/coverage-report.md
npm run dev         # http://localhost:5173
npm test            # vitest unit tests
npm run build       # content + validate + production build + offline manifest
npm run check-supplementary  # lint web/supplementary (ids, links, diagrams) + run the .py solutions
npm run check-links          # contacts every external resource URL once; writes planning/link-check.json
```

## Conventions
- JavaScript (ESM), React function components, hooks. No TypeScript.
- Styles: `src/styles/*.css` with tokens in `tokens.css`; class names are kebab-case and component-scoped by prefix.
- Icons: `lucide-react` only.
- Generated files under `src/content/generated/` and `public/content-assets|downloads/` are build artifacts — never edit by hand.
- Keep `planning/implementation-status.md`, `TASKS.md`, `DECISIONS.md` and `TEST_REPORT.md` current after each milestone.
