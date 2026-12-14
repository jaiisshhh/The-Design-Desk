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
- Known upstream defect, left as is: `problems/traffic-signal.md` references `class-diagrams/trafficsignalsystem-class-diagram.png`, which does not exist upstream (the similarly named `trafficcontrolsystem-class-diagram.png` shows a different design). The site says the diagram is missing upstream.
- Not affiliated with or endorsed by the author.

To update: clone upstream at the new commit, copy the same subset over this folder, verify with a byte comparison, update the commit above, then run `npm run content && npm run validate` in `web/`.
