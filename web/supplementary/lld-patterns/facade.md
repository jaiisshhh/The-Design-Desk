# Facade Pattern

Facade is a **structural** pattern that puts one simple, task-focused entry point in front of a complicated subsystem. Instead of every client knowing the correct order of calls to version control, the build, the test runner and the deployment target, clients call `deploy(branch, server)` and the facade coordinates the rest.

## Intent

Reduce how much clients need to know about a subsystem's internals. The facade encodes the common workflow once; the subsystem classes stay unchanged and unaware of it.

## When to use it

* A subsystem has many classes, but most clients need the same few tasks.
* You want a clean layer boundary, such as a service layer over repositories and external clients.
* You are wrapping a complicated library so the rest of the codebase uses a small, stable API.

## When not to use it

* A facade can grow into a "god object" that does everything. It should orchestrate, not reimplement subsystem logic.
* It can hide options that some clients genuinely need. Keep the subsystem reachable for those cases; a facade should be a convenience, not a wall.
* If the subsystem is already simple, the extra layer is noise.
* A facade that constructs its own subsystems, as this one does, is hard to test with fakes. Accept them as constructor arguments instead.

## How the example works

* Four subsystem classes simulate slow work with `time.sleep()`: `VersionControlSystem.pull_latest_changes(branch)`, `BuildSystem.compile_project()` (its `get_artifact_path()` returns at once), `TestingFramework.run_unit_tests()` and `run_integration_tests()`, and `DeploymentTarget.transfer_artifact()` and `activate_new_version()`.
* `deployment_app_direct.py` shows life without a facade: the client creates all four objects and runs every step itself, checking each result.
* `DeploymentFacade` (`deployment_facade.py`) creates the four objects in its constructor. Its `deploy()` runs the same sequence — pull, compile, unit tests, integration tests, transfer, activate — and stops early if a step fails.
* `deployment_app_facade.py` deploys `main` to production and `develop` to staging in two calls.

Things to know: the simulated delays add up to about nine seconds per deployment (1 + 2 + 1.5 + 3 + 1 + 0.5), so the facade demo takes roughly eighteen seconds. Failures are only printed and `deploy()` returns `None`, so a caller cannot tell whether it worked; returning a result or raising would be better. In this demo every step always succeeds.

## In interviews

* A booking service in a movie-ticket or hotel design that coordinates seat locking, payment and notification.
* Order placement in e-commerce (inventory, payment, shipping).
* The top-level "system" class in many LLD answers — for example, a parking-lot or library system object that exposes a handful of use cases.
* **Common mistake:** putting every subsystem's business rules inside the facade instead of delegating to the subsystem classes.

## Related patterns

* [Adapter](supp:lld-patterns/adapter) — makes one object fit an existing interface; Facade defines a new, simpler interface over many objects.
* [Mediator](supp:lld-patterns/mediator) — also centralises, but colleagues know the mediator and talk through it in both directions; subsystem classes do not know a facade exists.
* [Singleton](supp:lld-patterns/singleton) — facades are often single instances; prefer creating one and passing it in.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Facade".
* [Facade — Refactoring.Guru](https://refactoring.guru/design-patterns/facade)
* [Facade pattern — Wikipedia](https://en.wikipedia.org/wiki/Facade_pattern)
