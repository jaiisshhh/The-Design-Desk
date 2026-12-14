# Iterator Pattern

Iterator is a **behavioral** pattern that lets clients step through the elements of a collection one at a time without knowing how the collection stores them. In Python the pattern is built into the language: every `for` loop, comprehension and call to `list()` or `sum()` runs on it, so the main lesson for Python learners is how to plug your own collections into that machinery.

## Intent

Move traversal out of the collection into a separate iterator object that remembers its position. The collection can then offer several traversal orders, and several traversals can run at once.

Python's version is the **iterator protocol**: an *iterable* has `__iter__()` returning an iterator; an *iterator* has `__next__()`, which raises `StopIteration` when done, plus an `__iter__()` that returns itself. A generator function (one that uses `yield`) builds such an iterator for you:

```python
class Playlist:
    def __init__(self):
        self.songs = []
    def __iter__(self):
        yield from self.songs
```

## When to use it

* Custom collections such as trees, graphs or paginated API results.
* More than one traversal order (in-order, breadth-first, shuffled).
* Lazy traversal of large or endless data, producing items only as they are needed.

## When not to use it

* Hand-written `has_next()`/`next()` classes are a Java habit. In Python they do not work with `for`, `zip()` or `itertools`; implement the protocol or write a generator.
* If callers only need to read a list, exposing a tuple or a read-only sequence is simpler than a custom iterator.
* Changing a collection while iterating over it is a classic bug; the iterator's position can skip or repeat items.

## How the example works

* `Iterator` (`iterator.py`) is a generic abstract class with `has_next()` and `next()`.
* `IterableCollection` (`iterable_collection.py`) declares `create_iterator()`.
* `Playlist` stores song titles in a list and offers `add_song()`, `get_song_at()`, `get_size()` and `create_iterator()`, which returns a `PlaylistIterator`.
* `PlaylistIterator` keeps an index into its playlist and reads songs through `get_song_at()` and `get_size()`, so it never touches the list directly.
* `MusicPlayer` wraps a playlist; `play_all()` loops `while iterator.has_next()`.
* `iterator_demo.py` adds five songs and plays them all.

Flaws: `playlist.py` and `playlist_iterator.py` import each other at module level, a circular import that makes importing the package fail with an `ImportError` before the demo runs (a `TYPE_CHECKING` guard or a string annotation would fix it). The classes also skip `__iter__`/`__next__`, so `for song in playlist` does not work.

## In interviews

* A music player with shuffle or repeat-one iterators.
* Paginated feeds, browser history, or a file-system walk over a [composite](supp:lld-patterns/composite) tree.
* Coding-round staples such as a binary-search-tree iterator or a zigzag iterator over two lists.
* **Common mistake:** in a Python interview, writing a Java-style iterator that cannot be used in a `for` loop.

## Related patterns

* [Composite](supp:lld-patterns/composite) — iterators are the usual way to traverse composite trees; `yield from` handles the recursion neatly.
* [Visitor](supp:lld-patterns/visitor) — an iterator supplies elements; a visitor applies a type-specific operation to each.
* [Factory Method](supp:lld-patterns/factory) — `create_iterator()` is a factory method that each collection overrides.
* [Memento](supp:lld-patterns/memento) — can capture an iterator's position so a traversal can resume later.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Iterator".
* [Iterator — Refactoring.Guru](https://refactoring.guru/design-patterns/iterator)
* [Iterator — Python glossary](https://docs.python.org/3/glossary.html#term-iterator)
* [PEP 255 — Simple Generators](https://peps.python.org/pep-0255/)
