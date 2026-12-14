# DNS in Depth

The primer's [domain name system](#domain-name-system) section explains that DNS translates names into IP addresses, that it is hierarchical and cached according to a TTL, lists four record types, and notes that managed DNS services can route traffic by weight, latency or geography. This lesson explains how those pieces actually work: how a resolver walks the hierarchy, what caching does to every change you make, which record types you will use in designs, why DNS-based load balancing and failover are coarse and slow, and how DNS fails in production.

The short version of a lookup inside a page load is in [What happens when you type a URL](supp:lessons-extra/url-to-page); this lesson assumes it. For how DNS fits into regional failover plans, see [multi-region and disaster recovery](supp:multi-region-and-disaster-recovery).

## The hierarchy

DNS (RFC 1034 and RFC 1035) is a distributed, hierarchical database. Names are read right to left: `www.example.com.` sits under `example.com`, which sits under `com`, which sits under the **root** (the trailing dot, usually omitted).

* **Root servers** serve the root zone, which lists the name servers for every top-level domain. There are 13 root server identities (`a.root-servers.net` to `m.root-servers.net`), run by 12 independent operators from many sites via anycast, well over a thousand instances in total.
* **TLD servers** serve top-level domains such as `com`, `org` or `uk`. They do not know your records; they know which name servers are responsible for `example.com`.
* **Authoritative servers** hold the actual records for a zone (`example.com` and its subdomains unless they are delegated further). These are what you run or rent from a managed provider such as Route 53 or Cloudflare.

The link between levels is **delegation**: the parent zone holds `NS` records naming the child's authoritative servers. If those servers' names lie inside the child zone itself (`ns1.example.com` for `example.com`), the parent also holds **glue** `A`/`AAAA` records for them, otherwise nobody could find them.

## Resolution step by step

Three kinds of software take part:

* The **stub resolver** in your OS (and a cache in your browser) asks one question and expects a final answer.
* The **recursive resolver** (your ISP's, your company's, a cloud VPC resolver, or a public one such as `1.1.1.1` or `8.8.8.8`) does the work on behalf of many clients and caches results.
* **Authoritative servers** at each level answer only for their own zones.

A query from the stub to the recursive resolver is **recursive**: "give me the final answer." The resolver's queries to the hierarchy are **iterative**: each server answers with what it knows, usually a referral ("ask these servers instead").

Resolving `api.example.com` with an empty cache:

1. The app calls `getaddrinfo("api.example.com")`. The stub checks its cache and the `hosts` file, then sends a recursive query to the configured resolver over UDP port 53.
2. The resolver checks its cache. On a miss it asks a **root server** (whose addresses it ships with, the "root hints").
3. The root replies with a **referral**: the `NS` records for `com` plus their addresses.
4. The resolver asks a **`com` TLD server**, which replies with a referral to the `NS` records for `example.com` (with glue if needed).
5. The resolver asks one of **example.com's authoritative servers**, which returns the answer, say `api.example.com. 300 IN A 203.0.113.7`. If the answer is a `CNAME`, the resolver starts again for the target name.
6. The resolver caches every record it learned (referrals included) for its TTL and returns the answer to the stub, which caches it too.

In practice the root and TLD referrals are almost always cached (their TTLs are typically a day or two), so a miss usually costs a single round trip from the resolver to your authoritative servers. Modern resolvers also use **QNAME minimisation** (RFC 9156), sending each level only the part of the name it needs, which improves privacy.

## Caching and TTLs

Every record carries a **TTL** in seconds. Resolvers, operating systems, browsers and application runtimes may cache it for up to that long. Caching is what makes DNS fast and scalable, and it is also why changes do not take effect everywhere at once (the primer's "DNS propagation delays": there is no propagation as such, just caches expiring at different times).

| | Short TTL (30–60 s) | Long TTL (hours to a day) |
|---|---|---|
| Speed of changes and failover | Fast | Slow; old answers linger for up to a TTL |
| Load on authoritative servers | High | Low |
| Lookup latency for users | More cache misses | Mostly cache hits |
| Resilience if your DNS provider is down | Poor: caches empty quickly | Good: cached answers keep working |
| Typical use | Failover records, planned migrations | Stable records: MX, NS, static sites |

Real caches do not always honour TTLs exactly. Some resolvers enforce minimum or maximum TTLs, some serve expired answers when the authoritative servers are unreachable ("serve-stale", RFC 8767, which improves resilience), and some application runtimes apply their own cache policy (the JVM's is set by the `networkaddress.cache.ttl` property). Most importantly, **a client that holds an open connection does not look the name up again at all** until it reconnects.

### Negative caching

"This name does not exist" (`NXDOMAIN`) and "this name exists but has no record of that type" are cached too (RFC 2308). The negative TTL comes from the zone's `SOA` record: the smaller of the SOA record's own TTL and its MINIMUM field. The trap: if a client looks up a record *before* you create it (for example a deployment script polling for a new hostname), resolvers cache the negative answer, and the new record stays invisible to them until the negative TTL expires.

## Record types

| Type | Holds | Notes for designs |
|---|---|---|
| `A` / `AAAA` | IPv4 / IPv6 address | Several records for one name give simple round robin |
| `CNAME` | Another name (alias) | No other records may exist at the same name |
| `MX` | Mail servers with priorities | Lower priority value is tried first; must point to a name with `A`/`AAAA`, not a `CNAME` |
| `NS` | Authoritative name servers for a zone | Used for delegation; changing them at the registrar moves the zone |
| `TXT` | Free text | Domain ownership verification, SPF and DKIM for email |
| `SRV` | Priority, weight, port and target host for a service | `_service._proto.name`, e.g. `_sip._tcp.example.com`; used for service discovery |
| `CAA` | Which certificate authorities may issue certificates | CAs must check it before issuing |
| `SOA` | Zone metadata (serial, timers, negative TTL) | One per zone, at the apex |
| `PTR` | Name for an IP address (reverse DNS) | Mail servers check it |
| `HTTPS` / `SVCB` | Service endpoints and parameters (ALPN, ports, hints) | Lets clients find HTTP/3 support before connecting |

### The CNAME-at-apex problem and ALIAS

The **apex** (or root) of a zone is the bare domain, `example.com`. It must have `SOA` and `NS` records, and a `CNAME` may not coexist with any other record. So you cannot write `example.com CNAME my-lb-123.elb.amazonaws.com`, even though load balancers and CDNs give you a name, not a fixed IP.

Managed DNS providers solve this with non-standard **ALIAS / ANAME** records or "CNAME flattening": the authoritative server itself resolves the target and answers with plain `A`/`AAAA` records, so resolvers never see a CNAME. Route 53 alias records and Cloudflare's CNAME flattening work this way. The trade-off is that the answer depends on where the authoritative server resolved the target, which can blunt the target's own geo-routing, and it ties you to that provider's feature.

## DNS-based load balancing and failover

Because the authoritative server chooses what to answer, it can steer traffic:

| Policy | How it chooses | Good for |
|---|---|---|
| Round robin | Returns several `A` records, rotating their order | Spreading load over a few equally sized endpoints |
| Weighted | Returns endpoints in proportion to configured weights | Canary releases, draining a region, uneven capacity |
| Latency-based | Picks the region with the lowest measured latency from the resolver's network | Global apps with several regions |
| Geo DNS | Picks by the resolver's (or client subnet's) country or continent | Data residency, localized content |
| Failover | Returns the primary while its health check passes, otherwise the secondary | Active-passive disaster recovery |

**Health checks** make these policies safe: the DNS provider probes each endpoint from several locations and stops returning endpoints that fail. Without health checks, plain round robin happily hands out the address of a dead server.

### Limits caused by caching and clients

* **Failover is as slow as the caches.** After a health check fails, the authoritative server answers differently at once, but resolvers keep the old answer until its TTL expires, clients add their own caching, and pooled connections ignore DNS entirely. With a 60 s TTL, expect most traffic to move within a few minutes and a tail to keep hitting the old endpoint for much longer.
* **Coarse balancing.** One large resolver may serve millions of users from a single cached answer, so load moves in big, uneven chunks. DNS cannot see per-server load or per-request cost.
* **Wrong location.** Latency and geo policies see the resolver's address, not the user's. A user in Sydney using a resolver in the US may be routed to a US region. The EDNS Client Subnet extension (RFC 7871) passes part of the client's address to fix this, at some privacy cost, and not all resolvers send it.
* **Client behaviour varies.** Many clients just use the first address returned, and some sort addresses by their own rules (RFC 6724), which can undo round robin.

The usual conclusion: use DNS for **coarse, global** steering (which region or edge), and [load balancers](#load-balancer) inside each region for fine-grained, health-aware distribution ([load balancing algorithms](supp:topics/load-balancing-algorithms)).

## Anycast

With **anycast**, the same IP address is announced via BGP from many locations, and internet routing delivers each packet to the "closest" site in routing terms. Root servers, public resolvers such as `1.1.1.1` and `8.8.8.8`, and CDN edges ([CDN in depth](supp:topics/cdn-in-depth)) all use it. It suits DNS well: queries are small and short, so an occasional route change mid-exchange costs little. Anycast also absorbs DDoS traffic by spreading it across sites, and failover is fast because a failing site simply withdraws its route, with no TTL to wait for.

```diagram
{
  "title": "DNS resolution with health-checked failover",
  "nodes": [
    { "id": "app", "type": "client", "label": "App / browser", "x": 0, "y": 3 },
    { "id": "res", "type": "dns", "label": "Recursive resolver", "x": 2, "y": 3 },
    { "id": "root", "type": "dns", "label": "Root servers", "x": 4, "y": 1 },
    { "id": "tld", "type": "dns", "label": ".com TLD servers", "x": 4, "y": 3 },
    { "id": "auth", "type": "dns", "label": "Authoritative DNS", "x": 4, "y": 5 },
    { "id": "hc", "type": "monitor", "label": "Health checkers", "x": 6, "y": 6 },
    { "id": "use", "type": "lb", "label": "LB us-east", "x": 8, "y": 4 },
    { "id": "euw", "type": "lb", "label": "LB eu-west", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "app", "to": "res", "label": "recursive query" },
    { "from": "res", "to": "root", "label": "referral" },
    { "from": "res", "to": "tld", "label": "referral" },
    { "from": "res", "to": "auth", "label": "answer + TTL" },
    { "from": "hc", "to": "use", "label": "probe" },
    { "from": "hc", "to": "euw", "label": "probe" },
    { "from": "hc", "to": "auth", "label": "health status" }
  ]
}
```

## Transport and security

### DNS over UDP and TCP

Most queries use **UDP port 53**: one small datagram each way, no handshake. Classic DNS limited UDP responses to 512 bytes; **EDNS(0)** (RFC 6891) lets clients advertise a larger buffer, and the operators behind DNS Flag Day 2020 recommended about 1,232 bytes to avoid IP fragmentation, which is often dropped. If a response does not fit, the server sets the **TC (truncated)** bit and the client retries over **TCP port 53**. TCP is also used for zone transfers between servers, and RFC 7766 requires DNS implementations to support it. A firewall that blocks TCP 53 therefore breaks large responses, such as DNSSEC-signed ones.

### DoT and DoH

Plain DNS is unencrypted, so anyone on the path can see and modify lookups. **DNS over TLS** (DoT, RFC 7858, port 853) and **DNS over HTTPS** (DoH, RFC 8484, port 443) encrypt the stub-to-resolver hop. DoH blends in with web traffic, which protects users on hostile networks but also bypasses enterprise DNS filtering and monitoring, a common point of tension. Neither encrypts the resolver's queries to authoritative servers.

### DNSSEC basics

Encryption hides queries; **DNSSEC** proves answers are authentic. Each signed zone publishes its public keys in `DNSKEY` records and a signature (`RRSIG`) for every set of records. The parent zone publishes a `DS` record (a hash of the child's key), so a validating resolver can follow a **chain of trust** from the root key down to your record. `NSEC`/`NSEC3` records prove that a name does not exist. DNSSEC defends against **cache poisoning**, where an attacker races forged replies into a resolver's cache (made famous by Dan Kaminsky's 2008 attack; source port randomization was the emergency mitigation). It provides no confidentiality, enlarges responses, and adds an operational risk: expired signatures or a mismatched `DS` record after a key rollover make validating resolvers return `SERVFAIL`, which takes the whole domain offline for their users.

## Common outages and failure modes

* **DNS provider DDoS.** The primer cites the October 2016 attack on Dyn, which made many large sites unreachable for users whose resolvers had no cached answers. Mitigation: a second, independent DNS provider (both serving the zone), and TTLs long enough to ride out short outages for stable records.
* **Unreachable authoritative servers.** In Facebook's October 2021 outage, a maintenance command, which a buggy audit tool failed to block, disconnected its backbone; its DNS servers then withdrew their anycast routes, so resolvers worldwide could not find any Facebook service, and internal tools that depended on the same systems slowed recovery.
* **Long TTL during a migration.** A record changed without lowering the TTL first keeps sending traffic to the old address for hours.
* **Negative caching after a deleted or not-yet-created record** keeps a name "missing" after you fix it.
* **DNSSEC mistakes:** expired signatures or a broken `DS` record take a domain offline for validating resolvers.
* **Dangling records and subdomain takeover.** A `CNAME` still pointing to a deleted cloud resource (a storage bucket or app hostname) can be claimed by an attacker, who then serves content on your subdomain.
* **Resolver overload inside clusters.** In Kubernetes, the default `ndots:5` search-path setting turns one lookup of an external name into several queries, which can overload cluster DNS; use fully qualified names (trailing dot) or tune the setting, and add node-local caching.
* **Registrar and expiry problems:** an expired domain or a wrong `NS` change at the registrar breaks everything at once.

### Disadvantage(s): relying on DNS

* Every change is delayed by caches you do not control, and some clients ignore TTLs entirely.
* DNS steering is coarse and sees resolvers, not users.
* A DNS provider or registrar is a single dependency shared by all your regions unless you add redundancy.

## Using DNS in designs

### Service discovery with SRV and internal zones

Inside a system, DNS can answer "where are the instances of service X?" Consul exposes registered services as DNS names, and Kubernetes gives every service a stable DNS name; a "headless" service returns the individual pod addresses, and named ports get `SRV` records carrying the port. DNS discovery works with every language and library, but caching delays updates, so for fast-changing fleets, systems often combine it with client-side discovery or a service mesh ([membership and discovery](supp:topics/membership-and-discovery); the primer's [service discovery](#service-discovery)).

### Blue/green cutover with a low TTL

1. Well ahead of the switch, lower the record's TTL (for example from 3,600 s to 60 s), and wait at least the **old** TTL so every cache picks up the short one.
2. Point the record (or a weighted record, shifting gradually) at the green environment.
3. Watch error rates. To roll back, point it back; caches converge within about a minute, apart from clients that ignore TTLs or keep connections open.
4. Keep blue running until its traffic drains, then raise the TTL again.

For instant, connection-level cutovers, switch at the load balancer instead and keep DNS stable.

## In an interview

* Treat DNS as the first hop of the request path: name its TTL and what happens when it changes.
* Use latency-based or geo DNS for routing users to regions, and say that failover takes "TTL plus client caching" and that pooled connections ignore it; pair it with health checks and regional load balancers.
* Mention ALIAS/flattening when pointing an apex domain at a load balancer or CDN.
* For resilience, mention a second DNS provider, serve-stale behaviour, and that anycast avoids TTL-bound failover.
* Use DNS for coarse service discovery, not as a real-time membership system.

## Source(s) and further reading

* [RFC 1034: Domain Names, Concepts and Facilities](https://www.rfc-editor.org/rfc/rfc1034) and [RFC 1035: Domain Names, Implementation and Specification](https://www.rfc-editor.org/rfc/rfc1035)
* [RFC 2308: Negative Caching of DNS Queries](https://www.rfc-editor.org/rfc/rfc2308) and [RFC 8767: Serving Stale Data to Improve DNS Resiliency](https://www.rfc-editor.org/rfc/rfc8767)
* [RFC 2782: DNS SRV records](https://www.rfc-editor.org/rfc/rfc2782) and [RFC 8659: DNS CAA records](https://www.rfc-editor.org/rfc/rfc8659)
* [RFC 6891: EDNS(0)](https://www.rfc-editor.org/rfc/rfc6891), [RFC 7766: DNS over TCP](https://www.rfc-editor.org/rfc/rfc7766) and [RFC 7871: EDNS Client Subnet](https://www.rfc-editor.org/rfc/rfc7871)
* [RFC 9460: SVCB and HTTPS resource records](https://www.rfc-editor.org/rfc/rfc9460)
* [RFC 7858: DNS over TLS](https://www.rfc-editor.org/rfc/rfc7858) and [RFC 8484: DNS over HTTPS](https://www.rfc-editor.org/rfc/rfc8484)
* [RFC 4033: DNS Security Introduction and Requirements](https://www.rfc-editor.org/rfc/rfc4033)
* [What is DNS? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/dns/what-is-dns/), [DNS records (Cloudflare Learning Center)](https://www.cloudflare.com/learning/dns/dns-records/) and [What is DNS cache poisoning? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/dns/dns-cache-poisoning/)
* [Route 53 routing policies (AWS documentation)](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy.html)
* [More details about the October 4 outage (Meta Engineering)](https://engineering.fb.com/2021/10/05/networking-traffic/outage-details/)
* [Root server technical operations (root-servers.org)](https://root-servers.org/)
* [AlgoMaster: How DNS Actually Works](https://blog.algomaster.io/p/how-dns-actually-works)
