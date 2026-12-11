"""Design an Elevator System.

* Each Elevator serves its own stops with the LOOK algorithm (keep going in the
  current direction while there are stops ahead, then reverse).
* The ElevatorController assigns hall calls to cars through a pluggable
  DispatchStrategy (Strategy pattern), which can be swapped at runtime.
* Time is simulated with step() so the behaviour is deterministic and testable.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from typing import Optional


class Direction(Enum):
    UP = 1
    DOWN = -1
    IDLE = 0


@dataclass(frozen=True)
class HallCall:
    """A button pressed on a floor: 'I am on floor X and want to go UP/DOWN'."""
    floor: int
    direction: Direction

    def __post_init__(self) -> None:
        if self.direction is Direction.IDLE:
            raise ValueError("a hall call must be UP or DOWN")


class Elevator:
    def __init__(self, elevator_id: int, min_floor: int, max_floor: int, start_floor: int = 0) -> None:
        if not min_floor <= start_floor <= max_floor:
            raise ValueError("start floor outside the building")
        self.elevator_id = elevator_id
        self.min_floor = min_floor
        self.max_floor = max_floor
        self.current_floor = start_floor
        self.direction = Direction.IDLE
        self._stops: set[int] = set()
        self.served: list[int] = []          # floors where the doors opened, in order

    @property
    def stops(self) -> frozenset[int]:
        return frozenset(self._stops)

    def is_idle(self) -> bool:
        return not self._stops

    def add_stop(self, floor: int) -> None:
        if not self.min_floor <= floor <= self.max_floor:
            raise ValueError(f"floor {floor} does not exist")
        self._stops.add(floor)

    def _has_stops(self, direction: Direction) -> bool:
        if direction is Direction.UP:
            return any(f > self.current_floor for f in self._stops)
        if direction is Direction.DOWN:
            return any(f < self.current_floor for f in self._stops)
        return False

    def _choose_direction(self) -> Direction:
        """LOOK: continue while stops remain ahead; otherwise turn around."""
        if self.direction is not Direction.IDLE and self._has_stops(self.direction):
            return self.direction
        nearest = min(self._stops, key=lambda f: (abs(f - self.current_floor), f))
        return Direction.UP if nearest > self.current_floor else Direction.DOWN

    def step(self) -> Optional[int]:
        """Advance one tick: open doors at a requested floor, or move one floor.

        Returns the floor number when the doors open on this tick, else None.
        """
        if not self._stops:
            self.direction = Direction.IDLE
            return None
        if self.current_floor in self._stops:
            self._stops.remove(self.current_floor)
            self.served.append(self.current_floor)
            if not self._stops:
                self.direction = Direction.IDLE
            return self.current_floor
        self.direction = self._choose_direction()
        self.current_floor += self.direction.value
        return None

    def __repr__(self) -> str:
        return (f"Elevator(id={self.elevator_id}, floor={self.current_floor}, "
                f"dir={self.direction.name}, stops={sorted(self._stops)})")


class DispatchStrategy(ABC):
    """Decides which car should answer a hall call."""

    @abstractmethod
    def select(self, elevators: list[Elevator], call: HallCall) -> Elevator:
        """Return the elevator that should serve the call."""


class NearestCarStrategy(DispatchStrategy):
    """Lowest estimated cost wins.

    * idle car: cost = distance
    * car already heading towards the caller in the caller's direction: cost = distance
    * any other car must finish its sweep first: cost = distance + one building length
    """

    def cost(self, elevator: Elevator, call: HallCall) -> int:
        distance = abs(elevator.current_floor - call.floor)
        if elevator.is_idle():
            return distance
        heading_towards = (
            (elevator.direction is Direction.UP and call.floor >= elevator.current_floor)
            or (elevator.direction is Direction.DOWN and call.floor <= elevator.current_floor)
        )
        if heading_towards and elevator.direction is call.direction:
            return distance
        return distance + (elevator.max_floor - elevator.min_floor)

    def select(self, elevators: list[Elevator], call: HallCall) -> Elevator:
        return min(elevators, key=lambda e: (self.cost(e, call), e.elevator_id))


class LeastLoadedStrategy(DispatchStrategy):
    """Spread work: pick the car with the fewest pending stops, then the closest."""

    def select(self, elevators: list[Elevator], call: HallCall) -> Elevator:
        return min(elevators, key=lambda e: (len(e.stops), abs(e.current_floor - call.floor), e.elevator_id))


class ElevatorController:
    """Facade the buttons talk to. Owns the cars and the dispatch strategy."""

    def __init__(self, num_elevators: int, min_floor: int, max_floor: int,
                 strategy: Optional[DispatchStrategy] = None) -> None:
        if num_elevators <= 0 or min_floor >= max_floor:
            raise ValueError("need at least one elevator and two floors")
        self.min_floor = min_floor
        self.max_floor = max_floor
        self.elevators = [Elevator(i, min_floor, max_floor, min_floor) for i in range(num_elevators)]
        self.strategy: DispatchStrategy = strategy or NearestCarStrategy()

    def set_strategy(self, strategy: DispatchStrategy) -> None:
        self.strategy = strategy

    def request_pickup(self, floor: int, direction: Direction) -> Elevator:
        """Hall call. Returns the car that was assigned."""
        if not self.min_floor <= floor <= self.max_floor:
            raise ValueError(f"floor {floor} does not exist")
        call = HallCall(floor, direction)
        if direction is Direction.UP and floor == self.max_floor:
            raise ValueError("cannot go up from the top floor")
        if direction is Direction.DOWN and floor == self.min_floor:
            raise ValueError("cannot go down from the bottom floor")
        # A car already stopping there absorbs the call (no duplicate dispatch).
        for elevator in self.elevators:
            if floor in elevator.stops:
                return elevator
        elevator = self.strategy.select(self.elevators, call)
        elevator.add_stop(floor)
        return elevator

    def request_destination(self, elevator_id: int, floor: int) -> None:
        """Car call: a button pressed inside elevator `elevator_id`."""
        if not 0 <= elevator_id < len(self.elevators):   # a negative index would pick a car from the end
            raise ValueError(f"elevator {elevator_id} does not exist")
        self.elevators[elevator_id].add_stop(floor)

    def step(self) -> dict[int, int]:
        """Advance every car one tick. Returns {elevator_id: floor} for door openings."""
        opened: dict[int, int] = {}
        for elevator in self.elevators:
            floor = elevator.step()
            if floor is not None:
                opened[elevator.elevator_id] = floor
        return opened

    def run_until_idle(self, max_steps: int = 1_000) -> int:
        """Simulate until no car has pending stops. Returns the ticks used."""
        for tick in range(max_steps):
            if all(e.is_idle() for e in self.elevators):
                return tick
            self.step()
        raise RuntimeError("simulation did not settle")


def expect_raises(error: type[BaseException], action) -> None:
    """Test helper: fail unless `action()` raises `error`."""
    try:
        action()
    except error:
        return
    raise AssertionError(f"expected {error.__name__}")


if __name__ == "__main__":
    # LOOK order inside one car: from floor 0, stops 5, 2, 8 are served 2, 5, 8
    building = ElevatorController(num_elevators=1, min_floor=0, max_floor=10)
    car = building.elevators[0]
    for f in (5, 2, 8):
        building.request_destination(0, f)
    ticks = building.run_until_idle()
    assert car.served == [2, 5, 8] and car.current_floor == 8
    assert ticks == 8 + 3          # 8 floors of travel + 3 door openings
    assert car.direction is Direction.IDLE

    # A new stop behind the car is served after the stops ahead (no zig-zag)
    building.request_destination(0, 9)
    building.step()                 # move 8 -> 9
    building.request_destination(0, 3)
    building.request_destination(0, 10)
    building.run_until_idle()
    assert car.served[3:] == [9, 10, 3]

    # Dispatch: the closest idle car answers
    tower = ElevatorController(num_elevators=2, min_floor=0, max_floor=9)
    tower.elevators[1].current_floor = 9
    assert tower.request_pickup(8, Direction.DOWN).elevator_id == 1
    assert tower.request_pickup(1, Direction.UP).elevator_id == 0
    tower.run_until_idle()

    # Dispatch: a car moving away pays a penalty even if it is nearer
    tower = ElevatorController(num_elevators=2, min_floor=0, max_floor=9)
    a, b = tower.elevators
    a.current_floor = 4
    a.add_stop(9)
    a.step()                        # a is now at 5, heading UP
    assert a.direction is Direction.UP
    assert tower.request_pickup(3, Direction.UP) is b      # a would have to come back
    assert tower.request_pickup(7, Direction.UP) is a      # 7 is on a's way up

    # Duplicate hall calls are absorbed by the car already stopping there
    assert tower.request_pickup(7, Direction.UP) is a

    # Swap strategy at runtime (Strategy pattern)
    tower.set_strategy(LeastLoadedStrategy())
    assert tower.request_pickup(6, Direction.DOWN) is b   # b has fewer stops than a
    tower.run_until_idle()
    assert 3 in b.served and 6 in b.served and a.served == [7, 9]

    # Validation
    for bad in (lambda: tower.request_pickup(12, Direction.UP),
                lambda: tower.request_pickup(9, Direction.UP),
                lambda: tower.request_pickup(0, Direction.DOWN),
                lambda: tower.request_destination(0, -1),
                lambda: tower.request_destination(-1, 3),
                lambda: tower.request_destination(2, 3),

                lambda: HallCall(3, Direction.IDLE)):
        expect_raises(ValueError, bad)  # invalid requests are rejected

    print("elevator_system: all assertions passed")
