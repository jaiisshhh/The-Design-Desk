"""Corrected version of the Flyweight example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/flyweight/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Upstream character_flyweight_factory.py and text_editor_client.py are empty, yet
  __init__.py imports from both, so the package and the demo fail with an ImportError.
  This file supplies both: CharacterFlyweightFactory caches glyphs in a dict keyed by
  (symbol, font_family, font_size, color), and TextEditorClient stores (glyph, x, y)
  entries and draws each one in render().
- CharacterGlyph had public, mutable attributes, so changing one shared glyph would
  silently restyle every character using it; it is now a frozen dataclass (immutable,
  with __slots__ to keep each object small).
- The demo modules are collapsed into this one file.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import FrozenInstanceError, dataclass


class CharacterFlyweight(ABC):
    __slots__ = ()

    @abstractmethod
    def draw(self, x: int, y: int) -> None:
        """Draw using intrinsic state (stored) plus extrinsic position (passed in)."""


@dataclass(frozen=True, slots=True)
class CharacterGlyph(CharacterFlyweight):
    """Intrinsic, shared, immutable state only. Position is never stored here."""

    symbol: str
    font_family: str
    font_size: int
    color: str

    def draw(self, x: int, y: int) -> None:
        print(f"Rendering {self.symbol} at ({x}, {y}) with font {self.font_family}, "
              f"size {self.font_size}, color {self.color}")


class CharacterFlyweightFactory:
    """Returns the cached glyph for a key, creating it only the first time."""

    def __init__(self) -> None:
        self._flyweights: dict[tuple[str, str, int, str], CharacterGlyph] = {}

    def get_flyweight(self, symbol: str, font_family: str, font_size: int, color: str) -> CharacterGlyph:
        key = (symbol, font_family, font_size, color)
        glyph = self._flyweights.get(key)
        if glyph is None:
            glyph = CharacterGlyph(symbol, font_family, font_size, color)
            self._flyweights[key] = glyph
        return glyph

    def get_flyweight_count(self) -> int:
        return len(self._flyweights)


class TextEditorClient:
    """Keeps the extrinsic state (positions) and a reference to a shared glyph per character."""

    def __init__(self, factory: CharacterFlyweightFactory | None = None) -> None:
        self.factory = factory or CharacterFlyweightFactory()
        self.characters: list[tuple[CharacterGlyph, int, int]] = []

    def add_character(self, symbol: str, font_family: str, font_size: int, color: str,
                      x: int, y: int) -> None:
        glyph = self.factory.get_flyweight(symbol, font_family, font_size, color)
        self.characters.append((glyph, x, y))

    def render(self) -> None:
        for glyph, x, y in self.characters:
            glyph.draw(x, y)

    def get_flyweight_count(self) -> int:
        return self.factory.get_flyweight_count()


def main() -> None:
    editor = TextEditorClient()
    # First line: "Hello" in Arial, size 12, black
    for i, ch in enumerate("Hello"):
        editor.add_character(ch, "Arial", 12, "black", i * 10, 0)
    # Second line: "World" in Times New Roman, size 14, blue
    for i, ch in enumerate("World"):
        editor.add_character(ch, "Times New Roman", 14, "blue", i * 15, 20)

    print("Rendering text:")
    editor.render()
    count = editor.get_flyweight_count()
    print(f"\nNumber of unique character flyweights: {count}")

    glyphs = [glyph for glyph, _, _ in editor.characters]
    assert len(glyphs) == 10 and count == 9
    assert len({id(g) for g in glyphs}) == 9  # 10 characters, 9 distinct objects
    hello_l1, hello_l2, world_l = glyphs[2], glyphs[3], glyphs[8]
    assert hello_l1 is hello_l2  # same key -> the very same object
    assert hello_l1 is not world_l  # same symbol, different font -> different flyweight
    assert glyphs[4] is not glyphs[6]  # Arial "o" vs Times "o"
    # Position lives in the client, not in the glyph.
    assert editor.characters[3][1:] == (30, 0) and not hasattr(hello_l1, "x")

    # Asking the factory again returns the cached object; nothing new is created.
    assert editor.factory.get_flyweight("l", "Arial", 12, "black") is hello_l1
    assert editor.get_flyweight_count() == 9

    # Shared objects are immutable.
    try:
        hello_l1.color = "red"  # type: ignore[misc]
    except FrozenInstanceError:
        pass
    else:
        raise AssertionError("glyphs must be immutable")

    # Savings show at scale: 10,000 characters of "Hello" share 4 glyphs (H, e, l, o).
    big = TextEditorClient()
    for i in range(10_000):
        big.add_character("Hello"[i % 5], "Arial", 12, "black", i, 0)
    assert len(big.characters) == 10_000 and big.get_flyweight_count() == 4
    print("10,000 characters use", big.get_flyweight_count(), "flyweights.")
    print("\nAll flyweight checks passed.")


if __name__ == "__main__":
    main()
