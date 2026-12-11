# What Happens When You Type a URL

"What happens when you type a URL into the browser and press Enter?" is a classic warm-up question because it touches almost every building block in the primer: the [domain name system](#domain-name-system), [TCP](#transmission-control-protocol-tcp), [HTTP](#hypertext-transfer-protocol-http), [content delivery networks](#content-delivery-network), [load balancers](#load-balancer), [reverse proxies](#reverse-proxy-web-server), the [application layer](#application-layer), [caches](#cache) and the [database](#database). This lesson walks the whole path once, in order, so you can see where each lesson fits and where the milliseconds go.

We will follow a request for `https://shop.example.com/products/42?ref=home#reviews`.

## The whole trip at a glance

```text
Browser          OS / resolver        DNS servers         CDN edge        Load balancer   App + data
   │ parse URL, check HSTS and HTTP cache
   │── lookup shop.example.com ─►│
   │                             │── recursive query ─────►│ root → .com TLD → authoritative
   │◄──────── IP address (cached for TTL) ─────────────────│
   │── TCP SYN ──────────────────────────────────────────────►│
   │◄─ SYN-ACK ───────────────────────────────────────────────│
   │── ACK + TLS ClientHello (key share, SNI, ALPN) ─────────►│
   │◄─ ServerHello, certificate, Finished ────────────────────│
   │── Finished + GET /products/42 ──────────────────────────►│ cache hit? ── return it
   │                                                          │── miss ──────►│── route ──►│ cache → DB
   │◄──────────────────────── 200 OK + HTML ──────────────────│◄──────────────│◄───────────│
   │ parse HTML → fetch CSS/JS/images (same steps, mostly reusing the connection)
   │ build DOM + CSSOM → layout → paint → page visible
```

Each arrow that crosses the network costs at least one **round-trip time (RTT)**. On a 50 ms RTT link, a cold visit pays for DNS, the TCP handshake, the TLS handshake and the request itself before the first byte of HTML arrives. Much of web performance engineering is about removing or overlapping those round trips.

## Step 1: Parsing the URL

The browser first decides whether you typed a URL or a search query. If it is a URL, it splits it into parts:

| Part | Value | Notes |
|---|---|---|
| Scheme | `https` | Decides the protocol and the default port (443) |
| Host | `shop.example.com` | Internationalized names are converted to an ASCII form (Punycode) |
| Port | (default 443) | Only written when it differs from the default |
| Path | `/products/42` | Identifies the resource on the server |
| Query | `ref=home` | Sent to the server with the path |
| Fragment | `reviews` | **Never sent to the server**; the browser uses it to scroll to an element |

Two checks can short-circuit the trip before any network traffic:

* **HSTS**: if the site previously sent a `Strict-Transport-Security` header, or is on the browser's built-in HSTS preload list, a typed `http://` URL is upgraded to `https://` locally, without an insecure first request.
* **Caches**: a registered **service worker** may answer the request itself, and the **browser HTTP cache** may hold a fresh copy (`Cache-Control: max-age=…`) that can be used without contacting the server. This is the [client caching](#client-caching) layer from the primer. A stale copy with an `ETag` can be revalidated with a conditional request that returns `304 Not Modified`.

## Step 2: Finding the IP address (DNS)

The browser needs an IP address for `shop.example.com`. It checks, in order, its own DNS cache, then asks the operating system, whose **stub resolver** checks its cache and the `hosts` file. If nobody has a fresh answer, the stub resolver sends the question to a **recursive resolver**: usually run by the ISP or corporate network, or a public one such as `1.1.1.1` or `8.8.8.8`.

The recursive resolver does the legwork, walking down the DNS hierarchy:

1. **Root servers** do not know the answer but know who runs `.com`. There are 13 named root server identities, each served by many machines worldwide via anycast.
2. The **TLD servers** for `.com` reply with the name servers responsible for `example.com`.
3. The **authoritative name servers** for `example.com` return the actual record: an `A` record (IPv4), an `AAAA` record (IPv6), or a `CNAME` pointing to another name, which is then resolved in turn.

Every answer carries a **TTL** (time to live) that says how long it may be cached. The resolver caches the root and TLD referrals for a long time, so in practice most lookups need at most one or two network hops, and popular names are answered straight from the resolver's cache. The trade-off the primer mentions is that caching delays changes: if you move a service, clients may keep using the old address until the TTL expires. Teams lower TTLs before a planned migration and keep them short for records used in failover ([multi-region and disaster recovery](supp:multi-region-and-disaster-recovery)).

DNS normally runs over [UDP](#user-datagram-protocol-udp) port 53, falling back to TCP for large responses; encrypted variants (DNS over HTTPS or TLS) hide lookups from the networks in between.

**Where the CDN enters.** For a site behind a CDN, the authoritative answer is often a `CNAME` to the CDN's own domain. The CDN's DNS then returns the address of a nearby edge location, chosen by the resolver's location (or the client's network, if the resolver passes it along with the EDNS Client Subnet extension), or it hands out a single **anycast** address that the internet's routing delivers to the closest edge. Either way, the "server" the browser connects to is a CDN edge, not the origin.

## Step 3: Opening a connection (TCP)

With an IP address in hand, the browser opens a [TCP](#transmission-control-protocol-tcp) connection to port 443 using the **three-way handshake**:

1. Client → server: `SYN` (with its initial sequence number).
2. Server → client: `SYN-ACK`.
3. Client → server: `ACK`. The client may send data right after this.

That costs one RTT before any application data moves. TCP then provides ordered, reliable delivery with retransmissions, flow control and congestion control. A new connection starts with a small **congestion window** (slow start) and grows it as acknowledgements come back, which is one reason reusing a warm connection is faster than opening a new one. Browsers keep connections open (`keep-alive`) and reuse them for later requests to the same origin.

## Step 4: Securing the connection (TLS 1.3)

HTTPS layers **TLS** on top of TCP. TLS 1.3 (RFC 8446) needs a single round trip for a new connection:

1. **ClientHello**: supported cipher suites, a fresh **key share** (the client's half of an ephemeral Diffie-Hellman exchange), the server name it wants (**SNI**, so one IP can host many sites) and the application protocols it speaks (**ALPN**, for example `h2` or `http/1.1`).
2. **ServerHello**: the server picks a cipher suite and sends its own key share. Both sides can now derive the same session keys. Everything after this point is encrypted, including the server's **certificate**, a **CertificateVerify** signature proving it holds the certificate's private key, and a **Finished** message.
3. The client checks the certificate, sends its own **Finished**, and can immediately send the HTTP request.

Older TLS 1.2 needed two round trips. TLS 1.3 also supports **0-RTT resumption**: a returning client can send its first request together with the ClientHello. That early data can be replayed by an attacker, so it should only be used for requests that are safe to repeat (see idempotency in [distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).

**Checking the certificate.** The browser verifies that:

* the certificate chains up to a root certificate authority (CA) the browser or OS trusts, with valid signatures at each step;
* the requested host name appears in the certificate's Subject Alternative Name list;
* the current time is inside the validity period, and the certificate has not been revoked (browsers increasingly rely on revocation lists they download in compressed form, such as Chrome's CRLSets and Firefox's CRLite, rather than asking the CA online via OCSP);
* for publicly trusted certificates, browsers also expect proof that the certificate was logged in public **Certificate Transparency** logs.

Because the key exchange is ephemeral, recording today's traffic and stealing the server's private key later does not decrypt it (**forward secrecy**). The primer's [security](#security) section asks you to encrypt in transit; this is what that means in practice. See also [authentication and authorization](supp:authentication-and-authorization).

## Step 5: Speaking HTTP (1.1, 2 and 3)

The browser now sends `GET /products/42?ref=home` with headers such as `Host`, `Accept`, `Accept-Encoding: gzip, br`, `Cookie` and `User-Agent`. Over TCP, the choice between HTTP/1.1 and HTTP/2 was agreed during the TLS handshake via ALPN; HTTP/3 is used only when the browser already knows the server supports it (see below).

| | HTTP/1.1 | HTTP/2 | HTTP/3 |
|---|---|---|---|
| Transport | TCP (+ TLS) | TCP + TLS | **QUIC over UDP** (TLS 1.3 built in) |
| Format | Text | Binary frames | Binary frames |
| Requests per connection | One at a time | Many multiplexed **streams** | Many independent streams |
| Header compression | None | HPACK | QPACK |
| Head-of-line blocking | Per connection: a slow response blocks the next | Solved at the HTTP layer, but one lost TCP packet stalls **all** streams | Loss on one stream does not stall the others |
| Connection setup | TCP + TLS: 2 RTT | TCP + TLS: 2 RTT | Combined: 1 RTT (0-RTT on resumption) |
| Connections per origin | Browsers open about 6 in parallel to work around one-at-a-time requests | One | One, which can survive a network change (Wi-Fi → mobile) thanks to connection IDs |

**HTTP/3** runs over **QUIC** (RFC 9000), a transport built on [UDP](#user-datagram-protocol-udp) that implements reliability, congestion control and encryption itself. Because each stream is ordered independently, a lost packet only delays the stream it belongs to. Servers advertise HTTP/3 support with an `Alt-Svc` response header or a DNS `HTTPS` record. With only `Alt-Svc`, the very first visit uses HTTP/2 (or 1.1) over TCP and later connections switch to HTTP/3; a DNS `HTTPS` record lets the browser try QUIC from the start. Either way the browser keeps a TCP fallback for networks that block UDP.

The rest of the primer's [HTTP](#hypertext-transfer-protocol-http) lesson (verbs, status codes, idempotency) applies unchanged across all three versions: they change how bytes travel, not what a request means.

## Step 6: The CDN edge

The request first lands at the CDN edge server, which terminates TLS close to the user. The edge looks up the URL in its cache:

* **Hit**: the edge returns the stored response immediately. For static assets (images, CSS, JavaScript bundles) this is the normal case, and it is why the primer recommends a [CDN](#content-delivery-network) to cut latency and origin load. Whether a response may be cached, and for how long, is controlled by the origin's `Cache-Control`, `Expires` and `Vary` headers.
* **Miss**: the edge forwards the request toward the origin, often through a regional mid-tier cache ("origin shield") so that a miss in many edges becomes one request to the origin. This is the [pull CDN](#pull-cdns) model.

Personalized HTML such as a product page with your cart in it is usually not cached at the edge, but the edge still helps: it keeps warm, long-lived connections to the origin and may run edge logic (redirects, A/B routing, bot filtering, [rate limiting](supp:rate-limiting)).

## Step 7: Load balancer and reverse proxy

At the origin, the request reaches a [load balancer](#load-balancer):

* A **layer 4** balancer forwards TCP/UDP flows by IP and port; a **layer 7** balancer reads the HTTP request and can route by path, header or cookie ([layer 4 vs layer 7](#layer-7-load-balancing)).
* It spreads requests across healthy servers (round robin, least connections, hashing) and removes servers that fail **health checks**.
* It often terminates TLS, so internal hops use plain HTTP or a separate internal TLS (mutual TLS in a service mesh).

Behind it, a [reverse proxy / web server](#reverse-proxy-web-server) such as NGINX may serve static files, compress responses, buffer slow clients, add security headers and route `/products/*` to the product service. In many deployments the load balancer and reverse proxy are the same component.

## Step 8: Application server, caches and database

The [application layer](#application-layer) now does the real work for `GET /products/42`:

1. **Authenticate** the session cookie or token; check what the user may see.
2. **Read through the cache**: with [cache-aside](#cache-aside), look up `product:42` in Redis or Memcached. A hit returns in well under a millisecond on the same network.
3. **On a miss, query the database**, often a [read replica](#master-slave-replication) for a read like this, then populate the cache with a TTL. If the page needs data from several services (price, stock, reviews), the server fans out in parallel ([scatter-gather](supp:scatter-gather)) with timeouts and fallbacks ([resilience patterns](supp:resilience-patterns)).
4. **Render** the HTML (or return JSON for a client-rendered app) and put slow side effects, such as recording the page view for analytics, on a [message queue](#message-queues) instead of making the user wait.

Each hop here is short (same data center: a fraction of a millisecond) compared with the user's RTT, but a cache miss that triggers a slow query, or a fan-out that waits for its slowest dependency, can still dominate the total. That is why server-side latency is reported as percentiles such as p99 ([observability](supp:observability)).

## Step 9: The response travels back

The server responds with a status line and headers, for example:

```text
HTTP/2 200
content-type: text/html; charset=utf-8
content-encoding: br
cache-control: private, max-age=0, must-revalidate
etag: "p42-v17"
set-cookie: session=…; HttpOnly; Secure; SameSite=Lax
```

The body is compressed (Brotli or gzip) and streamed back through the load balancer and CDN edge to the browser. Streaming matters: the browser can start parsing the first bytes of HTML before the last bytes leave the server. The delay from the start of the navigation (including any redirects, DNS, TCP and TLS setup) until the first byte of the response arrives is called the **time to first byte (TTFB)**.

## Step 10: Rendering the page

The browser turns bytes into pixels through the **critical rendering path**:

1. **Parse HTML** incrementally into the **DOM** tree. A *preload scanner* looks ahead in the HTML and starts downloading referenced CSS, scripts and images early.
2. **Parse CSS** into the **CSSOM**. CSS is *render-blocking*: the browser will not paint until the stylesheets it needs have arrived, to avoid showing unstyled content.
3. **Run JavaScript.** A plain `<script>` is *parser-blocking*: HTML parsing stops while it downloads and runs. `defer` scripts download in parallel and run after parsing, in order; `async` scripts run as soon as they arrive. Modules are deferred by default.
4. Combine DOM and CSSOM into a **render tree**, compute geometry (**layout**), fill in pixels (**paint**), and **composite** layers on the GPU.

Every image, font, stylesheet and script repeats steps 2–9 (usually reusing the existing connection; other origins need their own DNS, TCP and TLS). Common optimizations follow directly from this path:

* Inline the small amount of CSS needed for the first screen; load the rest without blocking.
* Use `defer` for scripts, split large bundles, and avoid long tasks on the main thread.
* `preconnect` to third-party origins and `preload` critical fonts or hero images.
* Give static assets content-hashed file names and long `max-age` values, while HTML stays short-lived.

## Where the time goes

A rough cold-visit budget on a 50 ms RTT connection, ignoring server time and bandwidth:

| Phase | HTTP/2 over TCP + TLS 1.3 | HTTP/3 over QUIC |
|---|---|---|
| DNS (cache miss at the resolver, one hop) | ~1 RTT | ~1 RTT |
| Transport + TLS handshake | 2 RTT (TCP, then TLS) | 1 RTT (combined) |
| Request → first byte | 1 RTT | 1 RTT |
| **Total before HTML starts arriving** | **~4 RTT ≈ 200 ms** | **~3 RTT ≈ 150 ms** |

The DNS row treats the resolver lookup as one round trip of the same length; in reality the resolver may be closer or farther than the web server. The HTTP/3 column assumes the browser already knows the site speaks HTTP/3 (from a DNS `HTTPS` record or an earlier visit).

On a repeat visit with cached DNS, a new connection using TLS 1.3 **0-RTT** resumption needs two RTTs over TCP (TCP handshake, then TLS plus the request together) or one over QUIC; if a connection to the site is still open, the request costs a single RTT. Assets served from the browser cache cost nothing at all. The primer's [latency numbers](#latency-numbers-every-programmer-should-know) explain why the user's distance to the nearest server matters far more than a few extra microseconds of server CPU: one transatlantic round trip (about 150 ms in the primer's table) takes as long as roughly 300 round trips inside a data center (0.5 ms each), or over a million main-memory references.

```diagram
{
  "title": "Serving a page request",
  "nodes": [
    { "id": "browser", "type": "client", "label": "Browser", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "DNS resolver", "x": 1, "y": 1 },
    { "id": "cdn", "type": "cdn", "label": "CDN edge", "x": 2, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load balancer", "x": 4, "y": 3 },
    { "id": "proxy", "type": "web", "label": "Reverse proxy", "x": 5, "y": 3 },
    { "id": "app", "type": "service", "label": "App server", "x": 6, "y": 3 },
    { "id": "cache", "type": "cache", "label": "Redis cache", "x": 7, "y": 2 },
    { "id": "db", "type": "sql", "label": "SQL read replica", "x": 8, "y": 3 },
    { "id": "queue", "type": "queue", "label": "Analytics queue", "x": 7, "y": 5 }
  ],
  "edges": [
    { "from": "browser", "to": "dns", "label": "lookup" },
    { "from": "browser", "to": "cdn", "label": "HTTPS" },
    { "from": "cdn", "to": "lb", "label": "cache miss" },
    { "from": "lb", "to": "proxy" },
    { "from": "proxy", "to": "app" },
    { "from": "app", "to": "cache", "label": "cache-aside" },
    { "from": "app", "to": "db", "label": "on miss" },
    { "from": "app", "to": "queue", "label": "page view" }
  ]
}
```

## Using it in an interview

* Structure the answer as **layers** and ask which one the interviewer wants to go deep on.
* Point out the cache at every layer (browser, OS, resolver, CDN, application, database) and the TTL that governs it.
* Count round trips and explain how TLS 1.3, HTTP/3, connection reuse and CDNs remove them.
* Mention failure and scaling: DNS TTLs during failover, load balancer health checks, stateless app servers ([horizontal scaling](#horizontal-scaling)), replicas and caches in front of the database.

### Disadvantage(s): the layers that make the web fast

* Every cache layer can serve stale content; invalidation must be designed, not assumed (purging the CDN, versioned asset names, short HTML TTLs).
* TLS termination at the edge means the CDN sees decrypted traffic; you trust the provider with it.
* HTTP/3 depends on UDP, which some networks block or throttle, so a TCP fallback is always required.
* 0-RTT and aggressive caching both trade safety for speed and must be limited to idempotent, non-personalized requests.

## Source(s) and further reading

* [What happens when… (community write-up)](https://github.com/alex/what-happens-when)
* [How DNS works (Cloudflare Learning Center)](https://www.cloudflare.com/learning/dns/what-is-dns/)
* [RFC 8446: The Transport Layer Security (TLS) Protocol Version 1.3](https://www.rfc-editor.org/rfc/rfc8446)
* [RFC 9000: QUIC](https://www.rfc-editor.org/rfc/rfc9000) and [RFC 9114: HTTP/3](https://www.rfc-editor.org/rfc/rfc9114)
* [RFC 9113: HTTP/2](https://www.rfc-editor.org/rfc/rfc9113)
* [Time to First Byte (web.dev)](https://web.dev/articles/ttfb)
* [Critical rendering path (MDN)](https://developer.mozilla.org/en-US/docs/Web/Performance/Guides/Critical_rendering_path)
* [High Performance Browser Networking (Ilya Grigorik)](https://hpbn.co/)
* [Introduction to architecting systems for scale](http://lethain.com/introduction-to-architecting-systems-for-scale/) — linked from the primer
