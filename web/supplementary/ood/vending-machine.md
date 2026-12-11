# Design a Vending Machine

## Constraints and assumptions

* What does the machine sell?
    * Products in slots identified by a code such as `A1`; each slot holds one product type with a quantity
* How do customers pay?
    * Coins only: 5, 10, 25 and 100 cents. Cards and notes are an extension
* Does the machine give change?
    * Yes, from a coin box that also receives the coins customers pay with
* What if it cannot make change?
    * Refuse the sale, keep the customer's coins in escrow, and let them add exact change or press refund
* What can the customer do?
    * Insert coins, select a product, press refund (coin return)
* What can the operator do?
    * Restock slots, load coins, put the machine out of service and back
* What errors must be handled?
    * Unknown code, sold out, not enough money inserted, cannot make change, any customer action while out of service
* How is money represented?
    * As integer cents, never floats, so 0.1 + 0.2 rounding problems cannot occur
* Do we need concurrency?
    * No, a vending machine serves one customer at a time

## Approach

The same button does different things depending on what has happened before: pressing a product code with no money inserted shows the price; with enough money it dispenses; while out of service it does nothing. Behaviour that depends on a mode is the signal for the **State pattern**. Without it, every public method starts with `if state == ...: elif state == ...:`, and adding a new mode means editing all of them.

| Class | Responsibility |
|---|---|
| `Coin` (enum) | Accepted coins and their values in cents |
| `Product`, `Slot` | What is sold, at what price; how many are left in each slot |
| `Purchase` | Result of a sale: the product and the change coins |
| `State` (abstract) | Interface: `insert_coin`, `select`, `refund` |
| `IdleState`, `HasMoneyState`, `OutOfServiceState` | One class per mode, each implementing the three actions |
| `VendingMachine` | The context: holds inventory, coin box, escrow and the current state; delegates customer actions; exposes operator actions |
| `make_change()` | Pure function computing the fewest coins for an amount from a limited supply |
| `VendingError` and subclasses | Specific, catchable failures (`SoldOutError`, `ExactChangeError`, …) |

The state transitions:

| From | Event | To |
|---|---|---|
| `Idle` | `insert_coin` | `HasMoney` |
| `Idle` | `select` (raises, showing the price), `refund` (returns nothing) | `Idle` |
| `HasMoney` | `insert_coin`, or a `select` that fails | `HasMoney` |
| `HasMoney` | successful `select`, or `refund` | `Idle` |
| `Idle` or `HasMoney` | `set_out_of_service` (refunds any escrow first) | `OutOfService` |
| `OutOfService` | `insert_coin` or `select` (raise `InvalidStateError`) | `OutOfService` |
| `OutOfService` | `set_in_service` | `Idle` |

**Patterns and principles used**

* **State** — each mode's rules live in one class. `VendingMachine.insert_coin` is one line: `self._state.insert_coin(self, coin)`.
* **Single responsibility** — change-making is a separate pure function, easy to test in isolation and reusable (the ATM problem faces the same "change from a limited supply" question for banknotes).

* **Fail without side effects** — every check happens before any field is changed, so a rejected sale leaves stock, coins and escrow exactly as they were.

## Solution walkthrough

The code is in `vending-machine.py`.

### Escrow and the coin box

Inserted coins go into `_inserted`, a list that acts as escrow. They are not mixed into the coin box until a sale succeeds. This gives two good properties: a refund returns the *exact* coins the customer inserted (not an equal value in other coins), and a failed sale needs no rollback.

### The states

* **`IdleState`** — `insert_coin` stores the coin and moves to `HasMoneyState`. `select` first validates the code (so "sold out" or "no such product" beats "insert money"), then raises `InsufficientFundsError` with the price in the message, which is what the display would show. `refund` returns nothing.
* **`HasMoneyState`** — more coins are accepted. `select`:
    1. Looks up the product (may raise `InvalidSelectionError` or `SoldOutError`).
    2. Checks the balance covers the price.
    3. Builds a *candidate* coin box (`coin box + escrow`) and asks `make_change` for the difference.
    4. Only if change is possible does it commit: new coin box, empty escrow, stock minus one, record the sale, go back to `IdleState`.
* **`OutOfServiceState`** — `insert_coin` and `select` raise `InvalidStateError`; `refund` returns nothing, because escrow is always empty in this state. `set_out_of_service()` refunds any escrow before entering it, so a customer is never left with money trapped in the machine.

Failed selections in `HasMoneyState` keep the machine in that state, so the customer can add coins or choose something cheaper.

### Making change with a limited supply

The greedy rule "always give the largest coin that fits" is optimal for US-style coin systems *when supply is unlimited*. A vending machine has limited coins, and then greedy can fail: to return 30 cents from one quarter and three dimes, greedy takes the quarter and is stuck needing 5 cents, while three dimes would work. `make_change` therefore runs a small dynamic program: it treats every physical coin as an item and keeps, for each reachable total, the shortest list of coins found so far. The machine holds at most a few hundred coins and amounts are a few hundred cents, so this is fast.

Because escrow is added to the candidate coin box before computing change, a customer's own coins can be returned as change in the same transaction: the last test pays 45 cents (a quarter and two dimes) for a 35-cent item with an otherwise empty coin box and gets one of their dimes back.

### Operator actions

`restock` adds stock to a slot, or assigns a new product to an empty slot; it refuses to mix two products in one slot. `load_coins` fills the change box and rejects zero or negative counts.
 `set_in_service` only works from `OutOfServiceState`. The asserts cover each of these, plus every error class.

## Extensions

* **More payment methods:** introduce a `PaymentMethod` strategy (`CoinPayment`, `CardPayment`). Card payments add an `AwaitingAuthorization` state with timeouts and a remote authoriser that can decline.
* **A `Dispensing` state:** real machines take a second or two to drop the product and can jam. A `Dispensing` state that rejects input, and a `Jammed` state that refunds and alerts an operator, slot naturally into the design.
* **Inventory alerts:** an observer notified when a slot drops below a threshold or the coin box can no longer make common change ("exact change only" light).
* **Telemetry and pricing:** a remote service pushes price changes; the machine reports sales. Keep prices in `Product` but load them from configuration.
* **Persistence:** a power cut mid-transaction must not lose escrow. Persist escrow and state transitions before acknowledging them.
* **Bulk purchases:** select several items before paying — the escrow becomes a cart.

## Source(s) and further reading

* [State pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/state)
* [State pattern — Wikipedia](https://en.wikipedia.org/wiki/State_pattern)
* [Finite-state machine (a vending machine is the classic example) — Wikipedia](https://en.wikipedia.org/wiki/Finite-state_machine)
* [Change-making problem — Wikipedia](https://en.wikipedia.org/wiki/Change-making_problem)
* [Design Patterns for Interviews](supp:ood-fundamentals/3-design-patterns)
