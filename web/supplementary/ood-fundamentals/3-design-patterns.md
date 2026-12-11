# Design Patterns for Interviews

Design patterns are named, reusable solutions to recurring design problems. Most of the classic ones come from the 1994 "Gang of Four" book *Design Patterns*. The primer's object-oriented solutions use related ideas without naming them: the call center's escalation from operator to supervisor to director resembles Chain of Responsibility, and the parking lot's vehicle hierarchy relies on plain polymorphism. This lesson covers the nine patterns that come up most often in object-oriented design interviews, each with when to use it, a minimal Python example, and where it appears in practice problems.

One warning first: a pattern is only worth using when it solves a problem you can name. "I used the Strategy pattern so that new pricing rules are new classes rather than edits to `checkout`" is a strong statement. "I used five patterns" is not.

## Summary

| Pattern | Problem it solves | Typical interview appearance |
|---|---|---|
| Strategy | Swap an algorithm at runtime | Elevator scheduling, rate-limit algorithms, split rules, pricing |
| Observer | Notify many dependants of an event | Logger sinks, notifications, stock tickers |
| Factory / Factory Method | Hide which concrete class is created | Vehicles, pieces, notifications, parsers |
| Singleton | Exactly one instance | Configuration, registries — often better avoided |
| State | Behaviour depends on mode | Vending machine, ATM, order lifecycle, traffic light |
| Decorator | Add responsibilities by wrapping | Async log sinks, caching, coffee-shop pricing |
| Adapter | Make an incompatible interface fit | Third-party payment or map APIs |
| Command | Represent an action as an object | Undo in games and editors, job queues |
| Builder | Construct complex objects step by step | Pizza/burger orders, HTTP requests, queries |

## Strategy

**When:** a family of interchangeable algorithms, chosen by configuration or at runtime. It replaces `if kind == ...` chains.

```python
class ShippingCost(ABC):
    @abstractmethod
    def cost(self, weight_kg: float) -> int: ...

class Standard(ShippingCost):
    def cost(self, weight_kg: float) -> int: return 500 + int(100 * weight_kg)

class Express(ShippingCost):
    def cost(self, weight_kg: float) -> int: return 1500 + int(200 * weight_kg)

class Checkout:
    def __init__(self, shipping: ShippingCost):
        self.shipping = shipping          # swap at runtime: checkout.shipping = Express()
```

**Where:** dispatch policies in the [elevator system](supp:ood/elevator-system), algorithms in the [rate limiter](supp:ood/rate-limiter-lld), split types in [Splitwise](supp:ood/splitwise), computer players in [tic-tac-toe](supp:ood/tic-tac-toe). In Python a plain function can often serve as a strategy; use classes when the strategy has configuration or state.

## Observer

**When:** one object (the subject) changes, and an open-ended set of others must react, without the subject knowing who they are.

```python
class EventBus:
    def __init__(self):
        self._subscribers: list[Callable[[str], None]] = []

    def subscribe(self, callback: Callable[[str], None]) -> None:
        self._subscribers.append(callback)

    def publish(self, event: str) -> None:
        for callback in list(self._subscribers):
            callback(event)

bus = EventBus()
bus.subscribe(lambda e: print("email:", e))
bus.subscribe(lambda e: print("sms:", e))
bus.publish("order shipped")
```

**Where:** sinks in the [logging framework](supp:ood/logger), "hold ready" notifications in the [library system](supp:ood/library-management), floor displays in an elevator. Watch for observers that raise exceptions (one bad subscriber should not stop the rest) and for memory leaks when observers are never unsubscribed. At system scale the same idea becomes publish/subscribe messaging — see [event-driven architecture](supp:event-driven-architecture).

## Factory and Factory Method

**When:** the caller should not need to know which concrete class to instantiate, or creation involves logic. A *simple factory* is a function or static method that picks a class. The *Factory Method* pattern lets subclasses decide what to create by overriding a creation method.

```python
# Simple factory
def make_vehicle(kind: str, plate: str) -> Vehicle:
    classes = {"car": Car, "motorcycle": Motorcycle, "bus": Bus}
    try:
        return classes[kind](plate)
    except KeyError:
        raise ValueError(f"unknown vehicle type {kind}") from None

# Factory Method
class Dialog(ABC):
    @abstractmethod
    def create_button(self) -> Button: ...          # subclasses choose the product

    def render(self) -> None:
        self.create_button().draw()

class WebDialog(Dialog):
    def create_button(self) -> Button: return HtmlButton()
```

**Where:** creating vehicles or chess pieces from input, notification channels from user preferences, and per-key algorithm instances in the [rate limiter](supp:ood/rate-limiter-lld) (the limiter receives a factory callable).

## Singleton — and why it is often an anti-pattern

**What:** a class that guarantees only one instance and gives global access to it.

```python
class Config:
    _instance: "Config | None" = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance
```

**Why interviewers are wary of it:**

* It is a **global variable** with a nicer name: any code can reach it, so dependencies are hidden.
* It makes **testing hard**: tests share state through it and cannot substitute a fake.
* It couples code to **one instance forever**; "there is only one database" stops being true the day you add a replica.
* The naive version above is **not thread-safe**: two threads can both see `None` and create two instances (see [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics)).
* A subtle Python trap: with the `__new__` version above, `__init__` still runs on *every* `Config()` call, so any state it sets is silently reset.

**Better alternatives:** create one instance at start-up and *pass it in* (dependency injection), or use a Python module, which is imported once and acts as a natural single instance. If you mention Singleton in an interview, mention these drawbacks too — it shows judgement. The [logging framework](supp:ood/logger) uses a registry object instead of a singleton logger.

## State

**When:** an object's behaviour changes with its internal mode, and the same methods must do different things (or be refused) in each mode.

```python
class TrafficLight:
    def __init__(self):
        self.state: LightState = Red()

    def next(self) -> None:
        self.state = self.state.next()

class LightState(ABC):
    @abstractmethod
    def next(self) -> "LightState": ...

class Red(LightState):
    def next(self) -> LightState: return Green()

class Green(LightState):
    def next(self) -> LightState: return Yellow()

class Yellow(LightState):
    def next(self) -> LightState: return Red()
```

**Where:** the [vending machine](supp:ood/vending-machine) (idle, has money, out of service), the [ATM](supp:ood/atm) (idle, card inserted, authenticated), order lifecycles, document workflows. State and Strategy have the same shape; the difference is intent. A strategy is chosen *by the client* (often once, at configuration) and strategies know nothing about each other; states know their successors and *switch the context themselves* as events occur, as `Red.next()` returning `Green()` does above.
 For two or three trivial modes an enum plus a `match` statement is fine; reach for State when each mode has several methods with real rules.

## Decorator

**When:** add behaviour to an object without changing its class, by wrapping it in another object with the same interface. Decorators stack.

```python
class DataSource(ABC):
    @abstractmethod
    def read(self, key: str) -> bytes: ...

class CachedSource(DataSource):
    def __init__(self, inner: DataSource):
        self.inner, self.cache = inner, {}

    def read(self, key: str) -> bytes:
        if key not in self.cache:
            self.cache[key] = self.inner.read(key)
        return self.cache[key]

source = CachedSource(RetryingSource(DiskSource()))   # wrappers compose
```

**Where:** `AsyncSink` in the [logging framework](supp:ood/logger) wraps any sink; the classic coffee-order problem wraps a beverage with milk and syrup to add cost. Do not confuse with Python's `@decorator` syntax, which wraps *functions*; the idea is related but the GoF pattern wraps *objects*.

## Adapter

**When:** you have a class with the right capability but the wrong interface, typically a third-party library, and you cannot or should not change it.

```python
class PaymentGateway(ABC):
    @abstractmethod
    def charge(self, customer_id: str, cents: int) -> str: ...

class AcmePayAdapter(PaymentGateway):
    """Adapts a vendor SDK that takes dollars as floats and returns a dict."""
    def __init__(self, client: "AcmePayClient"):
        self.client = client

    def charge(self, customer_id: str, cents: int) -> str:
        response = self.client.make_payment(user=customer_id, amount_usd=cents / 100)
        return response["transaction_ref"]
```

**Where:** wrapping payment providers, map or SMS APIs, or legacy code. Together with dependency inversion, adapters keep vendor details out of your core classes.

## Command

**When:** you need to treat an action as data: queue it, log it, retry it, or undo it.

```python
@dataclass
class InsertText:
    position: int
    text: str

    def execute(self, doc: list[str]) -> None:
        doc.insert(self.position, self.text)

    def undo(self, doc: list[str]) -> None:
        del doc[self.position]

document: list[str] = []
history: list[InsertText] = []
cmd = InsertText(0, "hello")

cmd.execute(document); history.append(cmd)
history.pop().undo(document)
```

**Where:** undo in [tic-tac-toe](supp:ood/tic-tac-toe) and text editors, macro recording, job queues (a task message is a serialised command), and transaction types in an ATM.

## Builder

**When:** an object has many optional parts or must be assembled in steps, and a constructor with a dozen parameters would be unreadable or allow invalid combinations.

```python
class PizzaBuilder:
    def __init__(self, size: str):
        self._size, self._toppings, self._crust = size, [], "regular"

    def crust(self, kind: str) -> "PizzaBuilder":
        self._crust = kind
        return self

    def topping(self, name: str) -> "PizzaBuilder":
        self._toppings.append(name)
        return self

    def build(self) -> Pizza:
        if len(self._toppings) > 5:
            raise ValueError("too many toppings")
        return Pizza(self._size, self._crust, tuple(self._toppings))

pizza = PizzaBuilder("large").crust("thin").topping("olives").topping("basil").build()
```

**Where:** order configuration (pizza, burger, travel booking), building HTTP requests or SQL queries. In Python, keyword arguments with defaults and `dataclasses` already solve the "many optional parameters" problem, so use Builder when there is step-by-step validation or several representations to build.

## Choosing patterns in an interview

1. Design the classes from requirements first (see [How to Approach an Object-Oriented Design Interview](supp:ood-fundamentals/1-approaching-ood-interviews)).
2. Look for the *axis of change*: what is likely to vary? A varying algorithm suggests Strategy; varying modes suggest State; varying reactions to an event suggest Observer.
3. Name the pattern and the benefit in one sentence, then move on.
4. Be ready to explain the cost: more classes and indirection. For a tiny problem, a function and an `if` may be the better design.

## Source(s) and further reading

* [Design pattern catalog — Refactoring.Guru](https://refactoring.guru/design-patterns/catalog)
* [Strategy](https://refactoring.guru/design-patterns/strategy), [Observer](https://refactoring.guru/design-patterns/observer), [Factory Method](https://refactoring.guru/design-patterns/factory-method), [Singleton](https://refactoring.guru/design-patterns/singleton), [State](https://refactoring.guru/design-patterns/state) — Refactoring.Guru
* [Decorator](https://refactoring.guru/design-patterns/decorator), [Adapter](https://refactoring.guru/design-patterns/adapter), [Command](https://refactoring.guru/design-patterns/command), [Builder](https://refactoring.guru/design-patterns/builder) — Refactoring.Guru
* [Design Patterns (the Gang of Four book) — Wikipedia](https://en.wikipedia.org/wiki/Design_Patterns)
* [Singleton pattern (criticism section) — Wikipedia](https://en.wikipedia.org/wiki/Singleton_pattern)
