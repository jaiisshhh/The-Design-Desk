# Chain of Responsibility Pattern

Chain of Responsibility is a **behavioral** pattern that passes a request along a sequence of handlers. Each handler decides whether to deal with the request, pass it to the next handler, or stop it. The sender only knows the first link, never which handler (if any) finally acts. The primer's [call center](primer:solutions/object_oriented_design/call_center/call_center.ipynb), where a call escalates from operator to supervisor to director, is the classic shape.

## Intent

Decouple whoever sends a request from whoever handles it by linking handler objects, each of which knows only its successor. Two flavours exist:

* **Classic:** the first handler able to handle the request does so and the chain stops (escalation, event bubbling).
* **Pipeline / middleware:** every handler runs its check and forwards the request unless it rejects it. Both the upstream example and the corrected file use this flavour.

## When to use it

* Ordered checks you want to configure or reorder without editing each check: authentication, rate limiting, validation.
* Escalation by authority or capability: support tiers, purchase approval by amount.
* Events that bubble up a tree of UI components until one consumes them.

## When not to use it

* Nothing guarantees a request is handled; it can fall off the end silently unless you add a final catch-all (the corrected file returns an explicit "not handled" result).
* Control flow is spread across many classes, which makes debugging harder.
* For a short, fixed sequence, a list of functions and a loop is simpler and avoids wiring mistakes (a forgotten `set_next`, an accidental cycle):

```python
for check in (authenticate, authorize, rate_limit, validate):
    if not check(request):
        return
```

## How the example works

The page shows upstream's example (`design-patterns/python/chainofresponsibility/`) followed by a corrected version written for this site, `chainofresponsibility.py`; this section walks through the corrected one.

* `Request` is a frozen dataclass (`user`, `user_role`, `payload`). `handle()` returns a `HandlerResult`: `accepted`, the name of the deciding `handler` (or `None`), and a `message`.
* `RequestHandler` is the abstract interface. `BaseHandler` stores the successor; `_forward()` passes the request on, or returns a "not handled" result when there is no successor, and `_reject()` builds a rejection. `handle()` stays abstract, so `BaseHandler` cannot be instantiated.
* `AuthHandler` (a user is present), `AuthorizationHandler` (role is `"admin"`), `RateLimitHandler` (counts requests per user in a `Counter`, rejecting once a user exceeds `limit`; with no time window this is really a lifetime quota, not a rate, so see the [rate limiting lesson](supp:rate-limiting) for token buckets and sliding windows) and `ValidationHandler` (payload not empty) each reject or forward. `BusinessLogicHandler` ends the chain and accepts.
* `set_next()` returns its argument, so the chain is wired in one expression:

```python
(auth.set_next(AuthorizationHandler())
     .set_next(rate_limit)
     .set_next(ValidationHandler())
     .set_next(BusinessLogicHandler()))
```

* The `__main__` demo sends one request per outcome and asserts which handler decided each: acceptance, every rejection (including a fourth request over a limit of 3), and a chain with no terminal handler.

### The upstream example

Upstream's handlers print a message and return `None`, so the caller cannot tell what happened. Its invalid request fails at the second link, so the rate-limit and validation rejections never run, and the "rate limit" compares a `request_count` the caller supplies. See the "What changed" list under the corrected version for every fix.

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
* [collections.Counter, Python documentation](https://docs.python.org/3/library/collections.html#collections.Counter)
