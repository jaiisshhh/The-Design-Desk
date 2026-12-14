# Abstract Factory Pattern

Abstract Factory is a **creational** pattern for creating *families* of related objects that must be used together, without the client naming any concrete class. If a formal shoe needs a thin sole and a tape lace, giving each family its own factory means nobody pairs a bumpy sports sole with a formal lace by accident. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#factory-and-factory-method) covers the simpler factories.

## Intent

Declare one interface with a creation method per product type (`create_sole()`, `create_shoe_lace()`). Each concrete factory implements all of those methods for one family. Client code depends only on the abstract factory and the abstract products, so swapping the factory swaps the whole family at once.

## When to use it

* Several product types vary *together*: UI widgets per theme or platform, a connection plus a query builder per database vendor, a client plus a webhook verifier per payment provider.
* Consistency between parts should be enforced by structure, not convention.
* The family is chosen once (from configuration, at start-up) and the rest of the code should not care which one it got.

## When not to use it

* The pattern makes new **families** cheap but new **product types** expensive: adding an insole means editing the abstract factory and every concrete factory.
* With only one product type you have Factory Method or a dictionary of classes, not an abstract factory.
* The class count balloons: this example needs fourteen modules to produce three strings. In Python a factory can be any object with the right methods; an abstract base class is optional.

## How the example works

* `Sole` (`sole.py`) and `ShoeLace` (`shoe_lace.py`) are the abstract products, each with one method returning a description.
* `FlatSole`, `ThinSole`, `BumpySole`, `RoundShoeLace` and `TapeShoeLace` are the concrete products.
* `ShoeFactory` (`shoe_factory.py`) declares `create_sole()` and `create_shoe_lace()`. `CasualShoeFactory` returns a flat sole and round lace, `FormalShoeFactory` a thin sole and tape lace, and `SportsShoeFactory` a bumpy sole and round lace — so one product can belong to two families.
* `Shoe` (`shoe.py`) is assembled from one sole and one lace and can `describe()` itself.
* `ShoeManufacture` in `shoe_manufacture.py` is the client. `produce_shoe("CASUAL")` picks a factory in `_get_factory()`, asks it for both parts and builds the `Shoe`. The demo, `abstract_factory_demo()`, lives in the same file and prints one shoe of each kind.

A simplification: `_get_factory()` is itself an `if`/`elif` on a string, so adding a family still means editing the client. Real code would inject the factory or look it up in a registry dict.

Upstream's design-patterns index page lists Abstract Factory under "Structural Patterns" (and Adapter under "Creational"); Abstract Factory is a creational pattern, as this site's pattern list shows.

## In interviews

* Platform-specific UI kits (light/dark theme, iOS/Android widgets).
* Payment or cloud-provider integrations needing several matching components per provider.
* Game difficulty levels that supply a matching set of enemies, weapons and maps.
* **Common mistake:** calling any factory with an `if` statement an "abstract factory". The defining feature is a *family* of several product types that must stay consistent.

## Related patterns

* [Factory Method](supp:lld-patterns/factory) — one overridable creation method; an abstract factory is often a bundle of factory methods.
* [Builder](supp:lld-patterns/builder) — assembles one complex object step by step; Abstract Factory hands back finished parts immediately.
* [Prototype](supp:lld-patterns/prototype) — a factory can clone registered prototypes instead of needing a subclass per family.
* [Singleton](supp:lld-patterns/singleton) — apps usually need one concrete factory; pass it in rather than making it global.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Abstract Factory".
* [Abstract Factory — Refactoring.Guru](https://refactoring.guru/design-patterns/abstract-factory)
* [Abstract factory pattern — Wikipedia](https://en.wikipedia.org/wiki/Abstract_factory_pattern)
