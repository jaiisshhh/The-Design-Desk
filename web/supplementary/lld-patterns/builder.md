# Builder Pattern

Builder is a **creational** pattern for constructing an object that has many optional parts. Instead of one constructor with a long parameter list, where callers pass `None` placeholders to reach the argument they care about, you set parts one call at a time and finish with `build()`, which can validate the combination and return a finished — ideally immutable — object. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#builder) shows a pizza builder; this note looks at an HTTP request.

## Intent

Separate *how* an object is assembled from the object itself. The builder collects settings (often through a fluent API where each method returns the builder), applies defaults, checks rules that span several fields, and only then creates the product.

## When to use it

* Many optional fields with defaults, plus cross-field rules ("a POST should have a body").
* The finished object should be immutable, yet it needs to be put together gradually.
* Assembly happens in steps, possibly spread across code, or the same steps should produce different representations (the original book's "director" variant).

## When not to use it

* In Python, keyword arguments with defaults plus a frozen dataclass solve most "too many parameters" problems with no extra class:

```python
@dataclass(frozen=True)
class HttpRequest:
    url: str
    method: str = "GET"
    timeout_ms: int = 30_000
```

* A builder duplicates every field (once in the builder, once in the product), so there is more code to keep in sync. Reach for it when validation or step-by-step assembly is the real problem.

## How the example works

* `HttpRequestTelescoping` (`http_request_telescoping.py`) shows the problem: a six-parameter constructor plus class methods such as `with_url()` and `with_body()` that imitate Java's overloaded constructors. `http_app_telescoping.py` has to pass `None, None` to reach the body.
* `HttpRequest` (`http_request.py`) is the product, with a nested `HttpRequest.Builder`. The builder's constructor requires a URL (raising `ValueError` if it is empty) and sets defaults: `GET`, no headers, no body, a 30-second timeout.
* `method()`, `header()`, `query_param()`, `body()` and `timeout()` each return the builder, so calls chain. `build()` warns when a POST or PUT has no body, then calls `HttpRequest(self)`.
* `HttpRequest` copies the builder's dictionaries and exposes read-only properties; `headers` and `query_params` return copies, so callers cannot mutate the request.
* `http_app_builder.py` builds a GET, a POST with headers and a query parameter, a request with only defaults, a PUT without a body (which triggers the warning), and finally an empty URL to show the error.

Flaws worth knowing: the telescoping demo is unfair to Python, because that constructor already accepts keyword arguments (`HttpRequestTelescoping(url, method="POST", body=...)` needs no placeholders). The "private constructor" and immutability are conventions only. `build()` merely prints a warning, whereas a real builder should raise.

## In interviews

* Pizza, burger or sandwich customisation; travel itineraries; character creation in games.
* Building HTTP requests, SQL queries or complex configuration objects for tests.
* **Common mistake:** a builder whose `build()` does no validation and returns a mutable object — that keeps the ceremony and drops the benefit.

## Related patterns

* [Abstract Factory](supp:lld-patterns/abstractfactory) — returns a family of finished objects at once; Builder assembles one object in steps.
* [Prototype](supp:lld-patterns/prototype) — copies a preconfigured object instead of assembling a new one.
* [Composite](supp:lld-patterns/composite) — builders are a common way to assemble composite trees such as documents or menus.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Builder".
* [Builder — Refactoring.Guru](https://refactoring.guru/design-patterns/builder)
* [Builder pattern — Wikipedia](https://en.wikipedia.org/wiki/Builder_pattern)
* [dataclasses — Python documentation](https://docs.python.org/3/library/dataclasses.html)
