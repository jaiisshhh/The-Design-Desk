# Design a Music Streaming Service (Spotify)

*A music service looks like a small video platform, since audio files are tiny next to video. The hard parts are elsewhere. The catalog is enormous and its rights differ by country. Listeners expect a track to start almost instantly and skips to feel instant. Many people listen offline, so plays are reported days later. And every play is money: rights holders are paid from play counts, so the event pipeline must be complete, deduplicated and auditable. This problem assumes you know [the video streaming design](supp:problems/video-streaming) and focuses on what is different for audio.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Label or distributor** delivers a release (audio masters plus metadata and per-country rights), and it becomes playable
* **User** searches the catalog for tracks, albums, artists and playlists
* **User** plays a track: playback starts fast, quality adapts to the network, and skipping to the next track feels instant
* **User** (paid tier) downloads albums and playlists and plays them offline; the audio stays protected (DRM)
* **User** creates and edits playlists, including **collaborative** playlists that several users edit
* **Service** counts plays and produces monthly royalty reports per rights holder and market
* **User** gets personalised recommendations (home screen, personal mixes)
* **Service** is highly available worldwide

#### Out of scope

* Podcasts, audiobooks, lyrics and video
* Subscriptions, payments and ad serving
* Social features (following friends, sharing)
* The machine-learning models behind recommendations (we only design the data flow around them)
* The internals of DRM systems and audio codecs

### Constraints and assumptions

#### State assumptions

All figures are assumptions for this exercise, not statistics about any real service.

* 200 million daily active users (DAU), each listening **90 minutes** a day
* Average track length **3 minutes**; catalog of **100 million tracks**, with 100,000 new tracks per day
* Bitrate ladder of four lossy encodings: 24, 96, 160 and 320 kbit/s (Spotify's help pages list quality settings in this range; see the sources). Average delivered bitrate **160 kbit/s**. Spotify also offers lossless, which we add as a follow-up
* Lossless master per track kept for re-encoding, assumed 16-bit / 44.1 kHz stereo PCM, 1,411 kbit/s (24-bit masters, needed for a lossless tier, are 1.5 times larger)
* A play event is ~200 bytes; all other client events (skips, seeks, UI) add 5 times as many events again
* Each DAU makes 5 searches a day, opens 10 playlists and makes 1 playlist edit
* 4 billion playlists with 50 tracks on average; a playlist entry is ~40 bytes
* Peak traffic is 2 times the daily average
* A play counts toward royalties once 30 seconds have been played (an assumed contractual threshold)

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Plays: 90 minutes / 3 minutes = 30 plays per DAU; 200 million × 30 = **6 billion plays per day**
    * 6 billion / 86,400 s ≈ **69,000 play starts per second**, ~139,000 at peak
* Concurrent streams: 200 million × 5,400 s = 1.08 × 10¹² listening-seconds per day
    * 1.08 × 10¹² / 86,400 s = **12.5 million concurrent streams** on average, 25 million at peak
* Egress: 12.5 million × 160 kbit/s = 2 × 10¹² bit/s = **2 Tbit/s** on average, 4 Tbit/s at peak
    * Per day: 1.08 × 10¹² s × 160,000 bit/s = 1.73 × 10¹⁷ bits ≈ **21.6 PB per day**. That is an upper bound: plays from the device cache and from downloads use no network
* Audio storage
    * One track at 160 kbit/s: 20 KB/s × 180 s = **3.6 MB**
    * All four encodings: (24 + 96 + 160 + 320) kbit/s = 600 kbit/s = 75 KB/s × 180 s = 13.5 MB per track
    * Master: 1,411 kbit/s ≈ 176 KB/s × 180 s ≈ 31.75 MB per track
    * Catalog: 100 million × (13.5 + 31.75) MB ≈ 1.35 PB + 3.2 PB ≈ **4.5 PB** before replication
    * New releases: 100,000 × ~45 MB ≈ 4.5 TB per day; × 365 ≈ **1.6 PB per year**
* Events
    * Play events: 6 billion × 200 bytes = **1.2 TB per day**; × 365 ≈ 440 TB per year
    * All client events: 6 times the play rate, about 6 × 69,000 ≈ **420,000 events per second** and ~7 TB per day
* Search: 200 million × 5 = 1 billion per day ≈ **11,600 queries per second**
* Playlists
    * Entries: 4 billion × 50 × 40 bytes = **8 TB**
    * Reads: 200 million × 10 = 2 billion per day ≈ 23,000 per second
    * Edits: 200 million per day ≈ 2,300 per second

Audio egress is about 6 times smaller than the video design's 135 PB per day, but still needs a CDN. The new problems are the **event pipeline** (420,000 events per second feeding money calculations), **instant start and skip**, **offline** playback and **concurrent playlist edits**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Music streaming: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Listener App", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 2 },
    { "id": "cdn", "type": "cdn", "label": "Audio CDN", "x": 1, "y": 5 },
    { "id": "catalog", "type": "service", "label": "Catalog Service", "x": 3, "y": 0 },
    { "id": "playlist", "type": "service", "label": "Playlist Service", "x": 3, "y": 2 },
    { "id": "playback", "type": "service", "label": "Playback & Licences", "x": 3, "y": 4 },
    { "id": "events", "type": "stream", "label": "Event Log", "x": 3, "y": 7 },
    { "id": "catdb", "type": "sql", "label": "Catalog & Rights DB", "x": 5, "y": 0 },
    { "id": "pldb", "type": "nosql", "label": "Playlist Store", "x": 5, "y": 2 },
    { "id": "audio", "type": "object-store", "label": "Encrypted Audio", "x": 5, "y": 5 },
    { "id": "royalty", "type": "analytics", "label": "Royalty Pipeline", "x": 6, "y": 7 },
    { "id": "search", "type": "search", "label": "Search Index", "x": 7, "y": 0 },
    { "id": "ingest", "type": "worker", "label": "Ingest & Encode", "x": 8, "y": 4 }
  ],
  "edges": [
    { "from": "client", "to": "gw", "label": "HTTPS" },
    { "from": "client", "to": "cdn", "label": "audio chunks" },
    { "from": "cdn", "to": "audio", "label": "miss" },
    { "from": "gw", "to": "catalog" },
    { "from": "gw", "to": "playlist" },
    { "from": "gw", "to": "playback" },
    { "from": "catalog", "to": "catdb" },
    { "from": "catalog", "to": "search", "label": "query" },
    { "from": "playlist", "to": "pldb" },
    { "from": "playback", "to": "catdb", "label": "rights check" },
    { "from": "client", "to": "events", "label": "play events" },
    { "from": "events", "to": "royalty" },
    { "from": "ingest", "to": "audio", "label": "encodings" },
    { "from": "ingest", "to": "catdb", "label": "metadata" }
  ]
}
```

* **Ingest & Encode** encodes and encrypts each delivered master into **object storage** and writes metadata and rights to the **Catalog & Rights DB**, from which the search index is built.
* To play a track, the app gets file locations and a decryption licence from **Playback & Licences**, then fetches encrypted audio from the **CDN**.
* The app reports what it played to an **event log**; the **royalty pipeline** turns those events into play counts and statements.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Label delivers a release and users search the catalog

Labels deliver audio files plus a metadata message (the industry standard is DDEX's ERN) with titles, contributors, ISRC track codes and the **territories and time windows** in which each track may be streamed. Ingest validates it, encodes each rung of the ladder, measures loudness (so the player can even out volume), encrypts each file, and publishes the release at its release time.

```sql
CREATE TABLE tracks (
  track_id     BIGINT PRIMARY KEY,
  isrc         CHAR(12) NOT NULL,          -- international recording code
  album_id     BIGINT   NOT NULL,
  title        VARCHAR(300) NOT NULL,
  duration_ms  INT      NOT NULL,
  loudness_db  REAL,                       -- for volume normalisation
  popularity   REAL     NOT NULL DEFAULT 0 -- refreshed daily from play counts
);
CREATE TABLE track_rights (                -- may this track play here, now?
  track_id   BIGINT  NOT NULL,
  market     CHAR(2) NOT NULL,             -- ISO country code
  valid_from TIMESTAMP NOT NULL,
  valid_to   TIMESTAMP,                    -- NULL = open-ended
  PRIMARY KEY (track_id, market, valid_from)
);
CREATE TABLE track_files (
  track_id    BIGINT  NOT NULL,
  bitrate_kbps SMALLINT NOT NULL,          -- 24, 96, 160, 320
  codec       VARCHAR(8) NOT NULL,         -- e.g. ogg-vorbis, aac, opus
  file_key    VARCHAR(100) NOT NULL,       -- object-store path (content-addressed)
  key_id      UUID    NOT NULL,            -- which content key encrypts it
  size_bytes  INT     NOT NULL,
  PRIMARY KEY (track_id, bitrate_kbps, codec)
);
```

**Search** uses an [inverted index](supp:storage-engines-and-indexes#inverted-indexes-and-full-text-search) over denormalised documents (track, album and artist names, aliases, popularity), fed from the catalog by [change data capture](supp:topics/messaging-in-depth#change-data-capture). Queries filter by market, tolerate typos and boost text relevance by popularity. Search-as-you-type is a separate prefix service ([typeahead](supp:problems/typeahead-autocomplete)).

### Use case: User plays a track

```text
GET /v1/tracks/5Hx9/playback?market=SE&device=d-81
200 OK
{ "files": [ { "kbps": 96,  "url": "https://audio.cdn.example/ab/12f0...?exp=...&sig=...", "size": 2160000 },
             { "kbps": 160, "url": "https://audio.cdn.example/c4/98e1...?exp=...&sig=...", "size": 3600000 } ],
  "key_id": "7d1c...", "loudness_db": -7.9, "duration_ms": 180000 }
```

The service checks `track_rights` for the market and the user's tier before returning signed, short-lived CDN URLs ([CDN security](supp:topics/cdn-in-depth#security-at-the-edge)). The CDN mechanics are the same as for video; what changes is how the client uses them:

| Concern | Video (see [video streaming](supp:problems/video-streaming#use-case-viewer-plays-a-video-with-adaptive-bitrate)) | Music |
|---|---|---|
| Object size | Hundreds of MB per title | ~3.6 MB per track at 160 kbit/s |
| Segmentation | Pre-cut 4-second segments plus manifests | One file per bitrate; the client reads **byte ranges** (HTTP `Range` requests) |
| Bitrate ladder | 5+ rungs, switch at every segment | 4 rungs; usually chosen per track, switched mid-track only on a big network change |
| Start-up | Seconds of buffer before play | Target ~ a few hundred ms (assumption); **prefetch the next track** |
| Viewing pattern | One long title | Many short tracks, frequent skips, heavy repeat listening |
| Device storage | Rarely cached | Large on-device cache of encrypted files; **offline downloads** |

**Fast start.** The first request asks for a small range, for example 128 KB: at 160 kbit/s (20 KB/s) that is 6.4 seconds of audio, enough to start playing at once. Later requests fetch larger ranges until the whole file is cached, so seeks and replays need no network. The client picks a lower rung when measured throughput is poor or data saving is on.

**Instant skip and gapless playback.** As soon as the queue is known, the client fetches the playback info, licence and first range of the **next** track, so a skip plays from memory and album tracks play without a gap.

**DRM at a high level.** Each file is encrypted once with a **content key**, so the CDN only serves ciphertext. A **licence server** hands the key to the client, wrapped for that device, after checking entitlement (account in good standing, track available in this market). Browsers do this through Encrypted Media Extensions with Widevine, FairPlay or PlayReady; native apps use platform DRM or a vendor scheme. Licences are cached on the device with an expiry, so the licence server sees about one request per track per device per expiry period, not one per play.

### Use case: User downloads music for offline playback

Downloading reuses the same encrypted files (at the user's chosen download quality) and stores them in app storage. The difference is the licence:

```sql
CREATE TABLE offline_licences (
  user_id    BIGINT NOT NULL,
  device_id  VARCHAR(64) NOT NULL,
  track_id   BIGINT NOT NULL,
  key_id     UUID   NOT NULL,
  expires_at TIMESTAMP NOT NULL,     -- assumption: 30 days; renewed whenever the device is online
  PRIMARY KEY (user_id, device_id, track_id)
);
```

* **Offline licences expire.** If the subscription lapses or a track's rights end in that market, renewal fails and the downloads stop playing.
* **Device and track limits** (assumed caps per account and per device) are enforced from this table, which also lets a user revoke a lost phone.
* **Offline plays are recorded locally** with their original timestamps and uploaded on reconnect, so the royalty pipeline must accept **late events**, sometimes weeks late.

### Use case: User edits a playlist, alone or collaboratively

A playlist is a header plus an ordered list of **entries**, each with its own id (the same track may appear twice). Rewriting the whole list on every edit makes collaborators overwrite each other, and integer positions force renumbering and conflict when two people insert at the same place. Instead:

* Each entry has a **position key**, a string that sorts between its neighbours (*fractional indexing*). Inserting between `"a"` and `"b"` creates `"ai"`; no other entry changes.
* Edits are **operations** (add, remove, move = new position key, rename) appended to a per-playlist log. One owner shard per `playlist_id` applies them in order and numbers them. Clients catch up with "operations after version N", the cursor pattern from [chat sync](supp:problems/chat-system#use-case-user-comes-back-online-and-syncs-missed-messages).
* Operations on different entries commute, a repeated remove is a no-op, and concurrent moves of one entry resolve as last-applied-wins. If offline edits must merge without a central owner, a sequence [CRDT](supp:conflict-resolution#crdts) gives stronger guarantees.

```python
DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


def key_between(a: str, b: str | None) -> str:
    """Return a position key strictly between a and b.

    a == "" means "before everything"; b is None means "after everything".
    Keys never end in DIGITS[0], so there is always room for another key.
    """
    if b is not None:
        n = 0
        while (a[n] if n < len(a) else DIGITS[0]) == b[n]:
            n += 1                               # skip the common prefix
        if n > 0:
            return b[:n] + key_between(a[n:], b[n:])
    lo = DIGITS.index(a[0]) if a else 0
    hi = DIGITS.index(b[0]) if b is not None else len(DIGITS)
    if hi - lo > 1:
        return DIGITS[(lo + hi) // 2]            # room for a single digit in between
    if b is not None and len(b) > 1:
        return b[0]                              # e.g. between "4" and "5x" -> "5"
    return DIGITS[lo] + key_between(a[1:], None)  # go one digit deeper


assert key_between("a", "b") == "ai" and "4" < key_between("4", "5x") < "5x"
```

Two collaborators inserting at the same spot can produce the same key. The owner shard applies operations in order, so when an insert's key already exists it rewrites that key to `key_between(existing, next)` before committing. Alternatively, clients append a random or client-id suffix (as Figma's write-up suggests). The clustering key's `entry_id` keeps the order deterministic meanwhile.

```sql
-- Wide-column layout (CQL), partitioned by playlist
CREATE TABLE playlist_entries (
  playlist_id  bigint,
  position     text,          -- fractional index key
  entry_id     timeuuid,
  track_id     bigint,
  added_by     bigint,
  added_at     timestamp,
  PRIMARY KEY (playlist_id, position, entry_id)
);
CREATE TABLE playlist_ops (   -- recent operations, for sync; compacted into snapshots
  playlist_id bigint, version bigint, op blob,
  PRIMARY KEY (playlist_id, version)
) WITH default_time_to_live = 2592000;
```

The header (name, owner, `collaborative` flag, collaborator list, current version) lives in the same store. A per-user table lists the playlists in each user's library. A cap on playlist length (say 10,000 entries) keeps partitions bounded.

### Use case: Service counts plays and reports royalties

The client sends events in batches. Each event carries a **client-generated `event_id`**, so a batch that is retried after a timeout does not count twice.

```text
POST /v1/events
[ { "event_id": "b1f7...", "type": "play", "track_id": "5Hx9", "ms_played": 182000,
    "reason_end": "trackdone", "offline": false, "market": "SE",
    "played_at": "2026-12-14T08:31:02Z", "context": "playlist:37i9..." } ]
```

1. A stateless **collector** appends events to a log such as Kafka, partitioned by `user_id`, and acknowledges the client only after the append ([messaging](supp:topics/messaging-in-depth)).
2. **Stream jobs** drop duplicates by `event_id` (keyed state with a TTL of a few days), flag suspicious patterns, and keep near-real-time counters per track for artist dashboards and popularity.
3. Raw events also land in columnar files in object storage, partitioned by **event date**. This warehouse is the source of truth for money.
4. A **monthly batch job** recomputes from raw events: deduplicate, apply the 30-second rule, exclude flagged streams, count streams per (market, track), and join with the rights holders and splits valid on each play date. Royalties are pro rata: a track's share of a market's pool is its share of that market's streams (Spotify calls this "streamshare" and calculates it every month in every country; see the sources).

```python
from collections import Counter

QUALIFY_MS = 30_000          # assumption: minimum listening time for a royalty-bearing stream


def royalty_statement(events, pool_by_market):
    """Pro-rata ("streamshare") payout per (market, track) for one month."""
    seen, streams = set(), Counter()
    for e in events:
        if e["event_id"] in seen or e["ms_played"] < QUALIFY_MS:
            continue                             # duplicate upload or too short to count
        seen.add(e["event_id"])
        streams[(e["market"], e["track_id"])] += 1
    totals = Counter()
    for (market, _), n in streams.items():
        totals[market] += n
    return {(m, t): pool_by_market[m] * n / totals[m] for (m, t), n in streams.items()}


events = [{"event_id": "e1", "market": "SE", "track_id": "t1", "ms_played": 200_000},
          {"event_id": "e1", "market": "SE", "track_id": "t1", "ms_played": 200_000},  # retry
          {"event_id": "e2", "market": "SE", "track_id": "t2", "ms_played": 5_000}]   # skip
assert royalty_statement(events, {"SE": 900.0}) == {("SE", "t1"): 900.0}
```

This is the [Lambda pattern](supp:batch-and-stream-processing#lambda-and-kappa-architectures): fast approximate counts from the stream, exact counts from the batch. **Late offline events** go to the day they were played; the month closes a fixed number of days after it ends (an assumption agreed with rights holders), and later events become adjustments on the next statement. Daily reconciliation (events received versus counted) catches silent data loss.

### Use case: User gets personalised recommendations

Recommendations combine slow and fast signals:

* **Batch (daily):** jobs over the warehouse learn vector representations ("embeddings") of users and tracks from co-listening, for example with collaborative filtering, then precompute candidates and personal mixes per user into a key-value store.
* **Streaming (seconds):** the event log updates **session features** in a feature store, such as what the user played or skipped in the last few minutes.
* **Serving:** fetch the precomputed candidates, re-rank them with the session features, and drop tracks unavailable in the user's market. On failure, fall back to what is popular in that market.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Music streaming: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Apps (with cache)", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "Multi-CDN + Shield", "x": 1, "y": 6 },
    { "id": "catalog", "type": "service", "label": "Catalog (cached)", "x": 3, "y": 0 },
    { "id": "playlist", "type": "service", "label": "Playlist Shards", "x": 3, "y": 1 },
    { "id": "recs", "type": "service", "label": "Recs Serving", "x": 3, "y": 3 },
    { "id": "playback", "type": "service", "label": "Playback & Licences", "x": 3, "y": 5 },
    { "id": "events", "type": "stream", "label": "Event Log (Kafka)", "x": 3, "y": 7 },
    { "id": "search", "type": "search", "label": "Search Cluster", "x": 5, "y": 0 },
    { "id": "pldb", "type": "nosql", "label": "Playlist Store", "x": 5, "y": 1 },
    { "id": "features", "type": "nosql", "label": "Feature Store", "x": 5, "y": 3 },
    { "id": "audio", "type": "object-store", "label": "Audio Store", "x": 5, "y": 6 },
    { "id": "stream", "type": "worker", "label": "Stream Jobs", "x": 5, "y": 7 },
    { "id": "warehouse", "type": "analytics", "label": "Warehouse: Royalties", "x": 7, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "gw" },
    { "from": "client", "to": "cdn", "label": "range requests" },
    { "from": "cdn", "to": "audio", "label": "miss" },
    { "from": "gw", "to": "catalog" },
    { "from": "gw", "to": "playlist" },
    { "from": "gw", "to": "recs" },
    { "from": "gw", "to": "playback" },
    { "from": "catalog", "to": "search" },
    { "from": "playlist", "to": "pldb" },
    { "from": "recs", "to": "features" },
    { "from": "client", "to": "events", "label": "batched events" },
    { "from": "events", "to": "stream" },
    { "from": "stream", "to": "features", "label": "session features" },
    { "from": "events", "to": "warehouse", "label": "raw by date" },
    { "from": "warehouse", "to": "features", "label": "daily batch" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Measure, find the bottleneck, fix it, repeat.

**1. Audio delivery (2–4 Tbit/s).** Serve audio through CDNs exactly as for video ([CDNs in depth](supp:topics/cdn-in-depth), [video streaming, step 4](supp:problems/video-streaming#step-4-scale-the-design)). Audio-specific points:

* Files are immutable and content-addressed, so they cache forever with no invalidation.
* The catalog has a very long tail. Popular tracks stay at the edge, big new releases are **pre-warmed** before their release time, and the tail falls through to an origin shield and object storage.
* The **device cache** is the cheapest CDN: repeat listening is common and a cached play costs no bandwidth.
* Several CDN providers, with the client switching hosts on errors, survive one provider's outage.

**2. Start latency.** Keep connections warm, cache playback info and licences on the device, prefetch the next track, and measure **time to first audio** and skip latency as SLIs ([observability](supp:observability)).

**3. Catalog and search reads.** The catalog is read-mostly and global: [cache-aside](#cache-aside) for track and album objects ([distributed caching](supp:topics/distributed-caching)), database and search replicas in every region. A big album release at a set time is a **hot key** and a stampede risk; pre-load it and coalesce requests ([hot keys](supp:cache-eviction-and-failures#failure-mode-4-hot-keys)).

**4. Playlists.** [Shard](#sharding) by `playlist_id` ([partitioning](supp:topics/partitioning-in-depth)). Editorial playlists followed by millions change rarely: serve them as **versioned snapshots** from a cache keyed by `playlist_id:version`, so only the version check reaches the shard. Compact each operation log into a snapshot every N operations.

**5. Event pipeline (420,000 events per second).** Clients batch, compress and retry with backoff, so a collector outage delays events instead of losing them. Kafka partitions and consumers scale out; if stream jobs fall behind, lag builds up in the log ([back pressure](#back-pressure)) while the warehouse copy is unaffected. Money comes only from the batch path, which can be rerun from raw events after a bug fix.

**6. Recommendations and licences.** Precomputing per user makes recommendation serving a key-value read plus a light re-rank, with training on separate compute. The licence server is on the critical path of every new track: keep it stateless, in every region, backed by cached entitlement data. Rights are checked at playback and at offline-licence renewal, so takedowns take effect within one licence period.

**7. Multiple regions.** The catalog is replicated everywhere; playlists and user data have a home region with replicas ([multi-region](supp:multi-region-and-disaster-recovery)). Cached and downloaded music keeps playing even when the backend is unreachable.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you add lossless audio?** Add a FLAC rung (Spotify now offers lossless up to 24-bit/44.1 kHz, per its audio-quality page). That also needs 24-bit masters. Files are roughly 2–5 times the size of the 320 kbit/s rung, so storage, egress and device-cache size grow, and the client must fall back to lossy on weak networks.
* **How does "play on another device" (a phone controlling a speaker) work?** Keep a device registry and a persistent control channel per device. The controller sends commands, and the speaker fetches the audio itself from the CDN.
* **How do you show artists their play counts in near real time?** Read them from the stream jobs' counters, labelled as provisional; the monthly batch numbers are the official ones.
* **How do you stop fake streams?** Detect anomalies on the event log (many accounts, one track, perfect loops, data-centre IP addresses) and exclude flagged streams before the royalty job, not after payment.
* **What if a label pulls a track?** End its rights window: new playback fails, licences are not renewed, and playlists show the entry as unavailable rather than deleting it.

### Common mistakes

* Copying the video design wholesale (segment manifests, per-segment ABR) and spending no time on offline playback, royalties or playlists.
* Counting plays with `UPDATE tracks SET plays = plays + 1`, or paying from real-time counters that have no deduplication and no handling of late events.
* Storing a playlist as one array rewritten on every change, or using integer positions that conflict when collaborators insert at the same place.
* Forgetting that rights are per country and per time window, so "is this track playable?" depends on who is asking, where and when.
* Putting decryption keys in URLs, or caching unencrypted audio on devices.
* Making the recommendation design an ML lecture instead of showing the batch and streaming data flows.

## Source(s) and further reading

* [Spotify Support: Audio quality](https://support.spotify.com/us/article/audio-quality/) (the quality settings the ladder above is modelled on, including the lossless option)
* [Loud & Clear by Spotify: How royalties work](https://loudandclear.byspotify.com/process) (the pro-rata "streamshare" model)
* [Loud & Clear by Spotify: How is streamshare calculated?](https://loudandclear.byspotify.com/faqs/how-is-streamshare-calculated/) (streamshare is calculated per country, each month)
* [DDEX: music industry metadata standards](https://ddex.net/)
* [RFC 9110: HTTP Semantics (range requests)](https://www.rfc-editor.org/rfc/rfc9110)
* [W3C Encrypted Media Extensions](https://www.w3.org/TR/encrypted-media/)
* [RFC 6716: The Opus audio codec](https://www.rfc-editor.org/rfc/rfc6716) and [Vorbis](https://en.wikipedia.org/wiki/Vorbis)
* [Figma: Realtime editing of ordered sequences (fractional indexing)](https://www.figma.com/blog/realtime-editing-of-ordered-sequences/)
* [Collaborative filtering](https://en.wikipedia.org/wiki/Collaborative_filtering)
* [Design a Video Streaming Platform](supp:problems/video-streaming), [Batch and stream processing](supp:batch-and-stream-processing) and [Message queues, pub/sub and CDC](supp:topics/messaging-in-depth)
