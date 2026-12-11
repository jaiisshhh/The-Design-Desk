# Scatter-Gather

Scatter-gather is listed among the primer's [under development](#under-development) topics. It is the pattern behind search engines, sharded queries and price-comparison sites: send one request to many workers in parallel (**scatter**), then combine their partial answers (**gather**).

```text
                    ┌──► shard 1 ──┐
client ──► aggregator ──► shard 2 ──┼──► aggregator merges ──► client
                    └──► shard 3 ──┘
```

## When you need it

* **Search over a partitioned index**: each shard holds part of the documents and returns its own top results; the aggregator merges them. The primer's [web crawler](primer:solutions/system_design/web_crawler/README.md) and [search query cache](primer:solutions/system_design/query_cache/README.md) problems sit in front of exactly this kind of system.
* **Queries that do not include the shard key**: if users are [sharded](#sharding) by user id, "find all orders over $1,000" must ask every shard.
* **Fan-out to independent services**: a product page that gathers price, stock, reviews and recommendations from different [microservices](#microservices).
* **Map-reduce style aggregation** (see [batch and stream processing](supp:batch-and-stream-processing)).

## Merging partial results correctly

For a "top *k*" query, ask each shard for its own top *k*, not the global answer. When every item lives on exactly one shard and has the same score wherever it is computed (as with documents in a partitioned search index), the global top *k* is always contained in the union of every shard's local top *k*, so the aggregator only needs to merge `shards × k` results: any item outranked by *k* items on its own shard is also outranked by them globally.

This shortcut is **not exact when one item's score is split across shards**, for example "top 10 search terms today" when each shard counts the terms it saw. A term that is 11th on every shard can be 1st overall yet appear in no local top 10. Fixes: partition the counting by the item itself (all counts for a term go to one shard), ask each shard for more than *k* candidates and accept an approximate answer (Elasticsearch's `terms` aggregation documents this trade-off), or run a second round that fetches exact counts for the candidates.

```python
import heapq
from concurrent.futures import ThreadPoolExecutor, wait

pool = ThreadPoolExecutor(max_workers=32)


def scatter_gather(query, shards, k=10, timeout_s=0.2):
    futures = [pool.submit(shard.search, query, k) for shard in shards]   # scatter
    done, pending = wait(futures, timeout=timeout_s)
    for f in pending:
        f.cancel()               # best effort: slow shards are ignored
    partials = [f.result() for f in done if f.exception() is None]
    # Each partial is a list of (score, doc_id) pairs.
    merged = heapq.nlargest(k, (hit for hits in partials for hit in hits))  # gather
    return {"hits": merged, "complete": not pending and len(partials) == len(shards)}
```

Counting and averaging need care too: sum the partial counts, but compute an average from partial *sums and counts*, never by averaging averages.

## Tail latency: the slowest shard decides

The response is only as fast as the slowest shard it waits for. If each shard is slow (above its 99th percentile) on 1% of requests, then a request that touches 100 shards hits at least one slow shard with probability `1 − 0.99^100 ≈ 63%`. Fan-out turns rare slowness into common slowness — the central point of Google's "The Tail at Scale".

Techniques:

* **Timeouts with partial results**: return what arrived in time and mark the response incomplete (fine for search, not for billing).
* **Hedged requests**: if a shard has not answered by its 95th-percentile latency, send the same request to a replica and use whichever answers first. Because only about 5% of requests wait that long, this adds only about 5% extra load.
* **Replicas** of every shard, so hedging and failover are possible.
* **Reduce fan-out**: choose shard keys so that most queries hit one shard; use a two-level aggregation tree for very wide fan-out.
* **Caching** of popular queries in front of the aggregator.

## Local vs global secondary indexes

When data is sharded by one key but queried by another, you choose where the cost goes:

| | Local (document-partitioned) index | Global (term-partitioned) index |
|---|---|---|
| Each shard indexes | Only its own documents | A range of index terms, for all documents |
| Writes | Touch one shard | May touch several index shards |
| Reads by the secondary key | **Scatter-gather** to every shard | Go to one index shard (per term looked up) |
| Consistency | Index updated with the document | Index often updated asynchronously |

### Disadvantage(s): scatter-gather

* **Load amplification**: every query costs work on every shard, so adding shards mainly spreads the data; it does little for how many of these queries per second the cluster can serve, because each new shard also receives every query. Add replicas for query throughput.
* **Tail latency** as described above.
* **Partial failure handling**: you must decide what an incomplete answer means for the user.
* Aggregators need memory for merging and become a scaling point themselves.

## Source(s) and further reading

* [Scalable system design patterns](http://horicky.blogspot.com/2010/10/scalable-system-design-patterns.html) — includes scatter and gather (linked from the primer)
* [The Tail at Scale (Dean & Barroso)](https://research.google/pubs/the-tail-at-scale/)
* [Scatter-Gather (Enterprise Integration Patterns)](https://www.enterpriseintegrationpatterns.com/patterns/messaging/BroadcastAggregate.html)
* [Elasticsearch from the bottom up](https://www.elastic.co/blog/found-elasticsearch-from-the-bottom-up) — linked from the primer
* [Terms aggregation (Elasticsearch reference)](https://www.elastic.co/docs/reference/aggregations/search-aggregations-bucket-terms-aggregation) — why per-shard top terms give approximate counts, and `shard_size`
