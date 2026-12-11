# Design Search Autocomplete (Typeahead)

*As a user types into a search box, a list of likely completions appears under it after every few keystrokes. To feel instant, suggestions must arrive within roughly 100 ms, even though every keystroke can trigger a request and millions of people are typing at once. The trick is to do nearly all the work ahead of time: aggregate the search logs offline, precompute the best completions for every prefix, and make serving a single in-memory lookup. A thin real-time layer then adds trending queries that the offline pipeline has not caught yet.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** types a prefix and sees up to 10 suggested completions within ~100 ms
* **Service** ranks suggestions by popularity, favouring recent searches over old ones
* **Service** rebuilds suggestions from search logs regularly (daily, with hourly refreshes)
* **Service** surfaces sharply trending queries within minutes
* **Service** never suggests blocked (offensive, illegal or legally removed) terms, and a removal takes effect within minutes, without waiting for a rebuild
* **Service** has high availability; if it fails, search itself must still work

#### Out of scope

* Personalized suggestions based on the user's own history (discussed as a follow-up)
* Spelling correction and fuzzy matching
* The search results page itself
* Languages that need word segmentation (we assume space-separated text, one index per language)

### Constraints and assumptions

#### State assumptions

* 100 million daily active users (DAU), each running 10 searches per day
* With client-side debouncing, a typed search triggers ~6 suggestion requests on average
* We keep the 100 million most popular distinct queries (after dropping rare ones), average length 25 characters
* Suggestions are stored for prefixes up to 20 characters; the queries produce at most 100 million × 20 = 2 billion prefixes, and since many queries share their beginnings we assume ~1 billion of them are distinct
* k = 10 suggestions per prefix
* A logged search is ~50 bytes (query text plus timestamp, locale and a few flags)
* Peak traffic is 2× the daily average
* Suggestions may be a few hours stale, except for trending queries and blocklist removals

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Searches: 100 million × 10 = 1 billion per day
* Suggestion requests: 1 billion × 6 = 6 billion per day
    * 6 billion / 86,400 s ≈ **69,000 requests per second** on average (call it 70,000)
    * Peak: ~**140,000 requests per second**
* Search logs: 1 billion × 50 bytes = **50 GB per day**, ~18 TB per year
* Precomputed index, storing **query ids** (not strings) in each top-k list:
    * Per prefix: key ~12 bytes + 10 ids × 4 bytes + ~20 bytes overhead ≈ 72 bytes
    * 1 billion prefixes × 72 bytes ≈ **72 GB**
    * Plus the query strings and scores: 100 million × ~25 bytes ≈ 2.5 GB
    * Total ≈ **75 GB** — fits in the memory of one large server (but not comfortably on a small one)
    * Storing the suggestion strings in every list instead would need 10 × 25 = 250 bytes for the list alone, ~280 bytes per prefix with key and overhead, ≈ 280 GB in total — ids are worth the indirection
* Response size: ~10 suggestions × ~30 bytes plus headers ≈ 500 bytes; at peak 140,000 × 500 bytes ≈ 70 MB/s
* Offline build: emitting one (prefix, query) pair per character gives up to 100 million × 20 = 2 billion pairs per build — a routine batch job

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 billion per day ≈ 11,600 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Typeahead: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Browser / App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "suggest", "type": "service", "label": "Suggestion Service", "x": 4, "y": 3 },
    { "id": "store", "type": "cache", "label": "Prefix Top-k Index", "x": 6, "y": 3 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 2, "y": 6 },
    { "id": "logs", "type": "stream", "label": "Query Logs", "x": 4, "y": 6 },
    { "id": "agg", "type": "worker", "label": "Aggregation Job", "x": 6, "y": 6 },
    { "id": "builder", "type": "worker", "label": "Index Builder", "x": 8, "y": 5 },
    { "id": "snap", "type": "object-store", "label": "Index Snapshots", "x": 8, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "GET /suggest" },
    { "from": "lb", "to": "suggest" },
    { "from": "suggest", "to": "store", "label": "lookup" },
    { "from": "client", "to": "search", "label": "submit query" },
    { "from": "search", "to": "logs" },
    { "from": "logs", "to": "agg" },
    { "from": "agg", "to": "builder", "label": "scores" },
    { "from": "builder", "to": "snap" },
    { "from": "snap", "to": "store", "label": "load" }
  ]
}
```

There are two paths, and they share nothing at request time:

* **Serving path** (online, latency-critical): the **Suggestion Service** normalizes the prefix and looks it up in an in-memory **prefix → top-k index**. No ranking happens at request time.
* **Data path** (offline, throughput-oriented): every submitted search is logged. An **aggregation job** computes a popularity score per query; an **index builder** precomputes the top k completions for every prefix and writes an immutable **snapshot**, which serving nodes load and swap in.

This split is the same idea as the primer's [query cache](primer:solutions/system_design/query_cache/README.md) and [sales rank](primer:solutions/system_design/sales_rank/README.md) solutions: precompute expensive answers in batch, serve them from memory.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User types a prefix and gets suggestions

```text
GET /v1/suggest?q=system%20d&locale=en-US&limit=10

200 OK
Cache-Control: public, max-age=300
{"prefix": "system d", "suggestions": ["system design", "system design interview",
 "system design primer", "system dynamics"], "complete": true}
```

**Data structure.** A [trie](https://en.wikipedia.org/wiki/Trie) stores one node per character position, so all queries sharing a prefix share a path. Walking a prefix of length *p* is O(*p*); but collecting and ranking every query below that node would be far too slow for a short prefix like "s". So each node **caches its top k** completions at build time, and a lookup is a walk plus returning a ready-made list:

```python
import heapq
import re
import unicodedata


def normalize(text: str) -> str:
    """NFKC, lower-case, drop leading spaces, collapse runs of whitespace (keep one trailing)."""
    text = unicodedata.normalize("NFKC", text).lower().lstrip()
    return re.sub(r"\s+", " ", text)


class TrieNode:
    __slots__ = ("children", "top")

    def __init__(self) -> None:
        self.children: dict[str, "TrieNode"] = {}
        self.top: list[tuple[float, str]] = []      # best k (score, query), highest first


class Autocomplete:
    def __init__(self, k: int = 10, max_prefix: int = 20) -> None:
        self.k, self.max_prefix = k, max_prefix
        self.root = TrieNode()

    def add(self, query: str, score: float) -> None:
        node = self.root
        for ch in query[: self.max_prefix]:
            node = node.children.setdefault(ch, TrieNode())
            node.top = heapq.nlargest(self.k, node.top + [(score, query)])

    def suggest(self, prefix: str) -> list[str]:
        node = self.root
        for ch in normalize(prefix)[: self.max_prefix]:
            node = node.children.get(ch)
            if node is None:
                return []
        return [query for _, query in node.top]
```

In production the trie is usually **flattened** into a sorted key-value layout, which is compact, easy to shard and easy to load from a snapshot:

```text
prefix "sys"      -> [q_1021, q_88, q_4410, ...]       (10 query ids, best first)
prefix "syst"     -> [q_1021, q_88, q_9123, ...]
query  q_1021     -> {"text": "system design", "score": 9134.2}
```

**Client behaviour matters as much as the server.**

* **Debounce**: send a request only after the user pauses typing briefly (around 100 ms), and cancel in-flight requests that a newer keystroke has made obsolete. This is where the "~6 requests per search" assumption comes from.
* **Cache** responses per prefix in the client, so backspacing costs nothing; the `Cache-Control` header lets browsers and CDNs reuse popular prefixes.
* If the index held **fewer than k** completions for "syst", the response already contains *every* completion, so the client can filter it locally for "syste", "system" and so on without asking again. The server says so explicitly with `"complete": true`. The client should not infer it from a short list: serve-time blocklist filtering can shorten a list that had more candidates behind it.

### Use case: Service builds suggestions from search logs

The batch pipeline runs daily over the logs (with a lighter hourly refresh), in three steps ([batch and stream processing](supp:batch-and-stream-processing)):

1. **Clean and count.** Normalize each logged query the same way the serving path normalizes prefixes, drop bot traffic and queries below a minimum count (which also keeps private one-off searches such as someone's address out of the index), and count per query per day.
2. **Score with time decay.** Recent popularity should outweigh old popularity, so each day's count is weighted by its age — for example, an exponential decay with a 7-day half-life:

```python
def decayed_score(daily_counts: list[int], half_life_days: float = 7.0) -> float:
    """daily_counts[0] is today, [1] yesterday, ...; a count 7 days old is worth half."""
    return sum(c * 0.5 ** (age / half_life_days) for age, c in enumerate(daily_counts))
```

3. **Build top-k per prefix** as a MapReduce job: map each query to all of its prefixes, and reduce each prefix's candidates to the best k. A one-letter prefix such as "s" receives millions of candidates, so run the same top-k step as a **combiner** on each mapper's output first; only k values per prefix per mapper then cross the network.

```python
def map_query(query: str, score: float, max_prefix: int = 20):
    for i in range(1, min(len(query), max_prefix) + 1):
        yield query[:i], (score, query)


def reduce_prefix(prefix: str, values, k: int = 10):
    yield prefix, heapq.nlargest(k, values)
```

The output is written as an immutable, versioned snapshot (for example sorted files in object storage). Serving nodes download the new version, load it into memory alongside the old one, and switch atomically; if metrics look wrong, they switch back. Because snapshots are immutable, there is no locking on the read path at all.

Blocked terms are removed during the build **and** checked again at serve time against a small in-memory blocklist, so a removal takes effect at the servers within seconds instead of waiting for the next build. Responses already cached in browsers and at the CDN live until their `max-age` (5 minutes here), so for urgent removals also purge the affected prefixes from the CDN. That cache lifetime is the real bound on "immediately".

### Use case: Trending queries appear within minutes

A daily build cannot react when a news event makes a new query explode within an hour. We add a **streaming layer**:

* A stream processor consumes the search log and counts queries in short windows (say 5 minutes) with a [count-min sketch](supp:probabilistic-data-structures) plus a small heap of heavy hitters, so memory stays fixed no matter how many distinct queries appear.
* A query is **trending** when its recent rate is far above its baseline (for example, 10× its decayed daily average, with a minimum absolute count).
* Trending queries go into a small **overlay index** (thousands of entries, rebuilt every minute or two). At request time the Suggestion Service merges the two lists: `heapq.nlargest(k, base + overlay)` after removing duplicates, with overlay scores scaled so a genuine spike can outrank long-standing favourites.

The overlay must pass the same blocklist and minimum-count filters; trending manipulation by bots is a real risk, so rate-limit and deduplicate log events by user before counting.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Typeahead: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Browser / App", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN / Edge Cache", "x": 1, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "suggest", "type": "service", "label": "Suggestion Servers", "x": 4, "y": 3 },
    { "id": "hot", "type": "cache", "label": "Hot Prefix Cache", "x": 4, "y": 1 },
    { "id": "shards", "type": "cache", "label": "Trie Shards (replicas)", "x": 6, "y": 3 },
    { "id": "fresh", "type": "cache", "label": "Trending Overlay", "x": 6, "y": 1 },
    { "id": "stream", "type": "stream", "label": "Query Log Stream", "x": 2, "y": 6 },
    { "id": "counter", "type": "worker", "label": "Stream Counter (CMS)", "x": 4, "y": 6 },
    { "id": "batch", "type": "analytics", "label": "Daily Aggregation", "x": 6, "y": 6 },
    { "id": "builder", "type": "worker", "label": "Index Builder", "x": 8, "y": 5 },
    { "id": "snap", "type": "object-store", "label": "Snapshot Store", "x": 8, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "popular prefixes" },
    { "from": "cdn", "to": "lb", "label": "miss" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "suggest" },
    { "from": "suggest", "to": "hot" },
    { "from": "suggest", "to": "shards" },
    { "from": "suggest", "to": "fresh" },
    { "from": "client", "to": "stream", "label": "search events" },
    { "from": "stream", "to": "counter" },
    { "from": "counter", "to": "fresh", "label": "trending" },
    { "from": "stream", "to": "batch" },
    { "from": "batch", "to": "builder" },
    { "from": "builder", "to": "snap" },
    { "from": "snap", "to": "shards", "label": "load" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Measure, find the bottleneck, fix, repeat.

**1. Request volume (~140,000 per second at peak).** Most requests are for short, popular prefixes, so the response distribution is extremely skewed.

* Without personalization, the answer for a `(prefix, locale)` pair is the same for everyone, so it can be cached in browsers and at the [CDN](#content-delivery-network) with a TTL of a few minutes ([client caching](#client-caching), [CDN caching](#cdn-caching)).
* An in-process cache of the few thousand hottest prefixes on each server answers most remaining requests without touching the index ([application caching](#application-caching)).
* Suggestion servers are stateless apart from the read-only index, so they scale horizontally behind the [load balancer](#load-balancer).

**2. Index size (~75 GB per language, growing).** Replicating the whole index on every server is the simplest option while it fits in memory. As it grows (more languages, more queries, longer prefixes), [shard](#sharding) it **by prefix range**. Sharding by first letter is badly skewed (far more queries start with "s" than with "x"), so choose range boundaries from the actual distribution of traffic and data. Alternatively, because each prefix's list is a standalone key in the flattened layout, you can hash the **whole prefix**, which balances almost perfectly; keep the small id → text table (a few GB) replicated on every shard so a lookup is still one hop. Either way every request maps to exactly one shard, so there is no [scatter-gather](supp:scatter-gather). Each shard has several replicas for throughput and availability.

**3. Freshness vs cost.** A full rebuild is cheap enough daily; hourly refreshes can rebuild only the prefixes of queries whose scores changed noticeably. The streaming overlay covers the minutes-scale gap. That three-tier design (daily base, hourly delta, minute-level overlay) is a classic [lambda-style](supp:batch-and-stream-processing#lambda-and-kappa-architectures) split between accuracy and latency.

**4. Log ingestion.** 1 billion events per day is ~11,600 per second — easy for a partitioned log such as Kafka. Sample logs for the batch job if needed: popularity rankings are robust to sampling, but rare-query filtering is not, so keep exact counts for the minimum-count check.

**5. Tail latency.** The budget is ~100 ms end to end, most of it network. Keep the server-side lookup to a millisecond or two: memory-resident data, no synchronous calls to other services, a timeout on the overlay merge (skip it rather than wait), and serve from the nearest region ([latency numbers](#latency-numbers-every-programmer-should-know)).

**6. Graceful degradation.** Suggestions are an enhancement. If the service is slow or down, the client simply shows no suggestions and the search box keeps working ([resilience patterns](supp:resilience-patterns#load-shedding-and-graceful-degradation)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you personalize suggestions?** Blend the global top-k with the user's own recent searches (kept client-side or in a small per-user store) at request time; personalized responses can no longer be cached at the CDN.
* **How do you handle typos ("sytem design")?** Fuzzy matching against the trie with a small edit distance, or a separate spelling-correction model; both are much more expensive than exact prefix lookup, so apply them only when exact matches are few.
* **What if suggestions should match words in the middle of a query ("design" → "system design")?** Index each word position (all suffixes starting at word boundaries) in addition to the full query, at the cost of a several-times larger index.
* **How do you remove a harmful suggestion right now?** Add it to the serve-time blocklist, which every server polls or receives by push within seconds, and purge the affected prefixes from the CDN; the next build drops it permanently.
* **Why not query the search engine or a database with `LIKE 'prefix%'`?** It must find and rank all matches on every keystroke; at 140,000 requests per second, precomputed top-k lists are orders of magnitude cheaper.

### Common mistakes

* Ranking at request time by traversing the whole subtree below the prefix.
* Forgetting client-side debouncing and caching, then sizing the backend for one request per keystroke.
* Sharding by first character and ignoring skew.
* Updating the serving trie in place with locks instead of swapping immutable snapshots.
* Leaking private or one-off queries into suggestions by skipping a minimum-count threshold.
* Letting blocklist removals wait for the next daily build.

## Source(s) and further reading

* [Trie](https://en.wikipedia.org/wiki/Trie)
* [Probabilistic data structures](supp:probabilistic-data-structures) (count-min sketch and heavy hitters)
* [MapReduce: Simplified Data Processing on Large Clusters](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/mapreduce-osdi04.pdf) — linked from the primer
* [Implementing real-time trending topics with a distributed rolling count algorithm in Storm](https://michael-noll.com/blog/2013/01/18/implementing-real-time-trending-topics-in-storm/) — linked from the primer
* [Count–min sketch](https://en.wikipedia.org/wiki/Count%E2%80%93min_sketch)
* [Design a query cache](primer:solutions/system_design/query_cache/README.md) and [Design Amazon's sales rank](primer:solutions/system_design/sales_rank/README.md) — primer solutions with similar precomputation
