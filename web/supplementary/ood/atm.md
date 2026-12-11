# Design an ATM

## Constraints and assumptions

* What can a customer do?
    * Insert a card, enter a PIN, check the balance, withdraw cash, deposit, and take the card back
* Who verifies the PIN and owns account balances?
    * The bank, reached over a network. The ATM never stores PINs or balances
* How many wrong PIN attempts are allowed?
    * Three; after the third the machine retains the card
* What notes does the machine hold?
    * A configurable set of denominations and counts (for example 50s and 20s). Withdrawals must be payable exactly with the notes on hand
* Are there withdrawal limits?
    * Yes, a daily limit per account, enforced by the bank
* Can one session do several transactions?
    * Yes, until the card is ejected
* What if the machine cannot pay out after the account is debited?
    * That must never happen: plan the payout before asking the bank to debit
* Is there an operator mode?
    * Yes, out of service for refilling cash, allowed only between sessions
* What is out of scope?
    * Receipts, multiple accounts per card, foreign cards and fees, network failures (see Extensions)

## Approach

An ATM session is a textbook state machine: the same "withdraw" button must be refused before authentication and allowed after it. Writing that as flags (`if self.card and self.authenticated and not self.out_of_service`) spreads the rules over every method. The **State pattern** puts the rules for each step of the session in one class. Any event not listed for a state raises `InvalidStateError`.

| From | Event | To |
|---|---|---|
| `Idle` | `insert_card` | `CardInserted` |
| `CardInserted` | correct PIN | `Authenticated` |
| `CardInserted` | wrong PIN, attempts left | `CardInserted` |
| `CardInserted` | third wrong PIN (card retained) | `Idle` |
| `CardInserted` or `Authenticated` | `eject_card` | `Idle` |
| `Authenticated` | `check_balance`, `withdraw`, `deposit` | `Authenticated` |
| `Idle` | `take_out_of_service` (operator) | `OutOfService` |
| `OutOfService` | `return_to_service` (operator) | `Idle` |

The classes:

| Class | Responsibility |

|---|---|
| `Card` | Card number and the account it belongs to |
| `BankService` (abstract) | What the ATM needs from a bank: `verify_pin`, `balance`, `withdraw`, `deposit` |
| `InMemoryBank` | Test double: salted PIN hashes, balances, daily limits |
| `CashDispenser` | Note inventory; `plan(amount)` finds the fewest notes, `dispense(plan)` removes them |
| `ATMState` → `IdleState`, `CardInsertedState`, `AuthenticatedState`, `OutOfServiceState` | Rules for each step of a session |
| `ATM` | Context: current state, inserted card, wrong-PIN count per card, retained cards, journal; delegates every action to the state |
| `ATMError` and subclasses | Specific failures: `AuthenticationError`, `CardRetainedError`, `InsufficientFundsError`, `DispenseError`, `InvalidStateError` |

**Patterns and principles used**

* **State** — each session step is a class. The base `ATMState` implements every action as "not allowed in this state", so each concrete state overrides only what it permits. `OutOfServiceState` overrides nothing at all.
* **Dependency inversion** — the ATM depends on the abstract `BankService`, not on a concrete bank client. Tests inject `InMemoryBank`; production would inject a network client. This is also what makes the ATM testable without a network.
* **Single responsibility** — cash planning lives in `CashDispenser`; PIN checking lives in the bank; the ATM orchestrates.

## Solution walkthrough

The code is in `atm.py`.

### Authentication

`IdleState.insert_card` stores the card and moves to `CardInsertedState`. There, `enter_pin` asks the bank to verify. On success the card's wrong-PIN count is cleared and the ATM moves to `AuthenticatedState`. On failure the count goes up; the third consecutive failure appends the card to `retained_cards`, returns to `IdleState` and raises `CardRetainedError`.

The count is kept per card number and is deliberately *not* reset when a card is inserted. Otherwise a thief could guess twice, press eject, re-insert the card and get three fresh guesses; the test does exactly that and checks that the card is still retained on the third wrong PIN. In real card networks the counter lives at the issuing bank or on the card's chip, so moving to another ATM does not reset it either.

`InMemoryBank` stores a random salt and a PBKDF2 hash per card, never the PIN, and compares hashes with `hmac.compare_digest`, whose running time does not depend on where the first differing byte is. Comparing secrets in constant time is the habit to show, so response timing cannot reveal partial matches. Real ATMs go further: the PIN is encrypted inside the PIN pad and only decrypted in a hardware security module, because a 4-digit PIN has only 10,000 possible values and any leaked hash could be brute-forced.

### Withdrawing: plan, debit, dispense

`AuthenticatedState.withdraw(amount)` runs three steps in a deliberate order:

1. **Plan** — `CashDispenser.plan(amount)` finds the fewest notes that make the amount with the notes actually present, or returns `None`, which becomes `DispenseError`. Nothing has changed yet.
2. **Debit** — `bank.withdraw(account, amount)` may raise `InsufficientFundsError` (balance or daily limit). Nothing has been paid out, so there is nothing to undo.
3. **Dispense** — remove the planned notes, append to the `journal`, return the notes.

Doing the bank debit first and then discovering the machine cannot pay would leave the customer charged for cash they never got. The test for Bob (balance 50, asks for 100) asserts that neither the dispenser nor the account changed.

### Why not greedy note selection?

A popular textbook design uses the **Chain of Responsibility** pattern: a 50-handler takes as many 50s as it can and passes the rest to a 20-handler. That is greedy, and greedy fails for 60 with 50s and 20s (it takes one 50 and cannot make 10), even though three 20s work. `plan` does a small search over the denominations instead: for each denomination, try every feasible count from high to low and recurse, keeping the plan with the fewest notes. ATMs hold only a handful of denominations, so the search is tiny. The asserts check 60 → three 20s and 140 → two 50s and two 20s.

### Other transactions and maintenance

`balance` and `deposit` delegate to the bank (deposits are credited immediately here; real machines hold them for verification). The in-memory bank's daily-limit counter never resets; a real bank keys it by account and date.
 `eject_card` from `CardInsertedState` or `AuthenticatedState` returns the card and goes back to `Idle`. `take_out_of_service` is refused mid-session, and in `OutOfServiceState` every customer action raises `InvalidStateError`.

The `journal` is a local audit trail of completed transactions — the asserts check its exact contents at the end.

## Extensions

* **Network failures and idempotency:** if the debit request times out, the ATM does not know whether the bank applied it. Give every transaction a unique id, make the bank's `withdraw` idempotent on that id, and on timeout either retry with the same id or send a reversal. See [distributed transactions and idempotency](supp:distributed-transactions-and-idempotency).
* **Dispense failure after debit:** hardware can still jam. Record "debited, not dispensed" in the journal and send a compensating credit — the saga idea from distributed transactions.
* **Session timeout:** a timer returns the card (or retains it) if the customer walks away; add a `last_activity` timestamp checked on every action.
* **More transaction types:** transfers, mini-statements, PIN change. A `Transaction` hierarchy (or Command objects) keeps `AuthenticatedState` from growing a method per feature.
* **Cash level observers:** notify operations when a denomination runs low.
* **Concurrency:** one ATM serves one customer, but the bank serves thousands of ATMs. The bank must apply balance updates atomically (a database transaction or a lock per account); see [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics).

## Source(s) and further reading

* [State pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/state)
* [Chain of Responsibility pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/chain-of-responsibility)
* [Dependency inversion principle — Wikipedia](https://en.wikipedia.org/wiki/Dependency_inversion_principle)
* [hashlib.pbkdf2_hmac — Python documentation](https://docs.python.org/3/library/hashlib.html#hashlib.pbkdf2_hmac)
* [hmac.compare_digest — Python documentation](https://docs.python.org/3/library/hmac.html#hmac.compare_digest)
* [Automated teller machine — Wikipedia](https://en.wikipedia.org/wiki/Automated_teller_machine)
