# State Pattern

State is a **behavioral** pattern that lets an object change its behaviour when its internal mode changes, by delegating each request to a separate state object. It replaces the same `if status == ...` ladder repeated in every method. In a vending machine, pressing "select item" means something different before and after money is inserted; with State, each mode is a class that knows what that button should do. The [design patterns lesson](supp:ood-fundamentals/3-design-patterns#state) shows a minimal traffic light.

## Intent

Represent each mode as an object with the same interface. The *context* holds the current state and forwards requests to it; states perform the work and switch the context to the next state when an event calls for it.

## When to use it

* A finite set of modes with defined transitions, and several operations whose behaviour differs per mode.
* Rules that keep growing: vending machines, ATMs, order lifecycles, document workflows, network connections.
* Invalid operations in some modes should be refused cleanly.

## When not to use it

* For two or three modes with trivial behaviour, an `Enum` plus a `match` statement or a transition table is clearer, and shows every transition in one place.
* State classes spread transitions across many files, and states that name their successors are coupled to each other.
* States without data can be shared instances; creating a new object on every transition is harmless in Python but unnecessary.

## How the example works

* `MachineState` (`machine_state.py`) declares `insert_coin`, `select_item`, `dispense_item` and `cancel_transaction`, each receiving the `VendingMachine`.
* `VendingMachine` (`vending_machine.py`) is the context. It holds the current state, the money inserted and a fixed price of 1.50, forwards each public method to the state, and offers helpers such as `has_sufficient_money()` and `return_money()`.
* `IdleState` moves to `ItemSelectedState` when a coin arrives. `ItemSelectedState` checks the money on selection: enough moves to `DispensingState` and dispenses; too little moves to `HasMoneyState`, which accepts more coins and checks again. `DispensingState` refuses input and returns to `IdleState` once the item is out. Cancelling refunds and returns to idle.
* `vending_machine_app.py` runs five scenarios: underpaying then topping up, cancelling, exact change, overpaying, and input during dispensing.

Flaws: inserting a coin moves to `ItemSelectedState` although no item has been chosen, so the names mislead. Money handling lives in the context, outside the states: `insert_coin()` adds the money *before* asking the state, so a coin "rejected" while dispensing is still kept, and `dispense_item()` deducts the price whenever enough money is present, even if the state refused to dispense. Dispensing finishes synchronously, so scenario 5 actually runs in the idle state and never exercises the rejection branch. Money is also stored as a float.

## In interviews

* The [vending machine](supp:ood/vending-machine) and [ATM](supp:ood/atm) problems.
* Elevator modes (idle, moving up, moving down, maintenance) and order or payment lifecycles.
* Traffic lights and document approval workflows.
* **Common mistake:** putting mode checks back into the context, or letting outside code set any state at will instead of going through events.

## Related patterns

* [Strategy](supp:lld-patterns/strategy) — same structure. A strategy is chosen by the client and knows nothing of others; states trigger their own transitions.
* [Flyweight](supp:lld-patterns/flyweight) — stateless state objects can be shared across many contexts.
* [Memento](supp:lld-patterns/memento) — can snapshot a context, including its current state, for rollback.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "State".
* [State — Refactoring.Guru](https://refactoring.guru/design-patterns/state)
* [State pattern — Wikipedia](https://en.wikipedia.org/wiki/State_pattern)
