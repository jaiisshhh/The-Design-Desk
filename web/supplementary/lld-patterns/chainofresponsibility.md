# Chain of Responsibility Pattern

Chain of Responsibility is a **behavioral** pattern that passes a request along a sequence of handlers. Each handler decides whether to deal with the request, pass it to the next handler, or stop it. The sender only knows the first link, never which handler (if any) finally acts. The primer's [call center](primer:solutions/object_oriented_design/call_center/call_center.ipynb), where a call escalates from operator to supervisor to director, is the classic shape.

## Intent

Decouple whoever sends a request from whoever handles it by linking handler objects, each of which knows only its successor. Two flavours exist:

* **Classic:** the first handler able to handle the request does so and the chain stops (escalation, event bubbling).
* **Pipeline / middleware:** every handler runs its check and forwards the request unless it rejects it. This folder uses this flavour.

## When to use it

* Ordered checks you want to configure or reorder without editing each check: authentication, rate limiting, validation.
* Escalation by authority or capability: support tiers, purchase approval by amount.
* Events that bubble up a tree of UI components until one consumes them.

## When not to use it

* Nothing guarantees a request is handled; it can fall off the end silently unless you add a final catch-all.
* Control flow is spread across many classes, which makes debugging harder.
* For a short, fixed sequence, a list of functions and a loop is simpler and avoids wiring mistakes (a forgotten `set_next`, an accidental cycle):

```python
for check in (authenticate, authorize, rate_limit, validate):
    if not check(request):
        return
```

## How the example works

* `Request` (`request.py`) is a dataclass with `user`, `user_role`, `request_count` and `payload`.
* `RequestHandler` is the abstract interface (`set_next`, `handle`). `BaseHandler` stores the successor and offers `_forward()`, which calls the next handler if there is one.
* The concrete handlers each check one thing and either stop or forward: `AuthHandler` (a user is present), `AuthorizationHandler` (role is `"admin"`), `RateLimitHandler` (no more than 100 requests), `ValidationHandler` (payload not empty) and `BusinessLogicHandler` (does the work).
* `main.py` is the demo. It links the five handlers with `set_next()`, sends a valid request that passes every check, then an invalid one that stops at authorization.

Limitations: because the invalid request fails at the second link, the rate-limit and validation rejections are never exercised. Handlers report failure only by printing, so the caller cannot tell what happened; real handlers return a result or raise. `BaseHandler.handle()` is a silent no-op rather than abstract, and the "rate limit" is just a number carried on the request.

## In interviews

* Middleware in an API gateway or [rate limiter](supp:ood/rate-limiter-lld) design.
* ATM cash dispensing, where note-denomination handlers each dispense what they can and pass on the remainder.
* Expense approval (manager, director, CFO by amount), support ticket escalation, log-level handlers.
* **Common mistake:** forgetting the "nobody handled it" case, or hard-coding the next handler inside each class so the order cannot change.

## Related patterns

* [Decorator](supp:lld-patterns/decorator) — also a linked series of same-interface objects, but every decorator runs; a chain handler may stop the request.
* [Command](supp:lld-patterns/command) — the request passed along a chain is often a command object.
* [Composite](supp:lld-patterns/composite) — chains often follow parent links up a composite tree.
* [Observer](supp:lld-patterns/observer) — broadcasts to every subscriber instead of passing along until handled.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Chain of Responsibility".
* [Chain of Responsibility — Refactoring.Guru](https://refactoring.guru/design-patterns/chain-of-responsibility)
* [Chain-of-responsibility pattern — Wikipedia](https://en.wikipedia.org/wiki/Chain-of-responsibility_pattern)
