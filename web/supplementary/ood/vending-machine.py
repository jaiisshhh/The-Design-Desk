"""Design a Vending Machine.

State pattern: the machine delegates every customer action to its current
state object (Idle, HasMoney, OutOfService), so each state's rules live in one
class and illegal actions fail with a clear error instead of nested if/else.
All money is handled in integer cents.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections import Counter
from dataclasses import dataclass
from enum import Enum
from typing import Optional


class Coin(Enum):
    NICKEL = 5
    DIME = 10
    QUARTER = 25
    DOLLAR = 100


@dataclass(frozen=True)
class Product:
    name: str
    price: int  # cents

    def __post_init__(self) -> None:
        if self.price <= 0:
            raise ValueError("price must be positive")


@dataclass
class Slot:
    product: Product
    quantity: int


@dataclass(frozen=True)
class Purchase:
    product: Product
    change: tuple[Coin, ...]


class VendingError(Exception):
    """Base class for every rejected customer or operator action."""


class InvalidSelectionError(VendingError):
    """No product at that code."""


class SoldOutError(VendingError):
    """The selected slot is empty."""


class InsufficientFundsError(VendingError):
    """Not enough money inserted for the selection."""


class ExactChangeError(VendingError):
    """The machine cannot return the required change with the coins it holds."""


class InvalidStateError(VendingError):
    """The action is not allowed in the current state (e.g. out of service)."""


def make_change(amount: int, available: Counter[Coin]) -> Optional[list[Coin]]:
    """Fewest coins summing to `amount` using at most the available counts.

    Greedy fails with limited supplies (30c from {25 x1, 10 x3} - greedy takes 25
    and is stuck), so we run a small bounded dynamic program over amounts.
    """
    if amount == 0:
        return []
    best: dict[int, list[Coin]] = {0: []}
    for coin in sorted(available, key=lambda c: c.value, reverse=True):
        for _ in range(available[coin]):           # treat each physical coin as an item
            for total in sorted(best, reverse=True):  # descending so each coin is used once
                new_total = total + coin.value
                if new_total > amount:
                    continue
                candidate = best[total] + [coin]
                if new_total not in best or len(candidate) < len(best[new_total]):
                    best[new_total] = candidate
    return best.get(amount)


class State(ABC):
    name = "abstract"

    @abstractmethod
    def insert_coin(self, machine: "VendingMachine", coin: Coin) -> None:
        """Handle a coin dropped into the slot."""

    @abstractmethod
    def select(self, machine: "VendingMachine", code: str) -> Purchase:
        """Handle a product selection."""

    @abstractmethod
    def refund(self, machine: "VendingMachine") -> list[Coin]:
        """Handle the coin-return button."""


class IdleState(State):
    name = "idle"

    def insert_coin(self, machine: "VendingMachine", coin: Coin) -> None:
        machine._inserted.append(coin)
        machine._set_state(machine.has_money_state)

    def select(self, machine: "VendingMachine", code: str) -> Purchase:
        product = machine._product_for(code)   # still report unknown / sold-out codes first
        raise InsufficientFundsError(f"{product.name} costs {product.price}c; insert money first")

    def refund(self, machine: "VendingMachine") -> list[Coin]:
        return []


class HasMoneyState(State):
    name = "has_money"

    def insert_coin(self, machine: "VendingMachine", coin: Coin) -> None:
        machine._inserted.append(coin)

    def select(self, machine: "VendingMachine", code: str) -> Purchase:
        product = machine._product_for(code)
        paid = machine.balance
        if paid < product.price:
            raise InsufficientFundsError(f"{product.name} costs {product.price}c, inserted {paid}c")
        # The inserted coins join the cash box first, so they can be used as change.
        bank = machine._coins + Counter(machine._inserted)
        change = make_change(paid - product.price, bank)
        if change is None:
            raise ExactChangeError("cannot make change; use exact change or press refund")
        machine._coins = bank - Counter(change)
        machine._inserted.clear()
        machine._slots[code].quantity -= 1
        machine.sales.append(product)
        machine._set_state(machine.idle_state)
        return Purchase(product, tuple(change))

    def refund(self, machine: "VendingMachine") -> list[Coin]:
        coins = list(machine._inserted)          # return exactly what was inserted
        machine._inserted.clear()
        machine._set_state(machine.idle_state)
        return coins


class OutOfServiceState(State):
    name = "out_of_service"

    def insert_coin(self, machine: "VendingMachine", coin: Coin) -> None:
        raise InvalidStateError("machine is out of service")

    def select(self, machine: "VendingMachine", code: str) -> Purchase:
        raise InvalidStateError("machine is out of service")

    def refund(self, machine: "VendingMachine") -> list[Coin]:
        return []


class VendingMachine:
    """Context object of the State pattern; also exposes operator functions."""

    def __init__(self) -> None:
        self.idle_state: State = IdleState()
        self.has_money_state: State = HasMoneyState()
        self.out_of_service_state: State = OutOfServiceState()
        self._state: State = self.idle_state
        self._slots: dict[str, Slot] = {}
        self._coins: Counter[Coin] = Counter()   # cash box usable for change
        self._inserted: list[Coin] = []          # current customer's coins (escrow)
        self.sales: list[Product] = []

    # ----- customer API: pure delegation to the current state -------------
    def insert_coin(self, coin: Coin) -> None:
        self._state.insert_coin(self, coin)

    def select(self, code: str) -> Purchase:
        return self._state.select(self, code)

    def refund(self) -> list[Coin]:
        return self._state.refund(self)

    # ----- queries ---------------------------------------------------------
    @property
    def state_name(self) -> str:
        return self._state.name

    @property
    def balance(self) -> int:
        return sum(c.value for c in self._inserted)

    def stock(self, code: str) -> int:
        return self._slots[code].quantity if code in self._slots else 0

    def cash_total(self) -> int:
        return sum(c.value * n for c, n in self._coins.items())

    # ----- operator API ----------------------------------------------------
    def restock(self, code: str, product: Product, quantity: int) -> None:
        if quantity <= 0:
            raise ValueError("quantity must be positive")
        slot = self._slots.get(code)
        if slot and slot.product != product and slot.quantity > 0:
            raise VendingError(f"slot {code} still holds {slot.product.name}")
        if slot and slot.product == product:
            slot.quantity += quantity
        else:
            self._slots[code] = Slot(product, quantity)

    def load_coins(self, coins: dict[Coin, int]) -> None:
        if any(n <= 0 for n in coins.values()):
            raise ValueError("coin counts must be positive")
        self._coins.update(coins)

    def set_out_of_service(self) -> list[Coin]:
        """Enter maintenance. Any customer escrow is refunded first."""
        refunded = self.refund()
        self._set_state(self.out_of_service_state)
        return refunded

    def set_in_service(self) -> None:
        if self._state is not self.out_of_service_state:
            raise InvalidStateError("machine is already in service")
        self._set_state(self.idle_state)

    # ----- helpers used by states -------------------------------------------
    def _set_state(self, state: State) -> None:
        self._state = state

    def _product_for(self, code: str) -> Product:
        slot = self._slots.get(code)
        if slot is None:
            raise InvalidSelectionError(f"no product at {code}")
        if slot.quantity == 0:
            raise SoldOutError(f"{slot.product.name} is sold out")
        return slot.product


def expect(error: type[Exception], action) -> None:
    try:
        action()
    except error:
        return
    raise AssertionError(f"expected {error.__name__}")


if __name__ == "__main__":
    # make_change beats greedy when supplies are limited
    assert sorted(c.value for c in make_change(30, Counter({Coin.QUARTER: 1, Coin.DIME: 3}))) == [10, 10, 10]
    assert make_change(5, Counter({Coin.DIME: 4})) is None
    assert make_change(0, Counter()) == []

    vm = VendingMachine()
    cola, chips = Product("Cola", 125), Product("Chips", 65)
    vm.restock("A1", cola, 2)
    vm.restock("B1", chips, 1)
    vm.load_coins({Coin.QUARTER: 4, Coin.DIME: 4, Coin.NICKEL: 2})
    assert vm.state_name == "idle"

    # Idle: selecting without money is rejected, unknown codes reported first
    expect(InsufficientFundsError, lambda: vm.select("A1"))
    try:
        vm.select("A1")
    except InsufficientFundsError as e:
        assert "125c" in str(e)               # the display shows the price
    expect(InvalidSelectionError, lambda: vm.select("Z9"))
    expect(ValueError, lambda: vm.load_coins({Coin.DIME: -3}))

    assert vm.refund() == []

    # Exact payment
    vm.insert_coin(Coin.DOLLAR)
    assert vm.state_name == "has_money"
    vm.insert_coin(Coin.QUARTER)
    purchase = vm.select("A1")
    assert purchase.product == cola and purchase.change == ()
    assert vm.state_name == "idle" and vm.stock("A1") == 1

    # Overpayment returns the fewest coins
    vm.insert_coin(Coin.DOLLAR)
    expect(InsufficientFundsError, lambda: vm.select("A1"))   # 100 < 125, stays in has_money
    assert vm.state_name == "has_money"
    purchase = vm.select("B1")                                # 100 - 65 = 35
    assert sorted(c.value for c in purchase.change) == [10, 25]
    assert vm.stock("B1") == 0
    expect(SoldOutError, lambda: vm.select("B1"))

    # Refund returns exactly the coins inserted
    vm.insert_coin(Coin.DIME)
    vm.insert_coin(Coin.NICKEL)
    assert vm.refund() == [Coin.DIME, Coin.NICKEL] and vm.balance == 0
    assert vm.state_name == "idle"

    # Not enough change: sale refused, customer keeps the escrow
    poor = VendingMachine()
    poor.restock("C1", Product("Gum", 35), 5)
    poor.insert_coin(Coin.DOLLAR)
    expect(ExactChangeError, lambda: poor.select("C1"))
    assert poor.stock("C1") == 5 and poor.balance == 100
    assert poor.refund() == [Coin.DOLLAR]
    # Coins the customer pays in can be returned as change for the same sale:
    # 25 + 10 + 10 = 45c for a 35c item -> one of the customer's own dimes comes back.
    for coin in (Coin.QUARTER, Coin.DIME, Coin.DIME):
        poor.insert_coin(coin)
    assert poor.select("C1").change == (Coin.DIME,)
    assert poor.cash_total() == 35 and poor.stock("C1") == 4

    # Maintenance mode refunds escrow and blocks customers
    vm.insert_coin(Coin.QUARTER)
    assert vm.set_out_of_service() == [Coin.QUARTER]
    assert vm.state_name == "out_of_service"
    expect(InvalidStateError, lambda: vm.insert_coin(Coin.DIME))
    expect(InvalidStateError, lambda: vm.select("A1"))
    vm.restock("B1", Product("Pretzels", 90), 3)   # empty slot can take a new product
    expect(VendingError, lambda: vm.restock("A1", chips, 1))   # A1 still holds cola
    vm.set_in_service()
    expect(InvalidStateError, vm.set_in_service)
    assert vm.state_name == "idle" and vm.stock("B1") == 3
    assert [p.name for p in vm.sales] == ["Cola", "Chips"]

    print("vending_machine: all assertions passed")
