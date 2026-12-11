# Design an Elevator System

## Constraints and assumptions

* How many elevators and floors?
    * One building, a configurable number of elevators (cars) and floors
* What requests exist?
    * **Hall calls**: a person on a floor presses UP or DOWN
    * **Car calls**: a passenger inside a car presses a destination floor
* Who decides which car answers a hall call?
    * A central controller, using a dispatch policy that can be changed (for example closest car at night, load balancing at rush hour)
* How does a single car order its stops?
    * It keeps moving in its current direction while it has stops ahead, then reverses (the LOOK variant of the elevator algorithm)
* Do we model time, doors, weight and speed?
    * Time is a discrete tick: each tick a car either moves one floor or opens its doors at a requested floor. Door timing, weight limits and acceleration are out of scope
* Can requests be invalid?
    * Yes: floors outside the building, UP from the top floor, DOWN from the ground floor. Reject them
* Do we handle emergencies and maintenance?
    * Not in the core design; see Extensions
* Should it be deterministic for testing?
    * Yes, the simulation is driven by explicit `step()` calls rather than real time

## Approach

Nouns from the requirements give the candidate classes: building, elevator (car), floor, button, request, controller, direction. Floors and buttons carry no behaviour of their own, so they become plain integers and method calls; a request becomes a small value object. Verbs — *request*, *assign*, *move*, *stop*, *open doors* — tell us where behaviour lives.

| Class | Responsibility |
|---|---|
| `Direction` (enum) | `UP`, `DOWN`, `IDLE`; the value (+1, −1, 0) doubles as the floor delta |
| `HallCall` (frozen dataclass) | A floor plus the direction the caller wants; validates itself |
| `Elevator` | One car: current floor, direction, pending stops; serves them in LOOK order via `step()`; records `served` floors |
| `DispatchStrategy` (abstract) | Chooses which car answers a hall call |
| `NearestCarStrategy` | Lowest estimated cost, penalising cars moving away |
| `LeastLoadedStrategy` | Fewest pending stops, then closest |
| `ElevatorController` | Facade for the buttons: validates requests, de-duplicates hall calls, delegates assignment to the strategy, advances the simulation |

Relationships: the controller **has** many elevators (composition — it creates and owns them) and **uses** one dispatch strategy (aggregation — it can be swapped).

**Patterns used**

* **Strategy** for dispatch. Scheduling policy is the part of an elevator system most likely to change, and the part an interviewer will most likely ask you to vary. Keeping it behind `DispatchStrategy.select(elevators, call)` means a new policy is a new class, not an edit to the controller (open/closed principle). `set_strategy` swaps it at runtime.
* **Facade** — `ElevatorController` is the single entry point for the outside world.
* An explicit **state machine** is possible for each car (idle, moving up, moving down, doors open, maintenance). Here the `direction` field plus the stop set is enough; the State pattern becomes worthwhile when doors, maintenance and emergency modes are added (see Extensions).

## Solution walkthrough

The code is in `elevator-system.py`.

### One car: the LOOK algorithm

`Elevator` stores its stops in a `set[int]`, so pressing the same button twice has no effect. Each call to `step()` does exactly one thing:

1. No stops → become `IDLE` and do nothing.
2. Current floor is a stop → "open the doors": remove it, append it to `served`, return the floor. If that was the last stop, become `IDLE`.
3. Otherwise pick a direction with `_choose_direction()` and move one floor.

`_choose_direction()` is the LOOK rule. If the car is already moving and there is still a stop ahead in that direction, keep going. Otherwise turn towards the nearest remaining stop. This prevents the "zig-zag" behaviour of serving requests in arrival order, which would make passengers ride back and forth. The asserts show it: a car at floor 0 with stops 5, 2 and 8 serves 2, 5, 8 in eleven ticks (eight moves and three door openings). A later test moves the car up to floor 9, still heading UP, then adds floor 3 (behind it) and floor 10 (ahead): it opens at 9, serves 10, and only then turns back for 3.

The classic **SCAN** algorithm travels all the way to the end of the building before reversing; **LOOK** reverses as soon as no stops remain ahead, which wastes less travel. Both are named after disk-arm scheduling, where the same problem appears.

### Many cars: dispatching hall calls

`ElevatorController.request_pickup(floor, direction)`:

1. Validates the floor and direction (no UP from the top floor).
2. If any car already plans to stop at that floor, returns that car instead of sending a second one.
3. Otherwise asks the strategy to `select` a car and adds the floor to its stops.

`NearestCarStrategy.cost()` estimates how long the caller will wait:

* An idle car costs its distance.
* A car moving towards the caller *and* in the caller's direction costs its distance — it will pass by anyway.
* Any other car first has to finish its sweep, so it gets a penalty of one building length on top of the distance.

The test builds this situation: car A is at floor 5 heading up to 9; car B is idle at 0. A hall call at floor 3 going UP goes to B (cost 3) even though A is closer (cost 2 + 9). A hall call at floor 7 going UP goes to A, which will pass floor 7 on its way up. Ties are broken by elevator id so results are deterministic.

Switching to `LeastLoadedStrategy` with `set_strategy` sends the next call to whichever car has fewer pending stops — useful when one car is overloaded with stops while another is idle.

### Car calls and the simulation

`request_destination(elevator_id, floor)` validates the car id and floor, then adds a stop directly to that car; no dispatch is needed because the passenger is already inside.
 `step()` advances every car and returns which doors opened, and `run_until_idle()` loops until no car has pending stops (with a guard against infinite loops). Because time is injected as ticks, every assert is deterministic.

### Simplifications to mention

* A stop is a floor, not a (floor, direction) pair. A car moving up will stop at a floor where someone pressed DOWN. Real controllers keep separate up and down stop sets and only answer a DOWN call while travelling down (or when turning around there).
* Capacity is ignored: a full car still accepts hall calls.
* Hall calls are assigned once. Production systems often re-evaluate assignments as cars move ("destination dispatch" goes further and asks for the destination at the lobby).

## Extensions

* **Direction-aware stops:** replace the set with `up_stops` and `down_stops` and serve each only in its direction. `_choose_direction` and `cost` change; the controller and strategies do not.
* **Car states with the State pattern:** `Idle`, `MovingUp`, `MovingDown`, `DoorsOpen`, `Maintenance`, `Emergency`. Each state decides how to react to `step()` and to new requests, e.g. `Maintenance` rejects hall calls, `Emergency` goes to the nearest floor and opens.
* **Capacity:** track load per car; skip full cars in the strategy's candidate list.
* **Express zones:** give each car a set of floors it serves; the strategy filters cars by zone first.
* **Concurrency:** in a real system button presses arrive on different threads. Protect each car's stop set with a lock or funnel all requests through a single queue consumed by the controller thread (see [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics)).
* **Observers for displays:** floor indicators and the car's panel subscribe to "arrived at floor" events instead of polling.
* **Metrics:** average wait time per strategy lets you compare policies in simulation before deploying them.

## Source(s) and further reading

* [Elevator algorithm (SCAN and LOOK) — Wikipedia](https://en.wikipedia.org/wiki/Elevator_algorithm)
* [Strategy pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/strategy)
* [Strategy pattern — Wikipedia](https://en.wikipedia.org/wiki/Strategy_pattern)
* [Design Patterns for Interviews](supp:ood-fundamentals/3-design-patterns)
* [Primer: design a call center (another dispatching problem)](primer:solutions/object_oriented_design/call_center/call_center.ipynb)
