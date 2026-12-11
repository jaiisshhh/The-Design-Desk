# Design a Library Management System

## Constraints and assumptions

* What does the library lend?
    * Books. A title (identified by ISBN) can have several physical copies, each with its own barcode
* Who uses the system?
    * Members borrow, return, renew and place holds; librarians add books, copies and members
* Are there different kinds of members?
    * Yes: students may borrow 3 items for 14 days with 1 renewal; faculty 10 items for 28 days with 3 renewals
* How are late returns handled?
    * A fine per day late, capped per item. Members owing more than a threshold cannot borrow. The fine policy may change
* What is a hold?
    * When every copy of a title is on loan, a member can join a first-come, first-served queue. When a copy comes back, it is set aside for the first member in the queue and that member is notified
* Can a member renew?
    * Yes, up to their limit, unless the item is overdue or someone is waiting for the title
* Do we need search?
    * Yes, by title and author (case-insensitive substring); full-text search is out of scope
* What is out of scope?
    * Payments processing, multiple branches, e-books, persistence; dates are passed in rather than read from the clock so the logic is testable

## Approach

Underline the nouns: *book, copy, member, loan, hold, fine, catalog, notification, librarian*. The single most important decision is separating **`Book`** (the abstract title, shared by all copies) from **`BookCopy`** (the physical item that is borrowed). Without that split you cannot say "three copies of this book exist and one is on loan", and holds would attach to the wrong thing: members hold a *title*, but a specific *copy* is set aside.

The second decision is that a **`Loan`** is its own object, not a field on the copy. A loan has a borrow date, due date, renewal count and return date; keeping loans in `history` gives the borrowing record for free.

| Class | Responsibility |
|---|---|
| `Book` | Immutable title data: ISBN, title, author |
| `BookCopy` | One physical item: barcode, status (`AVAILABLE`, `ON_LOAN`, `ON_HOLD`, `LOST`), who it is held for |
| `MemberType` | Borrowing rules as data: max loans, loan days, max renewals |
| `Member` | Identity, member type, fines owed, active loans |
| `Loan` | Copy + member + dates + renewal count |
| `Catalog` | Owns books and copies, indexes copies by ISBN, answers searches |
| `FinePolicy` (abstract) → `PerDayFinePolicy`, `NoFinePolicy` | How much a late return costs |
| `LibraryObserver` (abstract) → `InMemoryNotifier` | Reacts to "a hold is ready" events |
| `Library` | Facade and use-case coordinator: checkout, renew, return, holds, fines |

**Patterns and principles used**

* **Strategy** — `FinePolicy`. Fine rules are policy and change (amnesty weeks, different rates for media). Swapping `lib.fine_policy = NoFinePolicy()` changes behaviour without touching `Library`, as the final asserts show.
* **Observer** — the library publishes "hold ready" to subscribed `LibraryObserver`s. Email, SMS or push notifiers can be added without the library knowing they exist.
* **Composition over inheritance** — student and faculty are *configurations* (`MemberType` instances), not `StudentMember` and `FacultyMember` subclasses. The rules differ only in numbers, and a member who changes category simply gets a different `MemberType`.
* **Facade** — `Library` is the single entry point for the use cases, keeping callers from manipulating copies and loans directly.

## Solution walkthrough

The code is in `library-management.py`.

### Checking out

`Library.checkout(member_id, barcode, today)` validates in a fixed order and changes nothing until all checks pass:

1. The member and copy exist.
2. Fines owed are at most `MAX_FINES_TO_BORROW`.
3. The member is under their loan limit and has nothing overdue.
4. The copy is available, or it is on hold *for this member*.

It then marks the copy `ON_LOAN`, creates a `Loan` with `due_on = today + loan_days`, and records it in three places: the member's active loans, the library's `_active` index (barcode → loan, so returns are O(1)) and the `history` list. A copy on hold for this member needs no queue bookkeeping here: the member already left the queue when the copy was set aside for them.

### Returning and holds

`return_copy(barcode, today)` asks the fine policy for the fine, adds it to the member's balance, closes the loan and calls `_release(copy)`. Release is where holds come in:

* If the title's hold queue (a `deque` of member ids per ISBN) is non-empty, the first member is removed from the queue, the copy becomes `ON_HOLD` for them, and every observer receives `on_hold_ready(member, copy)`.
* Otherwise the copy becomes `AVAILABLE`.

The test walks the full cycle: Ann borrows the only copy of a title, Bob and Cat queue for it, Ann returns it four days late (fine 4 × 25 = 100 cents), the copy is reserved for Bob and he is notified; Cat cannot take it, Bob can; when Bob returns it the copy passes to Cat; when Cat returns it, the queue is empty and the copy is available again.

Removing the member from the queue at release time, not at checkout, matters when a title has several copies. If the member stayed at the front until they collected the book, a second returned copy would also be set aside for them while the next member kept waiting. The last test returns two copies while two members wait and checks that each gets one.

`place_hold` refuses a hold while any copy is available ("borrow it instead") and refuses duplicates, including a member who already has a copy waiting. Renewals are refused if anyone is still in the queue — otherwise a popular book could be renewed forever while the queue starves.


### Fines

`PerDayFinePolicy.fine_for` computes `min(max(days_late, 0) × rate, cap)`. The test returns a renewed item 76 days after its due date (76 × 25 = 1,900 cents); the fine is capped at 1,000 cents. After that Ann owes 1,100 cents and cannot borrow until her balance is back at or below the 500-cent threshold (the test pays 700).

### Why pass `today` in?

Every time-dependent method takes the date as a parameter. Code that calls `date.today()` internally cannot be tested for "four days late" without waiting four days or patching globals. Injecting time (or a clock object) is a habit worth showing in any OOD interview that involves deadlines — the rate limiter and parking-lot problems benefit from it too.

## Extensions

* **Hold expiry:** if a held copy is not collected within N days, pass it to the next member. Store `hold_ready_on` on the copy and run a daily job (`expire_holds(today)`).
* **Other media:** introduce `LibraryItem` as a base for `Book`, `DVD` and `Magazine`, each with its own loan rules; `MemberType` rules may become a table keyed by (member type, item type).
* **Lost and damaged items:** mark `LOST`, charge a replacement fee through the fine policy, and remove the copy from circulation.
* **Search at scale:** a real catalogue uses an inverted index or a search engine instead of a linear scan.
* **Concurrency:** two members at two kiosks could try to check out the same copy simultaneously. In a database-backed design the copy's status update must be conditional (`UPDATE ... WHERE status = 'available'`) or guarded by a row lock; in memory, a lock per copy or around `checkout`. See [Concurrency Basics](supp:ood-fundamentals/4-concurrency-basics).
* **Multiple branches:** add `Branch`, let copies belong to a branch, and allow holds to be picked up at a chosen branch (which introduces transfers between branches).
* **Audit and reports:** `history` already supports "most borrowed titles" and "member borrowing record"; in production it would be a table with indexes on member and ISBN.

## Source(s) and further reading

* [Observer pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/observer)
* [Strategy pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/strategy)
* [International Standard Book Number — Wikipedia](https://en.wikipedia.org/wiki/International_Standard_Book_Number)
* [datetime — Python documentation](https://docs.python.org/3/library/datetime.html)
* [Object-Oriented Principles: SOLID, Composition and Encapsulation](supp:ood-fundamentals/2-oo-principles)
