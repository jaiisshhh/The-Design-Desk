# Design a Real-Time Leaderboard and Top-K Service

*A mobile gaming platform wants two things. First, **leaderboards**: after every match a player's score changes, and players want to see the top 100, their own rank among 100 million players, and the players just above and below them, with updates visible within seconds. Second, **trending lists**: the most-played levels over the last 5 minutes, hour and day, across millions of items. The first is an exact ranking problem that sorted sets solve elegantly; the second is a streaming heavy-hitters problem where approximate counting pays off. The primer's [sales rank problem](primer:solutions/system_design/sales_rank/README.md) computes rankings in batch with MapReduce; here we do it continuously.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Game server** reports a player's match result; the player's score on the relevant leaderboards updates within a few seconds
* **Player** views the top 100 of a leaderboard (all-time, weekly, daily)
* **Player** sees their own rank and the players directly above and below them
* **Service** resets daily and weekly leaderboards on schedule and archives final standings
* **Player** sees the top-K trending items (levels) over sliding windows of 5 minutes, 1 hour and 24 hours; small counting errors are acceptable
* **Service** is highly available; leaderboards can be rebuilt if a cache node is lost

#### Out of scope

* Anti-cheat beyond basic validation, matchmaking, rewards
* Friends-only leaderboards (a follow-up question)
* Exact, auditable counts for the trending list (a batch job can produce them later)

### Constraints and assumptions

#### State assumptions

* 100 million registered players, **50 million daily active**
* Each active player finishes **10 matches per day**
* Players view a leaderboard about 20 times a day (1 billion views per day)
* Traffic peaks at **5×** the average in the evening
* Scores are non-negative integers; ties are broken by who reached the score first
* Trending: **100,000 play events per second** on average over **10 million** distinct items
* About 100 bytes of memory per sorted-set entry (member id, score and index overhead)

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Score updates
    * 50 million × 10 = 500 million per day
    * 500,000,000 / 86,400 ≈ **5,800 updates per second**; peak 5× ≈ **29,000 per second**
    * Each update touches 3 boards (all-time, weekly, daily) → ~87,000 sorted-set writes per second at peak
* Leaderboard reads
    * 1,000,000,000 / 86,400 ≈ **11,600 reads per second**; peak ≈ **58,000 per second**
* Memory for sorted sets
    * All-time board: 100 million × 100 bytes = **10 GB**
    * Weekly board (say 80 million players active in a week): 8 GB; daily board: 50 million × 100 bytes = 5 GB
    * Together ≈ 23 GB per game: fits in memory across a few nodes
* Trending
    * Events per hour: 100,000 × 3,600 = **360 million**; per day: 100,000 × 86,400 = 8.64 billion
    * Exact counts for 10 million items need a hash map of ~10 million entries per window (hundreds of MB, and one per bucket if you keep per-minute buckets); a count-min sketch needs **< 1 MB** (calculated below)

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Leaderboard and top-K: high-level design",
  "nodes": [
    { "id": "game", "type": "client", "label": "Game Servers", "x": 0, "y": 2 },
    { "id": "players", "type": "client", "label": "Player Apps", "x": 0, "y": 5 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 5 },
    { "id": "scoreapi", "type": "service", "label": "Score API", "x": 2, "y": 2 },
    { "id": "readapi", "type": "service", "label": "Leaderboard API", "x": 3, "y": 5 },
    { "id": "stream", "type": "stream", "label": "Score + Play Events", "x": 4, "y": 2 },
    { "id": "updater", "type": "worker", "label": "Board Updater", "x": 6, "y": 1 },
    { "id": "db", "type": "nosql", "label": "Scores DB", "x": 8, "y": 1 },
    { "id": "redis", "type": "cache", "label": "Redis Sorted Sets", "x": 6, "y": 4 },
    { "id": "topk", "type": "worker", "label": "Top-K Aggregator", "x": 6, "y": 6 }
  ],
  "edges": [
    { "from": "game", "to": "scoreapi", "label": "match result" },
    { "from": "scoreapi", "to": "stream" },
    { "from": "stream", "to": "updater" },
    { "from": "updater", "to": "db", "label": "upsert" },
    { "from": "updater", "to": "redis", "label": "ZADD GT" },
    { "from": "players", "to": "lb" },
    { "from": "lb", "to": "readapi" },
    { "from": "readapi", "to": "redis", "label": "rank, range" },
    { "from": "stream", "to": "topk", "label": "play events" },
    { "from": "topk", "to": "redis", "label": "top-K lists" }
  ]
}
```

* **Game servers** (not player devices, which can be tampered with) report match results to the **Score API**, which validates them and publishes events.
* The **Board Updater** consumes score events, records the new score in the durable **Scores DB** (the source of truth) and updates the **Redis sorted sets** that serve ranks.
* The **Leaderboard API** answers reads straight from Redis.
* The **Top-K Aggregator** consumes play events, keeps windowed approximate counts and publishes the current top-K lists to Redis.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Game server reports a match result

API (server-to-server, authenticated):

```
POST /v1/matches
{ "match_id": "m_98f1", "game_id": 42, "results": [ { "player_id": 7001, "points": 350 }, … ] }
→ 202 Accepted
```

Durable model in a wide-column store (CQL-style syntax), partitioned by player:

```sql
CREATE TABLE player_scores (
  game_id         bigint,
  player_id       bigint,
  period_id       text,                -- 'all', '2026-W50', '2026-12-11'
  score           bigint,
  achieved_at     timestamp,           -- when the current score was reached
  applied_matches set<text> STATIC,    -- match ids already counted (added with a TTL of a few days)
  PRIMARY KEY ((game_id, player_id), period_id)
);
```

The idempotency markers live in the **same partition** as the totals on purpose: a write confined to one partition can update the totals and record the match id atomically, which two separate tables could not guarantee.

The Score API publishes one event per player result, keyed by `player_id`, so a player's updates stay in order and are handled by one consumer at a time ([message queues](#message-queues)). The Board Updater:

1. Reads the player's partition. If `match_id` is already in `applied_matches`, the event is a duplicate (delivery is at least once, and game servers may retry; see [idempotency](supp:distributed-transactions-and-idempotency#idempotency)): skip step 2.
2. Computes the new totals for each active period and writes them, together with the match id, in one single-partition batch, which the store applies atomically. Because only one consumer handles a given player at a time, this read-modify-write has no concurrent writer.
3. Writes the stored totals to Redis with `ZADD … GT`, which only raises a member's score. This step runs **even for a duplicate**, because a crash may have happened between steps 2 and 3; repeating it is harmless. If two updates arrive out of order, the older, smaller total cannot overwrite the newer one.

Redis keys and the tie-breaking score:

```text
lb:{42}:all                 sorted set   member = player_id, score = composite
lb:{42}:weekly:2026-W50     sorted set   (expires 8 days after the week ends)
lb:{42}:daily:2026-12-11    sorted set   (expires 2 days after the day ends)

composite = points × 2^24 + (2^24 − 1 − seconds_since_period_start)
```

Redis scores are 64-bit floating point numbers that represent integers exactly up to 2^53. The lower 24 bits hold an inverted timestamp (2^24 s ≈ 194 days, enough for a season), so among equal points the player who got there first has the higher composite. That leaves 29 bits for points (up to ~536 million). For longer seasons, use coarser time units or a smaller tie-break field.

For example, 350 points reached one hour (3,600 s) into the day: 350 × 16,777,216 + (16,777,215 − 3,600) = 5,888,799,215.

```text
ZADD lb:{42}:daily:2026-12-11 GT 5888799215 player:7001
```

### Use case: Player views the top 100 and their own rank

Redis sorted sets keep members ordered by score in a skip list plus a hash map, so the operations we need are logarithmic:

| Need | Command | Cost |
|---|---|---|
| Top 100 | `ZRANGE lb:{42}:all 0 99 REV WITHSCORES` | O(log n + 100) |
| My rank (0-based) | `ZREVRANK lb:{42}:all player:7001` | O(log n) |
| My score | `ZSCORE lb:{42}:all player:7001` | O(1) |
| Players around me | `ZRANGE lb:{42}:all (r−5) (r+5) REV WITHSCORES` | O(log n + 11) |
| How many players | `ZCARD lb:{42}:all` | O(1) |

```
GET /v1/leaderboards/42/daily?around=me
→ { "rank": 18342, "total": 50000000,
    "entries": [ { "rank": 18337, "player": "…", "points": 1210 }, … ] }
```

The API decodes points from the composite (`composite // 2^24`) and joins display names from a profile cache. The top-100 response is identical for every player, so the API caches it in memory for one second; at 58,000 reads per second, most of which include the top 100, that removes most of the load from Redis.

**Exact rank for 100 million players is often unnecessary.** Beyond the top 10,000, many games show "top 12%". A small histogram of how many players are in each score bucket, updated asynchronously, answers that without touching the big sorted set.

**Period resets.** Nothing is deleted at midnight: the new day simply writes to a new key (`lb:{42}:daily:2026-12-12`). After the period closes, a job copies the final top N to the archive and lets the old key expire.

### Use case: Service computes trending top-K items over sliding windows

Counting 360 million events per hour across 10 million items exactly in every window is possible but memory hungry. A **count-min sketch** estimates each item's count in fixed memory, never undercounting, and a small candidate set tracks the heaviest items ([count-min sketch](supp:probabilistic-data-structures)).

Sizing: we accept an overcount of at most ε = 0.01% of the window's events, with probability 1 − δ = 99.9%.

* Width `w = ⌈e / ε⌉ = ⌈2.71828 / 0.0001⌉ = 27,183` counters
* Depth `d = ⌈ln(1/δ)⌉ = ⌈ln 1,000⌉ = ⌈6.91⌉ = 7` rows
* 27,183 × 7 = 190,281 counters × 4 bytes ≈ **761 KB per sketch**
* Over one hour the overcount is at most 0.0001 × 360 million = **36,000** plays (with 99.9% probability), small next to what a top-100 item receives; it would not be acceptable for ranking the long tail
* 4-byte counters are enough for minute and hour sketches; a sketch summed over a whole day (8.64 billion events) needs 8-byte counters, since one cell could exceed 2^32 ≈ 4.3 billion

```python
import hashlib
import heapq
import math


class CountMinSketch:
    def __init__(self, epsilon=1e-4, delta=1e-3):
        self.w = math.ceil(math.e / epsilon)          # 27,183 counters per row
        self.d = math.ceil(math.log(1 / delta))       # 7 rows
        self.rows = [[0] * self.w for _ in range(self.d)]

    def _cols(self, item):
        digest = hashlib.blake2b(item.encode(), digest_size=16).digest()
        h1 = int.from_bytes(digest[:8], "big")
        h2 = int.from_bytes(digest[8:], "big") | 1
        return [(h1 + i * h2) % self.w for i in range(self.d)]   # double hashing

    def add(self, item, count=1):
        cols = self._cols(item)
        for row, col in zip(self.rows, cols):
            row[col] += count
        return min(row[col] for row, col in zip(self.rows, cols))


class TopK:
    """Heavy hitters: a sketch for counts plus at most k candidates."""

    def __init__(self, k, sketch):
        self.k = k
        self.sketch = sketch
        self.candidates = {}                          # item -> estimated count

    def add(self, item):
        estimate = self.sketch.add(item)
        if item in self.candidates or len(self.candidates) < self.k:
            self.candidates[item] = estimate
            return
        # O(k) scan for clarity; production code keeps a min-heap or a Space-Saving summary.
        weakest = min(self.candidates, key=self.candidates.get)
        if estimate > self.candidates[weakest]:
            del self.candidates[weakest]
            self.candidates[item] = estimate

    def top(self):
        return heapq.nlargest(self.k, self.candidates.items(), key=lambda kv: kv[1])
```

**Sliding windows with time buckets.** Each aggregator keeps one sketch and one candidate list **per minute**, in a ring of 1,440 minutes (24 hours).

* A count-min sketch is linear: the sketch of a window is the element-wise **sum** of its minute sketches. Keep a running "last hour" sketch, add each event to it, and subtract the minute sketch that falls out of the window.
* Candidate lists do not add up exactly: an item ranked #101 in every minute could be #1 over the hour. So each minute keeps a longer list (say the top 1,000) and the window's candidates are the union of those lists, re-estimated with the window sketch; the top 100 by estimate are published. This makes a missed item unlikely, not impossible, which is acceptable for a trending list.
* 1,440 minute sketches × 761 KB ≈ 1.1 GB per aggregator for the 24-hour window. Coarser buckets for long windows (hours for the 24-hour list) cut that to 24 × 761 KB ≈ 18 MB.

The aggregator writes each result as a small sorted set, for example `trending:{game}:1h`, every few seconds; the API reads it like any other leaderboard.

**Exact alternative.** If the stream is partitioned by `item_id`, each aggregator owns a disjoint set of items and can keep exact running counts; the global top K is then an exact merge of the per-partition top K lists. That works until one viral item overloads its partition, which leads to the two-stage design in Step 4. Approximate sketches are the better fit when the key space is unbounded (search queries, URLs).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Leaderboard and top-K: scaled design",
  "nodes": [
    { "id": "game", "type": "client", "label": "Game Servers", "x": 0, "y": 1 },
    { "id": "players", "type": "client", "label": "Player Apps", "x": 0, "y": 5 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 5 },
    { "id": "scoreapi", "type": "service", "label": "Score API (xN)", "x": 2, "y": 1 },
    { "id": "stream", "type": "stream", "label": "Kafka (by player)", "x": 3, "y": 2 },
    { "id": "readapi", "type": "service", "label": "Leaderboard API (xN)", "x": 3, "y": 5 },
    { "id": "updater", "type": "worker", "label": "Updaters (xN)", "x": 5, "y": 1 },
    { "id": "pre", "type": "worker", "label": "Pre-aggregators", "x": 4, "y": 7 },
    { "id": "rp", "type": "cache", "label": "Redis Primaries", "x": 6, "y": 3 },
    { "id": "rr", "type": "cache", "label": "Redis Read Replicas", "x": 6, "y": 5 },
    { "id": "agg", "type": "worker", "label": "Top-K Aggregators", "x": 6, "y": 7 },
    { "id": "db", "type": "nosql", "label": "Scores DB (sharded)", "x": 7, "y": 0 },
    { "id": "archive", "type": "object-store", "label": "Period Archives", "x": 9, "y": 1 },
    { "id": "batch", "type": "analytics", "label": "Batch Exact Counts", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "game", "to": "scoreapi" },
    { "from": "scoreapi", "to": "stream" },
    { "from": "stream", "to": "updater" },
    { "from": "updater", "to": "db" },
    { "from": "updater", "to": "rp", "label": "pipelined ZADD" },
    { "from": "rp", "to": "rr", "label": "replication" },
    { "from": "players", "to": "lb" },
    { "from": "lb", "to": "readapi" },
    { "from": "readapi", "to": "rr" },
    { "from": "stream", "to": "pre", "label": "play events" },
    { "from": "pre", "to": "agg", "label": "partial counts" },
    { "from": "agg", "to": "rp", "label": "top-K" },
    { "from": "db", "to": "archive", "label": "period close" },
    { "from": "stream", "to": "batch", "label": "raw events" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Redis is single-threaded per instance.** A sorted set lives on one Redis node, so the busiest board's ~29,000 writes per second and its reads land on one primary. Spread boards across a Redis Cluster. The `{42}` hash tag keeps one game's keys in one slot, which is convenient for small games; for the biggest game, drop the tag so its all-time, weekly and daily boards land on different primaries instead of putting all ~87,000 writes per second on one. Pipeline the three `ZADD`s of each update, and send reads to **read replicas** ([master-slave replication](#master-slave-replication)); replica lag of a few milliseconds is fine for a leaderboard. The one-second top-100 cache in the API absorbs most reads.

**A single board too big or too hot for one node.** Options, in order of preference:

| Approach | Top 100 | My rank | Trade-off |
|---|---|---|---|
| One sorted set + replicas | One call | One call | Limited by one primary's write rate and memory |
| Shard by `player_id` into K sets | Merge K top-100 lists ([scatter-gather](supp:scatter-gather)) | Sum of `ZCOUNT` of higher scores in each shard | K calls per rank query |
| Shard by score range | Read the highest range | Sizes of higher ranges + rank inside own range | Players move between shards; ranges need rebalancing as scores grow |
| Exact top N + approximate tail | Sorted set of the top 10,000 only | Histogram percentile for everyone else | Not an exact rank for most players |

**Durability.** Redis holds derived data. If a node is lost, rebuild its boards from the Scores DB (a parallel scan by period) or by replaying the event stream; meanwhile serve from the replica that is promoted. Enable Redis persistence (append-only file) to shorten rebuilds. The Scores DB itself is [sharded](#sharding) by `player_id`.

**Skewed trending traffic.** A viral level makes one partition of a stream keyed by `item_id` hot. Use **two-stage aggregation**: pre-aggregators receive events round-robin, count locally for one second and emit `(item, partial_count)`; aggregators keyed by item then receive one message per item per pre-aggregator per second instead of every event ([stream processing](supp:batch-and-stream-processing)). Sketches from several aggregators merge by addition.

**Accuracy over the long term.** The streaming path gives fast, approximate answers; a nightly batch job over the raw events in the data lake computes exact daily counts for reporting and reconciles the approximate lists (a Lambda-style split).

**Multi-region.** Players are global but a leaderboard must have one order. Let regional Score APIs publish to their region's stream, mirror events to the leaderboard's home region, and serve read replicas in every region. Rank updates then take a cross-region hop (hundreds of milliseconds), well within the "few seconds" requirement.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you build a friends leaderboard?** Fetch the friend list (usually under a few hundred ids), read their scores with one `ZMSCORE` or from the DB, and sort in the API; no per-user sorted set is needed.
* **How do you prevent cheating?** Accept scores only from trusted game servers, validate against match data and plausible maxima, and keep the ability to remove a member (`ZREM`) and recompute.
* **How would you show rank changes ("you moved up 12 places")?** Store the rank seen in the previous session in the client or a profile cache and compare.
* **Why not `ORDER BY score DESC LIMIT 100` in SQL?** Top 100 with an index is fine, but "what is my rank" needs `COUNT(*) WHERE score > mine`, which scans a large part of the index for low-ranked players on every request.
* **What if a sketch's error is too large for the long tail?** Use the sketch only to pick candidates, then fetch exact counts for those candidates from per-item counters.
* **Could a heap alone track top K?** Only for counts that never decrease inside a fixed window; sliding windows need bucketed counts so expired events can be subtracted.

### Common mistakes

* Scanning or sorting all players on every rank request.
* Using Redis as the only copy of scores, with no rebuild path.
* Ignoring tie-breaking and out-of-order updates (`ZADD` without `GT` lets an old event lower a score).
* Deleting and rebuilding boards at midnight instead of writing to a new period key.
* Treating top-K lists from separate time buckets as exactly mergeable.
* Using a count-min sketch for anything that needs exact counts (billing, prizes).

## Source(s) and further reading

* [Redis `ZADD` command (GT/LT options)](https://redis.io/docs/latest/commands/zadd/)
* [Skip list](https://en.wikipedia.org/wiki/Skip_list)
* [Count–min sketch](https://en.wikipedia.org/wiki/Count%E2%80%93min_sketch)
* [Implementing real-time trending topics with a distributed rolling count algorithm in Storm](http://www.michael-noll.com/blog/2013/01/18/implementing-real-time-trending-topics-in-storm/) — linked from the primer
* [Probabilistic data structures](supp:probabilistic-data-structures) and [Scatter-gather](supp:scatter-gather)
* [Design Amazon's sales rank by category](primer:solutions/system_design/sales_rank/README.md)
