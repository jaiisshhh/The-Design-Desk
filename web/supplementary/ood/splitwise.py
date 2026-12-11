"""Design an Expense Sharing App (Splitwise).

* Money is integer cents everywhere; rounding remainders are assigned
  deterministically so every expense splits to exactly its total.
* SplitStrategy (Strategy pattern): Equal, Exact, Percent, Shares.
* The ledger stores one net balance per user (positive = is owed money).
  Pairwise debts and "simplify debts" are derived from those balances.
"""
from __future__ import annotations

import heapq
from abc import ABC, abstractmethod
from collections import defaultdict
from dataclasses import dataclass, field
from itertools import count


class ExpenseError(Exception):
    """Invalid expense, split or payment."""


@dataclass(frozen=True)
class User:
    user_id: str
    name: str


def distribute(total: int, weights: dict[str, int]) -> dict[str, int]:
    """Split `total` cents in proportion to integer weights; shares sum to total.

    Largest-remainder method: everyone gets the floor of their exact share, then
    the leftover cents go to the largest fractional parts (ties broken by id).
    """
    weight_sum = sum(weights.values())
    if weight_sum <= 0 or any(w < 0 for w in weights.values()):
        raise ExpenseError("weights must be non-negative and not all zero")
    floors = {u: total * w // weight_sum for u, w in weights.items()}
    leftover = total - sum(floors.values())
    by_remainder = sorted(weights, key=lambda u: (-(total * weights[u] % weight_sum), u))
    for u in by_remainder[:leftover]:
        floors[u] += 1
    return floors


class SplitStrategy(ABC):
    @abstractmethod
    def split(self, amount: int, participants: list[str]) -> dict[str, int]:
        """Return how many cents each participant owes; values must sum to amount."""


class EqualSplit(SplitStrategy):
    def split(self, amount: int, participants: list[str]) -> dict[str, int]:
        return distribute(amount, {u: 1 for u in participants})


class ExactSplit(SplitStrategy):
    def __init__(self, amounts: dict[str, int]) -> None:
        self.amounts = amounts

    def split(self, amount: int, participants: list[str]) -> dict[str, int]:
        if set(self.amounts) != set(participants):
            raise ExpenseError("exact amounts must cover exactly the participants")
        if any(v < 0 for v in self.amounts.values()):
            raise ExpenseError("exact amounts cannot be negative")
        if sum(self.amounts.values()) != amount:
            raise ExpenseError(f"exact amounts sum to {sum(self.amounts.values())}, expected {amount}")
        return dict(self.amounts)


class PercentSplit(SplitStrategy):
    def __init__(self, percents: dict[str, int]) -> None:
        if sum(percents.values()) != 100:
            raise ExpenseError("percentages must add up to 100")
        self.percents = percents

    def split(self, amount: int, participants: list[str]) -> dict[str, int]:
        if set(self.percents) != set(participants):
            raise ExpenseError("percentages must cover exactly the participants")
        return distribute(amount, self.percents)


class SharesSplit(SplitStrategy):
    """E.g. a couple counts as 2 shares, a single person as 1."""

    def __init__(self, shares: dict[str, int]) -> None:
        self.shares = shares

    def split(self, amount: int, participants: list[str]) -> dict[str, int]:
        if set(self.shares) != set(participants):
            raise ExpenseError("shares must cover exactly the participants")
        return distribute(amount, self.shares)


@dataclass(frozen=True)
class Expense:
    expense_id: int
    description: str
    paid_by: str
    amount: int
    owed: dict[str, int]          # user -> cents owed for this expense (includes the payer)


@dataclass(frozen=True)
class Transfer:
    from_user: str
    to_user: str
    amount: int


@dataclass
class Group:
    name: str
    members: set[str] = field(default_factory=set)
    expenses: list[Expense] = field(default_factory=list)
    balances: dict[str, int] = field(default_factory=lambda: defaultdict(int))


class ExpenseService:
    def __init__(self) -> None:
        self.users: dict[str, User] = {}
        self.groups: dict[str, Group] = {}
        self._ids = count(1)

    def add_user(self, user_id: str, name: str) -> User:
        if user_id in self.users:
            raise ExpenseError(f"user {user_id} exists")
        self.users[user_id] = User(user_id, name)
        return self.users[user_id]

    def create_group(self, name: str, member_ids: list[str]) -> Group:
        unknown = [m for m in member_ids if m not in self.users]
        if unknown:
            raise ExpenseError(f"unknown users {unknown}")
        group = Group(name, set(member_ids))
        self.groups[name] = group
        return group

    def _group(self, name: str) -> Group:
        try:
            return self.groups[name]
        except KeyError:
            raise ExpenseError(f"unknown group {name}") from None

    def add_expense(self, group_name: str, description: str, paid_by: str, amount: int,
                    participants: list[str], strategy: SplitStrategy) -> Expense:
        group = self._group(group_name)
        if amount <= 0:
            raise ExpenseError("amount must be positive")
        if len(set(participants)) != len(participants):
            raise ExpenseError("duplicate participants")
        for u in [paid_by, *participants]:
            if u not in group.members:
                raise ExpenseError(f"{u} is not in group {group_name}")
        owed = strategy.split(amount, participants)
        # Check the strategy's output too (a real check, not an assert, which python -O strips).
        if (set(owed) != set(participants) or sum(owed.values()) != amount
                or any(share < 0 for share in owed.values())):
            raise ExpenseError("split strategy returned invalid shares")
        # Validate everything first, then mutate: the ledger never sees half an expense.
        expense = Expense(next(self._ids), description, paid_by, amount, owed)
        group.balances[paid_by] += amount
        for u, share in owed.items():
            group.balances[u] -= share
        group.expenses.append(expense)
        return expense

    def record_payment(self, group_name: str, from_user: str, to_user: str, amount: int) -> None:
        """A settle-up: cash moved outside the app from `from_user` to `to_user`."""
        group = self._group(group_name)
        if amount <= 0 or from_user == to_user:
            raise ExpenseError("invalid payment")
        if from_user not in group.members or to_user not in group.members:
            raise ExpenseError("both users must be in the group")
        group.balances[from_user] += amount
        group.balances[to_user] -= amount

    def balances(self, group_name: str) -> dict[str, int]:
        """Net position per member: positive means the group owes them."""
        group = self._group(group_name)
        return {u: group.balances.get(u, 0) for u in sorted(group.members)}

    def simplify_debts(self, group_name: str) -> list[Transfer]:
        """Settle every balance with at most (n - 1) transfers.

        Greedy: repeatedly match the largest creditor with the largest debtor and
        transfer the smaller of the two amounts; one of them reaches zero each time.
        (Finding the true minimum number of transfers is NP-hard; this heuristic
        is what interviewers expect.)
        """
        creditors = [(-b, u) for u, b in self.balances(group_name).items() if b > 0]
        debtors = [(b, u) for u, b in self.balances(group_name).items() if b < 0]
        heapq.heapify(creditors)
        heapq.heapify(debtors)
        transfers: list[Transfer] = []
        while creditors and debtors:
            credit, creditor = heapq.heappop(creditors)
            debt, debtor = heapq.heappop(debtors)
            amount = min(-credit, -debt)
            transfers.append(Transfer(debtor, creditor, amount))
            if -credit > amount:
                heapq.heappush(creditors, (credit + amount, creditor))
            if -debt > amount:
                heapq.heappush(debtors, (debt + amount, debtor))
        return transfers


def expect_error(action) -> None:
    try:
        action()
    except ExpenseError:
        return
    raise AssertionError("expected ExpenseError")


if __name__ == "__main__":
    # Rounding: 100 cents three ways -> 34/33/33, always summing to the total
    assert distribute(100, {"a": 1, "b": 1, "c": 1}) == {"a": 34, "b": 33, "c": 33}
    assert distribute(1_000, {"a": 1, "b": 2}) == {"a": 333, "b": 667}
    for total in range(1, 200):
        assert sum(EqualSplit().split(total, ["p", "q", "r", "s", "t", "u", "v"]).values()) == total

    app = ExpenseService()
    for uid, name in [("a", "Asha"), ("b", "Ben"), ("c", "Chen"), ("d", "Dana")]:
        app.add_user(uid, name)
    app.create_group("trip", ["a", "b", "c", "d"])
    expect_error(lambda: app.create_group("x", ["a", "zed"]))

    # Asha pays 120.00 for dinner split equally four ways
    app.add_expense("trip", "Dinner", "a", 12_000, ["a", "b", "c", "d"], EqualSplit())
    assert app.balances("trip") == {"a": 9_000, "b": -3_000, "c": -3_000, "d": -3_000}

    # Ben pays 60.00 for a taxi: exact amounts for Ben and Chen only
    app.add_expense("trip", "Taxi", "b", 6_000, ["b", "c"], ExactSplit({"b": 2_000, "c": 4_000}))
    # Chen pays 200.00 for the cabin by percentage
    app.add_expense("trip", "Cabin", "c", 20_000, ["a", "b", "c", "d"],
                    PercentSplit({"a": 40, "b": 20, "c": 20, "d": 20}))
    balances = app.balances("trip")
    assert balances == {"a": 1_000, "b": -3_000, "c": 9_000, "d": -7_000}
    assert sum(balances.values()) == 0                     # invariant: money is conserved

    # Validation does not touch the ledger
    expect_error(lambda: app.add_expense("trip", "Bad", "a", 100, ["a", "b"], ExactSplit({"a": 10, "b": 10})))
    expect_error(lambda: PercentSplit({"a": 50, "b": 40}))
    expect_error(lambda: app.add_expense("trip", "Bad", "a", 0, ["a"], EqualSplit()))
    expect_error(lambda: app.add_expense("trip", "Bad", "a", 10, ["a", "a"], EqualSplit()))
    # A negative "share" would quietly credit a participant who paid nothing
    expect_error(lambda: app.add_expense("trip", "Bad", "a", 100, ["a", "b"], ExactSplit({"a": 150, "b": -50})))
    expect_error(lambda: app.add_expense("nowhere", "Bad", "a", 100, ["a"], EqualSplit()))

    assert app.balances("trip") == balances

    # Simplify: at most n - 1 transfers, and applying them zeroes every balance
    plan = app.simplify_debts("trip")
    assert len(plan) <= 3
    assert plan[0] == Transfer("d", "c", 7_000)            # largest debtor pays largest creditor
    for t in plan:
        app.record_payment("trip", t.from_user, t.to_user, t.amount)
    assert all(v == 0 for v in app.balances("trip").values())
    assert app.simplify_debts("trip") == []

    # Shares: a couple (2 shares) and a single (1 share) split a 90.01 bill
    app.add_expense("trip", "Groceries", "d", 9_001, ["a", "d"], SharesSplit({"a": 2, "d": 1}))
    assert app.balances("trip")["a"] == -6_001 and app.balances("trip")["d"] == 6_001
    expect_error(lambda: app.record_payment("trip", "a", "a", 5))

    print("splitwise: all assertions passed")
