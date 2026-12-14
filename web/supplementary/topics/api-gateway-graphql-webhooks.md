# API Gateways, GraphQL and Webhooks

The primer compares [RPC and REST](#rpc-and-rest-calls-comparison), shows a [reverse proxy](#reverse-proxy-web-server) hiding backends and centralising concerns such as TLS, and describes [microservices](#microservices) found through [service discovery](#service-discovery). [API design in practice](supp:api-design-practices) covers status codes, pagination, versioning, gRPC and a first look at GraphQL; [real-time communication](supp:real-time-communication) covers WebSockets and server-sent events. This lesson covers three topics at the edges of an API: the **API gateway** in front of your services, how **GraphQL** works on the server, and **webhooks**, which reverse an API's direction so that you call your clients.

## API gateways

An API gateway is a [reverse proxy](#reverse-proxy-web-server) specialised for APIs: one entry point that receives every external API request, applies cross-cutting policies and forwards it to the right service. Examples include Kong, Amazon API Gateway, Apigee, and gateways built on Envoy or NGINX.

```diagram
{
  "title": "Edge gateway, backends-for-frontends and webhooks",
  "nodes": [
    { "id": "web", "type": "client", "label": "Web app", "x": 0, "y": 1 },
    { "id": "mobile", "type": "client", "label": "Mobile app", "x": 0, "y": 5 },
    { "id": "gw", "type": "lb", "label": "API gateway", "x": 2, "y": 3 },
    { "id": "auth", "type": "service", "label": "Auth / token check", "x": 3, "y": 0 },
    { "id": "bffw", "type": "service", "label": "Web BFF", "x": 4, "y": 1 },
    { "id": "bffm", "type": "service", "label": "Mobile BFF", "x": 4, "y": 5 },
    { "id": "users", "type": "service", "label": "Users service", "x": 6, "y": 1 },
    { "id": "orders", "type": "service", "label": "Orders service", "x": 6, "y": 3 },
    { "id": "catalog", "type": "service", "label": "Catalog service", "x": 6, "y": 5 },
    { "id": "events", "type": "queue", "label": "Order events", "x": 7, "y": 4 },
    { "id": "disp", "type": "worker", "label": "Webhook dispatcher", "x": 8, "y": 4 },
    { "id": "partner", "type": "external", "label": "Partner endpoint", "x": 9, "y": 3 }
  ],
  "edges": [
    { "from": "web", "to": "gw", "label": "HTTPS" },
    { "from": "mobile", "to": "gw", "label": "HTTPS" },
    { "from": "gw", "to": "auth", "label": "verify token" },
    { "from": "gw", "to": "bffw", "label": "/web/*" },
    { "from": "gw", "to": "bffm", "label": "/mobile/*" },
    { "from": "bffw", "to": "users" },
    { "from": "bffw", "to": "orders" },
    { "from": "bffm", "to": "orders" },
    { "from": "bffm", "to": "catalog" },
    { "from": "orders", "to": "events" },
    { "from": "events", "to": "disp" },
    { "from": "disp", "to": "partner", "label": "signed POST" }
  ]
}
```

### Responsibilities

* **Routing.** Map an external path, host or header to an internal service (`/orders/*` to the orders service), optionally splitting traffic by weight for canaries. Clients see only the gateway, so services can be split, merged or moved freely.
* **Authentication.** Verify API keys, cookies or JWTs once at the edge ([authentication and authorization](supp:authentication-and-authorization)) and forward a trusted identity, such as a header or signed internal token. Services still make their own **authorization** decisions ("may user 42 see order 9?"), because only they know the data.
* **Rate limiting and quotas** per API key, user or plan, before traffic reaches services ([rate limiting](supp:rate-limiting)), usually with counters shared in a store such as Redis.
* **Request aggregation.** One client call becomes several parallel backend calls merged into one response, saving mobile clients round trips. This is [scatter-gather](supp:scatter-gather) at the edge: latency equals the **slowest** backend, so it needs per-call timeouts and a rule for partial results.
* **Protocol translation.** Accept REST/JSON or gRPC-Web from browsers and call internal gRPC services; terminate WebSockets; translate between API versions.
* **Observability.** Seeing every request makes the gateway the natural place to assign request ids, start traces (W3C `traceparent`), log access and record per-route latency and errors ([observability](supp:observability)).
* **Also common:** TLS termination, schema validation, CORS, response caching, payload size limits, IP allow and deny lists.

### API gateway vs load balancer vs service mesh

All three proxy traffic, and their features overlap. The difference is **where they sit** and **what they know about**.

| | Load balancer | API gateway | Service mesh |
|---|---|---|---|
| Traffic | Any traffic to a pool of identical servers | External API calls (north-south) | Calls between internal services (east-west) |
| Layer | [Layer 4 or 7](#layer-4-load-balancing) | Layer 7, API-aware | Layer 7 (some modes also layer 4) |
| Knows about | Servers and health checks | API keys, users, plans, routes, schemas | Service identities, mTLS certificates, retry and traffic policies |
| Typical features | Distribute load, fail over, TLS | Auth, quotas, aggregation, transformation, developer keys | mTLS, retries, timeouts, traffic splitting, telemetry |
| Deployed as | Dedicated appliance or cloud service | Cluster of proxies at the edge | A proxy next to each service instance, plus a control plane |

They are complementary: a cloud load balancer spreads traffic across gateway instances ([load-balancing algorithms](supp:topics/load-balancing-algorithms)), the gateway routes to service instances it finds through [service discovery](supp:topics/membership-and-discovery), and a mesh ([containers and orchestration](supp:containers-and-orchestration#service-mesh)) secures the calls between services.

### Backend-for-frontend (BFF)

A single general-purpose gateway tends to collect special cases: the mobile app wants smaller payloads, the web app wants richer pages, and partners want a stable public API. The **backend-for-frontend** pattern (named by Phil Calçado at SoundCloud and popularised by Sam Newman) gives each client experience its own thin backend, usually owned by the team that builds that frontend.

* Each BFF aggregates and reshapes data exactly for its client, and can change at the client's release pace.
* Shared concerns (TLS, authentication, global rate limits) stay in the edge gateway in front of the BFFs, as in the diagram.
* **Costs:** duplicated logic across BFFs and more services to run. Keep business rules in the domain services, not in BFFs. A GraphQL layer is a common alternative when many clients need different shapes of the same data.

### Disadvantage(s): API gateways

* **Single point of failure.** Every request passes through it. Run stateless instances across availability zones behind a load balancer, and roll out configuration gradually: a bad route pushed everywhere at once takes down the whole API.
* **Added latency.** An extra hop plus policy plugins on every request, and aggregation waits for the slowest backend. Keep plugins cheap and time out every backend call.
* **Logic creep.** Business rules drift into gateway scripts until it becomes a fragile shared monolith that every team changes and nobody owns. Keep it to cross-cutting concerns.
* **Organisational bottleneck.** If one central team owns all routes, every API change waits for them; self-service configuration or per-team BFFs avoid this.

## GraphQL on the server

[API design in practice](supp:api-design-practices#graphql) shows what a GraphQL query looks like and why clients like it. This section explains what the server does with it.

### Schema, operations and resolvers

The **schema** is a typed contract written in the GraphQL schema definition language:

```graphql
type User {
  id: ID!
  name: String!
  posts(first: Int = 10): [Post!]!
}

type Post {
  id: ID!
  title: String!
  author: User!
}

type Query { user(id: ID!): User }
type Mutation { createPost(title: String!): Post! }
type Subscription { postAdded: Post! }
```

* **Queries** read data. **Mutations** change data; the specification runs a mutation's top-level fields one after another, in order, whereas query fields may be resolved in parallel. **Subscriptions** keep a long-lived connection open, typically a WebSocket or [server-sent events](supp:real-time-communication), and push a result each time the event fires.
* Every request is **parsed**, **validated** against the schema (unknown fields and wrong argument types are rejected before any code runs), then **executed**.
* Execution walks the query tree. Each field has a **resolver**, a function `(parent, args, context) → value`. The resolver for `Query.user` loads one user; the resolver for `User.posts` receives that user as its parent and loads the user's posts; for every post, `Post.author` loads the author. Fields without a custom resolver simply read the property of the same name from the parent object.

GraphQL is a query language for your API, not a database. Resolvers may call SQL, a cache, another service or a REST API, which is why GraphQL is often used as an aggregation layer in front of microservices.

### Over-fetching, under-fetching and the N+1 problem

Clients ask for exactly the fields they need, which removes **over-fetching** (fields nobody uses) and **under-fetching** (several round trips to assemble one screen). Field-by-field resolution has a cost, though. Consider:

```graphql
{ posts(first: 50) { title author { name } } }
```

A naive server runs one query for the 50 posts, then the `author` resolver runs once per post: **1 + 50 queries**. Nested lists multiply this further.

**DataLoader batching** fixes it. Instead of loading immediately, each resolver asks a per-request loader for a key. The loader collects all keys requested in the same tick of the event loop (in practice, the sibling fields being resolved at one level of the tree), then calls a batch function **once**:

```javascript
// A new loader per request, so its cache never leaks data between users
function createLoaders(db) {
  return {
    user: new DataLoader(async (ids) => {
      const { rows } = await db.query('SELECT * FROM users WHERE id = ANY($1)', [ids]);
      const byId = new Map(rows.map((u) => [u.id, u]));
      return ids.map((id) => byId.get(id) ?? null);  // same length and order as ids
    }),
  };
}
// per request: context = { loaders: createLoaders(db) }

const resolvers = {
  Post: {
    author: (post, _args, ctx) => ctx.loaders.user.load(post.authorId),
  },
};
```

The 51 queries become 2. The loader also deduplicates: ten posts by the same author load that author once.

### Why caching is harder

REST gets caching almost free: each resource has a URL, `GET` responses carry `Cache-Control` and ETags, and CDNs and browsers cache them. GraphQL usually sends every request as a `POST` to one URL, `/graphql`, and two clients rarely send the same query text, so shared HTTP caches have nothing stable to use as a key. Common workarounds:

* **Persisted queries:** the client sends a hash or id of a query registered in advance instead of the full text. The request can then be a cacheable `GET`, and a server that accepts *only* registered queries also has an allowlist against abusive queries.
* **Normalised client caches** (Apollo Client, Relay) split responses into objects keyed by type and id, so a `User:42` fetched by one query is reused by another.
* **Server-side caching** at the resolver or data-source level, such as caching `User:42` in Redis, instead of whole responses. Responses that mix public and per-user fields cannot be shared between users at all.

### Query cost limiting

A single GraphQL request can ask for an enormous amount of work. With nested lists the cost multiplies:

```graphql
{ users(first: 50) { posts(first: 20) { comments(first: 10) { text } } } }
```

This can return up to 50 users + 50 × 20 = 1,000 posts + 1,000 × 10 = 10,000 comments, a total of **11,050 objects** from one short request. Defences, applied **before execution** where possible:

* **Depth limits** reject queries nested beyond, say, 10 levels, including circular ones such as `user → posts → author → posts → …`.
* **Cost analysis:** give each field a cost, multiply list fields by their `first` or `limit` argument as above, and reject queries over a budget.
* **Required, capped pagination arguments** on every list field, so no list can be unbounded.
* **Rate limit by cost, not by request count:** a client gets a budget of cost points per minute.
* **Timeouts**, limits on aliases and batched operations, and persisted-query allowlists for first-party apps.

GraphQL also usually returns HTTP **200** with an `errors` array next to partial `data`, so monitoring based on status codes misses failures; track resolver errors explicitly.

### REST vs GraphQL vs gRPC

The [summary table in API design in practice](supp:api-design-practices#graphql) covers contracts, formats and typical uses, and the primer's [RPC and REST comparison](#rpc-and-rest-calls-comparison) shows the same operations in both styles. The table below compares how the three behave in production.

| | REST | GraphQL | gRPC |
|---|---|---|---|
| Endpoint model | Many URLs, one per resource | One endpoint, many query shapes | One method per operation on a service |
| Who shapes the response | Server | Client | Server (the schema) |
| HTTP caching | Natural (`GET`, ETags, CDNs) | Hard; needs persisted queries or client caches | Not applicable; cache in the application |
| Error model | HTTP status codes | 200 with an `errors` array; partial results possible | gRPC status codes and details |
| Evolution | Versioned URLs or additive fields | Add fields, deprecate old ones; no versions | Add fields with new numbers; never reuse numbers |
| Streaming | Not built in (use SSE or WebSockets) | Subscriptions | Built in (server, client, bidirectional) |
| Main server-side risk | Chatty clients, many endpoints | N+1 queries, expensive queries | Browser access needs a proxy |
| Best for | Public, cacheable resource APIs | Varied clients aggregating many sources | Internal low-latency service calls |

## Webhooks

A webhook is an HTTP callback: when an event happens in a provider's system (a payment succeeded, a pull request was opened), the provider sends an HTTP `POST` describing it to a URL the consumer registered in advance. The API changes direction: the server calls the client.

### Push callbacks vs polling

| | Polling | Webhooks |
|---|---|---|
| Who initiates | Consumer, on a timer | Provider, when the event happens |
| Delay | Up to one polling interval | Close to real time |
| Wasted work | Most polls return nothing | One request per event |
| Consumer needs | Only outbound access | A public HTTPS endpoint that is always up |
| Missed events | None, if polling with a cursor | Possible after retries are exhausted |

Robust integrations use both: webhooks for speed, plus a periodic "list events since cursor X" call to **reconcile** anything that was missed. Webhooks are for server-to-server notification. To push to browsers and apps, use the techniques in [real-time communication](supp:real-time-communication).

### Delivery with retries and backoff (provider side)

1. Store the event durably and queue a delivery job per subscribed endpoint; the [outbox pattern](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox) keeps event and business change atomic.
2. A dispatcher sends the `POST` with a short timeout; any 2xx counts as delivered.
3. On a timeout, connection error or 5xx, retry with **exponential backoff and jitter** over hours or days (Stripe, for example, retries for up to three days in live mode). After the last attempt, mark it failed, alert the owner, and possibly disable the endpoint.
4. Keep a **delivery log** (request, response code, latency) and let customers redeliver by hand.

At scale, isolate endpoints with per-endpoint concurrency limits or queues so one slow customer cannot delay everyone else (a [bulkhead](supp:resilience-patterns#bulkheads)). And because customers choose the URLs, guard against **server-side request forgery**: resolve the hostname, refuse private, loopback and cloud-metadata addresses, and connect to the address you checked (or send through an egress proxy that enforces this) so DNS rebinding cannot swap it; preferably do not follow redirects (Stripe treats a 3xx as a failed delivery).

### Signing payloads with an HMAC

The receiver's URL is public, so anyone could post fake events to it. The provider therefore gives each endpoint a shared secret and sends an **HMAC** (a keyed hash, usually HMAC-SHA256) of the request in a header. GitHub, for example, sends `X-Hub-Signature-256: sha256=<hex digest of the body>`, and Stripe signs `<timestamp>.<body>` and sends both values in a `Stripe-Signature` header. The receiver recomputes the HMAC with its copy of the secret and compares:

```python
import hashlib
import hmac
import time

TOLERANCE_SECONDS = 300  # reject deliveries signed more than 5 minutes ago (or ahead)


def verify_webhook(secret: bytes, body: bytes, timestamp: str, signature: str,
                   now: float | None = None) -> bool:
    """Signature = hex(HMAC-SHA256(secret, b"<timestamp>." + raw body))."""
    try:
        sent_at = int(timestamp)
    except ValueError:
        return False
    current = time.time() if now is None else now
    if abs(current - sent_at) > TOLERANCE_SECONDS:
        return False                                   # stale or replayed delivery
    signed_content = timestamp.encode() + b"." + body  # the raw bytes, not re-serialised JSON
    expected = hmac.new(secret, signed_content, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), signature.encode())  # constant time
```

* Verify the **raw request bytes**. Parsing the JSON and serialising it again can reorder keys or change whitespace, and then the signature no longer matches.
* Use `hmac.compare_digest`, not `==`. An ordinary comparison can stop at the first differing character, and that timing difference can help an attacker guess a valid signature byte by byte.
* Support **secret rotation**: during a rotation the provider signs with both the old and the new secret, and the receiver accepts either.
* HMAC proves the request came from someone who knows the secret and was not modified. It does not hide the content, so always use HTTPS.

### Replay protection with timestamps

An attacker who captures one valid request could send it again. Because the timestamp is part of the signed content, it cannot be changed without breaking the signature. The receiver rejects anything outside a tolerance window (five minutes is Stripe's default), and to block replays *within* the window it remembers recently seen event ids. The [Standard Webhooks](https://www.standardwebhooks.com/) specification makes this explicit by signing `<id>.<timestamp>.<body>`. Not every provider signs a timestamp: GitHub signs only the body, so a GitHub receiver relies on deduplicating the `X-GitHub-Delivery` id. Standard Webhooks signatures are base64 rather than hex, so adapt the comparison.

### Idempotent receivers

Retries make duplicates normal. The receiver processed the event, but its response was lost or arrived after the provider's timeout, so the provider sends it again. Store each event id and skip events already handled, using the deduplication table in [distributed transactions and idempotency](supp:distributed-transactions-and-idempotency#idempotency). Also **acknowledge fast**: verify, record and enqueue the event, return 2xx, and do the real work asynchronously. A slow handler causes timeouts, which cause more retries and more duplicates.

### Ordering issues

Webhooks are not ordered. Parallel deliveries and retries mean `subscription.updated` can arrive before `subscription.created`, or an old update can arrive after a newer one. Options:

* Include a **version or sequence number** (or the object's last-modified time) in the payload, and ignore events older than what you have already stored.
* Treat the webhook as a **notification only**: on receipt, fetch the object's current state from the provider's API. Order then no longer matters, at the cost of an extra call.
* Make handlers tolerate missing parents, for example by creating a placeholder or retrying later.

### Disadvantage(s): webhooks

* The consumer must run a public, highly available endpoint and handle signatures, duplicates and ordering.
* Delivery is at least once and unordered, and events can still be lost after retries run out, so you need reconciliation.
* Providers carry the cost of retries, per-endpoint isolation, SSRF protection and delivery tooling.

## In an interview

* Put an API gateway at the edge whenever a design has several services and external clients, and name what it does: TLS, authentication, rate limiting, routing. Then name its risk and the fix: stateless replicas across zones and staged configuration rollouts.
* Propose BFFs or GraphQL when different clients need different shapes of data; if you choose GraphQL, mention DataLoader batching and query cost limits before the interviewer asks.
* When an external system must learn about events, propose webhooks with HMAC signatures, a timestamp window, retries with backoff, idempotent receivers and a reconciliation API.
* Keep business logic in services. Gateways, BFFs and webhook dispatchers should stay thin.

## Source(s) and further reading

* [GraphQL specification](https://spec.graphql.org/) and [Introduction to GraphQL](https://graphql.org/learn/)
* [DataLoader](https://github.com/graphql/dataloader)
* [Backends For Frontends (Sam Newman)](https://samnewman.io/patterns/architectural/bff/)
* [Pattern: API Gateway / Backends for Frontends (microservices.io)](https://microservices.io/patterns/apigateway.html)
* [Receive Stripe events in your webhook endpoint](https://docs.stripe.com/webhooks): signatures, timestamp tolerance, retries
* [Validating webhook deliveries (GitHub)](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
* [Standard Webhooks specification](https://www.standardwebhooks.com/)
* [RFC 2104: HMAC](https://www.rfc-editor.org/rfc/rfc2104) and [Python `hmac` module](https://docs.python.org/3/library/hmac.html)
* [AlgoMaster: What is an API?](https://algomaster.io/learn/system-design/what-is-an-api)
* [AlgoMaster: What is an API Gateway?](https://blog.algomaster.io/p/what-is-an-api-gateway)
* [AlgoMaster: REST vs GraphQL](https://blog.algomaster.io/p/rest-vs-graphql)
* [AlgoMaster: Webhooks](https://algomaster.io/learn/system-design/webhooks)
