"""Corrected version of the State example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/state/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Inserting a coin while idle moved to ItemSelectedState although nothing was selected.
  Now a coin moves Idle -> HasMoneyState (money in, no item yet), and ItemSelectedState
  means what it says: an item is chosen but more money is needed. It dispenses as soon
  as the item is paid for.
- Money handling moved from the context into the states. Upstream added every coin to the
  balance before asking the state, so a coin "rejected" during dispensing was kept; here
  the state decides, and a rejected coin goes straight to the coin return.
- Upstream deducted the price in VendingMachine.dispense_item() whenever the balance was
  large enough, even if the state had refused to dispense. The price is now charged
  exactly once, in the transition into DispensingState, and change is returned then.
- Dispensing finished synchronously inside select_item(), so DispensingState could never
  be observed and scenario 5 actually ran in IdleState. select_item() now starts
  dispensing, and dispense_item() is the "item has dropped" event that returns to idle,
  so input during dispensing is really rejected.
- Money is stored in integer cents instead of a float (insert_coin(150) means $1.50).
- The demo asserts state, balance, sales and coin-return totals after every step, and
  checks that each state rejects the actions it should.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


def dollars(cents: int) -> str:
    return f"${cents // 100}.{cents % 100:02d}"


class MachineState(ABC):
    """State interface for vending machine states."""

    @abstractmethod
    def insert_coin(self, machine: VendingMachine, amount: int) -> None: ...

    @abstractmethod
    def select_item(self, machine: VendingMachine) -> None: ...

    @abstractmethod
    def dispense_item(self, machine: VendingMachine) -> None: ...

    @abstractmethod
    def cancel_transaction(self, machine: VendingMachine) -> None: ...


class IdleState(MachineState):
    """Waiting for the first coin."""

    def insert_coin(self, machine: VendingMachine, amount: int) -> None:
        machine.add_money(amount)
        print("Please select an item.")
        machine.set_state(HasMoneyState())

    def select_item(self, machine: VendingMachine) -> None:
        print("Please insert a coin first.")

    def dispense_item(self, machine: VendingMachine) -> None:
        print("Please insert a coin and select an item first.")

    def cancel_transaction(self, machine: VendingMachine) -> None:
        print("No transaction to cancel.")


class HasMoneyState(MachineState):
    """Money inserted, no item selected yet."""

    def insert_coin(self, machine: VendingMachine, amount: int) -> None:
        machine.add_money(amount)

    def select_item(self, machine: VendingMachine) -> None:
        if machine.has_sufficient_money():
            machine.start_dispensing()
        else:
            print(f"Item selected. Please insert {dollars(machine.amount_due)} more.")
            machine.set_state(ItemSelectedState())

    def dispense_item(self, machine: VendingMachine) -> None:
        print("Please select an item first.")

    def cancel_transaction(self, machine: VendingMachine) -> None:
        print("Transaction cancelled.")
        machine.return_money()
        machine.set_state(IdleState())


class ItemSelectedState(MachineState):
    """An item is selected but the money inserted does not cover it yet."""

    def insert_coin(self, machine: VendingMachine, amount: int) -> None:
        machine.add_money(amount)
        if machine.has_sufficient_money():
            machine.start_dispensing()
        else:
            print(f"Please insert {dollars(machine.amount_due)} more.")

    def select_item(self, machine: VendingMachine) -> None:
        print(f"Item already selected. Please insert {dollars(machine.amount_due)} more.")

    def dispense_item(self, machine: VendingMachine) -> None:
        print(f"Please insert {dollars(machine.amount_due)} more first.")

    def cancel_transaction(self, machine: VendingMachine) -> None:
        print("Transaction cancelled.")
        machine.return_money()
        machine.set_state(IdleState())


class DispensingState(MachineState):
    """Item paid for and on its way out; all input is refused until it drops."""

    def insert_coin(self, machine: VendingMachine, amount: int) -> None:
        print("Please wait, dispensing item in progress. Coin returned.")
        machine.give_back(amount)

    def select_item(self, machine: VendingMachine) -> None:
        print("Please wait, dispensing item in progress.")

    def dispense_item(self, machine: VendingMachine) -> None:
        machine.items_dispensed += 1
        print("Item dispensed. Thank you!")
        machine.set_state(IdleState())

    def cancel_transaction(self, machine: VendingMachine) -> None:
        print("Cannot cancel, item is being dispensed.")


class VendingMachine:
    """Context - forwards every request to the current state."""

    def __init__(self, item_price: int = 150) -> None:
        self._state: MachineState = IdleState()
        self._money_inserted = 0  # cents
        self._item_price = item_price  # cents
        self.sales = 0  # cents kept by the machine
        self.items_dispensed = 0
        self.coin_return: list[int] = []  # every amount handed back: refunds, change, rejected coins

    # Public API: each call is delegated to the state.
    def insert_coin(self, amount: int = 100) -> None:
        if amount <= 0:
            raise ValueError("coin amount must be positive")
        self._state.insert_coin(self, amount)

    def select_item(self) -> None:
        self._state.select_item(self)

    def dispense_item(self) -> None:
        self._state.dispense_item(self)

    def cancel_transaction(self) -> None:
        self._state.cancel_transaction(self)

    # Helpers the states use.
    def set_state(self, state: MachineState) -> None:
        self._state = state

    def add_money(self, amount: int) -> None:
        self._money_inserted += amount
        print(f"{dollars(amount)} inserted. Total: {dollars(self._money_inserted)}")

    def has_sufficient_money(self) -> bool:
        return self._money_inserted >= self._item_price

    @property
    def amount_due(self) -> int:
        return max(self._item_price - self._money_inserted, 0)

    def start_dispensing(self) -> None:
        """Charge the price once, hand back any change, and move to DispensingState."""
        print("Payment confirmed. Dispensing item...")
        change = self._money_inserted - self._item_price
        self.sales += self._item_price
        self._money_inserted = 0
        if change:
            print(f"Change returned: {dollars(change)}")
            self.give_back(change)
        self.set_state(DispensingState())

    def return_money(self) -> None:
        if self._money_inserted > 0:
            print(f"Returning {dollars(self._money_inserted)}")
            self.give_back(self._money_inserted)
            self._money_inserted = 0

    def give_back(self, amount: int) -> None:
        self.coin_return.append(amount)

    @property
    def current_state(self) -> str:
        return self._state.__class__.__name__

    @property
    def money_inserted(self) -> int:
        return self._money_inserted


def vending_machine_app() -> None:
    print("=== State Pattern Demo - Vending Machine ===")
    machine = VendingMachine()
    print(f"Initial state: {machine.current_state}")

    def check(state: str, balance: int, sales: int, items: int, returned: list[int]) -> None:
        assert machine.current_state == state, machine.current_state
        assert machine.money_inserted == balance, machine.money_inserted
        assert machine.sales == sales, machine.sales
        assert machine.items_dispensed == items, machine.items_dispensed
        assert machine.coin_return == returned, machine.coin_return

    # Invalid actions while idle change nothing.
    machine.dispense_item()
    machine.cancel_transaction()
    check("IdleState", 0, 0, 0, [])

    print("\n--- Scenario 1: Normal Purchase ---")
    machine.select_item()  # asks for a coin first
    check("IdleState", 0, 0, 0, [])
    machine.insert_coin(100)
    check("HasMoneyState", 100, 0, 0, [])  # upstream: ItemSelectedState
    machine.dispense_item()  # nothing selected yet: refused
    check("HasMoneyState", 100, 0, 0, [])
    machine.select_item()  # 50 cents short
    check("ItemSelectedState", 100, 0, 0, [])
    machine.select_item()  # selecting again changes nothing
    machine.dispense_item()  # still unpaid: refused
    check("ItemSelectedState", 100, 0, 0, [])
    machine.insert_coin(50)  # now paid: charged once, dispensing starts
    check("DispensingState", 0, 150, 0, [])
    machine.dispense_item()  # the item drops
    print(f"Final state: {machine.current_state}")
    check("IdleState", 0, 150, 1, [])

    print("\n--- Scenario 2: Cancel Transaction ---")
    machine.insert_coin(100)
    machine.cancel_transaction()
    check("IdleState", 0, 150, 1, [100])
    # Cancelling after selecting an item also refunds everything.
    machine.insert_coin(100)
    machine.select_item()
    machine.cancel_transaction()
    check("IdleState", 0, 150, 1, [100, 100])

    print("\n--- Scenario 3: Exact Change ---")
    machine.insert_coin(150)
    machine.select_item()
    check("DispensingState", 0, 300, 1, [100, 100])  # no change due
    machine.dispense_item()
    check("IdleState", 0, 300, 2, [100, 100])

    print("\n--- Scenario 4: Over Payment ---")
    machine.insert_coin(200)
    machine.select_item()  # charges 1.50, returns 0.50
    check("DispensingState", 0, 450, 2, [100, 100, 50])
    machine.dispense_item()
    check("IdleState", 0, 450, 3, [100, 100, 50])

    print("\n--- Scenario 5: Operations During Dispensing ---")
    machine.insert_coin(150)
    machine.select_item()
    check("DispensingState", 0, 600, 3, [100, 100, 50])
    machine.insert_coin(100)  # rejected: handed straight back, not kept
    machine.select_item()  # rejected
    machine.cancel_transaction()  # rejected: already paid for
    check("DispensingState", 0, 600, 3, [100, 100, 50, 100])
    machine.dispense_item()
    check("IdleState", 0, 600, 4, [100, 100, 50, 100])

    # Every cent that went in either became a sale or came back out.
    inserted = 100 + 50 + 100 + 100 + 150 + 200 + 150 + 100
    assert machine.sales + sum(machine.coin_return) == inserted
    assert machine.sales == 150 * machine.items_dispensed


if __name__ == "__main__":
    vending_machine_app()
