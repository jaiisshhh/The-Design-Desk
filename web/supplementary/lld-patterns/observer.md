# Observer Pattern

Observer is a **behavioral** pattern in which one object, the *subject*, keeps a list of dependants, the *observers*, and notifies them automatically whenever its state changes. The subject does not know what its observers do with the news, so new reactions can be added without touching it. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#observer) shows a callback-based event bus; this note walks through a class-based version.

## Intent

Define a one-to-many dependency so that when one object changes, all its dependants are told. There are two styles:

* **Push:** the subject sends the changed data in the notification.
* **Pull:** the subject sends itself, and each observer reads what it needs. This example uses pull.

## When to use it

* One change should trigger several independent reactions: refresh a display, log, send a notification, update analytics.
* The set of reactions changes at runtime as observers subscribe and unsubscribe.
* You want the core domain object free of side-effect code.

## When not to use it

* Control flow becomes implicit: it is hard to see from the subject what will happen, and in what order.
* Notifications are synchronous unless you add a queue, so one slow or failing observer delays or breaks the rest.
* An observer that changes the subject during notification can cause cascades or loops.
* Forgotten unsubscriptions keep observers alive (the "lapsed listener" leak); `weakref.WeakSet` can help.
* Across processes or services you want a message broker instead — see [event-driven architecture](supp:event-driven-architecture). In-process Python code can often use a plain list of callables.

## How the example works

The page shows upstream's example (`design-patterns/python/observer/`) followed by a corrected version written for this site, `observer.py`; this section walks through the corrected one.

* `FitnessDataObserver` declares `update(fitness_data)`; `FitnessDataSubject` declares `register_observer()`, `remove_observer()` and `notify_observers()`.
* `FitnessData` is the concrete subject. It stores steps, calories and distance plus a list of observers, and `register_observer()` ignores an observer that is already in the list. `set_fitness_data()` updates the values and calls `notify_observers()`, which loops over a copy of the list, so an observer can unsubscribe while being notified without causing the next one to be skipped. Observers read the values back through read-only properties.
* `LiveActivityDisplay` shows the latest values and keeps them in `last_shown`; `ProgressLogger` appends each update to `entries`; `GoalNotifier` congratulates once per goal, remembering which goals have fired until `reset()` starts a new day.
* `fitness_app_observer_demo()` registers all three, sends two updates, removes the logger and sends a third, asserting what each observer received. `check_edge_cases()` covers duplicate registration and an observer removing itself mid-notification.

### The upstream example

Upstream's demo fails with an `ImportError` as shipped: `fitness_data_subject.py` imports `FitnessData`, which it never uses, while `fitness_data.py` imports `FitnessDataSubject`. Past that circular import, `GoalNotifier` repeats its congratulations on every update once a goal has been passed, and `notify_observers()` loops over the live list. The "What changed" list in the corrected version gives every fix.

## In interviews

* Stock price alerts, auction bid updates, or "your item is back in stock".
* "Hold available" notices in a [library system](supp:ood/library-management) and sinks in a [logging framework](supp:ood/logger).
* Floor displays and buttons reacting to elevator movement.
* **Common mistake:** claiming Observer makes processing asynchronous (it does not by itself), or ignoring what happens when an observer raises.

## Related patterns

* [Mediator](supp:lld-patterns/mediator) — central object that holds the coordination rules; Observer just broadcasts and lets each observer decide.
* Publish/subscribe — puts a broker and named topics between publishers and subscribers, so neither side holds references to the other; Observer's subject knows its observers directly.
* [Chain of Responsibility](supp:lld-patterns/chainofresponsibility) — passes a request along until someone handles it, instead of telling everyone.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Observer".
* [Observer — Refactoring.Guru](https://refactoring.guru/design-patterns/observer)
* [Observer pattern — Wikipedia](https://en.wikipedia.org/wiki/Observer_pattern)
* [Publish–subscribe pattern — Wikipedia](https://en.wikipedia.org/wiki/Publish%E2%80%93subscribe_pattern)
