"""Corrected version of the Chain of Responsibility example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/chainofresponsibility/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Handlers reported failure only by printing and returned None, so the caller could not tell
  whether a request was processed or where it stopped; handle() now returns a HandlerResult
  (accepted?, which handler decided, why) and handlers print nothing.
- The invalid demo request failed at the second link, so the rate-limit and validation
  rejections never ran; the demo now sends one request per failure mode and asserts that each
  handler rejects exactly its case (and that later handlers are not reached).
- BaseHandler.handle() was a silent no-op, so a subclass that forgot to override it swallowed
  every request; handle() is now abstract and BaseHandler cannot be instantiated.
- A request that ran off the end of the chain (no BusinessLogicHandler at the end) vanished
  silently; _forward() now returns an explicit "not handled" result.
- The "rate limit" was a request_count number supplied by the caller (who could send any
  value); RateLimitHandler now counts requests per user itself, with a configurable limit.
- set_next() returns the handler it was given, so a chain can be wired in one expression.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import Counter
from dataclasses import dataclass


@dataclass(frozen=True)
class Request:
    user: str
    user_role: str
    payload: str


@dataclass(frozen=True)
class HandlerResult:
    accepted: bool
    handler: str | None  # the handler that accepted or rejected; None if nobody did
    message: str


class RequestHandler(ABC):
    @abstractmethod
    def set_next(self, next_handler: RequestHandler) -> RequestHandler: ...

    @abstractmethod
    def handle(self, request: Request) -> HandlerResult: ...


class BaseHandler(RequestHandler):
    """Stores the successor; concrete handlers still must implement handle()."""

    def __init__(self) -> None:
        self._next: RequestHandler | None = None

    def set_next(self, next_handler: RequestHandler) -> RequestHandler:
        self._next = next_handler
        return next_handler

    def _forward(self, request: Request) -> HandlerResult:
        if self._next is None:
            return HandlerResult(False, None, "request reached the end of the chain unhandled")
        return self._next.handle(request)

    def _reject(self, message: str) -> HandlerResult:
        return HandlerResult(False, type(self).__name__, message)


class AuthHandler(BaseHandler):
    def handle(self, request: Request) -> HandlerResult:
        if not request.user:
            return self._reject("Authentication failed: no user provided")
        return self._forward(request)


class AuthorizationHandler(BaseHandler):
    def handle(self, request: Request) -> HandlerResult:
        if request.user_role != "admin":
            return self._reject(f"Authorization failed: {request.user} is not an admin")
        return self._forward(request)


class RateLimitHandler(BaseHandler):
    """Counts the requests it sees per user; rejects once a user exceeds the limit.

    There is no time window, so this is a lifetime quota rather than a true rate limit (a real
    limiter would use a token bucket or sliding window); it keeps the example's chain simple.
    """

    def __init__(self, limit: int = 100) -> None:
        super().__init__()
        self.limit = limit
        self.counts: Counter[str] = Counter()

    def handle(self, request: Request) -> HandlerResult:
        self.counts[request.user] += 1
        if self.counts[request.user] > self.limit:
            return self._reject(f"Rate limit exceeded for {request.user} (limit {self.limit})")
        return self._forward(request)


class ValidationHandler(BaseHandler):
    def handle(self, request: Request) -> HandlerResult:
        if not request.payload:
            return self._reject("Validation failed: empty payload")
        return self._forward(request)


class BusinessLogicHandler(BaseHandler):
    """Terminal handler: does the work and ends the chain."""

    def handle(self, request: Request) -> HandlerResult:
        return HandlerResult(True, type(self).__name__, f"Processed: {request.payload}")


def show(label: str, result: HandlerResult) -> None:
    status = "OK  " if result.accepted else "FAIL"
    print(f"{status} {label:<22} -> {result.handler}: {result.message}")


if __name__ == "__main__":
    auth = AuthHandler()
    rate_limit = RateLimitHandler(limit=3)
    (auth.set_next(AuthorizationHandler())
         .set_next(rate_limit)
         .set_next(ValidationHandler())
         .set_next(BusinessLogicHandler()))

    valid = Request(user="john", user_role="admin", payload="Valid request data")
    result = auth.handle(valid)
    show("valid request", result)
    assert result == HandlerResult(True, "BusinessLogicHandler", "Processed: Valid request data")

    # Upstream's invalid request: stops at authorization, so later links never see it.
    result = auth.handle(Request(user="jane", user_role="user", payload=""))
    show("upstream invalid", result)
    assert (result.accepted, result.handler) == (False, "AuthorizationHandler")
    assert rate_limit.counts["jane"] == 0  # the rate limiter was never reached

    # One request per failure mode, so every rejection path runs.
    cases = {
        "no user": (Request("", "admin", "data"), "AuthHandler"),
        "not an admin": (Request("bob", "user", "data"), "AuthorizationHandler"),
        "empty payload": (Request("alice", "admin", ""), "ValidationHandler"),
    }
    for label, (request, expected_handler) in cases.items():
        result = auth.handle(request)
        show(label, result)
        assert not result.accepted and result.handler == expected_handler, result

    # john has used 1 of 3; two more pass, the fourth is rejected by the rate limiter.
    for _ in range(2):
        assert auth.handle(valid).accepted
    result = auth.handle(valid)
    show("4th request from john", result)
    assert (result.accepted, result.handler) == (False, "RateLimitHandler")

    # A chain without a terminal handler says so instead of dropping the request.
    short_chain = AuthHandler()
    short_chain.set_next(ValidationHandler())
    result = short_chain.handle(valid)
    show("no terminal handler", result)
    assert result.accepted is False and result.handler is None

    # BaseHandler is abstract now: no silent no-op handle().
    try:
        BaseHandler()  # type: ignore[abstract]
    except TypeError:
        pass
    else:
        raise AssertionError("BaseHandler should be abstract")

    print("All chain of responsibility checks passed.")
