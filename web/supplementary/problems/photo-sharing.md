# Design a Photo Sharing Service (Instagram)

*People take a photo on their phone, add a caption and share it. Their followers see it in a feed seconds later, like it and comment on it, and a separate "story" disappears after a day. The feed itself is close to the primer's [Twitter timeline](primer:solutions/system_design/twitter/README.md), so this problem only summarises fan-out and links there. It concentrates on what photos add: getting large files off flaky mobile connections, turning each upload into several safe, resized renditions, delivering hundreds of gigabits per second of images through a CDN, counting likes on viral posts, and expiring stories on time.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** uploads a photo with a caption; an interrupted upload resumes instead of starting again
* **Service** processes each photo into resized renditions, strips private metadata (EXIF) and serves the images through a CDN
* **User** views a home feed of recent posts from the accounts they follow
* **User** likes and comments on a post and sees its like and comment counts
* **User** posts a story that disappears after 24 hours, and sees a tray of followed accounts with active stories
* **User** browses an explore page of popular posts from accounts they do not follow
* **Service** is highly available, and a photo that was acknowledged is never lost

#### Out of scope

* Video and reels (transcoding is covered by [the video streaming design](supp:problems/video-streaming))
* Direct messages (see [the chat system](supp:problems/chat-system))
* Search, ads, and the details of content moderation (we only leave a hook for it)
* Managing the follow graph itself (we read follower lists from a graph service)

### Constraints and assumptions

#### State assumptions

All numbers are assumptions for this exercise, not figures about any real service.

* 500 million daily active users (DAU)
* 100 million new posts per day, one photo each on average
* Average original upload: **2 MB** (the client has already resized to at most 2,048 px and compressed)
* Renditions per photo: a 150 px square thumbnail plus widths 320, 640 and 1,080 px, about **400 KB** in total
* Each DAU views 100 photos per day; the average image delivered is 200 KB
* Each DAU opens the feed 10 times per day (one page of 20 posts each; about half of the loaded posts are scrolled into view)
* Each DAU likes 10 posts and writes 1 comment per day
* 200 million stories per day, about 300 KB each after processing
* A post author has 200 followers on average; post metadata is about 1 KB
* Peak traffic is 2× the daily average

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Uploads: 100 million / 86,400 s ≈ **1,160 photos per second**, ~2,300 per second at peak
    * Ingest bandwidth: 1,160 × 2 MB ≈ 2.3 GB/s ≈ **19 Gbit/s** on average
* Photo storage per day: originals 100 million × 2 MB = 200 TB; renditions 100 million × 400 KB = 40 TB; **240 TB per day**
    * Per year: 240 TB × 365 ≈ **88 PB** before redundancy. Storage cost, not request rate, dominates the bill.
* Post metadata: 100 million × 1 KB = 100 GB per day ≈ 37 TB per year
* Image views: 500 million × 100 = 50 billion per day ≈ **579,000 images per second**
    * Egress: 579,000 × 200 KB ≈ 116 GB/s ≈ **930 Gbit/s** on average, ~1.9 Tbit/s at peak. Only a CDN can serve this.
* Feed requests: 500 million × 10 = 5 billion per day ≈ **58,000 per second**, ~116,000 at peak
* Feed fan-out on write: 100 million posts × 200 followers = 20 billion inserts per day ≈ **231,000 per second**
* Likes: 5 billion per day ≈ 58,000 per second; comments: 500 million per day ≈ 5,800 per second
* Stories: 200 million per day ≈ 2,300 per second; 200 million × 300 KB = 60 TB, all of which expires within a day, so the live set stays at 60–120 TB, depending on how promptly expired objects are deleted

Handy conversion guide: 86,400 seconds per day; 1 billion requests per day ≈ 11,600 requests per second.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Photo sharing: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile App", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN", "x": 1, "y": 0 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "photos", "type": "object-store", "label": "Photo Store", "x": 3, "y": 0 },
    { "id": "post", "type": "service", "label": "Post Service", "x": 3, "y": 3 },
    { "id": "feed", "type": "service", "label": "Feed Service", "x": 3, "y": 2 },
    { "id": "upload", "type": "service", "label": "Upload Service", "x": 3, "y": 5 },
    { "id": "meta", "type": "sql", "label": "Post Metadata DB", "x": 5, "y": 3 },
    { "id": "feedcache", "type": "cache", "label": "Feed Cache", "x": 5, "y": 1 },
    { "id": "queue", "type": "queue", "label": "Processing Queue", "x": 5, "y": 5 },
    { "id": "workers", "type": "worker", "label": "Image Workers", "x": 7, "y": 5 },
    { "id": "fanout", "type": "worker", "label": "Fan-out Workers", "x": 7, "y": 2 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "images" },
    { "from": "cdn", "to": "photos", "label": "origin pull" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "upload", "label": "chunks" },
    { "from": "lb", "to": "post" },
    { "from": "lb", "to": "feed" },
    { "from": "upload", "to": "photos", "label": "raw original" },
    { "from": "upload", "to": "queue", "label": "uploaded" },
    { "from": "queue", "to": "workers" },
    { "from": "workers", "to": "photos", "label": "renditions" },
    { "from": "post", "to": "meta" },
    { "from": "meta", "to": "fanout", "label": "post published" },
    { "from": "fanout", "to": "feedcache", "label": "push ids" },
    { "from": "feed", "to": "feedcache" }
  ]
}
```

* The **Upload Service** runs a resumable upload session. The bytes land in the **Photo Store** (object storage) under a raw prefix, never in a database ([metadata in a database, bytes in the object store](supp:blob-and-object-storage#design-pattern-metadata-in-a-database-bytes-in-the-object-store)).
* An "uploaded" message goes onto the **Processing Queue**. **Image Workers** validate the file, strip metadata, write the renditions back to the Photo Store and mark the media ready.
* The **Post Service** stores the caption and media references in the **Post Metadata DB**. When a post's `status` becomes `published` (not when the row is first inserted), **fan-out workers** push the post id into followers' feeds in the **Feed Cache**.
* Clients download every image from the **CDN**, which pulls from the Photo Store on a miss.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User uploads a photo

A 2 MB photo is small next to a video. Still, a phone on a train loses its connection often, and restarting from zero on every drop wastes the user's data and battery. The client therefore uploads in two steps: first the **media**, then the **post** that references it.

```text
POST /v1/uploads                      Idempotency-Key: 7d1e…   (client-generated)
{"content_type": "image/jpeg", "size_bytes": 2097152, "sha256": "ab34…"}
→ 201 {"media_id": "m_9QxT", "upload_url": "/v1/uploads/m_9QxT", "chunk_size": 524288}

PUT  /v1/uploads/m_9QxT   Content-Range: bytes 0-524287/2097152     (one chunk)
HEAD /v1/uploads/m_9QxT   → Upload-Offset: 1048576                  (after a drop: where to resume)
PUT  /v1/uploads/m_9QxT   Content-Range: bytes 1048576-1572863/2097152
...
POST /v1/posts            Idempotency-Key: 2c90…
{"media_ids": ["m_9QxT"], "caption": "Sunrise over the bay"}
→ 202 {"post_id": 7204118823, "status": "processing"}
```

* **Resumability.** The server records the last byte it durably stored. After a drop, the client asks for the offset and continues from there. This is the idea behind the open tus protocol and behind multipart uploads in object stores. The Upload Service can stage the chunks itself and write the assembled object when the last one arrives, or use a store whose resumable API accepts small chunks (Google Cloud Storage resumable uploads take multiples of 256 KiB). S3 multipart parts must be at least 5 MiB except the last, so for a 2 MB photo multipart only helps if the Upload Service buffers the chunks. Pre-signed part URLs, which let the bytes skip our servers entirely, suit large files such as videos ([upload and download directly](supp:blob-and-object-storage#upload-and-download-directly)).
* **Integrity.** On the last chunk the service checks the size and the SHA-256 the client declared, then emits the "uploaded" event.
* **Idempotency keys** make retries safe. If the response to `POST /v1/posts` is lost, the retry returns the same `post_id` instead of publishing the photo twice.
* **Abandoned sessions** are cleaned up after a day by a sweeper or an object-store lifecycle rule, so half-finished uploads do not accumulate storage costs.
* The post is accepted right away but shown to followers only when all its media are `ready`. The author's app shows its local copy immediately, so the delay is invisible.

```sql
CREATE TABLE media (
    media_id     BIGINT       PRIMARY KEY,    -- time-ordered id, embeds the owner's partition
    owner_id     BIGINT       NOT NULL,
    status       VARCHAR(12)  NOT NULL,       -- uploading | processing | ready | rejected
    raw_key      VARCHAR(255) NOT NULL,       -- raw/2026/12/15/m_9QxT
    sha256       CHAR(64)     NOT NULL,
    width        INT,                         -- after applying EXIF orientation
    height       INT,
    renditions   JSONB,                       -- [{"name": "w640", "w": 640, "h": 800, "key": "..."}]
    created_at   TIMESTAMP    NOT NULL
);

CREATE TABLE posts (
    post_id      BIGINT       PRIMARY KEY,
    author_id    BIGINT       NOT NULL,
    caption      VARCHAR(2200),
    media_ids    BIGINT[]     NOT NULL,
    status       VARCHAR(12)  NOT NULL,       -- processing | published | deleted
    created_at   TIMESTAMP    NOT NULL
);
CREATE INDEX idx_posts_author ON posts (author_id, post_id DESC);
```

Both tables are sharded by the owner's user id, and the ids embed the partition, exactly as in the [worked example of sharding a photo app's posts](supp:topics/partitioning-in-depth#worked-example-sharding-a-photo-sharing-apps-posts).

### Use case: Service processes the photo

Each image worker takes an "uploaded" message and does the following:

1. **Validates** the file by decoding it, not by trusting the extension. It rejects formats it does not support and images whose declared pixel count is absurd (a small file can decode to gigabytes of pixels, a "decompression bomb").
2. **Applies the EXIF orientation** (a phone stores a portrait photo sideways plus a tag saying "rotate 90°"), then **strips the metadata**. EXIF can hold GPS coordinates, the capture time and the camera serial number, and publishing those would reveal where someone lives. Stripping happens on the server even if the app already did it, because other clients and the web can upload too.
3. **Converts** to a standard colour space (sRGB) and **encodes** each rendition. Each rendition is written to a deterministic key such as `p/{media_id}/w640.jpg`, so a retried job overwrites the same objects instead of creating new ones.
4. Records the renditions and sets `status = 'ready'` in the same update. The Post Service publishes the post once all its media are ready.
5. Optionally computes a perceptual hash, a hook for the moderation and duplicate-detection pipelines.

```python
SWAPS_AXES = {5, 6, 7, 8}          # EXIF orientations that include a 90° or 270° rotation


def display_size(width: int, height: int, orientation: int = 1) -> tuple[int, int]:
    """Size of the image as the viewer should see it."""
    return (height, width) if orientation in SWAPS_AXES else (width, height)


def plan_renditions(width: int, height: int, widths=(320, 640, 1080)):
    """Return (name, w, h) for each rendition: never upscale, keep the aspect ratio,
    and skip sizes that would duplicate a smaller one."""
    side = min(150, width, height)
    plans = [("sq150", side, side)]                    # centre-cropped square for grids
    seen = set()
    for target in widths:
        w = min(target, width)
        h = round(height * w / width)
        if (w, h) not in seen:
            seen.add((w, h))
            plans.append((f"w{target}", w, h))
    return plans


if __name__ == "__main__":
    w, h = display_size(4032, 3024, orientation=6)     # portrait photo stored sideways
    assert (w, h) == (3024, 4032)
    assert plan_renditions(w, h) == [
        ("sq150", 150, 150), ("w320", 320, 427), ("w640", 640, 853), ("w1080", 1080, 1440)]
    # A small image is never enlarged; the 1080 rendition would equal the 640 one.
    assert plan_renditions(500, 400) == [("sq150", 150, 150), ("w320", 320, 256), ("w640", 500, 400)]
```

The API returns every rendition's URL with its width, and the client picks the smallest one that fills the screen. Rendition URLs are **immutable**: an edit (a new filter, a crop) produces a new media version and new keys. The CDN can then cache with a long `Cache-Control: max-age` and never needs invalidating for edits ([cache keys and headers](supp:topics/cdn-in-depth#what-gets-cached-cache-keys-and-headers)).

**Eager or lazy renditions?** We generate the four common sizes eagerly, because almost every photo is viewed in them. A new size or format (say AVIF for newer phones) can instead be produced **lazily** by a resizing service behind the CDN, on the first request, and then cached. The service derives it from the largest stored rendition (or from the original, kept in an infrequent-access class that still reads instantly), never from an archived copy that would need a restore. That avoids re-processing billions of old photos, but the first viewer of each image pays the resize latency.

### Use case: User views the home feed

The mechanics follow the primer's [Twitter timeline](primer:solutions/system_design/twitter/README.md), so here is only what changes:

* **Hybrid push/pull.** For ordinary authors, fan-out workers push `post_id` into each follower's feed list (a capped list of ~500 ids in the Feed Cache). Authors above a follower threshold (say 100,000) are **not** fanned out. Their recent posts are pulled at read time and merged in. Followers who have not opened the app for weeks are skipped, and their feed is rebuilt when they return.
* **Hydration.** The feed list holds only ids. The Feed Service multi-gets post metadata and counters from caches, drops posts that were deleted or have become invisible to the viewer (a private account, a block), and returns rendition URLs, not image bytes.
* **Pagination** uses the last `post_id` as the cursor. Ids are time-ordered, so "older than this id" is stable while new posts arrive. A ranked feed needs a different cursor (see [the ranked news feed](supp:problems/news-feed)).

### Use case: User likes and comments on a post

Likes are tiny writes, but they concentrate on viral posts.

```sql
-- Likes store: wide-column (CQL); change stream (CDC) on likes_by_user and comments
CREATE TABLE likes_by_user (user_id bigint, post_id bigint, created_at timestamp,   -- "did I like this?"
                            PRIMARY KEY (user_id, post_id));
CREATE TABLE likes_by_post (post_id bigint, user_id bigint, created_at timestamp,   -- "who liked this?"
                            PRIMARY KEY (post_id, user_id));
CREATE TABLE comments (post_id bigint, comment_id bigint, author_id bigint, body text,
                       PRIMARY KEY (post_id, comment_id)) WITH CLUSTERING ORDER BY (comment_id DESC);
```

```sql
-- Posts DB, sharded like posts; written only by the counter aggregator
CREATE TABLE post_counters (
    post_id        BIGINT  PRIMARY KEY,
    like_count     BIGINT  NOT NULL DEFAULT 0,
    comment_count  BIGINT  NOT NULL DEFAULT 0
);
```

* **Idempotent likes.** `PUT /v1/posts/{id}/like` does the conditional insert (`INSERT … IF NOT EXISTS`) on `likes_by_user`, partitioned by the liker, so there is no hot partition. It then writes `likes_by_post` unconditionally; repeating that write is harmless. A double tap or a retry fails the condition and cannot like twice. Unliking is symmetric: `DELETE … IF EXISTS` on `likes_by_user`, then an unconditional delete from `likes_by_post`. The conditional write is a Paxos lightweight transaction, so putting it on the post-partitioned table would make every viral post a hot spot.
* **Counters are derived, not incremented inline.** A viral post can draw thousands of likes per second, and `UPDATE post_counters SET like_count = like_count + 1` on one row would serialise on that row's lock. The `+1`/`−1` deltas come from the likes store's change stream (CDC on `likes_by_user`, or a transactional outbox), not from a second write by the app, which would be a dual write that can succeed on one side and fail on the other. Only a conditional write that succeeded produces a change there, so retries add nothing. The deltas, and those for comments, go to a log partitioned by `post_id`. A **counter aggregator** sums the deltas per post and writes each post's totals to `post_counters` about once a second. Very hot posts can also use a salted counter split over several rows. The [Reddit design's voting section](supp:problems/social-news-site#use-case-user-votes-on-a-post-or-comment) covers this pattern in depth.
* Counts are shown rounded ("12.4K"), so lagging a second or two behind is fine.
* Comments page by `comment_id` (time-ordered) within the post's partition.

### Use case: User posts a story that expires after 24 hours

Stories are written like posts (same upload and processing path) but stored separately, with a hard expiry:

```text
stories            (author_id, story_id) → media_id, created_at, expires_at   TTL 24 h (+ grace)
active:{author_id} → sorted set of story_id scored by expires_at              Redis, TTL = last expiry
story_seen:{viewer_id} → set of story_id                                      TTL 24 h
story_views        (story_id, viewer_id) → viewed_at                          TTL 48 h, for the author's viewer list
```

* **Expiry is enforced on read.** Every read filters `expires_at > now`. Deleting is a separate cleanup job. Some TTL mechanisms (DynamoDB TTL, object-store lifecycle rules) delete hours or days late and still return the expired items until then. Filtering on `expires_at` keeps correctness independent of the store. Story image URLs are **signed** with an expiry equal to the story's own, so a CDN copy stops being reachable on time.
* **The tray is built with a pull.** A viewer follows ~200 accounts, so the tray service multi-gets their `active:{author}` sets, which is one batched round trip per cache shard. Authors with unseen stories come first.

```python
def build_story_tray(followees, active, seen, now):
    """followees: author ids ordered by closeness; active: author -> [(story_id, expires_at)];
    seen: story ids the viewer has watched. Unexpired only; authors with unseen stories first."""
    tray = []
    for rank, author in enumerate(followees):
        live = [sid for sid, expires_at in active.get(author, []) if expires_at > now]
        if live:
            all_seen = all(sid in seen for sid in live)
            tray.append((all_seen, rank, author, live))
    tray.sort()
    return [(author, live) for _, _, author, live in tray]


if __name__ == "__main__":
    active = {"ana": [("s1", 100)], "bo": [("s2", 50)], "cy": [("s3", 200), ("s4", 300)]}
    tray = build_story_tray(["ana", "bo", "cy"], active, seen={"s1"}, now=60)
    assert tray == [("cy", ["s3", "s4"]), ("ana", ["s1"])]     # bo expired; ana fully seen
```

### Use case: User browses the explore page

At a high level, explore is a recommendation problem kept off the request path. Stream jobs track engagement on recent public posts (likes, comments and saves per hour). Batch jobs build candidate pools per topic or interest cluster. At request time a light ranker orders a few hundred candidates by the viewer's interests and filters out accounts they already follow, blocked accounts and posts they have already seen. The candidate pools are cached, because many viewers share them. The ranking stages are the same as in [the ranked news feed](supp:problems/news-feed).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Photo sharing: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile App", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN + Origin Shield", "x": 1, "y": 0 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "photos", "type": "object-store", "label": "Photo Store (tiered)", "x": 3, "y": 0 },
    { "id": "app", "type": "service", "label": "App API (posts, feed)", "x": 3, "y": 3 },
    { "id": "upload", "type": "service", "label": "Upload Service", "x": 3, "y": 6 },
    { "id": "feedcache", "type": "cache", "label": "Feed Cache", "x": 5, "y": 0 },
    { "id": "stories", "type": "nosql", "label": "Story Store (TTL)", "x": 5, "y": 2 },
    { "id": "likes", "type": "nosql", "label": "Likes Store", "x": 5, "y": 3 },
    { "id": "meta", "type": "sql", "label": "Posts DB (sharded)", "x": 5, "y": 4 },
    { "id": "queue", "type": "queue", "label": "Processing Queue", "x": 5, "y": 6 },
    { "id": "workers", "type": "worker", "label": "Image Workers", "x": 7, "y": 6 },
    { "id": "fanout", "type": "worker", "label": "Fan-out Workers", "x": 7, "y": 1 },
    { "id": "counters", "type": "worker", "label": "Counter Aggregators", "x": 7, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "images" },
    { "from": "cdn", "to": "photos", "label": "origin pull" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "app" },
    { "from": "lb", "to": "upload", "label": "chunks" },
    { "from": "upload", "to": "photos", "label": "raw original" },
    { "from": "upload", "to": "queue" },
    { "from": "queue", "to": "workers" },
    { "from": "workers", "to": "photos", "label": "renditions" },
    { "from": "app", "to": "feedcache", "label": "read feed" },
    { "from": "app", "to": "stories" },
    { "from": "app", "to": "likes", "label": "like, comment" },
    { "from": "app", "to": "meta" },
    { "from": "meta", "to": "fanout", "label": "published (CDC)" },
    { "from": "fanout", "to": "feedcache", "label": "push ids" },
    { "from": "likes", "to": "counters", "label": "deltas (CDC)" },
    { "from": "counters", "to": "meta", "label": "batched totals" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Find the bottleneck, address it, repeat. The main ones:

**1. Image egress (~930 Gbit/s).** Serve every image from a [CDN](supp:topics/cdn-in-depth). Immutable, versioned URLs allow very long cache lifetimes, and an **origin shield** collapses misses from many edge locations into one origin request per object ([origin shield](supp:topics/cdn-in-depth#origin-shield-and-tiered-caching)). Popularity is heavily skewed toward new photos and big accounts, so the hit ratio is high. Even so, at this volume every percentage point of misses is a large load on the origin ([a worked hit-ratio example](supp:topics/cdn-in-depth#a-worked-hit-ratio-and-egress-example)). Images from private accounts use short-lived signed URLs. The edge validates the signature, but the signature is left out of the cache key, so the cached copy is still shared.

**2. Storage cost (~88 PB per year).** Use [object storage](supp:blob-and-object-storage) with erasure coding rather than full replicas. Move originals to an infrequent-access class after a few weeks (instant reads, cheaper storage, a per-GB retrieval fee). Lazily generated formats are derived from the largest stored rendition, or from IA originals, never from an archive tier that needs a restore ([storage classes and lifecycle](supp:blob-and-object-storage#storage-classes-and-lifecycle)). Billions of small files are a metadata problem as well as a bytes problem. Facebook's Haystack paper describes packing many photos into large volume files so that reading a photo needs one disk seek, not several file-system lookups ([many small files](supp:blob-and-object-storage#many-small-files)).

**3. Processing bursts.** Upload peaks (holidays, big events) are absorbed by the queue ([message queues](#message-queues)). Workers scale on queue depth. Each job is idempotent (deterministic keys), so a crashed worker's message is simply redelivered. Two priorities keep the experience snappy: the thumbnail and 640 px rendition first, the rest after.

**4. Metadata and hot reads.** Shard posts, media and comments by owner id behind a directory of logical partitions ([partitioning in depth](supp:topics/partitioning-in-depth)). Popular posts are a read hot spot, served by a [distributed cache](supp:topics/distributed-caching) in front of the shards. Request coalescing protects a hot key from a stampede when its cache entry expires ([cache stampede](supp:cache-eviction-and-failures#failure-mode-1-cache-stampede-thundering-herd)).

**5. Fan-out.** 231,000 feed inserts per second, plus millions of followers for some accounts, is the Twitter problem. The hybrid push/pull and skipping inactive users keep it bounded. Fan-out reads the change log and fires when a post's `status` changes to `published`, not when the row is inserted (it is still `processing` then). A post that was published is therefore always fanned out, even if a worker crashes ([transactional outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)).

**6. Counters.** The Likes Store's change stream feeds the counter aggregators, and batched aggregation turns 58,000 likes per second into at most one write per active post per second. The trade-off is counts that lag a second or two.

**7. Multiple regions.** Upload to the nearest region and replicate photos asynchronously. Until replication finishes, the CDN can fall back to the source region's origin. Post metadata has a home region per user ([multi-region and disaster recovery](supp:multi-region-and-disaster-recovery)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How do you delete a photo?** Mark the post deleted (reads stop at once), purge the rendition URLs from the CDN, then delete the objects asynchronously. URLs that are hard to guess limit exposure in the meantime.
* **What if the same photo is uploaded twice?** The client's idempotency key catches retries. Deduplicating different users' identical bytes by hash saves little and complicates deletion, so most designs skip it.
* **How would you add a new image format?** Generate it lazily at the CDN for old photos, from the 1,080 px rendition or the infrequent-access original, and eagerly for new uploads once enough clients support it.
* **How do you keep EXIF that users want, such as the capture date?** Copy the chosen fields into the post's metadata before stripping. Never serve them inside the image file.
* **How do story highlights work?** The author pins a story. That copies its record into a permanent table before expiry, so the TTL no longer applies.
* **What about carousels with several photos?** The post references a list of media ids and is published when all of them are ready. The upload sessions run in parallel.

### Common mistakes

* Streaming uploads through application servers, or storing image bytes in the database.
* Restarting failed mobile uploads from zero, or creating duplicate posts on retry.
* Serving originals to every client instead of resized renditions picked by screen width.
* Leaking GPS coordinates by forgetting to strip EXIF (or rotating images wrongly after stripping it).
* Incrementing a like counter row inline on every like.
* Relying on a TTL or lifecycle job to hide expired stories instead of filtering on read.

## Source(s) and further reading

* [Design the Twitter timeline and search (primer)](primer:solutions/system_design/twitter/README.md), for fan-out
* [Finding a needle in Haystack: Facebook's photo storage](https://www.usenix.org/legacy/event/osdi10/tech/full_papers/Beaver.pdf) — linked from the primer
* [Instagram architecture: 14 million users, terabytes of photos](http://highscalability.com/blog/2011/12/6/instagram-architecture-14-million-users-terabytes-of-photos.html) — linked from the primer
* [tus resumable upload protocol](https://tus.io/protocols/resumable-upload)
* [Amazon S3: uploading objects using multipart upload](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html)
* [Exif (Wikipedia)](https://en.wikipedia.org/wiki/Exif), including its privacy concerns
* [Blob and object storage](supp:blob-and-object-storage) and [CDN in depth](supp:topics/cdn-in-depth)
