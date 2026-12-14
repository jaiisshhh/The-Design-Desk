# Adapter Pattern

Adapter is a **structural** pattern that lets a class with a useful capability but the wrong interface work with code that expects a different interface. It is the software version of a travel plug adapter: neither the socket nor the appliance changes; a small translator sits between them. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#adapter) has a short payment example; this note walks through a fuller one.

## Intent

Wrap the existing class (the *adaptee*) in a new class that implements the interface your code expects (the *target*). The adapter translates method names, argument order, units, return types and error conventions, so client code never sees the adaptee directly.

## When to use it

* Integrating a third-party SDK, a legacy module or several vendors behind one interface.
* You cannot change the adaptee (you don't own it) or should not (other code depends on it).
* You want vendor-specific types kept out of your domain classes, so swapping vendors touches one file.

## When not to use it

* If you own both sides, change the interface instead. An adapter around your own fresh code often means a refactor was postponed.
* An adapter can rename methods but cannot fix a *semantic* mismatch: synchronous versus asynchronous calls, different failure models, or "eventually confirmed" versus "confirmed now". Papering over those creates subtle bugs.
* Chains of adapters wrapping adapters are a sign the core interface is wrong.

## How the example works

* `PaymentProcessor` (`payment_processor.py`) is the target interface: `process_payment(amount, currency)`, `is_payment_successful()` and `get_transaction_id()` returning a string.
* `InHousePaymentProcessor` implements it natively and generates IDs like `TXN_<milliseconds>`.
* `LegacyGateway` is the adaptee with a different vocabulary: `execute_transaction(total_amount, currency)`, `check_status(reference)` and `get_reference_number()`, which returns an `int`.
* `LegacyGatewayAdapter` implements `PaymentProcessor` and *holds* a `LegacyGateway` (an object adapter, built by composition). It maps `process_payment` to `execute_transaction`, answers `is_payment_successful` by calling `check_status` with the current reference, and converts the integer reference to a string.
* `CheckoutService` is the client and knows only `PaymentProcessor`.
* `ecommerce_app.py` runs version 1 with the in-house processor only, then version 2 with the same `CheckoutService` class driving both processors — the client code does not change.

Two simplifications: the adapter prints "processed successfully" before it checks the status, and `LegacyGateway.check_status()` ignores the reference it is given. Real adapters spend most of their code translating errors (exceptions versus status codes), units (cents versus dollars) and retries.

The upstream `README.md` shown above the code describes a different version of the example: its adaptee has `make_payment(currency, amount)` and its target only `process_payment`. Follow the code; the names in this section are the ones it uses.

## In interviews

* Payment gateways behind one interface in parking lot, movie booking or food delivery designs.
* Notification channels wrapping vendor email, SMS or push APIs.
* Wrapping a legacy inventory or catalogue service during a migration.
* **Common mistake:** letting the vendor's response objects leak out of the adapter, which defeats the point of having one.

Python could also build a *class adapter* through multiple inheritance, but composition is clearer and lets one adapter wrap any instance.

## Related patterns

* [Facade](supp:lld-patterns/facade) — defines a new, simpler interface over a whole subsystem; Adapter fits one object to an interface that already exists.
* [Decorator](supp:lld-patterns/decorator) — keeps the same interface and adds behaviour; Adapter changes the interface.
* [Proxy](supp:lld-patterns/proxy) — same interface as the real object, but controls access to it.
* [Bridge](supp:lld-patterns/bridge) — separates abstraction and implementation by design up front; Adapter is retrofitted afterwards.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Adapter".
* [Adapter — Refactoring.Guru](https://refactoring.guru/design-patterns/adapter)
* [Adapter pattern — Wikipedia](https://en.wikipedia.org/wiki/Adapter_pattern)
