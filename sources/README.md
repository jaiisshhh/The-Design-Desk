# Vendored third-party sources

Content in this folder comes from other open-source projects. It is kept **unmodified** (byte-identical
to upstream) so it can be audited and updated; The Design Desk's content pipeline (`web/scripts/build-content.mjs`)
renders it on the site with attribution. Do not edit files under `sources/` — re-vendor from upstream instead.

## awesome-low-level-design

- Upstream: https://github.com/ashishps1/awesome-low-level-design
- Author: Ashish Pratap Singh and contributors
- License: GNU General Public License v3.0 — see `awesome-low-level-design/LICENSE`
- Vendored commit: `965c735744c4b8c538e986b55557ca9438700fc1` (2026-12-05)
- Subset vendored (everything else in upstream is not used by this site):
  - `README.md`, `LICENSE`, `images/` (the two images the README shows)
  - `problems/*.md` (33 problem write-ups) and `class-diagrams/*.png` (36 UML class diagrams)
  - `solutions/python/**/*.py` (Python solutions only; the per-solution `README.md` files duplicate `problems/*.md` and were not vendored)
  - `design-patterns/python/**` (Python design-pattern examples)
  - `oop/python/**` (Python OOP concept notes)
- Known upstream defects, left as is (the site explains each one where it shows the file):
  - `problems/traffic-signal.md` references `class-diagrams/trafficsignalsystem-class-diagram.png`, which does not exist upstream (the similarly named `trafficcontrolsystem-class-diagram.png` shows a different design). The site says the diagram is missing upstream.
  - 13 design-pattern examples are missing, fail to run or have flaws. They are listed in `KNOWN_ISSUES` in `web/curriculum/lld.mjs`; each pattern page explains the problem under "The upstream example" and shows a corrected version from `web/supplementary/lld-patterns/`.
  - `design-patterns/python/README.md` lists Adapter under "Creational Patterns" and Abstract Factory under "Structural Patterns" (the other way round is correct), and `design-patterns/python/adapter/README.md` describes different method names from the adapter code. The Abstract Factory and Adapter notes point this out.
- Not affiliated with or endorsed by the author.

## awesome-system-design-resources

- Upstream: https://github.com/ashishps1/awesome-system-design-resources
- Author: Ashish Pratap Singh
- License: GNU General Public License v3.0 — see `awesome-system-design-resources/LICENSE`
- Vendored commit: `a2b05176b75e3baa90cc975d3c993b353a8f96f9` (2026-12-05)
- Subset vendored: `README.md`, `LICENSE`, `diagrams/` (2 images) and `implementations/python/**` (11 Python files). The Java implementations (`implementations/java/`) duplicate the Python ones and were not vendored.
- How the site uses it (see `web/curriculum/asdr.mjs` and DECISIONS D-029): the README is rendered unmodified on `/docs/awesome-system-design-resources`; its structure becomes the Topic map (`/topics`), where every README link is mapped to the lessons that teach it; the Python files are shown under the rate limiting, load balancing and consistent hashing lessons. The README links mostly to algomaster.io articles, which are third-party, copyrighted pages: the site links to them and never copies them.
- Known upstream defects, left as is (explained on the pages that show them, from the notes in `web/curriculum/asdr.mjs` `CODE`):
  - `rate_limiting/sliding_window_counter.py` keeps a stale previous-window count after an idle gap; `rate_limiting/leaky_bucket.py` drains more slowly than its configured rate; `load_balancing_algorithms/least_response_time.py` can starve a server after one slow response. Corrected versions are in `web/supplementary/asdr-code/`.
  - `load_balancing_algorithms/round_robin.py.py` has a doubled extension.
  - In `README.md`, "Design Autocomplete for Search Engines" links to the "Design Instagram" article.
- Not affiliated with or endorsed by the author.

To update either source: clone upstream at the new commit, copy the same subset over this folder, verify with a byte comparison, update the commit above, then run `npm run content && npm run validate` in `web/`.
