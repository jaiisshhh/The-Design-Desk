# Strategy Pattern

Strategy is a **behavioral** pattern that puts a family of interchangeable algorithms behind one interface, so the code using them can switch algorithms without a chain of conditionals. Shipping cost is a good example: flat rate, by weight, by distance or quoted by a carrier's API are four ways to answer the same question. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#strategy) shows a minimal version; this note walks through a fuller one.

## Intent

Define each algorithm in its own class with a shared method, and let a *context* object hold one of them. The context delegates to whichever strategy it holds and can be given a different one at any time.

## When to use it

* Several ways of computing the same thing, chosen by configuration, by the user, or at runtime.
* A growing `if`/`elif` on a type string that you keep editing.
* Algorithms you want to test in isolation.

## When not to use it

* One or two algorithms that rarely change do not need an abstraction.
* In Python a function is already a perfectly good strategy. A class hierarchy pays off when strategies carry configuration or several related methods, and even configuration can live in a closure or `functools.partial`:

```python
ShippingFn = Callable[[Order], float]
flat_rate: ShippingFn = lambda order: 10.0
by_weight: ShippingFn = lambda order: order.weight * 2.0
```

* Clients must know the strategies exist in order to pick one.

## How the example works

* `ShippingStrategy` (`shipping_strategy.py`) declares `calculate_cost(order)`.
* Four concrete strategies: `FlatRateShipping` (10.00 by default), `WeightBasedShipping` (2.00 per kg), `DistanceBasedShipping` (0.50 per km) and `ThirdPartyApiShipping`, which simulates an external quote with a random value between 5 and 25. Rates are constructor arguments, so each strategy is configurable.
* `Order` (`order.py`) holds weight, distance and value.
* `ShippingCostService` (`shipping_cost_service.py`) is the context. It receives a strategy in its constructor, allows runtime switching through `set_strategy()`, and delegates in `calculate_shipping_cost()`.
* `ShippingCostCalculatorNaive` is the contrast: one method with an `if`/`elif` per shipping type.
* `ecommerce_app_demo.py` prices one order of 2.5 kg over 150 km with each strategy (flat 10.00, weight 5.00, distance 75.00, third-party random), then repeats three of them with the naive calculator for comparison.

Small notes: because the third-party strategy is random, its output differs on every run; a real one would also handle timeouts and fall back to another strategy. The strategy methods leave `order` without a type hint.

## In interviews

* Parking lot fee models (hourly, flat, weekend), and dispatch policies in an [elevator system](supp:ood/elevator-system).
* Algorithms in a [rate limiter](supp:ood/rate-limiter-lld) and split types in [Splitwise](supp:ood/splitwise).
* Cache eviction policies (LRU, LFU), ride-sharing pricing, payment methods.
* **Common mistake:** keeping an `if`/`elif` *inside* the context to choose the strategy. Make the choice once at the edge — in configuration or a factory — and hand the context the result.

## Related patterns

* [State](supp:lld-patterns/state) — same shape; states switch themselves as events occur, while strategies are chosen from outside and know nothing of each other.
* [Template Method](supp:lld-patterns/templatemethod) — varies *steps* of an algorithm through inheritance; Strategy replaces the *whole* algorithm through composition.
* [Decorator](supp:lld-patterns/decorator) — changes behaviour by wrapping from the outside; Strategy swaps the object's internals.
* [Factory Method](supp:lld-patterns/factory) — a common way to pick the right strategy from a key.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Strategy".
* [Strategy — Refactoring.Guru](https://refactoring.guru/design-patterns/strategy)
* [Strategy pattern — Wikipedia](https://en.wikipedia.org/wiki/Strategy_pattern)
