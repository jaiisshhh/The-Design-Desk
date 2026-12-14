# Prototype Pattern

Prototype is a **creational** pattern in which new objects are made by copying a preconfigured existing object instead of building them from scratch. It helps when setup is expensive or when there are many preset configurations: register a "warrior" template once, then clone it every time a warrior spawns.

## Intent

Give objects a `clone()` operation and create new instances by copying a prototype. A *registry* often maps names to prototypes, so client code asks for "ARCHER" and gets a fresh copy without knowing the concrete class or its constructor arguments.

## When to use it

* Many objects differ only slightly from a few presets: game enemies, document templates, default configurations.
* Construction is expensive (loading, parsing, network calls) and copying is cheap.
* You want to create objects through an interface without knowing their concrete class, or avoid a subclass per preset.

## When not to use it

* **Shallow versus deep copy** is the classic trap. A shallow copy shares nested mutable objects (say, an inventory list), so changing one clone changes them all. A deep copy can be slow, duplicates things that should be shared (caches, connections, locks), and fails for objects such as sockets and threads.
* If objects are simple, a constructor or a factory function with preset arguments is clearer.

Python covers most needs in the standard library: `copy.copy()` and `copy.deepcopy()`, customisable through `__copy__` and `__deepcopy__`, and `dataclasses.replace()` for immutable records:

```python
fresh = copy.deepcopy(warrior)                         # mutable object
boss = dataclasses.replace(frozen_warrior, health=120) # frozen dataclass
```

## How the example works

* `EnemyPrototype` (`enemy_prototype.py`) declares `clone()`.
* `Enemy` (`enemy.py`) stores a type, health, speed, armour flag and weapon. `clone()` returns `copy.deepcopy(self)`, and setters for health, speed, armour and weapon let you customise a clone (the type has no setter).
* `EnemyRegistry` (`enemy_registry.py`) maps keys to prototypes. `get_enemy()` returns a clone and raises `KeyError` for unknown keys; `get_available_types()` lists the keys.
* `Game` (`game.py`) registers a warrior, a mage and an archer in `_setup_prototypes()`, and `spawn_enemy()` upper-cases the requested type and asks the registry.
* `prototype_demo()`, also in `game.py`, spawns two warriors and a mage, shows the two warriors are different objects with equal attributes, then gives one more health and a battle axe while the other stays unchanged.

Worth knowing: every `Enemy` field is an immutable `str`, `int` or `bool`, so a shallow `copy.copy()` would behave identically here. `deepcopy` starts to matter once an enemy gains mutable attributes such as a list of items — the demo does not show that difference.

## In interviews

* Spawning enemies or levels in a game.
* Template systems: copying a document, email or report template before filling it in.
* Preset shapes in a drawing tool, or default pricing configurations cloned per parking lot or store.
* **Common mistake:** not being able to explain shallow versus deep copy, or cloning objects that hold external resources.

## Related patterns

* [Factory Method](supp:lld-patterns/factory) — a subclass decides what to create; with Prototype an existing instance decides, by copying itself.
* [Abstract Factory](supp:lld-patterns/abstractfactory) — can be configured with prototypes instead of one subclass per family.
* [Memento](supp:lld-patterns/memento) — a snapshot kept to restore the same object, versus a copy used as a new object.
* [Flyweight](supp:lld-patterns/flyweight) — shares one object instead of copying it.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Prototype".
* [Prototype — Refactoring.Guru](https://refactoring.guru/design-patterns/prototype)
* [Prototype pattern — Wikipedia](https://en.wikipedia.org/wiki/Prototype_pattern)
* [copy — Python documentation](https://docs.python.org/3/library/copy.html)
