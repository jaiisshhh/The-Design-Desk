"""Design a Library Management System.

* Book (a title, identified by ISBN) is separate from BookCopy (a physical item
  with a barcode) - the most important modelling decision in this problem.
* Borrowing rules depend on the member type (data, not subclasses).
* FinePolicy is a Strategy; hold notifications use the Observer pattern.
* Dates are passed in explicitly so the logic is deterministic and testable.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass, field
from datetime import date, timedelta
from enum import Enum
from typing import Optional


class CopyStatus(Enum):
    AVAILABLE = "available"
    ON_LOAN = "on_loan"
    ON_HOLD = "on_hold"      # set aside for the first member in the hold queue
    LOST = "lost"


@dataclass(frozen=True)
class MemberType:
    name: str
    max_loans: int
    loan_days: int
    max_renewals: int


STUDENT = MemberType("student", max_loans=3, loan_days=14, max_renewals=1)
FACULTY = MemberType("faculty", max_loans=10, loan_days=28, max_renewals=3)


@dataclass(frozen=True)
class Book:
    isbn: str
    title: str
    author: str


@dataclass
class BookCopy:
    barcode: str
    book: Book
    status: CopyStatus = CopyStatus.AVAILABLE
    held_for: Optional[str] = None     # member id when ON_HOLD


@dataclass
class Member:
    member_id: str
    name: str
    member_type: MemberType
    fines_due: int = 0                  # cents
    loans: dict[str, "Loan"] = field(default_factory=dict)   # barcode -> active loan


@dataclass
class Loan:
    copy: BookCopy
    member: Member
    borrowed_on: date
    due_on: date
    renewals: int = 0
    returned_on: Optional[date] = None


class LibraryError(Exception):
    """A rejected library operation; the message says why."""


# ----- Strategy: fines -------------------------------------------------------
class FinePolicy(ABC):
    @abstractmethod
    def fine_for(self, loan: Loan, returned_on: date) -> int:
        """Fine in cents for returning `loan` on `returned_on`."""


class PerDayFinePolicy(FinePolicy):
    def __init__(self, cents_per_day: int = 25, cap: int = 1_000) -> None:
        self.cents_per_day = cents_per_day
        self.cap = cap

    def fine_for(self, loan: Loan, returned_on: date) -> int:
        days_late = (returned_on - loan.due_on).days
        return min(max(days_late, 0) * self.cents_per_day, self.cap)


class NoFinePolicy(FinePolicy):
    def fine_for(self, loan: Loan, returned_on: date) -> int:
        return 0


# ----- Observer: notifications ----------------------------------------------
class LibraryObserver(ABC):
    @abstractmethod
    def on_hold_ready(self, member: Member, copy: BookCopy) -> None:
        """A copy has been set aside for `member`."""


class InMemoryNotifier(LibraryObserver):
    """Stands in for email/SMS; records what would have been sent."""

    def __init__(self) -> None:
        self.messages: list[tuple[str, str]] = []

    def on_hold_ready(self, member: Member, copy: BookCopy) -> None:
        self.messages.append((member.member_id, f"'{copy.book.title}' is ready for pickup"))


# ----- Catalog ----------------------------------------------------------------
class Catalog:
    """Owns books and copies; answers search queries."""

    def __init__(self) -> None:
        self.books: dict[str, Book] = {}
        self.copies: dict[str, BookCopy] = {}
        self._copies_by_isbn: dict[str, list[BookCopy]] = {}

    def add_book(self, book: Book) -> None:
        self.books.setdefault(book.isbn, book)
        self._copies_by_isbn.setdefault(book.isbn, [])

    def add_copy(self, isbn: str, barcode: str) -> BookCopy:
        if isbn not in self.books:
            raise LibraryError(f"unknown ISBN {isbn}")
        if barcode in self.copies:
            raise LibraryError(f"duplicate barcode {barcode}")
        copy = BookCopy(barcode, self.books[isbn])
        self.copies[barcode] = copy
        self._copies_by_isbn[isbn].append(copy)
        return copy

    def copies_of(self, isbn: str) -> list[BookCopy]:
        return list(self._copies_by_isbn.get(isbn, []))

    def search(self, *, title: str = "", author: str = "") -> list[Book]:
        t, a = title.lower(), author.lower()
        return [b for b in self.books.values() if t in b.title.lower() and a in b.author.lower()]


# ----- Facade -----------------------------------------------------------------
class Library:
    MAX_FINES_TO_BORROW = 500   # cents: members owing more cannot borrow

    def __init__(self, fine_policy: Optional[FinePolicy] = None) -> None:
        self.catalog = Catalog()
        self.members: dict[str, Member] = {}
        self.fine_policy = fine_policy or PerDayFinePolicy()
        self.history: list[Loan] = []
        self._holds: dict[str, deque[str]] = {}     # isbn -> FIFO queue of member ids
        self._active: dict[str, Loan] = {}          # barcode -> open loan, O(1) lookup on return
        self._observers: list[LibraryObserver] = []

    def subscribe(self, observer: LibraryObserver) -> None:
        self._observers.append(observer)

    def register(self, member_id: str, name: str, member_type: MemberType) -> Member:
        if member_id in self.members:
            raise LibraryError(f"member {member_id} exists")
        member = Member(member_id, name, member_type)
        self.members[member_id] = member
        return member

    # ----- borrowing ------------------------------------------------------
    def checkout(self, member_id: str, barcode: str, today: date) -> Loan:
        member = self._member(member_id)
        copy = self._copy(barcode)
        if member.fines_due > self.MAX_FINES_TO_BORROW:
            raise LibraryError("outstanding fines too high")
        if len(member.loans) >= member.member_type.max_loans:
            raise LibraryError("loan limit reached")
        if any(l.due_on < today for l in member.loans.values()):
            raise LibraryError("member has overdue items")
        if copy.status is CopyStatus.ON_HOLD and copy.held_for != member_id:
            raise LibraryError("copy is reserved for another member")
        if copy.status not in (CopyStatus.AVAILABLE, CopyStatus.ON_HOLD):
            raise LibraryError(f"copy is {copy.status.value}")
        copy.status, copy.held_for = CopyStatus.ON_LOAN, None
        loan = Loan(copy, member, today, today + timedelta(days=member.member_type.loan_days))
        member.loans[barcode] = loan
        self._active[barcode] = loan
        self.history.append(loan)
        return loan

    def renew(self, barcode: str, today: date) -> Loan:
        loan = self._active_loan(barcode)
        if loan.renewals >= loan.member.member_type.max_renewals:
            raise LibraryError("renewal limit reached")
        if self._holds.get(loan.copy.book.isbn):
            raise LibraryError("another member is waiting for this book")
        if loan.due_on < today:
            raise LibraryError("overdue items cannot be renewed")
        loan.renewals += 1
        loan.due_on = today + timedelta(days=loan.member.member_type.loan_days)
        return loan

    def return_copy(self, barcode: str, today: date) -> int:
        """Close the loan, charge any fine, and hand the copy to the next hold."""
        loan = self._active_loan(barcode)
        fine = self.fine_policy.fine_for(loan, today)
        loan.returned_on = today
        loan.member.fines_due += fine
        del loan.member.loans[barcode]
        del self._active[barcode]
        self._release(loan.copy)
        return fine

    def pay_fine(self, member_id: str, amount: int) -> None:
        member = self._member(member_id)
        if not 0 < amount <= member.fines_due:
            raise LibraryError("invalid payment amount")
        member.fines_due -= amount

    # ----- holds ------------------------------------------------------------
    def place_hold(self, member_id: str, isbn: str) -> int:
        """Queue for a title whose copies are all out. Returns queue position (1-based)."""
        self._member(member_id)
        copies = self.catalog.copies_of(isbn)
        if not copies:
            raise LibraryError(f"no copies of {isbn}")
        if any(c.status is CopyStatus.AVAILABLE for c in copies):
            raise LibraryError("a copy is available; borrow it instead")
        queue = self._holds.setdefault(isbn, deque())
        if member_id in queue or any(c.held_for == member_id for c in copies):
            raise LibraryError("hold already placed")
        queue.append(member_id)
        return len(queue)

    def _release(self, copy: BookCopy) -> None:
        queue = self._holds.get(copy.book.isbn)
        if queue:
            # Leave the queue now: the member's hold is satisfied by this copy. If they
            # stayed at the front, a second returned copy would also be set aside for
            # them while the next member waited.
            member_id = queue.popleft()
            copy.status, copy.held_for = CopyStatus.ON_HOLD, member_id
            member = self.members[member_id]
            for observer in self._observers:
                observer.on_hold_ready(member, copy)
        else:
            copy.status, copy.held_for = CopyStatus.AVAILABLE, None

    # ----- lookups ----------------------------------------------------------
    def _member(self, member_id: str) -> Member:
        try:
            return self.members[member_id]
        except KeyError:
            raise LibraryError(f"unknown member {member_id}") from None

    def _copy(self, barcode: str) -> BookCopy:
        try:
            return self.catalog.copies[barcode]
        except KeyError:
            raise LibraryError(f"unknown barcode {barcode}") from None

    def _active_loan(self, barcode: str) -> Loan:
        self._copy(barcode)                 # unknown barcode -> clear error
        loan = self._active.get(barcode)
        if loan is None:
            raise LibraryError(f"{barcode} is not on loan")
        return loan


def expect_error(action, fragment: str) -> None:
    try:
        action()
    except LibraryError as e:
        assert fragment in str(e), f"wrong error: {e}"
        return
    raise AssertionError(f"expected LibraryError containing {fragment!r}")


if __name__ == "__main__":
    lib = Library(PerDayFinePolicy(cents_per_day=25, cap=1_000))
    notifier = InMemoryNotifier()
    lib.subscribe(notifier)

    ddia = Book("978-1449373320", "Designing Data-Intensive Applications", "Martin Kleppmann")
    sicp = Book("978-0262510875", "Structure and Interpretation of Computer Programs", "Abelson")
    for b in (ddia, sicp):
        lib.catalog.add_book(b)
    lib.catalog.add_copy(ddia.isbn, "D-1")
    lib.catalog.add_copy(sicp.isbn, "S-1")
    lib.catalog.add_copy(sicp.isbn, "S-2")
    expect_error(lambda: lib.catalog.add_copy(sicp.isbn, "S-2"), "duplicate")
    assert lib.catalog.search(title="data") == [ddia]
    assert lib.catalog.search(author="ABEL") == [sicp]

    ann = lib.register("m1", "Ann", STUDENT)
    bob = lib.register("m2", "Bob", FACULTY)
    cat = lib.register("m3", "Cat", STUDENT)
    day0 = date(2026, 1, 5)

    # Checkout sets the due date from the member type
    loan = lib.checkout("m1", "D-1", day0)
    assert loan.due_on == day0 + timedelta(days=14)
    assert lib.catalog.copies["D-1"].status is CopyStatus.ON_LOAN
    expect_error(lambda: lib.checkout("m2", "D-1", day0), "on_loan")

    # Holds: FIFO queue, only possible when no copy is available
    expect_error(lambda: lib.place_hold("m2", sicp.isbn), "available")
    assert lib.place_hold("m2", ddia.isbn) == 1
    assert lib.place_hold("m3", ddia.isbn) == 2
    expect_error(lambda: lib.place_hold("m3", ddia.isbn), "already")
    expect_error(lambda: lib.renew("D-1", day0 + timedelta(days=3)), "waiting")

    # Late return: 4 days * 25c; the copy is set aside for Bob and he is notified
    fine = lib.return_copy("D-1", day0 + timedelta(days=18))
    assert fine == 100 and ann.fines_due == 100 and not ann.loans
    copy = lib.catalog.copies["D-1"]
    assert copy.status is CopyStatus.ON_HOLD and copy.held_for == "m2"
    assert notifier.messages == [("m2", "'Designing Data-Intensive Applications' is ready for pickup")]
    expect_error(lambda: lib.checkout("m3", "D-1", day0 + timedelta(days=19)), "reserved")
    bob_loan = lib.checkout("m2", "D-1", day0 + timedelta(days=19))
    assert bob_loan.due_on == day0 + timedelta(days=19 + 28)

    # Bob's return passes the copy to Cat, next in the queue
    assert lib.return_copy("D-1", day0 + timedelta(days=20)) == 0
    assert copy.held_for == "m3" and notifier.messages[-1][0] == "m3"
    lib.checkout("m3", "D-1", day0 + timedelta(days=21))
    assert lib.return_copy("D-1", day0 + timedelta(days=22)) == 0
    assert copy.status is CopyStatus.AVAILABLE    # queue empty again

    # Renewals respect the member type's limit
    lib.checkout("m1", "S-1", day0)
    renewed = lib.renew("S-1", day0 + timedelta(days=10))
    assert renewed.due_on == day0 + timedelta(days=24) and renewed.renewals == 1
    expect_error(lambda: lib.renew("S-1", day0 + timedelta(days=11)), "renewal limit")

    # Borrowing blocked while overdue; fine cap applies
    expect_error(lambda: lib.checkout("m1", "S-2", day0 + timedelta(days=30)), "overdue")
    assert lib.return_copy("S-1", day0 + timedelta(days=100)) == 1_000   # capped
    assert ann.fines_due == 1_100
    expect_error(lambda: lib.checkout("m1", "S-2", day0 + timedelta(days=100)), "fines")
    lib.pay_fine("m1", 700)
    assert ann.fines_due == 400
    lib.checkout("m1", "S-2", day0 + timedelta(days=100))

    # Loan limit for students is 3
    for isbn_suffix in range(3):
        b = Book(f"isbn-{isbn_suffix}", f"Extra {isbn_suffix}", "Various")
        lib.catalog.add_book(b)
        lib.catalog.add_copy(b.isbn, f"X-{isbn_suffix}")
    lib.checkout("m1", "X-0", day0 + timedelta(days=100))
    lib.checkout("m1", "X-1", day0 + timedelta(days=100))
    expect_error(lambda: lib.checkout("m1", "X-2", day0 + timedelta(days=100)), "loan limit")

    # Swapping the fine strategy changes behaviour without touching Library
    lib.fine_policy = NoFinePolicy()
    assert lib.return_copy("X-0", day0 + timedelta(days=300)) == 0

    expect_error(lambda: lib.return_copy("X-0", day0), "not on loan")
    expect_error(lambda: lib.checkout("nobody", "X-2", day0), "unknown member")
    assert len(lib.history) == 7

    # Two copies come back while two members wait: each member gets a different copy
    lib.register("m4", "Dan", FACULTY)
    lib.register("m5", "Eve", FACULTY)
    lib.register("m6", "Fay", FACULTY)
    queueing = Book("isbn-q", "Queueing Theory", "Kendall")
    lib.catalog.add_book(queueing)
    lib.catalog.add_copy(queueing.isbn, "Q-1")
    lib.catalog.add_copy(queueing.isbn, "Q-2")
    later = day0 + timedelta(days=400)
    lib.checkout("m4", "Q-1", later)
    lib.checkout("m4", "Q-2", later)
    lib.place_hold("m5", queueing.isbn)
    lib.place_hold("m6", queueing.isbn)
    lib.return_copy("Q-1", later)
    expect_error(lambda: lib.place_hold("m5", queueing.isbn), "already")   # a copy is waiting for Eve
    lib.return_copy("Q-2", later)
    assert lib.catalog.copies["Q-1"].held_for == "m5" and lib.catalog.copies["Q-2"].held_for == "m6"
    lib.checkout("m6", "Q-2", later)
    lib.checkout("m5", "Q-1", later)
    assert not lib._holds[queueing.isbn]


    print("library_management: all assertions passed")
