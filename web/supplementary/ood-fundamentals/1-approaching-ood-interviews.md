# How to Approach an Object-Oriented Design Interview

The primer's object-oriented design section gives worked solutions — a hash map, an LRU cache, a call center, a deck of cards, a parking lot and an online chat — but not the method behind them. This lesson supplies that method. It uses the primer's [parking lot solution](primer:solutions/object_oriented_design/parking_lot/parking_lot.ipynb) as a running example, so open it alongside.

An object-oriented design (OOD) interview, sometimes called low-level design, is different from a system design interview. Nobody asks about load balancers or sharding. Instead you model one program: which classes exist, what each is responsible for, how they relate, and how the main use cases flow through them. You are judged on clarity, sensible responsibilities, extensibility and correct code, not on knowing every design pattern.

## A seven-step method

| Step | Output | Rough share of a 45-minute interview |
|---|---|---|
| 1. Clarify requirements | A short list of assumptions | 5 min |
| 2. Find nouns and verbs | Candidate classes and methods | 3 min |
| 3. Define classes and relationships | Who owns whom, what inherits from what | 5 min |
| 4. Draw a class table | Attributes and methods per class | 5 min |
| 5. Walk through key flows | Code or pseudocode for the core use cases | 15–20 min |
| 6. Edge cases and extensibility | Fixes and "what if" answers | 5 min |
| 7. Review against pitfalls | A last check before time runs out | 2 min |

The timings are guidance, not rules. The important thing is that you do not start writing code before step 3, and that you leave time for step 5, because a design with no working flow is hard to evaluate.

## Step 1: Clarify requirements

OOD prompts are deliberately vague. "Design a parking lot" could mean a single-floor car park or a multi-storey garage with payment machines. Ask questions, state assumptions, and write them down where the interviewer can see them. The primer's notebooks use a compact question-and-answer style worth copying; for the parking lot it looks like this:

* Which kinds of vehicle must the lot handle?
    * Motorcycles, cars and buses
* Do they need different spots?
    * Yes: a motorcycle fits any spot, a car fits a compact or large spot, and a bus needs five large spots in a row
* Is there more than one level?
    * Yes

Good questions narrow **scope** (which features), **scale** (how many objects; only matters if it changes the data structures), **rules** (who can do what, what is invalid) and **lifecycle** (what happens when something ends — a car leaves, a game is over). Also ask what is *out of scope*: payments, reservations and display boards are easy to exclude, and excluding them explicitly shows judgement.

## Step 2: Identify entities (nouns) and behaviours (verbs)

Re-read the requirements and underline the nouns and verbs.

* **Nouns:** parking lot, level, row, spot, vehicle, motorcycle, car, bus, size.
* **Verbs:** park, leave (unpark), find a spot, fit (can this vehicle fit this spot?), count free spots.

Nouns are candidate classes or attributes; verbs are candidate methods. Not every noun becomes a class. "Row" is just a number on a spot; "size" is an enum. A useful test: a noun deserves a class if it has **both state and behaviour**, or if several kinds of it behave differently (vehicles).

Then assign each verb to the class that has the information to perform it. "Can this vehicle fit in this spot?" needs the vehicle's type and the spot's size; the primer puts `can_fit_in_spot` on `Vehicle`, so each vehicle subclass encodes its own rule. "Find a spot" needs the list of spots, so it belongs on `Level`.

## Step 3: Define classes and relationships

There are four relationships worth naming:

| Relationship | Meaning | Parking lot example |
|---|---|---|
| Inheritance ("is a") | Subclass is a specialised kind of its parent | `Car` is a `Vehicle` |
| Composition ("owns") | Part cannot exist without the whole; whole creates it | `ParkingLot` owns its `Level`s; a `Level` owns its `ParkingSpot`s |
| Aggregation / association ("uses", "refers to") | Independent objects linked to each other | A `ParkingSpot` refers to the `Vehicle` parked in it; the vehicle exists before and after |
| Dependency | Uses another type briefly, e.g. as a parameter | `Level.park_vehicle(vehicle)` |

Prefer composition to inheritance unless there is a genuine "is a" relationship with different behaviour. Vehicles are a fair use of inheritance because each kind answers `can_fit_in_spot` differently. Levels are not subclasses of the lot — they are parts of it. The [next lesson](supp:ood-fundamentals/2-oo-principles) covers this trade-off in depth.

Also decide **multiplicities**: one lot has many levels; one level has many spots; a bus occupies five spots, everything else occupies one. Multiplicities drive data structures (`list[Level]`, `list[ParkingSpot]`, `spots_taken: list[ParkingSpot]` on the vehicle).

## Step 4: Draw a class table

A full UML diagram takes too long to draw in an interview. A table carries the same information and is easy to type in a shared document:

| Class | Key attributes | Key methods | Relationships |
|---|---|---|---|
| `VehicleSize` (enum) | `MOTORCYCLE`, `COMPACT`, `LARGE` | — | Used by vehicles and spots |
| `Vehicle` (abstract) | `license_plate`, `vehicle_size`, `spot_size` (number of spots needed), `spots_taken` | `can_fit_in_spot(spot)` (abstract), `take_spot`, `clear_spots` | Parent of `Motorcycle`, `Car`, `Bus` |
| `ParkingLot` | `levels` | `park_vehicle(vehicle)` | Owns `Level`s |
| `Level` | `floor`, `spots`, `available_spots` | `park_vehicle`, `spot_freed`, `_find_available_spot` | Owns `ParkingSpot`s |
| `ParkingSpot` | `level`, `row`, `spot_number`, the spot's size, `vehicle` | `is_available`, `can_fit_vehicle`, `park_vehicle`, `remove_vehicle` | Refers to one `Vehicle` |

The notebook's naming is not fully consistent (a spot stores `spot_size` and `vehicle_size`, but `can_fit_in_spot` reads `spot.size`), which is itself a useful lesson: settle on one name per concept in your table before you write code.

Keep attributes private where callers should not change them directly (`available_spots` should only change through `park_vehicle` and `spot_freed`). Mark abstract methods. Note which collection type you will use and why.

## Step 5: Walk through key flows

Now trace the core use cases through the classes, in code. For the parking lot the two flows are *park* and *leave*.

**Park.** `ParkingLot.park_vehicle(vehicle)` asks each level in turn. A level finds a spot where the vehicle fits; the spot records the vehicle; the vehicle records the spot; the level's free count drops.

The primer's `Level._find_available_spot` is left as a stub. Completing it is a good exercise, because the bus rule is the interesting part:

```python
def _find_available_spot(self, vehicle):
    """Return the first spot that starts `vehicle.spot_size` consecutive free,
    fitting spots in one row, or None. Assumes self.spots is in row order."""
    run_start, run_length = None, 0
    for spot in self.spots:
        if not spot.can_fit_vehicle(vehicle):
            run_start, run_length = None, 0          # the run is broken
            continue
        if run_length and spot.row != run_start.row:
            run_start, run_length = None, 0          # a run cannot cross rows
        if run_length == 0:
            run_start = spot
        run_length += 1
        if run_length == vehicle.spot_size:
            return run_start
    return None
```

Saying the algorithm out loud matters as much as the code: "scan spots in order, count a run of consecutive spots in the same row that fit; return the start when the run reaches the vehicle's size". That is O(number of spots) per request; if the interviewer asks for faster, keep a free list per spot size.

**Leave.** `vehicle.clear_spots()` tells each spot to remove the vehicle; each spot should then tell its level `spot_freed()` (the notebook leaves `remove_vehicle` as a stub for you to complete).
 Notice the direction of calls: the spot notifies the level rather than the level polling every spot. Walking through flows is where you discover missing methods (`spot_freed`) and missing links (a spot needs a reference to its level).

## Step 6: Edge cases and extensibility

Run through edge cases deliberately, as a checklist:

* **Empty and full:** lot full, no level can take a bus, leaving a car that never parked.
* **Invalid input:** unknown vehicle type, duplicate licence plate, negative counts.
* **Boundaries:** a bus run that would cross the end of a row.
* **Concurrency:** two entrance gates assign the same spot at the same moment. Mention that `park_vehicle` must be atomic (a lock per level, or a single assignment thread) — see [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics).

Then show extensibility: "If we add electric vehicles that need charging spots, we add an `ElectricCar` subclass and a `CHARGING` size; `Level` and `ParkingLot` do not change." This is the open/closed principle in action, and it is usually the question that separates a good answer from a great one. If the rules for choosing a spot might change (nearest the exit, fill top floor first), make spot selection a **Strategy** — see [Design Patterns for Interviews](supp:ood-fundamentals/3-design-patterns).

## Step 7: Common pitfalls

* **Coding before clarifying.** You end up designing a different problem from the one the interviewer had in mind.
* **The god class.** One `ParkingLotManager` with every attribute and method. Split by responsibility.
* **Inheritance for everything.** `CompactSpot`, `LargeSpot` and `MotorcycleSpot` subclasses that differ only in a size value. Use an attribute (data) unless behaviour really differs.
* **Pattern bingo.** Naming patterns that do not solve a stated problem. Each pattern should answer "what change does this make easy?".
* **Ignoring invalid states.** Every method should leave objects consistent: if parking fails halfway (a bus got three of its five spots), undo or check everything first.
* **Silent interviewing.** Narrate trade-offs. "I'm using a list here because levels are few and ordered; a dict would help if we looked levels up by name."
* **Forgetting the flow.** A beautiful class table with no `park_vehicle` walkthrough leaves the interviewer unable to judge whether it works.

## Practising

Work through the primer's solutions and the supplementary [OOD problems](supp:ood/elevator-system) with this method: write the questions and answers first, then the class table, then the code, then a test block that exercises the flows. Compare your table with the reference solution before reading its code. The supplementary problems — such as the [circular array](supp:ood/circular-array) the primer lists without a solution, or the [vending machine](supp:ood/vending-machine) — include complete, runnable Python with asserts.

## Source(s) and further reading

* [Primer: parking lot notebook](primer:solutions/object_oriented_design/parking_lot/parking_lot.ipynb)
* [Primer: call center notebook](primer:solutions/object_oriented_design/call_center/call_center.ipynb)
* [Object-oriented analysis and design — Wikipedia](https://en.wikipedia.org/wiki/Object-oriented_analysis_and_design)
* [Class diagram — Wikipedia](https://en.wikipedia.org/wiki/Class_diagram)
* [Object composition — Wikipedia](https://en.wikipedia.org/wiki/Object_composition)
* [abc — Abstract Base Classes, Python documentation](https://docs.python.org/3/library/abc.html)
