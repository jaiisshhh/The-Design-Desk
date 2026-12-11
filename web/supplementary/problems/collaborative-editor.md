# Design a Collaborative Document Editor (Google Docs)

*Several people open the same document and type at the same time. Each of them must see their own keystrokes instantly, see everyone else's within a fraction of a second, and end up with exactly the same text, even when two people edit the same sentence, or when someone edits on a plane and reconnects an hour later. The primer lists "Design Google Docs" among its [additional questions](#additional-system-design-interview-questions) and points to differential synchronization; here we work through the full design: concurrency control (OT vs CRDT), the operation log, presence, offline sync and how to scale persistent connections.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** creates a document and shares it with others as viewer or editor
* **Users** edit the same document concurrently; every edit appears locally at once and at other users within ~200 ms; all copies converge to the same content
* **User** sees who else is in the document and where their cursors and selections are (presence)
* **User** keeps editing while offline and the changes merge when the connection returns
* **User** browses version history and restores an earlier version
* **Service** never loses an acknowledged edit and is highly available

#### Out of scope

* Rich-text layout, tables, images and spreadsheets (we model a document as a sequence of characters with formatting attributes)
* Comments and suggestions mode, full-text search across documents
* Authentication details (assume a session token)

### Constraints and assumptions

#### State assumptions

* 10 million daily active users; **1 million concurrently open document sessions** at peak
* 10% of open sessions are actively typing at peak; clients batch keystrokes and send about **2 operation messages per second** while typing
* Most documents have 1–3 simultaneous editors; a few have hundreds of viewers
* An operation message averages ~100 bytes when stored (operation plus metadata)
* 1 billion documents with an average snapshot of 50 KB
* Average load over a day is about a quarter of peak

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Incoming operations at peak: 1,000,000 × 10% × 2 = **200,000 operations per second**
* Broadcast fan-out: with ~3 participants per active document, each operation goes to ~2 others → **~400,000 outgoing messages per second**, plus cursor updates of similar magnitude (throttled on the client)
* Operation log growth
    * Average rate: 200,000 / 4 = 50,000 operations per second
    * 50,000 × 86,400 = **4.32 billion operations per day**
    * × 100 bytes = **432 GB per day**, ≈ **158 TB per year** if never compacted
* Snapshots: 1 billion × 50 KB = **50 TB**
* Persistent connections: 1 million WebSockets; assuming ~50,000 connections per gateway server → **20 gateways** at peak, more for headroom

The raw write volume is moderate; the hard parts are **ordering and merging** concurrent edits, and keeping all participants of a document coordinated with low latency.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Collaborative editor: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Editor Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Docs API (REST)", "x": 2, "y": 1 },
    { "id": "gw", "type": "web", "label": "WebSocket Gateway", "x": 2, "y": 4 },
    { "id": "meta", "type": "sql", "label": "Docs & ACL DB", "x": 4, "y": 1 },
    { "id": "session", "type": "service", "label": "Doc Session Service", "x": 4, "y": 4 },
    { "id": "presence", "type": "cache", "label": "Presence Cache", "x": 4, "y": 6 },
    { "id": "oplog", "type": "nosql", "label": "Operation Log", "x": 6, "y": 3 },
    { "id": "snapw", "type": "worker", "label": "Snapshotter", "x": 8, "y": 3 },
    { "id": "snaps", "type": "object-store", "label": "Snapshots", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api", "label": "REST" },
    { "from": "lb", "to": "gw", "label": "WebSocket" },
    { "from": "api", "to": "meta" },
    { "from": "gw", "to": "session", "label": "ops, cursors" },
    { "from": "session", "to": "presence" },
    { "from": "session", "to": "oplog", "label": "append" },
    { "from": "oplog", "to": "snapw" },
    { "from": "snapw", "to": "snaps" },
    { "from": "snaps", "to": "session", "label": "load on open" }
  ]
}
```

* The **Docs API** handles ordinary requests: create, list, rename, share (writes ACLs to the **Docs & ACL DB**).
* Opening a document upgrades to a **WebSocket** ([real-time communication](supp:real-time-communication)) held by a **gateway**, which forwards messages to the **Doc Session Service**.
* Exactly **one session server owns each open document**. It loads the latest snapshot plus newer operations, orders all incoming operations, transforms them if needed, appends them to the **Operation Log**, and broadcasts them to the other participants.
* **Presence** (who is here, cursor positions) is ephemeral and kept in memory/cache, never in the operation log.
* A **Snapshotter** periodically folds operations into a full snapshot in the **object store**, so opening a document never replays its whole history.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Users edit the same document concurrently

Suppose the document is `"abc"`. Alice inserts `"X"` at position 1 while Bob deletes the character at position 1 (`"b"`). If each client simply applies the other's operation as received, Alice's `"aXbc"` loses her own `"X"` (Bob's delete removes position 1) and becomes `"abc"`, while Bob's `"ac"` becomes `"aXc"`. The copies have diverged. Two families of algorithms solve this.

**Operational Transformation (OT).** Before applying a concurrent operation, rewrite (*transform*) it against the operations it did not know about. With a central server this stays simple:

1. The server holds the authoritative document and a **revision number** that increases by one per accepted operation.
2. A client sends `(base_revision, op)`: "I made this change on top of revision 41". It keeps at most one operation in flight and buffers later local edits.
3. The server transforms `op` against every operation committed after revision 41, applies the result, stores it as revision 42 + n, acknowledges the sender and broadcasts the transformed operation.
4. Clients transform incoming operations against their own unacknowledged and buffered edits, so local text never jumps.

A minimal transform for character inserts and single-character deletes:

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class Insert:
    pos: int
    text: str


@dataclass(frozen=True)
class Delete:
    pos: int          # deletes one character


def transform(op, other, op_wins_tie):
    """Rewrite `op` so it can be applied after the concurrent `other`. None means no-op."""
    if isinstance(op, Insert) and isinstance(other, Insert):
        if op.pos < other.pos or (op.pos == other.pos and op_wins_tie):
            return op
        return Insert(op.pos + len(other.text), op.text)
    if isinstance(op, Insert):                       # other is Delete
        return op if op.pos <= other.pos else Insert(op.pos - 1, op.text)
    if isinstance(other, Insert):                    # op is Delete
        return Delete(op.pos + len(other.text)) if other.pos <= op.pos else op
    if op.pos == other.pos:                          # both delete the same character
        return None
    return op if op.pos < other.pos else Delete(op.pos - 1)


def apply(doc, op):
    if op is None:
        return doc
    if isinstance(op, Insert):
        return doc[:op.pos] + op.text + doc[op.pos:]
    return doc[:op.pos] + doc[op.pos + 1:]


# Alice and Bob edit "abc" concurrently; both orders converge.
alice, bob = Insert(1, "X"), Delete(1)
assert apply(apply("abc", alice), transform(bob, alice, False)) == "aXc"
assert apply(apply("abc", bob), transform(alice, bob, True)) == "aXc"
```

The tie-break (for two inserts at the same position) must be deterministic, for example by client id. Real editors also transform ranges, formatting and cursor positions, and compose consecutive operations to keep messages small.

**CRDTs.** A sequence CRDT gives every character a globally unique, immutable identifier (for example `(client_id, counter)`) and inserts relative to identifiers instead of integer positions. Deleted characters become tombstones. Merging is commutative and idempotent, so replicas converge whatever order they receive operations in, with **no central transformation** ([CRDTs](supp:conflict-resolution#crdts)). Libraries such as Yjs and Automerge implement this.

| | OT (central server) | Sequence CRDT |
|---|---|---|
| Needs a single ordering authority | Yes, per document | No |
| Offline and peer-to-peer | Possible but long divergence is expensive to transform | Natural |
| Metadata overhead | Small (positions) | Identifier per character, tombstones; needs compaction |
| Implementation risk | Transform functions are notoriously easy to get wrong | Library does the heavy lifting; rich-text semantics are still subtle |
| Server role | Orders, transforms, persists | Relays and persists; can be stateless about content |

**Our choice:** a central session server per document with OT-style ordering keeps the server authoritative (easy access control, a single revision number for history). A CRDT is a strong alternative, especially if offline editing is a primary feature; say that the server architecture below works for both, since the server still sequences and persists updates.

Data model:

```sql
CREATE TABLE documents (
  doc_id        UUID PRIMARY KEY,
  owner_id      BIGINT NOT NULL,
  title         VARCHAR(300),
  head_revision BIGINT NOT NULL DEFAULT 0,
  snapshot_rev  BIGINT NOT NULL DEFAULT 0,
  snapshot_path VARCHAR(255),                 -- object store key: docs/{doc_id}/{rev}.snap
  updated_at    TIMESTAMPTZ NOT NULL
);

CREATE TABLE doc_acl (
  doc_id       UUID   NOT NULL,
  principal_id BIGINT NOT NULL,
  role         VARCHAR(10) NOT NULL,          -- viewer, commenter, editor, owner
  PRIMARY KEY (doc_id, principal_id)
);

-- Operation log, partitioned by doc_id and clustered by revision
CREATE TABLE operations (
  doc_id     UUID   NOT NULL,
  revision   BIGINT NOT NULL,
  client_id  VARCHAR(40) NOT NULL,
  client_seq BIGINT NOT NULL,
  user_id    BIGINT NOT NULL,
  op         BYTEA  NOT NULL,                 -- encoded operation list
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (doc_id, revision),
  UNIQUE (doc_id, client_id, client_seq)      -- makes client retries idempotent
);
```

WebSocket messages:

```
→ { "type": "op", "doc": "d1", "base_rev": 41, "client_id": "c7", "seq": 12, "ops": [{ "ins": [5, "hi"] }] }
← { "type": "ack", "seq": 12, "rev": 42 }
← { "type": "remote_op", "rev": 43, "user": "u2", "ops": [{ "del": [9, 1] }] }
→ { "type": "presence", "cursor": { "anchor": 120, "head": 125 } }
```

The primary key `(doc_id, revision)` is also a safety net: if two servers ever both believed they owned a document, only one could write revision 42.

### Use case: User sees other users' presence

Presence is high-frequency and disposable, so it never touches durable storage.

* Each client sends cursor/selection updates, throttled to a few per second, and a heartbeat.
* The session server keeps `doc_id → {user, color, cursor, last_seen}` in memory and broadcasts changes to participants. A copy with a short TTL in a shared [cache](#cache) answers "who is viewing?" for the document list page.
* A user disappears when their heartbeat stops for ~30 s or their socket closes.
* Cursor positions are integer offsets, so clients transform them through incoming operations exactly like edits; otherwise a remote cursor would drift when text is inserted above it.

### Use case: User edits offline and syncs later

* The client stores the last synced revision, the snapshot and **pending operations** in local storage (IndexedDB in a browser), each with `(client_id, seq)`.
* On reconnect it sends `base_rev` and its pending operations in order. The server transforms them against everything committed since `base_rev` and appends them. A retry after a dropped acknowledgement is detected by the unique `(doc_id, client_id, client_seq)` and simply re-acknowledged ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)).
* If the gap is huge (thousands of remote operations), transforming is expensive and results can surprise the user. The client instead downloads the latest snapshot and rebases its pending edits locally, or, beyond a limit, saves its version as a separate copy and asks the user. With a CRDT, the client and server exchange "what have you seen?" summaries (version vectors) and send only missing updates.

### Use case: User browses version history and restores a version

* Every operation has a revision, user and timestamp, so any revision can be rebuilt as *nearest snapshot + subsequent operations*.
* The Snapshotter writes a snapshot every ~1,000 operations or after the document goes idle, updates `snapshot_rev`, and groups operations into user-visible versions (for example per author per 10 minutes).
* **Restore** does not rewrite history: it computes the difference between the current text and the old version and commits it as a new operation, so collaborators who are online receive it normally.
* After the retention period for fine-grained history, old operations are deleted or moved to cold storage, keeping only the coarse snapshots.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Collaborative editor: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Editor Clients", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (app bundle)", "x": 1, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Docs API", "x": 2, "y": 1 },
    { "id": "gw", "type": "web", "label": "Gateways (xN)", "x": 2, "y": 3 },
    { "id": "own", "type": "service", "label": "Doc Ownership (etcd)", "x": 3, "y": 6 },
    { "id": "meta", "type": "sql", "label": "Docs/ACL + Replicas", "x": 4, "y": 0 },
    { "id": "session", "type": "service", "label": "Session Servers (xN)", "x": 4, "y": 3 },
    { "id": "fanout", "type": "stream", "label": "Viewer Fan-out", "x": 4, "y": 5 },
    { "id": "oplog", "type": "nosql", "label": "Op Log (by doc_id)", "x": 6, "y": 2 },
    { "id": "presence", "type": "cache", "label": "Presence Cache", "x": 6, "y": 6 },
    { "id": "snapw", "type": "worker", "label": "Snapshot/Compaction", "x": 8, "y": 2 },
    { "id": "snaps", "type": "object-store", "label": "Snapshots", "x": 8, "y": 4 },
    { "id": "search", "type": "search", "label": "Doc Search Index", "x": 8, "y": 0 }
  ],
  "edges": [
    { "from": "client", "to": "cdn" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "lb", "to": "gw" },
    { "from": "api", "to": "meta" },
    { "from": "gw", "to": "session", "label": "route by doc" },
    { "from": "own", "to": "gw", "label": "owner lookup" },
    { "from": "session", "to": "fanout" },
    { "from": "fanout", "to": "gw", "label": "viewer ops" },
    { "from": "session", "to": "oplog" },
    { "from": "session", "to": "presence" },
    { "from": "oplog", "to": "snapw" },
    { "from": "snapw", "to": "snaps" },
    { "from": "snapw", "to": "search" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Routing every document to one owner.** All participants of a document must reach the same session server. Map `doc_id` to a session server with [consistent hashing](supp:consistent-hashing), and record ownership as a **lease** in a coordination service such as etcd or ZooKeeper ([leader election](supp:consensus-and-quorums#leader-election)). Gateways look up the owner (and cache it). When a session server dies, its leases expire; the next server loads snapshot + tail of the log and becomes owner. Clients reconnect and resend unacknowledged operations, which the unique `(client_id, seq)` makes harmless. The `(doc_id, revision)` primary key fences out a stale former owner: an append of a revision number that already exists fails, and the server that hit the conflict must drop its in-memory state and reload.

**Persistent connections.** One million WebSockets need ~20+ gateways; they are stateless apart from the sockets, so scale them [horizontally](#horizontal-scaling). On deploys, drain connections gradually; after an outage, clients reconnect with exponential backoff and jitter to avoid a reconnect storm ([resilience patterns](supp:resilience-patterns)).

**Operation log write volume.** 432 GB per day of small appends keyed by document suits a [wide-column store](#wide-column-store) or a [sharded](#sharding) relational database partitioned by `doc_id`, clustered by revision. Session servers batch appends (for example every 50 ms) to cut per-request overhead; they acknowledge and broadcast an operation only after its batch is durable, so no participant ever sees a revision that a crash could erase, and the 50 ms still fits the latency budget. Compaction into snapshots plus a history retention policy keeps the 158 TB/year from accumulating.

**Hot documents.** A company-wide document opened by 5,000 people would overwhelm one session server's broadcast loop. Separate **editors** from **viewers**: editors talk to the owner, while viewers receive committed operations through a pub/sub **fan-out** tier that the gateways subscribe to. Cap the number of simultaneous editors per document and degrade gracefully (read-only mode with a notice) beyond it.

**Opening a document fast.** Load the snapshot from the [object store](supp:blob-and-object-storage) (with an in-memory cache on the session server for recently active documents) and replay at most ~1,000 operations. Serve the editor's JavaScript from a [CDN](#content-delivery-network).

**Metadata and ACLs.** Reads of document lists and permissions dominate the Docs API: serve them from [read replicas](#master-slave-replication) and cache ACLs on session servers with short TTLs, re-checking on every new connection. Revoking access closes the user's sockets for that document.

**Multiple regions.** With a single owner per document, a far-away collaborator pays a cross-region round trip (~100–200 ms) for acknowledgements, but local echo hides it while typing. Place the owner in the region of the first editor or of most participants, and move it when the session is idle. Fully active-active editing across regions is where CRDTs shine, because no single region has to order operations ([multi-region](supp:multi-region-and-disaster-recovery)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not lock paragraphs instead?** Locks make users wait and fail badly with offline editing; fine-grained merging gives a better experience, although some tools lock objects such as table cells.
* **How do you guarantee an edit is not lost?** It is acknowledged only after it is appended durably to the replicated operation log; until then the client keeps it pending and resends it.
* **How does undo work with collaborators?** Undo is per user: invert the user's own last operation and transform it against everything committed since, then submit it as a new operation.
* **What about differential synchronization?** Clients and server repeatedly exchange diffs of their copies; it is simple and robust but sends more data and handles fine-grained concurrency less precisely than OT or CRDTs.
* **How do you search across documents?** Index snapshots asynchronously in a search engine; search results lag edits by a few seconds, which is acceptable.
* **How do you migrate a live document between servers?** Mark it read-only for a moment, flush the log, transfer the lease, and let clients reconnect to the new owner.

### Common mistakes

* Using last-write-wins on the whole document, which loses one user's edits.
* Sending full document contents on every keystroke instead of operations.
* Storing cursor and presence updates in the durable log.
* Letting every server handle any document without a single ordering point (for OT), producing divergent copies.
* Replaying the entire history on open instead of using snapshots.
* Ignoring duplicate submissions after reconnects.

## Source(s) and further reading

* [Operational transformation](https://en.wikipedia.org/wiki/Operational_transformation)
* [Conflict-free replicated data type](https://en.wikipedia.org/wiki/Conflict-free_replicated_data_type) and [crdt.tech](https://crdt.tech/)
* [Differential synchronization (Neil Fraser)](https://neil.fraser.name/writing/sync/) — linked from the primer
* [Yjs documentation](https://docs.yjs.dev/) and [Automerge](https://automerge.org/)
* [Local-first software (Ink & Switch)](https://www.inkandswitch.com/essay/local-first/)
* [Conflict resolution: clocks, versions and CRDTs](supp:conflict-resolution) and [Real-time communication](supp:real-time-communication)
