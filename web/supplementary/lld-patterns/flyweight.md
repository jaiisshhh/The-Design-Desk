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

Python already does some of this for you: small integers and many strings are shared, `sys.intern()` shares strings explicitly, and `__slots__` cuts per-object overhead. A cached function makes a perfectly good flyweight factory (the example below uses an explicit factory class instead):

```python
@functools.cache
def glyph(symbol, font, size, color):
    return CharacterGlyph(symbol, font, size, color)
```

## How the example works

The page shows upstream's example (`design-patterns/python/flyweight/`) followed by a corrected version written for this site, `flyweight.py`; this section walks through the corrected one.

* `CharacterFlyweight` is the flyweight interface. Its `draw(x, y)` receives the extrinsic position as arguments.
* `CharacterGlyph` stores the intrinsic state — symbol, font family, font size and colour — and prints it together with the position it is drawn at. It is a dataclass declared with `frozen=True`, so assigning to a field raises `FrozenInstanceError`, and `slots=True`, which keeps each instance small.
* `CharacterFlyweightFactory.get_flyweight()` looks up a dict keyed by `(symbol, font_family, font_size, color)` and creates a glyph only on the first request; `get_flyweight_count()` reports how many exist.
* `TextEditorClient` holds the extrinsic state: `add_character()` asks its factory for a glyph and appends `(glyph, x, y)` to `characters`, and `render()` calls `glyph.draw(x, y)` for each entry.
* `main()` renders "Hello" in 12-point black Arial and "World" in 14-point blue Times New Roman and asserts 9 flyweights for 10 characters: only the two `l`s in "Hello" share one (checked with `is`). It also checks immutability and that 10,000 characters of "Hello" need only 4 flyweights — the savings only matter at scale.

### The upstream example

Upstream ships the interface, `CharacterGlyph` and a demo, but the factory and client modules — the heart of the pattern — are empty, and `__init__.py` imports from both, so the demo fails with an `ImportError`. Its `CharacterGlyph` also has mutable attributes, so one caller could restyle every character sharing a glyph. The "What changed" list in the corrected version gives every fix.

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
* [dataclasses (frozen and slots) — Python documentation](https://docs.python.org/3/library/dataclasses.html)
