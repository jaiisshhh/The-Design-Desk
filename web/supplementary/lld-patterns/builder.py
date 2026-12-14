"""Corrected version of the Builder example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/builder/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- The telescoping demo was unfair to Python: HttpRequestTelescoping already had keyword
  defaults, yet the demo passed None, None to reach the body. That class is dropped; the demo
  calls HttpRequest(url, method="POST", body=...) with keyword arguments, which is the honest
  Python answer when all values are known at once.
- HttpRequest is a frozen dataclass whose headers and query_params are read-only mappings.
  Upstream's immutability was a convention (anyone could assign request._url), and its
  "private" constructor HttpRequest(builder) could be called by anyone.
- All rules live in HttpRequest.__post_init__ and run when build() creates the product, so
  neither keyword arguments nor the builder can produce an invalid request: unknown methods and
  non-http(s) URLs raise ValueError, and so does a POST/PUT without a body. That last rule is
  this example's own API choice (HTTP allows an empty body); upstream only printed a warning.
- Bad inputs are no longer silently ignored: upstream's method("") became GET, timeout(-5)
  and header("X", "") were dropped without a word; these now fail at build().
- __str__ printed every header, leaking the X-Auth-Token secret into logs; sensitive headers
  are redacted in the string form.
- full_url adds the query parameters to the URL (upstream stored and printed them but never applied them to the URL).
"""

from __future__ import annotations

import dataclasses
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from urllib.parse import urlencode, urlsplit

METHODS = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"})
BODY_REQUIRED = frozenset({"POST", "PUT"})
SENSITIVE_HEADERS = frozenset({"authorization", "cookie", "x-auth-token", "x-api-key"})


# frozen=True makes instances read-only, but not hashable here: hash() fails because the
# headers/query_params mappings are unhashable. Requests are values to send, not dict keys.
@dataclass(frozen=True, repr=False)
class HttpRequest:
    """Immutable product. Keyword arguments are enough when every value is known up front."""

    url: str
    method: str = "GET"
    headers: Mapping[str, str] = field(default_factory=dict)
    query_params: Mapping[str, str] = field(default_factory=dict)
    body: str | None = None
    timeout: int = 30_000  # milliseconds

    def __post_init__(self) -> None:
        parts = urlsplit(self.url or "")
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"URL must be an absolute http(s) URL, got {self.url!r}")
        method = (self.method or "").upper()
        if method not in METHODS:
            raise ValueError(f"unknown HTTP method {self.method!r}")
        if method in BODY_REQUIRED and not (self.body and self.body.strip()):
            raise ValueError(f"{method} request to {self.url} needs a body")
        if self.timeout <= 0:
            raise ValueError(f"timeout must be positive, got {self.timeout}")
        for name, mapping in (("header", self.headers), ("query parameter", self.query_params)):
            for key, value in mapping.items():
                if not key or not value:
                    raise ValueError(f"empty {name} name or value: {key!r}={value!r}")
        # Frozen dataclasses need object.__setattr__ to normalise fields during init.
        object.__setattr__(self, "method", method)
        object.__setattr__(self, "headers", MappingProxyType(dict(self.headers)))
        object.__setattr__(self, "query_params", MappingProxyType(dict(self.query_params)))

    @property
    def full_url(self) -> str:
        if not self.query_params:
            return self.url
        separator = "&" if urlsplit(self.url).query else "?"
        return f"{self.url}{separator}{urlencode(dict(self.query_params))}"

    def __str__(self) -> str:
        headers = {
            k: "***" if k.lower() in SENSITIVE_HEADERS else v for k, v in self.headers.items()
        }
        body = None if self.body is None else (
            self.body[:10] + "..." if len(self.body) > 10 else self.body
        )
        return (f"HttpRequest({self.method} {self.full_url}, headers={headers}, "
                f"body={body!r}, timeout={self.timeout})")

    __repr__ = __str__

    class Builder:
        """Earns its keep when a request is assembled step by step, possibly across code."""

        def __init__(self, url: str) -> None:
            self._url = url
            self._method = "GET"
            self._headers: dict[str, str] = {}
            self._query_params: dict[str, str] = {}
            self._body: str | None = None
            self._timeout = 30_000

        def method(self, method: str) -> HttpRequest.Builder:
            self._method = method
            return self

        def header(self, key: str, value: str) -> HttpRequest.Builder:
            self._headers[key] = value
            return self

        def query_param(self, key: str, value: str) -> HttpRequest.Builder:
            self._query_params[key] = value
            return self

        def body(self, body: str) -> HttpRequest.Builder:
            self._body = body
            return self

        def timeout(self, timeout_millis: int) -> HttpRequest.Builder:
            self._timeout = timeout_millis
            return self

        def build(self) -> HttpRequest:
            """Every rule is checked here, by the product; the product copies the dicts."""
            return HttpRequest(
                url=self._url,
                method=self._method,
                headers=self._headers,
                query_params=self._query_params,
                body=self._body,
                timeout=self._timeout,
            )


def with_auth(builder: HttpRequest.Builder, token: str | None) -> HttpRequest.Builder:
    """A step applied by a different part of the code, only when it applies."""
    if token:
        builder.header("X-Auth-Token", token)
    return builder


def expect_error(make: Callable[[], object], fragment: str) -> str:
    try:
        make()
    except ValueError as error:
        assert fragment in str(error), error
        return str(error)
    raise AssertionError(f"expected ValueError containing {fragment!r}")


if __name__ == "__main__":
    # 1. The honest Python comparison: keyword arguments, no None placeholders.
    submit = HttpRequest("https://api.example.com/submit", method="POST", body='{"key":"value"}')
    config = HttpRequest("https://api.example.com/config", method="PUT",
                         headers={"X-API-Key": "secret"}, query_params={"version": "v1"},
                         body="config_data", timeout=5000)
    print(f"Keyword args: {submit}")
    print(f"Keyword args: {config}")

    # 2. The builder: same product, assembled one step at a time.
    get_request = (HttpRequest.Builder("https://api.example.com/users")
                   .method("GET")
                   .header("Accept", "application/json")
                   .timeout(5000)
                   .build())
    print(f"GET Request: {get_request}")

    post_builder = (HttpRequest.Builder("https://api.example.com/posts")
                    .method("POST")
                    .header("Content-Type", "application/json")
                    .body('{"title":"New Post","content":"Hello Builder!"}')
                    .query_param("userId", "123"))
    post_request = with_auth(post_builder, "some_secret_token").build()
    print(f"POST Request: {post_request}")

    default_request = HttpRequest.Builder("https://api.example.com/status").build()
    print(f"Default Request: {default_request}")

    # 3. Validation: upstream warned and built the PUT anyway; here it is refused.
    put_no_body = HttpRequest.Builder("https://api.example.com/resource/1").method("PUT")
    print(f"PUT without body: {expect_error(put_no_body.build, 'needs a body')}")
    print(f"Empty URL: {expect_error(HttpRequest.Builder('').build, 'http(s) URL')}")

    # Checks ----------------------------------------------------------------------------
    assert submit.method == "POST" and submit.headers == {} and submit.timeout == 30_000
    assert config.full_url == "https://api.example.com/config?version=v1"
    assert post_request.full_url == "https://api.example.com/posts?userId=123"
    assert post_request.headers["X-Auth-Token"] == "some_secret_token"
    assert "some_secret_token" not in str(post_request)  # redacted in logs
    assert (default_request.method, default_request.body, default_request.timeout) == (
        "GET", None, 30_000)

    # The builder and keyword arguments produce the same immutable product.
    by_kwargs = HttpRequest("https://api.example.com/users", headers={"Accept": "application/json"},
                            timeout=5000)
    assert (by_kwargs.url, dict(by_kwargs.headers), by_kwargs.timeout) == (
        get_request.url, dict(get_request.headers), get_request.timeout)

    # Immutability: fields cannot be reassigned, mappings cannot be edited, and later builder
    # calls do not reach a request that was already built.
    try:
        get_request.url = "https://evil.example.com"  # type: ignore[misc]
    except dataclasses.FrozenInstanceError:
        pass
    else:
        raise AssertionError("request should be frozen")
    try:
        get_request.headers["Accept"] = "text/html"  # type: ignore[index]
    except TypeError:
        pass
    else:
        raise AssertionError("headers should be read-only")
    post_builder.header("X-Extra", "1")
    assert "X-Extra" not in post_request.headers

    # Inputs upstream silently ignored or accepted now fail at build().
    expect_error(HttpRequest.Builder("https://api.example.com").method("").build, "method")
    expect_error(HttpRequest.Builder("https://api.example.com").method("FETCH").build, "method")
    expect_error(HttpRequest.Builder("https://api.example.com").timeout(-5).build, "timeout")
    expect_error(HttpRequest.Builder("https://api.example.com").header("X", "").build, "header")
    expect_error(lambda: HttpRequest("ftp://files.example.com"), "http(s) URL")
    expect_error(lambda: HttpRequest("https://api.example.com", method="POST"), "needs a body")

    print("All builder checks passed.")
