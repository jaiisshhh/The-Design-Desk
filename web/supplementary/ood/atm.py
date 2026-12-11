"""Design an ATM.

* State pattern for the session: Idle -> CardInserted -> Authenticated -> Idle.
* The ATM depends on an abstract BankService (dependency inversion); the bank,
  not the ATM, verifies PINs and owns balances.
* CashDispenser plans a withdrawal before the account is debited, so we never
  take money from an account and then fail to pay it out.
Amounts are whole currency units (integers).
"""
from __future__ import annotations

import hashlib
import hmac
import os
from abc import ABC, abstractmethod
from collections import Counter
from dataclasses import dataclass
from typing import Optional


class ATMError(Exception):
    """Base class for every rejected ATM action."""


class InvalidStateError(ATMError):
    """The action is not allowed in the current state."""


class AuthenticationError(ATMError):
    """Wrong PIN; attempts remain."""


class CardRetainedError(ATMError):
    """Too many wrong PINs; the card was kept."""


class InsufficientFundsError(ATMError):
    """Balance or daily limit too low."""


class DispenseError(ATMError):
    """The machine cannot pay out the amount with the notes it holds."""


@dataclass(frozen=True)
class Card:
    card_number: str
    account_id: str


# ----- Bank side (behind an interface) ----------------------------------------
class BankService(ABC):
    @abstractmethod
    def verify_pin(self, card: Card, pin: str) -> bool:
        """True if the PIN matches the card."""

    @abstractmethod
    def balance(self, account_id: str) -> int:
        """Current balance."""

    @abstractmethod
    def withdraw(self, account_id: str, amount: int) -> None:
        """Debit the account or raise InsufficientFundsError."""

    @abstractmethod
    def deposit(self, account_id: str, amount: int) -> None:
        """Credit the account."""


class InMemoryBank(BankService):
    DAILY_LIMIT = 500     # per account; resetting the counter at midnight is left out

    def __init__(self) -> None:
        self._balances: dict[str, int] = {}
        self._pins: dict[str, tuple[bytes, bytes]] = {}     # card -> (salt, hash)
        self._withdrawn_today: Counter[str] = Counter()

    @staticmethod
    def _hash(pin: str, salt: bytes) -> bytes:
        return hashlib.pbkdf2_hmac("sha256", pin.encode(), salt, 10_000)

    def open_account(self, account_id: str, balance: int) -> None:
        self._balances[account_id] = balance

    def issue_card(self, card: Card, pin: str) -> None:
        salt = os.urandom(16)
        self._pins[card.card_number] = (salt, self._hash(pin, salt))

    def verify_pin(self, card: Card, pin: str) -> bool:
        if card.card_number not in self._pins:
            return False
        salt, expected = self._pins[card.card_number]
        return hmac.compare_digest(self._hash(pin, salt), expected)   # constant-time compare

    def balance(self, account_id: str) -> int:
        return self._balances[account_id]

    def withdraw(self, account_id: str, amount: int) -> None:
        if amount > self._balances[account_id]:
            raise InsufficientFundsError("insufficient funds")
        if self._withdrawn_today[account_id] + amount > self.DAILY_LIMIT:
            raise InsufficientFundsError("daily withdrawal limit exceeded")
        self._balances[account_id] -= amount
        self._withdrawn_today[account_id] += amount

    def deposit(self, account_id: str, amount: int) -> None:
        self._balances[account_id] += amount


# ----- Hardware ------------------------------------------------------------------
class CashDispenser:
    def __init__(self, notes: dict[int, int]) -> None:
        self._notes: Counter[int] = Counter(notes)     # denomination -> count

    def total(self) -> int:
        return sum(d * n for d, n in self._notes.items())

    def plan(self, amount: int) -> Optional[Counter[int]]:
        """Fewest notes for `amount` within the available counts, or None.

        A greedy 'largest note first' chain fails for 60 with {50, 20}; a small
        bounded search over denominations does not.
        """
        denominations = sorted((d for d in self._notes if self._notes[d] > 0), reverse=True)

        def search(i: int, remaining: int) -> Optional[Counter[int]]:
            if remaining == 0:
                return Counter()
            if i == len(denominations):
                return None
            d = denominations[i]
            best: Optional[Counter[int]] = None
            for count in range(min(remaining // d, self._notes[d]), -1, -1):
                rest = search(i + 1, remaining - count * d)
                if rest is not None:
                    candidate = rest + Counter({d: count}) if count else rest
                    if best is None or sum(candidate.values()) < sum(best.values()):
                        best = candidate
            return best

        return search(0, amount) if amount > 0 else None

    def dispense(self, plan: Counter[int]) -> Counter[int]:
        if any(self._notes[d] < n for d, n in plan.items()):
            raise DispenseError("plan no longer valid")
        self._notes -= plan
        return plan


# ----- State pattern -------------------------------------------------------------
class ATMState(ABC):
    name = "abstract"

    def insert_card(self, atm: "ATM", card: Card) -> None:
        raise InvalidStateError(f"cannot insert a card while {self.name}")

    def enter_pin(self, atm: "ATM", pin: str) -> None:
        raise InvalidStateError(f"cannot enter a PIN while {self.name}")

    def balance(self, atm: "ATM") -> int:
        raise InvalidStateError(f"cannot check balance while {self.name}")

    def withdraw(self, atm: "ATM", amount: int) -> Counter[int]:
        raise InvalidStateError(f"cannot withdraw while {self.name}")

    def deposit(self, atm: "ATM", amount: int) -> None:
        raise InvalidStateError(f"cannot deposit while {self.name}")

    def eject_card(self, atm: "ATM") -> Optional[Card]:
        raise InvalidStateError(f"no card to eject while {self.name}")


class IdleState(ATMState):
    name = "idle"

    def insert_card(self, atm: "ATM", card: Card) -> None:
        # The wrong-PIN count is NOT reset here: ejecting and re-inserting the
        # card must not grant three fresh guesses.
        atm.card = card
        atm.set_state(atm.card_inserted)


class CardInsertedState(ATMState):
    name = "card_inserted"
    MAX_ATTEMPTS = 3

    def enter_pin(self, atm: "ATM", pin: str) -> None:
        card = atm.card
        assert card is not None
        if atm.bank.verify_pin(card, pin):
            atm.failed_attempts.pop(card.card_number, None)   # a correct PIN clears the count
            atm.set_state(atm.authenticated)
            return
        atm.failed_attempts[card.card_number] += 1
        attempts = atm.failed_attempts[card.card_number]
        if attempts >= self.MAX_ATTEMPTS:
            del atm.failed_attempts[card.card_number]
            atm.retained_cards.append(card)
            atm.card = None
            atm.set_state(atm.idle)
            raise CardRetainedError("too many wrong PINs; card retained")
        raise AuthenticationError(f"wrong PIN ({self.MAX_ATTEMPTS - attempts} left)")

    def eject_card(self, atm: "ATM") -> Optional[Card]:
        return atm.release_card()


class AuthenticatedState(ATMState):
    name = "authenticated"

    def balance(self, atm: "ATM") -> int:
        return atm.bank.balance(atm.account_id)

    def withdraw(self, atm: "ATM", amount: int) -> Counter[int]:
        if amount <= 0:
            raise ATMError("amount must be positive")
        plan = atm.dispenser.plan(amount)            # 1. can the machine pay it out?
        if plan is None:
            raise DispenseError(f"cannot dispense {amount} with the notes available")
        atm.bank.withdraw(atm.account_id, amount)    # 2. debit (may raise; nothing paid yet)
        notes = atm.dispenser.dispense(plan)          # 3. pay out
        atm.journal.append(("withdraw", atm.account_id, amount))
        return notes

    def deposit(self, atm: "ATM", amount: int) -> None:
        if amount <= 0:
            raise ATMError("amount must be positive")
        atm.bank.deposit(atm.account_id, amount)
        atm.journal.append(("deposit", atm.account_id, amount))

    def eject_card(self, atm: "ATM") -> Optional[Card]:
        return atm.release_card()


class OutOfServiceState(ATMState):
    name = "out_of_service"


class ATM:
    def __init__(self, bank: BankService, dispenser: CashDispenser) -> None:
        self.bank = bank
        self.dispenser = dispenser
        self.idle: ATMState = IdleState()
        self.card_inserted: ATMState = CardInsertedState()
        self.authenticated: ATMState = AuthenticatedState()
        self.out_of_service: ATMState = OutOfServiceState()
        self.state: ATMState = self.idle
        self.card: Optional[Card] = None
        # Consecutive wrong PINs per card number. Real networks keep this count at
        # the issuer (or on the chip) so it also survives moving to another ATM.
        self.failed_attempts: Counter[str] = Counter()
        self.retained_cards: list[Card] = []
        self.journal: list[tuple[str, str, int]] = []   # audit trail of completed transactions

    @property
    def account_id(self) -> str:
        assert self.card is not None
        return self.card.account_id

    def set_state(self, state: ATMState) -> None:
        self.state = state

    def release_card(self) -> Optional[Card]:
        card, self.card = self.card, None
        self.set_state(self.idle)
        return card

    # Public API delegates to the current state
    def insert_card(self, card: Card) -> None:
        self.state.insert_card(self, card)

    def enter_pin(self, pin: str) -> None:
        self.state.enter_pin(self, pin)

    def check_balance(self) -> int:
        return self.state.balance(self)

    def withdraw(self, amount: int) -> Counter[int]:
        return self.state.withdraw(self, amount)

    def deposit(self, amount: int) -> None:
        self.state.deposit(self, amount)

    def eject_card(self) -> Optional[Card]:
        return self.state.eject_card(self)

    def take_out_of_service(self) -> None:
        if self.state is not self.idle:
            raise InvalidStateError("finish the current session first")
        self.set_state(self.out_of_service)

    def return_to_service(self) -> None:
        if self.state is not self.out_of_service:
            raise InvalidStateError("ATM is in service")
        self.set_state(self.idle)


def expect(error: type[Exception], action) -> None:
    try:
        action()
    except error:
        return
    raise AssertionError(f"expected {error.__name__}")


if __name__ == "__main__":
    bank = InMemoryBank()
    bank.open_account("acc-1", 1_000)
    bank.open_account("acc-2", 50)
    alice, bob = Card("4000-0001", "acc-1"), Card("4000-0002", "acc-2")
    bank.issue_card(alice, "1234")
    bank.issue_card(bob, "9999")
    atm = ATM(bank, CashDispenser({50: 4, 20: 10}))
    assert atm.dispenser.total() == 400

    # Nothing works before a card is inserted
    expect(InvalidStateError, atm.check_balance)
    expect(InvalidStateError, lambda: atm.enter_pin("1234"))

    # Wrong PIN, then right PIN
    atm.insert_card(alice)
    expect(InvalidStateError, lambda: atm.insert_card(bob))
    expect(InvalidStateError, lambda: atm.withdraw(20))       # not authenticated yet
    expect(AuthenticationError, lambda: atm.enter_pin("0000"))
    atm.enter_pin("1234")
    assert atm.state.name == "authenticated" and atm.check_balance() == 1_000

    # 60 needs three 20s: greedy (50 first) would fail
    notes = atm.withdraw(60)
    assert notes == Counter({20: 3}) and atm.check_balance() == 940
    notes = atm.withdraw(140)
    assert notes == Counter({50: 2, 20: 2}) and atm.dispenser.total() == 200
    expect(DispenseError, lambda: atm.withdraw(30))           # not a multiple of the notes
    expect(DispenseError, lambda: atm.withdraw(1_000))        # more cash than the machine holds
    atm.deposit(100)
    assert atm.check_balance() == 900
    assert atm.eject_card() == alice and atm.state.name == "idle"

    # Insufficient funds: the account is checked, and no cash leaves the machine
    atm.insert_card(bob)
    atm.enter_pin("9999")
    before = atm.dispenser.total()
    expect(InsufficientFundsError, lambda: atm.withdraw(100))
    assert atm.dispenser.total() == before and bank.balance("acc-2") == 50
    atm.eject_card()

    # Daily limit enforced by the bank (alice already took 200 today)
    atm.insert_card(alice)
    atm.enter_pin("1234")
    atm.dispenser = CashDispenser({20: 100})
    atm.withdraw(300)
    expect(InsufficientFundsError, lambda: atm.withdraw(20))  # 500 reached
    atm.eject_card()

    # Three wrong PINs: card retained, session over. Ejecting and re-inserting the
    # card in between does not reset the count.
    atm.insert_card(bob)
    expect(AuthenticationError, lambda: atm.enter_pin("1"))
    expect(AuthenticationError, lambda: atm.enter_pin("2"))
    assert atm.eject_card() == bob
    atm.insert_card(bob)
    expect(CardRetainedError, lambda: atm.enter_pin("3"))

    assert atm.retained_cards == [bob] and atm.state.name == "idle" and atm.card is None
    expect(InvalidStateError, atm.eject_card)

    # Maintenance
    atm.take_out_of_service()
    expect(InvalidStateError, lambda: atm.insert_card(alice))
    atm.return_to_service()
    assert atm.journal == [("withdraw", "acc-1", 60), ("withdraw", "acc-1", 140),
                           ("deposit", "acc-1", 100), ("withdraw", "acc-1", 300)]

    print("atm: all assertions passed")
