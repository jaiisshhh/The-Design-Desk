# Geospatial Indexing: Geohash, Quadtrees and Friends

"Find restaurants within 2 km", "show drivers near me", "which delivery zone is this address in?" — proximity queries appear in many design questions (the primer links to how Uber scales its real-time market platform among its [company architectures](#company-architectures)). Ordinary indexes handle one-dimensional ranges well; location is two-dimensional. This lesson covers how to index it.

## Why a normal index is not enough

* Scanning every row and computing distances is `O(n)` per query.
* Separate B-tree indexes on latitude and longitude ([use good indices](#use-good-indices)) can each narrow one dimension, but the database must still intersect two large ranges — a whole horizontal band and a whole vertical band of the map.

The trick is to map 2-D positions onto **cells** whose ids can be indexed in one dimension while keeping nearby points in nearby cells.

## Distance on a sphere

For final filtering and sorting, use the great-circle (haversine) distance:

```python
from math import asin, cos, radians, sin, sqrt


def haversine_km(lat1, lon1, lat2, lon2):
    """Great-circle distance between two points, using a mean Earth radius of 6,371 km."""
    lat1, lon1, lat2, lon2 = map(radians, (lat1, lon1, lat2, lon2))
    a = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * asin(sqrt(a))
```

The usual pattern: **use an index to fetch candidates in nearby cells, then filter and sort them by exact distance.**

## Geohash

A geohash repeatedly halves the longitude and latitude ranges, interleaving one bit of each, and writes the result in base32. Longer strings mean smaller cells, and points that share a prefix are in the same cell.

Cell sizes below are the maximum, at the equator (width × height). The east–west width shrinks with the cosine of the latitude — at 60° N a cell is half as wide — while the height stays the same.

| Geohash length | Approximate cell size at the equator |
|---|---|
| 4 | 39 km × 19.5 km |
| 5 | 4.9 km × 4.9 km |
| 6 | 1.2 km × 0.61 km |
| 7 | 153 m × 153 m |
| 8 | 38 m × 19 m |

* Store the geohash as an indexed string; a prefix query (`LIKE 'gcpvj%'`) returns everything in a cell. Works in any database or [key-value store](#key-value-store); Redis's geospatial commands encode positions as geohash-based scores in a sorted set.
* **Edge problem**: two points a few metres apart can sit on either side of a cell boundary and share only a short prefix — or none at all if the boundary is the equator or the prime meridian. Always query the target cell **and its eight neighbours**, and choose a precision whose cells, in their shorter dimension, are at least as large as the search radius; otherwise the 3 × 3 block does not cover the whole circle. Neighbour calculation also needs care at the ±180° meridian and near the poles.
* Cells are fixed in size regardless of density: a downtown cell may hold thousands of businesses while a rural one holds none.

## Quadtrees

A quadtree starts with one square covering the whole map and **splits a square into four** whenever it contains more than a set number of points (say 100).

* Adapts to density: dense cities get deep, small cells; oceans stay as one large cell.
* Supports "k nearest" searches by exploring the nearest cells first.
* Usually built in memory and rebuilt or updated as data changes; suited to read-heavy data such as businesses, less to millions of constantly moving points.

## Other approaches

* **Google S2**: projects the sphere onto the six faces of a cube and orders cells along a Hilbert space-filling curve. Hierarchical cell ids map nearby areas to nearby id ranges; cells have fairly uniform area worldwide.
* **Uber H3**: a hierarchical grid of **hexagons** (plus 12 pentagons at every resolution, needed to tile a sphere). All six neighbours of a hexagon are the same distance from its centre, which simplifies smoothing, surge-pricing zones and movement analysis. Child cells only approximately cover their parent, unlike the exact nesting of geohash or S2 cells.
* **R-trees**: group nearby objects (including shapes such as polygons and routes) into nested bounding rectangles; used by PostGIS (through GiST indexes) and many spatial databases.

| Approach | Strengths | Weaknesses | Typical use |
|---|---|---|---|
| Geohash | Simple strings; works in any store | Fixed cell size; boundary effects | Nearby search in a KV store or SQL table |
| Quadtree | Adapts to density | Usually in-memory; rebuilds | Business search ("Yelp nearby") |
| S2 / H3 | Global, hierarchical, uniform cells | Library dependency | Ride-hailing, logistics, analytics |
| R-tree | Arbitrary shapes, overlap queries | Heavier updates | GIS, polygons, geofencing |

## Moving objects: drivers and couriers

Moving points change the problem from read-heavy to **write-heavy**.

* Estimate the write rate. Assuming (for illustration) 1 million active drivers each sending a location every 4 seconds: 1,000,000 / 4 = 250,000 updates per second.
* Keep current locations in an **in-memory** index (cell → set of drivers) with a short TTL so silent drivers disappear; persist the location history separately and asynchronously.
* [Shard](#sharding) by geographic region (city or cell) so most queries touch one shard; queries near region borders [scatter](supp:scatter-gather) to the neighbouring shards.
* Push updates to riders over a [persistent connection](supp:real-time-communication).

## Source(s) and further reading

* [Geohash](https://en.wikipedia.org/wiki/Geohash)
* [Quadtree](https://en.wikipedia.org/wiki/Quadtree)
* [S2 Geometry](https://s2geometry.io/)
* [H3: hexagonal hierarchical geospatial indexing system](https://h3geo.org/)
* [R-tree](https://en.wikipedia.org/wiki/R-tree)
* [How Uber scales their real-time market platform](http://highscalability.com/blog/2015/9/14/how-uber-scales-their-real-time-market-platform.html) — linked from the primer
