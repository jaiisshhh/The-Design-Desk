"""Corrected version of the Visitor example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/visitor/ (GPL-3.0,
Ashish Pratap Singh and contributors). Upstream ships no code for this pattern, so this
file is not derived from upstream code; it is released under GPL-3.0 like its neighbours.

What changed:
- Upstream visitor/ contains only an empty __init__.py, so there was nothing to run; this
  file provides a small example in the shape the note sketches: Circle and Rect elements
  with accept(), and AreaVisitor, PerimeterVisitor and JsonExportVisitor operations.
"""

from __future__ import annotations

import json
import math
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

R = TypeVar("R")


class ShapeVisitor(ABC, Generic[R]):
    """One operation over every shape type: one visit_<element> method per element class."""

    @abstractmethod
    def visit_circle(self, c: Circle) -> R: ...

    @abstractmethod
    def visit_rect(self, r: Rect) -> R: ...


class Shape(ABC):
    """Element interface."""

    @abstractmethod
    def accept(self, visitor: ShapeVisitor[R]) -> R:
        """Call the visitor method for this element's own type (double dispatch)."""


@dataclass(frozen=True)
class Circle(Shape):
    r: float

    def accept(self, visitor: ShapeVisitor[R]) -> R:
        return visitor.visit_circle(self)


@dataclass(frozen=True)
class Rect(Shape):
    w: float
    h: float

    def accept(self, visitor: ShapeVisitor[R]) -> R:
        return visitor.visit_rect(self)


class AreaVisitor(ShapeVisitor[float]):
    def visit_circle(self, c: Circle) -> float:
        return math.pi * c.r ** 2

    def visit_rect(self, r: Rect) -> float:
        return r.w * r.h


# Adding an operation means adding a visitor; Circle and Rect stay untouched.
class PerimeterVisitor(ShapeVisitor[float]):
    def visit_circle(self, c: Circle) -> float:
        return 2 * math.pi * c.r

    def visit_rect(self, r: Rect) -> float:
        return 2 * (r.w + r.h)


class JsonExportVisitor(ShapeVisitor[dict[str, Any]]):
    def visit_circle(self, c: Circle) -> dict[str, Any]:
        return {"type": "circle", "r": c.r}

    def visit_rect(self, r: Rect) -> dict[str, Any]:
        return {"type": "rect", "w": r.w, "h": r.h}


def apply(visitor: ShapeVisitor[R], shapes: list[Shape]) -> list[R]:
    """The client: walk the structure and let each element dispatch to the visitor."""
    return [shape.accept(visitor) for shape in shapes]


def main() -> None:
    shapes: list[Shape] = [Circle(1.0), Rect(3.0, 4.0), Circle(0.5)]

    areas = apply(AreaVisitor(), shapes)
    perimeters = apply(PerimeterVisitor(), shapes)
    exported = json.dumps(apply(JsonExportVisitor(), shapes))

    print("Areas:     ", [round(a, 3) for a in areas])
    print("Perimeters:", [round(p, 3) for p in perimeters])
    print("JSON:      ", exported)

    assert math.isclose(areas[0], math.pi)
    assert areas[1] == 12.0
    assert math.isclose(areas[2], math.pi / 4)
    assert math.isclose(perimeters[0], 2 * math.pi)
    assert perimeters[1] == 14.0
    assert math.isclose(sum(areas), 12.0 + 1.25 * math.pi)
    assert json.loads(exported) == [
        {"type": "circle", "r": 1.0},
        {"type": "rect", "w": 3.0, "h": 4.0},
        {"type": "circle", "r": 0.5},
    ]

    # Double dispatch picks the method by element type, not by position or isinstance checks.
    assert Rect(2.0, 2.0).accept(AreaVisitor()) == 4.0
    # A visitor that forgets an element type cannot even be instantiated.
    class Incomplete(ShapeVisitor[str]):
        def visit_circle(self, c: Circle) -> str:
            return "circle"
    try:
        Incomplete()  # type: ignore[abstract]
    except TypeError:
        pass
    else:
        raise AssertionError("a visitor must implement every visit_* method")
    print("\nAll visitor checks passed.")


if __name__ == "__main__":
    main()
