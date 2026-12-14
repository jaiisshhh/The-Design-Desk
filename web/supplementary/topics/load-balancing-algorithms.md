# Load Balancing Algorithms and Proxies

The primer's [load balancer](#load-balancer) section names a few routing methods, its [layer 4](#layer-4-load-balancing) and [layer 7](#layer-7-load-balancing) sections describe the two places a balancer can look, and its [reverse proxy](#reverse-proxy-web-server) section explains why a proxy helps even with one server. This lesson goes underneath: how each algorithm picks a server and how it fails, health checking, TLS termination and connection reuse, balancing across regions, and keeping the balancer itself available.

## Forward proxy, reverse proxy and load balancer

All three are programs that sit in the middle of a connection, so they are easy to confuse. The difference is **whom they act for**.

| | Forward proxy | Reverse proxy | Load balancer |
|---|---|---|---|
| Acts on behalf of | Clients | Servers | Servers (a pool of equivalent ones) |
| The other side sees | The proxy's address instead of the client's | The proxy's address instead of the servers' | One virtual address for many servers |
| Typical jobs | Egress filtering, policy, caching for many users, hiding client identity | TLS termination, caching, compression, routing by path, shielding servers | Spreading load, removing unhealthy servers, enabling scale-out |
| Examples | Squid, corporate web gateways | NGINX, HAProxy, Envoy, a CDN edge | HAProxy, Envoy, NGINX, cloud load balancers, LVS |

A forward proxy carries HTTPS through a tunnel opened with the HTTP `CONNECT` method, seeing only the destination host unless it intercepts TLS. A load balancer is, in practice, a reverse proxy (or packet forwarder) plus a server-selection algorithm and health checks; the same software often plays every server-side role.

## Static algorithms

Static algorithms ignore how busy servers are right now. They are cheap and predictable, and work well when requests cost about the same and servers are identical.

### Round robin

Keep a counter; send request *i* to server `i mod N`. Every server gets the same number of requests.

* **Suits:** identical servers, short requests of similar cost (stateless API calls).
* **Fails when:** request costs differ wildly (one server collects several slow reports in a row while others idle) or servers differ in size.

### Weighted round robin

Give each server a weight proportional to its capacity; weight 3 gets three requests for every one sent to weight 1. A naive version sends bursts (`a a a a a b c`). NGINX's *smooth* variant adds each server's weight to a running score every round, picks the highest score and subtracts the total weight from it; weights `{a: 5, b: 1, c: 1}` then interleave as `a a b a c a a`.

* **Suits:** mixed instance sizes, or gradually shifting traffic (a canary at weight 1 beside 19 at weight 5).
* **Fails when:** weights are wrong or stale; they describe expected capacity, not actual load.

### Random

Pick a server uniformly at random. It needs no shared counter, so many independent balancers can use it, but over short windows it is lumpy (see the simulation below).

### IP hash (and other hash-based stickiness)

Compute `hash(client_ip) mod N`, so a client always reaches the same server (NGINX's `ip_hash` hashes the first three octets of an IPv4 address). Other keys work too: a cookie, a user id, or a URL, so each cached object lives on one server.

* **Suits:** keeping a client near its local cache or session without the balancer storing anything.
* **Fails when:**
  * Many users share one address (corporate NAT, a carrier gateway), or a phone changes address and moves.
  * **The server set changes.** With `mod N`, adding or removing one server remaps almost every client, losing every local session or cache at once. [Consistent hashing](supp:consistent-hashing) limits the damage to about 1/N of clients, but a dead server's clients still move: stickiness is an optimization, never a guarantee.

## Dynamic algorithms

Dynamic algorithms use live information (open connections, outstanding requests, latency). They adapt to uneven work but need fresh, accurate state.

### Least connections and weighted least connections

Send each new connection (or request, for an L7 balancer) to the server with the fewest active ones; weighted least connections divides the count by the server's weight. Slow requests stay open longer, so a busy server automatically gets less new work.

* **Suits:** long or variable work: WebSockets, uploads, mixed API traffic.
* **Fails when:** a broken server fails fast. A server that answers every request with an instant `500` always has zero open connections, so least connections sends it *more* traffic. Pair it with passive health checks (below).

### Least response time

Prefer the server with the lowest recent latency (often combined with active requests), smoothed with a moving average.

* **Suits:** heterogeneous servers, or ones whose speed changes (noisy neighbours, GC pauses).
* **Fails when:** fast errors look like fast responses, and when every balancer chases the same "fastest" server, overloads it, then leaves together. This oscillation is **herding**.

### Power of two choices

Pick **two servers at random** and send the request to the less loaded of the two (by active requests). It sounds like a half-measure, but when *n* requests are placed on *n* servers, a single random choice leaves the busiest server with about log *n* / log log *n* requests, while choosing the better of two random servers drops that to about log log *n* / log 2, an exponential improvement. Azar, Broder, Karlin and Upfal proved this "balls into bins" result, and Mitzenmacher's thesis extends it to dynamic systems; both bounds hold up to small constant terms, which is why real numbers are a little higher.

Compared with "always pick the least loaded", it needs load data for only two servers, and because the candidates are random, many balancers with stale data do not all pile onto one server (no herding).

Envoy's least-request policy works this way when host weights are equal (it samples 2 hosts by default), and NGINX offers `random two least_conn`.

```python
import random


class PowerOfTwoChoices:
    """Pick two distinct random backends; send the request to the less busy one."""

    def __init__(self, backends: list[str]) -> None:
        if len(backends) < 2:
            raise ValueError("need at least two backends")
        self.backends = list(backends)
        self.in_flight = {b: 0 for b in backends}

    def acquire(self) -> str:
        a, b = random.sample(self.backends, 2)
        chosen = a if self.in_flight[a] <= self.in_flight[b] else b
        self.in_flight[chosen] += 1
        return chosen

    def release(self, backend: str) -> None:
        self.in_flight[backend] -= 1
```

Placing 1,000 long-lived requests on 1,000 servers (five seeds), the busiest server got 5–6 with one random choice and 3 with two. Production code would also skip unhealthy servers and be thread-safe.

### Summary of the algorithms

| Algorithm | Best for | Main failure mode |
|---|---|---|
| Round robin | Identical servers, uniform requests | Uneven request costs |
| Weighted round robin | Mixed server sizes, canaries | Wrong or stale weights |
| Random | Many independent balancers | Short-term lumpiness |
| IP / key hash | Stickiness, cache locality | NAT hot spots; remapping when servers change |
| Least connections | Long or variable requests | Fast-failing server attracts traffic |
| Least response time | Heterogeneous or changing servers | Herding; fast errors look healthy |
| Power of two choices | Large fleets, many balancers | Needs load counts; still fooled by fast errors |

The implementations below the lesson show round robin, weighted round robin, IP hash, least connections and least response time in a few lines each; they are single-threaded teaching sketches without health checks, and the least-response-time one keeps only the latest sample rather than a moving average.

## Session affinity vs stateless servers

**Session affinity** (sticky sessions) pins a client to one server, usually with a balancer-issued cookie (the primer's "session persistence") or with hashing. Sessions can then live in server memory, which is simple and fast, but load becomes uneven, a dead server loses its sessions, draining takes as long as the longest session, and new autoscaled servers receive only new sessions.

The alternative the primer recommends for [horizontal scaling](#horizontal-scaling) is **stateless servers**: keep session data in a shared store (Redis, a database) or in a signed client token, so any server can handle any request. Affinity remains fine as a cache-locality optimization if correctness never depends on it. [Scaling: Vertical, Horizontal and Stateless](supp:topics/scaling-in-depth) covers where state can live.

## Health checks, draining and slow start

### Active and passive health checks

* **Active checks:** the balancer probes each server (`GET /healthz`) on a schedule, marking it down after several consecutive failures and up after several successes (HAProxy defaults: every 2 seconds, down after 3, up after 2). They find dead servers even without traffic, but test only what the endpoint tests.
* **Passive checks** (outlier detection): the balancer ejects servers whose real requests fail or time out. Open-source NGINX does this with `max_fails` (default 1) and `fail_timeout` (default 10s), but by default it counts only connection errors and timeouts; to count HTTP 500s you must add `http_500` (and similar) to `proxy_next_upstream`. Envoy's outlier detection ejects a host after consecutive 5xx responses. Configured this way, passive checks catch the fast-failing server that fools least connections.

Use both, and design the health endpoint carefully:

* A **shallow** check ("this process can serve") is safer than a **deep** one that also tests the database: if a shared dependency blips, *every* server fails a deep check and the whole fleet is removed.
* Balancers **fail open** to guard against that: AWS Application Load Balancers route to all targets when none is healthy, and Envoy balances across all hosts once fewer than 50% (default) are healthy. Kubernetes separates readiness from liveness for similar reasons ([containers and orchestration](supp:containers-and-orchestration)).

### Connection draining

Before removing a server, the balancer stops sending it **new** requests but lets in-flight ones finish, up to a timeout (AWS's *deregistration delay*, 300 seconds by default). For WebSockets or streams, the server should ask clients to reconnect elsewhere.

### Slow start

A new server has cold caches and empty connection pools, and under least connections its zero count attracts a flood. **Slow start** ramps its weight from near zero to full over a window (AWS target groups allow 30–900 seconds; HAProxy has `slowstart`).

## Layer 4 vs layer 7, in more depth

### TLS termination options

| Mode | Where TLS ends | Balancer can read HTTP? | Notes |
|---|---|---|---|
| **TLS passthrough** (L4) | At the backend | No (can route by the SNI host name) | End-to-end encryption; backends hold certificates |
| **TLS termination** | At the balancer | Yes | One place for certificates; internal hop in plain text |
| **Re-encryption** | At the balancer, then new TLS to the backend | Yes | L7 features plus internal encryption; two handshakes |
| **Mutual TLS** | Either of the above, with client certificates | Depends | Common between services in a service mesh |

Terminating TLS close to the user also cuts latency, because the handshake round trips are shorter ([HTTP and HTTPS](supp:topics/http-and-https) covers the handshakes).

### Connection reuse and why it matters

An L7 balancer keeps client connections and backend connections separate. It holds a **pool of warm keep-alive connections** to each backend and sends many clients' requests over them, so backends skip per-client handshakes and thousands of idle client connections become a few busy ones. It also buffers slow clients so backend workers are not tied up.

The flip side appears with L4 balancing of **long-lived multiplexed connections**. An L4 balancer picks a backend once per TCP connection; HTTP/2 and gRPC clients send every request over one connection, so a client's requests all hit one backend, and autoscaled backends get nothing until clients reconnect. Fixes: request-level (L7) balancing, client-side balancing across many backends, or capping connection lifetime.

Backends lose the client's address behind a proxy; L4 balancers pass it with the PROXY protocol, L7 ones with `X-Forwarded-For` or the standard `Forwarded` header (RFC 7239). Very large L4 tiers, such as Google's Maglev, spread packets over many balancer machines with router ECMP and consistent hashing so each connection keeps its backend.

## Global load balancing

Everything above balances inside one site. **Global server load balancing (GSLB)** chooses *which site* a user reaches.

* **DNS-based GSLB:** the authoritative DNS server answers with the address of a healthy region chosen by geography, measured latency or weights. Flexible, but answers are cached for their TTL (sometimes longer), so failover is slow, and the server sees the resolver's location unless EDNS Client Subnet is passed. See [DNS in depth](supp:topics/dns-in-depth).
* **Anycast:** many sites announce the same IP address over BGP, and internet routing delivers each packet to the nearest one. Failover is as fast as routing converges, with no DNS caching, but you control less precisely which site a user reaches. CDNs and public DNS resolvers use it heavily ([CDNs in depth](supp:topics/cdn-in-depth)).

Many systems combine them: anycast or GeoDNS picks a region, then a regional L4 tier and an L7 tier pick the server. Region failover and data replication are covered in [multi-region and disaster recovery](supp:multi-region-and-disaster-recovery).

```diagram
{
  "title": "Layered load balancing",
  "nodes": [
    { "id": "user", "type": "client", "label": "User", "x": 0, "y": 3 },
    { "id": "gslb", "type": "dns", "label": "GeoDNS / anycast", "x": 2, "y": 3 },
    { "id": "l4a", "type": "lb", "label": "L4 LB (region A)", "x": 4, "y": 2 },
    { "id": "l4b", "type": "lb", "label": "L4 LB (region B)", "x": 4, "y": 5 },
    { "id": "l7a", "type": "lb", "label": "L7 proxies (A)", "x": 6, "y": 2 },
    { "id": "l7b", "type": "lb", "label": "L7 proxies (B)", "x": 6, "y": 5 },
    { "id": "appa", "type": "service", "label": "App servers (A)", "x": 8, "y": 2 },
    { "id": "appb", "type": "service", "label": "App servers (B)", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "user", "to": "gslb", "label": "pick region" },
    { "from": "gslb", "to": "l4a" },
    { "from": "gslb", "to": "l4b" },
    { "from": "l4a", "to": "l7a", "label": "TCP flows" },
    { "from": "l4b", "to": "l7b", "label": "TCP flows" },
    { "from": "l7a", "to": "appa", "label": "HTTP requests" },
    { "from": "l7b", "to": "appb", "label": "HTTP requests" }
  ]
}
```

## Keeping the load balancer available

The primer warns that a single balancer is a single point of failure and suggests [active-passive](#active-passive) or [active-active](#active-active) pairs. The mechanics:

* **Active-passive with a virtual IP.** Two balancers share a virtual IP address. The **VRRP** protocol (RFC 5798; `keepalived` is a common implementation) has the master send periodic advertisements; if the backup stops hearing them, it takes over the virtual IP and sends a gratuitous ARP so switches send traffic to it. With VRRP's default one-second advertisement interval, the backup declares the master dead after about three missed advertisements, so failover takes a few seconds; connections in flight are lost unless the pair synchronizes connection state.
* **Split brain:** if the two lose contact but both stay up, both may claim the address. Use a dedicated heartbeat link and monitoring to detect it.
* **Active-active:** several balancers all serve traffic, spread by router ECMP, anycast or multiple DNS records. No capacity sits idle, but each must keep enough headroom to absorb a failed peer's share.
* **Managed cloud balancers** do this for you across availability zones; you still choose the algorithm, health checks and timeouts.

### Disadvantage(s): load balancing algorithms

* Dynamic algorithms trust the signals they see; fast errors, stale counts and herding all mislead them.
* Hash-based stickiness breaks when the server set changes and concentrates load behind NAT.
* Every balancer layer adds a hop, configuration to get wrong, and timeouts that must be consistent with the layers above and below.

## In an interview

* Name the algorithm and say why: "round robin is fine for uniform stateless calls; for variable-length requests I'd use least requests with power of two choices."
* Say how unhealthy servers leave the pool (active plus passive checks) and how they return (slow start).
* Keep app servers stateless and mention where the session goes; offer sticky sessions only as an optimization.
* If the design uses gRPC or WebSockets, point out that L4 balancing pins connections and propose L7 or client-side balancing.
* For global users, say how a region is chosen (GeoDNS or anycast) and that the balancer itself runs as a redundant pair or a managed service.

## Source(s) and further reading

* [NGINX `upstream` module: `ip_hash`, `random two least_conn`, `max_fails` and `fail_timeout`](http://nginx.org/en/docs/http/ngx_http_upstream_module.html)
* [HAProxy 3.0 configuration manual](https://docs.haproxy.org/3.0/configuration.html) — balance algorithms, health-check parameters (`inter`, `rise`, `fall`), `slowstart`
* Yossi Azar, Andrei Broder, Anna Karlin and Eli Upfal, "Balanced Allocations", STOC 1994 (SIAM Journal on Computing, 1999)
* [Envoy load balancers](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/load_balancers) and [panic threshold](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/panic_threshold)
* [Michael Mitzenmacher, *The Power of Two Choices in Randomized Load Balancing*](https://www.eecs.harvard.edu/~michaelm/postscripts/mythesis.pdf)
* [Maglev: A Fast and Reliable Software Network Load Balancer (NSDI 2016)](https://www.usenix.org/conference/nsdi16/technical-sessions/presentation/eisenbud)
* [RFC 5798: Virtual Router Redundancy Protocol (VRRP) Version 3](https://www.rfc-editor.org/rfc/rfc5798)
* [RFC 7239: Forwarded HTTP Extension](https://www.rfc-editor.org/rfc/rfc7239)
* [Target groups for Application Load Balancers (deregistration delay, slow start, health checks)](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html)
* [Load balancing (computing)](https://en.wikipedia.org/wiki/Load_balancing_(computing))
* [AlgoMaster: Load Balancing Algorithms Explained with Code](https://blog.algomaster.io/p/load-balancing-algorithms-explained-with-code)
* [AlgoMaster: Proxy vs Reverse Proxy Explained](https://blog.algomaster.io/p/proxy-vs-reverse-proxy-explained)
