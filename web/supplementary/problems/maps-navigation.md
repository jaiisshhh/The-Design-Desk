# Design a Maps and Navigation Service (Google Maps)

*A maps service shows a zoomable map of the world, finds the fastest route between two points, predicts the arrival time from live traffic, and guides drivers turn by turn, re-routing when they miss a turn or the road ahead jams. Behind one app sit a **tile pipeline** feeding a CDN, a **routing engine** answering shortest-path queries on hundreds of millions of road segments in milliseconds, a **traffic pipeline** turning GPS pings into road speeds, and a **navigation service** following each trip. Location indexing itself is taught in [Geospatial Indexing](supp:geospatial-indexing); this problem designs the service end to end.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** pans and zooms a map of the world, down to street level in cities
* **User** searches for a place or an address and sees it on the map
* **User** requests a driving route and gets the fastest route plus a couple of alternatives
* **Service** turns anonymous GPS probes from navigating phones into live speeds per road segment, updated every minute
* **User** sees an arrival time (ETA) that accounts for current and typical traffic
* **User** navigates turn by turn and is re-routed after leaving the route, or when a clearly faster route appears
* **User** downloads a region and can view and route in it offline

#### Out of scope

* Collecting and editing the base map (imagery, surveying, community edits); we consume a map database
* Transit, cycling and walking (same machinery, different weights)
* Street View, reviews, photos and business listing management
* Voice guidance and on-device rendering details

### Constraints and assumptions

#### State assumptions

All numbers are illustrative assumptions, not figures for any real product.

* **100 million** daily active users (DAU) open the map 3 times a day, fetching about **40 tiles** per session after the device cache
* Vector tiles average **20 KB** compressed and are generated for zoom levels 0–14; the device draws deeper zooms from zoom-14 data
* **50 million** route requests and **100 million** place searches per day
* **5 million** navigation sessions are active at the evening peak (1.5 million on average), each reporting its position every **5 seconds**
* A position report (probe) is about **50 bytes**: session token, time, latitude, longitude, speed, heading, accuracy
* The world road graph has **300 million** intersections (nodes) and **700 million** directed road segments (edges)
* Peak is **3×** average; routes return in under **200 ms** p99; traffic data is at most **2 minutes** old

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Tiles: 100 million × 3 × 40 = **12 billion requests per day**
    * 12,000,000,000 / 86,400 s ≈ **139,000 per second**, ~417,000 per second at peak
    * Bandwidth: 139,000 × 20 KB ≈ 2.8 GB/s ≈ **22 Gbit/s** average, ~67 Gbit/s at peak, nearly all from a CDN
* Tile storage
    * Each zoom level has 4× the tiles of the one above, so levels 0–14 hold (4¹⁵ − 1) / 3 ≈ **358 million** tiles
    * If 30% have real content (oceans, ice and deserts deduplicate to a few shared files): 107 million × 20 KB ≈ **2.1 TB per map version**
    * Raster images to zoom 18 instead: 4¹⁸ ≈ 68.7 billion tiles at that level alone; 30% × 68.7 billion × 15 KB ≈ **309 TB**, again for every style, language and screen density
* Routes: 50 million / 86,400 ≈ **580 per second**, ~1,700 at peak
* Re-route checks: re-evaluating every session every 2 minutes = 5,000,000 / 120 s ≈ **41,700 route computations per second**, 25× the initial-route peak
* Probes: 5,000,000 / 5 s = **1 million per second** at peak × 50 bytes = 50 MB/s ≈ 400 Mbit/s
    * Per day: 1.5 million / 5 s = 300,000/s × 86,400 s ≈ 26 billion × 50 bytes ≈ **1.3 TB per day**; 30 days of raw probes ≈ **39 TB**
    * Aggregated history: 100 million busy segments × 96 quarter-hours × 4 bytes ≈ 38 GB per day ≈ **14 TB per year**
* Road graph in memory: 300 million nodes × 12 bytes ≈ 3.6 GB, plus 700 million edges × 12 bytes ≈ 8.4 GB; preprocessing shortcuts roughly double the edges: **about 20–25 GB**, so one large server holds the world. Historical profiles stored raw would be 700 million × 672 × 2 bytes ≈ 940 GB, so they are compressed. Segments share a few thousand clustered profile shapes, and each segment stores a profile id plus a scale (~4 bytes, ~3 GB). That keeps the replica at ~25–30 GB.

The hard part is **routing**: millisecond shortest paths on a 700-million-edge graph whose weights change every minute.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Maps and navigation: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile / Web App", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (tiles)", "x": 2, "y": 1 },
    { "id": "gw", "type": "service", "label": "API Gateway", "x": 2, "y": 4 },
    { "id": "tiles", "type": "object-store", "label": "Tile Store", "x": 4, "y": 1 },
    { "id": "build", "type": "worker", "label": "Tile Builder", "x": 6, "y": 0 },
    { "id": "mapdb", "type": "sql", "label": "Map Data DB", "x": 8, "y": 0 },
    { "id": "graphb", "type": "worker", "label": "Graph Builder", "x": 8, "y": 2 },
    { "id": "route", "type": "service", "label": "Routing Engine", "x": 4, "y": 3 },
    { "id": "nav", "type": "service", "label": "Navigation Service", "x": 4, "y": 5 },
    { "id": "places", "type": "search", "label": "Places Search", "x": 4, "y": 7 },
    { "id": "probes", "type": "stream", "label": "Probe Stream", "x": 6, "y": 6 },
    { "id": "traffic", "type": "worker", "label": "Traffic Aggregator", "x": 8, "y": 6 },
    { "id": "speeds", "type": "cache", "label": "Segment Speeds", "x": 8, "y": 4 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "GET z/x/y" },
    { "from": "cdn", "to": "tiles", "label": "miss" },
    { "from": "mapdb", "to": "build", "label": "changed areas" },
    { "from": "build", "to": "tiles", "label": "new version" },
    { "from": "mapdb", "to": "graphb", "label": "road network" },
    { "from": "graphb", "to": "route", "label": "graph + overlay" },
    { "from": "client", "to": "gw", "label": "route, search" },
    { "from": "gw", "to": "route" },
    { "from": "gw", "to": "nav", "label": "sessions" },
    { "from": "gw", "to": "places" },
    { "from": "nav", "to": "route", "label": "re-route" },
    { "from": "nav", "to": "probes", "label": "GPS pings" },
    { "from": "probes", "to": "traffic", "label": "map-match" },
    { "from": "traffic", "to": "speeds", "label": "every minute" },
    { "from": "speeds", "to": "route", "label": "live weights" }
  ]
}
```

* From the **Map Data DB**, the **Tile Builder** produces versioned vector tiles, which clients fetch from the **CDN** by `z/x/y`, and the **Graph Builder** produces a preprocessed routing graph.
* The **Routing Engine** holds the graph in memory and answers route and ETA queries using live **Segment Speeds**.
* The **Navigation Service** tracks active trips and forwards GPS pings to the **Probe Stream**; the **Traffic Aggregator** turns them into speeds every minute.
* **Places Search** resolves names and addresses to coordinates.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User pans and zooms the map

**Tile addressing.** Web Mercator projects the world onto a square (cut off near ±85° latitude). Zoom *z* splits it into 2^z × 2^z tiles addressed `z/x/y`; a tile's parent is `(x // 2, y // 2)` one level up, so the levels form an exactly nested pyramid.

```python
import math

MAX_LAT = 85.05112878          # Web Mercator cuts the map off here, making it square


def tile_for(lat: float, lon: float, zoom: int) -> tuple[int, int]:
    """Slippy-map tile (x, y) containing a point; y grows southwards."""
    n = 2 ** zoom
    lat = max(-MAX_LAT, min(MAX_LAT, lat))
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return min(x, n - 1), min(y, n - 1)


if __name__ == "__main__":
    assert tile_for(51.5, -0.12, 0) == (0, 0)              # one tile covers the world
    assert tile_for(0.0, 0.0, 1) == (1, 1)                 # zoom 1: four quadrants
    assert tile_for(-89.9, 179.999, 3) == (7, 7)           # clamped south-east corner
    cx, cy = tile_for(48.8584, 2.2945, 15)
    assert tile_for(48.8584, 2.2945, 14) == (cx // 2, cy // 2)
    assert (4 ** 15 - 1) // 3 == 357_913_941                # tiles in zoom levels 0..14
```

**Vector or raster?**

| | Raster tiles (PNG/JPEG) | Vector tiles (geometry + attributes) |
|---|---|---|
| Rendering | On the server, once per tile | On the device |
| Styles, languages, dark mode, high-DPI | A separate tile set each | One tile set, styled on the device |
| Zoom levels to generate | Every level shown (to 18–20) | Up to ~14; the device "overzooms" |
| Rotation, tilt, smooth zoom | Hard | Natural |

We serve **vector tiles** in the open Mapbox Vector Tile format (protocol buffers of points, lines and polygons per layer). Step 1 shows why: 2.1 TB per version instead of hundreds of terabytes per style.

**Pre-render, then cache everywhere.**

* Each build writes tiles under a version prefix: `GET /v43/14/8185/5448.mvt`. A version never changes, so the CDN and device cache it with `Cache-Control: public, max-age=31536000, immutable`; a release switches a small, short-TTL manifest instead of purging ([versioned URLs](supp:topics/cdn-in-depth#invalidation-and-purging)).
* **Incremental builds.** A new road changes a few tiles, not 107 million. The builder maps each changed feature to the tiles it touches at every zoom and rebuilds only those. The version manifest points to content-addressed files, so unchanged tiles are shared between versions.
* **Traffic** is a separate thin overlay layer, rebuilt every minute and served with `max-age=60`.

### Use case: User requests a route

```text
GET /v1/route?from=52.5200,13.4050&to=48.1374,11.5755&depart=now&alternatives=2
→ { "routes": [ { "duration_s": 20410, "distance_m": 584300, "traffic_delay_s": 900,
                  "polyline": "u{~vHk...", "legs": [...] }, ... ],
    "graph_version": "2026-12-14.3" }
```

**The graph.** Intersections are nodes; each direction of a road segment is an edge with turn restrictions and a **weight** (travel time). In memory it is compressed sparse rows: per-node edge offsets plus flat arrays of targets and weights. Road geometry is stored separately and fetched only for the final path.

**Why plain Dijkstra or A\* is not enough.** Dijkstra settles nodes in order of distance; for a 600 km route that is tens of millions of nodes. At roughly 100 ns per node (an assumption) that is **seconds per query**. A* steers towards the target with a lower bound on the remaining cost, but for travel time the bound (straight-line distance at top speed) is weak. At 1,700 queries per second plus re-routing, that means thousands of cores and a missed 200 ms target.

**Preprocessing: contraction hierarchies (CH).** Geisberger, Sanders, Schultes and Delling (2008) spend minutes to hours once so that each query explores a tiny part of the graph:

1. Order nodes by importance (a cul-de-sac is unimportant, a motorway junction important).
2. **Contract** nodes from least to most important. Removing node *v* breaks shortest paths through it, so for each neighbour pair *(u, w)* whose shortest path is *u → v → w*, add a **shortcut** *u → w* with the combined weight.
3. **Query** with a bidirectional Dijkstra in which both searches only move to *more* important nodes. They meet near the top of the hierarchy, roughly on the motorway network, after settling only a small number of nodes.
4. **Unpack** shortcuts on the found path back into real segments.

The catch: shortcuts encode particular weights. When traffic changes travel times the hierarchy is stale, and rebuilding the world every minute is too slow.

**Traffic-aware preprocessing.** We use **Customizable Route Planning** (CRP; Delling, Goldberg, Pajor and Werneck, 2011), which splits preprocessing in two:

* **Metric-independent, once per map version (slow):** partition the graph into nested cells that cut as few edges as possible.
* **Customization, every minute (fast):** for each cell, compute travel times between all pairs of its boundary nodes under current weights; these become overlay edges. Only cells containing a changed segment are recomputed, plus the cells above them in the hierarchy, in parallel.
* **Query:** search normally inside the origin and destination cells and use overlay edges in between.

The open-source OSRM engine offers both, which shows the trade-off: CH has the fastest queries, its CRP-style multi-level Dijkstra much cheaper weight updates. **Alternatives** come from the same search: keep other meeting points whose paths are not much longer and do not overlap the best route too much.

### Use case: Service turns GPS probes into live traffic

1. **Ingest.** Navigating devices send batched fixes every 5 seconds. Ingest writes them to a log (Kafka or similar) partitioned by **session token**, so one processor sees a trip's fixes in order for map matching ([partitions and consumer groups](supp:topics/messaging-in-depth#ordering-partitions-and-consumer-groups)). The map-matched traversal events are then re-keyed by `segment_id` (or by cell, such as an S2 or H3 cell, see [geospatial indexing](supp:geospatial-indexing#other-approaches)) for aggregation.
2. **Privacy.** Probes carry a rotating session token, never a user id. The first and last few hundred metres of each trip are dropped, and speeds are published only for segments with several distinct contributors.
3. **Map matching.** GPS is noisy, so "nearest road" is often wrong at junctions and on parallel roads. A hidden Markov model scores candidate road positions by GPS distance, and transitions by how well the driving distance between candidates matches the distance between fixes. Viterbi picks the most likely road sequence (Newson and Krumm, 2009). Output: **traversal events** `(segment_id, entered_at, exited_at)`.
4. **Windowed aggregation.** A stream processor keyed by `segment_id` keeps a 5-minute window sliding every minute ([stream processing](supp:batch-and-stream-processing#core-stream-processing-concepts)) and emits the **median** speed (robust to a van stopping to deliver), the sample count and a confidence.
5. **Blend with history.** Each segment has a typical speed for each of the week's 672 quarter-hours. With few live samples the value leans on that profile; with none, the profile is used.
6. **Publish** to the Segment Speeds store and, as a change stream, to the routing engines and traffic tile builder. Raw probes go to object storage for 30 days to retrain profiles.

```text
segment_speeds   segment_id (uint64) → speed (uint16, 0.1 m/s), samples (uint16), confidence (uint8), updated_at (uint32)
speed_profiles   segment_id (uint64) → 672 × uint16, one typical speed per quarter-hour of the week
```

### Use case: User sees an accurate ETA

An ETA sums each segment's travel time **at the moment the car reaches it**. Live speed counts for the next few minutes and fades towards the historical profile for segments an hour away: today's jam will probably have cleared, the regular rush hour will not. Turn costs are added per manoeuvre.

```python
SLOT_S = 15 * 60                 # historical profiles: one speed per 15-minute slot
SLOTS_PER_WEEK = 7 * 24 * 4      # 672


def eta_seconds(route, depart_s, historical, live, horizon_s=1800):
    """route: [(segment_id, length_m)]; depart_s: seconds since the start of the week;
    historical: segment -> 672 speeds (m/s); live: segment -> m/s."""
    t = depart_s
    for seg, length_m in route:
        typical = historical[seg][int(t // SLOT_S) % SLOTS_PER_WEEK]
        w = max(0.0, 1.0 - (t - depart_s) / horizon_s) if seg in live else 0.0
        # Floor at walking pace: a probe speed of 0 means a standstill, not infinite time.
        # Closed roads are removed from the graph, never given speed 0.
        speed = max(w * live.get(seg, typical) + (1.0 - w) * typical, 0.5)
        t += length_m / speed
    return t - depart_s


if __name__ == "__main__":
    flat = [20.0] * SLOTS_PER_WEEK                                     # 72 km/h all week
    route, hist = [("a", 5_000), ("b", 5_000)], {"a": flat, "b": flat}
    assert abs(eta_seconds(route, 0, hist, {}) - 500) < 1e-9            # 10 km at 20 m/s
    assert abs(eta_seconds(route, 0, hist, {"a": 5.0}) - 1_250) < 1e-9  # a jam right ahead counts fully
    assert abs(eta_seconds(route, 0, hist, {"a": 0.0}) - 10_250) < 1e-9 # standstill: 0.5 m/s floor
    far = [(f"s{i}", 2_000) for i in range(30)] + [("far", 2_000)]
    hist_far = {seg: flat for seg, _ in far}                           # "far" is reached after 50 min
    assert eta_seconds(far, 0, hist_far, {"far": 5.0}) == eta_seconds(far, 0, hist_far, {})
    rush = flat[:]
    rush[32:40] = [8.0] * 8                                            # Monday 08:00-10:00
    hist_rush = {"a": rush, "b": rush}
    assert eta_seconds(route, 8 * 3600, hist_rush, {}) > eta_seconds(route, 3 * 3600, hist_rush, {})
```

Candidate routes come from the current customized weights and are re-scored with this function, so the ETA shown matches the chosen route. The search itself is time-independent, which is an approximation; a time-dependent variant (TD-CRP) closes the gap. A learned **correction model**, trained on predicted versus actual arrival times, removes systematic errors, and that same error is tracked as the ETA accuracy metric.

### Use case: User navigates and is re-routed

```text
POST /v1/navigation              {"route_id": "r_81f", "graph_version": "2026-12-14.3"}  → {"session_id": "n_33c"}
POST /v1/navigation/n_33c/fixes  {"fixes": [{"t": 1765790000, "lat": 52.51, "lon": 13.39, "speed": 13.2, "heading": 270}]}
← push: {"type": "better_route", "saves_s": 420, "route": {...}}
```

* **The device** holds the full route and does the local work: snapping to the route, instructions, and **off-route detection** (several fixes more than ~30 m from the route, heading away). It then requests a new route from its position *and heading*, so the engine does not propose a U-turn on a motorway.
* **The server** sees what the device cannot: traffic ahead. Session records (`session_id → remaining segments, position, ETA`) live in a sharded in-memory store with a TTL. Instead of recomputing all 5 million sessions every 2 minutes (41,700 per second), we index **segment → sessions whose remaining route uses it**. When a segment's speed changes significantly, only those sessions are re-evaluated, and a new route is offered only if it saves enough (say 10% and 2 minutes), so the app does not flip between equal routes.
* Pushes use a persistent connection ([real-time communication](supp:real-time-communication)); if it drops, the device keeps navigating on its stored route.

### Use case: User searches for places and downloads offline maps

**Places search** is the "find nearby" problem plus text: a text index (prefix and fuzzy matching) with ranking by text score, distance from the map centre and popularity, over the cell-based spatial index from the [nearby places problem](supp:problems/nearby-places). Geocoding and reverse geocoding use the same index.

**Offline maps.** A region package holds the region's zoom 0–14 tiles, the routing cells that cover it with their historical profiles, and a slice of the places index, all built per map version. For 100 km × 100 km at 50° latitude, a zoom-14 tile is 40,075 km / 2¹⁴ × cos 50° ≈ 1.6 km wide, so the region needs about 64 × 64 ≈ 4,000 tiles (~5,400 with lower zooms). At an assumed 30 KB per urban tile that is ~160 MB, plus graph and search data: **a few hundred megabytes**. Packages are content-addressed files on the CDN, so an update downloads only changed tiles and cells. Offline routing uses historical speeds only, and the app says so.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Maps and navigation: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile / Web App", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN edge", "x": 1, "y": 1 },
    { "id": "gw", "type": "service", "label": "API Gateway (regions)", "x": 2, "y": 4 },
    { "id": "offline", "type": "object-store", "label": "Offline Packages", "x": 2, "y": 7 },
    { "id": "tiles", "type": "object-store", "label": "Tile Store (versions)", "x": 3, "y": 0 },
    { "id": "builder", "type": "worker", "label": "Incremental Builder", "x": 5, "y": 0 },
    { "id": "mapdb", "type": "sql", "label": "Map Data + Edit Log", "x": 7, "y": 0 },
    { "id": "route", "type": "service", "label": "Routing Replicas", "x": 4, "y": 3 },
    { "id": "nav", "type": "service", "label": "Nav Sessions (shards)", "x": 4, "y": 5 },
    { "id": "trigger", "type": "worker", "label": "Re-route Trigger", "x": 6, "y": 5 },
    { "id": "kafka", "type": "stream", "label": "Probe Log (by session)", "x": 5, "y": 7 },
    { "id": "flink", "type": "worker", "label": "Map Match + Windows", "x": 7, "y": 6 },
    { "id": "speeds", "type": "cache", "label": "Live + Typical Speeds", "x": 8, "y": 4 },
    { "id": "lake", "type": "object-store", "label": "Probe Archive", "x": 9, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "tiles, packs" },
    { "from": "cdn", "to": "tiles", "label": "miss" },
    { "from": "cdn", "to": "offline", "label": "miss" },
    { "from": "mapdb", "to": "builder", "label": "dirty tiles" },
    { "from": "builder", "to": "tiles" },
    { "from": "builder", "to": "offline", "label": "region packs" },
    { "from": "client", "to": "gw" },
    { "from": "gw", "to": "route" },
    { "from": "gw", "to": "nav" },
    { "from": "nav", "to": "kafka", "label": "fixes" },
    { "from": "kafka", "to": "flink", "label": "trips in order" },
    { "from": "flink", "to": "speeds", "label": "by segment" },
    { "from": "flink", "to": "lake", "label": "raw, 30 days" },
    { "from": "speeds", "to": "route", "label": "customize" },
    { "from": "speeds", "to": "trigger", "label": "changed segs" },
    { "from": "trigger", "to": "route", "label": "re-evaluate" },
    { "from": "trigger", "to": "nav", "label": "better route" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. Tile serving.** 417,000 requests per second must come from the CDN. Immutable versioned URLs cache almost perfectly, and an origin shield turns hundreds of edge misses into one fetch per tile ([origin shield](supp:topics/cdn-in-depth#origin-shield-and-tiered-caching)). Trade-off: a map edit appears only with the next build, which is fine for base maps; live data has its own short-TTL layer.

**2. Tile build time.** A full planet build is a large fan-out batch job ([batch processing](supp:batch-and-stream-processing)) run rarely, such as for a new style; daily releases rebuild only dirty tiles from the edit log.

**3. Routing throughput and freshness.** The preprocessed graph with its compressed profiles (~25–30 GB) fits in one server's memory, so we **replicate** rather than shard: every routing server holds the world, and capacity grows by adding replicas. Sizing: at peak, 1,700 route queries/s plus re-route evaluations, at a few milliseconds each. Even the blind 41,700 re-routes/s would need (1,700 + 41,700) × ~5 ms ≈ 220 cores, and the segment index cuts that several-fold, so a few hundred cores is the ceiling: a handful of 32-core replicas per region, where redundancy decides the count more than CPU does. Each replica applies the speed change stream and re-customizes changed cells every minute; replicas may differ by a few seconds of traffic, which is harmless. A new map version loads side by side and switches atomically; responses carry `graph_version`, and a navigation session keeps its version for the whole trip. If the graph outgrew memory, we would shard by region and answer cross-region routes on the overlay of boundary cells ([partitioning](supp:topics/partitioning-in-depth)).

**4. Re-routing load.** The segment → sessions index replaces 41,700 blind recomputations per second with work only where traffic changed, and devices detect off-route themselves. Under overload, re-evaluation is shed first ([load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)); routing and navigation continue.

**5. Probe hot spots.** Partitioning ingest by session token spreads it evenly, because no single trip is hot. The hot spot moves to aggregation: a dense city at rush hour concentrates traversal events on a few segments and cells. Key aggregation by segment rather than by large cell, use smaller cells where density is high, and for the busiest segments pre-aggregate per map-matching processor and merge the partial counts in a second stage ([hot spots](supp:topics/partitioning-in-depth#hot-spots-celebrity-keys-and-salting)). Ingest is idempotent per `(session, timestamp)` so retries do not double-count. The driver-location path in the [ride-hailing problem](supp:problems/ride-hailing) faces the same write pattern.

**6. Data quality.** A closed road with no probes looks like an empty road. Combine probes with closure reports and incident feeds, and flag "zero probes on a normally busy segment" as a possible closure. The key SLI is speed freshness: alert when a city's speeds are older than 2 minutes.

**7. Regions and failure.** API, routing and navigation run in several regions, each serving nearby users, with speeds replicated to all ([multi-region](supp:multi-region-and-disaster-recovery)). If the traffic pipeline fails, routing falls back to historical profiles; if routing fails, devices keep navigating on the route they hold.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you add walking or truck routing?** A different weight profile and restrictions over the same graph. CRP's metric-independent partition is shared if it is built on a graph containing every mode's edges, with disallowed edges given infinite weight; only customization differs.
* **How do you route for a departure tomorrow at 08:00?** Customize a metric from the historical profiles for the departure's quarter-hour (or use a time-dependent search such as TD-CRP), then score candidates with the ETA function.
* **How would you show a user-reported accident?** Store it as a geo-tagged event, confirm it with probes or more reports, then publish it to the traffic layer and as a penalty on the segment.
* **How do you test a new routing algorithm safely?** Replay logged queries and compare ETAs with actual arrivals, then run it on a small share of live traffic.

### Common mistakes

* Running Dijkstra on the world graph per request, or using contraction hierarchies without saying how traffic updates reach them.
* Rendering tiles on request instead of pre-rendering a versioned pyramid behind a CDN.
* Computing ETA from current speeds only, ignoring when the car reaches each segment.
* Re-routing by polling every session on a timer, or detecting off-route on the server.
* Snapping GPS points to the nearest road without map matching, and forgetting probe privacy.

## Source(s) and further reading

* [Geospatial Indexing](supp:geospatial-indexing) and [Design a Nearby Places Service](supp:problems/nearby-places)
* [OpenStreetMap wiki: Slippy map tilenames](https://wiki.openstreetmap.org/wiki/Slippy_map_tilenames) and [Zoom levels](https://wiki.openstreetmap.org/wiki/Zoom_levels)
* [Web Mercator projection](https://en.wikipedia.org/wiki/Web_Mercator_projection)
* [Mapbox Vector Tile specification](https://github.com/mapbox/vector-tile-spec)
* [Dijkstra's algorithm](https://en.wikipedia.org/wiki/Dijkstra%27s_algorithm) and [A* search algorithm](https://en.wikipedia.org/wiki/A*_search_algorithm)
* Robert Geisberger, Peter Sanders, Dominik Schultes and Daniel Delling, "Contraction Hierarchies: Faster and Simpler Hierarchical Routing in Road Networks", WEA 2008; overview: [Contraction hierarchies](https://en.wikipedia.org/wiki/Contraction_hierarchies)
* Daniel Delling, Andrew V. Goldberg, Thomas Pajor and Renato F. Werneck, "Customizable Route Planning", SEA 2011
* Moritz Baum, Julian Dibbelt, Thomas Pajor and Dorothea Wagner, "Dynamic Time-Dependent Route Planning in Road Networks with User Preferences", SEA 2016 (TD-CRP)
* Paul Newson and John Krumm, "Hidden Markov Map Matching Through Noise and Sparseness", ACM SIGSPATIAL GIS 2009; overview: [Map matching](https://en.wikipedia.org/wiki/Map_matching)
* [OSRM (Open Source Routing Machine)](https://github.com/Project-OSRM/osrm-backend): contraction hierarchies and multi-level Dijkstra
