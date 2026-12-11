"""Design a Circular Array: a fixed-capacity ring buffer with cheap rotation.

Logical index ``i`` lives at physical slot ``(head + i) % capacity``.
Moving ``head`` is all it takes to rotate a full buffer or to pop from the front.
"""
from __future__ import annotations

from typing import Generic, Iterable, Iterator, Optional, TypeVar, cast, overload

T = TypeVar("T")


class BufferFullError(Exception):
    """Raised when adding to a full buffer that was created with overwrite=False."""


class CircularArray(Generic[T]):
    """A generic ring buffer: O(1) appends/pops at both ends and O(1) indexing;
    rotation is O(1) when full and O(min(k, n - k)) otherwise; iteration is O(n)."""

    def __init__(self, capacity: int, items: Iterable[T] = (), overwrite: bool = False) -> None:
        if capacity <= 0:
            raise ValueError("capacity must be a positive integer")
        self._data: list[Optional[T]] = [None] * capacity
        self._capacity = capacity
        self._head = 0          # physical slot of logical element 0
        self._size = 0          # number of stored elements
        self._overwrite = overwrite
        self._version = 0       # bumped on structural changes; guards live iterators
        for item in items:
            self.append(item)

    # ----- index arithmetic ------------------------------------------------
    def _physical(self, logical: int) -> int:
        """Map a logical index (0 = oldest/front) to a slot in self._data."""
        return (self._head + logical) % self._capacity

    def _normalize(self, index: int) -> int:
        """Accept negative indexes like a list; raise IndexError when out of range."""
        if index < 0:
            index += self._size
        if not 0 <= index < self._size:
            raise IndexError("CircularArray index out of range")
        return index

    # ----- size queries ----------------------------------------------------
    @property
    def capacity(self) -> int:
        return self._capacity

    def __len__(self) -> int:
        return self._size

    def is_empty(self) -> bool:
        return self._size == 0

    def is_full(self) -> bool:
        return self._size == self._capacity

    # ----- adding ----------------------------------------------------------
    def append(self, item: T) -> None:
        """Add at the back. When full: overwrite the oldest element or raise."""
        if self.is_full():
            if not self._overwrite:
                raise BufferFullError(f"buffer is full (capacity {self._capacity})")
            # The slot after the last element is the head slot: reuse it and
            # advance head, which drops the oldest element.
            self._data[self._head] = item
            self._head = (self._head + 1) % self._capacity
        else:
            self._data[self._physical(self._size)] = item
            self._size += 1
        self._version += 1

    def appendleft(self, item: T) -> None:
        """Add at the front. When full: overwrite the newest element or raise."""
        if self.is_full() and not self._overwrite:
            raise BufferFullError(f"buffer is full (capacity {self._capacity})")
        self._head = (self._head - 1) % self._capacity   # Python's % is never negative
        self._data[self._head] = item                    # when full this slot held the newest item
        if self._size < self._capacity:
            self._size += 1
        self._version += 1

    # ----- removing --------------------------------------------------------
    def pop(self) -> T:
        """Remove and return the newest (back) element."""
        if self.is_empty():
            raise IndexError("pop from an empty CircularArray")
        slot = self._physical(self._size - 1)
        item = cast(T, self._data[slot])
        self._data[slot] = None          # drop the reference so it can be garbage-collected
        self._size -= 1
        self._version += 1
        return item

    def popleft(self) -> T:
        """Remove and return the oldest (front) element."""
        if self.is_empty():
            raise IndexError("popleft from an empty CircularArray")
        item = cast(T, self._data[self._head])
        self._data[self._head] = None
        self._head = (self._head + 1) % self._capacity
        self._size -= 1
        self._version += 1
        return item

    def clear(self) -> None:
        self._data = [None] * self._capacity
        self._head = 0
        self._size = 0
        self._version += 1

    # ----- rotation --------------------------------------------------------
    def rotate(self, k: int = 1) -> None:
        """Rotate right by k (negative k rotates left), like collections.deque.rotate.

        Full buffer: O(1) - only the head pointer moves.
        Partly filled buffer: the free slots sit between the back and the front,
        so we move min(k, n - k) elements one at a time, each in O(1).
        """
        n = self._size
        if n <= 1:
            return
        k %= n                      # rotating by n is a no-op; also turns -1 into n - 1
        if k == 0:
            return
        if self.is_full():
            self._head = (self._head - k) % self._capacity
            self._version += 1
        elif k <= n // 2:
            for _ in range(k):
                self.appendleft(self.pop())
        else:
            for _ in range(n - k):
                self.append(self.popleft())

    # ----- element access --------------------------------------------------
    @overload
    def __getitem__(self, index: int) -> T: ...

    @overload
    def __getitem__(self, index: slice) -> list[T]: ...

    def __getitem__(self, index: int | slice) -> T | list[T]:
        if isinstance(index, slice):
            return [self[i] for i in range(*index.indices(self._size))]
        return cast(T, self._data[self._physical(self._normalize(index))])

    def __setitem__(self, index: int, value: T) -> None:
        self._data[self._physical(self._normalize(index))] = value

    def __iter__(self) -> Iterator[T]:
        """Yield elements front to back; fail fast if the buffer changes meanwhile."""
        version = self._version
        for i in range(self._size):
            yield cast(T, self._data[self._physical(i)])
            # Checked on every resume, including after the last element, so a
            # change made while handling the final item is still reported.
            if self._version != version:
                raise RuntimeError("CircularArray mutated during iteration")

    def __reversed__(self) -> Iterator[T]:
        version = self._version
        for i in range(self._size - 1, -1, -1):
            yield cast(T, self._data[self._physical(i)])
            if self._version != version:
                raise RuntimeError("CircularArray mutated during iteration")

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, CircularArray):
            return NotImplemented
        return len(self) == len(other) and all(a == b for a, b in zip(self, other))

    __hash__ = None  # type: ignore[assignment]  # mutable container

    def __repr__(self) -> str:
        return f"CircularArray(capacity={self._capacity}, items={list(self)!r})"


def expect_raises(error: type[BaseException], action) -> None:
    """Test helper: fail unless `action()` raises `error`."""
    try:
        action()
    except error:
        return
    raise AssertionError(f"expected {error.__name__}")


if __name__ == "__main__":
    # Construction and validation
    expect_raises(ValueError, lambda: CircularArray[int](0))  # capacity 0 must be rejected

    ring: CircularArray[int] = CircularArray(5, [1, 2, 3])
    assert len(ring) == 3 and ring.capacity == 5
    assert ring[0] == 1 and ring[2] == 3 and ring[-1] == 3 and ring[-3] == 1
    assert list(ring) == [1, 2, 3] and list(reversed(ring)) == [3, 2, 1]
    assert 2 in ring and 9 not in ring
    assert ring[0:2] == [1, 2] and ring[::-1] == [3, 2, 1]
    for bad in (3, -4):
        expect_raises(IndexError, lambda: ring[bad])  # out-of-range index must raise

    # Wrap-around: consume from the front, add at the back
    assert ring.popleft() == 1 and ring.popleft() == 2
    ring.append(4)
    ring.append(5)
    ring.append(6)          # physical slot (2 + 3) % 5 == 0: wrapped
    ring.append(7)
    assert list(ring) == [3, 4, 5, 6, 7] and ring.is_full()
    assert ring._head == 2 and ring._data == [6, 7, 3, 4, 5]
    expect_raises(BufferFullError, lambda: ring.append(8))  # append to a full non-overwriting buffer must raise

    # O(1) rotation when full: only head moves, the storage is untouched
    ring.rotate(2)
    assert list(ring) == [6, 7, 3, 4, 5]
    assert ring._data == [6, 7, 3, 4, 5] and ring._head == 0
    ring.rotate(-1)
    assert list(ring) == [7, 3, 4, 5, 6]
    ring.rotate(5)          # full turn is a no-op
    assert list(ring) == [7, 3, 4, 5, 6]
    ring.rotate(13)         # 13 % 5 == 3
    assert list(ring) == [4, 5, 6, 7, 3]

    # Rotation of a partly filled buffer
    partial: CircularArray[str] = CircularArray(8, "abcde")
    partial.rotate(1)
    assert "".join(partial) == "eabcd"
    partial.rotate(-2)
    assert "".join(partial) == "bcdea"
    partial.rotate(4)       # k > n // 2: implemented as one left move
    assert "".join(partial) == "cdeab"

    # Set, pop at both ends, empty-buffer errors
    partial[0] = "C"
    partial[-1] = "B"
    assert "".join(partial) == "CdeaB"
    assert partial.pop() == "B" and partial.popleft() == "C"
    partial.appendleft("z")
    assert "".join(partial) == "zdea"
    partial.clear()
    assert partial.is_empty() and list(partial) == []
    for op in (partial.pop, partial.popleft):
        expect_raises(IndexError, op)  # pop from empty must raise

    # Overwrite mode: keep only the last N items (e.g. recent log lines)
    recent: CircularArray[int] = CircularArray(3, overwrite=True)
    for n in range(1, 8):
        recent.append(n)
    assert list(recent) == [5, 6, 7] and len(recent) == 3
    recent.appendleft(0)    # drops the newest element (7), like deque(maxlen=3)
    assert list(recent) == [0, 5, 6]

    # Fail-fast iteration
    def append_while_iterating() -> None:
        for value in recent:
            recent.append(value)

    expect_raises(RuntimeError, append_while_iterating)

    def pop_at_last_element() -> None:
        for value in recent:
            if value == recent[-1]:
                recent.pop()        # mutation while handling the final element

    expect_raises(RuntimeError, pop_at_last_element)


    # Equality compares logical contents, not physical layout
    a: CircularArray[int] = CircularArray(4, [1, 2, 3, 4])
    b: CircularArray[int] = CircularArray(4, [4, 1, 2, 3])
    assert a != b
    b.rotate(-1)
    assert a == b and a._data != b._data

    print("circular_array: all assertions passed")
