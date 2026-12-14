# Design a Video Conferencing Service (Zoom)

*A video conferencing service puts people on different continents, behind home routers and corporate firewalls, into one meeting where they see and hear each other with a delay too short to notice. Unlike [video streaming](supp:problems/video-streaming), nothing can be prepared or buffered for seconds: a packet that arrives 300 ms late is useless. The design splits into two systems: **signalling**, ordinary request/response traffic that sets meetings up, and **media**, a firehose of UDP packets that must take the shortest path through a fleet of forwarding servers. The core decisions are the media topology (mesh, MCU or SFU), how each receiver gets a quality it can handle, and where to place media servers for global meetings.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** schedules a meeting and joins it from a link (sign-in or passcode, optional waiting room)
* **Participants** exchange audio and video in real time in meetings of 2 to ~300 people, from behind NATs and firewalls
* **Service** adapts the video each receiver gets to its bandwidth, CPU and layout
* **Participants** share their screen and send chat messages in the meeting
* **Host** records a meeting; the recording is available shortly after it ends
* **Host** runs a webinar: a few panelists and up to 50,000 view-only attendees
* **Service** supports meetings whose participants are spread across several continents, with low latency for everyone

#### Out of scope

* Telephone dial-in (PSTN gateways); mentioned only as an MCU use
* The cryptography of end-to-end encryption (we note where it changes the design)
* Client-side media processing: noise suppression, virtual backgrounds, echo cancellation
* Transcription, AI summaries, calendar integrations and billing

### Constraints and assumptions

#### State assumptions

* **10 million** concurrent participants at the daily peak; average meeting size **5**, so ~2 million concurrent meetings
* Average concurrency over the day is **40%** of peak
* **60%** of participants send video. Each video sender publishes three simulcast layers: 720p at 1,500 kbps, 360p at 500 kbps, 180p at 150 kbps (2,150 kbps in total)
* Audio (Opus) is ~40 kbps per active stream
* A participant downloads ~**2 Mbps** on average (one large tile plus thumbnails plus audio)
* A participant stays ~40 minutes in a meeting
* **2%** of meeting-hours are recorded, as one composite 720p stream at 1.5 Mbps, kept 30 days by default
* One SFU server forwards ~**5 Gbps** of outbound media (limited by packet processing and encryption, not by the NIC)
* ~**10%** of participants cannot use direct UDP to a media server and must be relayed through TURN
* Latency target: one-way mouth-to-ear delay **≤ 150 ms** within a region (the level ITU-T G.114 recommends for most interactive use); a few hundred ms is tolerated across oceans

All traffic figures above are assumptions for this exercise, not measurements of any real service.

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Media ingress (uplink into our servers)
    * Per participant: 0.6 × 2.15 Mbps + 0.04 Mbps ≈ 1.33 Mbps
    * 10 million × 1.33 Mbps ≈ **13.3 Tbps** at peak
* Media egress (downlink to participants): 10 million × 2 Mbps = **20 Tbps** at peak
* SFU servers: 20,000 Gbps / 5 Gbps ≈ **4,000 servers** at peak, before redundancy and regional headroom
* TURN relay: 1 million relayed participants × (1.33 + 2) Mbps ≈ **3.3 Tbps** through relays
* Signalling
    * Joins: 10 million / (40 × 60 s) ≈ **4,200 joins per second** at peak
    * At ~20 messages per join (offer/answer, ICE candidates, roster updates to the others) ≈ **83,000 messages per second**, plus 10 million open WebSockets. Modest compared with media
* Recording
    * Participant-hours per day: 10 million × 40% × 24 h = 96 million; meeting-hours: 96 million / 5 ≈ 19.2 million
    * Recorded: 2% × 19.2 million ≈ 384,000 hours per day
    * One hour at 1.5 Mbps: 1.5 × 3,600 / 8 = 675 MB, so 384,000 × 675 MB ≈ **259 TB per day**
    * 30-day retention: ≈ **7.8 PB** live; keeping everything for a year would be ≈ 95 PB, so retention policy is a cost decision
* Propagation floor: light in fibre covers ~200 km per ms, so New York to London (~5,600 km) costs at least ~28 ms one way before any routing or queuing

Media bandwidth dominates every other number by orders of magnitude; the design is about **where media flows**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Video conferencing: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Participant App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 1 },
    { "id": "sig", "type": "service", "label": "Signalling Service", "x": 4, "y": 1 },
    { "id": "meet", "type": "service", "label": "Meeting Service", "x": 6, "y": 1 },
    { "id": "db", "type": "sql", "label": "Meetings DB", "x": 8, "y": 1 },
    { "id": "turn", "type": "service", "label": "STUN / TURN", "x": 2, "y": 5 },
    { "id": "sfu", "type": "service", "label": "SFU (media server)", "x": 4, "y": 4 },
    { "id": "rec", "type": "worker", "label": "Recorder", "x": 6, "y": 5 },
    { "id": "store", "type": "object-store", "label": "Recording Store", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "WSS signalling" },
    { "from": "lb", "to": "sig" },
    { "from": "sig", "to": "meet", "label": "join, roster" },
    { "from": "meet", "to": "db" },
    { "from": "sig", "to": "sfu", "label": "allocate tracks" },
    { "from": "client", "to": "sfu", "label": "SRTP over UDP" },
    { "from": "client", "to": "turn", "label": "if UDP blocked" },
    { "from": "turn", "to": "sfu", "label": "relayed media" },
    { "from": "sfu", "to": "rec", "label": "RTP tracks" },
    { "from": "rec", "to": "store", "label": "recording" }
  ]
}
```

* **Signalling** (control plane): the client keeps a WebSocket to a **Signalling Service**, which authenticates the join, consults the **Meeting Service** (settings, roles, roster), picks a media server, and relays session descriptions and network candidates. WebRTC leaves the signalling protocol to the application ([real-time communication](supp:real-time-communication)).
* **Media** (data plane): each client sends audio and video **once** to a **Selective Forwarding Unit (SFU)**, which forwards each stream to the others without decoding it, as RTP over UDP encrypted with SRTP.
* **STUN** tells a client its public address; **TURN** relays media for clients whose networks block direct UDP.
* A **Recorder** subscribes to the meeting like a silent participant and writes the recording to object storage.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User joins a meeting (signalling)

```
POST /v1/meetings                         → 201 { "meeting_id": "m_93k2…", "join_url": "…" }
POST /v1/meetings/m_93k2…/join            → 200 { "join_token": "<JWT, 60 s>",
      "signalling_url": "wss://sig.eu-west.example/ws",
      "ice_servers": [ {"urls": "stun:…"}, {"urls": "turn:…?transport=udp", "username": "…", "credential": "…"} ] }
```

The join token is short-lived and carries meeting id, user id and role ([tokens](supp:authentication-and-authorization#tokens-and-jwts)). TURN credentials are time-limited, so a leaked one soon stops working.

Then, over the WebSocket:

```text
→ {"type":"join","token":"…"}
← {"type":"joined","participant_id":"p7","sfu":"sfu-eu-17","roster":[…]}
→ {"type":"offer","sdp":"…"}                 (tracks I publish, codecs, simulcast layers)
← {"type":"answer","sdp":"…"}
→ {"type":"candidate","candidate":"…"}       (trickled as they are discovered)
→ {"type":"subscribe","tiles":[{"p":"p3","height":720},{"p":"p5","height":180}]}
← {"type":"roster","added":["p9"],"muted":["p3"]}
```

Session descriptions use SDP (RFC 8866) in an offer/answer exchange (RFC 3264). Trickle ICE (RFC 8838) sends candidates as they are found instead of waiting for all of them, which shortens join time.

```sql
CREATE TABLE meetings (
  meeting_id       VARCHAR(16) PRIMARY KEY,
  host_id          BIGINT      NOT NULL,
  scheduled_start  TIMESTAMPTZ,
  passcode_hash    TEXT,
  settings         JSONB       NOT NULL,     -- waiting room, recording policy, max size
  kind             VARCHAR(8)  NOT NULL      -- meeting | webinar
);
CREATE TABLE attendance (                    -- for history, analytics and billing
  meeting_id  VARCHAR(16) NOT NULL,
  participant_id VARCHAR(16) NOT NULL,        -- per-join id; guests have no user_id
  user_id     BIGINT,                         -- NULL for guests who joined by passcode
  joined_at   TIMESTAMPTZ NOT NULL,
  left_at     TIMESTAMPTZ,
  region      VARCHAR(16),
  PRIMARY KEY (meeting_id, participant_id, joined_at)
);
```

Live room state changes every few seconds and lives in memory, owned by one **room owner** process per active meeting (chosen by [consistent hashing](supp:consistent-hashing) on `meeting_id`, as with conversation owners in the [chat system](supp:problems/chat-system)):

```text
room:{meeting_id}          → { home_region, sfus: [sfu-eu-17, sfu-us-04], version }
room:{meeting_id}:roster   → { p7: {name, role, sfu, tracks: [audio, cam, screen], muted} }
```

A single owner serializes roster changes, so everyone sees joins, leaves and mutes in the same order.

### Use case: Participants connect media through NATs (ICE, STUN, TURN)

Most clients sit behind NAT, so they have no public address and cannot accept inbound packets ([NAT](supp:topics/networking-fundamentals#private-ranges-and-nat)). **ICE** (RFC 8445) finds a working path:

1. **Gather candidates**: *host* candidates (the device's own addresses); *server-reflexive* candidates (the public address and port the NAT assigned, learned by sending a STUN Binding request, RFC 8489); and *relayed* candidates (an address allocated on a TURN server, RFC 8656).
2. **Exchange** candidates through signalling.
3. **Check connectivity**: both sides send STUN Binding requests on candidate pairs in priority order (direct before relayed). The controlling agent **nominates** a pair that works.
4. **Secure**: a DTLS handshake on that path derives SRTP keys (DTLS-SRTP, RFC 5764); media then flows as SRTP (RFC 3711).

An SFU has a public address, so it can run **ICE-lite** (defined in RFC 8445) and only answer checks. A client behind almost any NAT, even one with address- and port-dependent mapping (RFC 4787 terms), reaches it because the client sends first. (Two mesh peers behind such NATs would need TURN.) TURN is then needed mainly when **UDP is blocked**, as on many corporate networks; many SFUs also listen on TCP (ICE-TCP, RFC 6544) or port 443 directly, which avoids a TURN hop when only UDP is blocked. The fallback order is TURN over UDP, then TCP, then TLS on port 443, which looks like ordinary HTTPS. Each step adds latency, and TCP adds [head-of-line blocking](supp:topics/networking-fundamentals#head-of-line-blocking).

UDP is used because late media is worthless ([UDP](supp:topics/networking-fundamentals#udp-and-when-to-use-it)). Loss is repaired selectively instead: NACK-based retransmission of a lost video packet when there is time, keyframe requests (PLI) after heavy loss, both carried as RTCP feedback (RFC 4585), and Opus in-band forward error correction for audio.

### Use case: Service forwards media between participants (topology)

| | Mesh (peer-to-peer) | MCU (mixing server) | SFU (forwarding server) |
|---|---|---|---|
| What the server does | Nothing for media (TURN only if needed) | Decodes every stream, composes one layout, re-encodes per receiver | Forwards packets without decoding; picks which layer each receiver gets |
| Client uplink | N − 1 copies | 1 stream | 1 stream (several simulcast layers) |
| Client downlink | N − 1 streams | 1 stream | Up to N − 1 (in practice, the visible tiles) |
| Server CPU | None | Very high (transcoding) | Low (packet routing and SRTP) |
| Added latency | Lowest | Highest (decode, mix, encode, buffer) | A few ms |
| Client layout | Free | Fixed by the server | Free |
| End-to-end encryption | Possible | Impossible (server must decode) | Possible (encrypt frames end to end, e.g. SFrame, RFC 9605) |
| Fits | 2–3 people | Phone dial-in, legacy room systems, very weak clients | Most meetings, 3 to hundreds |

**Why an SFU is the usual choice.** A mesh collapses quickly: with 8 participants each client encodes and uploads 7 copies (7 × 1.5 Mbps ≈ 10.5 Mbps), too much for many home uplinks and laptops. An MCU fixes client bandwidth but pays for a decode and re-encode of every stream, adds delay and forces one layout on everyone. An SFU keeps clients at **one upload** and stays cheap because it never touches pixels, yet still shapes each receiver's downlink by choosing layers. Note that WebRTC's SRTP is hop by hop, so the SFU terminates encryption; true end-to-end encryption needs an extra frame-level layer.

### Use case: Service adapts quality per receiver (simulcast and SVC)

Receivers differ: a phone on 4G showing six thumbnails needs far less than a desktop showing one speaker full screen. The SFU cannot re-encode, so senders must publish video in a form it can **thin out**:

| | Simulcast | SVC (scalable video coding) |
|---|---|---|
| What the sender produces | 2–3 independent encodings at different resolutions and bitrates (signalled per RFC 8853) | One layered stream: higher spatial or temporal layers depend on lower ones |
| How the SFU adapts | Forwards one encoding per receiver; switching up waits for a keyframe on the new layer | Drops packets of upper layers; switching is quicker |
| Uplink cost | Higher (sum of all encodings) | Lower |
| Codec support | Any codec | Needs an SVC-capable codec and encoder, such as VP9 or AV1 |

The SFU estimates each receiver's downlink bandwidth from delay and loss feedback, then allocates it across that receiver's subscriptions in priority order: active speaker or pinned tile, screen share, then thumbnails.

```python
LAYERS = [("q", 180, 150), ("h", 360, 500), ("f", 720, 1500)]   # (rid, height, kbps)


def target_layer(tile_height: int) -> int:
    """Index of the smallest layer at least as tall as the tile (capped at the top)."""
    for i, (_, height, _) in enumerate(LAYERS):
        if height >= tile_height:
            return i
    return len(LAYERS) - 1


def choose_layers(budget_kbps: int, wanted: list[tuple[str, int]]) -> dict[str, str | None]:
    """wanted: (sender, tile height in px), highest priority first (active speaker,
    pinned, then visible tiles). Returns the simulcast layer to forward per sender."""
    chosen: dict[str, int | None] = {}
    spent = 0
    for sender, _ in wanted:                       # pass 1: everyone gets the lowest layer
        cost = LAYERS[0][2]
        if spent + cost <= budget_kbps:
            chosen[sender], spent = 0, spent + cost
        else:
            chosen[sender] = None                  # paused: show avatar, not video
    for sender, tile in wanted:                    # pass 2: upgrade in priority order
        if chosen[sender] is None:
            continue
        for layer in range(target_layer(tile), chosen[sender], -1):
            extra = LAYERS[layer][2] - LAYERS[chosen[sender]][2]
            if spent + extra <= budget_kbps:
                chosen[sender], spent = layer, spent + extra
                break
    return {s: (LAYERS[i][0] if i is not None else None) for s, i in chosen.items()}


# 1,000 kbps for a speaker tile and three thumbnails: speaker gets 360p, thumbnails 180p.
assert choose_layers(1000, [("A", 720), ("B", 180), ("C", 180), ("D", 180)]) == \
    {"A": "h", "B": "q", "C": "q", "D": "q"}
```

In larger meetings, senders **pause** layers nobody subscribes to, and the SFU forwards **audio** only for the few loudest speakers, read from an audio-level header extension (RFC 6464) without decoding.

### Use case: Screen sharing and chat

* **Screen share** is another video track published to the SFU, encoded for sharpness rather than motion (high resolution, low frame rate), with bandwidth priority over thumbnails.
* **Chat** travels over the signalling WebSocket; the room owner sequences and stores messages, a small version of the [chat system](supp:problems/chat-system#use-case-user-sends-a-message-to-another-user).

### Use case: Host records a meeting

The **Recorder** joins as a hidden participant on the meeting's SFU, so recording needs no special media path. Two strategies:

* **Record tracks, compose later**: write each participant's raw RTP to object storage without decoding; after the meeting a batch job lays out and encodes one MP4. Cheap and flexible, but not ready instantly.
* **Compose live**: a headless compositor (effectively an MCU) decodes and mixes in real time. Ready at the end, and the output can also feed a live stream, at a much higher CPU cost.

The output goes to [object storage](supp:blob-and-object-storage#upload-and-download-directly), served through a CDN. Participants see a recording indicator. With end-to-end encryption only a client can record.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Video conferencing: scaled, multi-region design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Participants (EU)", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "GeoDNS / Anycast", "x": 1, "y": 1 },
    { "id": "sig", "type": "service", "label": "Signalling (regional)", "x": 3, "y": 1 },
    { "id": "meet", "type": "service", "label": "Meeting + Room Owner", "x": 5, "y": 1 },
    { "id": "db", "type": "sql", "label": "Meetings DB", "x": 7, "y": 1 },
    { "id": "mon", "type": "monitor", "label": "QoS Telemetry", "x": 9, "y": 1 },
    { "id": "turn", "type": "service", "label": "TURN (edge PoPs)", "x": 1, "y": 5 },
    { "id": "sfuA", "type": "service", "label": "SFU Region EU", "x": 3, "y": 4 },
    { "id": "sfuB", "type": "service", "label": "SFU Region US", "x": 5, "y": 4 },
    { "id": "remote", "type": "client", "label": "Participants (US)", "x": 7, "y": 3 },
    { "id": "comp", "type": "worker", "label": "Compositor (rec/live)", "x": 5, "y": 6 },
    { "id": "store", "type": "object-store", "label": "Recording Store", "x": 7, "y": 6 },
    { "id": "cdn", "type": "cdn", "label": "CDN (HLS viewers)", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "dns", "label": "resolve" },
    { "from": "dns", "to": "sig", "label": "nearest region" },
    { "from": "sig", "to": "meet", "label": "join, roster" },
    { "from": "meet", "to": "db" },
    { "from": "meet", "to": "sfuA", "label": "place tracks" },
    { "from": "client", "to": "sfuA", "label": "SRTP (UDP)" },
    { "from": "client", "to": "turn", "label": "fallback" },
    { "from": "turn", "to": "sfuA", "label": "relay" },
    { "from": "sfuA", "to": "sfuB", "label": "cascade" },
    { "from": "sfuB", "to": "remote", "label": "SRTP (UDP)" },
    { "from": "sfuB", "to": "comp", "label": "RTP tracks" },
    { "from": "comp", "to": "store", "label": "MP4" },
    { "from": "comp", "to": "cdn", "label": "HLS" },
    { "from": "sfuA", "to": "mon", "label": "RTCP stats" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. SFU capacity and placement.** About 4,000 SFU servers at peak are needed, and a meeting is stateful on the server where it lives.

* Place a meeting on an SFU near its first participants, with **headroom for growth** rather than simply the least-loaded server: moving a live meeting is disruptive, and meetings grow after they start. When a meeting outgrows a server, add another and cascade them.
* SFUs need public IPs and UDP, so instead of an HTTP [load balancer](supp:topics/load-balancing-algorithms#global-load-balancing), the Meeting Service hands out a specific SFU address at join time.
* Drain an SFU before deploys: place no new meetings on it and wait for meetings to end.

**2. Global meetings: cascading SFUs.** Putting a Europe-and-US meeting on one SFU in Europe gives US participants a long, lossy first hop, and every retransmission (NACK) takes an ocean round trip.

* Instead, each participant connects to the **nearest SFU**, and SFUs forward to each other over the backbone. Each published layer crosses the ocean **once per remote SFU with subscribers**, not once per remote participant. The room owner tracks which SFU holds which subscribers.
* Trade-offs: an extra hop, subscription state spread across servers, and more failure modes. The same tree extends to large meetings inside one region.

**3. Latency budget.** A typical in-region budget (assumptions; real values depend on codec, device and network):

| Stage | Approximate one-way cost |
|---|---|
| Capture and packetize (20 ms Opus audio frame) | 20–30 ms |
| Encode | 5–20 ms |
| Client → nearby SFU | 10–30 ms |
| SFU forwarding | 1–5 ms |
| SFU → receiver | 10–30 ms |
| Receiver jitter buffer | 20–60 ms |
| Decode and playout | 10–20 ms |
| **Total** | **~80–195 ms** |

The low end is comfortably inside G.114's 150 ms; the high end is not, so meeting the target means keeping each stage near its low end: UDP, SFUs close to users, no transcoding (an MCU would add tens of ms) and adaptive jitter buffers that shrink on good networks. A cross-ocean meeting adds at least the ~28 ms propagation floor from Step 1.

**4. TURN at the edge.** Relayed traffic (~3.3 Tbps) passes through TURN servers, so run them in many edge locations near users, ideally next to SFUs. Give clients several TURN servers, and use short-lived credentials and per-user quotas so the relays are not free bandwidth.

**5. Failures.** Media state is soft.

* SFU dies: clients see ICE fail, the room owner reassigns its tracks, and clients open a new peer connection to the replacement SFU (a new DTLS handshake; ICE restart is for network changes against the same SFU): a few seconds of frozen video, no lost meeting.
* Signalling server dies: clients reconnect elsewhere with backoff and jitter; the room owner still has the roster.
* Room owner dies: a new one rebuilds state from client reconnects and SFU track lists; owner [leases](supp:topics/membership-and-discovery#leases) prevent two owners at once.

**6. Large webinars.** 50,000 attendees × ~1.5 Mbps ≈ 75 Gbps of egress per webinar. There are two tiers:

* **Interactive tier (sub-second)**: panelists on SFUs; attendees subscribe-only through a **tree of cascaded SFUs** (75 Gbps / 5 Gbps ≈ 15 leaf SFUs) and publish nothing until promoted ("raise hand").
* **Broadcast tier (seconds of delay, cheapest)**: the compositor produces one mixed stream, encodes an HLS bitrate ladder and serves it through a [CDN](supp:topics/cdn-in-depth#video-and-large-files), as in [video streaming](supp:problems/video-streaming).

The trade-off is latency against cost and scale; choose per event.

**7. Keyframe storms.** When many receivers request a keyframe at once (after loss, or a mass join), the sender wastes bandwidth on large frames, so the SFU coalesces and rate-limits keyframe requests per sender.

**8. Observability.** Clients and SFUs report loss, jitter, round-trip time and frozen frames. Aggregate per region, SFU and ISP, and alert on rising freeze rates or relay usage ([observability](supp:observability)). For regional outages, see [multi-region](supp:multi-region-and-disaster-recovery).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **When would you skip the SFU?** For one-to-one calls a direct peer-to-peer path is cheaper and lower latency; switch to an SFU when a third person joins.
* **How do phone participants join?** Through a PSTN gateway that acts like an MCU: it mixes the meeting's audio into one stream and transcodes to telephone codecs.
* **How would you add end-to-end encryption?** Encrypt each frame with client-held keys (SFrame, RFC 9605), leaving RTP headers readable for the SFU; server-side recording and compositing stop working.
* **What if a receiver's bandwidth drops?** The SFU's estimate falls and `choose_layers` lowers or pauses tiles; audio keeps priority.
* **Why not send media over WebSockets or TCP?** A lost packet stalls everything behind it, and retransmitting stale frames adds delay; TCP is only the last-resort TURN fallback.

### Common mistakes

* Mixing up signalling and media, for example routing media through the WebSocket servers.
* Choosing a peer-to-peer mesh for large meetings, or an MCU without discussing its CPU and latency cost.
* Forgetting NAT traversal and TURN, or assuming every client can receive inbound UDP.
* Sending every participant every stream at full quality instead of simulcast or SVC plus per-receiver layer selection.
* Putting a global meeting on one far-away server instead of cascading SFUs near participants.
* Promising server-side recording and end-to-end encryption at the same time.

## Source(s) and further reading

* [RFC 8445: Interactive Connectivity Establishment (ICE)](https://www.rfc-editor.org/rfc/rfc8445)
* [RFC 8489: Session Traversal Utilities for NAT (STUN)](https://www.rfc-editor.org/rfc/rfc8489)
* [RFC 8656: Traversal Using Relays around NAT (TURN)](https://www.rfc-editor.org/rfc/rfc8656)
* [RFC 8838: Trickle ICE](https://www.rfc-editor.org/rfc/rfc8838) and [RFC 4787: NAT behavioral requirements for UDP](https://www.rfc-editor.org/rfc/rfc4787)
* [RFC 3550: RTP](https://www.rfc-editor.org/rfc/rfc3550), [RFC 3711: SRTP](https://www.rfc-editor.org/rfc/rfc3711) and [RFC 5764: DTLS-SRTP](https://www.rfc-editor.org/rfc/rfc5764)
* [RFC 3264: The offer/answer model with SDP](https://www.rfc-editor.org/rfc/rfc3264) and [RFC 8866: SDP](https://www.rfc-editor.org/rfc/rfc8866)
* [RFC 4585: RTCP-based feedback (NACK, PLI)](https://www.rfc-editor.org/rfc/rfc4585) and [RFC 6464: Client-to-mixer audio level](https://www.rfc-editor.org/rfc/rfc6464)
* [RFC 8853: Using simulcast in SDP and RTP sessions](https://www.rfc-editor.org/rfc/rfc8853) and [W3C: Scalable Video Coding (SVC) extension for WebRTC](https://www.w3.org/TR/webrtc-svc/)
* [RFC 9605: Secure Frame (SFrame)](https://www.rfc-editor.org/rfc/rfc9605) and [ITU-T G.114: One-way transmission time](https://www.itu.int/rec/T-REC-G.114)
* [MDN: WebRTC API](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API) and [Jitsi Videobridge, an open-source SFU](https://github.com/jitsi/jitsi-videobridge)
* [Networking Fundamentals](supp:topics/networking-fundamentals) and [Real-Time Communication](supp:real-time-communication)
