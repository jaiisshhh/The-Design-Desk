"""Corrected version of the Observer example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/observer/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Upstream fitness_data_subject.py imports FitnessData (never used) while fitness_data.py
  imports FitnessDataSubject, a circular import that stops the demo with an ImportError;
  here all classes live in one module and the unused import is gone.
- GoalNotifier congratulated again on every update once a goal had been passed; it now
  remembers which goals already fired (reset() starts a new day).
- notify_observers() looped over the live observer list, so an observer that unsubscribed
  during notification made the next one be skipped; it now iterates over a snapshot.
- register_observer() accepted the same observer twice, which then got every update twice;
  duplicates are now ignored.
- Observers also record what they received (last_shown, entries, messages) so the demo
  can assert that each one was notified with the right data.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class FitnessDataObserver(ABC):
    """Observer interface."""

    @abstractmethod
    def update(self, fitness_data: FitnessData) -> None:
        """Called after the subject changes; pull style, so read what you need from it."""


class FitnessDataSubject(ABC):
    """Subject interface."""

    @abstractmethod
    def register_observer(self, observer: FitnessDataObserver) -> None: ...

    @abstractmethod
    def remove_observer(self, observer: FitnessDataObserver) -> None: ...

    @abstractmethod
    def notify_observers(self) -> None: ...


class FitnessData(FitnessDataSubject):
    """Concrete subject: holds the state and notifies observers when it changes."""

    def __init__(self) -> None:
        self._observers: list[FitnessDataObserver] = []
        self._steps = 0
        self._calories_burned = 0.0
        self._distance_covered = 0.0

    def register_observer(self, observer: FitnessDataObserver) -> None:
        if observer not in self._observers:
            self._observers.append(observer)

    def remove_observer(self, observer: FitnessDataObserver) -> None:
        if observer in self._observers:
            self._observers.remove(observer)

    def notify_observers(self) -> None:
        # Iterate over a copy: an observer may (un)subscribe while being notified.
        for observer in list(self._observers):
            observer.update(self)

    def set_fitness_data(self, steps: int, calories_burned: float, distance_covered: float) -> None:
        self._steps = steps
        self._calories_burned = calories_burned
        self._distance_covered = distance_covered
        print(f"FitnessData updated: Steps={steps}, Calories={calories_burned}, Distance={distance_covered}")
        self.notify_observers()

    @property
    def steps(self) -> int:
        return self._steps

    @property
    def calories_burned(self) -> float:
        return self._calories_burned

    @property
    def distance_covered(self) -> float:
        return self._distance_covered


class LiveActivityDisplay(FitnessDataObserver):
    """Concrete observer: shows the latest values."""

    def __init__(self) -> None:
        self.last_shown: str | None = None

    def update(self, fitness_data: FitnessData) -> None:
        self.last_shown = (f"Steps: {fitness_data.steps}, "
                           f"Calories: {fitness_data.calories_burned:.1f}, "
                           f"Distance: {fitness_data.distance_covered:.2f} km")
        print(f"LiveActivityDisplay: {self.last_shown}")


class ProgressLogger(FitnessDataObserver):
    """Concrete observer: keeps a log of every update it receives."""

    def __init__(self) -> None:
        self.entries: list[tuple[int, float, float]] = []

    def update(self, fitness_data: FitnessData) -> None:
        entry = (fitness_data.steps, fitness_data.calories_burned, fitness_data.distance_covered)
        self.entries.append(entry)
        print(f"ProgressLogger: Logging fitness data - Steps: {entry[0]}, "
              f"Calories: {entry[1]:.1f}, Distance: {entry[2]:.2f} km")


class GoalNotifier(FitnessDataObserver):
    """Concrete observer: congratulates once per goal when it is reached."""

    def __init__(self, step_goal: int = 10000, calorie_goal: float = 500.0) -> None:
        self._step_goal = step_goal
        self._calorie_goal = calorie_goal
        self._step_goal_reached = False
        self._calorie_goal_reached = False
        self.messages: list[str] = []

    def update(self, fitness_data: FitnessData) -> None:
        if not self._step_goal_reached and fitness_data.steps >= self._step_goal:
            self._step_goal_reached = True
            self._notify(f"Congratulations! You've reached your step goal of {self._step_goal} steps!")
        if not self._calorie_goal_reached and fitness_data.calories_burned >= self._calorie_goal:
            self._calorie_goal_reached = True
            self._notify(f"Great job! You've burned {self._calorie_goal} calories!")

    def reset(self) -> None:
        """Start a new day: goals can be congratulated again."""
        self._step_goal_reached = False
        self._calorie_goal_reached = False

    def _notify(self, message: str) -> None:
        self.messages.append(message)
        print(f"GoalNotifier: {message}")


def fitness_app_observer_demo() -> None:
    print("=== Observer Pattern Demo - Fitness App ===")
    fitness_data = FitnessData()
    live_display = LiveActivityDisplay()
    progress_logger = ProgressLogger()
    goal_notifier = GoalNotifier(step_goal=8000, calorie_goal=300.0)

    fitness_data.register_observer(live_display)
    fitness_data.register_observer(progress_logger)
    fitness_data.register_observer(goal_notifier)

    print("\n--- First fitness data update ---")
    fitness_data.set_fitness_data(5000, 250.0, 3.2)
    assert live_display.last_shown == "Steps: 5000, Calories: 250.0, Distance: 3.20 km"
    assert progress_logger.entries == [(5000, 250.0, 3.2)]
    assert goal_notifier.messages == []  # neither goal reached yet

    print("\n--- Second fitness data update ---")
    fitness_data.set_fitness_data(8500, 350.0, 5.1)
    assert progress_logger.entries[-1] == (8500, 350.0, 5.1)
    assert len(goal_notifier.messages) == 2  # both goals reached, one message each

    print("\n--- Removing progress logger ---")
    fitness_data.remove_observer(progress_logger)

    print("\n--- Third fitness data update (no progress logger) ---")
    fitness_data.set_fitness_data(12000, 600.0, 7.8)
    assert live_display.last_shown.startswith("Steps: 12000")
    assert len(progress_logger.entries) == 2  # removed observer is no longer notified
    assert len(goal_notifier.messages) == 2  # goals are not congratulated again

    # A new day: after reset() the notifier fires again.
    goal_notifier.reset()
    fitness_data.set_fitness_data(9000, 100.0, 6.0)
    assert goal_notifier.messages[-1].startswith("Congratulations!") and len(goal_notifier.messages) == 3


def check_edge_cases() -> None:
    """Duplicate registration and unsubscribing during notification."""

    class OneShotAlert(FitnessDataObserver):
        """Removes itself on its first update."""

        def __init__(self, subject: FitnessData) -> None:
            self.subject = subject
            self.calls = 0

        def update(self, fitness_data: FitnessData) -> None:
            self.calls += 1
            self.subject.remove_observer(self)

    data = FitnessData()
    alert = OneShotAlert(data)
    logger = ProgressLogger()
    data.register_observer(alert)
    data.register_observer(logger)
    data.register_observer(logger)  # ignored: already registered

    print("\n--- Edge cases ---")
    data.set_fitness_data(100, 5.0, 0.1)
    assert alert.calls == 1
    assert logger.entries == [(100, 5.0, 0.1)]  # not skipped, and notified only once
    data.set_fitness_data(200, 10.0, 0.2)
    assert alert.calls == 1  # it unsubscribed itself
    assert len(logger.entries) == 2


if __name__ == "__main__":
    fitness_app_observer_demo()
    check_edge_cases()
    print("\nAll observer checks passed.")
