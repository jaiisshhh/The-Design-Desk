# Mediator Pattern

Mediator is a **behavioral** pattern that stops a group of objects from talking to each other directly. Each object tells a central mediator "something changed about me", and the mediator decides who else must react. With *n* components wired to each other you can need up to n(n−1)/2 connections; with a mediator each component has exactly one.

## Intent

Encapsulate how a set of objects interact. The components (often called *colleagues*) know only the mediator, so they stay simple and reusable, and the coordination rules live in one place.

## When to use it

* Forms and dialogs where one field's value enables, disables or fills others.
* Chat rooms, air-traffic control, or a controller coordinating several devices.
* The interaction rules change more often than the components themselves.

## When not to use it

* The mediator can turn into a god object holding every rule in the system. It moves complexity rather than removing it.
* With two or three components, direct calls are clearer.
* Following the flow means jumping through the mediator, which makes code harder to read.
* If the reactions are independent of each other, an [observer](supp:lld-patterns/observer)-style event bus is looser coupling.

## How the example works

* `UIMediator` (`ui_mediator.py`) declares `component_changed(component)`.
* `UIComponent` (`ui_component.py`) is the colleague base class: it stores its mediator and offers `notify_mediator()`.
* `TextField` notifies the mediator whenever its `text` is set; `Button` notifies it on `click()` if enabled; `Label` simply holds text to display.
* `FormMediator` (`form_mediator.py`) holds the username field, password field, login button and status label. When either field changes, it enables the button only if both have text. When the button is clicked, it compares the credentials with a hard-coded `admin`/`1234` and writes a success or failure message to the label. No component refers to any other.

Flaws: `mediator_app.py`, the intended demo, is empty upstream, so there is nothing to run. Worse, `ui_component.py` and `ui_mediator.py` import each other at module level; that circular import makes the package fail with an `ImportError` (removing the import from `ui_mediator.py` and using a string annotation would fix it). The button also starts *enabled*, so it can be clicked before anything is typed. The hard-coded password is for illustration only.

Wiring the form would look like this:

```python
form = FormMediator()
user = TextField(form)
form.set_username_field(user)
user.text = "admin"        # triggers form.component_changed(user)
```

## In interviews

* A chat room that relays messages between users, so users never hold references to each other.
* An air-traffic control tower, or an auction house coordinating bidders.
* The central controller in an [elevator system](supp:ood/elevator-system) that receives floor requests and dispatches cars.
* **Common mistake:** letting colleagues call each other "just this once", or stuffing unrelated business logic into the mediator.

## Related patterns

* [Observer](supp:lld-patterns/observer) — broadcasts a change to whoever subscribed, with no central rules; mediators are often built on observer-style notifications but own the coordination logic.
* [Facade](supp:lld-patterns/facade) — one-way simplification that subsystems are unaware of; with a mediator, colleagues know it and communicate through it.
* [Command](supp:lld-patterns/command) — colleagues can send commands to the mediator instead of calling it with themselves as the argument.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Mediator".
* [Mediator — Refactoring.Guru](https://refactoring.guru/design-patterns/mediator)
* [Mediator pattern — Wikipedia](https://en.wikipedia.org/wiki/Mediator_pattern)
