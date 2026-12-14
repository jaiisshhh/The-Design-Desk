"""Corrected version of the Singleton example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/singleton/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- EnumSingleton: upstream's __init__ assigned self.value, which Enum treats as read-only,
  so defining the class raised AttributeError and the whole demo failed on import. This
  __init__ leaves value to Enum.
- BillPughSingleton: upstream's get_instance() returned a _SingletonHelper object (not a
  BillPughSingleton) and created it lazily without a lock. Here the helper only holds the
  instance, get_instance() returns a real BillPughSingleton, and creation is locked,
  because Python has no JVM-style lazy, synchronised class initialisation to rely on.
- ThreadSafeSingleton was a copy of DoubleCheckedSingleton. It is now the simple variant
  that takes the lock on every call; DoubleCheckedSingleton keeps the check-lock-check.
- DoubleCheckedSingleton published cls._instance before the object was set up, so a thread
  skipping the lock could see a half-built object if any setup were added. It now builds
  the object fully and assigns cls._instance last.
- EagerSingleton: the instance is created once at import and __new__ just returns it, so
  there is no unguarded lazy branch and no _initialized flag to keep __init__ from re-running.
- Added the idiomatic Python choices (a module-level instance; a functools.cache function).
- The demo now asserts identity and creation counts, and proves the thread-safe variants
  with many threads released together by a Barrier (no sleeps).
"""

from __future__ import annotations

import functools
import pickle
import sys
import threading
from collections.abc import Callable
from enum import Enum
from typing import ClassVar, TypeVar

T = TypeVar("T")


# 1. Eager: the instance exists as soon as the module is imported. Module import runs
#    under Python's import lock, so creation happens exactly once, even with threads.
class EagerSingleton:
    """Eager initialization singleton - instance created at module import time."""

    _instance: ClassVar[EagerSingleton]
    creations: ClassVar[int] = 0

    def __new__(cls) -> EagerSingleton:
        return cls._instance  # always set: created right below the class

    @classmethod
    def _create(cls) -> EagerSingleton:
        cls.creations += 1
        print("EagerSingleton instance created")
        return super().__new__(cls)

    def get_message(self) -> str:
        return "Hello from EagerSingleton!"


EagerSingleton._instance = EagerSingleton._create()


# 2. Lazy: created on first use. Correct only in single-threaded code: two threads can
#    both see None and each create an instance. Kept to show why the next two exist.
class LazySingleton:
    """Lazy initialization singleton - NOT thread-safe."""

    _instance: ClassVar[LazySingleton | None] = None
    creations: ClassVar[int] = 0

    def __new__(cls) -> LazySingleton:
        if cls._instance is None:
            cls.creations += 1
            cls._instance = super().__new__(cls)
            print("LazySingleton instance created")
        return cls._instance

    def get_message(self) -> str:
        return "Hello from LazySingleton!"


# 3. Thread-safe: take the lock on every call. Simple and obviously correct; the cost is
#    one lock acquisition per call.
class ThreadSafeSingleton:
    """Thread-safe singleton using a lock on every call."""

    _instance: ClassVar[ThreadSafeSingleton | None] = None
    _lock: ClassVar[threading.Lock] = threading.Lock()
    creations: ClassVar[int] = 0

    def __new__(cls) -> ThreadSafeSingleton:
        with cls._lock:
            if cls._instance is None:
                cls.creations += 1
                cls._instance = super().__new__(cls)
                print("ThreadSafeSingleton instance created")
        return cls._instance

    def get_message(self) -> str:
        return "Hello from ThreadSafeSingleton!"


# 4. Double-checked locking: skip the lock once the instance exists. The object is fully
#    built before it is published, so an unlocked reader never sees a half-built one.
class DoubleCheckedSingleton:
    """Double-checked locking singleton pattern."""

    _instance: ClassVar[DoubleCheckedSingleton | None] = None
    _lock: ClassVar[threading.Lock] = threading.Lock()
    creations: ClassVar[int] = 0
    message: str

    def __new__(cls) -> DoubleCheckedSingleton:
        if cls._instance is None:  # first check, no lock
            with cls._lock:
                if cls._instance is None:  # second check, under the lock
                    cls.creations += 1
                    instance = super().__new__(cls)
                    instance.message = "Hello from DoubleCheckedSingleton!"
                    cls._instance = instance  # publish last
                    print("DoubleCheckedSingleton instance created")
        return cls._instance

    def get_message(self) -> str:
        return self.message


# 5. "Bill Pugh" style. In Java a nested holder class is initialised lazily, and under a
#    lock, the first time it is touched. Python runs a nested class body when the outer
#    class is defined, so the holder alone gives neither laziness nor thread safety; the
#    lock below provides both. Python cannot make __init__ private: call get_instance().
class BillPughSingleton:
    """Holder-class singleton, with the locking Python needs made explicit."""

    class _SingletonHelper:
        instance: ClassVar[BillPughSingleton | None] = None
        lock: ClassVar[threading.Lock] = threading.Lock()

    creations: ClassVar[int] = 0

    def __init__(self) -> None:
        BillPughSingleton.creations += 1
        print("BillPughSingleton instance created")
        self.message = "Hello from BillPughSingleton!"

    @classmethod
    def get_instance(cls) -> BillPughSingleton:
        holder = cls._SingletonHelper
        if holder.instance is None:
            with holder.lock:
                if holder.instance is None:
                    holder.instance = cls()
        return holder.instance

    def get_message(self) -> str:
        return self.message


# 6. Enum: each member is created once, when the class is defined (so at import), and
#    Enum guarantees EnumSingleton("singleton_instance"), copies and unpickling all
#    return the same member.
class EnumSingleton(Enum):
    """Enum-based singleton."""

    INSTANCE = "singleton_instance"

    def __init__(self, _value: str) -> None:
        # Enum sets self.value itself; assigning it here raises AttributeError.
        print("EnumSingleton instance created")

    def get_message(self) -> str:
        return "Hello from EnumSingleton!"

    @classmethod
    def get_instance(cls) -> EnumSingleton:
        return cls.INSTANCE


# The idiomatic Python choice is usually neither class trick above, but one of these:
# - A module-level instance. A module is executed once per process and cached in
#   sys.modules, so every importer gets the same object (created under the import lock).
# - A module-level function wrapped in functools.cache, for lazy creation. The cache is
#   thread-safe as a data structure, but the Python docs note the function may run more
#   than once if two threads call it before the first call finishes; add a lock if the
#   object must be constructed exactly once.
class AppConfig:
    def __init__(self) -> None:
        self.settings = {"theme": "dark"}


app_config = AppConfig()  # in a module such as config.py: `from config import app_config`


@functools.cache
def get_app_config() -> AppConfig:
    return AppConfig()


def results_from_threads(factory: Callable[[], T], n: int = 32) -> list[T]:
    """Call factory() from n threads released at the same moment; return all results."""
    barrier = threading.Barrier(n)
    results: list[T | None] = [None] * n

    def worker(i: int) -> None:
        barrier.wait()
        results[i] = factory()

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results  # type: ignore[return-value]


def all_same(objects: list[object]) -> bool:
    return all(obj is objects[0] for obj in objects)


def singleton_demo() -> None:
    print("=== Singleton Pattern Demo ===")
    # Switch threads as often as possible so an unsafe variant would race.
    old_interval = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    try:
        print("\n--- Eager Singleton ---")
        eager1, eager2 = EagerSingleton(), EagerSingleton()
        print(f"Same instance: {eager1 is eager2}")
        print(f"Message: {eager1.get_message()}")
        assert eager1 is eager2
        objs = results_from_threads(EagerSingleton)
        assert all_same(objs + [eager1])
        assert EagerSingleton.creations == 1  # created at import, never again

        print("\n--- Lazy Singleton (single-threaded use only) ---")
        assert LazySingleton.creations == 0  # nothing until first use
        lazy1, lazy2 = LazySingleton(), LazySingleton()
        print(f"Same instance: {lazy1 is lazy2}")
        print(f"Message: {lazy1.get_message()}")
        assert lazy1 is lazy2 and LazySingleton.creations == 1

        # For the thread-safe variants, the very first creation happens under contention.
        print("\n--- Thread Safe Singleton ---")
        assert ThreadSafeSingleton.creations == 0
        objs = results_from_threads(ThreadSafeSingleton)
        thread_safe1, thread_safe2 = ThreadSafeSingleton(), ThreadSafeSingleton()
        print(f"Same instance: {thread_safe1 is thread_safe2}")
        print(f"Message: {thread_safe1.get_message()}")
        assert all_same(objs + [thread_safe1, thread_safe2])
        assert ThreadSafeSingleton.creations == 1

        print("\n--- Double Checked Singleton ---")
        assert DoubleCheckedSingleton.creations == 0
        objs = results_from_threads(DoubleCheckedSingleton)
        double_checked1, double_checked2 = DoubleCheckedSingleton(), DoubleCheckedSingleton()
        print(f"Same instance: {double_checked1 is double_checked2}")
        print(f"Message: {double_checked1.get_message()}")
        assert all_same(objs + [double_checked1, double_checked2])
        assert DoubleCheckedSingleton.creations == 1
        assert all(o.get_message() == "Hello from DoubleCheckedSingleton!" for o in objs)

        print("\n--- Bill Pugh Singleton ---")
        assert BillPughSingleton.creations == 0
        objs = results_from_threads(BillPughSingleton.get_instance)
        bill_pugh1, bill_pugh2 = BillPughSingleton.get_instance(), BillPughSingleton.get_instance()
        print(f"Same instance: {bill_pugh1 is bill_pugh2}")
        print(f"Message: {bill_pugh1.get_message()}")
        assert all_same(objs + [bill_pugh1, bill_pugh2])
        assert isinstance(bill_pugh1, BillPughSingleton)  # upstream returned a helper object
        assert BillPughSingleton.creations == 1

        print("\n--- Enum Singleton ---")
        enum1, enum2 = EnumSingleton.get_instance(), EnumSingleton.get_instance()
        print(f"Same instance: {enum1 is enum2}")
        print(f"Message: {enum1.get_message()}")
        assert enum1 is enum2 and len(EnumSingleton) == 1
        assert EnumSingleton("singleton_instance") is enum1
        assert pickle.loads(pickle.dumps(enum1)) is enum1
        objs = results_from_threads(EnumSingleton.get_instance)
        assert all_same(objs + [enum1])

        print("\n--- Idiomatic Python: module-level instance / functools.cache ---")
        print(f"Same instance: {get_app_config() is get_app_config()}")
        assert get_app_config() is get_app_config()
        assert app_config.settings["theme"] == "dark"
    finally:
        sys.setswitchinterval(old_interval)


if __name__ == "__main__":
    singleton_demo()
