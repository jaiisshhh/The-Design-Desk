# Design a Circular Array

## Constraints and assumptions

* What is a circular array in this problem?
    * An array-like container of fixed capacity whose end wraps around to its beginning (a ring buffer)
    * It must support indexing, iteration and efficient rotation
* Is the capacity fixed?
    * Yes, chosen at construction; growing is an extension
* Which operations do we need?
    * Append and pop at both ends, read and write by index (including negative indexes), iterate front to back and back to front, rotate left or right by `k`
* What happens when we append to a full buffer?
    * Configurable: either raise an error, or overwrite the oldest element (useful for "last N log lines" or sensor samples)
* Should it be generic?
    * Yes, it can hold any type (`CircularArray[T]`)
* What if the array is modified while someone is iterating over it?
    * Fail fast with an error rather than silently skipping or repeating elements
* Do we need thread safety?
    * No, a single thread uses it; a lock-protected wrapper is an extension
* What complexity do we expect?
    * O(1) for appends, pops, indexing and rotation of a full buffer; O(n) for iteration

## Approach

The primer lists "Design a circular array" among its object-oriented design questions without a solution; this page fills that gap.

A naive approach stores elements in a Python list and rotates with slicing (`items[-k:] + items[:-k]`), which copies all `n` elements on every rotation. Popping from the front of a list is also O(n), because every remaining element shifts left. The key idea of a ring buffer is to **never move the data**. We keep a fixed block of storage and a `head` pointer that says which physical slot holds logical element 0. Logical position `i` lives at:

```text
physical(i) = (head + i) % capacity
```

The modulo makes the index wrap: with capacity 5 and `head = 3`, logical elements 0, 1, 2, 3 live in slots 3, 4, 0, 1. Removing from the front just advances `head`; rotating a full buffer just moves `head`. Nothing is copied.

| Class / member | Responsibility |
|---|---|
| `CircularArray[T]` | The ring buffer: owns storage, `head`, `size`, and the overwrite policy |
| `_data: list[Optional[T]]` | Fixed-size physical storage, allocated once |
| `_head`, `_size` | Where logical element 0 lives, and how many slots are in use |
| `_physical(i)` / `_normalize(i)` | All index arithmetic in one place: wrap with modulo, accept negative indexes, raise `IndexError` |
| `_version` | Counter bumped on structural changes so iterators can detect concurrent modification |
| `BufferFullError` | Raised when appending to a full buffer that does not overwrite |

**Patterns and principles used**

* **Iterator** — `__iter__` and `__reversed__` are generators, so `for x in ring` works and callers never see the physical layout. This is the "support iteration" requirement, expressed with Python's iterator protocol rather than a hand-written iterator class.
* **Encapsulation** — the physical layout (`_data`, `_head`) is private. Callers think only in logical indexes, which means we could change the storage (for example to `array.array` for numbers) without breaking them.
* **Fail-fast iteration** — a version stamp, the same idea Python's own `collections.deque` uses when it raises "deque mutated during iteration".

## Solution walkthrough

The full solution is in `circular-array.py`.

### The modulo arithmetic

Three facts carry the whole design:

1. **Wrap forward.** The slot after the last element is `(head + size) % capacity`. When `head + size` reaches `capacity`, the modulo brings it back to 0.
2. **Wrap backward.** To add at the front we move `head` one step left: `(head - 1) % capacity`. In Python, `%` always returns a value with the sign of the divisor, so `(0 - 1) % 5 == 4`. In languages such as Java or C, `-1 % 5` is `-1`, and you must write `(head - 1 + capacity) % capacity` instead. Interviewers like to probe this.
3. **Rotation reduces modulo n.** Rotating `n` elements by `n` is a no-op, so `k %= n` turns any `k` (huge or negative) into a value in `[0, n)`. Rotating left by 1 equals rotating right by `n - 1`.

Here is the state from the test in `__main__` after popping two items and appending four, so the data has wrapped:

```text
capacity = 5, head = 2, size = 5
slots:    [6, 7, 3, 4, 5]
logical:   3  4  0  1  2      -> list(ring) == [3, 4, 5, 6, 7]
```

### Adding and removing

* `append` writes into `physical(size)` and increments `size`. If the buffer is full and `overwrite=True`, `physical(size)` equals `head`, so we write over the oldest element and advance `head` — the buffer now holds the newest `capacity` items.
* `appendleft` decrements `head` (with wrap) and writes there. On a full overwriting buffer that slot held the newest element, so the newest item is dropped. This matches `collections.deque(maxlen=...)`.
* `pop` and `popleft` read one slot, set it back to `None` (so the old object can be garbage-collected) and adjust `size` or `head`.

### Rotation

`rotate(k)` follows `deque.rotate`: positive `k` moves the last `k` elements to the front.

* **Full buffer:** every slot is a logical element, so rotating right by `k` is simply `head = (head - k) % capacity`. O(1), and the test asserts that `_data` is untouched.
* **Partly filled buffer:** the free slots sit between the back and the front, so moving `head` alone would pull empty slots into the sequence. Instead we move elements across the gap one at a time (`appendleft(pop())`), choosing the shorter direction: `k` moves right or `n - k` moves left. Cost O(min(k, n − k)), each move O(1).

State this trade-off explicitly in an interview. If O(1) rotation is a hard requirement for partly filled buffers, a second "logical offset" can be stored, but then appends have to insert in the middle of the physical range, which makes the other operations harder to reason about.

### Indexing and iteration

`__getitem__` accepts an `int` (negative counts from the back, like a list) or a `slice`, which returns a plain list. `__setitem__` replaces a value without changing the structure, so it does not bump `_version`. The iterators capture `_version` at the start and compare it every time they resume, including after the last element, raising `RuntimeError` if it changed. That catches bugs like appending to the buffer inside a `for` loop over it, even when the change happens while the final element is being handled (a check made only *before* each element would miss that case).


`__eq__` compares the logical sequence, so two buffers holding `[1, 2, 3, 4]` are equal even if their physical layouts differ (the last assert shows this). Because the object is mutable, `__hash__` is set to `None`.

### Edge cases covered by the asserts

* Capacity 0 is rejected; indexes out of range raise `IndexError`.
* Pops on an empty buffer raise `IndexError`.
* Append to a full non-overwriting buffer raises `BufferFullError`.
* Rotation by 0, by `n`, by more than `n`, and by negative values.
* Overwrite mode keeps the latest three of seven values.

## Extensions

* **Growable buffer.** When full, allocate a list twice as large and copy the elements in logical order starting at slot 0, then reset `head = 0`. Appends stay amortised O(1), just like Python lists.
* **Thread-safe producer–consumer queue.** Wrap the buffer with a `threading.Lock` and two `threading.Condition` objects ("not full" and "not empty") so producers block when full and consumers block when empty. That is exactly how bounded queues are built; see [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics). Lock-free single-producer/single-consumer ring buffers, which use separate read and write counters, are a classic follow-up in systems languages.
* **Power-of-two capacity.** If capacity is a power of two, `i % capacity` can be replaced by the faster bit mask `i & (capacity - 1)`.
* **Numeric storage.** For numbers, back the buffer with `array.array` or a NumPy array to avoid one Python object per slot.
* **Where it appears in systems.** Ring buffers hold recent log lines (see [Design a Logging Framework](supp:ood/logger)), network packet queues, audio buffers and the sliding-window counters of a [rate limiter](supp:ood/rate-limiter-lld).

## Source(s) and further reading

* [Circular buffer — Wikipedia](https://en.wikipedia.org/wiki/Circular_buffer)
* [collections.deque — Python documentation](https://docs.python.org/3/library/collections.html#collections.deque)
* [Binary arithmetic operations (the `%` operator) — Python language reference](https://docs.python.org/3/reference/expressions.html#binary-arithmetic-operations)
* [Iterator types — Python documentation](https://docs.python.org/3/library/stdtypes.html#iterator-types)
* [The primer's list of object-oriented design questions](primer:README.md)
