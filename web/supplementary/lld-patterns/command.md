# Command Pattern

Command is a **behavioral** pattern that turns a request — "turn on the living-room light" — into an object. Once an action is an object, you can store it, pass it around, queue it, log it, replay it and, if it knows how to reverse itself, undo it. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#command) shows a text-insert command; this note looks at a smart-home remote.

## Intent

Wrap a request, its receiver and its parameters behind a uniform interface, usually `execute()` and often `undo()`. The *invoker* (a button) triggers commands without knowing what they do; the *receiver* (a light) does the real work.

## When to use it

* Undo and redo in editors, drawing tools and games.
* Queues and schedulers: a job message is a serialised command.
* Macros (a list of commands run as one) and audit logs that can be replayed.
* Buttons and menu items whose action is configured at runtime.

## When not to use it

* For a one-off call with no need to defer, log or undo, a class per action is ceremony.
* In Python, any callable — a function, a lambda or `functools.partial` — already *is* a command for the execute-only case. Classes pay off when you need `undo()`, metadata or serialisation.
* Undo is harder than it looks: reversing an action correctly often needs the state from *before* it ran, not just the opposite operation.

## How the example works

* `Command` (`command.py`) is the interface with `execute()` and `undo()`.
* `Light` (`light.py`) is the receiver, with `turn_on()`, `turn_off()` and an `is_on` property.
* `LightOnCommand` and `LightOffCommand` each hold a `Light`. `execute()` calls one method and `undo()` calls the opposite.
* `RemoteControl` is a simple invoker: `set_command()` stores a command and `press_button()` executes it.
* `RemoteControlWithUndo` also remembers the last executed command, and `press_undo()` calls its `undo()`.
* `command_pattern_demo.py` creates two lights and four commands, drives the simple remote, then shows undo and switching commands on the undo-capable remote.

Two simplifications: the undo history is a single slot that is never cleared, so pressing undo twice reverses the same command twice (the light toggles back). Real undo uses a stack you pop from, plus a redo stack that is cleared when a new command runs. Also, `LightOnCommand.undo()` always turns the light off, even if it was already on before the command ran; storing the previous state inside the command fixes that.

```python
def execute(self):
    self._was_on = self._light.is_on
    self._light.turn_on()
def undo(self):
    if not self._was_on:
        self._light.turn_off()
```

## In interviews

* Undo/redo in a text editor, or move history in [tic-tac-toe](supp:ood/tic-tac-toe) and chess.
* ATM operations (withdraw, deposit, transfer) as command objects that can be logged.
* Elevator requests or task-scheduler jobs placed on a queue.
* **Common mistake:** implementing undo without a history stack or without capturing the state needed to reverse the action.

## Related patterns

* [Memento](supp:lld-patterns/memento) — undo by restoring a snapshot instead of running an inverse operation; commands often store a memento.
* [Strategy](supp:lld-patterns/strategy) — also wraps behaviour in an object, but a strategy is *how* a context does its job; a command is *what* to do, possibly later.
* [Chain of Responsibility](supp:lld-patterns/chainofresponsibility) — commands are often the requests passed along a chain.
* [Composite](supp:lld-patterns/composite) — a macro command is a composite of commands.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Command".
* [Command — Refactoring.Guru](https://refactoring.guru/design-patterns/command)
* [Command pattern — Wikipedia](https://en.wikipedia.org/wiki/Command_pattern)
