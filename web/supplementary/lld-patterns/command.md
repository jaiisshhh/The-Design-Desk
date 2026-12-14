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

The page shows upstream's example (`design-patterns/python/command/`) followed by a corrected version written for this site, `command.py`; this section walks through the corrected one.

* `Command` is the interface with `execute()` and `undo()`. `Light` is the receiver, with `turn_on()`, `turn_off()` and an `is_on` property.
* `LightOnCommand` and `LightOffCommand` share a base class, `LightCommand`. `execute()` records whether the light was on, and `undo()` restores exactly that state:

```python
class LightOnCommand(LightCommand):
    """Concrete Command - turn light on."""

    def execute(self) -> None:
        self._was_on = self._light.is_on
        self._light.turn_on()
```

* `RemoteControl` is a simple invoker: `set_command()` stores a command and `press_button()` executes it.
* `RemoteControlWithUndo` keeps two stacks. `press_button()` executes a *copy* of the current command, pushes it onto the history and clears the redo stack. `press_undo()` pops, undoes and moves the command to the redo stack; `press_redo()` does the reverse. Both return `False` when there is nothing to do.
* The copy matters because each command holds per-execution state (`_was_on`); pressing the same object twice would otherwise overwrite it. GoF advises copying a command before putting it on the history list.
* The `__main__` demo replays upstream's story and asserts both lights after every step: two undos reverse two different commands, empty undo is safe, a new command clears redo, and a command pressed twice undoes correctly.

### The upstream example

Upstream's `RemoteControlWithUndo` keeps the last command in a single slot that is never cleared, so pressing undo twice reverses the same command twice. Its `LightOnCommand.undo()` always turns the light off, even if it was on before, which its own demo hits with the bedroom light. There is no redo. See "What changed" under the corrected version for each fix.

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
