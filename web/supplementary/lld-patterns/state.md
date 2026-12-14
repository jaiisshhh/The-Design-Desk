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

The page shows upstream's example (`design-patterns/python/state/`) followed by a corrected version written for this site, `state.py`; this section walks through the corrected one.

* `MachineState` declares `insert_coin(machine, amount)`, `select_item`, `dispense_item` and `cancel_transaction`, each receiving the `VendingMachine`.
* `VendingMachine` is the context. It forwards each public method to the current state, keeps money in integer cents (`insert_coin(150)` is $1.50, the price), and records `sales`, `items_dispensed` and a `coin_return` list. States update it through helpers such as `add_money()`, `start_dispensing()` and `return_money()`.
* `IdleState` accepts a coin and moves to `HasMoneyState` (money in, no item yet). There, selecting with enough money calls `start_dispensing()`; too little moves to `ItemSelectedState`, which takes more coins and starts dispensing as soon as the item is paid for.
* `start_dispensing()` charges the price exactly once, returns any change, and moves to `DispensingState`. An explicit `dispense_item()` call, the "item has dropped" event, returns to `IdleState`; until then coins are handed straight back and selecting or cancelling is refused.
* Cancelling in `HasMoneyState` or `ItemSelectedState` refunds everything and returns to idle.
* The `__main__` demo runs upstream's five scenarios and asserts state, balance, sales and coin return after each step, plus that every cent inserted became a sale or came back out.

### The upstream example

Upstream moves to `ItemSelectedState` when a coin is inserted, before anything is selected. Its context adds each coin before asking the state, so a coin "rejected" while dispensing is kept, and deducts the price whenever enough money is present, even if the state refused to dispense. Dispensing finishes inside `select_item()`, so scenario 5 actually runs in the idle state. Money is a float. See "What changed" under the corrected version for each fix.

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
