# Flyweight Pattern

Flyweight is a **structural** pattern for saving memory when a program needs a very large number of similar objects. It splits each object's data into *intrinsic* state, which is shared and never changes (a character's symbol, font, size and colour), and *extrinsic* state, which differs per use (where the character sits on the page). One shared object is kept per distinct intrinsic state, and the extrinsic state is passed in whenever the object is used.

## Intent

Share fine-grained objects instead of duplicating them. A flyweight factory caches objects by their intrinsic key and hands back the existing one when the same key is requested again.

## When to use it

* Hundreds of thousands of objects or more, with most of their data duplicated: glyphs in an editor, trees or particles in a game, map tiles.
* The shared part can be made immutable, and the varying part can be stored elsewhere or computed.

## When not to use it

* With a modest number of objects the extra complexity buys nothing; measure memory first.
* Shared objects must be immutable. If one caller changes a flyweight, every user of it changes.
* Callers now carry the extrinsic state, which complicates code.
* The cache can grow without limit and needs locking if threads share it.

Python already does some of this for you: small integers and many strings are shared, `sys.intern()` shares strings explicitly, and `__slots__` cuts per-object overhead. A cached function makes a perfectly good flyweight factory:

```python
@functools.cache
def glyph(symbol, font, size, color):
    return CharacterGlyph(symbol, font, size, color)
```

## How the example works

* `CharacterFlyweight` (`character_flyweight.py`) is the flyweight interface. Its `draw(x, y)` receives the extrinsic position as arguments.
* `CharacterGlyph` (`character_glyph.py`) stores the intrinsic state — symbol, font family, font size and colour — and prints it together with the position it is drawn at.
* `flyweight_demo.py` adds "Hello" in 12-point black Arial and "World" in 14-point blue Times New Roman through `TextEditorClient.add_character(...)`, renders everything, and prints the number of unique flyweights.

**Important:** in the upstream repository `character_flyweight_factory.py` and `text_editor_client.py` are empty, and `__init__.py` imports classes from both, so the package and the demo fail with an `ImportError`. The two missing pieces are exactly the heart of the pattern:

* a factory holding a dict keyed by `(symbol, font, size, color)` that returns the cached glyph or creates and stores a new one;
* a client that keeps a list of `(glyph, x, y)` entries and, in `render()`, calls `glyph.draw(x, y)` for each.

With the demo's data that would mean 9 flyweights for 10 characters (only the two `l`s in "Hello" share one, because "World" uses another font) — a reminder that the savings only matter at scale.

## In interviews

* Designing a text editor or word processor.
* Games with many identical units, bullets or trees, or map-rendering systems.
* Usually a follow-up about memory with millions of objects.
* **Common mistake:** storing extrinsic state such as position inside the shared object, or making flyweights mutable.

## Related patterns

* [Singleton](supp:lld-patterns/singleton) — one instance overall, versus one shared instance per intrinsic key.
* [Factory Method](supp:lld-patterns/factory) — the flyweight factory is a caching factory.
* [Composite](supp:lld-patterns/composite) — flyweights are often the leaves of a large composite tree, such as characters in a document.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Flyweight".
* [Flyweight — Refactoring.Guru](https://refactoring.guru/design-patterns/flyweight)
* [Flyweight pattern — Wikipedia](https://en.wikipedia.org/wiki/Flyweight_pattern)
* [sys.intern — Python documentation](https://docs.python.org/3/library/sys.html#sys.intern)
