# Singleton Pattern

Singleton is a **creational** pattern that guarantees a class has exactly one instance and gives the whole program access to it. It is the best-known pattern and the most criticised; the [design patterns lesson](supp:ood-fundamentals/3-design-patterns) explains why interviewers are wary of it. This note covers the folder's six variants and which Java ideas carry over to Python.

## Intent

Control instantiation so that every request for the object returns the same instance, usually created lazily on first use.

## When to use it

* A resource where a second instance would be genuinely harmful within one process: a hardware device handle, a process-wide registry, configuration read once at start-up.
* Even then, the usual advice is to create the object once at start-up and *pass it in* (dependency injection).

## When not to use it

* It is global state in disguise: dependencies are hidden and tests leak state into each other.
* "Only one" assumptions break later (several tenants, parallel tests, a second database).
* A singleton is one per *process*. In a system with N servers there are N of them, so cross-machine uniqueness needs a database constraint, a lock service or another coordination mechanism.

In Python, a module is imported once and cached in `sys.modules`, so a module-level instance is the idiomatic singleton:

```python
class Settings: ...
settings = Settings()   # in settings.py; every importer gets this one object
```

## How the example works

The page shows upstream's example (`design-patterns/python/singleton/`) followed by a corrected version written for this site, `singleton.py`; this section walks through the corrected one.

* `EagerSingleton` is created once, at import, by a line below the class; `__new__` returns it.
* `LazySingleton` creates the instance on first use, with no lock, so it is safe only in single-threaded code.
* `ThreadSafeSingleton` takes a class-level `threading.Lock` on every call. `DoubleCheckedSingleton` checks, locks and checks again, and assigns `cls._instance` only once the object is fully built.
* `BillPughSingleton` keeps Java's nested `_SingletonHelper` holder, but Python runs a nested class body with the outer class, so it gives no laziness or thread safety; `get_instance()` adds a lock.
* `EnumSingleton.INSTANCE` is created with the class, and unpickling returns that same member. `Enum` defines `value` as a read-only property, so `__init__` must not assign it.
* The idiomatic Python choices close the file: a module-level instance (`app_config`), or a `functools.cache` function (`get_app_config()`) for lazy creation. The cache is thread-safe, but the docs warn the function may be called more than once if two threads call it before the first call completes; add a lock if needed.
* The `__main__` demo asserts one object per variant; for the thread-safe ones, 32 threads released by a `threading.Barrier` must get one object, constructed once.

### The upstream example

Upstream's `enum_singleton.py` assigns `self.value`, which raises `AttributeError` when the class is defined (checked on CPython 3.12), so `singleton_demo.py` fails at import, before `singleton_demo()` runs: only the two constructors' messages ("EagerSingleton instance created" and "EnumSingleton instance created") are printed. Its thread-safe and double-checked files are effectively identical, and its "Bill Pugh" version is unlocked and returns a `_SingletonHelper`. See "What changed" under the corrected version for every fix.

## In interviews

* Commonly proposed for a parking lot, logger, configuration, ID generator or connection pool.
* A strong answer names the drawbacks and thread safety, and offers dependency injection instead.
* **Common mistake:** making every "manager" class a singleton, or claiming a singleton guarantees uniqueness across several servers.

## Related patterns

* [Flyweight](supp:lld-patterns/flyweight) — one shared instance per key instead of one in total.
* [Facade](supp:lld-patterns/facade) and [Abstract Factory](supp:lld-patterns/abstractfactory) — objects that often need just one instance, which is a reason to create one, not to enforce one.
* Borg (shared-state) idiom — a Python alternative where many instances share one `__dict__`; identity differs but state is common.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Singleton".
* [Singleton — Refactoring.Guru](https://refactoring.guru/design-patterns/singleton)
* [Singleton pattern — Wikipedia](https://en.wikipedia.org/wiki/Singleton_pattern)
* [Double-checked locking — Wikipedia](https://en.wikipedia.org/wiki/Double-checked_locking)
* [How do I share global variables across modules? — Python FAQ](https://docs.python.org/3/faq/programming.html#how-do-i-share-global-variables-across-modules)
* [functools.cache — Python docs](https://docs.python.org/3/library/functools.html#functools.cache)
* [enum.property](https://docs.python.org/3/library/enum.html#enum.property) and [Enum.value](https://docs.python.org/3/library/enum.html#enum.Enum.value) — Python docs
