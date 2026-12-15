# Design a Real-Time Payments Network (UPI)

*India's Unified Payments Interface (UPI) lets a person pay from one company's app and one bank to someone using a different app and bank, and the money arrives within seconds at any hour. A central **switch** routes each payment between **payment service providers (PSPs)**, which run the apps and issue addresses, and the **banks** that hold the money. Design that switch and its protocol: interoperable, every payment completed or undone exactly once, and resilient to slow or failed banks. Ledgers and idempotency for a single merchant are covered in the [payment system](supp:problems/payment-system) problem. This one is about a **network of independent institutions**. Statements about what UPI itself requires come from NPCI's UPI Consolidated Circular (NPCI operates UPI). Everything else is one reasonable design, not a description of NPCI's internals.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Payer** pays a **virtual payment address** (VPA, for example `asha@okbank`) or a mobile number from any participating app (a *push* payment)
* **Service** resolves the address to the payee's PSP and shows the verified account holder's name before the payer confirms
* **Merchant** sends a *collect* request that the payer approves or declines in their own app
* **Service** debits the remitter (payer's) bank and then credits the beneficiary (payee's) bank. A credit that fails after a successful debit is always reversed, and each transaction id is processed **at most once**
* **PSP** checks the status of a pending transaction. **Service** reconciles with every bank daily and settles net positions between banks
* **Service** keeps working when individual banks or PSPs are slow or down, and absorbs peak-hour load
* **Service** applies fraud checks and transaction limits

#### Out of scope

* The banks' core banking systems and the apps' user interfaces
* Card rails, recurring mandates (AutoPay), international payments and offline small-value wallets
* The cryptography of PIN capture and device binding (we only note who verifies what)
* The full dispute and chargeback workflow

### Constraints and assumptions

#### State assumptions

All volumes below are **assumptions** chosen for the exercise. They are not NPCI statistics.

* **500 million** financial transactions per day, among **500 banks** and **50 PSPs**
* NPCI's circular says peak volumes are currently observed from 10:00 to 13:00 and from 17:00 to 21:30. We assume **60%** of daily volume falls in those 6.5 hours, and that the busiest second is **2×** the peak-hours average
* Each payment exchanges about **10 messages** through the switch: address resolution, the payer request, debit and credit requests with their responses, and replies to both PSPs. Each signed message is about **2 KB**
* Transaction record about **1 KB**. Message logs are kept for non-repudiation and compress about **5:1**. Retention is **10 years**
* **1%** of transactions end a step without a definite answer and need status checks
* Target: p99 under **5 seconds** from the payer's confirmation to the final result, and the switch available **99.99%** of the time

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Average rate: 500,000,000 / 86,400 s ≈ **5,800 transactions per second (TPS)**
* Peak hours: 60% × 500 million = 300 million in 6.5 h = 23,400 s → 300,000,000 / 23,400 ≈ **12,800 TPS**
* Busiest second: 2 × 12,800 ≈ **26,000 TPS**. Provision about 2× that (~50,000 TPS) for festival days and failover
* Switch messages at peak: 26,000 × 10 = **260,000 messages per second**
* Bandwidth at peak: 260,000 × 2 KB = 520 MB/s ≈ **4.2 Gbit/s** through the switch, spread over several data centres
* Transaction state writes: about 6 per transaction (create, debit pending, debited, credit pending, final, outbox) → 26,000 × 6 ≈ **156,000 writes per second** at peak
* Storage
    * Transaction records: 500 million × 1 KB = **500 GB per day** ≈ 183 TB per year
    * Message log: 500 million × 10 × 2 KB = 10 TB per day raw → ~2 TB per day compressed ≈ **730 TB per year**, about 7 PB over 10 years. That belongs in object storage, not in the transaction database
* Status checks: 1% × 500 million = 5 million pending transactions per day. With up to 3 checks each that is at most 15 million per day ≈ **175 per second**, small next to payments

The load is high but not extreme for a partitioned system. The hard part is that **every payment crosses three or four independent organisations**, and any of them can be slow, down, or silently succeed without replying.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Real-time payments network: high-level design",
  "nodes": [
    { "id": "payer", "type": "client", "label": "Payer App", "x": 0, "y": 3 },
    { "id": "ppsp", "type": "service", "label": "Payer PSP", "x": 2, "y": 3 },
    { "id": "switch", "type": "service", "label": "Central Switch", "x": 4, "y": 3 },
    { "id": "dir", "type": "cache", "label": "Handle Directory", "x": 4, "y": 1 },
    { "id": "risk", "type": "service", "label": "Risk & Limits", "x": 2, "y": 5 },
    { "id": "txn", "type": "sql", "label": "Transaction Store", "x": 4, "y": 5 },
    { "id": "epsp", "type": "service", "label": "Payee PSP", "x": 6, "y": 1 },
    { "id": "rem", "type": "external", "label": "Remitter Bank", "x": 7, "y": 3 },
    { "id": "ben", "type": "external", "label": "Beneficiary Bank", "x": 7, "y": 5 },
    { "id": "recon", "type": "worker", "label": "Settlement & Recon", "x": 6, "y": 7 }
  ],
  "edges": [
    { "from": "payer", "to": "ppsp", "label": "pay + PIN" },
    { "from": "ppsp", "to": "switch", "label": "pay request" },
    { "from": "switch", "to": "dir", "label": "handle → PSP" },
    { "from": "switch", "to": "epsp", "label": "resolve VPA" },
    { "from": "switch", "to": "risk" },
    { "from": "switch", "to": "txn", "label": "state" },
    { "from": "switch", "to": "rem", "label": "1. debit" },
    { "from": "switch", "to": "ben", "label": "2. credit" },
    { "from": "txn", "to": "recon" }
  ]
}
```

* The **payer PSP** runs (or backs) the payer's app, binds it to the device and phone number, issues the payer's VPA and sends payment requests. The circular makes it responsible for this first authentication factor (§3.4).
* The **central switch** is the one party everyone connects to: N connections instead of N² bilateral links. It resolves addresses, runs the transaction state machine, calls the banks and records every step.
* The **handle directory** maps the part after `@` to the issuing PSP. The **payee PSP** resolves the full address to an account and holder name.
* The **remitter bank** verifies the payer's UPI PIN (its job under §3.5) and debits the account. In our design the PIN is encrypted on the device so that neither PSP nor switch can read it. The **beneficiary bank** credits the payee.
* **Settlement & Recon** nets what banks owe each other per cycle and checks every bank's records against the switch's.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Service resolves a VPA before payment

A VPA such as `asha@okbank` has two parts. The **handle** (`okbank`) identifies the issuing PSP, and the **username** is meaningful only to that PSP. The switch therefore needs only a small, slowly changing table. It does not need a copy of every user's account:

```text
handle_directory:  handle → { psp_id, endpoint, status: ACTIVE | DEGRADED | DOWN }   (~hundreds of rows, cached in memory on every switch node)
mobile_mapper:     mobile number → default VPA                                   (central, used for "pay to mobile number")
at the payee PSP:  username → { account ref, bank IFSC, holder name, status }
```

Resolution is a synchronous call from the switch to the payee PSP: `ResolveAddress(vpa) → { name, ok }`. Account numbers stay with the PSP and the banks. The payer sees only the holder's name as recorded by the bank, and the circular requires that name to be shown before the payment is initiated (§2.13). For payments to a mobile number, the name must be fetched in real time, not from a local cache (§5.19). That is a deliberate consistency choice: a cached name could hide a reassigned phone number. The directory itself is cached aggressively, because a handle changes PSP perhaps once in years.

### Use case: Payer pushes a payment: debit, then credit

The **payer PSP generates the transaction id**, prefixed with its own code, so ids are globally unique without coordination ([unique ID generation](supp:unique-id-generation)). That one id is carried by every message, every retry and every bank posting, and it is what makes **exactly-once business semantics** possible over at-least-once messaging:

```sql
CREATE TABLE network_txn (
  txn_id        VARCHAR(35) PRIMARY KEY,   -- from the payer PSP: its code + a random suffix
  kind          VARCHAR(8)  NOT NULL,      -- PAY, COLLECT
  payer_vpa     VARCHAR(100) NOT NULL,
  payee_vpa     VARCHAR(100) NOT NULL,
  remitter_bank VARCHAR(11) NOT NULL,
  benef_bank    VARCHAR(11) NOT NULL,
  amount_paise  BIGINT      NOT NULL CHECK (amount_paise > 0),
  state         VARCHAR(20) NOT NULL,      -- see the state machine below
  debit_ref     VARCHAR(20),               -- bank references, for reconciliation
  credit_ref    VARCHAR(20),
  reversal_ref  VARCHAR(20),
  settle_cycle  INT,                       -- settlement cycle this transaction falls in
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL
);
```

The flow for a push payment:

1. The payer PSP sends `Pay(txn_id, payer_vpa, payee_vpa, amount, encrypted_pin)`. The switch inserts the row. A duplicate `txn_id` returns the existing state and is never processed twice. If the duplicate's payer, payee or amount differ from the stored row, reject it as an id collision instead.
2. The switch runs risk and limit checks and confirms that **both banks are healthy**. It is cheaper to decline before the debit than to debit and then reverse.
3. **Debit** the remitter bank. The bank verifies the PIN and debits the account, deduplicating on `(txn_id, DEBIT)`.
4. **Credit** the beneficiary bank, deduplicating on `(txn_id, CREDIT)`.
5. Write the final state and an outbox row in one transaction. The relay notifies both PSPs, and through them both apps ([outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)).

Debit comes first because only the remitter bank can verify the PIN and the balance, so the switch must handle "money left the payer but did not arrive". Each step ends OK, DECLINED or with **no answer**, and the third is the dangerous one:

```text
DEBIT_PENDING ─OK─► CREDIT_PENDING ─OK──────► SUCCESS
      │                   ├─DECLINED──► REVERSAL_PENDING ─► REVERSED
      │                   └─no answer─► DEEMED ─(status check / recon)─► SUCCESS | RET ─► REVERSED
      ├─DECLINED──► FAILED
      └─no answer─► REVERSAL_PENDING ─► REVERSED   (never credit after an unknown debit)
```

* **Unknown debit.** Ask the remitter for the status of `(txn_id, DEBIT)`. If that also fails, send a **reversal** keyed by the same id, meaning "undo this debit if you made it", and retry it until it is acknowledged. The bank must also refuse a debit that arrives *after* its reversal, or a delayed message could take money again.
* **Declined credit.** Reverse the debit. The payer gets the money back automatically.
* **Unknown credit.** Do **not** reverse automatically. The beneficiary may already have credited the payee, and reversing as well would create money. Mark the transaction *deemed*, check the beneficiary's status, and let reconciliation settle it. The circular uses the same vocabulary for transactions that need resolution: deemed (credit timeout) and debit reversal timeout (§32.3). If the beneficiary did not credit, it reports the transaction as a **return** (RET), the circular's term for a credit the beneficiary bank cannot process and returns to the remitter (§32.8), and only then is the debit reversed. Just as the remitter refuses a debit after its reversal, the beneficiary must refuse a credit for a `txn_id` it has already reported as returned. Otherwise a delayed credit could still land after the payer was refunded.

The simulation below shows those rules. Banks deduplicate on `(txn_id, leg)`, the switch asks for status before deciding, and an unknown credit is never reversed until the beneficiary has returned it:

```python
from enum import Enum


class Outcome(Enum):
    OK = "OK"
    DECLINED = "DECLINED"
    TIMEOUT = "TIMEOUT"          # no reply: the leg may or may not have happened


class Bank:
    """A bank's UPI adapter. Each (txn_id, leg) is applied at most once."""

    def __init__(self, balances):
        self.balances = dict(balances)
        self.applied = {}        # (txn_id, leg) -> Outcome
        self.down = False        # requests never arrive, status checks fail
        self.lose_replies = False  # requests are applied but replies are lost

    def handle(self, txn_id, leg, account, amount):
        if self.down:
            return Outcome.TIMEOUT
        key = (txn_id, leg)
        if key not in self.applied:                      # a retry gets the stored result
            self.applied[key] = self._apply(txn_id, leg, account, amount)
        return Outcome.TIMEOUT if self.lose_replies else self.applied[key]

    def status(self, txn_id, leg):
        if self.down:
            return Outcome.TIMEOUT
        return self.applied.get((txn_id, leg))           # None: never received

    def _apply(self, txn_id, leg, account, amount):
        if leg == "DEBIT":
            if (txn_id, "REVERSAL") in self.applied:     # a late debit after its reversal
                return Outcome.DECLINED
            if self.balances[account] < amount:
                return Outcome.DECLINED
            self.balances[account] -= amount
        elif leg == "CREDIT":
            if self.applied.get((txn_id, "RETURN")) is Outcome.OK:   # a late credit after RET
                return Outcome.DECLINED
            self.balances[account] += amount
        elif leg == "RETURN":                            # RET: "this credit will never be made"
            if self.applied.get((txn_id, "CREDIT")) is Outcome.OK:
                return Outcome.DECLINED                  # too late: the payee was credited
        elif leg == "REVERSAL":                          # "undo the debit if you made it"
            if self.applied.get((txn_id, "DEBIT")) is Outcome.OK:
                self.balances[account] += amount
        return Outcome.OK


class Switch:
    def __init__(self):
        self.state = {}                                  # txn_id -> state

    def pay(self, txn_id, remitter, payer, beneficiary, payee, amount):
        if txn_id in self.state:                         # duplicate request from a PSP
            return self.state[txn_id]
        self.state[txn_id] = "DEBIT_PENDING"
        debit = self._send(remitter, txn_id, "DEBIT", payer, amount)
        if debit is Outcome.DECLINED:
            return self._set(txn_id, "FAILED")
        if debit is Outcome.TIMEOUT:                     # unknown debit: undo it, never credit
            return self._reverse(txn_id, remitter, payer, amount)
        self.state[txn_id] = "CREDIT_PENDING"
        credit = self._send(beneficiary, txn_id, "CREDIT", payee, amount)
        if credit is Outcome.OK:
            return self._set(txn_id, "SUCCESS")
        if credit is Outcome.DECLINED:
            return self._reverse(txn_id, remitter, payer, amount)
        return self._set(txn_id, "DEEMED")               # unknown credit: never auto-reverse

    def resolve_deemed(self, txn_id, remitter, payer, beneficiary, amount):
        """Recon for a DEEMED txn: the beneficiary either reports the credit or returns it."""
        if self.state[txn_id] != "DEEMED":
            return self.state[txn_id]
        ret = self._send(beneficiary, txn_id, "RETURN", None, amount)
        if ret is Outcome.DECLINED:                      # it was credited after all
            return self._set(txn_id, "SUCCESS")
        if ret is Outcome.OK:                            # late credits now refused: safe to refund
            return self._reverse(txn_id, remitter, payer, amount)
        return self.state[txn_id]                        # still no answer: try again later

    def retry_reversal(self, txn_id, remitter, payer, amount):
        if self.state[txn_id] == "REVERSAL_PENDING":
            self._reverse(txn_id, remitter, payer, amount)
        return self.state[txn_id]

    def _reverse(self, txn_id, remitter, payer, amount):
        outcome = self._send(remitter, txn_id, "REVERSAL", payer, amount)
        return self._set(txn_id, "REVERSED" if outcome is Outcome.OK else "REVERSAL_PENDING")

    def _set(self, txn_id, state):
        self.state[txn_id] = state
        return state

    @staticmethod
    def _send(bank, txn_id, leg, account, amount):
        """Send one leg; after a timeout, ask for its status once."""
        outcome = bank.handle(txn_id, leg, account, amount)
        if outcome is Outcome.TIMEOUT:
            outcome = bank.status(txn_id, leg) or Outcome.TIMEOUT
        return outcome


if __name__ == "__main__":
    def setup():
        return Switch(), Bank({"alice": 1_000}), Bank({"bob": 0})

    sw, rem, ben = setup()                               # happy path, then a duplicate
    assert sw.pay("T1", rem, "alice", ben, "bob", 300) == "SUCCESS"
    assert sw.pay("T1", rem, "alice", ben, "bob", 300) == "SUCCESS"
    assert rem.balances["alice"] == 700 and ben.balances["bob"] == 300

    assert sw.pay("T2", rem, "alice", ben, "bob", 5_000) == "FAILED"   # insufficient funds
    assert rem.balances["alice"] == 700

    sw, rem, ben = setup()                               # debit applied, reply lost
    rem.lose_replies = True
    assert sw.pay("T3", rem, "alice", ben, "bob", 100) == "SUCCESS"
    assert rem.balances["alice"] == 900 and ben.balances["bob"] == 100

    sw, rem, ben = setup()                               # beneficiary bank is down
    ben.down = True
    assert sw.pay("T4", rem, "alice", ben, "bob", 100) == "DEEMED"
    assert rem.balances["alice"] == 900 and ben.balances["bob"] == 0   # left for status/recon
    ben.down = False
    assert sw.resolve_deemed("T4", rem, "alice", ben, 100) == "REVERSED"   # RET, then refund
    assert ben.handle("T4", "CREDIT", "bob", 100) is Outcome.DECLINED      # the delayed credit
    assert rem.balances["alice"] == 1_000 and ben.balances["bob"] == 0
    assert rem.balances["alice"] + ben.balances["bob"] == 1_000            # no money created

    sw, rem, ben = setup()                               # deemed, but the credit landed late
    ben.down = True
    assert sw.pay("T6", rem, "alice", ben, "bob", 100) == "DEEMED"
    ben.down = False
    ben.handle("T6", "CREDIT", "bob", 100)
    assert sw.resolve_deemed("T6", rem, "alice", ben, 100) == "SUCCESS"    # RET refused
    assert rem.balances["alice"] == 900 and ben.balances["bob"] == 100

    sw, rem, ben = setup()                               # remitter down: debit unknown
    rem.down = True
    assert sw.pay("T5", rem, "alice", ben, "bob", 100) == "REVERSAL_PENDING"
    rem.down = False
    rem.handle("T5", "DEBIT", "alice", 100)              # the delayed debit finally arrives
    assert sw.retry_reversal("T5", rem, "alice", 100) == "REVERSED"
    assert rem.balances["alice"] == 1_000 and ben.balances["bob"] == 0
    print("all UPI switch checks passed")
```

Each leg has a deadline. The circular sets the response times banks must meet: 15 seconds for debit and credit requests, 10 seconds for status checks and reversals (§12.1). Our 5-second p99 target means most answers arrive far sooner. The deadlines bound the worst case, after which the switch turns to status checks.

### Use case: Merchant sends a collect request

In a **collect** (pull) request the payee side starts. The payee PSP sends `Collect(txn_id, payee_vpa, payer_vpa, amount, expires_at)`, and the switch routes it to the payer's PSP and app. If the payer approves with their PIN, the flow continues as a push payment from step 3. A decline or expiry ends it without touching any bank.

Collect requests are a fraud vector: a fraudster sends a "request" and tells the victim that approving it will *receive* money. The circular prohibits collect for person-to-person payments (§2.16), so our design accepts collect only from verified merchant handles, with a short expiry and per-payee rate limits ([rate limiting](supp:rate-limiting)). Most merchant payments are pushes anyway: the payer scans a QR code holding the merchant's VPA and amount.

### Use case: PSP checks status, and the network reconciles and settles

**Status checks.** A payer PSP without a final answer calls `CheckStatus(txn_id)`. The switch answers from its store, querying the bank behind the scenes for *deemed* or *reversal-pending* transactions. The circular caps this traffic: checks start only after 60 seconds, at most 3 times, preferably within 2 hours (§12.8), so polling cannot become its own denial of service. The switch also **pushes** final states to both PSPs, so polling is only the fallback.

**Reconciliation.** The circular requires every member to reconcile UPI transactions daily, including deemed and timed-out ones (§30). In our design, the switch publishes a file per settlement cycle and bank, listing every `txn_id`, leg, amount and final state, and each bank matches it against its core banking postings:

| Switch says | Bank's books say | Action |
|---|---|---|
| SUCCESS | Debit and credit posted | Matched |
| DEEMED | Beneficiary credited | Mark SUCCESS and notify the payer |
| DEEMED | Beneficiary not credited | The beneficiary bank marks (`txn_id`, CREDIT) as returned (RET), so a late credit is refused; only then reverse the debit (keyed by `txn_id`) |
| REVERSAL_PENDING | Debit still standing | Retry the reversal (keyed by `txn_id`) |
| REVERSED | Debit still standing | Bank-side exception: raise a dispute |
| No record | Debit posted | Reverse it: the request never completed at the switch |

The circular says members that use the online dispute system should not post manual corrections on the transaction date. They should wait until T+1 and check the latest settlement reports first, so they do not credit or reverse twice (§32.9). Automated, idempotent corrections keyed by `txn_id` serve the same purpose.

**Settlement.** Customers' accounts change in real time, but banks do not pay each other per transaction. For each cycle, the switch computes every bank's **net** position, and banks settle those amounts through their central-bank accounts. The circular describes this as a multilateral net settlement batch posted to RTGS (the central bank's real-time gross settlement system), with ten cycles a day (§29, Annexure E). Netting turns hundreds of millions of payments into a few thousand transfers. The price is **settlement risk**: between cycles, banks owe each other money. The circular mentions **net debit cap** limits (§29). In our design, the switch tracks each bank's running net debit and declines new debits once it reaches its cap.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Real-time payments network: scaled design",
  "nodes": [
    { "id": "psps", "type": "client", "label": "PSPs (many)", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "Participant Gateways", "x": 1, "y": 3 },
    { "id": "switch", "type": "service", "label": "Switch Nodes (xN)", "x": 3, "y": 3 },
    { "id": "dir", "type": "cache", "label": "Directory Cache", "x": 3, "y": 1 },
    { "id": "risk", "type": "service", "label": "Risk Scoring", "x": 3, "y": 5 },
    { "id": "txn", "type": "sql", "label": "Txn Partitions (xN)", "x": 5, "y": 1 },
    { "id": "conn", "type": "service", "label": "Bank Connectors", "x": 5, "y": 3 },
    { "id": "health", "type": "monitor", "label": "Bank Health Monitor", "x": 5, "y": 5 },
    { "id": "banks", "type": "external", "label": "Member Banks", "x": 7, "y": 3 },
    { "id": "stream", "type": "stream", "label": "Event Stream", "x": 7, "y": 1 },
    { "id": "log", "type": "object-store", "label": "Message Archive", "x": 9, "y": 0 },
    { "id": "recon", "type": "worker", "label": "Recon & Settlement", "x": 9, "y": 2 },
    { "id": "fraud", "type": "analytics", "label": "Fraud Analytics", "x": 9, "y": 4 },
    { "id": "rtgs", "type": "external", "label": "RTGS (central bank)", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "psps", "to": "gw", "label": "mTLS, signed" },
    { "from": "gw", "to": "switch" },
    { "from": "switch", "to": "dir" },
    { "from": "switch", "to": "risk", "label": "inline score" },
    { "from": "switch", "to": "txn", "label": "hash(txn_id)" },
    { "from": "switch", "to": "conn" },
    { "from": "conn", "to": "banks", "label": "per-bank pools" },
    { "from": "conn", "to": "health", "label": "latency, errors" },
    { "from": "health", "to": "switch", "label": "bank status" },
    { "from": "txn", "to": "stream", "label": "outbox / CDC" },
    { "from": "stream", "to": "log" },
    { "from": "stream", "to": "recon" },
    { "from": "stream", "to": "fraud" },
    { "from": "recon", "to": "rtgs", "label": "net positions" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Throughput and the transaction store.** 156,000 state writes per second at peak is too much for one primary. Partition the transaction store by `hash(txn_id)` ([partitioning](supp:topics/partitioning-in-depth)). Every message carries the id, so a transaction's writes all land on one partition and none spans partitions. With 64 partitions, each takes about 156,000 / 64 ≈ 2,400 writes per second. Switch nodes are stateless: any node can resume any transaction from its row. Each partition replicates **synchronously** to a second data centre before a step is acknowledged, because an acknowledged debit must never be forgotten (RPO = 0, [replication modes](supp:topics/replication-in-depth#synchronous-asynchronous-and-semi-synchronous)).

**Slow or failing banks.** One slow core banking system must not exhaust the switch's threads or connections ([cascading failures](supp:resilience-patterns#how-cascading-failures-happen)):

* **Bank connectors** are asynchronous, with a separate connection pool and concurrency limit per bank ([bulkheads](supp:resilience-patterns#bulkheads)).
* A **health monitor** scores each bank by timeout and technical-decline rate. Past a threshold, a [circuit breaker](supp:resilience-patterns#circuit-breakers) marks the bank down, and new payments involving it are declined at once with a clear "bank unavailable" code, which beats a 15-second timeout followed by a reversal. Breakers re-probe with a trickle of traffic.
* Checking the beneficiary bank's health **before** the debit (step 2) avoids debit-then-reversal churn.
* If a payer's PSP is down, an app can use a **backup VPA** from another PSP. The circular allows this only for multi-bank apps, only while the primary PSP is unavailable, and moves the user back once it recovers (§4.5). The backup ID needs the user's consent (§4.6).

**Peak hours.** Plan capacity for the busiest second, not the daily average:

* **Prioritise** user-initiated payments. Status checks, balance enquiries and system-generated traffic go to lower-priority queues and are [shed](supp:resilience-patterns#load-shedding-and-graceful-degradation) first. The circular requires members to restrict non-user-initiated API calls at peak (§12.9.2) and caps calls such as balance enquiries per user per day (§12.8).
* Give each PSP a **rate limit**, so one participant's retry storm cannot crowd out the others ([distributed rate limiting](supp:rate-limiting#distributed-rate-limiting)).
* Pre-scale switch nodes and connector pools before the known daily peaks and festival days.

**Hot spots.** Transaction ids spread evenly, but **large banks** are hot on the connector side, since they appear in a large share of payments. Give them more connections and connector instances. The bank's own system is often the real limit.

**Fraud and limits.** A cheap inline score runs on every payment: velocity per payer and device, a new payee with a high amount, a recent SIM or device change, and accounts that receive from many unrelated payers ("mule" patterns). Its budget is tens of milliseconds, and if it is unavailable it fails open for low amounts only. Heavier models run on the event stream and feed block lists back. Limits are layered: the network caps amounts per transaction category, the remitter bank enforces each customer's daily amount and count limits, and apps may add their own, each checked atomically against a per-day counter.

**Multiple data centres.** Run the switch active-active in at least two data centres, with every partition homed in one and synchronously replicated to another ([multi-region](supp:multi-region-and-disaster-recovery#active-passive-vs-active-active-across-regions)). Participants connect to both. A transaction is always processed by its home partition's leader, so a failover can delay in-flight transactions (status checks resolve them) but cannot run one twice.

**Observability.** Watch success rate, technical declines per bank and PSP, p99 latency per leg, and the number and age of deemed and reversal-pending transactions. A rising deemed count is the earliest sign that a bank is in trouble ([observability](supp:observability)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not two-phase commit across the two banks?** Banks will not hold locks for a coordinator, and 2PC blocks when the coordinator fails. Debit, credit and compensating reversal is a saga ([sagas](supp:distributed-transactions-and-idempotency#sagas)).
* **Why does the payer PSP, not the switch, generate the transaction id?** The id exists before the first network call, so a PSP retrying after a timeout reuses it, and the switch deduplicates.
* **How would you add small offline payments?** Pre-fund an on-device balance from the account, spend it without a bank round trip, and sync and reconcile later. That trades bank authorisation for a capped loss.
* **Could the switch store balances itself?** No. Banks remain the ledgers of record. The switch stores transaction state and net positions only, which keeps it out of the custody business.
* **What if a bank misses its settlement obligation?** A settlement guarantee mechanism (the circular refers to one in §29) and net debit caps limit how much one bank's failure can spread to others.

### Common mistakes

* Reversing a debit as soon as the credit times out, which can pay the payee *and* refund the payer.
* Generating a new transaction id on retry, which is the network version of the classic double charge.
* Letting one slow bank consume shared threads and connections until the whole switch stalls.
* Settling every payment gross and in real time between banks, or ignoring the risk that builds up between net settlement cycles.
* Unlimited status polling that doubles load exactly when a bank is already struggling.
* Treating collect requests like pushes, without merchant-only rules, expiry and rate limits.

## Source(s) and further reading

* [NPCI: UPI Consolidated Circular, version 1.0 (18 September 2026)](https://www.npci.org.in/uploads/UPI_Consolidated_Circular_f9c023a0ef.pdf). The source for roles (§2–§4), the P2P collect prohibition (§2.16), API response times and usage limits (§12), peak hours (Annexure A), settlement cycles (§29, Annexure E), reconciliation (§30) and pending-transaction handling (§32)
* [Unified Payments Interface (Wikipedia)](https://en.wikipedia.org/wiki/Unified_Payments_Interface)
* [Immediate Payment Service (Wikipedia)](https://en.wikipedia.org/wiki/Immediate_Payment_Service)
* [Real-time gross settlement (Wikipedia)](https://en.wikipedia.org/wiki/Real-time_gross_settlement)
* [Design a Payment System](supp:problems/payment-system), [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency) and [Resilience patterns](supp:resilience-patterns)
