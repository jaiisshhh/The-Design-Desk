# Decorator Pattern

Decorator is a **structural** pattern for adding responsibilities to an object by wrapping it in another object that has the same interface. Wrappers stack in any order and combination at runtime, so you avoid writing a subclass for every combination (`BoldItalicText`, `BoldUnderlinedText`, …). The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#decorator) shows a caching wrapper; this note looks at text formatting.

## Intent

Attach extra behaviour to individual objects dynamically. Each decorator holds a reference to a component, forwards calls to it, and adds its own work before or after.

**Not the same as Python's `@decorator` syntax.** Writing `@cache` above a function is shorthand for `f = cache(f)`: it rebinds a *function or class* at definition time to whatever another callable returns. That often wraps behaviour around functions, which is similar in spirit, but the design pattern wraps an *object instance* at runtime and implements the same interface as the object it wraps.

## When to use it

* Optional features that combine freely: formatting, compression plus encryption on a stream, caching, retries and metrics around a client, add-ons that change a price.
* You cannot or should not change the original class.
* Different instances need different combinations.

## When not to use it

* Many thin wrappers make stack traces and debugging harder.
* Identity and type checks break: the wrapper is not the wrapped object.
* Order matters and can surprise (compress-then-encrypt is not encrypt-then-compress).
* With a wide interface, every decorator must forward every method. Python's `__getattr__` can delegate automatically, but it hides the interface.
* If the combination is fixed, just write the combined code.

## How the example works

* `TextView` (`text_view.py`) is the component interface with one method, `show()`.
* `PlainTextView` is the concrete component; it returns its text unchanged.
* `TextDecorator` (`text_decorator.py`) is the base decorator: it *is* a `TextView` and *holds* a `TextView`, and by default `show()` simply delegates.
* `BoldDecorator`, `ItalicDecorator` and `UnderlineDecorator` call the wrapped `show()` and surround the result with `<b>`, `<i>` or `<u>` tags.
* `decorator_demo.py` applies single decorators, then stacks of two and three (`UnderlineDecorator(ItalicDecorator(BoldDecorator(...)))`), and finally shows that order matters: the innermost decorator's tag ends up innermost in the output.

Minor points: `TextDecorator` inherits from `ABC` but has no abstract methods, so it can be instantiated as a pass-through; and the concrete decorators define an `__init__` that only calls `super()`, which is unnecessary in Python.

## In interviews

* Coffee or pizza pricing with add-ons, where each wrapper adds to `cost()` and `description()`.
* Async or filtered sinks in a [logging framework](supp:ood/logger).
* Caching or retry wrappers around a data source, payment client or rate limiter.
* **Common mistake:** modelling add-ons as subclasses (combinatorial explosion), or writing a "decorator" that changes the interface, which makes it an adapter.

## Related patterns

* [Adapter](supp:lld-patterns/adapter) — changes the interface; Decorator keeps it.
* [Proxy](supp:lld-patterns/proxy) — same interface, but controls access and lifecycle; it is usually set up by the system, not stacked by the client.
* [Composite](supp:lld-patterns/composite) — many children to aggregate versus one child to embellish.
* [Strategy](supp:lld-patterns/strategy) — swaps an object's internal algorithm; Decorator changes behaviour from the outside.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Decorator".
* [Decorator — Refactoring.Guru](https://refactoring.guru/design-patterns/decorator)
* [Decorator pattern — Wikipedia](https://en.wikipedia.org/wiki/Decorator_pattern)
* [PEP 318 — Decorators for Functions and Methods](https://peps.python.org/pep-0318/)
