# Design a Video Streaming Platform (YouTube / Netflix)

*A video platform has two very different halves. The upload side accepts large files from creators and turns each one into many encoded versions, which is a batch-processing problem measured in CPU-hours. The playback side serves those versions to millions of simultaneous viewers on every kind of network, which is a bandwidth problem measured in terabits per second. The design hinges on doing the expensive work once at upload time, cutting video into small cacheable segments, and letting a content delivery network and an adaptive player do the rest.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Creator** uploads a video file (large; the upload must survive flaky connections)
* **Service** transcodes each upload into several resolutions and bitrates and packages it for streaming
* **Viewer** plays a video: playback starts quickly and quality adapts to the network
* **Viewer** seeks to any point in the video
* **Viewer** sees video metadata (title, description, view count)
* **Service** has high availability; playback works well worldwide

#### Out of scope

* Recommendations, search, comments and subscriptions
* Live streaming
* Ads, monetization and the details of DRM licence servers
* Copyright detection (we leave a hook for it in the pipeline)

### Constraints and assumptions

#### State assumptions

* 200 million daily active viewers, each starting 5 videos per day
* Average watch time per view: 6 minutes
* Average delivered bitrate: 3 Mbps (a mix of phone and TV playback)
* 500,000 new uploads per day, average length 6 minutes, average source file 500 MB
* The full set of encoded renditions takes roughly as much space as the source (~500 MB per video for one codec)
* Peak traffic is 2× the daily average
* Extremely read-heavy: about 2,000 views per day for every new upload (1 billion views vs 500,000 uploads)

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Views: 200 million × 5 = **1 billion views per day**
    * 1 billion / 86,400 s ≈ **11,600 playback starts per second**, ~23,000 at peak
* Concurrent streams: 1 billion views × 360 s = 3.6 × 10¹¹ watch-seconds per day
    * 3.6 × 10¹¹ / 86,400 s ≈ **4.2 million concurrent streams** on average, ~8.3 million at peak
* Egress bandwidth: 4.2 million × 3 Mbps ≈ **12.5 Tbps** on average, ~25 Tbps at peak
    * Per day: 3.6 × 10¹¹ s × 3 × 10⁶ bit/s = 1.08 × 10¹⁸ bits ≈ **135 PB per day**
* Segment requests (4-second segments): 4.2 million streams / 4 s ≈ **1 million segment requests per second** on average, ~2 million at peak
* Uploads: 500,000 / 86,400 s ≈ 6 uploads per second
    * Ingest: 500,000 × 500 MB = **250 TB per day** ≈ 2.9 GB/s ≈ 23 Gbps
* Storage: 250 TB of sources + 250 TB of renditions = **500 TB per day**
    * 500 TB × 365 ≈ **180 PB per year**, before replication
* Transcoding: 500,000 × 6 minutes = 3 million minutes of video per day. Assuming the full ladder costs ~10 CPU-minutes per minute of video, that is 30 million CPU-minutes per day; 30 million / 1,440 minutes per day ≈ **21,000 CPU cores** busy around the clock
* Metadata is tiny by comparison: 500,000 videos × ~1 KB ≈ 0.5 GB per day

The numbers dictate the design: daily egress (135 PB) is more than 500 times the daily upload volume (250 TB) and must be served by a CDN, not our data centers.

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 billion per day ≈ 11,600 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Video streaming: high-level design",
  "nodes": [
    { "id": "creator", "type": "client", "label": "Creator", "x": 0, "y": 1 },
    { "id": "upload", "type": "service", "label": "Upload Service", "x": 2, "y": 1 },
    { "id": "raw", "type": "object-store", "label": "Raw Uploads", "x": 4, "y": 1 },
    { "id": "queue", "type": "queue", "label": "Transcode Queue", "x": 6, "y": 1 },
    { "id": "workers", "type": "worker", "label": "Transcode Workers", "x": 8, "y": 1 },
    { "id": "segs", "type": "object-store", "label": "Segments & Manifests", "x": 8, "y": 4 },
    { "id": "viewer", "type": "client", "label": "Viewer", "x": 0, "y": 6 },
    { "id": "api", "type": "service", "label": "Video API", "x": 2, "y": 4 },
    { "id": "db", "type": "sql", "label": "Video Metadata DB", "x": 4, "y": 4 },
    { "id": "cdn", "type": "cdn", "label": "CDN", "x": 5, "y": 6 }
  ],
  "edges": [
    { "from": "creator", "to": "upload", "label": "start upload" },
    { "from": "upload", "to": "raw", "label": "parts" },
    { "from": "raw", "to": "queue", "label": "upload done" },
    { "from": "queue", "to": "workers" },
    { "from": "workers", "to": "segs", "label": "HLS / DASH" },
    { "from": "workers", "to": "db", "label": "status ready" },
    { "from": "viewer", "to": "api", "label": "metadata" },
    { "from": "api", "to": "db" },
    { "from": "viewer", "to": "cdn", "label": "segments" },
    { "from": "cdn", "to": "segs", "label": "cache miss" }
  ]
}
```

* The **creator** asks the **Upload Service** for an upload session and sends the file in parts straight to the **raw uploads** bucket.
* When the upload completes, a message on the **transcode queue** starts the pipeline. **Transcode workers** produce the renditions, cut them into segments, write segments and manifests to the **segment store**, and mark the video `ready` in the **metadata DB**.
* The **viewer** fetches metadata and a manifest URL from the **Video API**, then downloads segments from the **CDN**, which pulls from the segment store on a cache miss.

This is the primer's "metadata in a database, bytes in an object store" pattern ([object storage](supp:blob-and-object-storage#design-pattern-metadata-in-a-database-bytes-in-the-object-store)) taken to its extreme.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Creator uploads a video

A 500 MB upload over a phone connection will be interrupted. We use a **resumable multipart upload** with pre-signed URLs, so bytes go directly to object storage instead of through our servers ([upload and download directly](supp:blob-and-object-storage#upload-and-download-directly)):

```text
POST /v1/uploads
{"filename": "trip.mp4", "size_bytes": 524288000, "content_type": "video/mp4"}

201 Created
{"video_id": "v8Kq2mZ", "upload_id": "u-91", "part_size": 8388608,
 "part_urls": ["https://raw.example-bucket/...part=1&sig=...", "..."]}

PUT <part_url>            # 62 parts of 8 MiB + one of 4 MiB; each retried independently
POST /v1/uploads/u-91/complete
{"parts": [{"n": 1, "etag": "9b2c..."}, {"n": 2, "etag": "e01f..."}]}
```

524,288,000 bytes (500 MiB) / 8,388,608 bytes per part = 62.5, so 63 parts, the last one half-size. If the connection drops, the client asks which parts arrived and resends only the missing ones. On `complete`, the service verifies the parts, sets `status = 'processing'` and enqueues a transcode job (equivalently, the bucket's "object created" notification can trigger it, as the diagrams show).

```sql
CREATE TABLE videos (
    video_id       VARCHAR(16)  PRIMARY KEY,
    owner_id       BIGINT       NOT NULL,
    title          VARCHAR(200) NOT NULL,
    description    TEXT,
    status         VARCHAR(16)  NOT NULL,  -- uploading | processing | ready | failed | blocked
    duration_s     INT,
    source_path    VARCHAR(255),
    manifest_path  VARCHAR(255),           -- media/{video_id}/master.m3u8
    view_count     BIGINT       NOT NULL DEFAULT 0,
    created_at     TIMESTAMP    NOT NULL
);
CREATE INDEX idx_videos_owner ON videos (owner_id, created_at);

CREATE TABLE renditions (
    video_id     VARCHAR(16)  NOT NULL REFERENCES videos(video_id),
    name         VARCHAR(8)   NOT NULL,   -- 360p, 720p, ...
    codec        VARCHAR(16)  NOT NULL,   -- h264, vp9, av1
    width        INT          NOT NULL,
    height       INT          NOT NULL,
    bitrate_bps  INT          NOT NULL,
    playlist     VARCHAR(255) NOT NULL,   -- media/{video_id}/720p/index.m3u8
    PRIMARY KEY (video_id, name, codec)
);
```

### Use case: Service transcodes the video

Encoding a 6-minute video into five resolutions on one machine could take a long time. Instead the pipeline is a **DAG of small, idempotent tasks** that run in parallel ([processing pipeline for media](supp:blob-and-object-storage#processing-pipeline-for-media), [task queues](#task-queues)):

1. **Inspect and validate**: read container, codecs, duration and resolution (for example with `ffprobe`); reject corrupt files early. Hook in content checks here.
2. **Split** the source into chunks of about 60 seconds. Making the chunk length a multiple of the segment length means chunk edges are also segment edges.
3. **Encode** every chunk into every rendition of the **bitrate ladder**, in parallel, forcing a keyframe every 4 seconds.
4. **Package** each rendition into streaming segments (about 4 seconds each) with keyframes aligned across renditions, so the player can switch quality at any segment boundary, and write **HLS** playlists and/or a **DASH** manifest.
5. **Finish**: generate thumbnails, write rendition rows, set `status = 'ready'`.

An illustrative ladder (real services tune it per title and per codec):

| Rendition | Resolution | Video bitrate |
|---|---|---|
| 240p | 426×240 | 0.4 Mbps |
| 360p | 640×360 | 0.8 Mbps |
| 480p | 854×480 | 1.4 Mbps |
| 720p | 1280×720 | 2.8 Mbps |
| 1080p | 1920×1080 | 5 Mbps |

Sum: 10.4 Mbps × 360 s ≈ 3,744 Mb ≈ 470 MB per 6-minute video, consistent with our "about the size of the source" assumption.

```python
import math


def build_tasks(video_id: str, duration_s: float, ladder: list[str], chunk_s: int = 60) -> list[dict]:
    """Fan a video out into (chunk x rendition) encode tasks plus one package task per rendition."""
    chunks = range(math.ceil(duration_s / chunk_s))
    encode = [
        {"task": "encode", "video_id": video_id, "chunk": c, "rendition": r,
         "output": f"work/{video_id}/{r}/chunk_{c:05d}.mp4"}      # deterministic => idempotent
        for c in chunks for r in ladder
    ]
    package = [
        {"task": "package", "video_id": video_id, "rendition": r,
         "inputs": [t["output"] for t in encode if t["rendition"] == r]}
        for r in ladder
    ]
    return encode + package
```

A 6-minute video becomes 6 chunks × 5 renditions = 30 encode tasks that finish in roughly the time of one. Because each task writes to a deterministic path, a retried task simply overwrites its own output — safe under at-least-once delivery from the queue. The orchestrator tracks task completion per video and starts the package step when all of a rendition's chunks are done.

### Use case: Viewer plays a video with adaptive bitrate

The player first asks for playback info:

```text
GET /v1/videos/v8Kq2mZ/play
{"manifest_url": "https://cdn.example.com/media/v8Kq2mZ/master.m3u8",
 "token": "<signed, expires in 6h>", "title": "Trip to the coast", "duration_s": 361}
```

The HLS **master playlist** lists the renditions; each **media playlist** lists that rendition's segments ([RFC 8216](https://www.rfc-editor.org/rfc/rfc8216)):

```text
# master.m3u8
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360
360p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3100000,RESOLUTION=1280x720
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080
1080p/index.m3u8

# 720p/index.m3u8
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:4
#EXT-X-MEDIA-SEQUENCE:0
#EXTINF:4.000,
seg_00000.ts
#EXTINF:4.000,
seg_00001.ts
#EXT-X-ENDLIST
```

(`BANDWIDTH` is the *peak* bitrate of the variant, including audio and container overhead, so it sits above the average video bitrate in the ladder; the optional `AVERAGE-BANDWIDTH` attribute carries the average.) DASH expresses the same idea with an XML manifest (MPD).

**Adaptive bitrate (ABR)** happens entirely in the player. It measures how fast recent segments downloaded and how many seconds of video are buffered, and picks the rendition for the next segment:

```python
LADDER = [("240p", 400_000), ("360p", 800_000), ("480p", 1_400_000),
          ("720p", 2_800_000), ("1080p", 5_000_000)]


def choose_rendition(throughput_bps: float, buffer_s: float, current: int) -> int:
    """Return the ladder index for the next segment."""
    safety = 0.5 if buffer_s < 5 else 0.9 if buffer_s > 20 else 0.75
    budget = throughput_bps * safety
    best = 0
    for i, (_, bps) in enumerate(LADDER):
        if bps <= budget:
            best = i
    return min(best, current + 1)        # step up one rung at a time; drop as far as needed
```

* **Fast start**: begin with a low rendition (or one guessed from the last session) so the first frame shows quickly, then climb.
* **Seeking** is cheap: the player adds up the `#EXTINF` durations in the playlist to find the segment containing time *t* (with uniform 4-second segments that is simply `floor(t / 4)`), fetches it, and starts decoding at its leading keyframe.
* **Throughput** is usually a moving average of segment download speeds, which smooths out one slow request.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Video streaming: scaled design",
  "nodes": [
    { "id": "creator", "type": "client", "label": "Creator", "x": 0, "y": 0 },
    { "id": "upload", "type": "service", "label": "Upload Service", "x": 2, "y": 0 },
    { "id": "raw", "type": "object-store", "label": "Raw Uploads", "x": 4, "y": 0 },
    { "id": "orch", "type": "scheduler", "label": "Transcode Orchestrator", "x": 6, "y": 0 },
    { "id": "workers", "type": "worker", "label": "Encoder Fleet (spot)", "x": 8, "y": 0 },
    { "id": "viewer", "type": "client", "label": "Viewer", "x": 0, "y": 4 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Playback API", "x": 3, "y": 3 },
    { "id": "cache", "type": "cache", "label": "Metadata Cache", "x": 5, "y": 3 },
    { "id": "db", "type": "sql", "label": "Metadata DB + Replicas", "x": 7, "y": 2 },
    { "id": "views", "type": "stream", "label": "View Count Pipeline", "x": 4, "y": 5 },
    { "id": "cdn", "type": "cdn", "label": "CDN Edge PoPs", "x": 2, "y": 6 },
    { "id": "shield", "type": "cdn", "label": "Origin Shield", "x": 5, "y": 6 },
    { "id": "segs", "type": "object-store", "label": "Segment Store", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "creator", "to": "upload" },
    { "from": "upload", "to": "raw" },
    { "from": "raw", "to": "orch", "label": "event" },
    { "from": "orch", "to": "workers", "label": "tasks" },
    { "from": "workers", "to": "db", "label": "ready" },
    { "from": "workers", "to": "segs" },
    { "from": "viewer", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "cache" },
    { "from": "cache", "to": "db", "label": "miss" },
    { "from": "api", "to": "views", "label": "view events" },
    { "from": "views", "to": "db", "label": "batched counts" },
    { "from": "viewer", "to": "cdn", "label": "segments" },
    { "from": "cdn", "to": "shield", "label": "miss" },
    { "from": "shield", "to": "segs", "label": "miss" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Measure, find the bottleneck, fix it, repeat.

**1. Egress (12.5–25 Tbps).** No origin can serve this; the [CDN](#content-delivery-network) must absorb nearly all of it.

* Segments are immutable once written, so they can be cached with long TTLs and never need invalidation — ideal for a [pull CDN](#pull-cdns).
* Popularity is highly skewed: a small fraction of videos accounts for most views. Proactively **push** new episodes of a hit series or a trending video to edge locations ([push CDN](#push-cdns)); let the long tail be pulled on demand.
* Add an **origin shield** (a mid-tier cache) so that many edge misses for the same segment become one request to the object store.
* At the largest scale, providers place cache appliances inside ISP networks; Netflix documents this approach as [Open Connect](https://openconnect.netflix.com/).
* Use signed URLs or cookies on the CDN so links cannot be hot-linked indefinitely.

**2. Transcoding compute (~21,000 cores).** Run the encoder fleet on autoscaled, interruptible (spot or preemptible) machines: tasks are small and idempotent, so a reclaimed machine only loses a minute of work. Use priorities so short videos and popular channels are processed first, and [back pressure](#back-pressure) on the queue so a surge of uploads slows processing rather than failing it. Encode expensive codecs (VP9, AV1) lazily — only for videos that become popular, where the bandwidth saved pays for the CPU.

**3. Storage growth (~180 PB per year).** Apply lifecycle rules ([storage classes and lifecycle](supp:blob-and-object-storage#storage-classes-and-lifecycle)): move originals to cold storage after transcoding, and move renditions of rarely watched videos to infrequent-access tiers. Rarely watched videos could keep only a few renditions and re-encode the rest on demand.

**4. Metadata reads.** 11,600 playback starts per second plus page views is comfortable for a cached, replicated SQL database: [cache-aside](#cache-aside) in Redis or Memcached, [read replicas](#master-slave-replication), and [sharding](#sharding) by `video_id` once a single primary is not enough. Hot videos are hot keys; keep a small in-process cache on API servers too ([hot keys](supp:cache-eviction-and-failures#failure-mode-4-hot-keys)).

**5. View counts.** Writing `UPDATE videos SET view_count = view_count + 1` 11,600 times per second, concentrated on a few viral videos, creates lock contention. Instead, emit view events to a stream, aggregate per video per minute, and apply batched increments ([batch and stream processing](supp:batch-and-stream-processing)). Counts are slightly delayed, which viewers tolerate. Unique viewers can be estimated with [HyperLogLog](supp:probabilistic-data-structures).

**6. Global availability.** Serve metadata from multiple regions with replicas, route viewers by DNS to the nearest region ([multi-region](supp:multi-region-and-disaster-recovery)), and keep segments replicated across regions for popular content. A regional API outage does not interrupt videos that are already playing, because their segments come from the CDN; only new playback starts need the API.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you support live streaming?** Ingest over RTMP/SRT, transcode in real time, and publish a sliding-window playlist that keeps growing; segments are shorter (1–2 s, or partial segments) to cut latency.
* **How do you make the first frame appear faster?** Start at a low rendition, prefetch the first segments of likely-next videos, keep segments short at the start, and serve manifests from the CDN too.
* **How do you protect premium content?** Encrypt segments and use a DRM system (Widevine, FairPlay, PlayReady) whose licence server releases keys only to authorized players; MPEG Common Encryption (CENC, in its `cbcs` mode) lets one set of encrypted segments work with several DRMs.
* **How would you reduce bandwidth cost?** Better codecs for popular titles, per-title ladders (a cartoon needs fewer bits than a sports match), and capping resolution on small screens.
* **What happens if transcoding fails halfway?** Tasks are idempotent and tracked by the orchestrator; failed tasks retry, and repeated failures mark the video `failed` and notify the creator.

### Common mistakes

* Streaming video through application servers instead of a CDN, or forgetting to estimate egress at all.
* Storing video files in the database instead of object storage.
* Transcoding the whole file sequentially on one machine.
* Forgetting keyframe alignment across renditions, which breaks seamless quality switching.
* Designing ABR on the server — the player owns the decision because only it sees its network.
* Incrementing a view counter row on every view.

## Source(s) and further reading

* [RFC 8216: HTTP Live Streaming](https://www.rfc-editor.org/rfc/rfc8216)
* [Dynamic Adaptive Streaming over HTTP (MPEG-DASH)](https://en.wikipedia.org/wiki/Dynamic_Adaptive_Streaming_over_HTTP)
* [Adaptive bitrate streaming](https://en.wikipedia.org/wiki/Adaptive_bitrate_streaming)
* [FFmpeg documentation](https://ffmpeg.org/documentation.html)
* [Netflix Open Connect](https://openconnect.netflix.com/)
* [Netflix: What happens when you press play?](http://highscalability.com/blog/2017/12/11/netflix-what-happens-when-you-press-play.html) — linked from the primer
* [YouTube architecture](http://highscalability.com/youtube-architecture) — linked from the primer
* [Blob and object storage](supp:blob-and-object-storage)
