# Object-Oriented Principles: SOLID, Composition and Encapsulation

The primer's object-oriented design solutions use abstract base classes, inheritance and enums without explaining why. This lesson names the principles behind those choices, so you can justify your own designs in an interview instead of just producing classes. Each idea comes with a short Python "before and after".

A principle is a tool for managing change. When you apply one, you should be able to say *which future change it makes cheap*. If you cannot, you are probably adding complexity for nothing.

## The four pillars

### Encapsulation

Keep an object's data and the rules that protect it together, and hide the data behind methods so outsiders cannot break those rules.

```python
# Before: any caller can break the rule "balance never goes negative"
class Account:
    def __init__(self):
        self.balance = 0

account = Account()
account.balance -= 500        # nothing stops this

# After: the invariant "balance >= 0" lives in one place
class Account:
    def __init__(self):
        self._balance = 0

    @property
    def balance(self) -> int:
        return self._balance

    def withdraw(self, amount: int) -> None:
        if not 0 < amount <= self._balance:
            raise ValueError("invalid amount")
        self._balance -= amount
```

Python has no `private` keyword; a leading underscore is the convention for "internal, do not touch", and `@property` gives read-only access. The payoff: if the rules change (overdraft limits), you change one method.

### Abstraction

Expose *what* an object does, not *how*. Callers of a `PaymentGateway` need `charge(amount)`, not the HTTP details. In Python, abstract base classes (`abc.ABC` with `@abstractmethod`) or `typing.Protocol` define the "what":

```python
from abc import ABC, abstractmethod

class PaymentGateway(ABC):
    @abstractmethod
    def charge(self, customer_id: str, cents: int) -> str:
        """Charge the customer and return a transaction id."""
```

A class that forgets to implement an abstract method cannot be instantiated, so mistakes fail early.

### Inheritance

A subclass reuses and specialises its parent: `Car(Vehicle)`. Use it for genuine "is a" relationships where subclasses *behave* differently, as the primer's vehicles do with `can_fit_in_spot`. Deep hierarchies are fragile: a change in a base class ripples into every descendant ("fragile base class" problem).

### Polymorphism

Code written against a base type works with any subtype, and each subtype supplies its own behaviour. This removes type-switching:

```python
# Before
def area(shape):
    if shape.kind == "circle":
        return 3.14159 * shape.r ** 2
    elif shape.kind == "square":
        return shape.side ** 2

# After
class Circle:
    def __init__(self, r: float): self.r = r
    def area(self) -> float: return 3.14159 * self.r ** 2

class Square:
    def __init__(self, side: float): self.side = side
    def area(self) -> float: return self.side ** 2

total = sum(shape.area() for shape in shapes)
```

Python's polymorphism does not even need a shared base class ("duck typing"), but declaring a `Protocol` or ABC documents the contract and lets type checkers verify it.

## Composition over inheritance

Inheritance says "is a"; composition says "has a" and delegates to the part. Composition is usually more flexible because parts can be swapped at runtime and combined freely.

```python
# Before: one subclass per combination - LoggingCachingRepo, CachingRepo, LoggingRepo...
class CachingUserRepo(UserRepo):
    ...

# After: compose behaviours
class UserService:
    def __init__(self, repo: UserRepo, cache: Cache, logger: Logger):
        self._repo, self._cache, self._logger = repo, cache, logger

    def get(self, user_id: str) -> User:
        user = self._cache.get(user_id)
        if user is None:
            user = self._repo.load(user_id)
            self._cache.put(user_id, user)
        return user
```

With inheritance, two independent features (caching, logging) need up to four classes; with three features, eight. With composition you pass in the parts you need. A rule of thumb for interviews: use inheritance for a small, stable family of types with different behaviour (vehicles, shapes, chess pieces); use composition for everything that is configuration or a pluggable capability (pricing rules, notification channels, storage).

## SOLID

SOLID is an acronym for five principles popularised by Robert C. Martin; the acronym itself was coined by Michael Feathers.

### S — Single responsibility principle

A class should have one reason to change. "Reason to change" means one stakeholder or one concern.

```python
# Before: business rules, formatting and storage change for different reasons
class Invoice:
    def total(self): ...
    def to_pdf(self): ...
    def save_to_db(self): ...

# After
class Invoice:
    def total(self): ...

class InvoicePdfRenderer:
    def render(self, invoice: Invoice) -> bytes: ...

class InvoiceRepository:
    def save(self, invoice: Invoice) -> None: ...
```

### O — Open/closed principle

Software should be open for extension but closed for modification: add behaviour by adding code, not by editing working code.

```python
# Before: every new discount edits this function
def price(order, kind):
    if kind == "student":
        return order.total * 0.9
    if kind == "black_friday":
        return order.total * 0.7
    return order.total

# After: a new discount is a new class
class Discount(ABC):
    @abstractmethod
    def apply(self, total: int) -> int: ...

class PercentOff(Discount):
    def __init__(self, percent: int): self.percent = percent
    def apply(self, total: int) -> int: return total * (100 - self.percent) // 100

def price(order, discount: Discount) -> int:
    return discount.apply(order.total)
```

### L — Liskov substitution principle

If `S` is a subtype of `T`, then any code that works correctly with a `T` must keep working correctly when handed an `S`. "Correctly" means against the parent's *contract*, not just its method signatures. In terms of that contract, a subclass may not:

* demand more: **strengthen preconditions** (reject inputs the parent accepts);
* promise less: **weaken postconditions** (skip a guarantee the parent makes, such as "only the width changes");
* break the parent's **invariants**, or raise exceptions callers of the parent would not expect.

Python checks none of this: a subclass with matching method names can still violate LSP.

```python
# Before: Square breaks Rectangle's contract
class Rectangle:
    def set_width(self, w): self.w = w
    def set_height(self, h): self.h = h

class Square(Rectangle):
    def set_width(self, w): self.w = self.h = w      # caller setting width also changed height!
    def set_height(self, h): self.w = self.h = h

def stretch(r: Rectangle) -> None:
    r.set_width(4)
    r.set_height(5)
    assert r.w * r.h == 20                            # holds for Rectangle, fails for Square (25)

# After: separate immutable types behind a shared abstraction
class Shape(ABC):
    @abstractmethod
    def area(self) -> float: ...

@dataclass(frozen=True)
class Rectangle(Shape):
    w: float
    h: float
    def area(self) -> float: return self.w * self.h

@dataclass(frozen=True)
class Square(Shape):
    side: float
    def area(self) -> float: return self.side ** 2
```

A red flag for LSP violations: a subclass method that raises `NotImplementedError` for an operation the base type's interface promises. The primer's call center `Director.escalate_call` does exactly this: `Employee` declares `escalate_call` for every employee, and `Director` refuses it. Code that loops over employees and escalates would crash on a director — a good discussion point in an interview (perhaps escalation should not be on the base class at all).

### I — Interface segregation principle

Clients should not be forced to depend on methods they do not use. Prefer several small interfaces to one large one.

```python
# Before: a basic printer must "implement" scan and fax
class Machine(ABC):
    @abstractmethod
    def print(self, doc): ...
    @abstractmethod
    def scan(self, doc): ...
    @abstractmethod
    def fax(self, doc): ...

# After
class Printer(Protocol):
    def print(self, doc) -> None: ...

class Scanner(Protocol):
    def scan(self, doc) -> bytes: ...

class OfficeMachine:          # implements both, by structure
    def print(self, doc) -> None: ...
    def scan(self, doc) -> bytes: ...
```

### D — Dependency inversion principle

The principle has two parts: high-level modules (business policy) should not depend on low-level modules (mail servers, databases); both should depend on abstractions. And abstractions should not depend on details; details should depend on abstractions. The "inversion" is that the high-level side owns the interface (`Mailer` below, shaped by what `SignupService` needs) and the low-level class implements it, so the source-code dependency points from the detail up to the policy.

**Dependency injection** — passing collaborators in through the constructor or a parameter instead of creating them inside — is the usual technique that makes this work, but the two are not the same thing: you can inject a concrete `SmtpMailer` and still depend on a detail.


```python
# Before: impossible to test without a real SMTP server
class SignupService:
    def __init__(self):
        self.mailer = SmtpMailer("smtp.example.com")

# After
class Mailer(Protocol):
    def send(self, to: str, body: str) -> None: ...

class SignupService:
    def __init__(self, mailer: Mailer):
        self.mailer = mailer

service = SignupService(FakeMailer())    # in tests
```

The supplementary [ATM design](supp:ood/atm) uses this for its bank connection, and the [rate limiter](supp:ood/rate-limiter-lld) injects its clock.

## Cohesion and coupling

Most of the principles above are ways to achieve two older goals.

* **High cohesion** — everything inside a class belongs together and serves one purpose. A `Board` that stores cells and checks for wins is cohesive; a `Board` that also reads keyboard input and saves games to disk is not. Low cohesion is what the single responsibility principle detects.
* **Low coupling** — classes know as little as possible about each other. Every import, every attribute access on another object, and every concrete class named in a constructor is a coupling point. Dependency inversion, interface segregation and the Law of Demeter (below) all reduce coupling.

When you are unsure whether a design is good, ask two questions: "If this requirement changes, how many classes do I edit?" (fewer is better — cohesion) and "If I change this class, how many others might break?" (fewer is better — coupling).

## The principles in the primer's solutions

Reading the primer's OOD code with these ideas in mind is good practice:

* The parking lot's `Vehicle` hierarchy uses **inheritance and polymorphism** well: `can_fit_in_spot` is abstract, and each vehicle supplies its own rule, so `Level` never checks vehicle types.
* The call center's `Employee` base class with `Operator`, `Supervisor` and `Director` subclasses is a reasonable hierarchy, but `Director.escalate_call` raising an error is the **Liskov** smell discussed above. One alternative is to model escalation as a chain of handlers configured by the call center, so no employee class needs a method it cannot honour.
* The LRU cache's intended interface is just `get` and `set`; its dictionary and linked list must always hold the same keys. Its attributes (`lookup`, `linked_list`) are public, though, so nothing stops a caller from breaking that invariant. Renaming them `_lookup` and `_linked_list` would make the **encapsulation** explicit — a small, easy improvement to suggest in an interview.

## Other principles worth naming

* **DRY (don't repeat yourself)** — one authoritative place for each piece of knowledge. Beware of merging code that only *looks* alike; two rules that change for different reasons should stay separate.
* **Tell, don't ask** — ask an object to do something (`account.withdraw(x)`) rather than pulling its data out and deciding for it (`if account.balance >= x: account.balance -= x`). It keeps encapsulation intact.
* **Law of Demeter** — talk to your immediate collaborators, not their internals. `order.customer.address.city` couples you to three classes; `order.shipping_city()` couples you to one.
* **YAGNI (you aren't gonna need it)** — do not build extension points nobody has asked for. In an interview, *describe* how the design would extend rather than implementing every hypothetical.

## Applying the principles in an interview

| Situation in the prompt | Principle to reach for |
|---|---|
| "The rules might change" (pricing, scheduling, fines) | Open/closed via a Strategy |
| Several kinds of a thing with different behaviour | Inheritance + polymorphism |
| Several kinds that differ only in numbers | One class with data (an attribute or config object) |
| External systems (bank, email, clock) | Dependency inversion; inject them |
| A class with "and" in its description | Single responsibility; split it |
| A subclass that refuses a parent method | Liskov violation; rethink the hierarchy |

The [next lesson](supp:ood-fundamentals/3-design-patterns) turns these principles into reusable patterns.

## Source(s) and further reading

* [SOLID — Wikipedia](https://en.wikipedia.org/wiki/SOLID)
* [Liskov substitution principle — Wikipedia](https://en.wikipedia.org/wiki/Liskov_substitution_principle)
* [Dependency inversion principle — Wikipedia](https://en.wikipedia.org/wiki/Dependency_inversion_principle)

* [Composition over inheritance — Wikipedia](https://en.wikipedia.org/wiki/Composition_over_inheritance)
* [Encapsulation (computer programming) — Wikipedia](https://en.wikipedia.org/wiki/Encapsulation_(computer_programming))
* [Law of Demeter — Wikipedia](https://en.wikipedia.org/wiki/Law_of_Demeter)
* [abc — Abstract Base Classes, Python documentation](https://docs.python.org/3/library/abc.html)
* [typing.Protocol — Python documentation](https://docs.python.org/3/library/typing.html#typing.Protocol)
