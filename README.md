# The Design Desk

**A structured, interactive place to learn system design — from your first load balancer to a full mock interview.**

The Design Desk turns [The System Design Primer](https://github.com/donnemartin/system-design-primer) by Donne Martin and contributors into a guided course. Every topic, diagram, interview question and solution from the primer is here, reorganized into a prerequisite-ordered curriculum with time estimates, practice tools and progress tracking. Topics the primer doesn't cover are added as clearly labelled supplementary lessons.

> The primer's original README now lives in [`PRIMER.md`](PRIMER.md). The website's lessons are generated from it.

---

## What you can do

### Learn in order
- **Roadmap**: every topic as a graph of prerequisites, grouped into stages, with your progress on each node. On phones it becomes a step-by-step list.
- **Learning paths**: *Complete Mastery*, *Beginner Foundations*, *Interview Preparation*, *Quick Revision*, *Beyond the Primer* and *Problem Practice*. Paths share the same lessons, so finishing a lesson counts in every path.
- **Lessons** built for long reading sessions:
  - a curriculum sidebar on one side and an "on this page" contents list on the other;
  - zoomable original diagrams and code with copy buttons;
  - estimated reading time and a study timer;
  - key takeaways, short knowledge checks and personal notes;
  - focus mode and read-aloud.

### Practise interviews
- **Worked system design problems**: the primer's eight plus supplementary ones such as chat, notifications, video streaming, ride-hailing and payments. Each follows the four-step method.
- **Practice mode**: hides the solution and gives you a timer, a requirements checklist, hints, a drawing board for your architecture and a notes area. You reveal the solution when you're ready to compare.
- **Mock interviews**: a timed 45-minute session in phases, with follow-up prompts and a self-assessment rubric.
- **Object-oriented design**: classic problems with the original Python code, a class model, and fundamentals such as SOLID principles and design patterns.
- **Estimation practice**: back-of-the-envelope exercises that check your answer and show the worked solution.

### Remember it
- **Daily review**: due flashcards mixed with quiz questions from lessons you finished earlier.
- **Flashcards**: the primer's original Anki decks plus a supplementary deck, with spaced repetition.
- **Revision center**: key definitions, every comparison table, numbers to know, and a gallery of all diagrams.
- **Notebook**: your highlights and notes, exportable as Markdown.
- **Cheat sheet**: pin definitions, tables and diagrams into a printable page.
- **Print / save as PDF**: any lesson or whole module.

### Explore with the toolkit
- **Calculators**: capacity estimation, availability (downtime per number of nines), latency reference, storage units, Bloom filter sizing.
- **Simulations**:
  - load balancing strategies;
  - caching with eviction and TTLs;
  - sharding and consistent hashing;
  - replication lag;
  - CAP during a network partition;
  - message queues and back pressure;
  - rate limiting algorithms;
  - CDN request flow.

### Track progress, on any device
- **Dashboard**: completion by module and difficulty, study time, streaks, activity heatmap, weekly goals and weak areas.
- **Study planner**: a day-by-day schedule built from real lesson estimates, with revision and practice days.
- **Sync across devices**: create an account, then sign in on your phone and laptop to keep progress, notes and reviews in sync. Without an account, everything still works and is stored in your browser.
- **Search** everything with `Ctrl K` / `⌘ K`.
- **Themes and offline use**: light and dark themes, and offline reading.

---

## What's inside (at the time of writing)

| | |
|---|---|
| Modules / chapters | 17 / 36 |
| Lessons | 100 (65 from the primer, 35 supplementary) |
| System design problems with full solutions | 25 (8 from the primer, 17 supplementary) |
| Object-oriented design problems | 15 (6 from the primer, 9 supplementary) |
| Flashcards | 56 original + 150 supplementary |
| Estimation exercises | 25 |
| External resources | 334 cited by the primer + 236 cited by supplementary lessons |

**Original vs supplementary.** Content from the primer is shown as-is, with a link to its source. Everything written for this site carries a **Supplementary** label: extra lessons, problems, takeaways, quizzes, hints and simulations. Coverage of the primer is checked automatically: all 376 sections of the primer and its solutions are mapped to a page (see [`planning/coverage-report.md`](planning/coverage-report.md)).

---

## How it's built

| Part | Technology |
|---|---|
| Website | React 19 + Vite + React Router, plain CSS, lucide icons, MiniSearch (all search runs in the browser) |
| Content | A build-time pipeline turns the primer's Markdown, notebooks and Anki decks into lesson data (`web/scripts/build-content.mjs`) |
| Hosting | Vercel serves the site (deployed automatically when `main` is pushed) |
| Sync | Cloudflare Pages Functions (the `/api`) + D1 (SQLite) for accounts and progress; Vercel proxies `/api` to it so everything stays on one domain |

```
PRIMER.md, solutions/, images/, resources/   ← the System Design Primer (source of truth, unchanged)
web/                                          ← the website
  curriculum/      how the primer is organized into modules and lessons
  supplementary/   lessons and problems written for this site
  scripts/         content pipeline and validation
  src/             React app
  functions/       sync API (Cloudflare Pages Functions)
  migrations/      database schema
planning/                                     ← analysis, decisions, coverage and test reports
```

### Run it locally

```bash
cd web
npm install
npm run dev            # http://localhost:5173 (generates content on first run)
npm test               # unit tests
npm run build          # content + validation + production build
```

For sync locally (site + API at http://127.0.0.1:8788): `npm run build:app && npm run api:dev`. Deploying: pushing `main` to GitHub redeploys the site on Vercel; `npm run deploy` redeploys the sync API on Cloudflare. Full developer documentation is in [`web/README.md`](web/README.md); sync details are in [`planning/sync.md`](planning/sync.md).

---

## Credits & license

- **Content**: [The System Design Primer](https://github.com/donnemartin/system-design-primer) © 2017 Donne Martin and contributors, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/) (see [`LICENSE.txt`](LICENSE.txt)). It has been reorganized into lessons and rendered as a website, and supplementary material is labelled.
- **Low-level design**: problems, class diagrams, Python solutions, OOP notes and design-pattern examples from [awesome-low-level-design](https://github.com/ashishps1/awesome-low-level-design) by Ashish Pratap Singh and contributors, licensed under GPL-3.0. A copy of the parts used is kept unmodified in [`sources/`](sources/README.md).
- **Topic map**: the structure and links of [awesome-system-design-resources](https://github.com/ashishps1/awesome-system-design-resources) by Ashish Pratap Singh (GPL-3.0), plus its Python reference implementations; vendored unmodified in [`sources/`](sources/README.md). The articles it links to are third-party pages and are not reproduced.
- **This site's license**: because it includes GPL-3.0 code, The Design Desk is released under GPL-3.0 ([`web/LICENSE`](web/LICENSE)). [`LICENSING.md`](LICENSING.md) explains which license covers which part.
- **Not affiliated**: The Design Desk is an independent learning project. It is not affiliated with or endorsed by the authors or contributors of these repositories.
- **Translations**: the primer's translations ([日本語](README-ja.md), [简体中文](README-zh-Hans.md), [繁體中文](README-zh-TW.md)) are available on the site under *About → Translations*.
