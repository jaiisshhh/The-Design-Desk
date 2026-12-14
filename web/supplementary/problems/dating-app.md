# Design a Dating App (Tinder)

*A swipe-based dating app shows each user a stack of nearby people. The user swipes right (like) or left (pass), and when two people have liked each other they "match" and can chat. The system must find candidates near a moving user who fit both people's preferences, absorb a tiny write for every card shown, detect each mutual like exactly once even when both swipe at the same moment, and never show a profile twice. This problem leans on [geospatial indexing](supp:geospatial-indexing) and [probabilistic data structures](supp:probabilistic-data-structures), and reuses the [chat system](supp:problems/chat-system) instead of redesigning it.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** creates a profile with photos and discovery preferences (age range, genders, maximum distance)
* **User** gets a ranked stack of nearby candidates who match their preferences, and whose preferences they match
* **User** swipes right or left on each candidate
* **Service** detects a mutual like exactly once and notifies both users immediately
* **Matched users** chat with each other
* **Service** never shows a user a profile they have already swiped on
* **Service** keeps discovery working as users move, and stays highly available

#### Out of scope

* Paid features (boosts, "super likes", seeing who liked you), covered briefly as follow-ups
* The ranking model itself, beyond its inputs and where it runs
* Photo moderation and identity verification internals (we leave a hook in the pipeline)
* Video calls, safety tooling and reporting workflows

### Constraints and assumptions

#### State assumptions

All figures are assumptions for this exercise, not statistics about any real app.

* 200 million profiles, 100 million of them active in the last 30 days, and **50 million daily active users** (DAU)
* Each DAU swipes **100 times** a day; 30% of swipes are likes
* 2% of likes complete a match (the other person had already liked back, or does later)
* Peak traffic (evenings) is 3 times the daily average
* Profile document ~2 KB; 6 photos per profile, each stored in 3 sizes totalling ~500 KB
* 5 million photos uploaded per day
* Each swipe loads 2 photos on average at ~100 KB each
* A stored swipe is ~50 bytes including overhead; passes expire after 90 days, likes are kept
* The app fetches candidates in batches of 50; each DAU reports their location 5 times a day
* A user's seen-set is sized for 10,000 profiles (about four months of daily use, since passes drop out after 90 days); heavier users roll over to a larger filter

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Swipes: 50 million × 100 = **5 billion swipes per day**
    * 5 billion / 86,400 s ≈ **58,000 swipes per second**, ~174,000 at peak
    * Likes: 30% × 5 billion = 1.5 billion per day
* Matches: 2% × 1.5 billion = **30 million per day** ≈ 350 per second (~1,000 at peak), so 60 million "it's a match" notifications per day
* Candidate fetches: 5 billion swipes / 50 per batch = 100 million per day ≈ **1,160 per second**, ~3,500 at peak
* Location updates: 50 million × 5 = 250 million per day ≈ 2,900 per second
* Storage
    * Profiles: 200 million × 2 KB = **400 GB**
    * Photos: 200 million × 6 × 500 KB = **600 TB**; new photos 5 million × 500 KB = 2.5 TB per day, ≈ 0.9 PB per year
    * Swipes: 5 billion × 50 bytes = **250 GB per day**, ≈ 91 TB per year per table, so about 182 TB per year for both tables (`pair_state` and `swipes_by_user`) before replication. With passes expiring after 90 days, each table keeps likes 1.5 billion × 50 bytes × 365 ≈ 27 TB per year, plus 3.5 billion × 50 bytes × 90 days ≈ 16 TB of live passes
    * Geo index of active profiles: 100 million × ~1 KB ≈ 100 GB, small enough to replicate; the challenge is query load, not size
* Photo egress: 5 billion × 2 × 100 KB = 1 PB per day; 8 × 10¹⁵ bits / 86,400 s ≈ **93 Gbit/s** on average, ~280 Gbit/s at peak, which needs a CDN
* Seen-set memory
    * Exact list: 10,000 × 8-byte ids = 80 KB per user; × 50 million DAU = **4 TB**
    * Bloom filter at 1% false positives: about 9.6 bits per id, so 10,000 ids ≈ 96,000 bits ≈ **12 KB** per user; × 50 million ≈ **600 GB**

The write path is dominated by swipes (174,000 per second at peak), matches are rare in comparison (~1,000 per second), and discovery is a geo query of modest rate but high fan-in (each request scans many candidates).

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Dating app: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile App", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "Photo CDN", "x": 1, "y": 6 },
    { "id": "profile", "type": "service", "label": "Profile Service", "x": 3, "y": 0 },
    { "id": "discovery", "type": "service", "label": "Discovery Service", "x": 3, "y": 2 },
    { "id": "swipe", "type": "service", "label": "Swipe Service", "x": 3, "y": 4 },
    { "id": "photos", "type": "object-store", "label": "Photo Store", "x": 3, "y": 6 },
    { "id": "profiledb", "type": "nosql", "label": "Profile Store", "x": 5, "y": 0 },
    { "id": "geo", "type": "search", "label": "Geo Index", "x": 5, "y": 2 },
    { "id": "seen", "type": "cache", "label": "Seen Filters", "x": 5, "y": 3 },
    { "id": "swipedb", "type": "nosql", "label": "Swipe Store", "x": 5, "y": 4 },
    { "id": "matchq", "type": "queue", "label": "Match Events", "x": 7, "y": 4 },
    { "id": "notify", "type": "worker", "label": "Match Notifier", "x": 8, "y": 5 },
    { "id": "push", "type": "external", "label": "APNs / FCM", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "gw" },
    { "from": "client", "to": "cdn", "label": "photos" },
    { "from": "cdn", "to": "photos", "label": "miss" },
    { "from": "gw", "to": "profile" },
    { "from": "gw", "to": "discovery", "label": "get stack" },
    { "from": "gw", "to": "swipe" },
    { "from": "profile", "to": "profiledb" },
    { "from": "profiledb", "to": "geo", "label": "CDC" },
    { "from": "discovery", "to": "geo", "label": "nearby" },
    { "from": "discovery", "to": "seen", "label": "filter" },
    { "from": "swipe", "to": "seen", "label": "add" },
    { "from": "swipe", "to": "swipedb", "label": "write + check" },
    { "from": "swipe", "to": "matchq", "label": "on match" },
    { "from": "matchq", "to": "notify" },
    { "from": "notify", "to": "push" }
  ]
}
```

* The **Profile Service** stores profiles and preferences; photos go to object storage behind a **CDN**. Profile and location changes flow into a **Geo Index** of active users through change data capture.
* The **Discovery Service** queries the geo index for nearby candidates that pass both users' filters, removes anyone in the user's **seen filter**, ranks the rest and returns a stack.
* The **Swipe Service** records each swipe, updates the seen filter, and checks whether the other person already liked the swiper; a match is published as an event.
* The **Match Notifier** tells both users (in-app or by push) and opens a conversation in the chat system.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User creates a profile with photos

```text
PUT /v1/me/profile
{ "name": "Ana", "birthdate": "1996-04-02", "gender": "woman", "bio": "...",
  "prefs": { "genders": ["man"], "age_min": 27, "age_max": 38, "max_km": 25 } }

POST /v1/me/photos  → 201 { "photo_id": "p_81", "upload_url": "https://photos.example/...&sig=..." }
```

Photos are uploaded directly to object storage with a pre-signed URL ([upload and download directly](supp:blob-and-object-storage#upload-and-download-directly)). Workers strip location metadata, make the three sizes and queue the photo for moderation. Photo URLs are content-addressed and immutable, so the CDN caches them indefinitely.

The profile store is a document store sharded by `user_id`. Each profile change or location update emits an event that updates the user's geo-index document:

```json
{ "user_id": 9021, "location": { "lat": 59.334, "lon": 18.063 }, "s2_cell_l10": "465f9d",
  "age": 30, "gender": "woman",
  "wants_genders": ["man"], "wants_age_min": 27, "wants_age_max": 38, "wants_max_km": 25,
  "last_active": "2026-12-14T19:02:11Z", "score": 0.62, "photo_count": 5 }
```

Indexing the candidate's *own* preferences (`wants_*`) is what makes mutual filtering possible in one query. The `s2_cell_l10` token is the level-10 [S2](https://s2geometry.io/) cell containing the location (a cell roughly 9 km across); a level-10 token is always 6 hex digits ending in an odd digit.

### Use case: User gets a stack of nearby candidates

**Why geosharding.** One global index makes every query search the whole world, and density varies hugely: a city centre may hold more active users than a whole rural region. So the map is divided into cells, for example [S2](https://s2geometry.io/) cells ([other approaches](supp:geospatial-indexing#other-approaches)), and neighbouring cells are grouped into **geoshards** of roughly **equal load** (active users and query volume), not equal area. S2 numbers cells along a Hilbert curve, so a contiguous range of cell ids is a spatially compact region, which makes a range a natural shard. A dense city may get a shard of its own. Tinder's engineering blog describes sharding its recommendation index this way (see the sources).

**Query flow:**

1. Compute the cells that cover a circle of radius `max_km` around the user. Look up which geoshards those cells belong to (a small, cached cell-to-shard map). A query usually touches one to three shards.
2. Send the same filtered query to each of those shards in parallel and merge the results ([scatter-gather](supp:scatter-gather)):
   * distance ≤ my `max_km`
   * candidate's age and gender in my preferences
   * **my** age and gender in the candidate's `wants_*` fields
   * distance ≤ the candidate's `wants_max_km` (checked after retrieval; see below)
   * active recently; not blocked in either direction
3. Remove candidates whose ids are in my seen filter. Remove anyone in a stack already handed out but not yet swiped, so overlapping batches don't repeat people.
4. Rank the remaining candidates (often several hundred) and return the top 50.

```text
GET /v1/discovery/stack?limit=50
200 OK
{ "candidates": [ { "user_id": 7731, "name": "Sam", "age": 31, "km": 4,
                    "photos": ["https://cdn.example/p/3f9a...webp", "..."] }, ... ],
  "stack_id": "s_55e0" }
```

Search engines with geo queries (Elasticsearch, for example) support my distance and the attribute filters directly ([geo queries](https://www.elastic.co/docs/reference/query-languages/query-dsl/geo-queries)). The reverse check (distance ≤ the candidate's own `wants_max_km`) differs per document, so it is applied after retrieval with haversine ([distance on a sphere](supp:geospatial-indexing#distance-on-a-sphere)), or with a script filter.

**Users move.** When a user moves into a cell owned by another shard, the document must leave the old shard and enter the new one; if the delete and insert race, the user ends up in two shards or none. Route each user's index updates through a log partitioned by `user_id`, so they apply in order, and keep a `user_id → geoshard` mapping updated with them. Tinder describes a similar mapping in part 3 of its series.

**Ranking, at a high level.** Ranking orders the pool by the predicted chance of a **mutual** like, not just whether the viewer will like the candidate. Typical inputs: recent activity (an inactive user cannot reply), profile completeness, how selective the candidate is, how others respond to them, distance, and a boost for new users. An [Elo-like](https://en.wikipedia.org/wiki/Elo_rating_system) desirability score is a simple baseline. It is a two-sided market: if everyone sees the same few popular profiles, those people are flooded and others get no matches, so ranking caps how often one profile is shown. Features are precomputed (Step 4), so serving is a cheap re-rank.

### Use case: User swipes

```text
POST /v1/swipes
{ "event_id": "c9e2...", "stack_id": "s_55e0", "target_id": 7731, "liked": true,
  "client_ts": "2026-12-14T19:03:40Z" }
→ 202 Accepted
```

At 174,000 writes per second at peak, the swipe path must stay thin:

1. Validate the request (the target must come from a stack issued to this user, which blocks scripted swiping of arbitrary ids) and apply a per-user [rate limit](supp:rate-limiting).
2. Add the target to the user's **seen filter** (synchronously, so the next stack excludes them).
3. Append the swipe, with its client-generated `event_id`, to a durable **swipe log** (Kafka or similar), partitioned by the **unordered pair** `(min(a, b), max(a, b))`, then return `202`.

The client can send likes immediately but batch passes every few seconds, since only likes can create matches. The app already hides cards the user has swiped locally.

**Data model.** Two tables in a wide-column store ([wide column store](#wide-column-store)), both written by consumers of the swipe log:

```sql
-- CQL. One row per pair of people: match detection is a single-partition read-modify-write.
CREATE TABLE pair_state (
  user_lo    bigint,
  user_hi    bigint,
  lo_likes   boolean,          -- NULL = no swipe, or a pass that has expired
  hi_likes   boolean,          -- true is final; false (pass) may later become true
  matched_at timestamp,
  PRIMARY KEY ((user_lo, user_hi))
);                             -- passes written with USING TTL 7776000 (90 days)

-- One row per swipe by user: rebuilds the seen filter and supports account export/deletion.
CREATE TABLE swipes_by_user (
  swiper_id bigint,
  month     int,               -- bucket keeps partitions bounded
  target_id bigint,
  liked     boolean,
  swiped_at timestamp,
  PRIMARY KEY ((swiper_id, month), target_id)
);                             -- passes written with USING TTL 7776000 (90 days)

CREATE TABLE matches (
  user_id bigint, matched_at timestamp, other_id bigint, conversation_id bigint,
  PRIMARY KEY (user_id, matched_at, other_id)    -- other_id: same-instant matches don't overwrite
) WITH CLUSTERING ORDER BY (matched_at DESC, other_id ASC);   -- two rows per match, one per user
```

Keying `pair_state` by the pair spreads load evenly. A very popular profile receives millions of likes, but each like is a different pair, so no single partition gets hot. Keying by the person being liked would create exactly that hot partition ([hot spots](supp:topics/partitioning-in-depth#hot-spots-celebrity-keys-and-salting)).

### Use case: Service detects a mutual like and notifies both users

The race to handle: A and B like each other within the same second, and two servers each check "has the other liked me?" before either write is visible. Both see "no" and the match is lost, or both see "yes" and it is announced twice. Because the swipe log is partitioned by the unordered pair, **both swipes of a pair are processed one at a time by one consumer**, with no locks or distributed transactions ([ordering and partitions](supp:topics/messaging-in-depth#ordering-partitions-and-consumer-groups)).

This relies on reading and writing `pair_state` at `LOCAL_QUORUM`, so a consumer that takes over a partition sees the previous owner's writes, and on never changing the swipe topic's partition count in place. A brief duplicate during a rebalance is absorbed by the deterministic `match_id`.

```python
def apply_swipe(pairs: dict, applied: set, event_id: str,
                swiper: int, swipee: int, liked: bool, ts: int):
    """Apply one swipe event. Returns a match record the first time a pair becomes mutual.

    Every event for the pair {a, b} is routed to the same log partition and
    consumer, so calls for one pair never run concurrently.
    """
    if event_id in applied:
        return None                      # redelivered event: already applied
    applied.add(event_id)
    lo, hi = min(swiper, swipee), max(swiper, swipee)
    row = pairs.setdefault((lo, hi), {"lo_likes": None, "hi_likes": None, "matched_at": None})
    mine, theirs = ("lo_likes", "hi_likes") if swiper == lo else ("hi_likes", "lo_likes")
    if row[mine] is True:
        return None                      # a like is final; a later pass changes nothing
    row[mine] = liked                    # a pass (False) may later become a like
    if liked and row[theirs] and row["matched_at"] is None:
        row["matched_at"] = ts
        return {"match_id": f"{lo}:{hi}", "users": (lo, hi), "matched_at": ts}
    return None


pairs, applied = {}, set()
assert apply_swipe(pairs, applied, "e1", 7, 3, True, 100) is None               # 7 likes 3
assert apply_swipe(pairs, applied, "e2", 3, 7, True, 105)["match_id"] == "3:7"  # 3 likes 7: match
assert apply_swipe(pairs, applied, "e2", 3, 7, True, 105) is None               # redelivery
assert apply_swipe(pairs, applied, "e3", 3, 7, False, 110) is None              # pass after like
assert pairs[(3, 7)]["lo_likes"] is True                                         # like kept

assert apply_swipe(pairs, applied, "e4", 1, 2, True, 200) is None               # A likes B
assert apply_swipe(pairs, applied, "e5", 2, 1, False, 210) is None              # B passes
match = apply_swipe(pairs, applied, "e6", 2, 1, True, 8_000_000)                # B sees A again
assert match == {"match_id": "1:2", "users": (1, 2), "matched_at": 8_000_000}   # and likes: match
```

The log delivers at least once, so the consumer must be idempotent. It drops events whose `event_id` it has already applied (keyed state with a TTL of a few days). Even if a duplicate slips through, a like is final and `matched_at` is only set once, and the match id is derived from the pair, so the notifier and the chat system can deduplicate on it too. A pass is not final: it is written to `pair_state` `USING TTL 7776000`, so after 90 days it reverts to NULL, matching the rule that passes expire, and a later like overwrites it (likes are written without a TTL).

When a match is created, the consumer writes two `matches` rows and publishes a `match.created` event. Consumers of that event:

* **Notifications:** send "It's a match" over a live connection if there is one, otherwise as a mobile push ([notification system](supp:problems/notification-system)).
* **Chat:** create a one-to-one conversation with the two users as its only members. Messaging, receipts and offline sync are then exactly the [chat system](supp:problems/chat-system#use-case-user-sends-a-message-to-another-user). Unmatching closes the conversation and adds a block in both directions.

*Optional instant feedback:* the stack response could flag candidates who already liked the viewer, so the app shows the match the moment the user swipes. The trade-off is privacy: a modified client could read who liked you. Keeping the decision on the server costs a short delay.

### Use case: Never show the same profile twice

The requirement is one-sided. Showing someone again is a visible bug, but quietly skipping a few unseen profiles is harmless. That fits a **Bloom filter** exactly: it has **no false negatives** (a swiped id always tests "seen") and a tunable false-positive rate (about 1% of unseen candidates are skipped) ([Bloom filters](supp:probabilistic-data-structures#bloom-filters--definitely-not-or-probably-yes)).

```python
import hashlib
import math


class BloomFilter:
    """Seen-set for one user: no false negatives, so a swiped profile is never shown again."""

    def __init__(self, capacity: int, fp_rate: float):
        self.m = math.ceil(-capacity * math.log(fp_rate) / math.log(2) ** 2)   # bits
        self.k = max(1, round(self.m / capacity * math.log(2)))                # hash functions
        self.bits = bytearray((self.m + 7) // 8)

    def _positions(self, item: int):
        digest = hashlib.blake2b(item.to_bytes(8, "big"), digest_size=16).digest()
        h1, h2 = int.from_bytes(digest[:8], "big"), int.from_bytes(digest[8:], "big") | 1
        return ((h1 + i * h2) % self.m for i in range(self.k))   # double hashing

    def add(self, item: int) -> None:
        for p in self._positions(item):
            self.bits[p // 8] |= 1 << (p % 8)

    def might_contain(self, item: int) -> bool:
        return all(self.bits[p // 8] >> (p % 8) & 1 for p in self._positions(item))


bf = BloomFilter(capacity=10_000, fp_rate=0.01)
assert (bf.m, bf.k, len(bf.bits)) == (95_851, 7, 11_982)    # ~12 KB, 7 hash functions
bf.add(7731)
assert bf.might_contain(7731)
```

* **Where it lives:** one filter per user, stored as a byte string in a Redis cluster sharded by `user_id` (about 600 GB for all DAU). The filter for an inactive user is evicted and rebuilt from `swipes_by_user` when they return.
* **Growth and expiry:** a Bloom filter cannot delete. When a user approaches capacity, start a new, larger filter, and check both until the old one ages out. Because passed profiles may reappear after 90 days, rebuild the filter periodically from `swipes_by_user`, which holds every like and the passes of the last 90 days thanks to the TTL. Discovery reads only the seen filter, not `pair_state`, so the rebuilt filter is what keeps liked profiles hidden.
* **Where not to use it:** a Bloom filter decides only what to *hide*. Anything that must be exact, such as "is this a match?" or "is this person blocked?", uses the real tables, because a false positive there would be a real error.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Dating app: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile App", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "Photo CDN", "x": 1, "y": 6 },
    { "id": "profile", "type": "service", "label": "Profile Service + DB", "x": 3, "y": 0 },
    { "id": "discovery", "type": "service", "label": "Discovery + Ranking", "x": 3, "y": 2 },
    { "id": "swipe", "type": "service", "label": "Swipe API", "x": 3, "y": 5 },
    { "id": "geo", "type": "search", "label": "Geoshard Clusters", "x": 5, "y": 1 },
    { "id": "seen", "type": "cache", "label": "Seen Filters (Redis)", "x": 5, "y": 3 },
    { "id": "log", "type": "stream", "label": "Swipe Log (by pair)", "x": 5, "y": 5 },
    { "id": "features", "type": "nosql", "label": "Ranking Features", "x": 7, "y": 2 },
    { "id": "match", "type": "worker", "label": "Match Workers", "x": 7, "y": 5 },
    { "id": "pairs", "type": "nosql", "label": "Pair & Swipe Tables", "x": 7, "y": 7 },
    { "id": "notify", "type": "service", "label": "Notification Service", "x": 9, "y": 4 },
    { "id": "chat", "type": "service", "label": "Chat Service", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "gw" },
    { "from": "client", "to": "cdn", "label": "photos" },
    { "from": "gw", "to": "profile" },
    { "from": "gw", "to": "discovery" },
    { "from": "gw", "to": "swipe" },
    { "from": "profile", "to": "geo", "label": "ordered updates" },
    { "from": "discovery", "to": "geo", "label": "scatter-gather" },
    { "from": "discovery", "to": "seen", "label": "filter" },
    { "from": "discovery", "to": "features", "label": "rank" },
    { "from": "swipe", "to": "seen", "label": "add" },
    { "from": "swipe", "to": "log", "label": "append" },
    { "from": "log", "to": "match" },
    { "from": "log", "to": "features", "label": "aggregates" },
    { "from": "match", "to": "pairs" },
    { "from": "match", "to": "notify", "label": "match.created" },
    { "from": "match", "to": "chat", "label": "open convo" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Measure, find the bottleneck, fix it, repeat.

**1. Swipe write volume (~174,000 per second at peak).** The Swipe API is stateless and only appends to a log, so it scales horizontally; the log absorbs bursts and match workers drain it at their own pace ([back pressure](#back-pressure)). Consumers batch writes into an LSM-based wide-column store, which turns them into sequential I/O ([storage engines](supp:storage-engines-and-indexes#lsm-trees)). Consumer lag on the swipe log is the key health metric, because it directly delays matches.

**2. Geoshard hot spots.** Shards are sized by load, so a busy city gets its own shard (with read replicas), and shards split as load grows ([rebalancing](supp:topics/partitioning-in-depth#rebalancing)). Load peaks in each time zone's evening, so placing shards from different time zones on the same machines evens out each machine's load. Indexing only users active in the last 30 days keeps shards small.

**3. Discovery latency and cost.** Prepare the **next stack in the background** when the user nears the end of the current one, and cache it briefly. Before showing it, drop candidates who have since blocked the user, deleted their account or left discovery. Shard requests time out individually, so one slow shard yields a partial stack, not a late one.

**4. Seen filters (~600 GB in memory).** Shard Redis by `user_id` with replicas ([distributed caching](supp:topics/distributed-caching)). The filters are derived data: a lost node's filters are rebuilt from `swipes_by_user` as users return, with the client's local list hiding most repeats meanwhile. A profile that is shown and swiped again does no harm, because `pair_state` keeps a like final and sets `matched_at` once.

**5. Photo egress (~93–280 Gbit/s).** Serve photos through the CDN in compressed formats (WebP or AVIF) sized for the device, and prefetch the next few cards' photos ([CDNs in depth](supp:topics/cdn-in-depth)).

**6. Ranking features.** Stream jobs on the swipe log keep per-user aggregates (likes given and received today, response rate); daily batch jobs compute slower features ([batch and stream processing](supp:batch-and-stream-processing)). Both land in a feature store keyed by `user_id` that discovery reads in bulk.

**7. Multiple regions.** Users are local, so geoshards map naturally onto regions and most pairs live in one region. The rare cross-region pair is routed to one deterministic home region (for example, that of `user_lo`), so match detection still sees both swipes in one place ([multi-region](supp:multi-region-and-disaster-recovery)).

**8. Abuse.** Bots swipe right on everyone. Per-user swipe limits, the "target must come from your stack" rule and anomaly detection on the swipe stream catch most of them ([rate limiting](supp:rate-limiting)). Blocks are hard filters at every step, never probabilistic.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you build "see who liked you"?** Match workers also write a `likes_received (user_id, liked_at, liker_id)` row for unmatched likes and delete it on match or pass. That is one more write per like.
* **How would you support undoing the last swipe?** Hold the last swipe on the client for a few seconds before sending it. If it was already sent and no match exists, write a tombstone. The Bloom filter keeps the id, which is fine, because the rewind shows the card directly.
* **What happens when two people like each other at the same instant?** Both swipes land on the same log partition and are applied one after the other, so exactly one match is created.
* **How do you handle account deletion?** Remove the user from the geo index and profile store immediately, close their matches and conversations, then purge photos and swipes. Their id left in other people's Bloom filters is harmless.
* **How would a "boost" work?** Temporarily multiply the user's ranking score in their geoshard and raise their exposure cap for the boost period.
* **Why not just query a SQL table by latitude and longitude?** Two range indexes cannot answer "within 25 km" efficiently at this rate, and one global table ignores density. Cells plus load-balanced shards can ([geospatial indexing](supp:geospatial-indexing#why-a-normal-index-is-not-enough)).

### Common mistakes

* One global geo index, or shards of equal area, so the densest city overwhelms one shard.
* Filtering on only the viewer's preferences and showing people who would never be shown the viewer.
* Detecting matches with two independent "check, then write" requests: matches get lost or announced twice. Partition by the unordered pair instead.
* Keying likes by the person being liked, which makes popular profiles hot partitions.
* Storing an unbounded seen list per user and loading it on every request, or using a Bloom filter for decisions that must be exact (matches, blocks).
* Redesigning chat from scratch instead of reusing a chat system once the match exists.

## Source(s) and further reading

* [Tinder Tech Blog: Geosharded Recommendations Part 1: Sharding Approach](https://medium.com/tinder/geosharded-recommendations-part-1-sharding-approach-d5d54e0ec77a)
* [Tinder Tech Blog: Geosharded Recommendations Part 2: Architecture](https://medium.com/tinder/geosharded-recommendations-part-2-architecture-3396a8a7efb)
* [Tinder Tech Blog: Geosharded Recommendations Part 3: Consistency](https://medium.com/tinder/geosharded-recommendations-part-3-consistency-2d2cb2f0594b)
* [S2 Geometry](https://s2geometry.io/)
* [Elasticsearch geo queries](https://www.elastic.co/docs/reference/query-languages/query-dsl/geo-queries)
* [Bloom filter](https://en.wikipedia.org/wiki/Bloom_filter) and [Elo rating system](https://en.wikipedia.org/wiki/Elo_rating_system)
* [Apache Kafka documentation](https://kafka.apache.org/documentation/)
* [Geospatial indexing](supp:geospatial-indexing), [Probabilistic data structures](supp:probabilistic-data-structures) and [Design a Chat System](supp:problems/chat-system)
