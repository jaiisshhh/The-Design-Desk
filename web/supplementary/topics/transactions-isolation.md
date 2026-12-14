# Transactions: ACID and Isolation Levels

The primer's [RDBMS](#relational-database-management-system-rdbms) section defines ACID in four one-line bullets. Those bullets hide most of what matters in practice: what "consistency" actually promises, how a database survives a crash halfway through a commit, and why two perfectly correct transactions can still corrupt data when they run at the same time. This lesson opens up each property, walks through the concurrency anomalies with concrete examples, maps them to the SQL isolation levels, and explains how engines implement isolation (locking, MVCC, SSI). It stays on a **single database**; transactions that span several databases or services are covered in [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency).

## ACID, property by property

A **transaction** groups several reads and writes into one unit: `BEGIN … COMMIT` (or `ROLLBACK`).

### Atomicity: all or nothing

If a transaction fails partway (a constraint violation, a crash, the client disconnecting, an explicit `ROLLBACK`), none of its writes remain. Atomicity is really about **abortability**: the application can safely retry because a failed attempt left nothing behind. It says nothing about concurrency; that is isolation's job.

### Consistency: your invariants, not the database's magic

"Consistency" here means the data satisfies the application's **invariants** before and after every transaction: debits equal credits, a seat is sold at most once, every order line points at an existing order. The database can enforce only the invariants you declare to it (primary keys, `UNIQUE`, `FOREIGN KEY`, `CHECK`, exclusion constraints). Everything else depends on the application writing correct transactions. In that sense C is a property of the application that atomicity, isolation and durability help it keep. It is unrelated to the "C" in CAP, which concerns replicas (see [Consistency models and PACELC](supp:consistency-models-and-pacelc)).

### Isolation: concurrent transactions do not interfere

Ideally, running transactions concurrently gives the same result as running them one after another in some order (**serializability**, the primer's definition). Because full serializability costs throughput, databases offer weaker **isolation levels**, which is what most of this lesson is about.

### Durability: committed means it survives

Once `COMMIT` returns, the data must survive a process crash or power loss. On one machine that means it has reached non-volatile storage; in a replicated system it may also mean it reached other machines (see [Database replication in depth](supp:topics/replication-in-depth)).

## How atomicity and durability are implemented: the write-ahead log

Writing changed data pages in place at every commit would be slow (random I/O across many pages) and unsafe (a crash halfway through leaves a page torn). Nearly every relational engine instead uses a **write-ahead log (WAL)**, the same structure mentioned in [Storage engines and indexes](supp:storage-engines-and-indexes).

1. Every change is first appended to the log as a record: "transaction 42 changed page 7, row 3, from X to Y".
2. **The rule:** a modified data page may not be written to disk until the log records describing it are on disk.
3. **Commit** appends a commit record and flushes (`fsync`s) the log. That flush is the moment the transaction becomes durable. The data pages can be written lazily later.
4. Periodic **checkpoints** flush dirty pages so that recovery does not have to replay the whole log.

After a crash, recovery uses two kinds of information:

* **Redo**: replay logged changes since the last checkpoint so that every committed transaction's effects are in the data files.
* **Undo**: roll back changes of transactions that never committed, so atomicity holds.

The classic ARIES algorithm does both (analysis, redo, undo). Engines differ in the details: MySQL's InnoDB has a redo log plus separate **undo logs**, which also serve old row versions to concurrent readers. PostgreSQL's WAL is redo-only; it needs no undo pass because rows written by an aborted transaction are simply never visible, since its transaction id is marked aborted (see [MVCC](#mvcc-multi-version-concurrency-control)).

Because the log is sequential, one `fsync` can commit many concurrent transactions at once (**group commit**). Durability is also tunable: PostgreSQL's `synchronous_commit = off` and InnoDB's `innodb_flush_log_at_trx_commit = 2` acknowledge commits before the flush, trading a small window of possible loss on a crash for lower latency.

## Read phenomena: what can go wrong concurrently

Each example uses two concurrent transactions, T1 and T2.

**Dirty write.** T2 overwrites a value T1 wrote but has not committed. If either aborts, it is unclear what to roll back to. Every practical level prevents this.

**Dirty read.** T1 moves $100 out of account A (`UPDATE … SET balance = balance - 100`) but has not committed. T2 reads A's new balance and shows it to a user. T1 then aborts: T2 reported money that never moved.

**Non-repeatable (fuzzy) read.** T1 reads a product's price: $20. T2 updates it to $25 and commits. T1 reads it again in the same transaction and gets $25. A variant, *read skew*, is worse: a report that reads account A before a transfer and account B after it sees a total that never existed.

**Phantom.** T1 runs `SELECT count(*) FROM bookings WHERE room = 12 AND day = '2026-12-24'` and gets 0. T2 inserts a booking for that room and day and commits. T1 runs the same query and gets 1. The *row* did not change; the *set of rows matching a condition* did. Phantoms matter most in check-then-insert logic, because there is no existing row to lock.

**Lost update.** Two transactions do read-modify-write on the same row:

```text
T1: SELECT stock FROM items WHERE id = 7;   -- 10
T2: SELECT stock FROM items WHERE id = 7;   -- 10
T1: UPDATE items SET stock = 9 WHERE id = 7; COMMIT;
T2: UPDATE items SET stock = 9 WHERE id = 7; COMMIT;   -- two sold, stock says one
```

Neither transaction saw anything uncommitted, yet one sale vanished.

**Write skew.** Two transactions read the *same* data, decide based on it, then write *different* rows. Hospital rule: at least one doctor must be on call. Alice and Bob are both on call and both feel ill. Each transaction checks `SELECT count(*) FROM doctors WHERE on_call` (sees 2), then sets *its own* row to `on_call = false`. Both commit; nobody is on call. No row was written twice, so lost-update protection does not help. Double-booking a meeting room by two "check free, then insert" transactions is the same anomaly, triggered by a phantom.

## The SQL isolation levels

The SQL standard defines four levels by which of three phenomena they forbid. Berenson et al. ("A Critique of ANSI SQL Isolation Levels", 1995) showed that these definitions are ambiguous and miss anomalies such as lost update and write skew, and they named **snapshot isolation** as a distinct level. The table combines the standard's columns with the two extra anomalies as typically implemented:

| Level | Dirty read | Non-repeatable read | Phantom | Lost update | Write skew |
|---|---|---|---|---|---|
| Read uncommitted | Possible | Possible | Possible | Possible | Possible |
| Read committed | Prevented | Possible | Possible | Possible | Possible |
| Repeatable read (standard, lock-based) | Prevented | Prevented | Possible | Prevented | Prevented on existing rows (read locks are held); possible through phantoms (check, then insert) |
| Snapshot isolation | Prevented | Prevented | Prevented for reads from the snapshot | Prevented (first committer wins) | **Possible** |
| Serializable | Prevented | Prevented | Prevented | Prevented | Prevented |

### Real engines differ from the labels

* **PostgreSQL**: the default is **Read Committed**; Read Uncommitted behaves like Read Committed. Its **Repeatable Read is snapshot isolation**: it does not allow phantoms (stronger than the standard requires), and a transaction that tries to update a row changed by a concurrent committed transaction fails with `could not serialize access due to concurrent update` (SQLSTATE `40001`). Write skew is still possible. **Serializable** uses SSI (below).
* **MySQL InnoDB**: the default is **Repeatable Read**. Plain `SELECT`s read a snapshot taken at the first read, while locking reads (`SELECT … FOR UPDATE`/`FOR SHARE`), `UPDATE` and `DELETE` read the latest committed data and take *next-key locks* (a row lock plus a lock on the gap before it, except for an equality match on a unique index, which locks just that row) to block phantom inserts into scanned ranges. Mixing the two means a transaction can read one value from its snapshot and then update a newer one: Kleppmann's Hermitage tests show InnoDB's Repeatable Read does **not** prevent lost updates or write skew for read-then-write code. InnoDB's Serializable turns plain `SELECT`s into `SELECT … FOR SHARE` when autocommit is off.
* Other engines vary too (Hermitage documents Oracle's "serializable" as snapshot isolation), so check the documentation and test critical paths rather than trusting the name.

## How isolation is implemented

### Two-phase locking (2PL)

Before reading, a transaction takes a **shared** lock; before writing, an **exclusive** lock. Locks are acquired as needed and (in *strict* 2PL, the common form) released only at commit or abort. Readers block writers and writers block readers. To stop phantoms, the engine must also lock *conditions*, not just rows: predicate locks, or in practice **index-range (next-key) locks** covering the range a query scanned.

* Correct and simple to reason about: it gives serializability.
* Throughput suffers under contention, a long-running read can stall all writers on the rows it touched, and deadlocks are routine.

### MVCC: multi-version concurrency control

Each write creates a **new version** of the row tagged with the writing transaction's id instead of overwriting it. A transaction reads from a **snapshot**: it sees only versions committed before its snapshot was taken.

* **Readers never block writers and writers never block readers.** Writers still conflict with other writers on the same row.
* Read Committed takes a new snapshot per statement; snapshot isolation (Repeatable Read in PostgreSQL) takes one per transaction.
* Old versions must be garbage-collected once no snapshot needs them: `VACUUM` in PostgreSQL, purge of undo logs in InnoDB. A transaction left open for hours blocks this cleanup and lets tables bloat.

### SSI: serializable snapshot isolation

SSI (Cahill et al., 2008; in PostgreSQL since 9.1) keeps MVCC's non-blocking reads but **tracks read/write dependencies** between concurrent transactions: "T1 read something that T2 later wrote". Write skew always shows up as a particular pattern of such dependencies (a *dangerous structure* of two consecutive read-write dependencies among concurrent transactions). When the database detects one, it aborts one transaction with a serialization failure.

* **Optimistic**: no blocking; conflicts are paid for with aborts and retries.
* May abort transactions that would actually have been fine (false positives), and high-contention workloads abort often.
* Every client must be ready to retry the whole transaction on SQLSTATE `40001`.

A fourth option, **actual serial execution**, runs transactions one at a time on a single thread with everything in memory (VoltDB, Redis scripts and `MULTI`/`EXEC`). It is serializable by construction but requires short transactions and partitioning to scale.

| Approach | Readers vs writers | Serializable? | Cost under contention |
|---|---|---|---|
| Strict 2PL | Block each other | Yes (with range locks) | Waiting and deadlocks |
| MVCC snapshot isolation | Never block each other | No (write skew) | Write-write aborts or waits |
| SSI | Never block each other | Yes | Aborts and retries |
| Serial execution | No concurrency | Yes | One slow transaction stalls everything |

## Optimistic vs pessimistic concurrency control

At the application level you choose the same trade-off again.

* **Pessimistic**: lock first, so conflicts wait. Good when conflicts are frequent or retries are expensive.
* **Optimistic**: proceed without locks, detect the conflict at write time, retry. Good when conflicts are rare, and the only option across a user's "think time" (an edit form open for minutes) where you must not hold a database lock.

Three ways to fix the lost update above:

```sql
-- 1. Atomic update: no read-modify-write in the application at all.
UPDATE items SET stock = stock - 1 WHERE id = 7 AND stock > 0;

-- 2. Pessimistic: lock the row while deciding.
BEGIN;
SELECT stock FROM items WHERE id = 7 FOR UPDATE;   -- a second buyer waits here
UPDATE items SET stock = 9 WHERE id = 7;           -- value computed from the locked read
COMMIT;

-- 3. Optimistic: a version column, checked at write time.
SELECT stock, version FROM items WHERE id = 7;     -- 10, version 41
UPDATE items SET stock = 9, version = 42
 WHERE id = 7 AND version = 41;
-- 0 rows affected => someone else changed it: re-read and retry (or report a conflict).
```

Prefer the atomic update whenever the change can be expressed in one statement. For write skew there is no single row to protect, so the options are: lock the rows the decision depends on (`SELECT … FROM doctors WHERE on_call FOR UPDATE`), **materialize the conflict** (pre-create one row per room and time slot and lock it), enforce the invariant with a constraint (PostgreSQL's `EXCLUDE USING gist`, with the `btree_gist` extension, can forbid overlapping bookings for the same room), or run the transaction at Serializable.

## Deadlocks

```text
T1: UPDATE accounts ... WHERE id = 1;   -- locks row 1
T2: UPDATE accounts ... WHERE id = 2;   -- locks row 2
T1: UPDATE accounts ... WHERE id = 2;   -- waits for T2
T2: UPDATE accounts ... WHERE id = 1;   -- waits for T1: cycle
```

Databases detect deadlocks by finding cycles in the **wait-for graph** and abort one victim, which receives an error and should retry. PostgreSQL runs the check after a lock wait exceeds `deadlock_timeout` (1 second by default); InnoDB detects deadlocks immediately by default and tries to roll back the smaller transaction (fewest rows inserted, updated or deleted), while `innodb_lock_wait_timeout` (50 seconds by default) limits any lock wait; by default a timeout rolls back only the waiting statement, not the whole transaction.

How to make them rare:

* Acquire locks in a **consistent order** (for a transfer, always lock the lower account id first).
* Keep transactions **short**: no network calls, user input or slow computation while holding locks.
* Lock what you need up front (`SELECT … FOR UPDATE` on all rows at the start) and make sure the queries use indexes, so they lock few rows.
* Treat deadlock errors like serialization failures: retry with backoff.

### Disadvantage(s): stronger isolation

* Serializable and lock-heavy code reduce throughput and raise tail latency under contention.
* SSI and snapshot isolation shift the cost to **aborts**, so every write path needs a correct, idempotent retry loop.
* Long transactions hurt every approach: they hold locks (2PL) or pin old versions (MVCC).

## Choosing a level in practice

1. **Start with the default (Read Committed in PostgreSQL)** and list the invariants that concurrent requests could break.
2. For counters, balances and stock, use **atomic updates** or conditional updates.
3. For read-then-write logic on known rows, use `SELECT … FOR UPDATE` or a **version column**.
4. For reports and exports that must see one consistent state, use **Repeatable Read / snapshot**: a read-only transaction cannot cause write skew itself (if the report must be strictly serializable against concurrent writers, PostgreSQL offers `SERIALIZABLE READ ONLY DEFERRABLE`).
5. For invariants spanning many rows or check-then-insert logic (bookings, "at least one", unique-across-conditions), use a **constraint** if one fits, otherwise **Serializable** with retries.
6. Never assume the label: know your engine's semantics, and write a concurrency test for the critical path.

## In an interview

* When you introduce a SQL database for money, inventory or reservations, name the race: "two buyers can take the last item; I'll use a conditional `UPDATE … WHERE stock > 0` and check the affected row count."
* Distinguish **lost update** (same row, fixed by atomic updates, locks or versions) from **write skew** (different rows, fixed by locking the read set, constraints or Serializable). Interviewers probe this distinction.
* Mention that **optimistic locking with a version column** is the standard answer for edit conflicts across HTTP requests, and pair it with an [idempotency key](supp:distributed-transactions-and-idempotency#idempotency) so retries are safe.
* If the design shards the data, say which transactions stay on one shard and how cross-shard ones are handled ([Partitioning and sharding in depth](supp:topics/partitioning-in-depth)).
* Good practice problems: [hotel reservation](supp:problems/hotel-reservation) and [payment system](supp:problems/payment-system).

## Source(s) and further reading

* [Transaction isolation (PostgreSQL documentation)](https://www.postgresql.org/docs/current/transaction-iso.html)
* [Explicit locking (PostgreSQL documentation)](https://www.postgresql.org/docs/current/explicit-locking.html)
* [Write-ahead logging (PostgreSQL documentation)](https://www.postgresql.org/docs/current/wal-intro.html)
* [Transaction isolation levels (MySQL InnoDB documentation)](https://dev.mysql.com/doc/refman/8.0/en/innodb-transaction-isolation-levels.html) and [Deadlock detection](https://dev.mysql.com/doc/refman/8.0/en/innodb-deadlock-detection.html)
* [A Critique of ANSI SQL Isolation Levels (Berenson, Bernstein, Gray, Melton, O'Neil and O'Neil, 1995)](https://arxiv.org/abs/cs/0701157)
* [Serializable Snapshot Isolation in PostgreSQL (Ports and Grittner, 2012)](https://arxiv.org/abs/1208.4179)
* [Hermitage: testing transaction isolation levels (Kleppmann)](https://github.com/ept/hermitage)
* [ARIES recovery algorithm](https://en.wikipedia.org/wiki/Algorithms_for_Recovery_and_Isolation_Exploiting_Semantics), [Two-phase locking](https://en.wikipedia.org/wiki/Two-phase_locking) and [Multiversion concurrency control](https://en.wikipedia.org/wiki/Multiversion_concurrency_control)
* [Database transaction](https://en.wikipedia.org/wiki/Database_transaction) — linked from the primer
* [AlgoMaster: ACID Transactions](https://algomaster.io/learn/system-design/acid-transactions)
