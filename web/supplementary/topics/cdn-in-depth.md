# CDNs in Depth

The primer's [content delivery network](#content-delivery-network) section gives a CDN's two benefits (content close to users, less work for your servers) and contrasts [push CDNs](#push-cdns) with [pull CDNs](#pull-cdns). This lesson opens up the machinery: routing to the edge, cache keys and headers, tiered caching, invalidation, dynamic content, video, security, and the hit-ratio and cost arithmetic. Storing the files themselves is covered in [Blob and Object Storage](supp:blob-and-object-storage), and the request's full journey in [What Happens When You Type a URL](supp:lessons-extra/url-to-page).

## PoPs and edge servers

A CDN is a set of **points of presence (PoPs)** in many cities, usually at internet exchange points and inside large ISPs, a few network hops from users. Each PoP holds many **edge servers** that terminate client connections and cache content in memory and on SSD.

Storing every object on every server in a PoP would waste space and multiply misses, so a common design is to hash the cache key within a PoP (often with [consistent hashing](supp:consistent-hashing)) to give each object one "owner" server, while very popular objects are copied to several servers to spread their load.

```diagram
{
  "title": "Request path through a tiered CDN",
  "nodes": [
    { "id": "user", "type": "client", "label": "User", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "CDN DNS / anycast", "x": 2, "y": 1 },
    { "id": "edge", "type": "cdn", "label": "Edge PoP", "x": 2, "y": 3 },
    { "id": "edge2", "type": "cdn", "label": "Other edge PoPs", "x": 2, "y": 5 },
    { "id": "shield", "type": "cdn", "label": "Origin shield", "x": 5, "y": 4 },
    { "id": "lb", "type": "lb", "label": "Origin LB", "x": 7, "y": 4 },
    { "id": "app", "type": "service", "label": "App servers", "x": 9, "y": 3 },
    { "id": "store", "type": "object-store", "label": "Object store", "x": 9, "y": 5 }
  ],
  "edges": [
    { "from": "user", "to": "dns", "label": "resolve" },
    { "from": "user", "to": "edge", "label": "HTTPS" },
    { "from": "edge", "to": "shield", "label": "miss" },
    { "from": "edge2", "to": "shield", "label": "miss" },
    { "from": "shield", "to": "lb", "label": "miss" },
    { "from": "lb", "to": "app", "label": "dynamic" },
    { "from": "lb", "to": "store", "label": "static" }
  ]
}
```

## How requests reach the edge

The primer says DNS resolution tells clients which server to contact. There are two ways to do it:

| | DNS-based mapping | Anycast |
|---|---|---|
| Mechanism | Your hostname is a `CNAME` to the CDN's domain; the CDN's authoritative DNS returns the IP of a PoP chosen for that resolver | Every PoP announces the same IP prefix over BGP; internet routing delivers packets to the "nearest" PoP |
| Who decides | The CDN, per DNS query, using location, PoP load and health | The internet's routing tables (shortest AS path, operator policy) |
| Precision | Sees the resolver's address, not the user's, unless the resolver sends EDNS Client Subnet (RFC 7871) | Follows network topology, which is usually but not always geographically close |
| Failover | Limited by DNS caching for the record's TTL | Withdraw the route; traffic moves as routing converges |
| Attack absorption | Attack aimed at one PoP's IP hits that PoP | Attack traffic is spread over every PoP announcing the prefix |

Large CDNs often combine them. [DNS in depth](supp:topics/dns-in-depth) covers resolvers, TTLs and GeoDNS, and [Load Balancing Algorithms and Proxies](supp:topics/load-balancing-algorithms) covers anycast as a global load-balancing technique.

## What gets cached: cache keys and headers

### The cache key

The **cache key** identifies "the same response". A common default is scheme + host + path + query string, but defaults vary (CloudFront's recommended cache policy, for example, leaves query strings out). Two requests with different keys are cached separately, so the key decides both correctness and hit ratio:

* **Too broad** (omitting something that changes the response) serves one user's variant to another, such as a personalized page or a response with `Set-Cookie`.
* **Too narrow** splits one object into many copies: tracking parameters (`?utm_source=…`) or reordered query strings make every request a miss. Sort parameters and drop ones the origin ignores.

### Cache-Control and friends

HTTP caching is defined in RFC 9111, and the general rules (freshness, `ETag` revalidation, `Vary`) are explained in [HTTP versions and HTTPS](supp:topics/http-and-https#headers-and-caching). This section covers what they mean for a CDN. The origin controls the CDN mostly through response headers:

| Directive | Meaning for a CDN |
|---|---|
| `max-age=N` | Fresh for N seconds (browsers and CDNs) |
| `s-maxage=N` | Overrides `max-age` for **shared** caches such as CDNs, so the edge can keep an object longer than browsers do |
| `public` / `private` | `private` means only the user's browser may store it; the CDN must not |
| `no-store` | Nobody may store it (secrets, personalized data) |
| `no-cache` | May be stored but must be **revalidated** with the origin before every use |
| `stale-while-revalidate=N` | After expiry, serve the stale copy for up to N seconds while fetching a new one in the background (RFC 5861) |
| `stale-if-error=N` | Serve the stale copy for up to N seconds if the origin is failing (RFC 5861) |
| `immutable` | The content at this URL will never change; do not revalidate (RFC 8246) |

Some CDNs also honour `CDN-Cache-Control` (RFC 9213) or a vendor `Surrogate-Control` header, which only the CDN reads. Without an explicit lifetime, caches may guess one from `Last-Modified` (RFC 9111 calls 10% of the time since modification typical), so set lifetimes explicitly.

**Revalidation** makes expiry cheap for the edge too: a conditional request to the origin returns `304 Not Modified` with no body when nothing changed.

**`Vary`** tells caches which request headers change the response, adding them to the key. `Vary: Accept-Encoding` is normal (gzip, Brotli and identity variants). `Vary: User-Agent` or `Vary: Cookie` effectively disables caching; normalize instead (for example, key on a "mobile"/"desktop" class).

### Hit ratio

* **Request hit ratio**: the share of requests served from cache.
* **Byte hit ratio**: the share of bytes served from cache, which drives bandwidth and egress cost. Many small API misses can coexist with a high byte hit ratio.

Hit ratio falls with short TTLs, fragmented keys, a long tail of rare objects, and many PoPs (each must miss once before it can hit).

## Origin shield and tiered caching

Without tiers, with *P* PoPs, a new or expired object can cause up to *P* origin fetches. **Tiered caching** puts regional parent caches between edges and origin, and an **origin shield** is a single designated tier that every edge miss passes through before reaching the origin, turning many edge misses into one origin fetch per object per expiry.

**Request collapsing** (coalescing) adds to this: if 1,000 requests for the same missing object arrive at once, one goes upstream and the rest wait for it. Together they protect the origin from a **thundering herd** when a popular object expires or is purged, at the cost of an extra hop on misses. Cache stampedes in application caches are covered in [Cache eviction, stampedes and hot keys](supp:cache-eviction-and-failures).

## Push vs pull, in more depth

The primer describes pull CDNs as fetching on first request and push CDNs as receiving uploads. In practice:

* **Pull** is the default for websites and APIs: configure an origin and caching rules, and the CDN fills itself. It costs a first-request miss per PoP and refetches after expiry, which tiering and long TTLs reduce.
* **Push** (pre-positioning) suits large, predictable content such as a software release, a game patch or a big launch: upload or prefetch ahead of time so neither the first user nor the origin pays for the launch-day misses. You pay to store everything everywhere and must remove it yourself.
* Hybrids are common: the build pipeline pushes to an object-store origin, and the CDN pulls from it on demand.

## Invalidation and purging

There are two ways to change content behind a CDN:

1. **Versioned (fingerprinted) URLs.** Put a content hash or version in the file name: `app.3f9a1c.js`. Serve it with `Cache-Control: public, max-age=31536000, immutable`. A new build produces new names; nothing is purged, old and new versions never mix in one page, and rollback is instant. Keep the HTML that names them on a short TTL or `no-cache`.
2. **Purges.** Ask the CDN to drop or mark stale a URL, a prefix, or a group of objects tagged at response time (surrogate keys or cache tags, e.g. "every page that shows product 42"). Purges take time to reach every PoP, may be rate-limited, and a "purge everything" at peak sends the whole working set back to the origin. A **soft purge** marks objects stale instead of deleting them, so they can still be served while fresh copies are fetched.

Rule of thumb: version anything that can be versioned (assets, media renditions), use tag-based purges for content whose URL must stay stable (articles, product pages), and use short TTLs plus `stale-while-revalidate` for content that changes constantly.

## Dynamic content and edge compute

A personalized response cannot be shared, but a CDN still speeds it up:

* **TLS and TCP terminate at the edge**, so the expensive handshake round trips are short ([HTTP and HTTPS](supp:topics/http-and-https)).
* The edge keeps **warm connections** to the origin over the CDN's backbone, avoiding a new long-haul handshake per request.
* **Micro-caching**: caching a public but fast-changing response (a scoreboard, a trending list) for even 1–5 seconds turns thousands of requests per second into about one origin request per second per PoP, or one in total behind an origin shield with request collapsing.
* **Edge compute** (for example Cloudflare Workers, AWS Lambda@Edge and CloudFront Functions, Fastly Compute) runs your code in the PoP: redirects, A/B bucket assignment, authentication checks, header rewrites, image resizing, or assembling a page from cached fragments. Edge code should be small and stateless; consistent writes still go to the origin.

## Video and large files

* **Range requests** (RFC 9110): a client asks for `Range: bytes=1000000-1999999` and gets `206 Partial Content`. Downloaders resume and video players seek this way. CDNs often cache large files in fixed-size **slices**, so the last megabyte of a 4 GB file does not wait for the whole file.
* **Segmented streaming**: HLS and DASH cut video into small segments (a few seconds each) at several bitrates, each a separate small, cacheable URL. Segments are immutable, so they cache perfectly; for live streams, the playlist or manifest changes every few seconds and gets a very short TTL. The [video streaming problem](supp:problems/video-streaming) walks through the manifests and adaptive bitrate.

## Security at the edge

* **DDoS absorption**: a volumetric attack is spread over the whole network (especially with anycast) instead of your data centre.
* **WAF and bot management**: inspect requests for injection patterns, block abusive clients, and apply [rate limits](supp:rate-limiting) before traffic reaches the origin.
* **Origin cloaking**: the origin accepts traffic only from the CDN (address allow-list, secret header or mutual TLS), so attackers cannot bypass the edge.
* **Signed URLs and signed cookies**: the application signs a URL (or cookie) granting access to a path until an expiry; the edge verifies it without calling the origin, so private media is still served from cache (compare pre-signed URLs in [Blob and Object Storage](supp:blob-and-object-storage)).

## Cost, consistency and failure modes

### A worked hit-ratio and egress example

Assumptions (illustrative prices, not any provider's price list):

* An image-heavy site serves **5,000 requests/s** on average, average response **100 KB**.
* Month = 30 days = 2,592,000 s. Decimal units (1 TB = 1,000 GB).
* Cloud egress from the origin to the internet: **$0.08/GB**. CDN delivery to users: **$0.03/GB**. Origin-to-CDN transfer: **$0.02/GB**.
* CDN byte hit ratio **95%**, request hit ratio **90%**.

Traffic:

* Bandwidth: 5,000 × 100 KB = 500,000 KB/s = **500 MB/s ≈ 4 Gbit/s**.
* Monthly volume: 500 MB/s × 2,592,000 s = 1,296,000,000 MB = **1,296 TB = 1,296,000 GB**.

Without a CDN, the origin serves everything: 1,296,000 GB × $0.08 = **$103,680/month**, and the origin must handle 5,000 requests/s and 4 Gbit/s.

With the CDN:

* CDN delivery: 1,296,000 GB × $0.03 = $38,880.
* Origin fill: 5% of bytes = 64,800 GB × $0.02 = $1,296.
* Total ≈ **$40,176/month**, and the origin sees only 10% of requests (**500 requests/s**) and 5% of bytes (about 200 Mbit/s).

Sensitivity: raising the byte hit ratio from 95% to 99% cuts origin fill from 64,800 GB to 12,960 GB, a **5× reduction in origin traffic**, yet barely changes the total bill (the CDN delivery charge dominates). Hit ratio is mainly an origin-capacity and resilience lever; the egress price difference is the cost lever.

Tiering, with the same caution: if the site has 1 million distinct images, each expiring once a day, and 200 PoPs, the worst case without a shield (every image requested in every PoP) is 200 million origin fetches a day; with a single shield it is at most 1 million (one per object per expiry), plus refetches of objects the shield evicted early for lack of space.

### Failure modes

* **Stale content** until the TTL expires or a purge propagates; versioned URLs avoid it.
* **Leaked personal data** from caching a private response under a shared key; mark such responses `private` or `no-store`.
* **Cache poisoning**: if a request header the origin uses (say, `X-Forwarded-Host`) is not part of the cache key, an attacker can get a malicious variant cached and served to everyone. Key on every input that changes the response, or strip such headers at the edge.
* **Thundering herd to origin** after a purge-all, a mass expiry (many objects given the same TTL at the same moment) or a cold new PoP. Use shield, collapsing, jittered TTLs and soft purges.
* **CDN outage or misconfiguration** takes down every site behind it; critical services use **multi-CDN** with DNS steering.

### Disadvantage(s): CDN in depth

* Another layer of caching means another source of staleness, and debugging requires looking at cache-status headers at each tier.
* Cache rules are a correctness concern, not just a performance one: a wrong key or header leaks data.
* Edge compute is constrained (limited CPU time, memory and APIs) and puts code in yet another runtime.

## In an interview

* Say what goes through the CDN (static assets, media segments, cacheable API responses) and what does not (personalized or write traffic).
* State the cache policy: versioned asset URLs with long `max-age` and `immutable`, short TTLs plus `stale-while-revalidate` for HTML, `private` for user data.
* Protect the origin: origin shield, request collapsing, origin cloaking.
* Do the arithmetic: origin load = total × (1 − hit ratio). A 95% vs 99% hit ratio is a 5× difference at the origin.
* For video, mention segments, immutable caching and range requests; for private content, signed URLs.

## Source(s) and further reading

* [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111)
* [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110) — conditional and range requests
* [RFC 5861: HTTP Cache-Control Extensions for Stale Content](https://www.rfc-editor.org/rfc/rfc5861)
* [RFC 8246: HTTP Immutable Responses](https://www.rfc-editor.org/rfc/rfc8246)
* [RFC 9213: Targeted HTTP Cache Control](https://www.rfc-editor.org/rfc/rfc9213)
* [RFC 7871: Client Subnet in DNS Queries](https://www.rfc-editor.org/rfc/rfc7871)
* [MDN: HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching)
* [Amazon CloudFront: serving private content with signed URLs and signed cookies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PrivateContent.html)
* [Amazon CloudFront: Origin Shield](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-shield.html)
* [PortSwigger Web Security Academy: web cache poisoning](https://portswigger.net/web-security/web-cache-poisoning)
* [Content delivery network](https://en.wikipedia.org/wiki/Content_delivery_network) and [Anycast](https://en.wikipedia.org/wiki/Anycast)
* [AlgoMaster: Content Delivery Network (CDN)](https://algomaster.io/learn/system-design/content-delivery-network-cdn)
