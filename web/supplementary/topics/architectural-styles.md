# Architectural Styles: Monolith, Microservices, Serverless and P2P

The primer's [application layer](#application-layer) section explains why the web and application tiers are separated, and its [microservices](#microservices) section defines microservices and warns about their operational cost. This lesson goes deeper into the styles you can propose in an interview: how each one works, what it costs, and when to pick it. Orchestration and event-driven patterns have their own lessons ([containers and orchestration](supp:containers-and-orchestration), [event-driven architecture](supp:event-driven-architecture)).

## Client-server and n-tier

In **client-server** architecture, clients (browsers, apps, other services) send requests, and servers that own the data and business rules answer them. Almost every web design starts here. What differs is how the server side is divided.

* **Two-tier**: the client talks directly to the database. This is simple, but every client needs database credentials and must contain business logic.
* **Three-tier**: **presentation**, **application** (business logic) and **data**. Each tier talks only to its neighbour and scales on its own. This is the layering the primer describes.
* **N-tier**: further layers such as a CDN, an API gateway, a cache or a search tier. Each one can be scaled and secured separately but adds a network hop.

Tiers are a *physical* split. They say nothing about how the application tier is organized inside, which is what separates a monolith from microservices.

## Monolith and modular monolith

A **monolith** is one deployable unit: all capabilities released together, usually on one database. It is often the right starting point:

* Component calls are in-process function calls (nanoseconds), not network round trips (about 0.5 ms within a data centre, per the primer's [latency numbers](#latency-numbers-every-programmer-should-know)).
* One ACID transaction can update orders, stock and payments together.
* There is one build, one deployment and one log stream.
* It still scales horizontally: run stateless copies behind a [load balancer](#load-balancer) ([scaling in depth](supp:topics/scaling-in-depth)).

Monoliths decay when they grow without internal boundaries. Modules reach into each other's tables, builds slow down, one change breaks unrelated features, all teams share one release train, and the whole application must scale even if only one feature is hot.

A **modular monolith** keeps the single deployment but enforces boundaries inside it. Each module owns its tables and exposes a public interface, and other modules may not touch its internals. You keep cheap calls and simple operations, gain most of the design discipline of microservices, and already have the seams if you later need to extract a service.

## Microservices in depth

Lewis and Fowler describe microservices as small services, each running in its own process, organized around a business capability, communicating over lightweight mechanisms and **independently deployable**. Independent deployment is the defining property: two services that must always be released together are one service split across a network.

### Service boundaries: bounded contexts

Domain-driven design's **bounded context** is a part of the domain inside which one model and vocabulary are consistent. "Product" means title and images to the catalog, stock per warehouse to inventory, and weight and dimensions to shipping. Splitting along such contexts gives services that change for different reasons.

* **High cohesion, low coupling**: a typical feature touches one service.
* **Aligned with teams**: Conway's law observes that systems mirror the communication structure of the organizations that build them, so give each service one owning team.
* **Not too fine**: a service per table produces chatty call chains and distributed transactions for every use case.

### Database per service

Each service owns its data. Other services reach it only through the owner's API or events. A shared table would let one team's schema change break another team's service, which defeats independent deployment. The consequences:

* **No cross-service joins.** Use **API composition** ([scatter-gather](supp:scatter-gather)) or a denormalized read model fed by events (CQRS).
* **No cross-service ACID transactions.** "Reserve stock, charge card, confirm order" becomes a **saga** with compensating actions, with events published through a **transactional outbox** ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).
* **Polyglot persistence**: each service can pick the store that fits ([SQL or NoSQL](#sql-or-nosql)).

### Communication: synchronous vs asynchronous

| | Synchronous (REST, gRPC) | Asynchronous (queues, event streams) |
|---|---|---|
| Caller waits? | Yes | No: it publishes and moves on |
| Availability coupling | Both sides must be up at the same time | Broker buffers while the consumer is down |
| Failure propagation | A slow service slows every caller in the chain | Consumers fall behind, and the backlog grows |
| Consistency | Result visible immediately | Eventual |
| Best for | Queries, commands needing an immediate answer | Side effects, fan-out, long-running work |

Each synchronous dependency multiplies risk. If a request needs five services in series, each 99.9% available, it succeeds about 0.999⁵ ≈ 99.5% of the time ([availability in numbers](#availability-in-numbers)). Timeouts, retries with backoff and circuit breakers ([resilience patterns](supp:resilience-patterns)) are therefore required, not optional. A common split is synchronous calls on the read path and events for side effects. See the primer's [RPC vs REST](#rpc-and-rest-calls-comparison), [messaging in depth](supp:topics/messaging-in-depth), [API gateways](supp:topics/api-gateway-graphql-webhooks) and [membership and discovery](supp:topics/membership-and-discovery).

### The operational costs

Fowler calls this the "microservice premium": a fixed cost you pay before you see any benefit.

* **Distributed tracing**: a request crosses many processes. Without propagated trace ids you cannot tell which hop was slow ([observability](supp:observability)).
* **Deployment**: every service needs a pipeline, an image, health checks, autoscaling and dashboards, which in practice means an orchestration platform and a team to run it.
* **Network failures**: remote calls time out, get partitioned and arrive twice. Clients must handle partial failure, and handlers must be idempotent ([reliability and fault tolerance](supp:topics/reliability-fault-tolerance)).
* **Data consistency**: data copied between services by events can be stale. Decide where that is acceptable.
* **Versioning and testing**: APIs and event schemas must stay backward compatible, and end-to-end tests need many services running, so teams lean on contract tests.

### When NOT to use microservices

* **A small team or an early product**, whose domain boundaries are not yet understood. Fowler's "MonolithFirst" advice: start with a well-structured monolith and split it once the seams are clear.
* **No operational maturity**: without automated deployments, monitoring and on-call practices, more services mean more outages.
* **Strongly transactional domains**, where most operations must update several entities atomically.
* **Tight latency budgets** that a chain of network hops would break.
* **A problem that lies elsewhere**: splitting the monolith does not fix an unindexed query.

### Migrating with the strangler fig pattern

Named after vines that grow around a host tree until they stand on their own, this pattern replaces a legacy system piece by piece instead of in a big-bang rewrite:

1. **Put a facade** (a reverse proxy or gateway) in front of the monolith. At first it routes everything to the monolith.
2. **Pick one capability** with a clear boundary and real value, such as one that changes often or scales differently.
3. **Build it as a new service** with its own data. An **anti-corruption layer** translates between the legacy model and the new one.
4. **Migrate the data**: backfill, then keep both sides in sync (for example with change data capture) and compare results, optionally on shadow traffic.
5. **Switch the route** in the facade, gradually if you can (canary first).
6. **Delete the old code**, then repeat.

Each step is small and reversible. The classic failure is stopping halfway, with both systems alive and the new services still reading the monolith's database.

```diagram
{
  "title": "Strangler fig migration in progress",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "facade", "type": "lb", "label": "Routing facade", "x": 2, "y": 3 },
    { "id": "orders", "type": "service", "label": "Orders service", "x": 4, "y": 1 },
    { "id": "catalog", "type": "service", "label": "Catalog service", "x": 4, "y": 3 },
    { "id": "mono", "type": "web", "label": "Legacy monolith", "x": 4, "y": 5 },
    { "id": "ordersdb", "type": "sql", "label": "Orders DB", "x": 6, "y": 0 },
    { "id": "broker", "type": "stream", "label": "Event broker", "x": 6, "y": 2 },
    { "id": "catalogdb", "type": "nosql", "label": "Catalog DB", "x": 6, "y": 4 },
    { "id": "legacydb", "type": "sql", "label": "Legacy DB", "x": 6, "y": 6 },
    { "id": "notify", "type": "worker", "label": "Notify function", "x": 8, "y": 2 }
  ],
  "edges": [
    { "from": "client", "to": "facade", "label": "HTTPS" },
    { "from": "facade", "to": "orders", "label": "/orders" },
    { "from": "facade", "to": "catalog", "label": "/products" },
    { "from": "facade", "to": "mono", "label": "everything else" },
    { "from": "orders", "to": "ordersdb" },
    { "from": "orders", "to": "catalog", "label": "sync: price" },
    { "from": "orders", "to": "broker", "label": "OrderPlaced" },
    { "from": "catalog", "to": "catalogdb" },
    { "from": "mono", "to": "legacydb" },
    { "from": "broker", "to": "notify", "label": "trigger" }
  ]
}
```

Extracted routes go to new services that each own their database, and everything else still goes to the monolith. Side effects flow through the broker to a serverless function.

## Serverless and functions as a service

With **FaaS** (AWS Lambda, Google Cloud Functions, Azure Functions) you deploy functions, and the platform runs them per event, scales them and bills only for execution. "Serverless" also covers managed back ends that scale to zero, such as object storage and managed queues.

* **Event triggers**: HTTP requests through a gateway, a file landing in object storage, a queue or stream message, a database change, or a schedule.
* **Cold starts**: with no warm instance, the platform must create an environment, load the code and run its initialization first. The delay depends on runtime, package size and network setup. It hurts user-facing requests and is irrelevant for background jobs. Mitigations are smaller packages, lighter runtimes, and paid warm capacity (Lambda's **provisioned concurrency**).
* **Statelessness**: instances may be reused, but they can be frozen or discarded at any time. State lives in external stores, and in-memory caches are best-effort only.
* **Concurrency limits**: each in-flight request occupies an instance. Lambda has a default per-Region account limit of 1,000 concurrent executions (raisable; new accounts may start lower) and a maximum timeout of 30 minutes per invocation (it was 15 minutes for many years, so check the quotas page). A spike can throttle other functions in the account, and a freely scaling function can exhaust a database's connections. Reserve concurrency for critical functions and put a queue in front of fragile dependencies ([back pressure](#back-pressure)).
* **Cost model**: you pay per request plus duration × memory. This is very cheap for spiky or low-volume work, because idle time is free. At steady high utilization, always-on containers are usually cheaper.
* **Vendor lock-in**: triggers, permissions and the surrounding managed services are provider-specific. Keep business logic in plain modules behind thin handlers.

### Disadvantage(s): serverless

* Cold-start latency and execution limits.
* Harder local testing, and flows scattered across many functions and triggers.
* Little control over runtime, networking and hardware.
* Higher cost than servers under sustained load.

## Event-driven architecture (brief)

Services publish facts ("OrderPlaced") to a broker, and others react without the producer knowing who they are. Events are the natural integration style between microservices and the natural trigger for serverless functions. The price is eventual consistency and flows that are harder to trace. Pub/sub, log-based brokers, event sourcing and CQRS are covered in [event-driven architecture](supp:event-driven-architecture).

## Peer-to-peer

In **peer-to-peer** (P2P) systems, every node is both client and server, so capacity grows as peers join.

### How peers find each other

* **Tracker or central index**: a server lists which peers hold which content. Lookups are simple, but the server is a single point of failure and control. Napster worked this way.
* **Flooding**: queries spread from neighbour to neighbour, as in early Gnutella. There is no centre, but traffic is heavy and rare content may never be found.
* **Distributed hash table (DHT)**: peers and keys share one ID space, and each key lives on the peers with the closest IDs. In **Kademlia**, distance is the XOR of two IDs. Each peer keeps contacts at exponentially growing distances, so each lookup step roughly halves the remaining distance and a lookup finishes in O(log n) hops. This is [consistent hashing](supp:consistent-hashing) applied to untrusted, constantly changing machines.

### BitTorrent as an example

1. A file is split into fixed-size **pieces**. The torrent metadata lists a hash per piece, and the torrent is identified by its **info hash**.
2. A peer finds others by **announcing** to a tracker, by querying the **Mainline DHT** (a Kademlia variant) with the info hash, or through **peer exchange**. A magnet link must carry the info hash and may also list trackers. Without a tracker, the client finds peers through the DHT, then downloads the torrent metadata (including the piece hashes) from those peers and verifies it against the info hash (BEP 9).
3. Peers swap bitfields and download different pieces from different peers in parallel. Each piece is verified against its hash, so a malicious peer cannot corrupt the file undetected.
4. **Rarest-first** selection spreads scarce pieces quickly, which makes it less likely that a piece disappears when peers leave. **Choking** favours peers that upload back (tit-for-tat), and a periodic **optimistic unchoke** lets newcomers start.
5. **Seeders** hold the whole file. Popularity adds upload capacity to the swarm, whereas with client-server delivery more demand means more load on the provider.

### Disadvantage(s): peer-to-peer

* **Churn**: peers leave at any moment, so data must be replicated, and rare content can disappear.
* **NAT and firewalls** block inbound connections, so hole punching or relays are needed.
* **Trust**: peers can lie, free-ride or create fake identities (Sybil attacks). Integrity needs hashes, and fairness needs incentives.
* **Little central control** over consistency, moderation, updates and latency.

## Comparing the styles

| Style | How it scales | Data | Strengths | Costs | Good fit |
|---|---|---|---|---|---|
| Client-server / n-tier | Add servers per tier | Central data tier | Simple, central control | Servers carry all load | The outer shape of most back ends |
| Monolith | Clone the whole app | One shared database | Cheap calls, ACID, easy debugging | Coupling, shared releases, scales as a whole | Early products, small teams |
| Modular monolith | Clone the whole app | One database, tables owned per module | Simplicity plus boundaries | Needs discipline; one release | Growing products with settling boundaries |
| Microservices | Each service independently | Database per service | Independent deploys, team autonomy, fault isolation | Network failures, tracing, eventual consistency, platform cost | Large organizations, clear domains, mature operations |
| Serverless | Automatic, per request, to zero | External managed stores | No servers, pay per use | Cold starts, limits, lock-in | Spiky traffic, event glue, scheduled jobs |
| Event-driven | Partitions and consumer groups | Events plus per-consumer views | Loose coupling, fan-out, replay | Eventual consistency, harder debugging | Integration, pipelines |
| Peer-to-peer | Grows with the number of peers | Spread across peers | No central bottleneck, low provider cost | Churn, NAT, trust | File distribution, decentralized networks |

The styles combine. A typical system is n-tier on the outside, has a few services inside, uses events between them and runs background tasks as functions.

## In an interview

* **Start simple and say why**: "a stateless application tier behind a load balancer, organized as a modular monolith; I'll split out what needs independent scaling."
* **Justify every split** with a reason: a different scaling profile (media processing), stricter security (payments), a separate team, or a different data model.
* **Name the costs as you split**: sync or async, who owns the data, how cross-service workflows stay consistent (saga, outbox), and how requests are traced.
* **Use serverless for suitable parts**, such as thumbnails on upload, webhooks and scheduled reports, and mention cold starts and concurrency limits.
* **For migrations**, describe the strangler fig steps, never a big-bang rewrite. **For P2P**, cover discovery, piece hashing, incentives, NAT and churn.

For a general way to weigh options like these, see [common system design trade-offs](supp:topics/design-tradeoffs).

## Source(s) and further reading

* [Microservices (James Lewis and Martin Fowler)](https://martinfowler.com/articles/microservices.html)
* [Strangler Fig Application (Martin Fowler)](https://martinfowler.com/bliki/StranglerFigApplication.html)
* [MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html), [MicroservicePremium](https://martinfowler.com/bliki/MicroservicePremium.html) and [BoundedContext](https://martinfowler.com/bliki/BoundedContext.html) (Martin Fowler)
* [Conway's law (Wikipedia)](https://en.wikipedia.org/wiki/Conway%27s_law)
* [AWS Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) and [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/)
* [The BitTorrent Protocol Specification (BEP 3)](https://www.bittorrent.org/beps/bep_0003.html) and [DHT Protocol (BEP 5)](https://www.bittorrent.org/beps/bep_0005.html)
* [Kademlia (Wikipedia)](https://en.wikipedia.org/wiki/Kademlia) and [Peer-to-peer (Wikipedia)](https://en.wikipedia.org/wiki/Peer-to-peer)
* [AlgoMaster: Client-Server Architecture](https://algomaster.io/learn/system-design/client-server-architecture)
* [Hashmap: The What, Why, and How of a Microservices Architecture](https://medium.com/hashmapinc/the-what-why-and-how-of-a-microservices-architecture-4179579423a9) (recommended by awesome-system-design-resources)
* [BEP 9: Extension for Peers to Send Metadata Files (magnet links)](https://www.bittorrent.org/beps/bep_0009.html)
* [AlgoMaster: Serverless Architecture](https://blog.algomaster.io/p/2edeb23b-cfa5-4b24-845e-3f6f7a39d162)
* [Confluent: Event-Driven Architecture](https://www.confluent.io/learn/event-driven-architecture/)
