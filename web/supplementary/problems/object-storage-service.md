# Design an Object Storage Service (S3)

*An object store keeps objects of any size in buckets behind a simple HTTP API: `PUT` a key, `GET` it, `DELETE` it, list keys by prefix. Users expect it never to lose data, to show their own writes immediately, and to scale to hundreds of petabytes. [Blob and Object Storage](supp:blob-and-object-storage) explains how to *use* such a store and lists the durability tools; this problem designs the service itself. Nothing here describes Amazon's internal implementation beyond what its public documentation states.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** creates a bucket, then puts, gets and deletes objects by key
* **User** uploads a large object in parts, in parallel, and resumes after failures (multipart upload)
* **User** lists the keys in a bucket by prefix, with a delimiter to browse "folders", page by page
* **User** reads their own writes immediately: a `GET` or `LIST` after a successful `PUT` or `DELETE` sees the change (strong read-after-write consistency)
* **Service** stores objects durably (target: lose no more than about one object in 10¹¹ per year) and survives the loss of a whole availability zone
* **Service** repairs lost redundancy automatically and reclaims the space of deleted data

#### Out of scope

* Authentication and access policies in depth (assume a signed request and an IAM check)
* Versioning, object lock, lifecycle tiers and cross-region replication (mentioned as follow-ups)
* Serving public content to the internet (a CDN goes in front)
* Byte-range updates to existing objects: objects are immutable once written

### Constraints and assumptions

#### State assumptions

* One region with **3 availability zones** (AZs)
* **2 billion** `PUT`s per day; average object **500 KB** (heavily skewed: most objects are a few KB, a few are many GB)
* **10 reads per write**: 20 billion `GET`s per day; plus 1 billion `LIST` and 500 million `DELETE` requests per day
* Peak traffic is 2× the average
* Metadata per object ~**500 bytes** (key ~100 bytes, version id, size, checksum, timestamps, storage class and the locations of its data)
* Storage nodes with 24 × 20 TB hard disks; data disks filled to at most 80%
* Erasure coding **Reed-Solomon (6, 3)** for large data; small objects are packed first (Step 3)
* Annualized disk failure rate 1% and a repair window of 6 hours (assumptions for the durability estimate)

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Requests
    * `PUT`: 2 billion / 86,400 s ≈ **23,000 per second**, ~46,000 at peak
    * `GET`: 20 billion / 86,400 s ≈ **231,000 per second**, ~463,000 at peak
    * `LIST` ≈ 11,600 per second; `DELETE` ≈ 5,800 per second
* Data growth
    * New data: 2 billion × 500 KB = **1 PB per day**; deletes remove 0.5 billion × 500 KB = 0.25 PB, so net **0.75 PB per day ≈ 274 PB per year** of logical data
    * Raw capacity with RS(6, 3), overhead 9 / 6 = 1.5×: 274 × 1.5 ≈ **411 PB per year** (3× replication would need 822 PB)
    * Disks: 411 PB / (20 TB × 0.8) ≈ **25,700 disks per year**, about 1,070 storage nodes
* Bandwidth
    * Ingress: 23,000 × 500 KB ≈ 11.6 GB/s ≈ 93 Gbit/s, which becomes ~17 GB/s of disk writes after the 1.5× coding overhead
    * Egress: 231,000 × 500 KB ≈ 116 GB/s ≈ 0.9 Tbit/s on average, about 1 Gbit/s per storage node once spread evenly
* Metadata
    * Net new objects: 1.5 billion per day ≈ **550 billion per year**
    * 550 billion × 500 bytes ≈ **274 TB per year**, ~822 TB with 3 replicas: far too big for one database, and it must stay ordered for listing
    * Operations: ~29,000 object-row commits per second (plus manifest, stripe and garbage records, roughly 2–3× in total) and ~250,000 reads per second on average

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Object storage: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client / SDK", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "fe", "type": "service", "label": "Front-end API", "x": 3, "y": 3 },
    { "id": "meta", "type": "nosql", "label": "Metadata (Raft shards)", "x": 5, "y": 1 },
    { "id": "place", "type": "service", "label": "Placement Manager", "x": 5, "y": 5 },
    { "id": "data", "type": "object-store", "label": "Storage nodes (3 AZ)", "x": 7, "y": 3 },
    { "id": "gc", "type": "worker", "label": "Garbage collector", "x": 9, "y": 1 },
    { "id": "repair", "type": "worker", "label": "Repair workers", "x": 9, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "HTTPS" },
    { "from": "lb", "to": "fe" },
    { "from": "fe", "to": "meta", "label": "key -> version" },
    { "from": "fe", "to": "place", "label": "pick 9 nodes" },
    { "from": "fe", "to": "data", "label": "fragments" },
    { "from": "data", "to": "place", "label": "heartbeats" },
    { "from": "meta", "to": "gc", "label": "dead chunks" },
    { "from": "gc", "to": "data", "label": "delete" },
    { "from": "place", "to": "repair", "label": "lost fragments" },
    { "from": "repair", "to": "data", "label": "rebuild" }
  ]
}
```

* Stateless **front ends** authenticate requests, stream bytes and run the erasure coder.
* The **metadata service** maps `(bucket, key)` to the current version and where its bytes live. It is **range-partitioned** by key, so listing is a range scan, and each range is replicated with a consensus protocol, so reads see every committed write.
* **Storage nodes** keep immutable fragments on local disks and know nothing about keys. Separating "what exists" (small, ordered, strongly consistent) from "the bytes" (huge, write-once) lets each layer scale on its own ([metadata in a database, bytes in a store](supp:blob-and-object-storage#design-pattern-metadata-in-a-database-bytes-in-the-object-store)).
* The **placement manager** tracks each disk's health, capacity and failure domain, places new fragments and drives **repair workers**. **Garbage collectors** delete bytes nothing references.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User puts, gets and deletes an object

```text
PUT    /photos/2026/12/beach.jpg       (bucket "photos" in the host name)
       x-checksum-sha256: <base64>     → 200, ETag: "9b2c…", x-version-id: v_8f1e…
GET    /photos/2026/12/beach.jpg       → 200 + bytes      Range: bytes=0-1048575 → 206
DELETE /photos/2026/12/beach.jpg       → 204
PUT    /photos/doc.pdf  If-None-Match: *   → 412 if the key already exists (conditional create)
```

**Metadata model.** One ordered key-value space, with keys designed so that a bucket's objects sort together:

```text
object/{bucket_id}/{key}            → { version_id, size, checksum, created_at,
                                         storage_class, manifest_id }
manifest/{manifest_id}              → [ { stripe_id, offset, length }, … ]   (immutable)
stripe/{stripe_id}                  → { code: "RS(6,3)", fragments: [ { node, disk, extent, crc }, … ×9 ] }
bucket/{bucket_id}                  → { name, owner, region, policy, created_at }
```

Manifests never change, and stripe records change only when repair moves a fragment (a stale cached location just causes a failed fragment read and a refresh), so front ends cache both. Only the `object/…` row, "which version is current", must be read fresh.

**PUT flow.**

1. The front end authenticates the request and asks the placement manager for stripes: for each, **9 disks on 9 different nodes and racks, 3 per AZ** (5 + 4 across the two surviving AZs while one is down; see placement below).
2. It streams the body, cuts it into stripes of 6 data cells, computes 3 parity cells with Reed-Solomon, and writes the 9 fragments in parallel, each with its own CRC, verifying the client's checksum as it goes.
3. When all 9 fragments are durable (a failed fragment write is retried on another disk), it writes the `manifest` and `stripe` records.
4. It **commits** the `object/…` row in the key's metadata range: one consensus write that atomically replaces the previous version, whose manifest becomes garbage. This commit is the moment the object becomes visible.
5. It returns 200 only after the commit.

A crash before step 4 leaves unreferenced fragments for the garbage collector; a crash after it leaves a committed object that the client's retry harmlessly overwrites (for a conditional create, the front end returns success if the existing object's checksum or request id matches the retry).

**Strong read-after-write consistency.** Amazon announced strong read-after-write consistency for all S3 `GET`, `PUT` and `LIST` operations in December 2020 ([AWS announcement](https://aws.amazon.com/about-aws/whats-new/2020/12/amazon-s3-now-delivers-strong-read-after-write-consistency-automatically-for-all-applications/)). Our design provides the same guarantee this way:

* Every metadata read of `object/…` rows goes to the **range leader**, which serves it from memory under a leader lease (or confirms leadership with a quorum round before answering), so it reflects every committed write ([consensus and replicated logs](supp:consensus-and-quorums#consensus-and-replicated-logs)).
* Data is written **before** the metadata commit, so a reader who sees the new version can always fetch its bytes.
* Front ends never cache `object/…` rows; they cache only the immutable manifests and stripes.

The cost: every request visits a leader, and a range is unavailable for a few seconds while it elects a new one. Concurrent `PUT`s to one key are ordered by commit: last writer wins, unless the client sends a conditional header.

**GET flow.** Read the `object/…` row from the leader, fetch the manifest (usually cached), then read the **data fragments that cover the requested bytes** (all 6 for a full-stripe read) in parallel. Reed-Solomon here is *systematic*: the data fragments hold the original bytes, so a healthy read needs no decoding. If a fragment is missing or slow, read a parity fragment and decode (a **degraded read**). To cut tail latency, read 7 fragments and use the first 6 that arrive, at about 17% more disk reads.

### Use case: User uploads a large object in parts

```text
POST /videos/raw.mp4?uploads                         → { upload_id: "u_41c…" }
PUT  /videos/raw.mp4?uploadId=u_41c…&partNumber=1    → ETag "p1…"     (parts in parallel,
PUT  /videos/raw.mp4?uploadId=u_41c…&partNumber=2    → ETag "p2…"      any order, retryable)
POST /videos/raw.mp4?uploadId=u_41c…   { parts: [ {1, "p1…"}, {2, "p2…"} ] }   → 200
```

* Each part is stored like a small object (stripes plus a part manifest) under `upload/{bucket_id}/{key}/{upload_id}/{part_number}`; re-uploading a part replaces it.
* **Complete** checks the listed parts and ETags, then commits one `object/…` row whose manifest concatenates the part manifests: no data is copied, and the object appears atomically.
* **Abort**, or a lifecycle rule for uploads left incomplete for N days, hands the parts to the garbage collector. Incomplete uploads are invisible to `GET` and `LIST`.
* Limits keep metadata bounded; S3, for example, allows up to 10,000 parts of 5 MiB to 5 GiB each ([S3 multipart limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html)).

### Use case: User lists keys by prefix

```text
GET /photos?list-type=2&prefix=2026/12/&delimiter=/&max-keys=1000&continuation-token=…
→ { contents: [ {key, size, etag, last_modified}, … ], common_prefixes: ["2026/12/31/"],
    next_continuation_token: "…" }
```

Because `object/{bucket_id}/{key}` rows are sorted, a listing is a **range scan** starting at `object/{bucket}/{prefix}`. The continuation token is an encoded "last key returned", so paging is stateless.

**Delimiters without scanning everything.** With `delimiter=/`, every key below `2026/12/31/` collapses into one common prefix. Rather than scan a billion keys to emit one line, the scan **seeks** past the prefix (to `2026/12/31/` followed by the highest byte value) and continues. Listing a "folder" costs about one seek per child folder, not one row per object. Listing reads the same leader-served ranges as `GET`, so it reflects every committed write.

### Use case: Service stores data durably and repairs it

**Replication vs erasure coding.** Both are introduced in [how durability is achieved](supp:blob-and-object-storage#how-durability-is-achieved). The numbers that matter:

| | 3× replication | Reed-Solomon (6, 3) |
|---|---|---|
| Storage overhead | 3.0× | 9 / 6 = **1.5×** |
| Fragments lost before data loss | 2 survivable, the 3rd loses data | **3** survivable, the 4th loses data |
| Healthy read | 1 disk | The data fragments that cover the requested bytes, in parallel (all 6 for a full-stripe read: more throughput per object, more I/O operations) |
| Rebuilding one lost fragment | Read 1 copy | Read **6** fragments: 6× the network and disk traffic |
| Small objects | Fine | Wasteful (a 4 KB object cut into 9 tiny fragments), so pack first |

**Small objects** are appended to large open **extents** (say 1 GB) kept as 3 full replicas for low write latency. A full extent is **sealed** (made immutable), erasure coded in the background, and its replicas deleted: the lifecycle Windows Azure Storage describes. Facebook's Haystack and f4 likewise pack small photos into large volumes ([many small files](supp:blob-and-object-storage#many-small-files)). Large objects are coded directly on the write path.

**Placement across failure domains.** Each stripe's 9 fragments go to 9 different disks, nodes and racks, 3 per AZ ([failure domains](supp:multi-region-and-disaster-recovery#failure-domains)). Losing an entire AZ removes 3 fragments, so every stripe is still readable, but with **zero margin** until repair. While an AZ is down, new stripes are placed 5 + 4 across the two surviving AZs and re-spread when it returns. Repair of the missing AZ's fragments is deferred for a set time, because rebuilding a third of the data during a transient outage would be a repair storm. If the business requires surviving an AZ loss *plus* a concurrent disk failure, use a wider code with 5 fragments per AZ, such as RS(9, 6): it tolerates 6 losses at 15 / 9 ≈ 1.67× overhead. That is the classic durability-cost trade-off to discuss.

**Durability, roughly.** A stripe loses data if a fragment fails and 3 more of the other 8 fail before the first is repaired. With a 1% annual failure rate and a 6-hour repair window, the chance a given disk fails inside the window is p = 0.01 × 6 / 8,766 ≈ 6.8 × 10⁻⁶. Then:

```python
from math import comb

HOURS_PER_YEAR = 8766


def annual_loss_probability(n, tolerated, afr=0.01, repair_hours=6.0):
    """Rough chance that one stripe of n fragments loses data in a year.

    A first fragment fails (rate n * afr per year), then `tolerated` more of
    the other n - 1 fail before it is repaired. Assumes independent failures.
    """
    p = afr * repair_hours / HOURS_PER_YEAR      # one disk fails within the window
    return n * afr * comb(n - 1, tolerated) * p ** tolerated


if __name__ == "__main__":
    replication = annual_loss_probability(n=3, tolerated=2)   # 3 copies survive 2 losses
    rs_6_3 = annual_loss_probability(n=9, tolerated=3)        # RS(6,3) survives 3 losses
    slow_repair = annual_loss_probability(n=9, tolerated=3, repair_hours=60)
    print(f"3x replication: {replication:.1e}  RS(6,3): {rs_6_3:.1e}  "
          f"RS(6,3), 60 h repair: {slow_repair:.1e}")
    assert 1e-12 < replication < 1e-11        # ~1.4e-12
    assert 1e-15 < rs_6_3 < 1e-14             # ~1.6e-15 at half the storage
    assert abs(slow_repair / rs_6_3 - 1000) < 1e-6   # 10x slower repair -> 1000x the risk
```

RS(6, 3) comes out several hundred to a thousand times safer than 3 copies at half the disk, depending on the model (a standard Markov MTTDL estimate gives about 290× instead of the ~870× above, because it multiplies by t!, where t is the number of tolerated losses). For RS(6, 3), risk grows with the **cube** of the repair window (the power equals the number of tolerated losses), so fast repair matters as much as the code. These are optimistic bounds: they assume independent failures, while real losses come mostly from correlated events (a rack power failure, a bad firmware batch, a software bug, an operator mistake). Hence spreading across racks and AZs, end-to-end checksums and slow rollouts. For comparison, AWS documents S3 Standard as designed for 99.999999999% durability, storing data across at least three AZs ([S3 data durability](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DataDurability.html)).

**Background repair.** Storage nodes heartbeat to the placement manager.

1. **Detect.** A disk that fails or misses heartbeats for ~10 minutes (long enough to ignore reboots) is declared lost; an index of disk → extents lists its stripes.
2. **Prioritize** stripes by remaining redundancy: those missing 3 fragments first, then 2, then 1.
3. **Rebuild.** Repair workers read 6 surviving fragments, decode, write the missing fragment to a disk that satisfies the placement rules, and update the stripe record.
4. **Spread the work.** Fragments are scattered (declustered), so hundreds of disks rebuild a lost 20 TB disk together. That reads 6 × 20 TB = 120 TB; at 500 disks × 50 MB/s = 25 GB/s it takes 120 TB / 25 GB/s ≈ 4,800 s ≈ **1.3 hours**, well inside the 6-hour window. Repair is throttled to protect user traffic, except for stripes at zero margin.

**Scrubbing** catches silent corruption: every fragment's CRC is re-verified periodically. A 20 TB disk read at a gentle 20 MB/s takes 20 TB / 20 MB/s = 10⁶ s ≈ **12 days**, so a two-week scrub cycle is realistic.

### Use case: Service reclaims deleted data

A `DELETE` (or an overwrite) only commits a change to the `object/…` row. The bytes are freed later:

1. The same consensus write that removes or replaces the row appends a **garbage record** `(manifest_id, deleted_at)` to the range's log, like a transactional outbox, so it cannot be lost.
2. The collector waits a **grace period** (say 24 hours), so `GET`s that resolved the old manifest can finish and an operator can still undo a mistaken delete.
3. It deletes the stripes' fragments, or marks the byte ranges dead in packed extents. **Compaction** later rewrites extents that are mostly dead (say over 40%) and frees them, as in Haystack.
4. A slower **mark-and-sweep** catches what the fast path missed, such as fragments of `PUT`s that crashed before committing: storage nodes report their extents, the collector compares them with everything reachable from committed object rows and in-progress uploads, and deletes what is unreferenced and older than the grace period.

The rule: **metadata changes first, bytes disappear last**. An orphaned fragment wastes space; a referenced fragment that was deleted is data loss.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Object storage: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients / SDKs", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "DNS (per bucket)", "x": 0, "y": 0 },
    { "id": "lb", "type": "lb", "label": "L4/L7 LB per AZ", "x": 1, "y": 3 },
    { "id": "fe", "type": "service", "label": "Front ends + coder", "x": 3, "y": 3 },
    { "id": "iam", "type": "service", "label": "Auth / IAM", "x": 3, "y": 0 },
    { "id": "mcache", "type": "cache", "label": "Manifest cache", "x": 3, "y": 6 },
    { "id": "meta", "type": "nosql", "label": "Metadata ranges", "x": 5, "y": 1 },
    { "id": "place", "type": "service", "label": "Placement Manager", "x": 5, "y": 5 },
    { "id": "aza", "type": "object-store", "label": "Storage AZ a", "x": 7, "y": 2 },
    { "id": "azb", "type": "object-store", "label": "Storage AZ b", "x": 7, "y": 4 },
    { "id": "azc", "type": "object-store", "label": "Storage AZ c", "x": 7, "y": 6 },
    { "id": "seal", "type": "worker", "label": "Sealer / EC encoder", "x": 9, "y": 2 },
    { "id": "repair", "type": "worker", "label": "Repair + scrub", "x": 9, "y": 4 },
    { "id": "gc", "type": "worker", "label": "GC + compaction", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "dns", "to": "lb" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "fe" },
    { "from": "fe", "to": "iam", "label": "authorize" },
    { "from": "fe", "to": "mcache" },
    { "from": "fe", "to": "meta", "label": "commit / read" },
    { "from": "fe", "to": "place" },
    { "from": "fe", "to": "aza", "label": "3 fragments" },
    { "from": "fe", "to": "azb", "label": "3 fragments" },
    { "from": "fe", "to": "azc", "label": "3 fragments" },
    { "from": "aza", "to": "seal", "label": "sealed extents" },
    { "from": "place", "to": "repair" },
    { "from": "meta", "to": "gc", "label": "garbage log" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Metadata hot spots.** Keys are range-partitioned, so keys with a common, ever-increasing prefix (`logs/2026-12-15T10:…`) all land in the last range of a bucket, and a single range leader becomes the bottleneck.

* **Split ranges by load as well as size**, and move hot leaders to quieter servers ([rebalancing](supp:topics/partitioning-in-depth#rebalancing), [hot spots](supp:topics/partitioning-in-depth#hot-spots-celebrity-keys-and-salting)). Splits take time, so a sudden burst on a new prefix may briefly get `503 Slow Down`; AWS documents this behavior and per-prefix request rates for S3, and advises spreading keys across prefixes, for example with a short hash before a timestamp ([S3 performance guidelines](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html)).
* Size: 274 TB of new metadata per year in ~10 GB ranges is ~27,000 new consensus groups per year, spread over a fleet of metadata servers.

**2. Large-object throughput.** One 100 MB/s stream needs 50 seconds for 5 GB. Clients instead upload parts in parallel and download with parallel `Range` requests; since stripes are spread over dozens of disks, the client's network card becomes the limit (a 10 Gbit/s client moves 5 GB in about 4 seconds).

**3. Small objects and fan-out.** For small objects, inline the manifest and extent location into the `object/…` row, so a small `GET` is one metadata read plus one disk read. Each `PUT` writes 9 fragments and each large `GET` reads 6, so internal traffic is several times client traffic: run front ends in every AZ and keep a client's requests in its own AZ, so only fragments cross AZs.

**4. Durability operations.** Alert on stripes at reduced redundancy, repair queue age, scrub progress and checksum mismatches. Roll out software one AZ at a time, so a bad release cannot damage more fragments than a stripe can lose ([observability](supp:observability)).

**5. Disaster recovery.** Coding across AZs protects against an AZ loss, not a region loss, a compromised account or a bug that deletes metadata. Offer versioning and cross-region replication, and back up metadata ranges (snapshots plus logs) to another region ([RTO and RPO](supp:multi-region-and-disaster-recovery#rto-and-rpo)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not keep metadata on the storage nodes?** Listing, conditional writes and strong consistency need an ordered, transactional index that scales separately from the bytes.
* **How would you add versioning?** Key rows as `object/{bucket}/{key}\x00{inverted_version}` (a separator byte that cannot appear in keys); `GET` reads the newest, `DELETE` adds a delete marker, and bytes are collected only when a version is permanently deleted.
* **How do you make cross-region data cheaper than full copies?** Code across regions, for example f4's XOR of blocks from two regions stored in a third, at the cost of slower reads after a regional failure.
* **Can a hash-partitioned metadata store work?** Point lookups, yes; but `LIST` by prefix would have to query every shard. Range partitioning is the price of ordered listing.
* **How do you reduce repair traffic further?** Local reconstruction codes (as in Windows Azure Storage) add local parities so a single lost fragment is rebuilt from a small group instead of 6 fragments.
* **What about event notifications ("object created")?** Publish from the metadata commit log to a stream, the same outbox idea as the garbage records ([messaging](supp:topics/messaging-in-depth)).

### Common mistakes

* Putting bytes in a database, or metadata on the storage nodes with no ordered index for `LIST`.
* Making a new object visible before all of its data is durable, or deleting bytes before the metadata change commits.
* Choosing erasure coding without addressing small objects, repair traffic and degraded reads.
* Placing several fragments of one stripe in the same rack or AZ.
* Claiming durability figures from independent-failure math without discussing correlated failures and repair time.
* Hash-partitioning keys and then promising cheap prefix listing.

## Source(s) and further reading

* [Amazon S3 now delivers strong read-after-write consistency (AWS announcement, December 1, 2020)](https://aws.amazon.com/about-aws/whats-new/2020/12/amazon-s3-now-delivers-strong-read-after-write-consistency-automatically-for-all-applications/) and [Amazon S3 strong consistency](https://aws.amazon.com/s3/consistency/)
* [Data protection in Amazon S3 (durability, three or more AZs)](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DataDurability.html)
* [Optimizing Amazon S3 performance (per-prefix request rates, 503 Slow Down)](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html)
* [Amazon S3 multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html) and [ListObjectsV2 API reference](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html)
* [Erasure Coding in Windows Azure Storage (USENIX ATC 2012)](https://www.usenix.org/conference/atc12/technical-sessions/presentation/huang): sealed extents erasure coded in the background, local reconstruction codes
* [f4: Facebook's Warm BLOB Storage System (OSDI 2014)](https://www.usenix.org/conference/osdi14/technical-sessions/presentation/muralidhar): Reed-Solomon (10, 4), geo-replicated XOR
* [Finding a needle in Haystack: Facebook's photo storage](https://www.usenix.org/legacy/event/osdi10/tech/full_papers/Beaver.pdf) (linked from the primer)
* [Reed–Solomon error correction](https://en.wikipedia.org/wiki/Reed%E2%80%93Solomon_error_correction) and [Erasure code](https://en.wikipedia.org/wiki/Erasure_code)
* [Blob and Object Storage](supp:blob-and-object-storage) and [Paper Notes: The Google File System](supp:papers/1-gfs)
