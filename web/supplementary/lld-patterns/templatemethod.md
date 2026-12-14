# Template Method Pattern

Template Method is a **behavioral** pattern that writes the skeleton of an algorithm once, in a base-class method, and lets subclasses fill in particular steps. The order of steps and the shared parts stay in one place. Every report export here follows the same outline — prepare, write the header, write the rows, write the footer, finalise — and only the format differs.

## Intent

The base class owns the *template method*, which calls a series of step methods. Steps come in two kinds:

* **Abstract steps** that every subclass must implement.
* **Hooks** with a sensible default that subclasses may override.

Control is inverted: the base class calls the subclass's code, not the other way round.

In Python, `abc.ABC` with `@abstractmethod` enforces the required steps — a subclass that misses one raises `TypeError` when you try to instantiate it. Python cannot stop a subclass from overriding the template method itself; `typing.final` is only a hint for type checkers, so this relies on discipline.

## When to use it

* Several classes share an algorithm's structure but differ in some steps.
* The sequence should not be copied, and drift apart, in each variant.
* Frameworks with lifecycle hooks: `unittest.TestCase` running `setUp()`, the test and `tearDown()` is a familiar Python example.

## When not to use it

* It is built on inheritance, so variation is limited to the steps the base class chose to expose, and combining variations (CSV *and* compressed) needs more subclasses.
* Changing the template affects every subclass, so deep hierarchies become fragile.
* When steps vary independently, pass in [strategy](supp:lld-patterns/strategy) objects or plain functions instead; composition is more flexible.

## How the example works

* `ReportData` (`report_data.py`) stores rows as dictionaries and takes the column headers from the first row's keys. `get_data()` and `get_headers()` return copies, and `get_row_count()` counts rows.
* `AbstractReportExporter` (`abstract_report_exporter.py`) defines `export_report(data, filename)`, which calls `_prepare_export()` (hook), `_write_header()` (abstract), `_write_data()` (abstract), `_write_footer()` (hook that prints the row count) and `_finalize_export()` (abstract).
* `CsvReportExporter` writes comma-separated lines and keeps both default hooks.
* `PdfReportExporter` and `ExcelReportExporter` override `_prepare_export()` and extend `_write_footer()` by calling `super()` and adding their own line; Excel prints cell addresses for each value.
* `report_app_template_method.py` builds four employee rows and exports them in all three formats.

Flaws: everything is printed, no file is written. In `ExcelReportExporter` the header cells are labelled A1, A2, A3 — down one column — while data rows use columns A, B, C; the header should be A1, B1, C1. Keys that first appear in later rows are silently ignored.

## In interviews

* Report or document exporters, and data-pipeline steps (extract, transform, load).
* A board-game loop (set up, take turns until someone wins, announce the result) shared by chess and tic-tac-toe.
* Payment processing (validate, authorise, capture, notify) with provider-specific steps, or the classic tea-versus-coffee recipe.
* **Common mistake:** letting subclasses override the template method itself and break the fixed order, or using inheritance when the steps vary independently.

## Related patterns

* [Strategy](supp:lld-patterns/strategy) — swaps the whole algorithm through composition; Template Method varies steps through inheritance.
* [Factory Method](supp:lld-patterns/factory) — often one step inside a template method, specialised to create an object.
* [Builder](supp:lld-patterns/builder) — a builder's director also fixes the order of steps, but to construct an object rather than run a process.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Template Method".
* [Template Method — Refactoring.Guru](https://refactoring.guru/design-patterns/template-method)
* [Template method pattern — Wikipedia](https://en.wikipedia.org/wiki/Template_method_pattern)
* [abc — Abstract Base Classes, Python documentation](https://docs.python.org/3/library/abc.html)
