# Design a Digital Wallet

*A digital wallet holds money for its users inside an app. Users top it up from a card or bank account, pay each other instantly, see every movement in their history, and withdraw back to a bank. The difference from a checkout flow is **custody**: the wallet's own ledger is the system of record for customers' money, so a race condition or a double-applied webhook does not just look wrong, it creates or destroys real money. The [payment system](supp:problems/payment-system) problem covers talking to an external payment service provider (PSP): payment intents, webhooks and the basics of a double-entry ledger. This problem builds on it and focuses on what custody adds: balances that can never go negative under concurrency, transfers that stay atomic when the ledger is sharded, holds, statements, limits, and proving every day that the books match the money in the bank.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** tops up the wallet from a card or bank account through a payment provider, and is credited **exactly once**
* **User** sends money to another wallet user. It arrives within seconds, and the sender's balance **never goes negative**
* **User** withdraws money to their own bank account
* **User** sees their balance and transaction history, and downloads monthly statements
* **Service** enforces know-your-customer (KYC) tiers and limits
* **Service** reconciles with payment providers and the bank daily, and keeps a complete audit trail

#### Out of scope

* Issuing cards, interest, and currency exchange
* Merchant acceptance (paying shops with the wallet works like a transfer to a merchant account)
* Fraud models (treated as a scoring service) and the KYC document checks themselves
* Cryptocurrency

### Constraints and assumptions

#### State assumptions

* 50 million registered users, **10 million** daily active users (DAU)
* Per day: **5 million** top-ups, **20 million** peer-to-peer (P2P) transfers and **1 million** withdrawals
* Each DAU checks their balance about 10 times and opens their history about twice a day
* Peaks reach **5×** the average (paydays, holidays)
* One currency. Amounts are integers in minor units (cents)
* A posting is about 120 bytes and a journal entry header about 200 bytes. Records are kept for **7 years** (assumed; the retention period is a legal question)
* Correctness first: a transfer may be slow or rejected, but must never be applied twice or partially

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Money movements: 5 + 20 + 1 = 26 million per day → 26,000,000 / 86,400 ≈ **300 per second**, peak ≈ **1,500 per second**
* Ledger postings over each movement's life
    * Top-up: 2 at credit + 2 at provider settlement = 4 → 20 million
    * P2P: 2 → 40 million
    * Withdrawal: 2 at capture + 2 at bank confirmation = 4 → 4 million
    * Total 64 million per day ≈ **740 per second**, ~3,700 per second at peak
* Ledger storage per day
    * Postings: 64 million × 120 B ≈ 7.7 GB
    * Journal entries: top-ups and withdrawals write two entries each, P2P one → 5 × 2 + 20 + 1 × 2 = 32 million per day
    * Journal headers: 32 million × 200 B = 6.4 GB
    * Total ≈ **14 GB per day** ≈ 5.1 TB per year, ~10 TB with indexes, **~72 TB over 7 years**
* Balance reads: 10 million × 10 = 100 million per day ≈ **1,160 per second**, ~5,800 at peak
* History reads: 20 million per day ≈ 230 per second
* Bandwidth: ~5,800 reads/s × 1 KB ≈ 6 MB/s, negligible

A single well-run relational primary handles 1,500 transactions per second, so we start there. The design pressure comes from **concurrency and failure handling**, and from the day we must shard.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Digital wallet: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile / Web App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Wallet API", "x": 2, "y": 3 },
    { "id": "limits", "type": "service", "label": "KYC & Limits", "x": 2, "y": 5 },
    { "id": "ledger", "type": "service", "label": "Ledger Service", "x": 4, "y": 3 },
    { "id": "ledgerdb", "type": "sql", "label": "Ledger DB", "x": 6, "y": 3 },
    { "id": "gw", "type": "service", "label": "Provider Gateway", "x": 4, "y": 5 },
    { "id": "provider", "type": "external", "label": "Card / Bank Provider", "x": 6, "y": 6 },
    { "id": "stream", "type": "stream", "label": "Ledger Events", "x": 8, "y": 3 },
    { "id": "history", "type": "nosql", "label": "History & Statements", "x": 8, "y": 1 },
    { "id": "recon", "type": "worker", "label": "Reconciliation", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api", "label": "Idempotency-Key" },
    { "from": "api", "to": "limits" },
    { "from": "api", "to": "ledger", "label": "transfer / hold" },
    { "from": "ledger", "to": "ledgerdb", "label": "one transaction" },
    { "from": "api", "to": "gw", "label": "top-up / payout" },
    { "from": "gw", "to": "provider" },
    { "from": "provider", "to": "gw", "label": "webhooks" },
    { "from": "ledgerdb", "to": "stream", "label": "outbox relay" },
    { "from": "stream", "to": "history" },
    { "from": "ledgerdb", "to": "recon" },
    { "from": "provider", "to": "recon", "label": "settlement files" }
  ]
}
```

* The **Wallet API** authenticates the user, checks the **Idempotency-Key** on every money-moving request, and asks **KYC & Limits** whether the operation is allowed.
* The **Ledger Service** is the only writer to the **Ledger DB**. Every movement is a balanced journal entry applied in one database transaction, together with an outbox row.
* The **Provider Gateway** talks to card and bank providers for top-ups and payouts, and verifies their webhooks (as in the [payment system](supp:problems/payment-system#use-case-buyer-pays-for-an-order-exactly-once)).
* **Ledger Events** feed the **History & Statements** read model, notifications and the finance warehouse. **Reconciliation** compares the ledger with provider settlement files and the bank's statement.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: The ledger is the source of truth

Every movement is a **journal entry** that moves value from one account to another. Its postings sum to zero, so money is never created or destroyed inside the system. Customer wallets are accounts, and so is every outside party: a card provider, the bank, money in transit. Those **system accounts may go negative**. A negative `provider:card` balance means "money the provider owes us". This "transfer" encoding is equivalent to debit/credit columns, and simpler to reason about.

```sql
CREATE TABLE accounts (
  id              BIGINT PRIMARY KEY,
  owner_user_id   BIGINT,                    -- NULL for system accounts
  kind            VARCHAR(30) NOT NULL,      -- wallet, provider_card, bank_cash, payout_in_transit, clearing
  currency        CHAR(3)     NOT NULL,
  may_go_negative BOOLEAN     NOT NULL DEFAULT FALSE,
  status          VARCHAR(10) NOT NULL       -- ACTIVE, FROZEN, CLOSED
);

CREATE TABLE journal_entries (
  id              UUID PRIMARY KEY,
  idempotency_key VARCHAR(100) NOT NULL UNIQUE,  -- e.g. 'p2p:<client key>', 'topup:<topup id>'
  kind            VARCHAR(20)  NOT NULL,         -- TOPUP, P2P, WITHDRAWAL, REVERSAL, ADJUSTMENT
  created_by      VARCHAR(64)  NOT NULL,         -- service or staff identity, for audit
  created_at      TIMESTAMPTZ  NOT NULL
);

CREATE TABLE postings (
  id           BIGSERIAL PRIMARY KEY,
  journal_id   UUID   NOT NULL REFERENCES journal_entries(id),
  account_id   BIGINT NOT NULL REFERENCES accounts(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor <> 0),   -- signed; sums to 0 per journal
  created_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX postings_by_account ON postings (account_id, created_at, id);

CREATE TABLE account_balances (           -- a cache of SUM(postings), kept in the same transaction
  account_id    BIGINT PRIMARY KEY REFERENCES accounts(id),
  posted_minor  BIGINT NOT NULL DEFAULT 0,
  on_hold_minor BIGINT NOT NULL DEFAULT 0 CHECK (on_hold_minor >= 0),
  version       BIGINT NOT NULL DEFAULT 0
);
```

**Derived or cached balance?** The truth is `SUM(postings)`. Summing years of postings on every read is too slow, so `account_balances` caches the result and is **updated in the same transaction** as the postings. It is therefore never stale, and it can always be rebuilt. A nightly job checks two invariants: every cached balance equals its postings, and the sum over all accounts is zero. Postings are never updated or deleted. A mistake is corrected with a new `REVERSAL` or `ADJUSTMENT` entry.

### Use case: User sends money to another user

```
POST /v1/transfers
Idempotency-Key: 4f1c2a9e-77b0-4d1e-9a51-0c5a0f2d3e10
{ "to_user": "u_8812", "amount_minor": 2500, "currency": "USD", "note": "pizza" }
→ 201 { "transfer_id": "tr_91f…", "status": "COMPLETED", "balance_minor": 7500 }
```

**Preventing negative balances under concurrency.** Two transfers from the same wallet at the same moment can both read "balance 30" and both send 25. That is the read-then-write **lost update** ([read phenomena](supp:topics/transactions-isolation#read-phenomena-what-can-go-wrong-concurrently)). When both accounts are on one database, use pessimistic row locks, taken **in a fixed order** so that A→B and B→A cannot deadlock ([deadlocks](supp:topics/transactions-isolation#deadlocks)):

```sql
BEGIN;
INSERT INTO journal_entries (id, idempotency_key, kind, created_by, created_at)
VALUES (:jid, 'p2p:' || :client_key, 'P2P', 'wallet-api', now())
ON CONFLICT (idempotency_key) DO NOTHING;            -- 0 rows: a retry → return the stored result
SELECT account_id, posted_minor, on_hold_minor FROM account_balances
 WHERE account_id IN (:from, :to) ORDER BY account_id FOR UPDATE;
-- application: if posted - on_hold < :amount → ROLLBACK, return 'insufficient funds'
UPDATE account_balances SET posted_minor = posted_minor - :amount, version = version + 1 WHERE account_id = :from;
UPDATE account_balances SET posted_minor = posted_minor + :amount, version = version + 1 WHERE account_id = :to;
INSERT INTO postings (journal_id, account_id, amount_minor, created_at)
VALUES (:jid, :from, -:amount, now()), (:jid, :to, :amount, now());
INSERT INTO outbox (topic, payload) VALUES ('ledger', '{"journal_id": "…"}');
COMMIT;
```

A guarded single statement works too: `UPDATE … SET posted_minor = posted_minor - :amount WHERE account_id = :from AND posted_minor - on_hold_minor >= :amount`, where 0 rows means insufficient funds. An optimistic version check is another option ([optimistic vs pessimistic](supp:topics/transactions-isolation#optimistic-vs-pessimistic-concurrency-control)). Any of these works. What does not work is checking the balance in the application and updating it later without a lock or a guard.

**When the two accounts live on different shards**, one local transaction is impossible. Two-phase commit would block both shards if the coordinator died. Instead, use a **saga with a hold** ([sagas](supp:distributed-transactions-and-idempotency#sagas)):

1. On the sender's shard, place a **hold**: `on_hold += amount`, guarded by the available balance. The money is reserved, not yet moved.
2. On the receiver's shard, post *clearing:sender-shard → receiver wallet*. The receiver can spend it immediately.
3. On the sender's shard, **capture** the hold: post *sender wallet → clearing:receiver-shard* and release the reservation.

If step 2 fails permanently (receiver account frozen), the compensation is to **release** the hold. Release the hold only on a definitive rejection. On a timeout, retry the credit with the same key. The receiver's shard records the rejection under that key so the credit cannot succeed later. Each step has its own idempotency key derived from the transfer id, so a saga orchestrator that crashes simply replays the steps. The two clearing accounts mirror each other and must net to zero. A non-zero net in reconciliation reveals a stuck transfer.

The in-memory model below runs under `python -I`. It applies duplicates once, rejects overdrafts atomically (including under 40 concurrent threads), and runs a retried cross-shard transfer exactly once, even when the credit's reply is lost. It compensates only on a definitive rejection:

```python
import threading
from collections import defaultdict


class InsufficientFunds(Exception):
    pass


class Rejected(Exception):
    """A definitive refusal (for example a frozen account): retrying cannot succeed."""


class LedgerShard:
    """One ledger shard. Every entry moves money between accounts and sums to zero."""

    def __init__(self, name):
        self.name = name
        self.balance = defaultdict(int)      # posted balance, minor units
        self.on_hold = defaultdict(int)      # reserved by open holds
        self.may_go_negative = set()         # system accounts (provider, clearing)
        self.entries = {}                    # idempotency key -> postings
        self.holds = {}                      # hold id -> [account, amount, status]
        self.frozen = set()                  # accounts that refuse new entries
        self.rejected = set()                # keys refused for good
        self._tx = threading.RLock()         # stands in for one database transaction

    def available(self, account):
        return self.balance[account] - self.on_hold[account]

    def post(self, key, postings, capturing=None):
        """Apply [(account, signed amount)] atomically, at most once per key.
        capturing=(account, amount) names a hold that this entry consumes."""
        with self._tx:
            if key in self.rejected:
                raise Rejected(key)                           # a retry or late copy fails too
            if key in self.entries:
                return False                                  # duplicate: already applied
            if sum(amount for _, amount in postings) != 0:
                raise ValueError("unbalanced entry")
            net = defaultdict(int)
            for account, amount in postings:
                net[account] += amount
            held = dict([capturing]) if capturing else {}
            for account, delta in net.items():
                if account in self.frozen:
                    self.rejected.add(key)                    # remembered under the key
                    raise Rejected(account)
                if (account not in self.may_go_negative
                        and self.available(account) + held.get(account, 0) + delta < 0):
                    raise InsufficientFunds(account)
            for account, delta in net.items():
                self.balance[account] += delta
            self.entries[key] = list(postings)
            return True

    def hold(self, hold_id, account, amount):
        with self._tx:
            if hold_id in self.holds:                         # retry of an earlier step
                if self.holds[hold_id][2] == "RELEASED":
                    raise ValueError("transfer was already compensated")
                return
            if self.available(account) < amount:
                raise InsufficientFunds(account)
            self.holds[hold_id] = [account, amount, "OPEN"]
            self.on_hold[account] += amount

    def capture(self, hold_id, key, to_account):
        with self._tx:
            account, amount, status = self.holds[hold_id]
            if status == "CAPTURED":
                return
            assert status == "OPEN", status
            self.post(key, [(account, -amount), (to_account, amount)], (account, amount))
            self.on_hold[account] -= amount                   # only once the posting succeeded
            self.holds[hold_id][2] = "CAPTURED"

    def release(self, hold_id):
        with self._tx:
            account, amount, status = self.holds[hold_id]
            if status == "OPEN":
                self.on_hold[account] -= amount
                self.holds[hold_id][2] = "RELEASED"

    def check_invariants(self):
        assert sum(self.balance.values()) == 0, "money created or destroyed"
        for account, value in self.balance.items():
            assert account in self.may_go_negative or value - self.on_hold[account] >= 0


def transfer_across_shards(transfer_id, src, src_account, dst, dst_account, amount, attempts=3):
    """Saga with a hold; every step is idempotent, so the whole call can be retried."""
    hold_id = f"{transfer_id}:hold"
    src.hold(hold_id, src_account, amount)                                 # 1. reserve
    for attempt in range(attempts):
        try:
            dst.post(f"{transfer_id}:credit",                              # 2. credit receiver
                     [(f"clearing:{src.name}", -amount), (dst_account, amount)])
            break
        except (Rejected, InsufficientFunds):                              #    definitive refusal:
            src.release(hold_id)                                           #    compensate
            raise
        except Exception:                                                  # timeout, lost reply:
            if attempt == attempts - 1:                                    # outcome unknown, so
                raise                                                      # keep the hold
    src.capture(hold_id, f"{transfer_id}:debit", f"clearing:{dst.name}")   # 3. settle sender


if __name__ == "__main__":
    a, b = LedgerShard("A"), LedgerShard("B")
    a.may_go_negative |= {"provider:card", "clearing:B"}
    b.may_go_negative |= {"clearing:A"}

    # Top-up: the provider's confirmation is delivered twice; it is applied once.
    assert a.post("topup:tp_1", [("provider:card", -10_000), ("wallet:alice", 10_000)])
    assert not a.post("topup:tp_1", [("provider:card", -10_000), ("wallet:alice", 10_000)])
    assert a.balance["wallet:alice"] == 10_000

    # Same-shard transfer, and an overdraft attempt that must fail atomically.
    a.post("tr:1", [("wallet:alice", -2_500), ("wallet:carol", 2_500)])
    try:
        a.post("tr:2", [("wallet:carol", -9_999), ("wallet:alice", 9_999)])
        raise AssertionError("overdraft accepted")
    except InsufficientFunds:
        pass
    assert a.balance["wallet:carol"] == 2_500

    # Forty concurrent 500-unit spends from 7,500: exactly fifteen succeed.
    def spend(i):
        try:
            a.post(f"tr:c{i}", [("wallet:alice", -500), ("wallet:dave", 500)])
        except InsufficientFunds:
            pass
    threads = [threading.Thread(target=spend, args=(i,)) for i in range(40)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert a.balance["wallet:alice"] == 0 and a.balance["wallet:dave"] == 7_500

    # Cross-shard transfer, retried after a "crash": applied once.
    transfer_across_shards("x1", a, "wallet:carol", b, "wallet:bob", 1_000)
    transfer_across_shards("x1", a, "wallet:carol", b, "wallet:bob", 1_000)
    assert a.balance["wallet:carol"] == 1_500 and b.balance["wallet:bob"] == 1_000
    # The two clearing accounts mirror each other, so the system as a whole balances.
    assert a.balance["clearing:B"] + b.balance["clearing:A"] == 0

    # A held amount cannot be spent twice.
    a.hold("w1:hold", "wallet:carol", 1_500)                 # pending withdrawal
    try:
        a.post("tr:3", [("wallet:carol", -1), ("wallet:alice", 1)])
        raise AssertionError("spent held money")
    except InsufficientFunds:
        pass
    a.release("w1:hold")                                     # the bank payout failed

    # The credit is applied but its reply is lost: retry it with the same key, never compensate.
    class LostReply:
        def __init__(self, shard):
            self.shard, self.name, self.lost = shard, shard.name, False

        def post(self, key, postings):
            result = self.shard.post(key, postings)
            if not self.lost:
                self.lost = True
                raise TimeoutError("reply lost")
            return result

    transfer_across_shards("x2", a, "wallet:carol", LostReply(b), "wallet:bob", 500)
    assert a.balance["wallet:carol"] == 1_000 and b.balance["wallet:bob"] == 1_500
    assert a.on_hold["wallet:carol"] == 0
    assert a.balance["clearing:B"] + b.balance["clearing:A"] == 0

    # A frozen receiver is a definitive rejection: release the hold. The key stays rejected.
    b.frozen.add("wallet:erin")
    try:
        transfer_across_shards("x3", a, "wallet:carol", b, "wallet:erin", 300)
        raise AssertionError("credit to a frozen account accepted")
    except Rejected:
        pass
    assert a.available("wallet:carol") == 1_000
    b.frozen.discard("wallet:erin")
    try:
        b.post("x3:credit", [("clearing:A", -300), ("wallet:erin", 300)])   # a delayed copy
        raise AssertionError("rejected credit applied later")
    except Rejected:
        pass

    a.check_invariants()
    b.check_invariants()
    print("all ledger checks passed")
```

### Use case: User tops up from a card or bank account

1. `POST /v1/topups` with an Idempotency-Key creates a `topups` row (`PENDING`, unique on `(user_id, idempotency_key)`).
2. The Provider Gateway charges the card (or starts a bank debit), sending **our top-up id as the provider's idempotency key**. A crash and retry then cannot charge twice.
3. The wallet is credited **only when the provider confirms**, from the synchronous reply, a webhook or a status poll, whichever arrives first. The journal key `topup:<topup id>` makes the other two signals harmless no-ops.

Bank debits can take days to settle and can be returned. Card payments can be charged back weeks later. Two common policies apply: keep newly topped-up money **unavailable for withdrawal** for a risk-based period (it can still be spent inside the wallet), or credit only after settlement for risky users. Track unsettled funds as a separate balance that follows the money: a P2P transfer of unsettled funds stays unsettled for the receiver, or P2P outflow of unsettled funds is capped. A later chargeback becomes a `REVERSAL` entry. If the user has already spent the money, the shortfall is recorded as a debt in a per-user `receivable` system account. The wallet's non-negative rule is never broken.

### Use case: User withdraws to a bank account

A withdrawal is a hold followed by an external payout:

1. Place a hold for the amount (key `wd:<id>:hold`). The money can no longer be spent.
2. Ask the provider to pay out to the user's verified bank account, with idempotency key `wd:<id>`.
3. When the provider accepts, capture the hold into `payout_in_transit`. When the bank confirms, move it from `payout_in_transit` to `bank_cash`. If the payout fails, release the hold (or reverse the capture) and tell the user.
4. If there is no answer, the hold stays in place and a poller asks the provider. We never retry with a new key, and never release the hold while the outcome is unknown.

### Use case: User views history and statements

The ledger answers "what is my balance" with strong consistency, from the primary. History is a read model. Consumers of ledger events write one row per party per movement into a store keyed by `(user_id, created_at DESC, journal_id)`, enriched with counterparty names and notes. Pages use a cursor (`?before=<created_at,journal_id>`), not offsets. The read model may lag the ledger by a second, so the app shows the authoritative balance from the ledger next to the list.

A **monthly statement** is generated once per user after the month closes: opening balance, every posting, closing balance. It is checked with `opening + Σ postings = closing` before it is stored, immutable, in object storage. A late correction appears on the next statement as an adjustment. Issued statements are never rewritten.

### Use case: KYC tiers and limits

Each user has a KYC tier: unverified, basic or full. The tier sets a maximum balance and maximum daily and monthly outflows. The real values come from the local regulator and our risk team, so they are configuration, not code. Limits are enforced **inside the same ledger transaction** using per-user counters (`user_limits(user_id, period, outflow_minor)` updated with a guarded `UPDATE … WHERE outflow_minor + :amount <= :cap`). A check made outside the transaction could be bypassed by two concurrent transfers. Suspicious-activity rules, such as many small top-ups followed by an immediate withdrawal, run asynchronously on the event stream and can **freeze** an account.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Digital wallet: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile / Web App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Wallet API (xN)", "x": 2, "y": 3 },
    { "id": "router", "type": "service", "label": "Ledger Router", "x": 4, "y": 3 },
    { "id": "saga", "type": "worker", "label": "Transfer Saga Worker", "x": 4, "y": 5 },
    { "id": "shards", "type": "sql", "label": "Ledger Shards (xN)", "x": 6, "y": 3 },
    { "id": "standby", "type": "sql", "label": "Sync Standbys", "x": 6, "y": 1 },
    { "id": "gw", "type": "service", "label": "Provider Gateway", "x": 2, "y": 6 },
    { "id": "providers", "type": "external", "label": "Providers (A, B)", "x": 4, "y": 7 },
    { "id": "stream", "type": "stream", "label": "Ledger Events", "x": 8, "y": 3 },
    { "id": "history", "type": "nosql", "label": "History Read Model", "x": 9, "y": 1 },
    { "id": "statements", "type": "object-store", "label": "Statements", "x": 9, "y": 5 },
    { "id": "recon", "type": "worker", "label": "Recon & Invariants", "x": 8, "y": 6 },
    { "id": "dw", "type": "analytics", "label": "Finance & Risk DW", "x": 9, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "router" },
    { "from": "router", "to": "shards", "label": "same shard" },
    { "from": "router", "to": "saga", "label": "cross-shard" },
    { "from": "saga", "to": "shards", "label": "saga steps" },
    { "from": "shards", "to": "standby", "label": "sync replication" },
    { "from": "api", "to": "gw" },
    { "from": "gw", "to": "providers" },
    { "from": "shards", "to": "stream", "label": "outbox / CDC" },
    { "from": "stream", "to": "history" },
    { "from": "stream", "to": "statements" },
    { "from": "stream", "to": "recon" },
    { "from": "recon", "to": "dw" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Write throughput and sharding.** At ~1,500 transfers per second, one primary with a synchronous standby (RPO = 0, [replication modes](supp:topics/replication-in-depth#synchronous-asynchronous-and-semi-synchronous)) is enough, and every transfer is a simple local transaction. Shard only when growth demands it, and know the cost: P2P traffic connects random users, so with N shards keyed by `user_id`, about (N − 1)/N of transfers become cross-shard. With 16 shards that is 15/16 ≈ 94%, so the saga stops being an edge case and becomes the main path. Keep a user's accounts, holds, limits and idempotency keys on their shard, so every saga step stays a local transaction ([cross-shard transactions](supp:topics/partitioning-in-depth#cross-shard-joins-and-transactions)). The trade-off: a cross-shard transfer is visible to the receiver before the sender's capture completes. The hold guarantees the money exists, so that is safe.

**Hot accounts.** System accounts take part in huge numbers of entries. `provider:card` is touched by every top-up: ~58 per second on average and ~290 at peak. If each transaction holds that row's lock for a few milliseconds, the row becomes the bottleneck. Split it into N sub-accounts chosen at random and sum them for reporting, or mark system accounts "no cached balance" so their postings are append-only and their balance is computed asynchronously. They may go negative anyway, so no check needs a fresh balance. A wallet that **receives** a flood of payments, such as a popular merchant or a charity drive, gets the same treatment ([hot spots](supp:topics/partitioning-in-depth#hot-spots-celebrity-keys-and-salting)), since credits need no available-balance check (a receiver's maximum-balance limit can be enforced per sub-account or asynchronously for merchant accounts).

**Reads.** Serve balance reads from the shard primary: 5,800 per second spread over shards is cheap, and a stale balance shown right after a transfer would confuse users. A cache is optional and must be invalidated by ledger events. History comes from the read model, which scales independently ([distributed caching](supp:topics/distributed-caching)).

**Provider failures.** Each provider gets timeouts, a [circuit breaker](supp:resilience-patterns#circuit-breakers) and a bulkhead. New top-ups can be routed to a second provider, but a top-up already sent to provider A is resolved only with A, never retried at B.

**Reconciliation.** Every day, three things are compared:

* **Provider settlement files** are matched with `provider:*` postings, and **bank statements** with `bank_cash` and `payout_in_transit`. Mismatches become exceptions for the finance team, as in the [payment system](supp:problems/payment-system#use-case-service-reconciles-with-the-psp-every-day).
* The **clearing accounts** between shards must net to zero, and **open holds** older than a threshold are flagged.
* **Customer funds**: the sum of all wallet balances is compared with the money held for customers in the safeguarding bank account, after adjusting for timing differences: provider receivables not yet settled and payouts in transit. The residual must be zero, and safeguarded funds must never be below customer balances. Wallet operators are typically required to keep customer money segregated from their own; the exact rule depends on the jurisdiction. A shortfall here is the most serious alert in the system.

**Auditing.** The ledger is append-only, and every journal entry records `created_by`. Manual adjustments go through a separate tool that requires two people to approve, and the approvals are stored with the entry. Ledger events are retained in the warehouse for the full 7 years. For tamper evidence, each day's entries can be hashed into a chain whose head is stored outside the database.

**Multiple regions.** Money movement needs one authoritative writer per account. Home each user's shard in one region, with a synchronous standby in a second zone and an asynchronous replica in another region for disaster recovery. During a regional outage, reads and history may continue from the replica, while transfers pause rather than risk divergence ([multi-region](supp:multi-region-and-disaster-recovery#active-passive-vs-active-active-across-regions), [CAP](#cap-theorem)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not just a `balance` column?** It cannot explain itself, a bug silently changes totals, and audits and statements need the postings anyway. The cached balance is fine as long as the postings stay the truth.
* **How do you support multiple currencies?** Use one account per user per currency. Entries balance per currency, and an exchange is an explicit entry through the platform's currency accounts at a recorded rate.
* **How do scheduled or recurring transfers work?** A scheduler fires each occurrence with an idempotency key `schedule:<id>:<date>`, so a re-fire cannot pay twice.
* **What if the user disputes a P2P transfer?** P2P transfers are final by design. Reversals are new entries that need the receiver's consent or a support decision, so funds are never pulled back silently.
* **How long do you keep idempotency keys?** Journal keys are kept forever, as they are part of the ledger. API-level request records can expire after a few days, provided clients never reuse keys.

### Common mistakes

* Checking the balance in application code and updating it later, without a lock, guard or version: the classic double spend.
* Using two-phase commit across ledger shards, or debiting on one shard and "hoping" the credit succeeds elsewhere, with no hold and no compensation.
* Crediting a top-up on the client's word or the redirect, before the provider confirms.
* Releasing a withdrawal hold when the payout outcome is unknown.
* Editing or deleting postings to fix mistakes, instead of writing reversing entries.
* Floating-point money, and limits enforced outside the transaction that moves the money.

## Source(s) and further reading

* [Double-entry bookkeeping (Wikipedia)](https://en.wikipedia.org/wiki/Double-entry_bookkeeping)
* [Digital wallet (Wikipedia)](https://en.wikipedia.org/wiki/Digital_wallet) and [Know your customer (Wikipedia)](https://en.wikipedia.org/wiki/Know_your_customer)
* [PostgreSQL documentation: Explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)
* [Pattern: Saga (microservices.io)](https://microservices.io/patterns/data/saga.html)
* [Designing robust and predictable APIs with idempotency (Stripe)](https://stripe.com/blog/idempotency)
* [Design a Payment System](supp:problems/payment-system), [Transactions: ACID and Isolation Levels](supp:topics/transactions-isolation) and [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency)
