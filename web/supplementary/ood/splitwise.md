# Design an Expense Sharing App (Splitwise)

## Constraints and assumptions

* What is the core use case?
    * A group of people share expenses; the app tracks who owes whom and suggests how to settle up
* How can an expense be split?
    * Equally, by exact amounts, by percentages, or by shares (for example a couple counts as two shares)
* Does the payer have to be a participant?
    * No. Someone can pay for others without sharing the cost; the payer may also be one of the participants
* How is money represented?
    * Integer cents in one currency. Floats are never used for money
* How are rounding remainders handled?
    * Deterministically, so each expense splits to exactly its total (100 cents three ways is 34 + 33 + 33)
* What is "settle up"?
    * A member records a payment made outside the app; it reduces what they owe
* What is "simplify debts"?
    * Suggest a small set of payments that clears every balance, instead of repaying each individual debt
* What is out of scope?
    * Multiple currencies, editing and deleting expenses, persistence, notifications (see Extensions)

## Approach

Two decisions shape this design.

**Store net balances, not a list of IOUs.** After many expenses the only thing that matters for settling up is each person's *net* position: how much they paid minus how much they consumed. Positive means the group owes them; negative means they owe the group. Every expense adds the amount to the payer and subtracts each share from its participant, so the sum over the group is always zero — an invariant the tests check. Individual expenses are still kept for the activity history.

**Make the split rule a strategy.** The four split types differ only in "how much does each participant owe?". Each becomes a class with one method, `split(amount, participants) -> {user: cents}`, and the service does not care which one it receives.

| Class / function | Responsibility |
|---|---|
| `User` | Identity |
| `Group` | Members, expenses, net balances |
| `Expense` | Immutable record: payer, amount, computed share per participant |
| `SplitStrategy` (abstract) → `EqualSplit`, `ExactSplit`, `PercentSplit`, `SharesSplit` | Compute shares and validate their own inputs |
| `distribute()` | Proportional split in integer cents with exact rounding |
| `Transfer` | A suggested payment: from, to, amount |
| `ExpenseService` | Facade: users, groups, add expense, record payment, balances, simplify debts |

**Patterns and principles used**

* **Strategy** for split types. Adding "split by item" later means one new class (open/closed principle).
* **Validate, then mutate.** `add_expense` checks membership, duplicates and the strategy's result before changing any balance, so a bad expense can never leave the ledger half-updated.
* **Value objects** — `User`, `Expense` and `Transfer` are frozen dataclasses: they are facts, not things that change.

## Solution walkthrough

The code is in `splitwise.py`.

### Splitting without losing a cent

`distribute(total, weights)` is shared by the equal, percent and shares strategies (equal split is weights of 1 each). It uses the **largest remainder method**:

1. Give each person `total × weight // sum_of_weights` — the floor of their exact share.
2. The floors add up to slightly less than `total`; the difference (`leftover`) is fewer than the number of people.
3. Hand the leftover cents, one each, to the people with the largest fractional remainders, breaking ties by user id so the result is deterministic.

So 1,000 cents split 1 : 2 becomes 333 and 667 (exact shares 333.33 and 666.67). A loop in the tests checks that equal splits of every amount from 1 to 199 cents among seven people add up exactly.

`ExactSplit` validates that the amounts cover exactly the participants, are not negative and add up to the total; without the sign check, `{Asha: 150, Ben: −50}` for a 100 bill would quietly credit Ben. `PercentSplit` validates that percentages add up to 100. Each strategy owns its own validation, and the service still checks the result as a safety net: exactly the participants, no negative share, summing to the amount. That check raises `ExpenseError` rather than using `assert`, which `python -O` removes.


### Adding an expense

`add_expense(group, description, paid_by, amount, participants, strategy)` validates the amount, rejects duplicate participants, checks that the payer and all participants are group members, asks the strategy for shares, and only then updates the balances: `+amount` for the payer, `−share` for each participant.

The worked example in the tests:

| Expense | Asha | Ben | Chen | Dana |
|---|---|---|---|---|
| Asha pays 120.00 dinner, equal | +90.00 | −30.00 | −30.00 | −30.00 |
| Ben pays 60.00 taxi, exact (Ben 20, Chen 40) | | +40.00 | −40.00 | |
| Chen pays 200.00 cabin, 40/20/20/20 % | −80.00 | −40.00 | +160.00 | −40.00 |
| **Net** | **+10.00** | **−30.00** | **+90.00** | **−70.00** |

The net row sums to zero, as it must.

### Simplifying debts

Given net balances, `simplify_debts` uses two heaps: creditors by amount owed to them, debtors by amount they owe. Repeatedly pop the largest of each and suggest a transfer of the smaller of the two amounts. At least one of them is now settled; the other goes back on its heap with what is left. Every round settles at least one person, so there are at most `n − 1` transfers for `n` people with non-zero balances.

For the example: Dana pays Chen 70.00, Ben pays Chen 20.00, Ben pays Asha 10.00 — three transfers instead of the seven individual debts the expenses created (three from dinner, one from the taxi, three from the cabin). The tests apply the suggested transfers with `record_payment` and check every balance is zero.

Finding the *minimum* possible number of transfers is NP-hard in general (it involves finding subgroups whose balances cancel exactly). The greedy heuristic is simple, fast and usually close, which is what an interviewer expects; say so explicitly.

### Recording payments

`record_payment(from, to, amount)` adds to the payer's balance and subtracts from the receiver's — the opposite direction from an expense — so a payment of exactly what was owed brings both to zero.

## Extensions

* **Edit and delete expenses:** because each `Expense` stores its computed shares, reversing it is exact: subtract what was added. Keep an audit log rather than mutating history.
* **Pairwise view ("you owe Ben 12.00"):** either derive it from per-expense records, or maintain a second ledger keyed by (debtor, creditor) alongside net balances.
* **Multiple currencies:** store amount and currency per expense; keep balances per (user, currency) and convert only when settling, with the rate recorded on the payment. Never convert with floats — use integer minor units or `decimal.Decimal`.
* **Persistence and scale:** expenses become rows; balances become a materialised table updated in the same database transaction as the expense insert, so they cannot drift. Concurrent expenses on one group need that transaction (or a per-group lock) to avoid lost updates — see [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics).
* **Notifications:** an observer on "expense added" and "payment recorded" sends push or email messages.
* **Itemised receipts:** a new `ItemisedSplit` strategy assigns line items to people, then splits tax and tip proportionally with `distribute`.

## Source(s) and further reading

* [Largest remainder method — Wikipedia](https://en.wikipedia.org/wiki/Largest_remainder_method)
* [heapq — Python documentation](https://docs.python.org/3/library/heapq.html)
* [decimal — Python documentation](https://docs.python.org/3/library/decimal.html)
* [Strategy pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/strategy)
* [Design Patterns for Interviews](supp:ood-fundamentals/3-design-patterns)
