# Cache Eviction, Stampedes and Hot Keys

The primer explains where to cache and the four update strategies ([cache-aside](#cache-aside), write-through, write-behind, refresh-ahead). It mentions least recently used (LRU) eviction in one sentence under [application caching](#application-caching) and notes that cache invalidation is hard. This lesson covers what happens when caches are full, when popular entries expire, and when a single key gets most of the traffic — the failure modes interviewers like to probe.

## Eviction policies

A cache has less memory than the data behind it, so something must be removed when it fills up.

| Policy | Evicts | Good when | Weakness |
|---|---|---|---|
| **LRU** (least recently used) | The entry unused for the longest time | Recent items are likely to be reused | A one-off scan of many keys flushes useful entries |
| **LFU** (least frequently used) | The entry with the fewest hits | Popularity is stable over time | Old, once-popular entries linger without decay |
| **FIFO** | The oldest inserted entry | Simplicity | Ignores usage |
| **Random** | A random entry | Very cheap; surprisingly decent | Unpredictable |
| **TTL-based** | Expired entries first | Data has a natural freshness limit | Not a capacity policy on its own |

Real systems use refinements:

* **Redis** approximates LRU and LFU by sampling a few keys rather than tracking a perfect ordering. The `maxmemory-policy` setting chooses between policies such as `allkeys-lru`, `volatile-lru`, `allkeys-lfu`, `volatile-ttl` and `noeviction`.
* **Memcached** uses a segmented LRU by default since version 1.5: new items start in a HOT queue and drift to COLD, and only items that are read again move to WARM, so a one-off scan does not push out frequently used items.
* In-process caches such as Java's Caffeine use **W-TinyLFU**, which combines recency and frequency to resist scans.

A minimal LRU cache (the primer's [OOD LRU cache problem](primer:solutions/object_oriented_design/lru_cache/lru_cache.ipynb) builds the same thing from a hash map and a doubly linked list):

```python
from collections import OrderedDict


class LRUCache:
    def __init__(self, capacity):
        self.capacity = capacity
        self.items = OrderedDict()

    def get(self, key):
        if key not in self.items:
            return None
        self.items.move_to_end(key)          # mark as most recently used
        return self.items[key]

    def put(self, key, value):
        self.items[key] = value
        self.items.move_to_end(key)
        if len(self.items) > self.capacity:
            self.items.popitem(last=False)   # evict the least recently used entry
```

## Failure mode 1: cache stampede (thundering herd)

A very popular key expires. Thousands of concurrent requests miss the cache at the same moment and all query the database to rebuild the same value. The database slows down, rebuilds take longer, more requests pile up — a classic cascading failure.

Mitigations:

* **Request coalescing ("single flight")**: only one request per key rebuilds the value; the others wait for it or serve the old value.
* **Leases / locks**: Facebook's memcache paper describes *leases*: the cache gives one client the right to refill a missing key and tells others to wait briefly.
* **Serve stale while revalidating**: keep the expired value and refresh it in the background (the HTTP `stale-while-revalidate` directive from RFC 5861 does this for HTTP caches).
* **Probabilistic early expiration**: on each read, a reader decides at random whether to refresh the key slightly *before* it expires, with a probability that rises as expiry approaches (and with how long the value takes to recompute). Usually one reader refreshes it early instead of everyone at once at expiry (the "XFetch" algorithm).
* **[Refresh-ahead](#refresh-ahead)** for keys you know are hot.

```python
import random
import threading

_locks = {}                  # one lock per key (a real implementation also removes idle locks)
_guard = threading.Lock()


def get_or_load(cache, key, loader, ttl):
    value = cache.get(key)
    if value is not None:
        return value
    with _guard:
        lock = _locks.setdefault(key, threading.Lock())
    with lock:                       # only one thread per key rebuilds the value
        value = cache.get(key)       # another thread may have filled it meanwhile
        if value is None:
            value = loader(key)
            jitter = random.randint(0, max(1, ttl // 10))
            cache.set(key, value, ttl + jitter)
    return value
```

This coalesces requests within one process. Across many application servers you need a distributed lock or lease (for example a short-lived `SET key NX EX` in Redis), with a timeout so a crashed holder cannot block the key forever.

## Failure mode 2: cache avalanche

Many keys expire at the same time (they were all loaded by a batch job with the same TTL), or a cache cluster restarts empty. The database suddenly receives the full read load.

* Add **random jitter** to TTLs so expirations spread out.
* **Warm** a new or restarted cache before sending it traffic.
* Protect the database with [rate limiting](supp:rate-limiting), [circuit breakers and load shedding](supp:resilience-patterns).
* Use a cache with persistence or replication when a cold start would be catastrophic.

## Failure mode 3: cache penetration

Requests ask for keys that **do not exist** (often deliberately, e.g. random ids). Every request misses the cache and hits the database, because there is nothing to cache.

* **Cache negative results** ("not found") with a short TTL.
* Put a [Bloom filter](supp:probabilistic-data-structures) of existing keys in front of the database: if the filter says "definitely not present", reject immediately.
* Validate request parameters and rate-limit the client.

## Failure mode 4: hot keys

[Consistent hashing](supp:consistent-hashing) spreads *keys* evenly, but one key (a celebrity profile, a viral post, a flash-sale product) can receive more traffic than a single cache node can serve.

* **Local (near) cache**: keep hot keys in each application server's memory for a few seconds.
* **Replicate the hot key**: store copies under `key#1 … key#N` on different shards and read a random copy.
* **Read replicas** for the cache cluster.
* Detect hot keys with sampling or a [count-min sketch](supp:probabilistic-data-structures) before they cause an incident.

## Failure mode 5: stale data from races

Even with cache-aside, this interleaving leaves stale data in the cache:

1. Reader misses the cache and reads `v1` from the database.
2. Writer updates the database to `v2` and deletes the cache entry.
3. Reader (still holding `v1`) writes `v1` into the cache.

The cache now serves `v1` until its TTL expires. Mitigations: keep TTLs short for data that changes, use versioned values (only overwrite a cached value with a newer version), use leases (a delete invalidates any outstanding lease so the stale set is rejected), or delete the cache entry a second time shortly after the write.

### Disadvantage(s): mitigation techniques

* Locks and leases add latency for the requests that wait and complexity for timeouts.
* Serving stale data trades consistency for availability — acceptable for a news feed, not for an account balance.
* Local caches multiply the number of places a value must be invalidated.

## Source(s) and further reading

* [Scaling Memcache at Facebook](http://www.cs.bu.edu/~jappavoo/jappavoo.github.com/451/papers/memcache-fb.pdf) — leases, thundering herds and stale sets (linked from the primer)
* [Optimal Probabilistic Cache Stampede Prevention (XFetch)](https://www.vldb.org/pvldb/vol8/p886-vattani.pdf)
* [RFC 5861: HTTP Cache-Control Extensions for Stale Content](https://www.rfc-editor.org/rfc/rfc5861)
* [Redis key eviction](https://redis.io/docs/latest/develop/reference/eviction/)
* [Replacing the cache replacement algorithm in memcached](https://memcached.org/blog/modern-lru/) — the segmented HOT/WARM/COLD LRU
* [Caffeine: Efficiency](https://github.com/ben-manes/caffeine/wiki/Efficiency) — the W-TinyLFU policy
* [Cache replacement policies](https://en.wikipedia.org/wiki/Cache_replacement_policies)
