# Bridge Pattern

Bridge is a **structural** pattern for a class hierarchy that varies along two independent dimensions. Without it you end up with a subclass for every combination — `VectorCircle`, `RasterCircle`, `VectorRectangle`, `RasterRectangle` — and the count multiplies each time either dimension grows. Bridge splits the dimensions into two separate hierarchies and connects them with composition.

## Intent

Decouple an *abstraction* (what the client works with, such as a shape) from its *implementation* (how the platform-specific work gets done, such as rendering), so each side can be extended on its own. The abstraction holds a reference to an implementor object; that reference is the "bridge".

## When to use it

* Two orthogonal axes of variation: shapes × renderers, remote controls × devices, message types × transport channels.
* The implementation should be chosen, or even swapped, at runtime.
* You expect to add to both axes and want each addition to be one class, not one per combination. With 5 shapes and 4 renderers, Bridge needs 9 concrete classes instead of 20.

## When not to use it

* If only one dimension really varies, Bridge is extra indirection for nothing; plain polymorphism is enough.
* You must identify the split up front, and the implementor interface has to serve every abstraction. In this example, adding a `Triangle` means adding `render_triangle()` to `Renderer` and every renderer, so the two sides are less independent than the diagram suggests. A more robust implementor exposes primitives (`draw_line`, `draw_arc`) that any shape can combine.
* More objects and indirection make simple code harder to follow.

## How the example works

* `Renderer` (`renderer.py`) is the implementor interface with `render_circle(radius)` and `render_rectangle(width, height)`.
* `VectorRenderer` and `RasterRenderer` are concrete implementors; they print "Drawing" and "Painting" respectively.
* `Shape` (`shape.py`) is the abstraction. It receives a `Renderer` in its constructor and declares `draw()` and `resize(factor)`.
* `Circle` and `Rectangle` are refined abstractions. They store their own dimensions; `draw()` delegates to `self._renderer`, and `resize()` scales the dimensions.
* `bridge_demo.py` builds all four shape/renderer combinations from just four concrete classes, resizes a vector circle and a raster rectangle, then loops over a mixed list to show any shape works with any renderer.

## In interviews

* Notification systems: notification kinds (alert, reminder, promotion) × delivery channels (email, SMS, push).
* The classic remote control × device (TV, radio) problem.
* Payment methods × payment gateways, or report types × output formats.
* **Common mistake:** building a bridge when there is only one implementation, or confusing Bridge with Adapter (Bridge is planned; Adapter repairs a mismatch).

## Related patterns

* [Adapter](supp:lld-patterns/adapter) — retrofits an incompatible class; Bridge is designed in from the start.
* [Strategy](supp:lld-patterns/strategy) — the same "object holds a swappable collaborator" shape. Strategy swaps one algorithm; Bridge separates a whole implementation layer for an abstraction that is itself subclassed.
* [Abstract Factory](supp:lld-patterns/abstractfactory) — can create the right implementor for the current platform.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Bridge".
* [Bridge — Refactoring.Guru](https://refactoring.guru/design-patterns/bridge)
* [Bridge pattern — Wikipedia](https://en.wikipedia.org/wiki/Bridge_pattern)
