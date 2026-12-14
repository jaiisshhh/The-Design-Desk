# Memento Pattern

Memento is a **behavioral** pattern for saving an object's state and restoring it later — the snapshot behind undo, checkpoints and "cancel" buttons — without exposing the object's internals to whoever stores the snapshots.

## Intent

Three roles keep responsibilities apart:

* The **originator** (here `TextEditor`) creates a memento of its own state and can restore from one.
* The **memento** (`TextEditorMemento`) is the snapshot.
* The **caretaker** (`TextEditorUndoManager`) keeps mementos and hands them back, but never looks inside.

Because only the originator reads or writes mementos, it can change its internal fields without breaking the undo machinery.

## When to use it

* Undo and redo in editors and drawing tools.
* Checkpoints and rollback: game save points, a dialog's "cancel", transactions in an in-memory store.
* Any time you need "put it back exactly as it was" and the state is reasonably small.

## When not to use it

* Large state saved on every change uses a lot of memory. Store diffs, or use [commands](supp:lld-patterns/command) that know how to reverse themselves.
* Mutable state must be deep-copied into the memento; a shallow snapshot shares lists or dicts with the live object and is silently corrupted later.
* The caretaker needs a size limit, or history grows forever.
* Python has no truly private fields, so "the caretaker never looks inside" is a convention rather than something the language enforces.

## How the example works

* `TextEditor` (`text_editor.py`) holds `content`. `type()` appends text, `save()` returns a `TextEditorMemento` of the current content, and `restore()` copies a memento's state back.
* `TextEditorMemento` (`text_editor_memento.py`) is a one-field dataclass holding the saved string. Strings are immutable, so storing one is safe.
* `TextEditorUndoManager` (`text_editor_undo_manager.py`) keeps a list of mementos; `save(editor)` appends one, and `undo(editor)` pops the newest and restores it, or prints "Nothing to undo."
* `text_editor_naive.py` shows the editor without undo. `text_editor_undo_v1.py` types three pieces of text, saving after each, then undoes four times. `text_editor_undo_v2.py` undoes, types something different, and undoes repeatedly.

**Flaw:** snapshots are taken *after* each change, so the newest memento equals the current text. In v1 the first undo leaves "Hello World!" unchanged, the next two give "Hello World" and "Hello", and the empty document can never be restored. Saving *before* each change gives the expected behaviour:

```python
undo_manager.save(editor)   # snapshot first
editor.type(" World")       # then change
```

There is also no redo stack.

## In interviews

* Text editor undo/redo, or a drawing app's history.
* Game save points and level checkpoints.
* An in-memory key–value store supporting `BEGIN`, `ROLLBACK` and `COMMIT`.
* **Common mistake:** confusing Memento (a snapshot of state) with Command (an operation that can be reversed), or storing references to mutable state instead of copies.

## Related patterns

* [Command](supp:lld-patterns/command) — undoes by running an inverse operation; commands often keep a memento to make that reliable.
* [Prototype](supp:lld-patterns/prototype) — cloning an object is one way to produce a snapshot.
* [Iterator](supp:lld-patterns/iterator) — a memento can record an iterator's position so a traversal can resume.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Memento".
* [Memento — Refactoring.Guru](https://refactoring.guru/design-patterns/memento)
* [Memento pattern — Wikipedia](https://en.wikipedia.org/wiki/Memento_pattern)
