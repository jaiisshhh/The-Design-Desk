# Design a File Sync Service (Dropbox / Google Drive)

*A file sync service keeps a folder identical across a person's laptop, phone and the web, and across everyone that folder is shared with. Users expect three things: edits show up everywhere within seconds, nothing is ever lost (even when two devices edit the same file offline), and syncing a small change to a large file does not re-upload the whole file. The design splits files into content-addressed blocks, keeps an ordered change journal per folder, and pushes "something changed" signals to connected devices so they can pull exactly what is new. The primer lists this question among its [additional questions](#additional-system-design-interview-questions).*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** adds or edits a file on one device, and the change appears on all of their other devices
* **User** shares a folder; changes by any member reach every member's devices
* **Service** uploads and downloads only the parts of a file that changed
* **Service** stores identical content once (deduplication)
* **Service** detects concurrent edits of the same file and keeps both versions rather than losing one
* **User** views a file's version history and restores an older version
* **Service** is highly durable (no data loss) and highly available

#### Out of scope

* Real-time collaborative editing inside a document (Google Docs style)
* Full-text search over file contents
* Fine-grained permissions beyond "members of a shared folder can read and write"
* Previews and thumbnails

### Constraints and assumptions

#### State assumptions

* 500 million registered users, 50 million daily active users (DAU)
* Each DAU has 2 devices and changes 20 files per day
* Average file size 500 KB; files are split into blocks of up to 4 MB, so most files are a single block
* Thanks to block-level sync, an average change uploads 200 KB of new data
* Each change is downloaded by 2 other devices on average (the user's other device or collaborators)
* 30% of devices are connected at the daily peak
* Peak traffic is 3× the average
* Durability matters more than latency; a few seconds of sync delay is fine

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* File changes: 50 million × 20 = **1 billion changes per day**
    * 1 billion / 86,400 s ≈ **11,600 commits per second**, ~35,000 at peak
* Upload volume: 1 billion × 200 KB = 2 × 10¹⁴ bytes = **200 TB per day**
    * 200 TB / 86,400 s ≈ 2.3 GB/s ≈ 18.5 Gbps of ingress on average
* Download volume: 2 × 200 TB = **400 TB per day** ≈ 4.6 GB/s ≈ 37 Gbps of egress
* New block storage: 200 TB × 365 ≈ **73 PB per year**, before deduplication savings (workload-dependent; we do not count on them) and before replication
* Metadata: one revision plus one journal row per change, ~500 bytes → 1 billion × 500 bytes = **500 GB per day**, ~180 TB per year
* Change notifications: 1 billion × 2 devices = 2 billion per day ≈ 23,000 per second
* Connected devices: 50 million × 2 × 30% = **30 million** open long-poll connections at peak

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 billion per day ≈ 11,600 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "File sync: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Sync Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "meta", "type": "service", "label": "Metadata Service", "x": 3, "y": 2 },
    { "id": "block", "type": "service", "label": "Block Service", "x": 3, "y": 5 },
    { "id": "db", "type": "sql", "label": "Metadata DB", "x": 5, "y": 2 },
    { "id": "obj", "type": "object-store", "label": "Block Store", "x": 5, "y": 5 },
    { "id": "events", "type": "queue", "label": "Change Events", "x": 5, "y": 0 },
    { "id": "notif", "type": "service", "label": "Notification Service", "x": 3, "y": 0 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "meta", "label": "commit / list" },
    { "from": "lb", "to": "block", "label": "put / get blocks" },
    { "from": "meta", "to": "db" },
    { "from": "block", "to": "obj" },
    { "from": "meta", "to": "events", "label": "journal entry" },
    { "from": "events", "to": "notif" },
    { "from": "notif", "to": "client", "label": "long poll" }
  ]
}
```

* The **sync client** watches the local folder, splits changed files into blocks, and hashes each block with SHA-256. A block's hash is its name: identical content always has the same name.
* The **Block Service** stores and serves blocks in an **object store**, keyed by hash ([blob and object storage](supp:blob-and-object-storage)).
* The **Metadata Service** owns the namespace tree (folders, files, revisions, which blocks make up each revision) and a per-namespace **journal** of changes, in a relational database where commits need transactions.
* After a commit, a **change event** wakes the **Notification Service**, which answers the long-poll requests of devices subscribed to that namespace. Devices then pull the changes.

Separating metadata from bytes is the key idea: metadata is small, transactional and hot; blocks are big, immutable and cheap to cache or replicate.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User adds or edits a file

The client turns a file into an ordered list of block hashes, asks the server which blocks it does not already have, uploads only those, then **commits** the new revision:

```python
import hashlib

BLOCK_SIZE = 4 * 1024 * 1024   # 4 MiB


def split_into_blocks(path: str) -> list[str]:
    """Return the ordered SHA-256 hashes of the file's blocks; cache the bytes locally."""
    hashes = []
    with open(path, "rb") as f:
        while block := f.read(BLOCK_SIZE):
            digest = hashlib.sha256(block).hexdigest()
            local_blocks.put(digest, block)
            hashes.append(digest)
    return hashes


def upload_file(namespace_id: int, path: str, parent_rev: int | None) -> dict:
    hashes = split_into_blocks(path)
    missing = api.blocks_missing(hashes)              # POST /v1/blocks/check
    for h in missing:
        api.put_block(h, local_blocks.get(h))         # PUT /v1/blocks/{sha256}
    return api.commit(namespace_id, path, hashes, parent_rev)   # POST /v1/commit
```

* **Delta sync.** Overwriting a few bytes in the middle of a 40 MB file (an edit that does not change its length) changes one 4 MB block, so one block is uploaded, not ten. Insertions are harder; see content-defined chunking below. The server verifies every uploaded block by recomputing its hash, so a corrupted or malicious upload cannot claim someone else's hash.
* **Deduplication.** If a block is already stored, `blocks_missing` omits it and nothing is uploaded ([deduplication and chunking](supp:blob-and-object-storage#deduplication-and-chunking)). Across users this needs care; see point 7 in Step 4.
* **Content-defined chunking.** Fixed 4 MB blocks have a weakness: inserting one byte at the start of a file shifts every block boundary, so every hash changes. Content-defined chunking chooses boundaries where a rolling hash of the last few dozen bytes matches a pattern (for example, its low 22 bits are zero, giving ~4 MiB average chunks), so boundaries move with the content and an insertion only changes the chunk it lands in. It is the same rolling-hash idea that powers [rsync](https://rsync.samba.org/tech_report/).

The metadata schema (one **namespace** is a user's root folder or one shared folder):

```sql
CREATE TABLE namespaces (
    namespace_id    BIGINT PRIMARY KEY,
    owner_id        BIGINT NOT NULL,
    latest_journal  BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE files (
    namespace_id  BIGINT        NOT NULL,
    path          VARCHAR(1024) NOT NULL,     -- normalized (Unicode, case-folding rules)
    file_id       BIGINT        NOT NULL,
    head_rev      BIGINT        NOT NULL,
    is_deleted    BOOLEAN       NOT NULL DEFAULT FALSE,
    PRIMARY KEY (namespace_id, path)
);

CREATE TABLE file_revisions (
    file_id     BIGINT    NOT NULL,
    rev         BIGINT    NOT NULL,
    size_bytes  BIGINT    NOT NULL,
    block_list  TEXT      NOT NULL,           -- ordered SHA-256 hashes
    device_id   BIGINT    NOT NULL,
    created_at  TIMESTAMP NOT NULL,
    PRIMARY KEY (file_id, rev)
);

CREATE TABLE journal (
    namespace_id  BIGINT        NOT NULL,
    journal_id    BIGINT        NOT NULL,     -- 1, 2, 3 ... per namespace
    path          VARCHAR(1024) NOT NULL,
    prev_path     VARCHAR(1024),              -- source path, for moves only
    file_id       BIGINT        NOT NULL,
    rev           BIGINT        NOT NULL,
    op            VARCHAR(8)    NOT NULL,     -- add | edit | delete | move
    PRIMARY KEY (namespace_id, journal_id)
);
```

The block index lives in a separate key-value store: `block:{sha256} → {size, object_key, ref_count}`.

Before committing, the service checks that every hash in the block list exists in the block index **and that this user is entitled to reference it** (see point 7 in Step 4: knowing a hash is not enough); otherwise it answers "need blocks" and the client uploads them. The commit itself is a single transaction on the namespace's shard (PostgreSQL syntax):

```sql
BEGIN;
-- Optimistic concurrency: only succeeds if nobody committed since the client's base revision.
UPDATE files SET head_rev = :parent_rev + 1
 WHERE namespace_id = :ns AND path = :path AND head_rev = :parent_rev;
-- 0 rows updated => ROLLBACK and return 409 Conflict with the current head revision.
INSERT INTO file_revisions (file_id, rev, size_bytes, block_list, device_id, created_at)
VALUES (:file_id, :parent_rev + 1, :size, :blocks, :device, now());
UPDATE namespaces SET latest_journal = latest_journal + 1
 WHERE namespace_id = :ns
 RETURNING latest_journal;                       -- row lock serializes commits per namespace
INSERT INTO journal (namespace_id, journal_id, path, file_id, rev, op)
VALUES (:ns, :latest_journal, :path, :file_id, :parent_rev + 1, 'edit');
COMMIT;
```

New files use `INSERT` and treat a unique-key violation on `(namespace_id, path)` as the same conflict. After commit, the service publishes `namespace :ns changed at journal :latest_journal`.

### Use case: Other devices sync the change

Each device stores, per namespace, a **cursor**: the last `journal_id` it applied. Syncing is "give me everything after my cursor":

```text
GET /v1/namespaces/{ns}/changes?cursor=8812&limit=1000
{"entries": [{"journal_id": 8813, "path": "/plans/q1.xlsx", "rev": 9, "op": "edit",
              "blocks": ["3f9a…", "c41e…"]}],
 "cursor": 8813, "has_more": false}
```

```python
def sync_namespace(namespace_id: int) -> None:
    cursor = local_db.get_cursor(namespace_id)
    while True:
        if not notifier.long_poll(namespace_id, cursor, timeout_s=60):
            continue                                  # timed out with no changes; poll again
        has_more = True
        while has_more:
            page = api.list_changes(namespace_id, cursor, limit=1000)
            for entry in page.entries:
                apply_entry(entry)                    # fetch missing blocks, write, rename
            cursor, has_more = page.cursor, page.has_more
            local_db.set_cursor(namespace_id, cursor) # advance only after applying
```

* **Long polling** suits this well: the notification carries no data, only "you are behind", so it is tiny and can be sent over plain HTTP ([real-time communication](supp:real-time-communication)). If a notification is lost, the next poll still finds the gap because the cursor is behind.
* `apply_entry` downloads only blocks it does not have locally, verifies each hash, assembles the file in a temporary location and atomically renames it into place, so a half-written file is never visible.
* Because the journal is ordered per namespace, every device applies changes in the same order — a move followed by an edit never becomes an edit of a file that does not exist yet.
* A new device starts with cursor 0 (or a snapshot plus the cursor at snapshot time) and fetches blocks lazily.

### Use case: Two devices edit the same file concurrently

Laptop and phone both start from revision 7 while offline. The laptop reconnects first and commits revision 8. The phone's commit says `parent_rev = 7`, the `UPDATE ... WHERE head_rev = 7` touches zero rows, and the server returns **409 Conflict**.

The service cannot merge arbitrary binary files, so the client **keeps both**: it renames its version to `q1 (conflicted copy from Phone 2026-12-11).xlsx`, commits that as a new file, then downloads revision 8 under the original name. No edit is lost, and the user decides how to merge. This is the "keep all versions and let the user resolve" strategy from [conflict resolution](supp:conflict-resolution); last-writer-wins would silently drop one person's work.

**Version history** comes for free: every commit adds a `file_revisions` row and old blocks stay in the block store. Restoring revision 5 is just a new commit whose block list equals revision 5's. Deleted files and old revisions are kept for a retention period (say 30 days) and then become eligible for garbage collection.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "File sync: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Sync Clients", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "meta", "type": "service", "label": "Metadata API", "x": 3, "y": 2 },
    { "id": "mcache", "type": "cache", "label": "Metadata Cache", "x": 3, "y": 0 },
    { "id": "db", "type": "sql", "label": "Metadata DB (shards)", "x": 5, "y": 1 },
    { "id": "block", "type": "service", "label": "Block Service", "x": 3, "y": 5 },
    { "id": "bidx", "type": "nosql", "label": "Block Index", "x": 5, "y": 4 },
    { "id": "obj", "type": "object-store", "label": "Block Store (hot)", "x": 5, "y": 6 },
    { "id": "cold", "type": "object-store", "label": "Cold Tier", "x": 7, "y": 7 },
    { "id": "stream", "type": "stream", "label": "Journal Event Stream", "x": 7, "y": 1 },
    { "id": "notif", "type": "service", "label": "Notification Servers", "x": 9, "y": 3 },
    { "id": "gc", "type": "worker", "label": "GC & Tiering Workers", "x": 7, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "meta" },
    { "from": "lb", "to": "block" },
    { "from": "meta", "to": "mcache" },
    { "from": "meta", "to": "db", "label": "commit" },
    { "from": "meta", "to": "stream", "label": "changed" },
    { "from": "stream", "to": "notif" },
    { "from": "notif", "to": "client", "label": "long-poll reply" },
    { "from": "block", "to": "bidx", "label": "has hash?" },
    { "from": "block", "to": "obj" },
    { "from": "gc", "to": "bidx", "label": "ref counts" },
    { "from": "gc", "to": "obj", "label": "sweep" },
    { "from": "gc", "to": "cold", "label": "tier" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, profile, fix the worst bottleneck, repeat.

**1. Metadata database.** ~35,000 commits per second at peak, plus list and history reads, is beyond one primary. [Shard](#sharding) by `namespace_id`: a namespace's files and journal live on one shard, so a commit stays a single-shard transaction and the journal stays totally ordered without distributed coordination. Add [read replicas](#master-slave-replication) and a [cache](#cache-aside) for listings. A huge team folder can become a hot shard; move it to a dedicated shard, and rate-limit runaway clients. The row lock on `namespaces.latest_journal` caps commits per namespace — acceptable because one namespace rarely sees more than a few commits per second.

**2. Block upload and download bandwidth (18.5 Gbps in, 37 Gbps out).** The Block Service is stateless and scales horizontally; it can also hand clients pre-signed URLs to talk to the object store directly. Clients compress blocks, upload several in parallel, resume after interruptions (blocks are independent), and can fetch blocks from another device on the same LAN. Shared-link downloads of popular files can go through a [CDN](#content-delivery-network).

**3. Block index lookups.** Every commit checks every hash. Keep the index in a sharded [key-value store](#key-value-store) keyed by hash (hashes are uniformly distributed, so shards balance naturally). A [Bloom filter](supp:probabilistic-data-structures) in front answers "definitely not stored" for brand-new blocks without touching the index.

**4. 30 million connected devices.** Notification servers hold long-poll connections and a map of `namespace → waiting connections`; they consume the journal event stream ([event-driven architecture](supp:event-driven-architecture)) and complete the matching requests. Notifications carry no data, so they are cheap, and a lost one is harmless. Clients reconnect with jitter after a server restart ([resilience patterns](supp:resilience-patterns)).

**5. Garbage collection.** A block can be deleted only when no revision within the retention window references it — including uploads that are not yet committed. Use reference counts updated asynchronously from commit events, plus a periodic mark-and-sweep to correct drift, and a grace period (for example 7 days) before deleting unreferenced blocks. A grace period alone still has a race: `blocks_missing` tells a client that an old unreferenced block exists, and GC deletes it a moment before the client's commit lands. So GC first marks a block *condemned* (from then on `blocks_missing` reports it as missing), waits longer than any upload-to-commit window, re-checks that nothing references it, and only then deletes it; the commit-time existence check rejects any block list that names a condemned or deleted block. Deleting a block that is still referenced is unrecoverable data loss, so GC errs heavily on the side of keeping data.

**6. Storage cost and durability.** Move blocks that have not been read for months to a colder storage class ([storage classes and lifecycle](supp:blob-and-object-storage#storage-classes-and-lifecycle)). Object stores achieve durability through replication or erasure coding across failure domains; the metadata database needs backups and point-in-time recovery, because losing the block lists makes the blocks meaningless ([multi-region and disaster recovery](supp:multi-region-and-disaster-recovery)).

**7. Cross-user deduplication leaks information.** If uploading a file completes instantly, a user learns that someone else already stored that exact file. Worse, if the server accepted a commit naming *any* existing hash, anyone who learned a file's block hashes could add that file to their own account and download it — a hash must never work as an access token. So the server only lets a commit reference blocks the user uploaded, already has access to, or proves it holds (for example by returning a hash of the block's bytes combined with a server-chosen random nonce, which needs the data itself, not just its hash). For sensitive deployments, deduplicate only within a user or team, or require the client to upload (or prove possession of) the data anyway. Encrypting blocks with per-user keys also prevents cross-user deduplication; that is the trade-off for privacy.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How do you sync a phone with limited storage?** Sync metadata for everything but download blocks only when a file is opened (placeholder or "online-only" files).
* **What happens if a client crashes mid-upload?** Uploaded blocks are kept (unreferenced, within the GC grace period); the retry skips them via `blocks_missing` and commits once.
* **How would you support renames and moves efficiently?** They are metadata-only journal entries (`op = move`); no blocks are re-uploaded. But this schema keys files by full path, so moving a folder rewrites one row per file inside it. At scale, key files and folders by id with a parent pointer, so moving a folder updates one row.
* **How do you keep a shared folder consistent when a member loses access?** Mounting and unmounting a shared namespace is journaled in the member's own root namespace; their devices receive the change, stop syncing the shared namespace and, by policy, remove the local copy. The server stops serving that namespace's journal and blocks to them immediately.
* **Why not use operational transforms or CRDTs to merge conflicts?** They need to understand the file format; for arbitrary binary files, conflicted copies are the safe default ([conflict resolution](supp:conflict-resolution)).

### Common mistakes

* Uploading whole files on every change instead of chunking.
* Storing file contents in the metadata database.
* Using last-writer-wins and silently discarding a concurrent edit.
* Pushing file contents through the notification channel instead of a "you are behind" signal plus pull.
* Forgetting garbage collection, or collecting blocks that an in-flight upload is about to reference.
* Letting a commit reference any existing hash, which turns a leaked hash into access to someone else's file.
* Ignoring the namespace journal: without an ordered change log, devices cannot reliably catch up.

## Source(s) and further reading

* [The rsync algorithm (technical report)](https://rsync.samba.org/tech_report/)
* [Rolling hash](https://en.wikipedia.org/wiki/Rolling_hash) and [Rabin fingerprint](https://en.wikipedia.org/wiki/Rabin_fingerprint)
* [How we've scaled Dropbox](https://www.youtube.com/watch?v=PE4gwstWhmc) — linked from the primer
* [Dropbox Tech Blog](https://dropbox.tech/) — linked from the primer
* [Blob and object storage](supp:blob-and-object-storage) and [Conflict resolution](supp:conflict-resolution)
