# Design a Load Balancer Service

*Every design diagram has a box labelled "load balancer". This problem opens the box: design the **managed** load balancer a cloud provider offers to its customers. A tenant creates a balancer with a few API calls, gets a DNS name, and from then on millions of connections arrive at it. Its traffic is spread over healthy targets, TLS is terminated with the tenant's certificate, and targets can be added or drained without dropping a request. The balancer itself must never be the single point of failure it was bought to remove, and one tenant's traffic spike must not hurt another. Algorithms, health checks and L4 versus L7 are taught in [Load Balancing Algorithms and Proxies](supp:topics/load-balancing-algorithms); here we build the service that runs them for 100,000 tenants.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Tenant** creates a load balancer with listeners (TCP/UDP at layer 4, or HTTP/HTTPS at layer 7), routing rules and target groups, and gets a DNS name
* **Client** connections are spread across healthy targets, and an established connection keeps its target even when the balancer fleet changes
* **Service** terminates TLS with the tenant's certificates, selected by SNI
* **Service** health-checks every target and stops sending traffic to a failed one within seconds
* **Tenant** registers and deregisters targets and changes rules, effective within seconds; deregistered targets **drain** without dropping in-flight requests
* **Service** survives the loss of a machine or a whole availability zone (AZ), and isolates tenants from each other's load and failures

#### Out of scope

* Global (cross-region) load balancing; we cover one region
* Web application firewall rules and bot detection
* Autoscaling the tenant's targets
* Billing and the virtual network's own routing

### Constraints and assumptions

#### State assumptions

All numbers are illustrative assumptions for one region, not figures for any real provider.

* **100,000** load balancers with **1 million** registered targets (10 per balancer on average)
* At peak: **50 million** concurrent client connections, **2 million** new connections per second and **10 million** HTTP requests per second on L7 listeners
* Peak bandwidth **2 Tbit/s**, with responses 10× larger than requests
* An L4 node forwards **25 Gbit/s** of inbound traffic; an L7 proxy node handles **50,000** HTTPS requests/s and **20 Gbit/s**
* 30% of new TLS connections need a full handshake (the rest resume a session); a core does ~2,000 full handshakes per second
* Targets are health-checked every **10 seconds**; a proxy needs ~16 KB of memory per client connection; an L4 flow-table entry is ~64 bytes
* Three AZs; losing one AZ must not cause an overload
* Config is ~10 KB per balancer; up to **200** target registrations or rule changes per second at peak (from tenants' autoscaling)

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Inbound vs outbound: 2 Tbit/s split 1:10 ≈ **180 Gbit/s inbound**, 1.8 Tbit/s outbound
* L4 tier: 180 / 25 ≈ 8 nodes busy at peak; with 50% headroom that is 12, and they must fit in the two AZs that survive an AZ loss → 6 per AZ, **18 L4 nodes**
* L7 tier: requests need 10,000,000 / 50,000 = 200 nodes and bandwidth needs 2,000 / 20 = 100, so 200; surviving an AZ loss → **300 L7 nodes** (100 per AZ)
* TLS: 2,000,000 × 30% = 600,000 full handshakes/s ÷ 2,000 = **300 cores**, about one core per L7 node. After an outage, every client reconnects without resumption: up to 2 million/s ÷ 2,000 = 1,000 cores, so reconnect storms must be spread out
* Connection memory: 50 million × 16 KB = **800 GB** across 300 nodes ≈ 2.7 GB per node
* L4 flow tables: 50 million flows ÷ 18 nodes ≈ 2.8 million × 64 bytes ≈ **178 MB per node**
* Health checks: 1,000,000 targets × 3 checkers ÷ 10 s = **300,000 checks/s**, spread over a checker fleet
* Config: 100,000 × 10 KB = **1 GB** in total; logs of config changes at 200/s are tiny

Raw capacity is not the hard part; a few hundred machines do it. The hard parts are **keeping connections alive while everything changes**, propagating changes fast and safely, and **isolation**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Load balancer service: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "LB DNS Name", "x": 1, "y": 1 },
    { "id": "router", "type": "lb", "label": "Routers (ECMP)", "x": 2, "y": 3 },
    { "id": "l4", "type": "lb", "label": "L4 Tier (Maglev)", "x": 4, "y": 3 },
    { "id": "l7", "type": "lb", "label": "L7 Proxy Tier", "x": 6, "y": 3 },
    { "id": "targets", "type": "service", "label": "Tenant Targets", "x": 8, "y": 3 },
    { "id": "tenant", "type": "client", "label": "Tenants (API)", "x": 0, "y": 6 },
    { "id": "api", "type": "service", "label": "Control-plane API", "x": 2, "y": 6 },
    { "id": "db", "type": "sql", "label": "Config DB", "x": 4, "y": 6 },
    { "id": "certs", "type": "service", "label": "Cert Store (KMS)", "x": 4, "y": 7 },
    { "id": "push", "type": "service", "label": "Config Distributor", "x": 6, "y": 6 },
    { "id": "hc", "type": "monitor", "label": "Health Checkers", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "dns", "label": "resolve" },
    { "from": "client", "to": "router", "label": "TCP to VIP" },
    { "from": "router", "to": "l4", "label": "ECMP" },
    { "from": "l4", "to": "l7", "label": "encapsulated" },
    { "from": "l7", "to": "targets", "label": "pooled HTTP" },
    { "from": "l7", "to": "client", "label": "direct return" },
    { "from": "tenant", "to": "api" },
    { "from": "api", "to": "db" },
    { "from": "api", "to": "certs", "label": "upload cert" },
    { "from": "db", "to": "push", "label": "desired state" },
    { "from": "certs", "to": "push", "label": "wrapped keys" },
    { "from": "push", "to": "l4", "label": "VIP tables" },
    { "from": "push", "to": "l7", "label": "routes, certs" },
    { "from": "hc", "to": "targets", "label": "probe" },
    { "from": "hc", "to": "push", "label": "state changes" }
  ]
}
```

Two tiers carry the traffic, and a separate control plane configures them:

* **Routers** spread packets for each balancer's virtual IP (VIP) over the **L4 tier** with ECMP (equal-cost multi-path routing). L4 nodes pick an L7 proxy per *connection* by consistent hashing and forward the packets unchanged inside an encapsulation header. Replies go **directly** from the proxy back to the client, so the L4 tier only carries the small inbound half of the traffic.
* The **L7 tier** terminates TCP and TLS, applies the tenant's routing rules and balances *requests* over **targets**. For pure TCP/UDP listeners, the L4 tier maps flows straight to the tenant's targets instead. Encapsulation removal and direct return then happen in the provider's host virtual switch, not in the tenant VM; otherwise return traffic would also cross the L4 tier and the sizing would change.
* The **control plane** stores desired state in the **Config DB** and pushes it to the data plane. **Health checkers** probe targets and report only state changes.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Tenant creates a load balancer and manages targets

```text
POST /v1/load-balancers   {"name": "shop-web", "scheme": "internet-facing", "azs": ["a", "b", "c"]}
→ 201 {"lb_id": "lb-7f3", "dns_name": "shop-web-7f3.lb.region-1.example.net"}

POST /v1/load-balancers/lb-7f3/listeners
{"protocol": "HTTPS", "port": 443, "certificates": ["cert-91"],
 "rules": [{"host": "api.shop.example", "path": "/v2/*", "target_group": "tg-api"},
           {"default": true, "target_group": "tg-web"}]}

POST /v1/target-groups/tg-web/targets   {"targets": [{"ip": "10.0.3.17", "port": 8080}]}
DELETE /v1/target-groups/tg-web/targets/10.0.3.17:8080        → state DRAINING, then removed
```

```sql
CREATE TABLE load_balancers (
  lb_id       VARCHAR(16) PRIMARY KEY,
  tenant_id   BIGINT       NOT NULL,
  cell_id     INT          NOT NULL,                -- which L7 cell hosts it
  shard_nodes INT[]        NOT NULL,                -- its shuffle shard of proxy nodes
  vips        INET[]       NOT NULL,                -- one per AZ
  version     BIGINT       NOT NULL                 -- bumped on every change
);
CREATE TABLE listeners (
  lb_id VARCHAR(16), port INT, protocol VARCHAR(5), rules JSONB, cert_ids TEXT[],
  PRIMARY KEY (lb_id, port)
);
CREATE TABLE targets (
  target_group_id VARCHAR(16), ip INET, port INT,
  admin_state  VARCHAR(10) NOT NULL,     -- REGISTERED, DRAINING (with drain deadline)
  health_state VARCHAR(10) NOT NULL,     -- written by the health checkers: HEALTHY, UNHEALTHY
  drain_until  TIMESTAMPTZ,
  PRIMARY KEY (target_group_id, ip, port)
);
```

Creating a balancer allocates a VIP per AZ and publishes the DNS name with those addresses. It also places the balancer in an L7 **cell** and picks its **shuffle shard** of proxy nodes (Step 4). The API returns as soon as the desired state is committed; the data plane converges within seconds.

### Use case: Client connections are spread and survive balancer changes

**The L4 tier is Maglev-style** (Eisenbud et al., NSDI 2016). Every L4 node announces all VIPs to the routers over BGP, so the routers hash each packet's 5-tuple onto one of the nodes. The node must send all packets of a connection to the **same** L7 proxy, and it must do so even when:

* the routers' ECMP mapping changes (an L4 node was added or failed), so a live connection's packets suddenly arrive at a different L4 node that has never seen it; or
* the set of L7 proxies changes, but existing connections must not move.

Two mechanisms handle this:

1. A **lookup table** per VIP, computed deterministically from the list of healthy proxies. Every L4 node computes the same table, so a connection that lands on a new L4 node still maps to the same proxy. Maglev's table also spreads load almost perfectly evenly, and a proxy joining or leaving moves very few other entries.
2. A local **connection table** (5-tuple → proxy) on each L4 node. Once a flow has a proxy, the node keeps using it even after the lookup table changes. That is also how draining works at L4. The entry lives only on that node, so a flow that ECMP later moves to another L4 node survives only if its table slot never changed (see below).

```python
import hashlib


def _hash(text: str, salt: str) -> int:
    """Stable 64-bit hash. Python's built-in hash() of a str is salted per process,
    so two balancer nodes would disagree; every node must compute the same value."""
    return int.from_bytes(hashlib.blake2b(f"{salt}|{text}".encode(), digest_size=8).digest(), "big")


def maglev_table(backends: list[str], size: int = 65_537) -> list[str]:
    """Maglev lookup table (Eisenbud et al., NSDI 2016). `size` must be prime."""
    names = sorted(set(backends))            # same input on every node -> same table
    if not names:
        raise ValueError("need at least one backend")
    offset = [_hash(b, "offset") % size for b in names]
    skip = [_hash(b, "skip") % (size - 1) + 1 for b in names]
    tried = [0] * len(names)                 # position in each backend's permutation
    table: list[str | None] = [None] * size
    filled = 0
    while True:
        for i, name in enumerate(names):     # round robin: one slot per backend per turn
            while True:                      # its next preferred slot that is still empty
                slot = (offset[i] + tried[i] * skip[i]) % size
                tried[i] += 1
                if table[slot] is None:
                    break
            table[slot] = name
            filled += 1
            if filled == size:
                return table


def flow_key(src_ip: str, src_port: int, dst_ip: str, dst_port: int, proto: str = "tcp") -> int:
    return _hash(f"{src_ip}:{src_port}>{dst_ip}:{dst_port}/{proto}", "flow")


class L4Node:
    """One balancer machine: the shared Maglev table plus its own connection table."""

    def __init__(self, backends: list[str], size: int = 65_537) -> None:
        self.size = size
        self.table = maglev_table(backends, size)
        self.flows: dict[int, str] = {}

    def set_backends(self, backends: list[str], failed: frozenset[str] = frozenset()) -> None:
        """New flows use the new table. Draining backends keep their existing
        flows; failed ones lose them."""
        self.table = maglev_table(backends, self.size)
        self.flows = {f: b for f, b in self.flows.items() if b not in failed}

    def route(self, flow: int) -> str:
        if flow not in self.flows:
            self.flows[flow] = self.table[flow % self.size]
        return self.flows[flow]


if __name__ == "__main__":
    from collections import Counter

    proxies = [f"l7-{i:02d}" for i in range(10)]
    table = maglev_table(proxies)
    counts = Counter(table)
    assert max(counts.values()) - min(counts.values()) <= 1      # near-perfect balance
    assert maglev_table(list(reversed(proxies))) == table          # every node agrees

    # Removing one proxy moves its own slots and very few others (0.25% here).
    smaller = maglev_table(proxies[:-1])
    moved = sum(1 for old, new in zip(table, smaller) if old != "l7-09" and old != new)
    assert "l7-09" not in smaller and moved / len(table) < 0.05

    # ECMP moves a flow to another L4 node, which has never seen it: same proxy.
    flows = [flow_key("198.51.100.7", 40_000 + p, "203.0.113.10", 443) for p in range(2_000)]
    node_a, node_b = L4Node(proxies), L4Node(proxies)
    assert all(node_a.route(f) == node_b.route(f) for f in flows)

    # Draining: l7-09 leaves the table, but its existing flows stay on it ...
    on_09 = [f for f in flows if node_a.route(f) == "l7-09"]
    node_a.set_backends(proxies[:-1])
    assert on_09 and all(node_a.route(f) == "l7-09" for f in on_09)
    new = next(f for f in (flow_key("192.0.2.1", p, "203.0.113.10", 443) for p in range(1, 10_000))
               if table[f % 65_537] == "l7-09")
    assert node_a.route(new) != "l7-09"                            # ... new flows avoid it
    node_a.set_backends(proxies[:-1], failed=frozenset({"l7-09"}))  # if it fails, they move
    assert all(node_a.route(f) != "l7-09" for f in on_09)
```

The table must be prime-sized and much larger than the number of backends. The paper's default is 65,537 entries and notes that larger tables are more resilient to backend changes, but there is one table per VIP, so size is limited by the number of VIPs. A small balancer on 4 proxies can use a prime of a few thousand instead, which keeps 100,000 VIP tables in a few hundred megabytes per node. A flow breaks if its slot changed after it started (a proxy was added, removed or drained) and ECMP later moves it to another L4 node, which knows only the current table. Standard ECMP reshuffles many flows whenever the L4 set changes (the paper's rolling restarts last over an hour), so this happens most to long-lived flows and to flows of draining proxies. Mitigations: resilient ECMP hashing on the routers; avoid changing L4 and proxy membership at the same time; or have a node with no state forward a non-SYN packet to the flow's previous proxy (as Beamer and Cloudflare's Unimog do).

**Packet path.** The L4 node never terminates TCP. It wraps the packet (GRE or a similar IP-in-IP encapsulation) and sends it to the chosen proxy. The proxy has the VIP configured locally, unwraps the packet and replies to the client directly (direct server return); for L4 listeners the host virtual switch under the tenant's target does both. Because responses are 10× larger than requests, this is why 18 L4 nodes can front 2 Tbit/s.

**The L7 tier** is a fleet of Envoy-style proxies. Per request, a proxy:

* matches the tenant's rules (host, path, headers) to a target group;
* picks a target by least outstanding requests with [power of two choices](supp:topics/load-balancing-algorithms#power-of-two-choices);
* reuses a pool of warm keep-alive connections to that target ([connection reuse](supp:topics/load-balancing-algorithms#connection-reuse-and-why-it-matters));
* adds `X-Forwarded-For`, and applies timeouts and a retry budget so retries cannot multiply load during an incident ([retries](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)).

### Use case: Service terminates TLS for tenant domains

* Tenants upload certificates or have them issued and renewed automatically. Private keys are stored encrypted under a key-management service (KMS) master key and pushed, still encrypted, only to the proxies in that balancer's shard. They are decrypted only in proxy memory.
* The proxy picks the certificate by **SNI** (one listener can serve many domains) and supports TLS 1.3 with session resumption. Ticket-encryption keys are rotated and shared across the shard, so a client resuming on a different proxy still skips the full handshake. That matters given the 1,000-core reconnect storm in Step 1.
* Options per listener: re-encrypt to targets, mutual TLS, or **TLS passthrough** at L4 for tenants who must terminate TLS themselves ([TLS termination options](supp:topics/load-balancing-algorithms#tls-termination-options)).

### Use case: Service health-checks targets at scale

If every proxy checked every target it serves, health traffic would grow with the proxy count. A large balancer on 40 proxies would send each target 4 probes per second, and 40 independent views would disagree, so a borderline target would flap. Instead:

* A **health-checker fleet** assigns targets to checkers by consistent hashing. Each target is probed by **3 checkers in different AZs** at its interval (300,000 probes/s in total).
* A target is UNHEALTHY when a **majority** of checkers see N consecutive failures, and HEALTHY again after M consecutive successes (hysteresis). A single partitioned checker cannot flip it.
* Only **state changes** go to the control plane, which pushes them to the affected proxies: a few per second, not 300,000.
* **Passive checks** in each proxy (outlier detection on real 5xx responses and timeouts) react within a few requests, before the next probe.
* **Fail open**: if most targets in a group are unhealthy at once, route to all of them, because the checks are probably what is wrong. If one checker suddenly sees thousands of failures across unrelated tenants, its results are discarded as a checker fault ([health checks](supp:topics/load-balancing-algorithms#active-and-passive-health-checks)).

### Use case: Changes propagate within seconds, and targets drain

**Control plane vs data plane.** The control plane (API, Config DB, reconciler, distributors) is a normal, horizontally scaled service that handles about 200 changes per second. The data plane never calls it on the request path. A **reconciler** turns desired state into per-node config: which balancers, listeners, routes, certificates and healthy targets each proxy and L4 node needs. **Distributors** stream it to nodes over long-lived gRPC streams in the style of Envoy's xDS protocol. Updates are incremental, versioned, and acknowledged or rejected by each node. Each proxy receives only its shard's balancers: 100,000 balancers × 4 proxies ÷ 300 nodes ≈ 1,300 balancers, about 13 MB. A target registration reaches the proxies in a second or two.

**Static stability.** If the control plane is down, nodes keep running their last good config. Traffic, health-driven removals inside the proxies (passive checks) and draining all continue; only new changes wait.

**Connection draining** when a target is deregistered:

1. Its state becomes DRAINING with a deadline (default 300 s, tenant-configurable).
2. The proxy stops sending new requests over its pooled connections to the target and closes each one once its in-flight requests finish.
3. For L4 listeners, the target leaves the Maglev table, but connection-table entries keep its existing flows until they close or the deadline passes.
4. At the deadline, remaining connections are closed and the target is removed.

Draining a **proxy node** works the same way one level up. The L4 tier marks it draining (no new flows; existing ones continue). The proxy asks clients to reconnect elsewhere: HTTP/2 connections get a `GOAWAY` frame, keep-alive HTTP/1.1 connections get `Connection: close` on their next response, and idle connections are closed. It is terminated after the deadline. Draining an **L4 node** means withdrawing its BGP routes. Its flows move to other L4 nodes, which compute the same table, as the code shows; a flow survives the move only if its slot never changed, which is not the case for flows of a proxy that is draining at the same time.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Load balancer service: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "DNS (per-AZ VIPs)", "x": 1, "y": 1 },
    { "id": "rtr", "type": "lb", "label": "Routers (BGP, ECMP)", "x": 2, "y": 3 },
    { "id": "l4a", "type": "lb", "label": "L4 Nodes (AZ a)", "x": 3, "y": 2 },
    { "id": "l4b", "type": "lb", "label": "L4 Nodes (AZ b)", "x": 3, "y": 4 },
    { "id": "cell1", "type": "lb", "label": "L7 Cell 1 (shards)", "x": 5, "y": 2 },
    { "id": "cell2", "type": "lb", "label": "L7 Cell 2 (shards)", "x": 5, "y": 4 },
    { "id": "targets", "type": "service", "label": "Tenant Targets", "x": 7, "y": 3 },
    { "id": "metrics", "type": "monitor", "label": "Per-tenant Metrics", "x": 8, "y": 1 },
    { "id": "hc", "type": "monitor", "label": "Health Checkers (3 AZ)", "x": 8, "y": 5 },
    { "id": "api", "type": "service", "label": "Control-plane API", "x": 0, "y": 6 },
    { "id": "db", "type": "sql", "label": "Config DB (versions)", "x": 2, "y": 6 },
    { "id": "recon", "type": "service", "label": "Reconciler", "x": 4, "y": 6 },
    { "id": "xds", "type": "service", "label": "Config Distributors", "x": 6, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "dns" },
    { "from": "client", "to": "rtr", "label": "VIP" },
    { "from": "rtr", "to": "l4a", "label": "ECMP" },
    { "from": "rtr", "to": "l4b", "label": "ECMP" },
    { "from": "l4a", "to": "cell1", "label": "Maglev" },
    { "from": "l4a", "to": "cell2" },
    { "from": "l4b", "to": "cell1" },
    { "from": "l4b", "to": "cell2", "label": "Maglev" },
    { "from": "cell1", "to": "targets" },
    { "from": "cell2", "to": "targets" },
    { "from": "cell1", "to": "metrics", "label": "per-LB stats" },
    { "from": "hc", "to": "targets", "label": "probe" },
    { "from": "hc", "to": "recon", "label": "state changes" },
    { "from": "api", "to": "db" },
    { "from": "db", "to": "recon", "label": "desired state" },
    { "from": "recon", "to": "xds", "label": "per-node config" },
    { "from": "xds", "to": "cell2", "label": "delta push" },
    { "from": "xds", "to": "l4b", "label": "VIP tables" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. High availability of the balancer itself.** Every layer is active-active, with no idle standby pair ([keeping the balancer available](supp:topics/load-balancing-algorithms#keeping-the-load-balancer-available)):

* **L4 node failure**: its BGP session drops (BFD can detect it in well under a second), the routers rehash flows (standard ECMP moves many flows, not only the dead node's; resilient hashing limits it to the dead node's share), and the shared Maglev table keeps moved flows on their proxies as long as their slots never changed.
* **Proxy failure**: L4 nodes health-check proxies every second and remove a dead one from the tables. Its connections break and clients reconnect, which the TLS session tickets make cheap.
* **AZ failure**: the DNS name returns one VIP per AZ; health-checked DNS stops returning the failed AZ's address. The sizing in Step 1 (6 L4 and 100 L7 nodes per AZ) leaves the two survivors enough capacity.
* **Control-plane or checker failure** stops changes, not traffic (static stability). Checkers freeze target states rather than ejecting everything.

Trade-off: running every layer N+1 or better across three AZs costs 50% more L7 machines and about twice the L4 machines the busy hour needs ([reliability](supp:topics/reliability-fault-tolerance#sizing-n1-n2-2n)).

**2. Per-tenant isolation with shuffle sharding.** The L7 fleet is split into **cells** of about 100 nodes. Each balancer gets a **shuffle shard**: a random set of 4 nodes in its cell, spread across AZs. There are about 1.8 million possible shards when each must span all three AZs (3.9 million without that rule), so two balancers rarely share all their nodes. A tenant whose traffic or config crashes its proxies takes down its own 4 nodes, while every other tenant on those nodes still has others. Cells bound the blast radius of a bad software release, which is rolled out one cell at a time with canaries. Per-VIP limits on packets, new connections and bandwidth are enforced at the L4 tier with [token buckets](supp:rate-limiting#token-bucket). L4 nodes cap connection-table entries per VIP and fall back to the stateless Maglev table when the cap is reached, and the proxies answer SYN floods with SYN cookies, so one attacked tenant cannot exhaust the shared tier.

**3. Scaling a busy tenant.** A shard of 4 proxies tops out at about 200,000 requests/s. The control plane watches each balancer's load and grows its shard (8, 16, … nodes, eventually dedicated nodes) before it saturates. Tenants expecting a sudden launch can ask for capacity in advance, because growing the shard takes minutes, not milliseconds. Trade-off: larger shards overlap more with other tenants.

**4. Long-lived connections.** WebSockets and HTTP/2 pin a client to one proxy for hours, so new proxies receive only new connections. Proxies cap connection lifetime and use `GOAWAY` to rebalance gradually, and L7 balances *requests*, not connections, towards targets ([L4 vs L7](supp:topics/load-balancing-algorithms#layer-4-vs-layer-7-in-more-depth)).

**5. Observability.** Each balancer gets per-tenant metrics: requests, error classes split by balancer versus target, latency percentiles, healthy-target count and connection counts. A tenant can then tell "my targets are failing" from "the balancer is failing" ([observability](supp:observability)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not one tier that does both L4 and L7?** You can, but splitting lets a cheap packet tier, with only soft per-node state, absorb floods and keep connections stable while the expensive TLS/HTTP tier scales and restarts independently.
* **How would you add sticky sessions?** A balancer-issued cookie naming the target, honoured while that target is healthy; never required for correctness.
* **How do you balance UDP or QUIC?** At L4 by 5-tuple. To survive client migration, the servers issue connection IDs that encode a server identifier the balancer can decode (IETF QUIC-LB draft), because a migrating client switches to a new connection ID and plain hashing would pick a different backend.
* **How do you upgrade proxy software without dropping traffic?** Drain one shard member at a time, cell by cell, with canaries and automatic rollback on error-rate increase.
* **Why does the tenant get a DNS name rather than an IP?** VIPs change as AZs, cells and capacity change; a DNS name lets the provider move them.

### Common mistakes

* Drawing a single active-passive pair as "the" load balancer for a cloud-scale service.
* Using `hash(5-tuple) mod N` at L4, so adding one proxy moves almost every connection.
* Letting every proxy health-check every target, or ejecting all targets when the checker itself is broken.
* Making the data plane depend on the control plane, so a config outage becomes a traffic outage.
* Putting every tenant on every proxy, so one noisy or malicious tenant affects all.

## Source(s) and further reading

* [Load Balancing Algorithms and Proxies](supp:topics/load-balancing-algorithms) and [Consistent Hashing](supp:consistent-hashing)
* [Daniel E. Eisenbud et al., "Maglev: A Fast and Reliable Software Network Load Balancer", NSDI 2016](https://www.usenix.org/conference/nsdi16/technical-sessions/presentation/eisenbud)
* [Vladimir Olteanu et al., "Stateless Datacenter Load-balancing with Beamer", NSDI 2018](https://www.usenix.org/conference/nsdi18/presentation/olteanu) and [Cloudflare: Unimog, Cloudflare's edge load balancer](https://blog.cloudflare.com/unimog-cloudflares-edge-load-balancer/)
* [IETF draft: QUIC-LB, Generating Routable QUIC Connection IDs](https://datatracker.ietf.org/doc/draft-ietf-quic-load-balancers/)
* [Envoy xDS protocol](https://www.envoyproxy.io/docs/envoy/latest/api-docs/xds_protocol) and [Envoy load balancers](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/load_balancers)
* [AWS Builders' Library: Workload isolation using shuffle-sharding](https://aws.amazon.com/builders-library/workload-isolation-using-shuffle-sharding/)
* [Target groups for Application Load Balancers (deregistration delay, health checks)](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html)
* [RFC 9113: HTTP/2](https://www.rfc-editor.org/rfc/rfc9113) (GOAWAY) and [RFC 5880: Bidirectional Forwarding Detection](https://www.rfc-editor.org/rfc/rfc5880)
* [Equal-cost multi-path routing](https://en.wikipedia.org/wiki/Equal-cost_multi-path_routing) and [SYN cookies](https://en.wikipedia.org/wiki/SYN_cookies)
