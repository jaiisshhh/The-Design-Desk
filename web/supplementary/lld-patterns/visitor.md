# Visitor Pattern

Visitor is a **behavioral** pattern for adding new operations to a set of element classes without editing those classes. Each operation lives in its own visitor class, with one method per element type; each element has an `accept(visitor)` method that calls the matching visitor method. This two-step call, which selects behaviour by both the visitor's type and the element's type, is known as *double dispatch*.

## Intent

Keep a stable family of element classes closed for modification while making it easy to add operations over them: pricing, exporting, validating, rendering. Visitors can also accumulate results (a running total, a generated document) while they walk a structure.

## When to use it

* The element hierarchy rarely changes, but new operations arrive often: syntax-tree nodes in a compiler, items in a shopping cart, nodes in a file system or document.
* An operation needs different logic per element type, and you do not want that logic scattered across every element class.
* You need to gather state across a traversal of a [composite](supp:lld-patterns/composite) structure.

## When not to use it

* The trade-off runs the other way when element types change: every new element forces a new method on *every* visitor.
* Visitors usually need access to element internals, which weakens encapsulation.
* Python has no method overloading, so methods are named per type (`visit_circle`, `visit_rect`), and every element needs `accept` boilerplate.
* Python offers lighter alternatives: `functools.singledispatch` chooses a function by the type of its first argument, and a `match` statement with class patterns (Python 3.10+) handles a small, closed set of types in one place.

## How the example works

**There is no upstream example code for this pattern**: in the upstream repository, `design-patterns/python/visitor/` contains only an empty `__init__.py`. The example below this note, `visitor.py`, was written for this site.

* `ShapeVisitor` is the abstract visitor, generic in its result type, with one abstract method per element type: `visit_circle(c)` and `visit_rect(r)`. Because both are abstract, a visitor that leaves one out cannot be instantiated; Python raises `TypeError`.
* `Shape` is the element interface with `accept(visitor)`. `Circle(r)` and `Rect(w, h)` are frozen dataclasses whose `accept()` calls `visitor.visit_circle(self)` or `visitor.visit_rect(self)` — the element's half of double dispatch.
* `AreaVisitor` and `PerimeterVisitor` return floats; `JsonExportVisitor` returns a dict per shape, ready for `json.dumps()`.
* `apply(visitor, shapes)` is the client: it calls `accept` on each shape and collects the results.
* `main()` runs all three visitors over two circles and a rectangle, asserts the areas, perimeters and exported JSON, and checks that an incomplete visitor cannot be created.

The core, from `visitor.py`:

```python
@dataclass(frozen=True)
class Circle(Shape):
    r: float

    def accept(self, visitor: ShapeVisitor[R]) -> R:
        return visitor.visit_circle(self)


class AreaVisitor(ShapeVisitor[float]):
    def visit_circle(self, c: Circle) -> float:
        return math.pi * c.r ** 2

    def visit_rect(self, r: Rect) -> float:
        return r.w * r.h
```

Adding an operation means writing one new visitor, as `PerimeterVisitor` and `JsonExportVisitor` do; `Circle` and `Rect` stay untouched.

## In interviews

* Tax or discount calculation over cart items of different kinds (books, electronics, groceries).
* Operations over a file system tree: total size, search, export.
* Compilers and expression evaluators (evaluate, pretty-print, type-check), or report generation over different employee types.
* **Common mistake:** choosing Visitor while the element hierarchy is still changing, or writing `isinstance` chains and calling them a visitor — though in Python, a clear `match` statement may honestly be the better design.

## Related patterns

* [Composite](supp:lld-patterns/composite) — the structure visitors most often walk.
* [Iterator](supp:lld-patterns/iterator) — supplies elements one by one; a visitor decides what to do with each, by type.
* [Strategy](supp:lld-patterns/strategy) — swaps one algorithm inside a context; a visitor bundles one operation across many element types.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Visitor".
* [Visitor — Refactoring.Guru](https://refactoring.guru/design-patterns/visitor)
* [Visitor pattern — Wikipedia](https://en.wikipedia.org/wiki/Visitor_pattern)
* [functools.singledispatch — Python documentation](https://docs.python.org/3/library/functools.html#functools.singledispatch)
* [abc — Abstract Base Classes — Python documentation](https://docs.python.org/3/library/abc.html)
