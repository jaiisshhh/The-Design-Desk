# Design a Social News Site (Reddit)

*A social news site is organized into topic communities. Members submit links or text posts, vote them up or down, and argue in threaded comments. Three things make it hard at scale: votes arrive far faster than posts (a viral post can draw thousands per second), every listing ("hot", "new", "top") is a ranking that shifts as votes arrive, and comment threads can be thousands of replies long and dozens of levels deep yet must render in a fraction of a second. This problem designs the counting, ranking and tree-loading machinery. Feed fan-out is covered by the primer's [Twitter timeline](primer:solutions/system_design/twitter/README.md), so we only cover what differs here.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** creates a community, or subscribes to and unsubscribes from communities
* **User** submits a post (a link or text) to a community
* **User** upvotes or downvotes a post or comment, changes the vote, or removes it
* **User** views a community's posts sorted by hot, new or top (day, week, all time)
* **User** views a post with its threaded comments, and replies to any comment at any depth
* **User** views a home feed built from the communities they subscribe to
* **Moderators and the service** remove spam and rule-breaking content
* **Service** has high availability; vote counts and rankings may lag by a few seconds

#### Out of scope

* Hosting images and video (posts store a link; media would go to object storage and a CDN)
* Search, private messages, chat, notifications and ads
* Personalized recommendations beyond subscriptions
* The details of spam classifiers (we design where they plug in)

### Constraints and assumptions

#### State assumptions

All numbers below are assumptions for this exercise, not statistics about any real site.

* **50 million** daily active users (DAU) and about 1 million communities
* Each DAU loads **20 pages** per day (feeds and threads) and casts **10 votes**
* **2 million** new posts and **20 million** new comments per day
* Average post ~2 KB (title, URL or text, metadata); average comment ~500 bytes; a vote row ~32 bytes
* A page response is ~40 KB of JSON or HTML (media comes from third-party hosts or a CDN)
* Peak traffic is 3 times the daily average; one viral post can draw **2,000 votes per second**
* Median user subscribes to 20 communities; a few subscribe to hundreds
* Targets: feed and thread pages under 200 ms at p99; a vote is visible in counts and rankings within ~10 seconds

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Page views: 50 million × 20 = **1 billion per day**
    * 1,000,000,000 / 86,400 ≈ **11,600 reads per second** on average, ~35,000 at peak
* Votes: 50 million × 10 = **500 million per day**
    * 500,000,000 / 86,400 ≈ **5,800 votes per second** on average, ~17,400 at peak
* Posts: 2 million / 86,400 ≈ **23 per second**; comments: 20 million / 86,400 ≈ **231 per second**
* Votes are the dominant write: more than 20 times as many as posts and comments combined (500 million vs 22 million)
* Storage per day
    * Posts: 2 million × 2 KB = 4 GB
    * Comments: 20 million × 500 bytes = 10 GB
    * Votes: 500 million × 32 bytes = 16 GB
    * Total ≈ **30 GB per day**, × 365 ≈ **11 TB per year**, ~33 TB with 3× replication
* Bandwidth: 1 billion × 40 KB = 40 TB per day ≈ **463 MB/s** on average and ~1.4 GB/s at peak, most of which should be served from caches

Handy conversion guide:

* 86,400 seconds per day
* 1 billion requests per day ≈ 11,600 requests per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Social news site: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Web / Mobile Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "web", "label": "API Servers", "x": 2, "y": 3 },
    { "id": "content", "type": "service", "label": "Post & Comment Svc", "x": 4, "y": 1 },
    { "id": "vote", "type": "service", "label": "Vote Service", "x": 4, "y": 3 },
    { "id": "feed", "type": "service", "label": "Listing & Feed Svc", "x": 4, "y": 5 },
    { "id": "contentdb", "type": "sql", "label": "Posts & Comments DB", "x": 6, "y": 0 },
    { "id": "votedb", "type": "nosql", "label": "Votes Store", "x": 6, "y": 2 },
    { "id": "events", "type": "stream", "label": "Vote Events", "x": 6, "y": 4 },
    { "id": "ranker", "type": "worker", "label": "Counter & Ranker", "x": 8, "y": 3 },
    { "id": "listings", "type": "cache", "label": "Listings (Redis)", "x": 6, "y": 6 },
    { "id": "objcache", "type": "cache", "label": "Object Cache", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "content", "label": "posts, comments" },
    { "from": "api", "to": "vote", "label": "votes" },
    { "from": "api", "to": "feed", "label": "listings" },
    { "from": "content", "to": "contentdb" },
    { "from": "vote", "to": "votedb", "label": "upsert" },
    { "from": "votedb", "to": "events", "label": "CDC deltas" },
    { "from": "events", "to": "ranker" },
    { "from": "ranker", "to": "contentdb", "label": "batched counts" },
    { "from": "ranker", "to": "listings", "label": "re-rank" },
    { "from": "feed", "to": "listings", "label": "top ids" },
    { "from": "feed", "to": "objcache", "label": "hydrate" }
  ]
}
```

* The **Post & Comment Service** writes communities, posts and comments to a relational **Posts & Comments DB**.
* The **Vote Service** records each user's vote in a **Votes Store** keyed by user. The store's change stream (old and new vote) yields how the vote changes the item's score, and that **delta** flows to a **Vote Events** stream. The vote path never updates the post row directly.
* The **Counter & Ranker** consumes deltas, adds them up in memory over a short window, writes one batched update per item, and re-ranks the item in precomputed **listings**: sorted sets of post ids per community and sort order.
* The **Listing & Feed Service** reads post ids from the listings, merges them for home feeds, and **hydrates** them (titles, counts, authors) from an **Object Cache** backed by the database.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User submits a post to a community

```sql
CREATE TABLE communities (
  community_id  BIGINT PRIMARY KEY,
  name          VARCHAR(32) UNIQUE NOT NULL,
  created_at    TIMESTAMP   NOT NULL
);
CREATE TABLE subscriptions (
  user_id       BIGINT NOT NULL,
  community_id  BIGINT NOT NULL,
  PRIMARY KEY (user_id, community_id)
);
CREATE TABLE posts (
  post_id       BIGINT PRIMARY KEY,            -- time-ordered unique id
  community_id  BIGINT       NOT NULL,
  author_id     BIGINT       NOT NULL,
  title         VARCHAR(300) NOT NULL,
  url           TEXT,                          -- NULL for text posts
  body          TEXT,                          -- NULL for link posts
  created_at    TIMESTAMP    NOT NULL,
  ups           INT NOT NULL DEFAULT 0,        -- written in batches by the ranker
  downs         INT NOT NULL DEFAULT 0,
  comment_count INT NOT NULL DEFAULT 0,
  status        VARCHAR(10)  NOT NULL DEFAULT 'live'   -- live, removed, spam
);
CREATE INDEX posts_new ON posts (community_id, created_at DESC);
```

```
POST /v1/communities/{name}/posts   { "title": "...", "url": "https://..." }
→ 201 { "post_id": 7391020455 }
```

The service checks posting limits (see moderation below), writes the row, and publishes a `post_created` event. The ranker adds the new post to the community's `new` and `hot` listings.

### Use case: User votes on a post or comment

```sql
-- Wide-column / key-value store, partitioned by user_id
CREATE TABLE votes (
  user_id    bigint,
  item_id    bigint,      -- post or comment id
  direction  tinyint,     -- +1 or -1; the row is deleted when the vote is removed
  voted_at   timestamp,
  PRIMARY KEY (user_id, item_id)
);
```

```
PUT    /v1/items/{item_id}/vote   { "direction": 1 }
DELETE /v1/items/{item_id}/vote
```

Partitioning by `user_id` answers "which of these 25 posts has this user voted on?" with one partition read, and lets the service read the previous vote before writing. **The difference between old and new vote is the delta**: a new upvote is `ups +1`; up to down is `ups −1, downs +1`; repeating a vote is zero. So votes are idempotent without an extra key. The read-and-write is a conditional (compare-and-set) write, so two concurrent requests cannot both use the same "previous" value.

Writing the vote and publishing the delta are two separate writes. If the publish fails after the vote is stored, a retry computes a delta of zero and the change is lost. So derive deltas from the votes store's change stream instead, using CDC with old and new images (for example DynamoDB Streams `NEW_AND_OLD_IMAGES`), or use a transactional outbox. The nightly recompute stays as a backstop.

**Counting at high volume.** Doing `UPDATE posts SET ups = ups + 1` per vote means 17,400 row updates per second at peak, and a viral post's 2,000 votes per second all queue on **one row lock**. Two standard fixes ([hot keys](supp:topics/partitioning-in-depth#hot-spots-celebrity-keys-and-salting)):

| Approach | How it works | Trade-off |
|---|---|---|
| **Batched counters** (our choice) | Deltas go to a log partitioned by `item_id`. One consumer owns each partition, sums deltas in memory for 1–5 s, then writes `ups = ups + 1830` once | One write per hot item per window; counts lag by the window; needs a durable log so a crashed consumer can replay |
| **Sharded counters** | N sub-counter rows per item; each vote increments a random one; reads sum all N | No pipeline needed; reads cost N lookups; N must be chosen per item |

The consumer commits its log offset only after the batch is written, so a crash in between replays deltas and can apply them twice. Counts can therefore drift upward unless the writes are made idempotent: either record the last applied offset with each write, or let a nightly job recompute counts from the votes table. Readers see counts a few seconds old, which this product tolerates.

### Use case: User views a community sorted by hot, new or top

**New** is simply `created_at DESC`, served by the `posts_new` index or by the listing cache.

**Hot** has to balance two things: how much people like a post and how fresh it is. Reddit's open-sourced code (linked below) uses a formula of this shape:

```
s     = ups − downs
hot   = sign(s) · log10(max(|s|, 1)) + (created_at − epoch) / 45000
```

* `log10` makes votes count less and less: the first 10 net votes are worth as much as the next 90, and those as much as the next 900.
* The second term grows with the **post's creation time**. Every 45,000 seconds (12.5 hours) of "youth" is worth one point, which is the same as a factor of 10 in net votes.
* The epoch is any fixed reference time. It only keeps the numbers small.

```python
from math import log10

EPOCH = 1_134_028_003      # a fixed reference time in seconds
DECAY = 45_000             # seconds of age worth a factor of 10 in net votes

def hot(ups: int, downs: int, created_at: float) -> float:
    s = ups - downs
    order = log10(max(abs(s), 1))
    sign = (s > 0) - (s < 0)
    return round(sign * order + (created_at - EPOCH) / DECAY, 7)

if __name__ == "__main__":
    t0 = 1_765_000_000                     # some moment in late 2025
    a = hot(1_100, 100, t0)                # net +1000, posted at t0
    b = hot(20, 10, t0 + 43_200)           # net +10, posted 12 hours later
    c = hot(120, 10, t0 + 43_200)          # net +110, posted 12 hours later
    assert a > b and c > a                 # a ≈ 14024.600, b ≈ 14023.560, c ≈ 14024.601
```

**Worked example.** Post A has 1,000 net votes. Post B was submitted 12 hours (43,200 s) later and has 10. A's vote term is log10(1000) = 3 and B's is log10(10) = 1, a gap of 2 points in A's favour. B's youth is worth 43,200 / 45,000 = 0.96 points, so A still leads by 2 − 0.96 = 1.04. For B to catch up it needs log10(s) = 3 − 0.96 = 2.04, so s = 10^2.04 ≈ **110 net votes**. A post half a day younger needs only about a ninth of the votes to rank level.

A property that matters for the system: **the score depends on creation time, not on "now".** Newer posts simply start higher, so a post's score changes only when a vote arrives. Formulas that divide by current age, such as `votes / (age + 2)^1.8`, force continuous recomputation; this one lets us keep **precomputed sorted listings** and touch an entry only on a vote.

```
Redis sorted sets, one per community and sort (capped at 1,000 entries):
  listing:{community_id}:hot        member = post_id, score = hot(...)
  listing:{community_id}:new        score = created_at
  listing:{community_id}:top:day    score = ups − downs  (also :week, :all)
```

The ranker updates entries with `ZADD` after each batch and trims with `ZREMRANGEBYRANK`. A page is `ZREVRANGE listing:{id}:hot 0 24` plus a multi-get from the object cache; listings can always be rebuilt from the database. "Top of the day/week" ranks posts created in that window by net score; a periodic job removes entries whose `created_at` has left the window, using the `new` listing to find them.

### Use case: User views a post with threaded comments

```sql
CREATE TABLE comments (
  post_id     BIGINT NOT NULL,
  comment_id  BIGINT NOT NULL,
  parent_id   BIGINT,                 -- NULL for a top-level comment
  author_id   BIGINT NOT NULL,
  body        TEXT   NOT NULL,
  ups         INT NOT NULL DEFAULT 0,
  downs       INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL,
  status      VARCHAR(10) NOT NULL DEFAULT 'live',
  PRIMARY KEY (post_id, comment_id)   -- the whole thread lives in one partition
);
```

Ways to store a tree in a database:

| Model | Read a subtree | Insert a reply | Fits here? |
|---|---|---|---|
| Adjacency list (`parent_id`) | Recursive query, one level at a time | O(1) | Yes, with the skeleton below |
| Materialized path (`0001.0004.0002`) | Prefix range scan | O(1), path from parent | Good for "continue this thread" |
| Closure table (every ancestor–descendant pair) | One join | O(depth) rows | Many extra rows per reply |
| Nested sets (left/right numbers) | One range query | Renumbers much of the tree | No: replies arrive constantly |

Querying level by level on every view is too slow, and we never show the whole thread anyway. Instead we cache a compact **comment skeleton** per post: `(comment_id, parent_id, rank)` for every comment, ~24 bytes each (50,000 comments ≈ 1.2 MB). On page load the service sorts each comment's children, walks depth-first and picks the first 200, stopping at a depth limit ("continue this thread") and leaving cut-off branches behind "load more comments". Only those 200 bodies are fetched from the object cache.

```python
from collections import defaultdict

def visible_comments(skeleton, limit=200, max_depth=8):
    """skeleton: (comment_id, parent_id or None, rank) rows for one post.
    Returns the ids to render in display order, the ids whose replies sit
    deeper than max_depth ("continue this thread"), and how many subtrees
    were cut off by the limit ("load more comments")."""
    children = defaultdict(list)
    for cid, parent, rank in skeleton:
        children[parent].append((rank, cid))
    for kids in children.values():
        kids.sort(key=lambda k: (-k[0], k[1]))      # best first; id breaks ties

    shown, too_deep = [], []
    stack = [(cid, 0) for _, cid in reversed(children[None])]
    while stack and len(shown) < limit:
        cid, depth = stack.pop()                     # depth-first, best child first
        shown.append(cid)
        kids = children.get(cid, [])
        if kids and depth + 1 >= max_depth:
            too_deep.append(cid)
            continue
        stack.extend((k, depth + 1) for _, k in reversed(kids))
    return shown, too_deep, len(stack)

if __name__ == "__main__":
    skeleton = [(1, None, 0.9), (2, None, 0.5), (3, 1, 0.2),
                (4, 1, 0.8), (5, 4, 0.7), (6, 5, 0.1)]
    assert visible_comments(skeleton) == ([1, 4, 5, 6, 3, 2], [], 0)
    assert visible_comments(skeleton, max_depth=2) == ([1, 4, 3, 2], [4], 0)
    assert visible_comments(skeleton, limit=3) == ([1, 4, 5], [], 3)
```

* **Rank for comments.** "Top" (net votes) favours old comments, and plain ratio lets 1 up/0 down beat 90 up/10 down. A "best" sort ranks by the **lower bound of the Wilson score interval** on the upvote fraction, rewarding a high ratio backed by enough votes ([Evan Miller's explanation](https://www.evanmiller.org/how-not-to-sort-by-average-rating.html)).
* **Updates.** A new reply is appended to the cached skeleton (or invalidates it); rank changes arrive with the ranker's batches, seconds later.
* **"Continue this thread"** requests `GET /v1/posts/{id}/comments?root={comment_id}` and runs the same walk on that subtree.

### Use case: User views their home feed

A large community has millions of subscribers, so fan-out on write (the primer's [Twitter design](primer:solutions/system_design/twitter/README.md)) would cost millions of writes per post, and the copies would go stale as hot scores change. **Fan-out on read** fits better: per-community listings already exist and are shared by every reader.

1. Load the user's subscriptions (cached). Above ~100, take the 100 most active and sample the rest.
2. Read the top 50 of each `listing:{id}:hot` with scores, pipelined per Redis shard.
3. **K-way merge** by hot score with a heap; keep the top 25. Scores share one formula, so they are comparable, but small communities would never surface next to huge ones, so add a per-community normalization or quota.
4. Return a cursor `(last_score, last_post_id)`; the next page asks each listing for entries below it (`ZREVRANGEBYSCORE`). Scores move, so a post can occasionally repeat; the client drops ids already shown.

Logged-out users get a default front page: one shared listing maintained by the ranker, so a single cache read.

### Use case: Moderators and the service remove spam

* **Before writing:** per-account and per-IP [rate limits](supp:rate-limiting), stricter for new or low-reputation accounts, plus community rules (minimum account age, blocked domains).
* **After writing:** create and vote events also flow to **anti-spam consumers** (classifiers, duplicate-link and vote-ring detection). They act asynchronously, setting `status = 'spam'` and removing items from listings, so they never slow the write path.
* **Suspicious votes** are recorded (the voter sees them) but weighted zero by the aggregator, which avoids tipping off manipulators.
* **Moderator actions** (remove, lock, ban) emit events too; the ranker drops removed items and caches are invalidated.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Social news site: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (logged-out)", "x": 1, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 4 },
    { "id": "api", "type": "web", "label": "API Tier (xN)", "x": 2, "y": 3 },
    { "id": "content", "type": "service", "label": "Post & Comment Svc", "x": 4, "y": 1 },
    { "id": "vote", "type": "service", "label": "Vote Service", "x": 4, "y": 3 },
    { "id": "feed", "type": "service", "label": "Listing & Feed Svc", "x": 4, "y": 5 },
    { "id": "contentdb", "type": "sql", "label": "Content DB shards", "x": 6, "y": 0 },
    { "id": "votedb", "type": "nosql", "label": "Votes (by user)", "x": 6, "y": 2 },
    { "id": "log", "type": "stream", "label": "Event Log (Kafka)", "x": 6, "y": 4 },
    { "id": "agg", "type": "worker", "label": "Vote Aggregators", "x": 8, "y": 3 },
    { "id": "spam", "type": "worker", "label": "Anti-spam & Mod", "x": 8, "y": 5 },
    { "id": "listings", "type": "cache", "label": "Listings (Redis)", "x": 6, "y": 6 },
    { "id": "objcache", "type": "cache", "label": "Thread/Object Cache", "x": 8, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "logged-out" },
    { "from": "cdn", "to": "lb", "label": "miss" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "content" },
    { "from": "api", "to": "vote" },
    { "from": "api", "to": "feed" },
    { "from": "content", "to": "contentdb" },
    { "from": "content", "to": "log", "label": "created" },
    { "from": "vote", "to": "votedb" },
    { "from": "votedb", "to": "log", "label": "CDC deltas" },
    { "from": "log", "to": "agg" },
    { "from": "log", "to": "spam" },
    { "from": "agg", "to": "contentdb", "label": "batched counts" },
    { "from": "agg", "to": "listings", "label": "re-rank" },
    { "from": "spam", "to": "listings", "label": "remove" },
    { "from": "feed", "to": "listings" },
    { "from": "feed", "to": "objcache" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Vote write volume.** ~17,400 upserts per second at peak suits a partitioned key-value or [wide-column store](#wide-column-store). The event log is partitioned by `item_id`, so one aggregator owns each item's counter. An item hotter than one partition gets its key salted across a few partitions, with partial counts summed in the ranker. Log retention lets a failed aggregator replay ([messaging in depth](supp:topics/messaging-in-depth)). To bound storage, archive posts after some months: voting closes and vote rows move to cold storage.

**2. Content database.** Writes are modest (~250 per second) but data grows ~14 GB per day. [Shard](#sharding) posts and comments by `post_id`, so a thread stays on one shard; keep `communities` and `subscriptions` in small replicated databases; serve reads from [replicas](#master-slave-replication) and, mostly, caches.

**3. Listings in Redis.** 1 million communities × 5 sorted sets × up to 1,000 entries × ~50 bytes is at most about 250 GB, in practice much less because most communities are small. Shard by `community_id` with Redis Cluster and keep replicas ([distributed caching](supp:topics/distributed-caching)). Listings are derived data: if a shard is lost, rebuild it from the database (`posts_new` index, counts). With posts sharded by `post_id`, a community's posts are spread over every shard, so a rebuild queries all of them ([scatter-gather](supp:scatter-gather)), acceptable for a rare repair. Alternatively, shard posts by `community_id` and comments by `post_id`: a rebuild then reads one shard, and each thread's comments still stay together.

**4. Hot threads.** A viral thread can draw tens of thousands of readers a second.

* **Split shared from personal data.** The thread (post, skeleton, top 200 bodies) is the same for everyone; the user's votes and mod controls come in a small second request, so the large part is cacheable.
* **Logged-out traffic** gets whole pages from the [CDN](supp:topics/cdn-in-depth) with a short TTL (say 30 s); logged-in traffic uses the thread cache via [cache-aside](#cache-aside).
* **Stampedes and hot keys:** coalesce rebuilds so one request hits the database when a hot entry expires ([cache stampede](supp:cache-eviction-and-failures#failure-mode-1-cache-stampede-thundering-herd)), and replicate the hottest keys or keep a short in-process copy ([hot keys](supp:cache-eviction-and-failures#failure-mode-4-hot-keys)).
* Invalidate after the commit ([delete after the commit](supp:topics/distributed-caching#delete-after-the-commit-not-before)); a new reply may appear seconds late.

**5. Home feed cost.** If a third of ~35,000 peak page views are home feeds touching 50 listings each, that is ~580,000 Redis reads per second before batching. Pipeline per shard, cache each user's merged first page for 1–2 minutes, and cap communities merged, accepting slightly stale feeds for heavy subscribers.

**6. Anti-spam off the write path.** Classifiers consume the log at their own pace; if they lag, spam stays visible a little longer but posting never blocks. Only cheap checks (rate limits, blocklists) are synchronous.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not update `posts.ups` on every vote?** A viral post's votes would serialize on one row lock. Batching per item turns 2,000 writes per second into one per window.
* **How do you stop a user voting twice?** The `(user_id, item_id)` primary key holds at most one vote, so a repeated vote changes nothing. Deltas come from the votes store's change stream (old and new vote) or a transactional outbox, so a retried request emits no extra delta and a failed publish cannot lose one.
* **Why does the hot formula use creation time instead of age?** Scores then change only on votes, so precomputed sorted listings stay valid without periodic recomputation.
* **How would you add a "rising" sort?** Rank recent posts by their vote rate over the last hour, using windowed counts like the trending top-k in the leaderboard problem.
* **How do you show exact counts?** Usually you don't need to. If required, read the batched count plus the aggregator's not-yet-flushed delta, or recompute from the votes table.
* **What if a thread has 200,000 comments?** The skeleton grows to ~5 MB, so page it by top-level comment: store and cache the skeleton per top-level subtree, with a separate ranked list of top-level ids.

### Common mistakes

* Incrementing a counter row synchronously for every vote and ignoring the hot-row problem.
* Using a time-decay formula based on "now" and then having to recompute every score every few minutes.
* Loading a comment tree with one query per level, or loading the whole tree when the page shows 200 comments.
* Fanning every post out to millions of subscribers' feeds when per-community listings can be merged at read time.
* Mixing per-user state (my votes) into the shared thread page, which makes it uncacheable.
* Running spam checks synchronously in the write path.

## Source(s) and further reading

* [Reddit's open-sourced ranking code (`_sorts.pyx`, hot and confidence sorts)](https://github.com/reddit-archive/reddit/blob/master/r2/r2/lib/db/_sorts.pyx)
* [Evan Miller: How Not To Sort By Average Rating](https://www.evanmiller.org/how-not-to-sort-by-average-rating.html)
* [Binomial proportion confidence interval (Wilson score interval)](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval)
* [Redis sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/)
* [PostgreSQL `ltree` (materialized paths)](https://www.postgresql.org/docs/current/ltree.html)
* [Design the Twitter timeline and search](primer:solutions/system_design/twitter/README.md) (fan-out) and [Design a Real-Time Leaderboard and Top-K Service](supp:problems/leaderboard-top-k)
