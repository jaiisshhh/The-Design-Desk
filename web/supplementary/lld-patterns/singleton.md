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

* `EagerSingleton` caches the instance in `__new__` and guards `__init__` with an `_initialized` flag, so calling the class again does not reset state. The module-level line `_eager_instance = EagerSingleton()` is what makes it eager: the instance exists as soon as the module is imported.
* `LazySingleton` checks and creates in `__new__` with no lock. Two threads can both see `None` and create two instances.
* `ThreadSafeSingleton` and `DoubleCheckedSingleton` both check, take a class-level `threading.Lock`, and check again. The two files are effectively identical; a simpler "thread-safe" version would just take the lock every time.
* `BillPughSingleton` imitates a Java idiom that relies on the JVM loading a nested holder class lazily. Python has no such mechanism, so this is ordinary lazy initialisation without a lock, and `get_instance()` returns a `_SingletonHelper` object rather than a `BillPughSingleton`.
* `EnumSingleton` imitates Java's enum singleton. Enum members are indeed single instances in Python, but this class's `__init__` assigns `self.value`, which `Enum` treats as read-only. In current CPython (checked on 3.12) that raises `AttributeError` when the class is defined, so `singleton_demo.py`, which imports it, fails before printing anything.
* `singleton_demo.py` calls each variant twice and prints whether both calls returned one object.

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
