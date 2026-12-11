# Design a Nearby Places Service (Yelp)

*A nearby places service answers questions like "coffee shops within 1 km of me, best rated first" and then shows a page of details for the place the user taps. The data changes slowly — businesses open, move and close over days — but it is read constantly, and the central query is two-dimensional, which ordinary database indexes handle badly. The design is mostly about choosing a spatial index (geohash cells or a quadtree), noticing that it fits in memory, and replicating it to absorb the read load.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** searches for places near a location within a radius, optionally filtered by category
* **Service** returns results ranked by distance (or a mix of distance and rating), paginated
* **User** views a place's details: name, address, hours, photos, rating summary
* **Business owner** adds a place or updates its details; changes become searchable within minutes
* **Service** has high availability and low latency (p99 under 200 ms for search)

#### Out of scope

* Writing and moderating reviews (we only show an aggregate rating)
* Map tile rendering, directions and routing
* Personalized ranking and advertising
* Full-text search over names and descriptions (we discuss it briefly)

### Constraints and assumptions

#### State assumptions

* 200 million places worldwide
* 100 million daily active users (DAU), each running 5 nearby searches per day
* Each DAU views 10 place pages per day
* 100,000 places added or updated per day
* A place record is about 1 KB (name, address, coordinates, category, hours, rating summary)
* Peak traffic is 3× the daily average
* Extremely read-heavy; a few minutes of staleness after an edit is acceptable

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Searches: 100 million × 5 = 500 million per day
    * 500 million / 86,400 s ≈ **5,800 searches per second**, ~17,400 at peak
* Place page views: 100 million × 10 = 1 billion per day
    * 1 billion / 86,400 s ≈ **11,600 detail reads per second**, ~35,000 at peak
* Writes: 100,000 / 86,400 s ≈ **1.2 writes per second** — read:write is roughly 15,000:1
* Place data: 200 million × 1 KB = **200 GB** (fits on one database server; replicated for reads)
* Spatial index: each entry needs a place id and coordinates, 8 + 8 + 8 = 24 bytes, plus a 2-byte category code so category filtering can happen inside the index: ~26 bytes
    * 200 million × 26 bytes ≈ **5.2 GB**
    * Quadtree overhead with up to 100 places per leaf: at least 2 million leaves; assume ~50% fill, so ~4 million leaves plus ~1.3 million internal nodes (a full quadtree has (leaves − 1) / 3 internal nodes). At ~64 bytes per node that is ~340 MB
    * Total ≈ **5–6 GB**: the whole index fits in the memory of a single server
* Search response: ~20 results × ~200 bytes ≈ 4 KB; at peak 17,400 × 4 KB ≈ 70 MB/s

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 billion per day ≈ 11,600 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Nearby places: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "User App", "x": 0, "y": 3 },
    { "id": "owner", "type": "client", "label": "Business Owner", "x": 0, "y": 6 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 4, "y": 2 },
    { "id": "geoidx", "type": "cache", "label": "Geo Index (quadtree)", "x": 6, "y": 1 },
    { "id": "cache", "type": "cache", "label": "Place Cache", "x": 6, "y": 3 },
    { "id": "places", "type": "service", "label": "Place Service", "x": 4, "y": 5 },
    { "id": "db", "type": "sql", "label": "Places DB", "x": 6, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "owner", "to": "lb" },
    { "from": "lb", "to": "search", "label": "nearby" },
    { "from": "lb", "to": "places", "label": "details, edits" },
    { "from": "search", "to": "geoidx", "label": "candidate ids" },
    { "from": "search", "to": "cache", "label": "hydrate" },
    { "from": "places", "to": "cache" },
    { "from": "places", "to": "db" }
  ]
}
```

* The **Search Service** turns a location and radius into a set of nearby place ids using an in-memory **geo index**, then fetches summaries for those ids from the **place cache**, filters by exact distance and category, ranks and paginates.
* The **Place Service** serves the details page ([cache-aside](#cache-aside) over the **Places DB**) and accepts edits from business owners.
* The **Places DB** is the source of truth; the geo index is derived from it.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User searches for nearby places

```text
GET /v1/search/nearby?lat=37.7793&lon=-122.4193&radius_m=1000&category=coffee&limit=20

{"results": [
   {"place_id": 4411, "name": "Blue Door Coffee", "distance_m": 140, "rating": 4.6},
   {"place_id": 9083, "name": "Roast Lab",        "distance_m": 410, "rating": 4.4}],
 "next_page_token": "eyJvZmZzZXQiOjIwfQ"}
```

**Why not a plain SQL query?** `WHERE lat BETWEEN ... AND lon BETWEEN ...` with separate indexes on `lat` and `lon` lets the database narrow one dimension at a time; it must intersect a whole band of latitude with a whole band of longitude ([use good indices](#use-good-indices)). We need an index whose keys keep nearby points together. Two standard options are compared in [geospatial indexing](supp:geospatial-indexing).

**Option 1: geohash cells in the database.** A geohash interleaves longitude and latitude bits and writes them in base32, so places in the same cell share a prefix. We store prefixes as indexed columns:

```sql
CREATE TABLE places (
    place_id      BIGINT PRIMARY KEY,
    name          VARCHAR(200)     NOT NULL,
    category      VARCHAR(50)      NOT NULL,
    lat           DOUBLE PRECISION NOT NULL,
    lon           DOUBLE PRECISION NOT NULL,
    gh5           CHAR(5)          NOT NULL,   -- ~4.9 km cells
    gh6           CHAR(6)          NOT NULL,   -- ~1.2 km x 0.6 km cells
    address       VARCHAR(300),
    hours         JSON,
    rating_avg    NUMERIC(2, 1),
    review_count  INT              NOT NULL DEFAULT 0,
    updated_at    TIMESTAMP        NOT NULL
);
CREATE INDEX idx_places_gh5 ON places (gh5, category);
CREATE INDEX idx_places_gh6 ON places (gh6, category);
```

A point near a cell edge can be metres away from a place in the neighbouring cell, so we always search the **cell and its eight neighbours**, choosing a precision whose cells are at least as large as the radius:

```python
import math

BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def geohash_encode(lat: float, lon: float, precision: int) -> str:
    lat_rng, lon_rng = [-90.0, 90.0], [-180.0, 180.0]
    out, bits, n_bits, use_lon = [], 0, 0, True
    while len(out) < precision:
        rng, val = (lon_rng, lon) if use_lon else (lat_rng, lat)
        mid = (rng[0] + rng[1]) / 2
        if val >= mid:
            bits, rng[0] = (bits << 1) | 1, mid
        else:
            bits, rng[1] = bits << 1, mid
        use_lon = not use_lon
        n_bits += 1
        if n_bits == 5:
            out.append(BASE32[bits])
            bits, n_bits = 0, 0
    return "".join(out)


def cell_size_deg(precision: int) -> tuple[float, float]:
    """(height, width) of a cell in degrees; longitude gets the extra bit when 5p is odd."""
    total = 5 * precision
    return 180 / 2 ** (total // 2), 360 / 2 ** ((total + 1) // 2)


def choose_precision(radius_km: float, lat: float) -> int:
    """Largest precision whose cells are at least radius_km tall and wide at this latitude."""
    for p in range(9, 0, -1):
        h_deg, w_deg = cell_size_deg(p)
        h_km = h_deg * 111.2                                   # ~111 km per degree
        w_km = w_deg * 111.2 * math.cos(math.radians(lat))     # meridians converge
        if min(h_km, w_km) >= radius_km:
            return p
    return 1


def nine_cells(lat: float, lon: float, precision: int) -> set[str]:
    dlat, dlon = cell_size_deg(precision)
    cells = set()
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            la = max(-90.0, min(90.0, lat + i * dlat))
            lo = (lon + j * dlon + 180) % 360 - 180            # wrap at the antimeridian
            cells.add(geohash_encode(la, lo, precision))
    return cells
```

The query fetches candidates from those cells and then filters and sorts by exact great-circle (haversine) distance:

```sql
SELECT place_id, name, lat, lon, rating_avg
  FROM places
 WHERE gh6 IN ('9q8yyh','9q8yyj','9q8yyk','9q8yym','9q8yyn','9q8yyq','9q8yys','9q8yyt','9q8yyw')
   AND category = 'coffee';
```

For a 500 m radius in San Francisco (latitude ~37.8°), `choose_precision` returns 6 and those nine cells cover about 1.8 km × 2.9 km. For a 1 km radius it must drop to precision 5, and nine 4.9 km × 3.9 km cells cover ~170 km² to answer a ~3 km² question — in a dense city that is tens of thousands of candidates. A common fix is to stay at the finer precision and search more rings of neighbours (a 5 × 5 block of precision-6 cells for 1 km). This **fixed cell size** is geohash's main weakness: cells cannot adapt to density.

**Option 2: an in-memory quadtree (our choice).** A quadtree splits any cell holding more than a set number of places (say 100) into four, so downtown gets small cells and the ocean stays one big cell. Step 1 showed the entire tree fits in ~5–6 GB, so each search server can hold a full copy.

```python
from dataclasses import dataclass, field

LEAF_CAPACITY = 100
MIN_CELL_DEG = 1e-6          # stop splitting if many places share one spot


@dataclass
class QuadNode:
    south: float
    west: float
    north: float
    east: float
    points: list = field(default_factory=list)        # (lat, lon, place_id), leaves only
    children: list | None = None

    def insert(self, lat: float, lon: float, place_id: int) -> None:
        if self.children is not None:
            self._child_for(lat, lon).insert(lat, lon, place_id)
            return
        self.points.append((lat, lon, place_id))
        if len(self.points) > LEAF_CAPACITY and self.north - self.south > MIN_CELL_DEG:
            self._split()

    def _split(self) -> None:
        mid_lat, mid_lon = (self.south + self.north) / 2, (self.west + self.east) / 2
        self.children = [
            QuadNode(self.south, self.west, mid_lat, mid_lon),   # SW
            QuadNode(self.south, mid_lon, mid_lat, self.east),   # SE
            QuadNode(mid_lat, self.west, self.north, mid_lon),   # NW
            QuadNode(mid_lat, mid_lon, self.north, self.east),   # NE
        ]
        points, self.points = self.points, []
        for p in points:
            self._child_for(p[0], p[1]).insert(*p)

    def _child_for(self, lat: float, lon: float) -> "QuadNode":
        mid_lat, mid_lon = (self.south + self.north) / 2, (self.west + self.east) / 2
        return self.children[(2 if lat >= mid_lat else 0) + (1 if lon >= mid_lon else 0)]

    def query(self, s: float, w: float, n: float, e: float, out: list) -> list:
        if s > self.north or n < self.south or w > self.east or e < self.west:
            return out                                      # no overlap: prune subtree
        if self.children is None:
            out.extend(p for p in self.points if s <= p[0] <= n and w <= p[1] <= e)
        else:
            for child in self.children:
                child.query(s, w, n, e, out)
        return out
```

A search converts the radius into a bounding box (`dlat = r / 111.2`, `dlon = r / (111.2 × cos(lat))`, with `r` in km), collects the points inside it, drops those outside the circle by haversine distance, filters by category, and ranks. (The sketch stores `(lat, lon, place_id)`; the production entry also carries the small category code from Step 1, so a category filter discards candidates *before* any of them are hydrated from the place cache.) For "the 20 nearest, whatever the distance", the same tree supports a best-first search that visits nodes in order of their distance from the user.

**Ranking.** Pure distance is a good default. A blended score, for example `rating_weight × rating − distance_weight × distance_km`, is easy to add because the candidate set is small. Pagination uses a token that encodes the query and offset; because the data changes slowly, re-running the query for page 2 returns consistent results.

### Use case: User views a place's details

```text
GET /v1/places/4411
```

This is a classic read-heavy key lookup: [cache-aside](#cache-aside) in Redis or Memcached keyed by `place:{id}`, falling back to a [read replica](#master-slave-replication). Popular places stay hot in the cache; photos are served from object storage through a [CDN](#content-delivery-network). The rating summary (`rating_avg`, `review_count`) is [denormalized](#denormalization) onto the place row by the review system, so the page needs no aggregation at read time.

### Use case: Business owner adds or updates a place

```text
PUT /v1/places/4411
{"name": "Blue Door Coffee", "lat": 37.7790, "lon": -122.4188, "hours": {"mon": "07:00-18:00"}}
```

* The Place Service validates the change, geocodes the address if needed, computes `gh5`/`gh6`, writes the row to the primary, and invalidates `place:4411` in the cache.
* The change is captured as an event (change data capture from the database log, or an outbox row) and consumed by an **index builder**.
* For the quadtree, the builder applies small updates to an in-memory delta every minute or so (a move is a remove plus an insert), and rebuilds a fresh tree from a snapshot nightly to keep it balanced. Search servers swap in a new tree atomically.

This makes the index **eventually consistent** with the database — a new café may take a couple of minutes to appear in search — which the requirements allow ([eventual consistency](#eventual-consistency)).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Nearby places: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "User App", "x": 0, "y": 3 },
    { "id": "owner", "type": "client", "label": "Business Owner", "x": 0, "y": 6 },
    { "id": "cdn", "type": "cdn", "label": "CDN (photos)", "x": 1, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 4, "y": 2 },
    { "id": "idx", "type": "cache", "label": "Quadtree Replicas", "x": 6, "y": 1 },
    { "id": "cache", "type": "cache", "label": "Place Cache (Redis)", "x": 6, "y": 3 },
    { "id": "places", "type": "service", "label": "Place Service", "x": 4, "y": 5 },
    { "id": "primary", "type": "sql", "label": "Places Primary", "x": 6, "y": 6 },
    { "id": "replicas", "type": "sql", "label": "Read Replicas", "x": 8, "y": 4 },
    { "id": "cdc", "type": "stream", "label": "Change Stream (CDC)", "x": 8, "y": 7 },
    { "id": "builder", "type": "worker", "label": "Index Builder", "x": 9, "y": 2 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "photos" },
    { "from": "client", "to": "lb" },
    { "from": "owner", "to": "lb" },
    { "from": "lb", "to": "search" },
    { "from": "lb", "to": "places" },
    { "from": "search", "to": "idx" },
    { "from": "search", "to": "cache" },
    { "from": "places", "to": "cache" },
    { "from": "places", "to": "replicas", "label": "cache miss" },
    { "from": "places", "to": "primary", "label": "writes" },
    { "from": "primary", "to": "replicas" },
    { "from": "primary", "to": "cdc" },
    { "from": "cdc", "to": "builder" },
    { "from": "builder", "to": "idx", "label": "deltas, snapshots" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Load test, profile, and fix the bottleneck you actually see.

**1. Search read load (~17,400 per second at peak).** Because the index fits in memory, **replicate rather than shard**: every search server holds the whole quadtree, and we add servers behind the [load balancer](#load-balancer) as traffic grows ([horizontal scaling](#horizontal-scaling)). If one server handles, say, 5,000 searches per second, four cover the peak; run more for headroom and zone failures. Replicas are rebuilt from the snapshot on start-up, so a new server takes minutes, not hours, to join.

**2. When the index outgrows one machine.** If we add many more places or rich per-place filter data, [shard](#sharding) the index **by region** (continent or country). A query almost always falls inside one region; near a border it [scatters to the neighbouring shard](supp:scatter-gather) and merges. Sharding by `place_id` would be a mistake: every query would have to ask every shard.

**3. Hydrating results.** Each search returns ~20 ids that need names and ratings. Batch the lookups (one multi-get to the cache), and keep small summaries alongside ids in the tree if latency demands it. Cache entire responses for popular `(cell, category)` combinations with a short TTL — many users in the same neighbourhood ask the same question.

**4. Detail page reads (~35,000 per second at peak).** Cache-aside plus read replicas comfortably absorb this; the 200 GB dataset could even fit entirely in a Redis cluster. Watch for [hot keys](supp:cache-eviction-and-failures#failure-mode-4-hot-keys) (a famous restaurant going viral) and use local in-process caches for them.

**5. Dense areas.** Even with a quadtree, a 5 km search downtown can match thousands of places. Cap the candidate set, require pagination, and encourage category filters. For ranking that needs more than distance and rating (open now, price, text match), a search engine with geo queries (Elasticsearch's [geo-distance query](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-geo-distance-query) or PostGIS) is a reasonable alternative to a hand-built tree.

**6. Availability.** Searches never touch the primary database, so a primary failure only pauses edits. Run search replicas in multiple zones and regions ([availability patterns](#availability-patterns)); a stale index is far better than no index.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you add "open now" filtering?** Store opening hours per place in the summary and filter candidates at query time in the place's local time zone; it is cheap because the candidate set is small.
* **How would you support search by name ("pizza near me")?** Combine an inverted index on names and categories with a geo filter — exactly what search engines with geo support do ([storage engines and indexes](supp:storage-engines-and-indexes)).
* **Why not use geohash in Redis instead of a quadtree?** It works well and is simpler to operate; its fixed cell sizes just cost more candidates in dense areas. Redis's geospatial commands use geohash-based sorted-set scores under the hood.
* **What changes for moving objects such as delivery couriers?** Updates arrive every few seconds, so the structure must be write-friendly: in-memory cells with TTLs rather than a periodically rebuilt quadtree (see the [ride-hailing problem](supp:problems/ride-hailing)).
* **How do you handle the antimeridian and the poles?** Normalize longitudes, split bounding boxes that cross ±180°, and clamp latitudes; few places exist near the poles, but the code must not crash there.

### Common mistakes

* Querying two independent B-tree indexes on latitude and longitude and calling it a spatial index.
* Searching only the user's own geohash cell and missing places just across the boundary.
* Sharding the index by place id, forcing every query to hit every shard.
* Forgetting that a degree of longitude shrinks with latitude (roughly 111 km × cos(latitude)).
* Rebuilding the whole index synchronously on every edit, or demanding strong consistency the product does not need.

## Source(s) and further reading

* [Geospatial indexing](supp:geospatial-indexing)
* [Geohash](https://en.wikipedia.org/wiki/Geohash)
* [Quadtree](https://en.wikipedia.org/wiki/Quadtree)
* [Haversine formula](https://en.wikipedia.org/wiki/Haversine_formula)
* [PostGIS](https://postgis.net/)
* [Elasticsearch geo-distance query](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-geo-distance-query)
* [Yelp Engineering Blog](https://engineeringblog.yelp.com/) — linked from the primer
