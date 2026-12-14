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
@dataclass(frozen=True, repr=False)
class HttpRequest:
    url: str
    method: str = "GET"
    headers: Mapping[str, str] = field(default_factory=dict)
    query_params: Mapping[str, str] = field(default_factory=dict)
    body: str | None = None
    timeout: int = 30_000  # milliseconds
```

* A builder duplicates every field (once in the builder, once in the product), so there is more code to keep in sync. Reach for it when step-by-step assembly is the real problem; validation can live in the product, as it does here.

## How the example works

The page shows upstream's example (`design-patterns/python/builder/`) followed by a corrected version written for this site, `builder.py`; this section walks through the corrected one.

* `HttpRequest` is the frozen dataclass above, so `HttpRequest(url, method="POST", body=...)` works with plain keyword arguments. Its `__post_init__` enforces every rule — an absolute http(s) URL, a known method, a body for POST and PUT (a rule this example's API chooses: HTTP itself allows an empty POST or PUT), a positive timeout, no empty header or query values — and stores `headers` and `query_params` as read-only `MappingProxyType` copies.
* `full_url` appends the query parameters, and `__str__` shows sensitive headers such as `X-Auth-Token` as `***`.
* `HttpRequest.Builder(url)` starts from the same defaults. `method()`, `header()`, `query_param()`, `body()` and `timeout()` each return the builder; `build()` creates the `HttpRequest`, so an invalid combination raises `ValueError` there. Later builder calls do not change a request already built.
* `with_auth(builder, token)` adds a header from separate code, only when there is a token — the step-by-step assembly a builder is for.
* The `__main__` demo builds upstream's requests both ways, then asserts that fields and headers cannot be changed, that the token is never printed, and that each invalid input raises.

### The upstream example

Upstream contrasts `HttpRequestTelescoping`, a six-parameter constructor with Java-style class methods, against an `HttpRequest` built by a nested `Builder`. The telescoping demo passes `None, None` to reach the body although keyword arguments would do. The product's immutability is a convention only, and `build()` merely prints a warning for a PUT without a body. See the "What changed" list under the corrected version for every fix.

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
* [types.MappingProxyType, Python documentation](https://docs.python.org/3/library/types.html#types.MappingProxyType)
* [urllib.parse.urlencode, Python documentation](https://docs.python.org/3/library/urllib.parse.html#urllib.parse.urlencode)
