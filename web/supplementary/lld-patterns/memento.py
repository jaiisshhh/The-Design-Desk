"""Corrected version of the Memento example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/memento/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- The demos took each snapshot after the change, so the newest memento equalled the
  current text: the first undo did nothing and the empty document could never be
  restored. Snapshots are now taken before each change, so every undo goes back exactly
  one step, down to the empty document.
- Added a redo stack: undo() saves the current state for redo(), and a new save() clears
  it (upstream had no redo).
- undo() and redo() return False instead of only printing when there is nothing to do,
  so callers (and the asserts below) can tell.
- TextEditorMemento is a frozen dataclass, so a stored snapshot cannot be changed later.
- The naive, undo v1 and undo v2 demos are collapsed into one file, with asserts on the
  content after every step.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class TextEditorMemento:
    """The snapshot. Only TextEditor reads it; the undo manager just stores it."""

    state: str


class TextEditor:
    """Originator - creates mementos of its own content and restores from them."""

    def __init__(self) -> None:
        self.content = ""

    def type(self, new_text: str) -> None:
        self.content += new_text
        print(f"Typed: {new_text}")

    def get_content(self) -> str:
        return self.content

    def save(self) -> TextEditorMemento:
        return TextEditorMemento(self.content)

    def restore(self, memento: TextEditorMemento) -> None:
        self.content = memento.state
        print(f'Restored state to: "{self.content}"')


class TextEditorUndoManager:
    """Caretaker - keeps mementos for undo and redo without looking inside them."""

    def __init__(self) -> None:
        self.history: list[TextEditorMemento] = []
        self.redo_stack: list[TextEditorMemento] = []

    def save(self, editor: TextEditor) -> None:
        """Call this *before* changing the editor."""
        self.history.append(editor.save())
        self.redo_stack.clear()  # a new change invalidates anything that was undone

    def undo(self, editor: TextEditor) -> bool:
        if not self.history:
            print("Nothing to undo.")
            return False
        self.redo_stack.append(editor.save())
        editor.restore(self.history.pop())
        return True

    def redo(self, editor: TextEditor) -> bool:
        if not self.redo_stack:
            print("Nothing to redo.")
            return False
        self.history.append(editor.save())
        editor.restore(self.redo_stack.pop())
        return True


def naive_demo() -> None:
    print("--- Naive editor (no undo) ---")
    editor = TextEditor()
    editor.type("Hello")
    editor.type(" World")
    editor.type("!")
    print(f"Content: {editor.get_content()}")
    assert editor.get_content() == "Hello World!"


def undo_v1_demo() -> None:
    print("\n--- Undo v1 ---")
    editor = TextEditor()
    undo_manager = TextEditorUndoManager()

    for text in ("Hello", " World", "!"):
        undo_manager.save(editor)  # snapshot first...
        editor.type(text)  # ...then change
    print(f"Current content: {editor.get_content()}")
    assert editor.get_content() == "Hello World!"

    print("Undoing...")
    did_something = undo_manager.undo(editor)
    assert did_something and editor.get_content() == "Hello World"
    did_something = undo_manager.undo(editor)
    assert did_something and editor.get_content() == "Hello"
    did_something = undo_manager.undo(editor)
    assert did_something and editor.get_content() == ""  # the empty document
    did_something = undo_manager.undo(editor)  # nothing left: safe, content unchanged
    assert not did_something
    assert editor.get_content() == ""

    print("Redoing...")
    did_something = undo_manager.redo(editor)
    assert did_something and editor.get_content() == "Hello"
    did_something = undo_manager.redo(editor)
    assert did_something and editor.get_content() == "Hello World"
    did_something = undo_manager.redo(editor)
    assert did_something and editor.get_content() == "Hello World!"
    did_something = undo_manager.redo(editor)
    assert not did_something
    assert editor.get_content() == "Hello World!"


def undo_v2_demo() -> None:
    print("\n--- Undo v2 ---")
    editor = TextEditor()
    undo_manager = TextEditorUndoManager()

    undo_manager.save(editor)
    editor.type("The quick brown fox")
    undo_manager.save(editor)
    editor.type(" jumps over the lazy dog")
    print(f"Current content: {editor.get_content()}")

    print("Undoing...")
    undo_manager.undo(editor)  # removes " jumps over the lazy dog"
    assert editor.get_content() == "The quick brown fox"

    undo_manager.save(editor)
    editor.type(" is quick")
    print(f"Final content: {editor.get_content()}")
    assert editor.get_content() == "The quick brown fox is quick"
    did_something = undo_manager.redo(editor)  # the new change cleared the redo stack
    assert not did_something

    print("Undoing multiple times...")
    expected = ["The quick brown fox", "", ""]
    for want in expected:
        undo_manager.undo(editor)
        print(f"Content: {editor.get_content()!r}")
        assert editor.get_content() == want


if __name__ == "__main__":
    naive_demo()
    undo_v1_demo()
    undo_v2_demo()
