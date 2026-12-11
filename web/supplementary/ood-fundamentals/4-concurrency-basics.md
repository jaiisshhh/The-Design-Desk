# Concurrency Basics: Threads, Locks and Race Conditions

Object-oriented design interviews often end with "now several users do this at the same time — what breaks?". Two kiosks check out the same library copy; two threads take the last token from a rate limiter; two gates assign the same parking spot. The primer's OOD solutions are single-threaded, so this lesson covers the concurrency vocabulary and Python tools you need to answer that follow-up. The distributed versions of the same problems — locks across machines, caches shared by many servers — are covered in [Quorums, Leader Election and Consensus](supp:consensus-and-quorums) and [Cache Eviction, Stampedes and Hot Keys](supp:cache-eviction-and-failures).

## Threads vs processes

| | Process | Thread |
|---|---|---|
| Memory | Own address space | Shares the process's memory with other threads |
| Creation and switching cost | Higher | Lower |
| Communication | Pipes, sockets, shared memory, queues (data is copied/serialised) | Directly through shared objects |
| Failure isolation | A crash usually affects only that process | A fatal fault (e.g. a segfault in native code) takes down every thread; in Python an uncaught exception ends only its own thread, often silently |
| Main risk | Overhead of communication | Races on shared state |

Threads are cheap and share data easily — which is exactly why they are dangerous. Every piece of mutable state reachable from two threads needs a rule for who may change it and when.

**Concurrency** means several tasks are in progress at once (they may interleave on one core). **Parallelism** means they literally run at the same instant on different cores. A design can be concurrent without being parallel.

## Race conditions

A race condition is a bug where the result depends on the timing of threads. The classic shape is **check-then-act** or **read-modify-write**: a thread reads shared state, makes a decision, and writes — and another thread changes the state in between.

```python
import threading
import time

class Account:
    def __init__(self, balance: int):
        self.balance = balance

    def withdraw(self, amount: int) -> bool:
        if self.balance >= amount:        # check
            time.sleep(0.001)             # any work here widens the window (I/O, logging...)
            self.balance -= amount        # act
            return True
        return False

account = Account(100)
threads = [threading.Thread(target=account.withdraw, args=(100,)) for _ in range(2)]
for t in threads: t.start()
for t in threads: t.join()
print(account.balance)    # usually -100: both threads passed the check before either subtracted
```

Even `counter += 1` is not atomic in Python: it is a read, an add and a write, and a thread switch can happen between them. Races may not show up in a quick test and then appear under production load, which is what makes them expensive. The fix is to make the whole check-and-act sequence **atomic** with respect to other threads.

## Locks (mutexes)

A lock (mutual exclusion, *mutex*) lets only one thread at a time run a **critical section**.

```python
class Account:
    def __init__(self, balance: int):
        self.balance = balance
        self._lock = threading.Lock()

    def withdraw(self, amount: int) -> bool:
        with self._lock:                  # acquire; released even if an exception is raised
            if self.balance >= amount:
                self.balance -= amount
                return True
            return False
```

Guidelines:

* **Always use `with`**, so the lock is released on every path.
* **Keep critical sections short.** Never do slow I/O (network calls, disk writes) while holding a lock if you can avoid it; copy what you need, release, then do the I/O.
* **Choose granularity deliberately.** One global lock is simple but serialises everything. A lock per object (per account, per rate-limit key, per parking level) allows independent work to proceed in parallel. The supplementary [rate limiter](supp:ood/rate-limiter-lld) uses a lock per client key.
* `threading.RLock` (re-entrant lock) can be acquired again by the thread that already holds it — useful when a locked method calls another locked method on the same object. Needing it often hints that the locking design could be simpler.

## Deadlock

A deadlock is a set of threads each waiting for a resource another one holds, so none can proceed. The textbook example: thread 1 transfers A → B and locks A then B; thread 2 transfers B → A and locks B then A. Each holds one lock and waits forever for the other.

Deadlock requires all four **Coffman conditions** at once:

1. **Mutual exclusion** — a resource can be held by only one thread.
2. **Hold and wait** — a thread holds one resource while waiting for another.
3. **No preemption** — resources cannot be taken away; only the holder releases them.
4. **Circular wait** — a cycle of threads, each waiting on the next.

Prevention means breaking at least one condition:

* **Lock ordering (breaks circular wait)** — always acquire locks in a global order, e.g. by account id:

```python
def transfer(a: Account, b: Account, amount: int) -> None:
    if a is b:
        raise ValueError("cannot transfer to the same account")   # Lock is not re-entrant: it would deadlock
    first, second = sorted((a, b), key=lambda acc: acc.id)
    with first._lock, second._lock:
        a.balance -= amount
        b.balance += amount
```

* **Acquire everything at once, or give up (breaks hold and wait)** — use `lock.acquire(timeout=...)`; if the second lock is not obtained in time, release the first and retry after a random back-off.
* **Use one coarser lock** — fewer locks, fewer cycles, less parallelism.
* **Avoid sharing** — give state a single owner thread and send it messages (see producer–consumer below).

## Semaphores

A semaphore holds a counter of permits. `acquire()` takes a permit (blocking if none are left) and `release()` returns one. A lock is essentially a semaphore with one permit. Use semaphores to cap how many threads may use a resource simultaneously — connections to a database, concurrent downloads, cars on a ferry.

```python
db_slots = threading.BoundedSemaphore(10)   # at most 10 concurrent queries

def run_query(sql: str):
    with db_slots:
        return database.execute(sql)
```

`BoundedSemaphore` raises an error if released more times than acquired, which catches bugs.

## Condition variables

A condition variable lets threads **wait until some state is true**, sleeping instead of spinning, and lets other threads wake them when they change that state. It is always used with a lock.

```python
import collections

class BoundedBuffer:
    def __init__(self, capacity: int):
        self.items: collections.deque = collections.deque()
        self.capacity = capacity
        self.cond = threading.Condition()

    def put(self, item) -> None:
        with self.cond:
            self.cond.wait_for(lambda: len(self.items) < self.capacity)
            self.items.append(item)
            self.cond.notify_all()

    def get(self):
        with self.cond:
            self.cond.wait_for(lambda: len(self.items) > 0)
            item = self.items.popleft()
            self.cond.notify_all()
            return item
```

Always wait on a **predicate** (`wait_for`, or `while not ready: cond.wait()`), never a bare `if not ready: cond.wait()`: another thread may have consumed the item between the notification and your wake-up, and in many threading libraries (POSIX threads, Java) a wait may also return spuriously, with no notification at all. The ring buffer in [Design a Circular Array](supp:ood/circular-array) is the natural storage for a buffer like this.

## Producer–consumer with `queue.Queue`

In practice you rarely write the buffer above yourself. Python's `queue.Queue` is a thread-safe FIFO built from a lock and condition variables. Producers `put`, consumers `get`, and a `maxsize` provides **back pressure**: producers block when consumers fall behind.

```python
import queue
import threading

tasks: queue.Queue = queue.Queue(maxsize=100)
STOP = object()

def worker() -> None:
    while True:
        item = tasks.get()
        try:
            if item is STOP:
                return
            process(item)
        finally:
            tasks.task_done()

workers = [threading.Thread(target=worker) for _ in range(4)]
for w in workers: w.start()
for job in jobs:
    tasks.put(job)          # blocks while the queue is full
tasks.join()                # wait until every job has been processed
for _ in workers:
    tasks.put(STOP)         # one sentinel per worker
for w in workers: w.join()
```

This pattern removes most locking from application code: each piece of state is owned by one thread, and threads communicate by passing messages. The [logging framework](supp:ood/logger) uses it to write logs on a background thread. At system scale the queue becomes a message broker — see [message and task queues](#message-queues) and [back pressure](#back-pressure).

## Thread-safe singletons and caches

The lazy singleton `if cls._instance is None: cls._instance = cls()` is a check-then-act race: two threads can both see `None`. The standard fix is **double-checked locking**:

```python
class Registry:
    _instance = None
    _lock = threading.Lock()

    @classmethod
    def instance(cls) -> "Registry":
        if cls._instance is None:              # fast path, no lock once initialised
            with cls._lock:
                if cls._instance is None:      # re-check: another thread may have won
                    cls._instance = cls()
        return cls._instance
```

This version is safe in Python. In languages with weaker memory-visibility rules it needs extra care — in Java, for example, the field must be `volatile` or another thread may see a half-constructed object. In Python the simplest thread-safe singleton is a module-level object, because module import is itself protected by an import lock. (And see [Design Patterns for Interviews](supp:ood-fundamentals/3-design-patterns) for why you may not want a singleton at all.)

A shared in-memory cache needs the same care:

* Guard the dictionary and any eviction bookkeeping (for example the linked list in an [LRU cache](primer:solutions/object_oriented_design/lru_cache/lru_cache.ipynb)) with a lock, because a `get` in an LRU cache *writes* — it moves the entry to the front.
* Do not hold the lock while computing a missing value; otherwise one slow load blocks every reader.
* But if you release the lock, many threads may compute the same missing key at once. That is a small-scale **cache stampede**; the fix is a per-key lock or a "future" that later callers wait on. The distributed version of this problem, and its solutions, are covered in [Cache Eviction, Stampedes and Hot Keys](supp:cache-eviction-and-failures).

## The Python GIL caveat

CPython, the standard interpreter, has a **global interpreter lock (GIL)**: only one thread executes Python bytecode at a time. Consequences:

* **I/O-bound work** (network, disk, sleeping) benefits from threads, because the GIL is released while waiting.
* **CPU-bound pure-Python work** does not get faster with threads. Use processes (`multiprocessing` or `concurrent.futures.ProcessPoolExecutor`) or libraries that release the GIL in native code.
* **The GIL does not make your code thread-safe.** It protects the interpreter's internals, not your invariants. The interpreter can switch threads between bytecode instructions (it forces a switch every few milliseconds, see `sys.setswitchinterval`), and any blocking call such as `time.sleep` or I/O releases the GIL. So the `withdraw` race above happens with the GIL: the switch falls between the check and the act.
* In CPython a *single* operation on a built-in object, such as `list.append(x)` or `d[key] = value`, will not corrupt that object (the free-threaded build keeps this with per-object locks). That protects one operation only, never a sequence of them such as `if key not in d: d[key] = ...`.


Python 3.13 added an optional free-threaded build without the GIL ([PEP 703](https://peps.python.org/pep-0703/)) as an experimental feature; since Python 3.14 it is officially supported, but it is still a separate, opt-in build and the default CPython keeps the GIL. Your locks are just as necessary there. In an interview, answer concurrency questions in terms of locks, queues and atomicity — those ideas apply in every language — and mention the GIL only as a Python-specific performance note.

## Concurrency checklist for OOD answers

1. Which objects are shared between threads (or requests)?
2. Which operations on them are read-modify-write or check-then-act?
3. What is the smallest lock scope that makes each one atomic (per object, per key)?
4. If more than one lock is needed, what is the global acquisition order?
5. Can a queue and a single owning thread replace locking altogether?
6. What happens across *processes or machines*? Then in-memory locks are not enough: use database transactions, conditional updates, or a coordination service (see [Quorums, Leader Election and Consensus](supp:consensus-and-quorums)).

## Source(s) and further reading

* [threading — Python documentation](https://docs.python.org/3/library/threading.html)
* [queue — Python documentation](https://docs.python.org/3/library/queue.html)
* [concurrent.futures — Python documentation](https://docs.python.org/3/library/concurrent.futures.html)
* [Global interpreter lock — Python glossary](https://docs.python.org/3/glossary.html#term-global-interpreter-lock)
* [Python support for free threading — Python documentation](https://docs.python.org/3/howto/free-threading-python.html)
* [What's new in Python 3.14 (free-threaded Python officially supported) — Python documentation](https://docs.python.org/3/whatsnew/3.14.html)

* [Race condition — Wikipedia](https://en.wikipedia.org/wiki/Race_condition)
* [Deadlock — Wikipedia](https://en.wikipedia.org/wiki/Deadlock)
* [Producer–consumer problem — Wikipedia](https://en.wikipedia.org/wiki/Producer%E2%80%93consumer_problem)
* [Double-checked locking — Wikipedia](https://en.wikipedia.org/wiki/Double-checked_locking)
