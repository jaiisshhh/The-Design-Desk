# Design a Ranked News Feed (Facebook)

*A news feed shows each person a page of stories from their friends, groups and followed pages. The primer's [Twitter timeline](primer:solutions/system_design/twitter/README.md) solves the reverse-chronological version: fan out each tweet to followers' lists and read the list back in order. A **ranked** feed is a different problem. The order is decided at read time by a model that scores which stories this viewer will care about most, using signals that change by the minute (new comments, the viewer's recent activity). Each feed request becomes a fan-out to many services under a strict latency budget: gather candidates, check privacy, fetch features, score, aggregate, then serve stable pages. The primer's [social graph solution](primer:solutions/system_design/social_graph/README.md) covers looking up connections; this problem builds the ranking pipeline on top of it.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** opens the feed and gets a ranked page of stories from friends, groups and followed pages
* **User** scrolls, and later pages continue the same ranking without duplicates or gaps
* **Service** merges related activity into one story ("Ana and 4 other friends liked this") and never shows the same post twice on a page
* **Service** does not show stories the user has already seen, unless there is significant new activity on them
* **Service** checks privacy at read time: a story appears only if the viewer may see it *now*
* **User**'s new post becomes eligible for friends' feeds within a minute
* **Service** answers within its latency budget even when a dependency is slow, by degrading rather than failing

#### Out of scope

* Training the ranking models (an offline ML pipeline; we only serve them)
* Ads, which a separate system blends into the ranked list
* Creating posts and storing media (see [the photo sharing design](supp:problems/photo-sharing))
* Notifications, friend suggestions and content moderation

### Constraints and assumptions

#### State assumptions

These are assumptions for the exercise, not figures about any real service.

* 1 billion daily active users (DAU), with 10 feed sessions each per day
* 1.5 pages per session on average (15 page requests per DAU per day)
* A viewer has ~300 friends and ~50 groups and pages
* Inventory: ~1,500 candidate items per viewer from the last 2 days (posts plus friends' notable activity)
* The first ranking pass narrows the inventory to 500; the heavy model scores those 500; a page shows 10 stories
* ~100 features per candidate, 4 bytes each
* 500 million new posts per day, ~1 KB of metadata each
* A viewer sees ~100 stories per day; seen-state is kept for 7 days
* Target: p99 server latency of **500 ms** for the first page, 100 ms for later pages
* Peak traffic is 2× the daily average

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Page requests: 1 billion × 15 = 15 billion per day ≈ **174,000 per second**, ~350,000 at peak
* Full rankings (first page of a session): 10 billion per day ≈ **116,000 per second**, ~231,000 at peak. The other 5 billion pages are read from the ranked-feed cache.
* First-pass scores: 116,000 × 1,500 ≈ **174 million candidate scores per second**
* Heavy-model scores: 116,000 × 500 ≈ **58 million per second**. This is why the first pass must be cheap and the heavy pass bounded.
* Feature traffic: 500 × 100 × 4 bytes = 200 KB per ranking; × 116,000 ≈ **23 GB/s** of internal reads
* Post metadata: 500 million × 1 KB = 500 GB per day ≈ 183 TB per year
* Ranked-feed cache: a session's ranked list is 500 ids × 16 bytes (id + score) = 8 KB. Sessions live 30 minutes: 10 billion × 1,800 s / 86,400 s ≈ 208 million live sessions × 8 KB ≈ **1.7 TB**
* Seen-state: 7 days × 100 = 700 items per user; a Bloom filter sized for 1,000 items at a 1% false-positive rate needs ~9.6 bits per item ≈ 1.2 KB. × 1 billion users ≈ **1.2 TB**
* Seen times for revival: 700 × (8-byte object id + 1-byte hour within the 7-day window, since 168 hours < 256) ≈ 6.3 KB per user. × 1 billion users ≈ **6.3 TB**

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Ranked news feed: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "agg", "type": "service", "label": "Feed Aggregator", "x": 2, "y": 3 },
    { "id": "rfc", "type": "cache", "label": "Ranked Feed Cache", "x": 2, "y": 6 },
    { "id": "cand", "type": "service", "label": "Candidate Retrieval", "x": 4, "y": 1 },
    { "id": "priv", "type": "service", "label": "Privacy Check", "x": 4, "y": 3 },
    { "id": "feat", "type": "cache", "label": "Feature Store", "x": 4, "y": 5 },
    { "id": "graph", "type": "nosql", "label": "Social Graph Store", "x": 6, "y": 0 },
    { "id": "act", "type": "nosql", "label": "Activity Index", "x": 6, "y": 2 },
    { "id": "rank", "type": "service", "label": "Ranking Service", "x": 6, "y": 5 },
    { "id": "posts", "type": "nosql", "label": "Post Store", "x": 4, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "agg" },
    { "from": "agg", "to": "rfc", "label": "pages 2+" },
    { "from": "agg", "to": "cand", "label": "1. candidates" },
    { "from": "cand", "to": "graph", "label": "sources" },
    { "from": "cand", "to": "act", "label": "recent items" },
    { "from": "agg", "to": "priv", "label": "2. filter" },
    { "from": "agg", "to": "feat", "label": "3. features" },
    { "from": "agg", "to": "rank", "label": "4. score" },
    { "from": "agg", "to": "posts", "label": "5. hydrate" }
  ]
}
```

* The **Feed Aggregator** orchestrates every first-page request. It has a deadline for the whole request and a smaller one for each stage.
* **Candidate Retrieval** reads the viewer's sources (friends, groups, pages) from the **Social Graph Store**. It then reads each source's recent items from the **Activity Index**, a per-author list of recent posts and notable actions.
* The **Privacy Check** removes what the viewer may not see. The aggregator merges duplicates into stories, fetches features from the **Feature Store** and asks the **Ranking Service** for scores.
* The ranked list is stored in the **Ranked Feed Cache** under a feed-session id. The first page is hydrated from the **Post Store**, and later pages read further slices of the stored list.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Service generates candidates

**Why pull, not push?** In the Twitter design, fan-out on write precomputes each follower's ordered list. A ranked feed throws that order away on every request. The inventory also changes in ways a push cannot anticipate: an old post comes back because a close friend just commented on it. So we **pull** at read time from per-author activity lists, and push only where it pays off.

| | Push (fan-out on write) | Pull (fan-out on read) | Hybrid |
|---|---|---|---|
| Write cost | One insert per follower | One insert per author | Push for most authors |
| Read cost | One list read | ~350 list reads | One list plus a few big sources |
| Reacts to new activity on old posts | Poorly | Naturally | Naturally for pulled sources |
| Large pages and celebrities | Expensive | Cheap | Pulled |

We choose **pull from an activity index**, with an optional pushed "inbox" for viewers whose sources are very active. Meta's 2021 engineering post on feed ranking describes a similar inventory: posts from friends, groups and pages, including unseen posts from earlier sessions and older posts revived by new comments.

```text
Activity Index (sharded by author_id; Redis-style sorted sets or a wide-column table)
  act:{author_id} → sorted set, score = event time, last 48 h, capped at 200 entries
                    member = "{verb}:{object_id}:{actor_id}"      e.g. "liked:p9921:u17"

Social Graph Store (objects and typed associations, read through a cache)
  assoc:{user_id}:friend   → [(friend_id, since)]
  assoc:{user_id}:member   → [(group_id, since)]
  assoc:{user_id}:follows  → [(page_id, since)]
```

TAO, Facebook's graph store described in its 2013 USENIX paper, has this shape: **objects** and typed **associations** between them, served from a read-optimised cache tier in front of sharded MySQL. Our graph store borrows the model, not the internals.

Retrieval multi-gets ~350 `act:` keys. Grouped by shard, that is one batched call per shard, issued in parallel. A shard that misses its deadline is skipped, and the page simply has fewer candidates from that shard ([scatter-gather](supp:scatter-gather)).

### Use case: Service merges activity into stories

Before ranking, candidates are grouped by the **object** they point at. "Ana liked p9921", "Bo liked p9921" and "Cy commented on p9921" become one story about p9921 with three actors. Aggregating before ranking means the model scores the unit the viewer will see, with "number of friends involved" as a feature.

```python
from collections import defaultdict


def aggregate(candidates):
    """Group candidate actions by object: one story per object, newest actors first."""
    by_object = defaultdict(list)
    for c in candidates:
        by_object[c["object_id"]].append(c)
    stories = []
    for object_id, acts in by_object.items():
        acts.sort(key=lambda a: a["ts"], reverse=True)
        actors = list(dict.fromkeys(a["actor_id"] for a in acts if a["verb"] != "posted"))
        stories.append({"object_id": object_id, "actors": actors,
                        "verbs": sorted({a["verb"] for a in acts}), "latest_ts": acts[0]["ts"]})
    return stories


def headline(actors, verb, names):
    if not actors:
        return None
    others = len(actors) - 1
    if others == 0:
        return f"{names[actors[0]]} {verb} this"
    return f"{names[actors[0]]} and {others} other friend{'s' if others > 1 else ''} {verb} this"


if __name__ == "__main__":
    acts = [{"object_id": "p1", "actor_id": a, "verb": "liked", "ts": t}
            for a, t in [("ana", 5), ("bo", 9), ("cy", 7), ("ana", 8), ("di", 3), ("ed", 1)]]
    acts.append({"object_id": "p2", "actor_id": "fay", "verb": "posted", "ts": 6})
    stories = {s["object_id"]: s for s in aggregate(acts)}
    assert stories["p1"]["actors"] == ["bo", "ana", "cy", "di", "ed"]   # deduplicated, newest first
    assert stories["p2"]["actors"] == []                                # a plain post
    names = {a: a.title() for a in ["ana", "bo", "cy", "di", "ed"]}
    assert headline(stories["p1"]["actors"], "liked", names) == "Bo and 4 other friends liked this"
```

Deduplication also spans pages. The session keeps the set of object ids already served, so a post shared by two friends appears once, not on page 1 and again on page 3.

### Use case: Service ranks the stories

Ranking is a funnel of passes, each more expensive per item and run on fewer items. Meta's 2021 post describes the same shape (Meta numbers them Pass 0–2): a lightweight first pass that narrows the inventory to roughly 500 posts, a main pass with neural models, and a final pass that applies contextual rules such as content-type diversity.

1. **Pass 1 (cheap).** A small model or a hand-tuned formula over a few precomputed features: affinity between viewer and author, story age, and engagement so far. It keeps the top 500 of ~1,500.
2. **Feature fetch.** One batched read from the Feature Store for the 500 survivors. Viewer features (recent activity, preferred content types) are fetched once per request, and item features once per item.
3. **Pass 2 (heavy).** The model predicts the probability of each action (like, comment, share, hide). These predictions combine into one score, `score = Σ weight(action) × P(action)`. A negative weight for "hide" pushes unwanted stories down. Inference runs in batches on a dedicated model-serving fleet.
4. **Pass 3 (contextual).** Rules over the whole list: no two consecutive stories from the same author, a mix of content types, and the viewer's own new post pinned near the top.

The pass has a **time budget**. Whatever the heavy model has not scored when the budget runs out keeps its pass-1 order *after* the scored items. Mixing scores from two different models in one sort would be meaningless.

```python
WEIGHTS = {"like": 1.0, "comment": 4.0, "share": 6.0, "hide": -20.0}   # assumed values


def score(predictions):
    return sum(WEIGHTS[action] * p for action, p in predictions.items())


def diversify(ranked):
    """Greedy pass 3: avoid the same author twice in a row when possible."""
    out, pending = [], list(ranked)
    while pending:
        pick = next((i for i, s in enumerate(pending)
                     if not out or s["author"] != out[-1]["author"]), 0)
        out.append(pending.pop(pick))
    return out


def rank(stories, heavy_model, budget_s, clock, keep=500, batch=100):
    pool = sorted(stories, key=lambda s: s["light_score"], reverse=True)[:keep]   # pass 1
    deadline = clock() + budget_s
    scored, i = [], 0
    while i < len(pool) and clock() < deadline:                                    # pass 2
        scored += [(score(heavy_model(s)), s) for s in pool[i:i + batch]]
        i += batch
    ranked = [s for _, s in sorted(scored, key=lambda t: t[0], reverse=True)]
    return diversify(ranked + pool[i:])      # unscored tail keeps its pass-1 order


if __name__ == "__main__":
    authors = ["a", "b", "a", "b", "b", "a"]                      # author of story 0..5
    stories = [{"id": n, "author": authors[n], "light_score": 10 - n} for n in range(6)]
    model = lambda s: {"like": 0.1 * s["id"], "hide": 0.0}       # heavy model prefers higher ids
    ticks = iter([0.0, 0.0, 99.0])                                # fake clock: one batch, then late
    out = rank(stories, model, budget_s=1.0, clock=lambda: next(ticks), batch=4)
    assert [s["id"] for s in out] == [3, 2, 1, 0, 4, 5]          # 0-3 re-ranked; 4-5 unscored, pass-1 order
    out = rank(stories, model, budget_s=1.0, clock=lambda: 0.0)   # ample time: all scored
    assert [s["id"] for s in out] == [5, 4, 2, 3, 0, 1]          # 4 and 3 (both by b) are split up
```

### Use case: User scrolls to later pages

Offset pagination (`?page=2`) breaks for a ranked feed. Re-ranking on every page shifts items as scores change, so the user sees some stories twice and never sees others. Instead, the **first page ranks once and stores the result**:

```text
GET /v1/feed?limit=10
→ {"stories": [...10 hydrated stories...], "cursor": "eyJzIjoiZnM...sig"}

GET /v1/feed?limit=10&cursor=eyJzIjoiZnM...sig
→ {"stories": [...next 10...], "cursor": "..."}

Ranked Feed Cache:  feed_session:{session_id} → {viewer_id, ranked: [(object_id, score) × 500],
                                                 served: {object_ids}, model_version}   TTL 30 min
cursor = base64({"s": session_id, "pos": 20}) + HMAC signature
```

* The cursor is **opaque and signed**, so clients cannot forge a position or read another viewer's session. The server checks that the session belongs to the caller.
* Later pages are cheap: slice the next 10 ids, run the privacy check again (things change within 30 minutes), and hydrate.
* When the slice runs out, the server ranks again, excluding everything in `served`. When the session has expired, a new session starts and relies on the Seen Store to avoid repeats; stories that were served but never seen may come back, which is intended.
* Fresh posts that arrive mid-session are **not** inserted into positions the user has already scrolled past. The client shows a "new posts" button that starts a new session.

### Use case: Service filters what the user has already seen

*Served* is not *seen*: a story that was returned but never scrolled into view should be allowed back. The client logs an **impression** when a story is on screen long enough (for example, half visible for half a second; an assumption). Impressions flow through the event pipeline into a **Seen Store**:

* `seen:{user_id}` → a Bloom filter of object ids for the last 7 days (~1.2 KB per user, Step 1), rebuilt daily from the impression log so old entries age out ([Bloom filters](supp:probabilistic-data-structures#bloom-filters--definitely-not-or-probably-yes)).
* A false positive hides an unseen story about 1% of the time. That is acceptable for a feed, and the filter never wrongly shows a seen story.
* **Revival:** a seen story comes back if it has significant new activity since the viewer saw it, for example three new comments from friends. The seen time is needed for this, so the Seen Store also keeps an exact map `seen_at:{user_id}` → `{object_id: seen_hour}` for the full 7-day window (~6.3 KB per user, ~6.3 TB in total, Step 1). An hour fits in one byte and is precise enough to count the activity since the view. The Bloom filter stays the fast check on every ranking; the exact map is read only for the few filtered-out stories that have significant new activity.

### Use case: Service checks privacy at read time

Checking only when a story enters the inventory is not enough, because permissions change after the fact. An author narrows a post's audience, someone unfriends or blocks the viewer, a post is deleted, or the viewer leaves a group. So every story is checked **at read time, for this viewer, now**:

* **Post audience:** public, friends, friends of friends, a custom list, or group members only.
* **Blocks** in either direction, deactivated authors and deleted objects.
* **Every actor in an aggregated story:** "Bo liked this" is shown only if Bo's like is visible to the viewer. If it is not, Bo is removed from the actor list. If the post itself is not visible to the viewer, the whole story is dropped, whatever its actors. If the post is visible but the story was a candidate only because of friends' actions, it is dropped when no visible actor remains.

The check runs in batches after aggregation (one call for the whole candidate set) and again for each later page. It **fails closed**: if the privacy service times out, the affected stories are dropped, never shown unchecked. Cache the *inputs* (friend lists, block lists, group membership), invalidated by graph change events, rather than the yes/no decisions, which go stale in ways that are hard to track.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Ranked news feed: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "agg", "type": "service", "label": "Feed Aggregator", "x": 2, "y": 3 },
    { "id": "seen", "type": "cache", "label": "Seen Store", "x": 2, "y": 1 },
    { "id": "rfc", "type": "cache", "label": "Ranked Feed Cache", "x": 2, "y": 5 },
    { "id": "cand", "type": "service", "label": "Candidate Retrieval", "x": 4, "y": 1 },
    { "id": "priv", "type": "service", "label": "Privacy Check", "x": 4, "y": 3 },
    { "id": "feat", "type": "cache", "label": "Feature Store", "x": 4, "y": 5 },
    { "id": "posts", "type": "nosql", "label": "Post Store + Cache", "x": 4, "y": 7 },
    { "id": "graph", "type": "nosql", "label": "Graph Store (TAO-like)", "x": 6, "y": 0 },
    { "id": "act", "type": "nosql", "label": "Activity Index", "x": 6, "y": 2 },
    { "id": "rank", "type": "service", "label": "Ranking (model fleet)", "x": 6, "y": 5 },
    { "id": "stream", "type": "stream", "label": "Activity Events", "x": 8, "y": 3 },
    { "id": "featjobs", "type": "worker", "label": "Feature Pipelines", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "agg" },
    { "from": "agg", "to": "seen" },
    { "from": "agg", "to": "rfc", "label": "session list" },
    { "from": "agg", "to": "cand" },
    { "from": "cand", "to": "graph", "label": "sources" },
    { "from": "cand", "to": "act", "label": "recent items" },
    { "from": "agg", "to": "priv" },
    { "from": "priv", "to": "graph", "label": "audience, blocks" },
    { "from": "agg", "to": "feat" },
    { "from": "agg", "to": "rank", "label": "batched scoring" },
    { "from": "agg", "to": "posts", "label": "hydrate" },
    { "from": "posts", "to": "stream", "label": "CDC" },
    { "from": "stream", "to": "act", "label": "index" },
    { "from": "stream", "to": "featjobs" },
    { "from": "featjobs", "to": "feat", "label": "fresh counters" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. Tail latency across the fan-out.** One first-page request touches hundreds of activity shards plus the graph, privacy, feature, ranking and post services. The slowest call decides the total. If each shard is slow 1% of the time, a request touching 100 shards meets at least one slow shard with probability 1 − 0.99¹⁰⁰ ≈ **63%** ([tail latency](supp:scatter-gather#tail-latency-the-slowest-shard-decides)). Mitigations:

* Give each stage its own deadline and accept **partial results**. A missing shard costs a few candidates, not the page.
* Send **hedged requests** to a second replica when the first has not answered by about the 95th-percentile latency.
* **Batch per shard** to cut the number of calls, and run independent stages in parallel (seen-state and viewer features while candidates load).

An example budget for the 500 ms p99:

| Stage | Budget |
|---|---|
| Authenticate, load session context | 10 ms |
| Candidate retrieval (graph + activity, in parallel) | 80 ms |
| Aggregate, seen filter, privacy batch | 40 ms |
| Pass 1 (cheap, precomputed features) | 30 ms |
| Feature fetch for 500 survivors | 80 ms |
| Pass 2 heavy scoring | 120 ms |
| Pass 3, ads blending | 30 ms |
| Hydration (post bodies, authors, counts) | 60 ms |
| Headroom | 50 ms |

**2. Ranking compute (58 million heavy scores per second).** Cap the inventory, keep pass 1 cheap, batch inference on dedicated hardware, and compute the viewer's embedding once per request. Under overload, **shed load gracefully**: shrink the pass-2 pool, then fall back to pass-1 order, then to a cached or chronological feed ([load shedding and graceful degradation](supp:resilience-patterns#load-shedding-and-graceful-degradation)).

**3. Feature freshness.** Engagement counts ("comments in the last hour") come from **stream processing** over activity events into the Feature Store ([batch and stream processing](supp:batch-and-stream-processing)). Features may lag by seconds, and the model tolerates that. Training and serving must compute features the same way, or the model sees different numbers live than it learned on.

**4. Caching the ranked feed.** The Ranked Feed Cache (~1.7 TB) makes later pages cheap and keeps them stable. Two refinements:

* **Precompute** the first page for viewers likely to open the app soon (say, after a push notification). This trades compute on sessions that never happen for lower latency.
* **Invalidate** on events that must show immediately: the viewer's own post, or a block, which also triggers the privacy re-check.

Post bodies and graph lists sit in large [distributed caches](supp:topics/distributed-caching). Facebook's memcache paper (NSDI 2013) describes running such caches at this scale.

**5. Hot sources.** A page with millions of followers has one activity list read by millions of viewers. Replicate hot keys across cache nodes and keep a short-lived in-process copy in Candidate Retrieval ([hot keys](supp:cache-eviction-and-failures#failure-mode-4-hot-keys)).

**6. Write path.** A new post lands in the Post Store. Change data capture publishes it to the activity stream, which appends it to the author's activity list, usually within seconds. That meets the one-minute freshness goal without fan-out to every friend ([event-driven architecture](supp:event-driven-architecture)).

**7. Regions.** Serve feeds from the viewer's nearest region using replicated graph, activity and post data. Replication lag means a friend's post may appear a few seconds later on another continent, which is acceptable. Privacy-critical changes (blocks) also invalidate the session caches in every region ([multi-region](supp:multi-region-and-disaster-recovery)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How do you offer a chronological "Following" view?** Reuse the same candidates and privacy filter, skip passes 1–3 and sort by time; the cursor can then be the last timestamp and id.
* **How do you test a new ranking model safely?** Assign viewers to experiment buckets, record `model_version` in the session, and compare engagement and "hide" rates before rolling out.
* **What about a brand-new user with no friends?** Cold start: popular stories from pages and groups they chose at sign-up, plus onboarding prompts to follow sources.
* **Why not precompute every user's ranked feed?** Most of it would be stale before it is read, and the compute spent on users who never open the app is wasted. Precompute only for likely sessions.
* **How do ads fit in?** A separate auction returns ads with position constraints; pass 3 blends them into the organic list.
* **How do you explain "why am I seeing this"?** Log the top contributing features (for example "you often comment on Ana's posts") with each served story.

### Common mistakes

* Treating it as the Twitter timeline: pushing ordered lists that ranking then discards.
* Paginating with offsets over a list that is re-ranked on every request.
* Checking privacy only at write time, or failing open when the privacy check times out.
* Showing the same post several times because friends shared or liked it separately.
* Ignoring tail latency: sequential calls with no per-stage deadlines or partial results.
* Comparing scores from different models, or letting a slow model block the whole page.

## Source(s) and further reading

* [How machine learning powers Facebook's News Feed ranking algorithm (Meta Engineering, 2021)](https://engineering.fb.com/2021/01/26/core-infra/news-feed-ranking/)
* [TAO: Facebook's Distributed Data Store for the Social Graph (USENIX ATC 2013)](https://www.usenix.org/conference/atc13/technical-sessions/presentation/bronson) — also linked from the primer
* [Scaling Memcache at Facebook (NSDI 2013)](https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala) — also linked from the primer
* [The Tail at Scale (Dean & Barroso)](https://research.google/pubs/the-tail-at-scale/)
* [Design the Twitter timeline and search (primer)](primer:solutions/system_design/twitter/README.md) and [Design the data structures for a social network (primer)](primer:solutions/system_design/social_graph/README.md)
* [Scatter-gather](supp:scatter-gather) and [Distributed caching in depth](supp:topics/distributed-caching)
