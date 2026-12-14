# HTTP Versions and HTTPS

The primer's [HTTP](#hypertext-transfer-protocol-http) section describes HTTP as a request/response protocol and lists the main verbs with whether they are safe, idempotent and cacheable. This lesson goes further in three directions: the semantics you use when designing APIs and caches (status codes, conditional requests, caching headers), how each HTTP version changed the way those messages travel and why, and what HTTPS adds, from the TLS 1.3 handshake to certificates, TLS termination, mutual TLS and HSTS.

Two existing lessons cover neighbouring ground and are not repeated here: [What happens when you type a URL](supp:lessons-extra/url-to-page) walks one page load end to end (including a short version comparison and how browsers check a certificate), and [real-time communication](supp:real-time-communication) covers WebSockets, SSE and long polling. The transport underneath (TCP handshakes, slow start, head-of-line blocking) is explained in [networking fundamentals](supp:topics/networking-fundamentals).

## HTTP semantics: what a message means

Since 2022 the meaning of HTTP is defined once, independently of the wire format, in RFC 9110 (semantics) and RFC 9111 (caching). HTTP/1.1, HTTP/2 and HTTP/3 are three ways of carrying the same messages. Everything in this section applies to all of them.

### Methods: safe and idempotent

* **Safe** methods do not change server state as far as the client is concerned: `GET`, `HEAD`, `OPTIONS`, `TRACE`. Crawlers, prefetchers and caches may send them freely.
* **Idempotent** methods have the same effect whether sent once or many times: all safe methods plus `PUT` and `DELETE`. `POST` and `PATCH` are not idempotent in general.

Idempotency is what makes **retries** safe. When a connection drops after a request was sent but before the response arrived, the client cannot know whether the server acted. HTTP lets clients and proxies retry idempotent requests automatically in this situation (many do, some only when configured), but they should not retry `POST` automatically (RFC 9110 §9.2.2). To make `POST` retryable (payments, order creation), APIs accept an **idempotency key** header and deduplicate on the server; see [distributed transactions and idempotency](supp:distributed-transactions-and-idempotency) and [API design practices](supp:api-design-practices).

### Status code classes

| Class | Meaning | Codes worth knowing |
|---|---|---|
| 1xx | Informational, more to come | `101 Switching Protocols` (WebSocket upgrade), `103 Early Hints` |
| 2xx | Success | `200 OK`, `201 Created`, `204 No Content`, `206 Partial Content` (range requests) |
| 3xx | Redirection or "use your cache" | `301`/`308` permanent, `302`/`307` temporary (`307`/`308` keep the method), `304 Not Modified` |
| 4xx | The client's request is wrong | `400`, `401` (not authenticated), `403` (not allowed), `404`, `409 Conflict`, `412 Precondition Failed`, `429 Too Many Requests` |
| 5xx | The server failed | `500`, `502 Bad Gateway` and `504 Gateway Timeout` (a proxy's upstream failed), `503 Service Unavailable` (often with `Retry-After`) |

The class drives system behaviour: clients and load balancers retry `502`/`503`/`504` (and `429`, honouring `Retry-After`) with backoff, but only for idempotent requests or ones carrying an idempotency key; other `4xx` are not retried, and `5xx` usually count against the error budget while `4xx` do not. See [rate limiting](supp:rate-limiting) for `429` and [resilience patterns](supp:resilience-patterns) for retries.

### Headers and caching

Headers carry metadata: content type and encoding, authentication, tracing IDs, and, most importantly for system design, **caching rules**. HTTP caching happens in browsers, CDNs and reverse proxies (the primer's [client caching](#client-caching) and [CDN caching](#cdn-caching)), and it is controlled by the origin's response headers.

**Freshness** with `Cache-Control`:

| Directive | Effect |
|---|---|
| `max-age=N` | Fresh for N seconds; may be reused without contacting the server |
| `s-maxage=N` | Like `max-age` but only for shared caches (CDNs, proxies) |
| `public` / `private` | Whether shared caches may store it; `private` is for per-user responses |
| `no-cache` | May be stored, but must be **revalidated** before every reuse |
| `no-store` | Must not be stored at all (sensitive data) |
| `immutable` | Will never change during its freshness lifetime; skip revalidation |
| `stale-while-revalidate=N` | May be served stale for N seconds while a background refresh runs |

**Validation** with conditional requests. When a cached copy is stale, the cache asks whether it is still current instead of downloading it again:

```text
GET /api/products/42                      HTTP/1.1 200 OK
                                           ETag: "v17"
                                           Cache-Control: max-age=60
... 60 seconds later ...
GET /api/products/42                      HTTP/1.1 304 Not Modified
If-None-Match: "v17"                       ETag: "v17"      (no body)
```

An **ETag** is an opaque version identifier; `Last-Modified` with `If-Modified-Since` is the older, timestamp-based equivalent. The same validators give you **optimistic concurrency** for writes: `PUT` with `If-Match: "v17"` succeeds only if nobody changed the resource in between, otherwise the server returns `412 Precondition Failed`. The `Vary` header tells caches which request headers (for example `Accept-Encoding`) select different versions of a response, so they store them separately.

A common production pattern: give static assets content-hashed file names and `Cache-Control: public, max-age=31536000, immutable`, and give HTML a short `max-age` or `no-cache` so new deployments are picked up quickly.

### Cookies, briefly

**Cookies** (RFC 6265) add state to stateless HTTP: the server sends `Set-Cookie` and the browser returns it in a `Cookie` header. Mark session cookies `HttpOnly` (hidden from JavaScript), `Secure` (HTTPS only) and `SameSite` (defined in the RFC 6265bis update; limits cross-site sending, against CSRF), and never let shared caches store cookie-dependent responses. Sessions versus tokens are covered in [authentication and authorization](supp:authentication-and-authorization).

## How the versions evolved

### HTTP/1.0 and HTTP/1.1

**HTTP/1.0** (RFC 1945, 1996) opened a new TCP connection for every request by default. Each image on a page paid a full TCP handshake and slow start.

**HTTP/1.1** (1997, now RFC 9112) made connections **persistent by default** (keep-alive), required the `Host` header so one IP address could serve many sites, and added chunked transfer encoding for streaming responses of unknown length. It also defined **pipelining**: sending several requests without waiting for responses. Pipelining failed in practice because responses must come back **in request order**, so one slow response blocks all those behind it (head-of-line blocking at the HTTP layer), and many proxies handled it incorrectly. Browsers ship with it disabled.

So each connection carries one request at a time; browsers open about six per origin, and sites added hacks (domain sharding, sprites, concatenation) that became counterproductive under HTTP/2.

### HTTP/2

HTTP/2 (RFC 7540 in 2015, revised as RFC 9113) keeps the semantics and changes the wire format:

* **Binary framing.** Messages are split into typed frames (`HEADERS`, `DATA`, `SETTINGS`, `WINDOW_UPDATE`, `RST_STREAM`, `GOAWAY`, …) instead of text lines.
* **Multiplexing.** Each request/response pair is a **stream** with an ID; frames from many streams interleave on **one** TCP connection, so a slow response no longer blocks others at the HTTP layer.
* **HPACK header compression** (RFC 7541). Headers are highly repetitive (cookies, user agent). HPACK uses a static table of common headers, a per-connection dynamic table of recently sent ones, and Huffman coding. It avoids general-purpose compression such as DEFLATE because compressing secrets alongside attacker-controlled data leaked them in the CRIME attack.
* **Flow control per stream and per connection**, so one large download cannot starve the others.

The remaining problem is **TCP head-of-line blocking**. All streams share one TCP byte stream, so a single lost packet stalls every stream until it is retransmitted. On a lossy mobile network, one HTTP/2 connection can do worse than six HTTP/1.1 connections. Server push, an HTTP/2 feature for sending resources before they were requested, saw little use and major browsers have removed support for it; `103 Early Hints` is the lighter replacement.

### HTTP/3 and QUIC

HTTP/3 (RFC 9114, 2022) maps HTTP onto **QUIC** (RFC 9000), a transport that runs over UDP and is implemented in user space rather than the OS kernel:

* **Streams live in the transport.** QUIC orders data per stream, so a lost packet delays only the streams whose data it carried. This removes TCP's head-of-line blocking.
* **TLS 1.3 is built in** (RFC 9001). Transport and cryptographic handshakes are combined into **one round trip** for a new connection, and returning clients can use **0-RTT** to send a request in their very first flight.
* **Connection migration.** Connections are identified by **connection IDs**, not by the IP/port 4-tuple, so a phone moving from Wi-Fi to cellular keeps its connection instead of reconnecting.
* **QPACK** (RFC 9204) replaces HPACK, because HPACK assumes headers arrive in order, which independent streams no longer guarantee.
* Almost all of the transport header is encrypted, so middleboxes cannot inspect or ossify it, and QUIC can evolve without OS upgrades.

Clients discover HTTP/3 through an `Alt-Svc` response header or a DNS `HTTPS` record, and must keep a TCP fallback because some networks block or throttle UDP. QUIC also typically costs more CPU per byte than kernel TCP, partly because the work happens in user space.

### Comparison

| | HTTP/1.0 | HTTP/1.1 | HTTP/2 | HTTP/3 |
|---|---|---|---|---|
| Current spec | RFC 1945 | RFC 9112 | RFC 9113 | RFC 9114 |
| Transport | TCP | TCP | TCP (TLS in practice) | QUIC over UDP |
| Connection reuse | No (new connection per request) | Yes, keep-alive | Yes, one connection per origin | Yes, survives network changes |
| Concurrency on one connection | One request | One at a time (pipelining unusable) | Multiplexed streams | Multiplexed, independent streams |
| Wire format | Text | Text | Binary frames | Binary frames |
| Header compression | None | None | HPACK | QPACK |
| Head-of-line blocking | Per connection | HTTP level and TCP level | TCP level only | Removed (per stream only) |
| New connection cost with TLS 1.3 | 2 RTT + request | 2 RTT + request | 2 RTT + request | 1 RTT + request (0-RTT on resumption) |

## HTTPS: HTTP over TLS

### What TLS provides

TLS gives three guarantees: **confidentiality** (eavesdroppers see only encrypted bytes), **integrity** (any modification is detected, because every record is protected by authenticated encryption such as AES-GCM or ChaCha20-Poly1305) and **authentication** (the client knows it is talking to the holder of a certificate for the requested name; optionally the server also authenticates the client). It does not hide which IP address you connect to, and traffic sizes and timing remain visible.

TLS 1.3 (RFC 8446) simplified the protocol considerably: it removed RSA key exchange and static Diffie-Hellman (so every full handshake has **forward secrecy**; PSK-only resumption and 0-RTT data are the exceptions), removed old ciphers, compression and renegotiation, and cut the full handshake from two round trips to one.

### The TLS 1.3 handshake step by step

```text
Client                                              Server
ClientHello
  + key_share, supported_versions, SNI, ALPN
  + signature_algorithms, (psk for resumption)  ──────►
                                                    ServerHello + key_share
                                                    {EncryptedExtensions}
                                                    {Certificate}
                                                    {CertificateVerify}
                                               ◄──── {Finished}
{Finished}
[HTTP request]                                  ──────►
                                               ◄──── [HTTP response]
{ } = encrypted with handshake keys   [ ] = encrypted with application keys
```

1. **ClientHello.** The client sends a random value, the cipher suites and groups it supports, and a **key share** for the group it guesses the server will pick (today usually the hybrid post-quantum X25519MLKEM768, with plain X25519 as a fallback). It names the site in **SNI** and lists application protocols in **ALPN** (`h2`, `http/1.1`).
2. **ServerHello.** The server picks the parameters and returns its own key share. Both sides now compute the same Diffie-Hellman secret and derive **handshake keys** from it using HKDF. If the client guessed a group the server does not accept, the server sends a **HelloRetryRequest**, costing one extra round trip.
3. **Encrypted server messages.** Everything after ServerHello is encrypted: **EncryptedExtensions** (such as the ALPN choice), the **Certificate** chain, **CertificateVerify** (a signature over the handshake transcript, proving the server holds the certificate's private key) and **Finished** (a MAC over the whole transcript, proving nothing was tampered with). A server that wants mutual TLS also sends a **CertificateRequest** here.
4. **Client verification and Finished.** The client validates the certificate chain and host name, checks CertificateVerify and Finished, sends its own Finished (plus its certificate if requested), and both sides switch to **application keys**. The client can send its HTTP request in the same flight, so the request leaves after one round trip.
5. **Resumption tickets.** After the handshake, the server may send **NewSessionTicket** messages. On a later visit the client presents a ticket as a pre-shared key (PSK), which skips certificate transfer and verification, and may send **0-RTT early data** together with its ClientHello.

**0-RTT** has a catch: early data can be captured and **replayed** by an attacker, and it is not protected by the forward secrecy of a fresh key exchange. Servers and CDNs therefore accept it only for safe, idempotent requests, and HTTP defines `425 Too Early` (RFC 8470) for a server to refuse it.

### Certificates and chains of trust

A certificate binds a public key to one or more domain names and is signed by a **certificate authority (CA)**. Servers send their **leaf** certificate plus one or more **intermediate** certificates; the client builds a chain up to a **root** CA in its trust store. Roots stay offline, and intermediates do the day-to-day signing, so a compromised intermediate can be revoked without replacing the root in every device. (The validation checks a browser performs are listed in [What happens when you type a URL](supp:lessons-extra/url-to-page).)

Operationally, certificates expire, and expired certificates are a classic cause of outages. Public certificate lifetimes have been shortened over the years and continue to shrink, so issuance and renewal should be automated with the ACME protocol (RFC 8555), as used by Let's Encrypt, with alerts well before expiry. The DNS `CAA` record limits which CAs may issue for your domain ([DNS in depth](supp:topics/dns-in-depth)).

### SNI

Many sites share one IP address (a CDN edge or a load balancer). **Server Name Indication** lets the client say which host it wants in the ClientHello, so the server can present the right certificate. Because SNI is sent before encryption starts, network observers can read it; **Encrypted Client Hello (ECH)**, now being deployed, encrypts it.

### TLS termination at the load balancer

```diagram
{
  "title": "Where TLS ends",
  "nodes": [
    { "id": "user", "type": "client", "label": "Browser", "x": 0, "y": 2 },
    { "id": "edge", "type": "cdn", "label": "CDN edge (TLS)", "x": 2, "y": 2 },
    { "id": "lb", "type": "lb", "label": "L7 LB (TLS)", "x": 4, "y": 2 },
    { "id": "orders", "type": "service", "label": "Orders service", "x": 6, "y": 1 },
    { "id": "pay", "type": "service", "label": "Payments service", "x": 6, "y": 3 },
    { "id": "db", "type": "sql", "label": "Orders DB", "x": 8, "y": 1 }
  ],
  "edges": [
    { "from": "user", "to": "edge", "label": "HTTPS (h2/h3)" },
    { "from": "edge", "to": "lb", "label": "re-encrypted" },
    { "from": "lb", "to": "orders", "label": "mTLS" },
    { "from": "orders", "to": "pay", "label": "mTLS" },
    { "from": "orders", "to": "db", "label": "TLS" }
  ]
}
```

Most systems end the client's TLS connection at a CDN edge or [layer 7 load balancer](#layer-7-load-balancing):

* **Termination** centralizes certificates and crypto work, and lets the balancer read HTTP for routing, caching and filtering. Traffic behind it may be plain HTTP inside a trusted network, but many organizations now **re-encrypt** to the backends, because "trusted internal network" assumptions fail under breaches and compliance rules often require encryption in transit everywhere.
* **Passthrough** at a [layer 4 balancer](#layer-4-load-balancing) forwards encrypted bytes untouched, so only the backend sees plaintext. It gives end-to-end encryption at the cost of HTTP-aware routing.

### Mutual TLS (mTLS)

In ordinary TLS only the server proves its identity. With **mTLS** the client also presents a certificate, so each side knows exactly which service it is talking to. It is the standard way to authenticate service-to-service calls in a zero-trust network. Service meshes such as Istio and Linkerd automate it by issuing short-lived certificates to every workload and rotating them, which solves mTLS's main operational burden: certificate issuance, distribution and revocation.

### HSTS

Even if a site redirects `http://` to `https://`, the first plaintext request can be intercepted and the user kept on HTTP (an "SSL stripping" attack). The `Strict-Transport-Security` header (RFC 6797), for example `max-age=31536000; includeSubDomains`, tells the browser to use HTTPS only for that host for the given time. Browsers' **preload lists** close the gap on the very first visit. Roll it out carefully: once browsers have cached the policy, any subdomain that cannot serve HTTPS becomes unreachable until it expires.

## Performance costs and mitigations

| Cost | Mitigation |
|---|---|
| Handshake round trips (TCP + TLS) on every new connection | Connection reuse (keep-alive, pools), TLS 1.3, session resumption, HTTP/3, `preconnect` |
| Distance to the server multiplies every round trip | Terminate TLS at a CDN edge near the user and keep warm connections to the origin |
| Asymmetric crypto during handshakes | ECDSA certificates and X25519 (cheaper than RSA), resumption, offloading to load balancers |
| Bulk encryption | Usually small on modern CPUs with AES hardware instructions; ChaCha20 for devices without them |
| Large certificate chains in the first flight | Send only the needed intermediates; avoid unnecessary chain length |
| Revocation checks | Browsers mostly use revocation lists pushed to them (Chrome CRLSets, Firefox CRLite) instead of querying the CA during the handshake; OCSP stapling helps where OCSP is still used, but many CAs no longer offer OCSP |
| Lossy mobile networks stall HTTP/2 | HTTP/3, which avoids TCP head-of-line blocking and survives network changes |

### Disadvantage(s): HTTP/2, HTTP/3 and TLS

* One multiplexed connection concentrates risk: a lost packet (HTTP/2) or a broken connection affects every request on it, and it complicates load balancing because a client sticks to one backend for a long time. The 2023 HTTP/2 "Rapid Reset" attack (CVE-2023-44487) abused cheap stream cancellation to overload servers.
* HTTP/3 needs UDP to be allowed, more CPU, and new tooling; a TCP fallback is mandatory.
* TLS termination means every terminating hop (CDN, load balancer) sees plaintext and holds keys.
* 0-RTT, HSTS and long cache lifetimes all trade flexibility or safety for speed and need careful limits.

## In an interview

* Pick methods and status codes deliberately: idempotent `PUT`/`DELETE`, idempotency keys for `POST`, `409`/`412` for conflicts, `429` with `Retry-After` for throttling, and retries (with backoff and jitter) only for timeouts, `429` and `502`/`503`/`504`, and only when the request is idempotent or carries an idempotency key.
* Mention HTTP caching when designing read-heavy APIs: `Cache-Control` for CDN offload, ETags for cheap revalidation, `private` for personalized data.
* Say where TLS terminates and how internal traffic is secured (re-encryption or mTLS), and how certificates are renewed.
* For mobile or global users, propose HTTP/2 or HTTP/3 at the edge and explain the head-of-line trade-off rather than claiming "HTTP/3 is just faster".
* Internal service calls often use HTTP/2 under gRPC ([RPC vs REST](#rpc-and-rest-calls-comparison)); long-lived multiplexed connections there need client-side or L7 load balancing ([load balancing algorithms](supp:topics/load-balancing-algorithms)).

## Source(s) and further reading

* [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110) and [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111)
* [RFC 9112: HTTP/1.1](https://www.rfc-editor.org/rfc/rfc9112)
* [RFC 9113: HTTP/2](https://www.rfc-editor.org/rfc/rfc9113) and [RFC 7541: HPACK](https://www.rfc-editor.org/rfc/rfc7541)
* [RFC 9114: HTTP/3](https://www.rfc-editor.org/rfc/rfc9114), [RFC 9000: QUIC](https://www.rfc-editor.org/rfc/rfc9000) and [RFC 9204: QPACK](https://www.rfc-editor.org/rfc/rfc9204)
* [RFC 8446: The Transport Layer Security (TLS) Protocol Version 1.3](https://www.rfc-editor.org/rfc/rfc8446)
* [RFC 8470: Using Early Data in HTTP](https://www.rfc-editor.org/rfc/rfc8470)
* [RFC 9460: SVCB and HTTPS resource records](https://www.rfc-editor.org/rfc/rfc9460)
* [RFC 6797: HTTP Strict Transport Security](https://www.rfc-editor.org/rfc/rfc6797) and [RFC 6265: HTTP State Management Mechanism (cookies)](https://www.rfc-editor.org/rfc/rfc6265)
* [RFC 8555: Automatic Certificate Management Environment (ACME)](https://www.rfc-editor.org/rfc/rfc8555)
* [HTTP caching (MDN)](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching)
* [High Performance Browser Networking (Ilya Grigorik)](https://hpbn.co/)
* [AlgoMaster: HTTP and HTTPS](https://algomaster.io/learn/system-design/http-https)
