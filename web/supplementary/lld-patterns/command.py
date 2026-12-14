"""Corrected version of the Command example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/command/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- RemoteControlWithUndo kept a single _last_command slot that was never cleared, so pressing
  undo twice reversed the same command twice. It now keeps an undo stack: each undo pops
  and reverses a different, earlier command, and undo on an empty history is a safe no-op.
- Added a redo stack: press_redo() re-executes the last undone command, and executing a new
  command clears it.
- LightOnCommand.undo() always turned the light off (and LightOffCommand.undo() always on),
  even if the light was already in that state before the command ran. Commands now record
  the light's previous state in execute() and restore exactly that in undo().
- Because a command now remembers per-execution state, the remote stores a copy of the
  command on each press (the GoF "copy before placing on the history list" advice). Upstream's
  demo reuses one command object for several presses, which would otherwise overwrite it.
- The demo asserts the light states after every press, undo and redo.
"""

from __future__ import annotations

import copy
from abc import ABC, abstractmethod


class Command(ABC):
    """Command interface."""

    @abstractmethod
    def execute(self) -> None: ...

    @abstractmethod
    def undo(self) -> None: ...


class Light:
    """Receiver - the object that knows how to perform the operations."""

    def __init__(self, location: str) -> None:
        self._location = location
        self._is_on = False

    def turn_on(self) -> None:
        self._is_on = True
        print(f"{self._location} light is ON")

    def turn_off(self) -> None:
        self._is_on = False
        print(f"{self._location} light is OFF")

    @property
    def is_on(self) -> bool:
        return self._is_on

    @property
    def location(self) -> str:
        return self._location


class LightCommand(Command):
    """Shared undo logic: remember the light's state before execute(), restore it in undo()."""

    def __init__(self, light: Light) -> None:
        self._light = light
        self._was_on: bool | None = None  # set by execute()

    def undo(self) -> None:
        if self._was_on is None:
            raise RuntimeError("undo() called before execute()")
        if self._was_on:
            self._light.turn_on()
        else:
            self._light.turn_off()


class LightOnCommand(LightCommand):
    """Concrete Command - turn light on."""

    def execute(self) -> None:
        self._was_on = self._light.is_on
        self._light.turn_on()


class LightOffCommand(LightCommand):
    """Concrete Command - turn light off."""

    def execute(self) -> None:
        self._was_on = self._light.is_on
        self._light.turn_off()


class RemoteControl:
    """Invoker - simple remote control (no undo, so no history needed)."""

    def __init__(self) -> None:
        self._command: Command | None = None

    def set_command(self, command: Command) -> None:
        self._command = command

    def press_button(self) -> None:
        if self._command:
            self._command.execute()
        else:
            print("No command set!")


class RemoteControlWithUndo:
    """Invoker - remote control with undo and redo stacks."""

    def __init__(self) -> None:
        self._command: Command | None = None
        self._history: list[Command] = []  # executed commands, newest last
        self._redo: list[Command] = []  # undone commands, newest last

    def set_command(self, command: Command) -> None:
        self._command = command

    def press_button(self) -> None:
        if not self._command:
            print("No command set!")
            return
        executed = copy.copy(self._command)  # one copy per press keeps its own _was_on
        executed.execute()
        self._history.append(executed)
        self._redo.clear()  # a new action invalidates the redo branch

    def press_undo(self) -> bool:
        if not self._history:
            print("No command to undo!")
            return False
        command = self._history.pop()
        command.undo()
        self._redo.append(command)
        print("Command undone")
        return True

    def press_redo(self) -> bool:
        if not self._redo:
            print("No command to redo!")
            return False
        command = self._redo.pop()
        command.execute()
        self._history.append(command)
        print("Command redone")
        return True


def command_pattern_demo() -> None:
    print("=== Command Pattern Demo ===")

    living_room_light = Light("Living Room")
    bedroom_light = Light("Bedroom")

    living_room_on = LightOnCommand(living_room_light)
    living_room_off = LightOffCommand(living_room_light)
    bedroom_on = LightOnCommand(bedroom_light)
    bedroom_off = LightOffCommand(bedroom_light)

    def lights() -> tuple[bool, bool]:
        return living_room_light.is_on, bedroom_light.is_on

    print("\n--- Simple Remote Control ---")
    remote = RemoteControl()
    remote.press_button()  # nothing set yet
    remote.set_command(living_room_on)
    remote.press_button()
    assert lights() == (True, False)
    remote.set_command(living_room_off)
    remote.press_button()
    assert lights() == (False, False)
    remote.set_command(bedroom_on)
    remote.press_button()
    assert lights() == (False, True)

    print("\n--- Remote Control with Undo ---")
    undo_remote = RemoteControlWithUndo()
    did_something = undo_remote.press_undo()  # empty history: safe no-op
    assert not did_something

    undo_remote.set_command(bedroom_on)
    undo_remote.press_button()  # bedroom was already on
    undo_remote.press_undo()
    assert lights() == (False, True)  # restored to ON; upstream turned it off

    undo_remote.set_command(bedroom_off)
    undo_remote.press_button()
    assert lights() == (False, False)
    undo_remote.press_undo()  # turns the bedroom light back on
    assert lights() == (False, True)

    print("\n--- Command Switching ---")
    undo_remote.set_command(living_room_on)
    undo_remote.press_button()
    undo_remote.set_command(bedroom_off)
    undo_remote.press_button()
    assert lights() == (True, False)

    undo_remote.press_undo()  # undoes bedroom off
    assert lights() == (True, True)
    undo_remote.press_undo()  # a different command: undoes living room on
    assert lights() == (False, True)
    did_something = undo_remote.press_undo()  # history exhausted; nothing changes
    assert not did_something
    assert lights() == (False, True)

    print("\n--- Redo ---")
    undo_remote.press_redo()  # living room on again
    assert lights() == (True, True)
    undo_remote.press_redo()  # bedroom off again
    assert lights() == (True, False)
    did_something = undo_remote.press_redo()
    assert not did_something

    undo_remote.press_undo()  # bedroom back on, redo stack now holds bedroom off
    undo_remote.set_command(living_room_off)
    undo_remote.press_button()  # a new command clears the redo stack
    assert lights() == (False, True)
    did_something = undo_remote.press_redo()
    assert not did_something

    undo_remote.press_undo()  # living room off undone -> on
    undo_remote.press_undo()  # redone living room on undone -> off (state re-captured on redo)
    assert lights() == (False, True)
    did_something = undo_remote.press_undo()
    assert not did_something

    print("\n--- Same command pressed twice ---")
    undo_remote.set_command(bedroom_off)
    undo_remote.press_button()  # bedroom: on -> off
    undo_remote.set_command(bedroom_on)
    undo_remote.press_button()  # off -> on (this press saw OFF)
    undo_remote.press_button()  # on -> on (this press saw ON)
    undo_remote.press_undo()  # back to what the second press saw: ON
    assert lights() == (False, True)
    undo_remote.press_undo()  # back to what the first press saw: OFF
    assert lights() == (False, False)
    undo_remote.press_undo()  # undo bedroom off -> ON
    assert lights() == (False, True)


if __name__ == "__main__":
    command_pattern_demo()
