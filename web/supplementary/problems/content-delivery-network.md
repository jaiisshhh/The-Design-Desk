# Design a Content Delivery Network

*Most designs simply put "a CDN" in front of their static content. Here you **are** the CDN provider: hundreds of points of presence (PoPs) serving millions of customer websites from cache. You route each user to a nearby healthy PoP, protect customer origins, push configuration changes and purges to every PoP within seconds, issue TLS certificates for customer domains, turn trillions of requests a day into analytics, and absorb DDoS attacks. How caching at the edge works (cache keys, headers, hit ratio, tiering) is taught in [CDNs in Depth](supp:topics/cdn-in-depth). Here we apply it and design the platform around it.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Customer** onboards a hostname: points it at the CDN, configures an origin and cache rules, and gets a TLS certificate automatically
* **End user**'s request reaches a nearby, healthy PoP and is served from cache, or fetched through cache tiers from the customer's origin
* **Customer** changes configuration, and every PoP applies it within seconds
* **Customer** purges content by URL, by tag or entirely, and every PoP stops serving the old content within 5 seconds (p99)
* **Customer** sees near-real-time analytics (under a minute old) and can receive raw request logs
* **Service** absorbs DDoS attacks and survives server and PoP failures without customer action

#### Out of scope

* The edge compute runtime, WAF rule design and bot detection models
* Video packaging and image transformation
* Billing, and authoritative DNS hosting for customers' own zones
* Building the private backbone network (we assume one exists between PoPs)

### Constraints and assumptions

#### State assumptions

All numbers are illustrative assumptions, not figures for any real provider.

* **1 million** customer hostnames; **300 PoPs**; the largest PoPs carry 3× the average PoP's traffic
* **25 million requests per second** on average, **2×** that at peak
* Average response **50 KB** (a mix of small web objects and large video segments)
* Request hit ratio at the edge **90%**; the regional tier answers **70%** of edge misses
* An edge server sustains **25 Gbit/s** and **50,000 requests/s**, with ~60 TB of NVMe and 512 GB of RAM for cache
* We provision **3×** peak legitimate traffic, as DDoS and failover headroom
* Config is ~10 KB per hostname; **100,000** config changes and **50 million** purge requests per day
* A log record is ~500 bytes raw and compresses 5:1

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Egress: 25,000,000 × 50 KB = 1.25 TB/s ≈ **10 Tbit/s** on average, **20 Tbit/s** at peak (50 million requests/s)
* Per PoP at peak: 50 million / 300 ≈ **167,000 requests/s** and 20 Tbit/s / 300 ≈ **67 Gbit/s**; a large PoP carries 500,000 requests/s and 200 Gbit/s
* Servers in a large PoP: max(200 / 25, 500,000 / 50,000) = 10 for peak, × 3 headroom = **30 servers**, holding 30 × 60 TB ≈ **1.8 PB** of cache
* Fleet: peak needs 50 million / 50,000 = 1,000 servers; × 3 = 3,000, plus a minimum of a few servers in every small PoP: **roughly 3,000–4,000 servers**
* Origin load: 10% of 25 million = 2.5 million requests/s reach the regional tier; 30% of those = **750,000 requests/s** reach customer origins (3% of all requests)
* Purges: 50 million / 86,400 ≈ **580 per second**; delivered to 300 PoPs that is 174,000 PoP deliveries/s. Batching per PoP every 100 ms turns this into 300 × 10 = **3,000 messages/s**
* Config: 1 million × 10 KB = **10 GB** in total, small enough for every PoP to hold all of it; 100,000 / 86,400 ≈ 1.2 changes per second
* Certificates: 1 million hostnames on today's 90-day certificates, renewed at two-thirds (60 days) → 1,000,000 / 60 ≈ **16,700 issuances per day** (0.2/s). Lifetimes are shrinking (Let's Encrypt: 64 days in 2027, 45 days in 2028), roughly doubling this, and validation must be repeated at nearly every renewal. Renew via ARI, which is exempt from Let's Encrypt rate limits, or get a per-account override; ~5 KB each → 5 GB
* Logs
    * 25 million × 86,400 = 2.16 trillion records a day × 500 bytes ≈ **1.08 PB per day raw**, 216 TB compressed
    * Backhaul: 216 TB / 86,400 s ≈ 2.5 GB/s ≈ **20 Gbit/s**
    * Keeping 7 days of compressed raw logs ≈ **1.5 PB**; a year would be ~79 PB, so we keep aggregates long-term and raw logs only briefly

Serving is solved with more servers; the design problems are **routing**, the **control plane** and the **log volume**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "CDN provider: high-level design",
  "nodes": [
    { "id": "user", "type": "client", "label": "End Users", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "Anycast DNS", "x": 2, "y": 1 },
    { "id": "edge", "type": "cdn", "label": "Edge PoPs (x300)", "x": 2, "y": 3 },
    { "id": "parent", "type": "cdn", "label": "Regional Tier / Shield", "x": 4, "y": 3 },
    { "id": "origin", "type": "external", "label": "Customer Origin", "x": 6, "y": 3 },
    { "id": "logs", "type": "stream", "label": "Log Pipeline", "x": 4, "y": 1 },
    { "id": "olap", "type": "analytics", "label": "Analytics Store", "x": 6, "y": 1 },
    { "id": "archive", "type": "object-store", "label": "Raw Log Archive", "x": 8, "y": 1 },
    { "id": "cust", "type": "client", "label": "Customers (API / UI)", "x": 0, "y": 6 },
    { "id": "api", "type": "service", "label": "Control-plane API", "x": 2, "y": 6 },
    { "id": "cfgdb", "type": "sql", "label": "Config DB", "x": 4, "y": 6 },
    { "id": "dist", "type": "stream", "label": "Distribution Log", "x": 6, "y": 6 },
    { "id": "certs", "type": "service", "label": "Cert Manager", "x": 4, "y": 7 },
    { "id": "ca", "type": "external", "label": "Public CA (ACME)", "x": 6, "y": 7 }
  ],
  "edges": [
    { "from": "user", "to": "dns", "label": "resolve" },
    { "from": "user", "to": "edge", "label": "HTTPS" },
    { "from": "edge", "to": "parent", "label": "miss" },
    { "from": "parent", "to": "origin", "label": "miss" },
    { "from": "edge", "to": "logs", "label": "logs, counters" },
    { "from": "logs", "to": "olap", "label": "per minute" },
    { "from": "logs", "to": "archive", "label": "raw batches" },
    { "from": "cust", "to": "api", "label": "config, purge" },
    { "from": "api", "to": "cfgdb", "label": "versioned" },
    { "from": "cfgdb", "to": "dist", "label": "changes" },
    { "from": "dist", "to": "edge", "label": "seconds" },
    { "from": "api", "to": "certs", "label": "new hostname" },
    { "from": "certs", "to": "ca" },
    { "from": "certs", "to": "dist", "label": "encrypted certs" }
  ]
}
```

The system splits into two planes:

* **Data plane** (top): DNS, edge PoPs, the regional tier and origin shields, and log shipping. It handles every request and must keep working when everything else is down, so it never calls the control plane on the request path; each PoP holds a local copy of everything it needs.
* **Control plane** (bottom): the customer API, the versioned **Config DB**, the **Cert Manager**, and a **Distribution Log** that streams changes to every PoP. It handles a few changes per second but can break every PoP at once, so safety matters more than throughput.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Customer onboards a hostname and gets a certificate

```text
POST /v1/properties
{ "hostnames": ["www.shop.example"], "origin": "origin.shop.example",
  "rules": [{ "match": "/static/*", "edge_ttl_s": 31536000 }, { "match": "/api/*", "cache": false }] }
→ 201 { "property_id": 7781, "cname_target": "7781.cdn-provider.net", "config_version": 1 }
```

```sql
CREATE TABLE properties (
  property_id    BIGINT PRIMARY KEY,
  customer_id    BIGINT NOT NULL,
  live_version   INT    NOT NULL,              -- version the PoPs should run
  shield_pop     VARCHAR(16)                    -- PoP closest to the origin
);
CREATE TABLE config_versions (
  property_id BIGINT, version INT, config JSONB NOT NULL, author VARCHAR(64), created_at TIMESTAMPTZ,
  PRIMARY KEY (property_id, version)            -- immutable history: rollback = point live_version back
);
CREATE TABLE hostnames (
  hostname    VARCHAR(253) PRIMARY KEY,
  property_id BIGINT NOT NULL,
  cert_id     BIGINT,
  status      VARCHAR(12) NOT NULL              -- PENDING_DNS, PENDING_CERT, ACTIVE
);
CREATE TABLE certificates (
  cert_id     BIGINT PRIMARY KEY,
  hostnames   TEXT[] NOT NULL,
  not_after   TIMESTAMPTZ NOT NULL,
  wrapped_key BYTEA NOT NULL,                   -- private key encrypted under a KMS/HSM master key
  chain_pem   TEXT NOT NULL
);
```

The customer adds a DNS `CNAME` from `www.shop.example` to `7781.cdn-provider.net`. The **Cert Manager** then obtains a certificate from a public CA with the ACME protocol (RFC 8555):

* **HTTP-01 validation**: the CA fetches `http://www.shop.example/.well-known/acme-challenge/<token>`. The hostname already resolves to our edge, so the edge answers from a challenge table distributed like config.
* **DNS-01 validation** works before the cutover and for wildcards: the customer delegates `_acme-challenge.www.shop.example` to a zone we control.
* **Keys**: stored and shipped to PoPs encrypted under an HSM or KMS master key (envelope encryption), decrypted only in edge-server memory. A customer who will not share a key can keep it on its own key server, which then performs the one signing operation per full handshake, at the cost of a round trip.
* **Serving**: the edge picks the certificate by the TLS **SNI** host name. All 1 million fit in 5 GB on disk, and the hot ones are kept in memory.
* **Renewal** at two-thirds of the lifetime, with a second CA as fallback. Use ARI (RFC 9773) to learn when to renew: the CA suggests a renewal window, so it can spread load and ask for early renewal after a revocation. An expired certificate is a full outage for that customer, so expiry is monitored independently of the renewal job.

### Use case: End user's request reaches a nearby PoP

Mechanism, precision, failover and attack absorption of each option are compared in [the lesson](supp:topics/cdn-in-depth#how-requests-reach-the-edge). Two more concerns matter when you run the network:

| Concern | Anycast (PoPs announce the same prefix) | DNS-based (per-query choice of PoP IP) |
|---|---|---|
| Shedding load from a hot PoP | Coarse: withdraw or prepend a route, moving big, unpredictable chunks | Fine-grained: change weights per resolver |
| Long connections | A route change can move packets of a live TCP connection to another PoP | Unaffected |

**Decision: anycast for transport, DNS for steering.** Our authoritative DNS servers are themselves anycast, which makes them very hard to knock over. We divide the edge address space into a few **regional anycast groups**. Each regional group's prefixes are announced only by the PoPs in that region, with a less-specific covering prefix announced by all PoPs as a fallback. Within a region, failover and attack absorption are pure anycast. DNS moves resolvers between regions (60 s TTL): it answers each resolver with addresses from the group we want it to use. That adds a slow, fine-grained steering knob on top of fast, coarse anycast failover. A dead server inside a PoP involves neither.

### Use case: Edge servers serve from cache

Inside a PoP:

1. **Routers spread packets** across servers with ECMP, and a consistent-hashing L4 layer keeps each connection on one server even when servers come and go. This is the same Maglev-style design as in the [load balancer service](supp:problems/load-balancer).
2. **Any server terminates TLS** (the "front" role), parses the request, applies the property's config (looked up by `Host` in the local config store) and computes the [cache key](supp:topics/cdn-in-depth#the-cache-key).
3. **One server owns each key.** The front server hashes the key onto the PoP's servers (rendezvous or [consistent hashing](supp:consistent-hashing), weighted by disk size). If it is not the owner, it fetches the object from the owner over the PoP's network. Each object is stored **once per PoP**, so 30 servers give 1.8 PB of distinct cache rather than 30 copies of 60 TB. When a server dies, only its 1/N of the keys miss once.
4. **Hot objects** would melt their owner (a viral image at 100,000 requests/s), so front servers count requests per key and keep the hottest objects in their own RAM.
5. **Admission control.** In CDN traces, a large share of objects are requested only once (Maggs and Sitaraman, see sources). Caching on the *second* request within a window, instead of the first, keeps one-hit wonders from evicting useful objects and saves SSD write endurance.
6. **On a miss**, the owner asks the **regional tier** and then the property's **origin shield**, a PoP chosen near the customer's origin. Each tier collapses concurrent misses for the same key into one upstream request ([origin shield and tiered caching](supp:topics/cdn-in-depth#origin-shield-and-tiered-caching)). This is how 25 million requests/s become 750,000 at origins.

### Use case: Customer changes configuration or purges content

**The pipeline.** The API writes a new immutable config version (or a purge record) to the Config DB. A **validator** compiles the config into the edge's rule format and rejects anything that fails, for example invalid regular expressions, unreachable origins or rules that loop. The change is then appended to a **distribution log** replicated across three core regions, ordered per property. About 20 **regional relays** subscribe to the log and fan it out over persistent connections to their PoPs. Each **PoP agent** writes the change to local disk and the edge servers apply it atomically (new requests see the new version).

**Latency budget** (assumed): commit and replication ~50 ms, core → relay → PoP about one intercontinental round trip (~150–300 ms), agent → servers a few milliseconds: under a second normally, leaving room for retries inside the 5-second target. PoP agents **acknowledge** each sequence number, so the API can report "purge 98% complete" and flag PoPs that lag.

**Configs and purges need different safety rules:**

* A customer **config** change affects one property, so it applies immediately, but the agent keeps the previous version. If the property's error rate jumps after the change, the platform rolls back automatically.
* **Platform-wide** changes (new edge software settings, global WAF rules) can break every PoP at once. They roll out in stages: one canary PoP, then 10%, then everyone, with automatic halts. Published post-mortems show why: in July 2019 a WAF rule, pushed globally at once because WAF rules then bypassed staged rollout by design, contained a regular expression whose backtracking exhausted CPU on every Cloudflare core serving HTTP worldwide (even in simulate mode), and in June 2021 one customer's valid settings change triggered a latent software bug that made most of Fastly's network return errors (see sources).
* **Purges** are never staged, because speed is the product. A purge is always safe to apply; the worst case is extra origin load.

**Purging without touching objects.** A URL purge is cheap: the key has one owner server per PoP, which deletes it. A tag purge may cover millions of objects on thousands of servers. Instead of finding them, each PoP keeps tag purge records per property and checks objects against them on read (lazy invalidation). Every purge carries the **sequence number** the distribution log gave it, which orders each property's changes, so no clocks are compared:

```python
from dataclasses import dataclass, field


@dataclass
class Entry:
    body: bytes
    fetched_seq: int          # purge seq stamped when the ORIGIN was asked; parent tiers pass it down
    expires_at: float
    tags: frozenset[str] = frozenset()


@dataclass
class PurgeState:
    """One property's purges at one PoP, as sequence numbers from the distribution log."""
    applied_seq: int = 0                                     # highest purge seq applied here
    generation_seq: int = 0                                  # last "purge everything"
    url_seq: dict[str, int] = field(default_factory=dict)    # kept minutes, for refill races
    tag_seq: dict[str, int] = field(default_factory=dict)    # capped by a per-property budget


class EdgeCache:
    def __init__(self, tag_budget: int = 10_000) -> None:
        self.store: dict[str, Entry] = {}
        self.purges = PurgeState()
        self.tag_budget = tag_budget

    def put(self, url: str, entry: Entry) -> None:
        self.store[url] = entry

    def lookup(self, url: str, now: float, min_seq: int = 0) -> tuple[Entry | None, int]:
        """A hit returns (entry, 0). A miss returns (None, bound): the refill goes upstream
        with min_seq=bound (say, in a request header), and older copies do not count."""
        p = self.purges
        bound = max(min_seq, p.generation_seq, p.url_seq.get(url, 0))
        e = self.store.get(url)
        if e is None or now >= e.expires_at:
            return None, bound
        bound = max([bound] + [p.tag_seq.get(t, 0) for t in e.tags])
        return (e, 0) if e.fetched_seq >= bound else (None, bound)

    def origin_stamp(self, min_seq: int = 0) -> int:
        """Stamp for an origin fetch: every purge applied here, plus the request's bound
        (that purge was issued before this fetch began)."""
        return max(self.purges.applied_seq, min_seq)

    # Purge messages may arrive late or twice: each one is idempotent.
    def purge_url(self, url: str, seq: int) -> None:
        e = self.store.get(url)
        if e is not None and e.fetched_seq < seq:            # one owner server: one delete
            del self.store[url]
        self.purges.url_seq[url] = max(seq, self.purges.url_seq.get(url, 0))
        self._applied(seq)

    def purge_tag(self, tag: str, seq: int) -> None:
        p = self.purges
        p.tag_seq[tag] = max(seq, p.tag_seq.get(tag, 0))
        if len(p.tag_seq) > self.tag_budget:                 # over budget: bump the generation
            p.generation_seq = max(p.generation_seq, *p.tag_seq.values())
            p.tag_seq.clear()
        self._applied(seq)

    def purge_all(self, seq: int) -> None:                   # O(1), whatever the cache holds
        self.purges.generation_seq = max(self.purges.generation_seq, seq)
        self._applied(seq)

    def _applied(self, seq: int) -> None:
        self.purges.applied_seq = max(self.purges.applied_seq, seq)


if __name__ == "__main__":
    edge, shield = EdgeCache(), EdgeCache()
    for tier in (edge, shield):
        tier.put("/p/42", Entry(b"v1", 0, 10_000, frozenset({"product-42"})))
        tier.put("/home", Entry(b"h1", 0, 10_000, frozenset({"product-42", "home"})))
        tier.put("/about", Entry(b"a1", 0, 10_000))
    edge.purge_tag("product-42", seq=1)                  # one tag purge covers both pages
    assert edge.lookup("/p/42", 201) == (None, 1) and edge.lookup("/home", 201)[0] is None
    assert edge.lookup("/about", 201)[0].body == b"a1"
    # Race: the shield has not applied purge 1 and still holds v1. Asked plainly, it hands
    # v1 back, and the edge rejects it (stamp 0 < 1): safe, but no progress.
    stale, _ = shield.lookup("/p/42", 202)
    edge.put("/p/42", stale)
    assert stale.body == b"v1" and edge.lookup("/p/42", 202) == (None, 1)
    # Passing the bound upstream: the shield's copy is too old, so it asks the origin.
    assert shield.lookup("/p/42", 203, min_seq=1)[0] is None
    v2 = Entry(b"v2", shield.origin_stamp(min_seq=1), 10_000, frozenset({"product-42"}))
    shield.put("/p/42", v2)
    edge.put("/p/42", v2)
    assert edge.lookup("/p/42", 204)[0].body == b"v2"
    shield.purge_tag("product-42", seq=1)                # the shield catches up: v2 survives
    edge.purge_tag("product-42", seq=1)                  # a delayed duplicate changes nothing
    assert shield.lookup("/p/42", 205)[0] is v2 and edge.lookup("/p/42", 205)[0] is v2
    edge.purge_url("/about", seq=2)                      # deleted on its owner at once
    assert "/about" not in edge.store and edge.lookup("/about", 206) == (None, 2)
    edge.purge_all(seq=3)
    assert edge.lookup("/p/42", 207) == (None, 3)
    small = EdgeCache(tag_budget=2)                      # too many tag records: new generation
    small.put("/x", Entry(b"x", 0, 10_000))
    for seq, tag in enumerate(["a", "b", "c"], start=1):
        small.purge_tag(tag, seq)
    assert small.purges.tag_seq == {} and small.lookup("/x", 208) == (None, 3)
```

* **Ordering between tiers.** If the edge processes a purge before the shield does, it could refill from the shield's stale copy. Comparing wall-clock times is only safe if purge times are padded by the maximum clock skew. A clock-free alternative: every tier stamps an origin fetch with the highest purge sequence number it had applied for that property, and an object is stale if a matching purge has a higher sequence number. Skew then cannot cause a stale hit. The stamp (`fetched_seq`) travels with the copy through every tier.
* **Progress after a stale parent.** The comparison alone could leave the edge refetching the same stale copy from a parent that has not yet applied the purge. On a refill, the edge sends its newest matching purge sequence number upstream, for example as a request header. A parent whose copy is older treats it as a miss and fetches from its own parent or the origin, stamping the new copy with at least that number, since that purge was issued before the fetch began. Safety comes from the comparison; progress comes from passing the bound upstream.
* **Keeping purge records small.** A lazy record for every purge would grow by about 5 GB per PoP per day at 50 million purges a day (~100 bytes each), kept for up to a year (the longest TTL). So URL purges delete or mark the key directly on its single owner server in each PoP; one owner per key makes this one message. The PoP keeps a URL record only for a short race window (minutes). Lazy records are kept for tag purges only, with a per-property budget; past it, the PoP bumps the property's generation. A tag record is dropped once it is older than the property's maximum object lifetime (including `stale-if-error`), because every object it could match has expired.
* **Disconnected PoPs.** A PoP cut off longer than the log's retention cannot replay what it missed. On reconnect it loads a config snapshot and bumps the generation of every property with purges in the gap: a conservative purge-all that trades origin load for correctness.

### Use case: Customer sees analytics and logs

Shipping 1.08 PB of raw logs a day to a central cluster just to count requests would be wasteful, so the PoP does most of the work:

1. Edge servers write records into a local ring buffer. The **PoP log agent** pre-aggregates them per property per minute: requests, bytes, status classes, cache status and countries, plus a HyperLogLog for unique visitors and a top-K sketch for top URLs ([probabilistic data structures](supp:probabilistic-data-structures)).
2. Raw records are compressed into batches only for customers who bought log delivery (or are sampled for the rest).
3. Both travel to regional collectors and into a durable log ([messaging](supp:topics/messaging-in-depth)). An aggregator merges the partial minutes from 300 PoPs, waits up to ~2 minutes for late ones, and writes to a columnar OLAP store for dashboards, correcting a minute if stragglers arrive.
4. Raw batches go to object storage and are pushed to the customer's bucket or SIEM, then deleted after 7 days.

**Logging must never slow serving.** Buffers are bounded, and under pressure raw logs are dropped first (and counted). **Byte counters feed billing**, so they are kept on local disk and shipped at least once with the idempotency key `(pop, server, minute)`; a retried batch is never billed twice. Aggregating at the PoP keeps central traffic far below the ~20 Gbit/s of compressed raw logs.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "CDN provider: scaled design",
  "nodes": [
    { "id": "user", "type": "client", "label": "End Users", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "Anycast DNS (steering)", "x": 1, "y": 0 },
    { "id": "router", "type": "lb", "label": "PoP Routers (ECMP)", "x": 1, "y": 3 },
    { "id": "front", "type": "cdn", "label": "Edge Servers (TLS)", "x": 3, "y": 3 },
    { "id": "owner", "type": "cache", "label": "Cache Owners (hash)", "x": 3, "y": 5 },
    { "id": "agent", "type": "service", "label": "PoP Config Agent", "x": 3, "y": 1 },
    { "id": "parent", "type": "cdn", "label": "Regional Parent Tier", "x": 5, "y": 4 },
    { "id": "shield", "type": "cdn", "label": "Origin Shield", "x": 7, "y": 4 },
    { "id": "origin", "type": "external", "label": "Customer Origin", "x": 9, "y": 4 },
    { "id": "relay", "type": "stream", "label": "Regional Relays", "x": 5, "y": 1 },
    { "id": "core", "type": "stream", "label": "Config/Purge Log", "x": 7, "y": 1 },
    { "id": "api", "type": "service", "label": "Control Plane", "x": 9, "y": 1 },
    { "id": "logs", "type": "stream", "label": "Log Collectors", "x": 5, "y": 7 },
    { "id": "olap", "type": "analytics", "label": "OLAP + Billing", "x": 7, "y": 7 }
  ],
  "edges": [
    { "from": "user", "to": "dns", "label": "resolve" },
    { "from": "user", "to": "router", "label": "anycast IP" },
    { "from": "router", "to": "front", "label": "flows" },
    { "from": "front", "to": "owner", "label": "hash(key)" },
    { "from": "owner", "to": "parent", "label": "miss" },
    { "from": "parent", "to": "shield", "label": "miss" },
    { "from": "shield", "to": "origin", "label": "collapsed miss" },
    { "from": "api", "to": "core", "label": "commit" },
    { "from": "core", "to": "relay", "label": "fan-out" },
    { "from": "relay", "to": "agent", "label": "stream" },
    { "from": "agent", "to": "front", "label": "config, purges" },
    { "from": "front", "to": "logs", "label": "aggregates" },
    { "from": "logs", "to": "olap" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. Flash crowds and hot objects.** Hot-object replication in front servers spreads a viral object's load within a PoP, request collapsing at every tier sends the origin one request per object per expiry, and customers can **pre-position** known launch content ([push vs pull](supp:topics/cdn-in-depth#push-vs-pull-in-more-depth)).

**2. Cache capacity and hit ratio.** The long tail decides the hit ratio. One owner per key multiplies a PoP's effective capacity by its server count; second-hit admission and size-aware eviction keep large, rare files from flushing small popular ones; cache space can be partitioned by plan so one huge customer cannot evict everyone. Trade-off: an extra in-PoP hop on most requests, about a tenth of a millisecond inside a data centre, and roughly doubled in-PoP bandwidth, since most bytes travel owner → front → user; the PoP fabric is sized for it, and hot-object replication on front servers cuts it. Both are far cheaper than a miss.

**3. PoP failure and overload.** A dead server is handled inside the PoP. A dead or isolated PoP withdraws its anycast routes, and traffic shifts to neighbours, which have the 3× headroom to take it. An overloaded but healthy PoP sheds load with BGP (AS-path prepending, or withdrawing announcements from some peers) or by handing out a PoP-specific prefix. Moving resolvers to another group drains a whole region. If a regional tier or shield fails, misses fall back to the next tier or straight to the origin, with tighter collapsing ([reliability](supp:topics/reliability-fault-tolerance)).

**4. Control-plane safety and static stability.** If the control plane, relays or Config DB fail, PoPs keep serving with their last-known-good config and certificates; only *changes* stop. The bigger risk is a bad change, which validation, staged platform rollouts and per-property rollback contain. The same fast channel carries **DDoS mitigation rules**, a second reason it must take seconds.

**5. DDoS absorption.** Anycast spreads a volumetric attack over every PoP that announces the attacked prefix (a whole region, or all PoPs for the covering prefix), and the 3× headroom absorbs it. Edge routers drop traffic we never serve (anything but TCP 80/443 and UDP 443 for HTTP/3); servers drop floods early in the kernel's packet path and answer SYN floods with SYN cookies. Application-layer floods meet per-property [rate limits](supp:rate-limiting) and challenges. Origin cloaking ensures attackers cannot bypass the edge ([security at the edge](supp:topics/cdn-in-depth#security-at-the-edge)). Trade-off: headroom is expensive, idle capacity most days, and it is the price of surviving the worst day.

**6. Tenant fairness.** Purge rates, config changes and log delivery are [rate-limited](supp:rate-limiting) per customer, so one customer's automation cannot delay everyone's purges. Purge batches are processed per property in parallel, never in one global queue.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you serve live video?** Segments are immutable and cache well; the playlist changes every few seconds, so give it a 1–2 s TTL with request collapsing so each PoP asks the shield about once per refresh.
* **Why not purge by scanning caches for the tag?** It touches every server in 300 PoPs and scales with cache size; a URL purge is one delete on the key's owner, and lazy invalidation costs one small record per tag purge.
* **How do you measure that routing picks good PoPs?** Real-user measurements: a small script or app SDK times fetches from several PoPs, and DNS steering learns from the results.
* **What if a customer's origin is down?** Serve stale content under `stale-if-error`, keep collapsing requests so the origin is not hammered while it recovers, and show the customer origin health in analytics.

### Common mistakes

* Treating the CDN as one big cache instead of hundreds of PoPs, each with many servers and a key-to-server mapping.
* Choosing anycast or DNS without stating the trade-off (fast failover and attack spreading versus fine-grained control).
* Purging by searching caches, or ignoring the race between tiers that re-caches stale content.
* Letting the edge depend on the control plane per request, or pushing global config without staging.
* Shipping every raw log line centrally just to draw dashboards.

## Source(s) and further reading

* [CDNs in Depth](supp:topics/cdn-in-depth), [DNS in Depth](supp:topics/dns-in-depth) and [Consistent Hashing](supp:consistent-hashing)
* Erik Nygren, Ramesh K. Sitaraman and Jennifer Sun, "The Akamai Network: A Platform for High-Performance Internet Applications", ACM SIGOPS Operating Systems Review, 2010
* David Karger et al., "Consistent Hashing and Random Trees: Distributed Caching Protocols for Relieving Hot Spots on the World Wide Web", STOC 1997
* [RFC 8555: Automatic Certificate Management Environment (ACME)](https://www.rfc-editor.org/rfc/rfc8555)
* [RFC 7871: Client Subnet in DNS Queries](https://www.rfc-editor.org/rfc/rfc7871)
* [RFC 9773: ACME Renewal Information (ARI) Extension](https://www.rfc-editor.org/rfc/rfc9773)
* [Let's Encrypt: FAQ](https://letsencrypt.org/docs/faq/) (certificate lifetime and renewal), [Decreasing Certificate Lifetimes to 45 Days](https://letsencrypt.org/2025/12/02/from-90-to-45.html) (2 December 2025) and [Rate Limits](https://letsencrypt.org/docs/rate-limits/) (ARI renewals are exempt)
* Bruce M. Maggs and Ramesh K. Sitaraman, "Algorithmic Nuggets in Content Delivery", ACM SIGCOMM Computer Communication Review, 2015 (one-hit wonders and cache admission)
* [Cloudflare: Details of the Cloudflare outage on July 2, 2019](https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/)
* [Fastly: Summary of June 8 outage](https://www.fastly.com/blog/summary-of-june-8-outage)
* [Anycast](https://en.wikipedia.org/wiki/Anycast) and [SYN cookies](https://en.wikipedia.org/wiki/SYN_cookies)
