# Factory Method Pattern

Factory Method is a **creational** pattern in which a base class contains the logic that *uses* an object but leaves the choice of *which concrete class to create* to subclasses, through an overridable creation method. Code such as `send()` then works with any `Notification` without ever naming `EmailNotification`. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#factory-and-factory-method) introduces the idea; this folder compares it with a simple factory and naive code.

## Intent

Define an interface for creating an object, and let subclasses decide which class to instantiate. The base class programs against the product interface; each subclass overrides one method to supply a concrete product.

Three related ideas appear in this folder, and interviewers like you to tell them apart:

| Approach | What it is |
|---|---|
| Naive | `if`/`elif` that constructs objects inline wherever they are needed |
| Simple factory | One function or static method that maps a key to a class (common, but not one of the original book's patterns) |
| Factory Method | A creation method overridden by subclasses of a creator class |

## When to use it

* A base class or framework has shared logic that needs a product it cannot know in advance.
* Users of your code should extend it by subclassing, without editing it.

## When not to use it

* A parallel hierarchy of creators (one per product) is a lot of classes when the creators do nothing but create.
* Python classes are first-class objects, so passing the class itself, or keeping a registry dict, often replaces both patterns:

```python
CHANNELS = {"email": EmailNotification, "sms": SMSNotification}
notification = CHANNELS[kind]()
```

* A simple factory's `if`/`elif` still has to be edited for every new type; a registry avoids that.

## How the example works

* `Notification` (`notification.py`) is the product interface with `send(message)`. `EmailNotification`, `SMSNotification` and `PushNotification` are concrete products that print a line.
* `NotificationCreator` (`notification_creator.py`) declares the abstract factory method `create_notification()` and a concrete `send()` that calls it and then sends the message.
* `EmailNotificationCreator`, `SMSNotificationCreator` and `PushNotificationCreator` override `create_notification()` to return their product.
* `SimpleNotificationFactory.create_notification(type)` upper-cases a string and returns the matching product, raising `ValueError` for unknown types.
* `NotificationServiceNaive` constructs products inline in an `if`/`elif` and prints a message for unknown types.
* `factory_method_demo.py` runs all three approaches, sending one email, SMS and push message each.

Worth noticing: the creators add nothing except creation, so the example shows mechanics more than benefit; the pattern earns its keep when the creator's shared logic (formatting, retries, logging) is substantial. The simple factory contains the same `if`/`elif` as the naive service — the gain is only that it lives in one place.

## In interviews

* A notification service choosing a channel from user preferences.
* Creating vehicles in a parking lot, pieces in chess, or parsers by file type.
* **Common mistake:** calling every function that returns an object "Factory Method". Be able to say which of the three approaches above you are using and why.

## Related patterns

* [Abstract Factory](supp:lld-patterns/abstractfactory) — creates families of related products; often implemented as a set of factory methods.
* [Template Method](supp:lld-patterns/templatemethod) — a factory method is frequently one step of a template method; `send()` here is a tiny template method.
* [Prototype](supp:lld-patterns/prototype) — creates objects by cloning, with no creator subclasses at all.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Factory Method".
* [Factory Method — Refactoring.Guru](https://refactoring.guru/design-patterns/factory-method)
* [Factory method pattern — Wikipedia](https://en.wikipedia.org/wiki/Factory_method_pattern)
