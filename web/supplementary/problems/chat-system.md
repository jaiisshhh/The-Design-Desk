# Design a Chat System (WhatsApp / Messenger)

*A chat system lets people exchange short messages one-to-one and in groups, with the expectation that a message shows up on the other person's phone within a fraction of a second, is never lost, never appears twice, and appears in the same order for everyone in the conversation. The hard parts are not storing text: they are holding hundreds of millions of open connections, routing each message to whichever server the recipient happens to be connected to, and catching up devices that were offline. The primer's [object-oriented chat server](primer:solutions/object_oriented_design/online_chat/online_chat.ipynb) models the entities; this problem designs the distributed service behind them.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** sends a text message to another user (one-to-one)
* **User** sends a message to a group of up to 500 members
* **User** receives messages in real time while online, and receives everything they missed when they come back online (on every device they use)
* **User** sees delivery state for their messages: sent, delivered, read
* **User** sees whether a contact is online or when they were last seen
* **User** scrolls back through conversation history
* **Service** has high availability and low end-to-end latency

#### Out of scope

* Voice and video calls
* The cryptography of end-to-end encryption (we note where it changes the design)
* Media processing (we only store media in an object store and send a link)
* Message search, stories, bots and payments

### Constraints and assumptions

#### State assumptions

* 500 million daily active users (DAU)
* Each DAU sends 40 messages per day on average
* A message is delivered to 2 recipient devices on average (most traffic is one-to-one; groups and multi-device push the average up)
* Average stored message: ~200 bytes (≈100 bytes of text plus ids, timestamps and per-row overhead)
* At the daily peak, 20% of DAU (100 million) are connected at the same time
* Peak traffic is 3× the daily average
* Messages are kept on the server for history; delivery pointers (inboxes) are kept for 30 days
* Target: p99 delivery latency under 500 ms between two online users in the same region

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Messages sent: 500 million × 40 = **20 billion messages per day**
    * 20 billion / 86,400 s ≈ **231,000 messages per second** on average
    * Peak: 3 × 231,000 ≈ **700,000 messages per second**
* Deliveries: 20 billion × 2 = 40 billion per day
    * 40 billion / 86,400 s ≈ **463,000 deliveries per second** on average, ~1.4 million per second at peak
* Receipts: each delivery can produce a "delivered" and a "read" receipt, so up to 80 billion receipt events per day (80 billion / 86,400 s ≈ 926,000 per second) — twice the delivery rate, and a strong hint to batch receipts (see Step 3)
* Message storage: 20 billion × 200 bytes = 4 × 10¹² bytes = **4 TB per day**
    * 4 TB × 365 ≈ 1,460 TB ≈ **1.5 PB per year**, or ~4.4 PB per year with 3× replication
* Inbox pointers: 40 billion deliveries × ~40 bytes ≈ 1.6 TB per day; with a 30-day TTL that is ~48 TB live
* Bandwidth (text only): 231,000 × 200 bytes ≈ 46 MB/s inbound and 463,000 × 200 bytes ≈ 93 MB/s outbound on average — small; connections, not bytes, are the scarce resource
* Connections: 100 million concurrent. If we plan for 100,000 connections per gateway server (leaving memory and CPU headroom for TLS and bursts), we need about **1,000 gateway servers** at peak

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 billion requests per day ≈ 11,600 requests per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Chat system: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Mobile / Web Client", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "gw", "type": "service", "label": "WebSocket Gateway", "x": 3, "y": 3 },
    { "id": "chat", "type": "service", "label": "Chat Service", "x": 5, "y": 3 },
    { "id": "registry", "type": "cache", "label": "Session Registry", "x": 5, "y": 1 },
    { "id": "users", "type": "sql", "label": "User & Group DB", "x": 7, "y": 1 },
    { "id": "msgs", "type": "nosql", "label": "Message Store", "x": 7, "y": 3 },
    { "id": "push", "type": "worker", "label": "Push Notifier", "x": 7, "y": 5 },
    { "id": "apns", "type": "external", "label": "APNs / FCM", "x": 9, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "WebSocket" },
    { "from": "lb", "to": "gw" },
    { "from": "gw", "to": "registry", "label": "register" },
    { "from": "gw", "to": "chat", "label": "send / ack" },
    { "from": "chat", "to": "registry", "label": "find sessions" },
    { "from": "chat", "to": "users", "label": "members" },
    { "from": "chat", "to": "msgs", "label": "persist" },
    { "from": "chat", "to": "gw", "label": "deliver" },
    { "from": "chat", "to": "push", "label": "if offline" },
    { "from": "push", "to": "apns" }
  ]
}
```

* Each client keeps one long-lived **WebSocket** connection to a **WebSocket Gateway** ([real-time communication](supp:real-time-communication)). Gateways are thin: they terminate TLS, authenticate the connection, and shuttle frames; they hold no business logic.
* When a client connects, the gateway records `user/device → gateway` in the **Session Registry** (an in-memory store such as Redis).
* The **Chat Service** validates a message, assigns it a position in the conversation, writes it to the **Message Store**, acknowledges the sender, and routes it to the recipients' gateways.
* Recipients with no live connection get a mobile **push notification** through Apple Push Notification service (APNs) or Firebase Cloud Messaging (FCM); when the app opens it syncs what it missed.
* Users, contacts and group membership live in a relational **User & Group DB**.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User sends a message to another user

The client sends a frame over its WebSocket. It includes a **client-generated id** so that a retry after a dropped connection does not create a duplicate:

```text
→ {"type": "send", "client_msg_id": "c-7f3a91", "conversation_id": 42, "body": "on my way"}
← {"type": "ack",  "client_msg_id": "c-7f3a91", "message_id": 81503345601, "seq": 1081}
← {"type": "message", "conversation_id": 42, "seq": 1081, "sender_id": 9,
   "body": "on my way", "sent_at": "2026-12-11T09:30:12Z"}          (to the recipient)
→ {"type": "delivered", "conversation_id": 42, "up_to_seq": 1081}   (from the recipient)
```

**Ordering.** We need every participant to see a conversation in the same order; we do not need a global order across conversations. Device clocks are unreliable, so the server assigns a **per-conversation sequence number** (`seq`). Each conversation is owned by exactly one Chat Service shard (chosen by [consistent hashing](supp:consistent-hashing) on `conversation_id`), which makes it the single writer for that conversation's sequence. To survive crashes the owner reserves sequence numbers in blocks (say 100 at a time) from durable storage; after a failover the new owner reserves a fresh block. That can leave **gaps**, but never duplicates, so clients must not treat a gap as a lost message — they simply ask for "everything after seq N". Ownership must be a **lease with a fencing epoch** (for example, recorded in a coordination service such as ZooKeeper or etcd): an old owner that was merely paused, not dead, must not keep assigning numbers from its old block after a new owner has taken over, or messages would appear "behind" positions clients have already read past. The globally unique `message_id` comes from a time-ordered generator ([unique ID generation](supp:unique-id-generation)).

**Durability before acknowledgement.** The sender's tick ("sent") means the message is persisted. The service writes to the Message Store first and only then acks and fans out.

```python
def handle_send(sender_id: int, frame: dict) -> dict:
    conv = conversations.get(frame["conversation_id"])
    if sender_id not in conv.members:
        raise PermissionError("not a member of this conversation")

    # Idempotency: a retried send gets the original ack, not a second message.
    # Check-then-act is safe only because this shard is the single writer for
    # the conversation and processes its sends one at a time.
    key = (sender_id, frame["client_msg_id"])
    if (previous_ack := dedupe.get(key)) is not None:
        return previous_ack

    seq = sequencer.next(conv.id)                  # single writer per conversation
    msg = Message(conv.id, seq, ids.next(), sender_id, frame["body"], utc_now())
    ack = {"type": "ack", "client_msg_id": frame["client_msg_id"],
           "message_id": msg.message_id, "seq": seq}

    # One atomic (logged-batch) quorum write stores the message, its dedupe entry
    # and a "fan out to inboxes" event, so a crash cannot leave one without the others.
    message_store.write(msg, dedupe=(key, ack), fanout_event=True)

    router.deliver(conv.members, msg)              # best-effort live push to online
    return ack                                     # devices, incl. sender's other devices
```

Notice what is *not* in the request path: writing one inbox entry per recipient. If the handler did that inline and crashed halfway, a retry would hit the dedupe entry and return early, and some recipients' offline devices would never learn about the message. Instead an **inbox fan-out worker** consumes the durable fan-out event and appends the inbox entries, retrying until all succeed (in Step 4 these events travel on the message event log). A repeated append is harmless because clients deduplicate by `(conversation_id, seq)`.

**Data model.** Messages are append-only, written at hundreds of thousands per second, and read back by conversation in reverse order. A wide-column store with an LSM-tree engine (Cassandra, ScyllaDB, HBase) suits this pattern ([wide column store](#wide-column-store), [storage engines](supp:storage-engines-and-indexes)). We partition by conversation **and** a bucket so a years-old busy group does not become one gigantic partition. Deriving the bucket from the sequence number (10,000 messages ≈ 2 MB per partition) means any message can be located from `(conversation_id, seq)` alone, which is exactly what an inbox entry or a history request carries. (Bucketing by time, as in Discord's write-up below, also works, but then every pointer must carry the time too.)

```sql
-- Cassandra CQL
CREATE TABLE messages (
    conversation_id bigint,
    bucket          int,          -- seq / 10000: bounds partition size, computable from seq
    seq             bigint,       -- per-conversation order
    message_id      bigint,       -- globally unique, time-ordered
    sender_id       bigint,
    body            blob,         -- ciphertext if end-to-end encrypted
    created_at      timestamp,
    PRIMARY KEY ((conversation_id, bucket), seq)
) WITH CLUSTERING ORDER BY (seq DESC);

CREATE TABLE user_inbox (
    user_id         bigint,
    inbox_seq       bigint,       -- per-user sequence, one per event for this user
    conversation_id bigint,
    seq             bigint,
    event_type      text,         -- message | receipt | membership
    PRIMARY KEY (user_id, inbox_seq)
) WITH default_time_to_live = 2592000;   -- 30 days
```

Users, contacts and groups are relational and comparatively small, so they stay in SQL:

```sql
CREATE TABLE conversations (
    id          BIGINT PRIMARY KEY,
    kind        VARCHAR(8) NOT NULL,          -- 'direct' | 'group'
    title       VARCHAR(128),
    created_at  TIMESTAMP NOT NULL
);
CREATE TABLE conversation_members (
    conversation_id BIGINT NOT NULL REFERENCES conversations(id),
    user_id         BIGINT NOT NULL,
    role            VARCHAR(8) NOT NULL DEFAULT 'member',
    joined_at       TIMESTAMP NOT NULL,
    PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX idx_members_user ON conversation_members (user_id);
```

**Routing.** `router.deliver` looks up each recipient's live sessions in the Session Registry (`session:{user_id}` → `{device_id: gateway_id}`) and forwards the message to those gateways. Devices with no session get a push notification instead. The notification is only a prompt ("new message from Ana" — with end-to-end encryption, an encrypted payload the app decrypts on the device); the platforms do not guarantee that a push wakes the app in the background, so the authoritative copy always arrives through sync when the app next connects.

History is a simple paginated read:

```text
GET /v1/conversations/42/messages?before_seq=1081&limit=50
```

### Use case: User comes back online and syncs missed messages

Every device stores a cursor: the highest `inbox_seq` it has processed. On (re)connect it sends that cursor, and the server streams every inbox entry after it, then hydrates the referenced messages from the Message Store:

```text
→ {"type": "sync", "device_id": "phone-1", "after_inbox_seq": 77120}
← {"type": "sync_batch", "events": [...], "next_inbox_seq": 77188, "more": false}
```

* **Who assigns `inbox_seq`?** Many conversation shards append to the same user's inbox concurrently. A cursor is only safe if entries become visible in `inbox_seq` order; otherwise a device could read entry 101, advance its cursor, and never see entry 100 that commits a moment later. So inboxes are owned by an **inbox service sharded by `user_id`**: one owner per user assigns `inbox_seq` and appends serially.
* Delivery is **at least once**: the gateway may push a message live *and* the same message may appear in the next sync. Clients deduplicate by `(conversation_id, seq)`, which makes delivery effectively exactly once from the user's point of view.
* The cursor only moves forward after the device has stored the batch locally, so a crash mid-sync just repeats the batch.
* A device that was offline for longer than the inbox TTL (30 days) falls back to reading recent history per conversation.
* A brand-new device (new phone) pages through recent history per conversation instead of replaying the inbox.

### Use case: User sees delivery and read receipts

Sending one receipt per message per recipient would add twice as many events as the deliveries themselves (Step 1 estimated up to 926,000 receipt events per second). Because a conversation is ordered, a receipt can be a **watermark**: "I have received everything up to seq 1081" covers every earlier message too.

```sql
CREATE TABLE read_state (
    conversation_id bigint,
    user_id         bigint,
    delivered_seq   bigint,     -- highest seq delivered to any of the user's devices
    read_seq        bigint,     -- highest seq the user has seen on screen
    PRIMARY KEY (conversation_id, user_id)
);
```

* The recipient's client sends `delivered` when it stores messages and `read` when the conversation is on screen, coalescing bursts (one receipt per conversation every second or so).
* Watermarks only move forward (`new = max(old, incoming)`), so duplicated or reordered receipts are harmless. A plain Cassandra write is last-write-wins, not max, so the update is applied by the conversation's owning shard, which already serializes that conversation's events.
* The Chat Service forwards the updated watermark to the sender's devices. In a group, "read" for a message means `read_seq ≥ seq` for every member; the sender's client computes this from the members' watermarks, which it fetches on demand when the user opens message info.

### Use case: User sends a message to a group

Groups reuse the same path with a larger recipient set. We choose **fan-out on write** with pointers: the message body is stored once in `messages`, and one small `user_inbox` row is written per member. For a 500-member group that is 500 pointer writes per message — acceptable because large groups are a small fraction of traffic, and it keeps reads (sync) cheap.

* The router groups recipients by gateway and sends **one** frame per gateway with a list of local recipients, rather than one network hop per member.
* Membership changes (join, leave) are themselves events in the conversation sequence, so every device applies them in the same order relative to messages.
* With end-to-end encryption the server cannot read the message, so each sender device encrypts for recipient devices. Encrypting the whole message separately for every member device is expensive in a large group; a common optimization, known as "sender keys", has each sender share a group key with members once (pairwise) and then encrypt each message only once. The server still routes, stores and orders the ciphertext exactly as above.

**Presence** is derived from connections. The gateway knows when a connection opens or closes, so it writes `presence:{user_id} = online` on connect and `last_seen = now` on disconnect, and refreshes a TTL lease (say every 5 minutes with a 10-minute TTL) so a crashed gateway's users expire to offline. Heartbeats every ~30 seconds detect dead connections at the gateway but are **not** written to the registry: 100 million connections pinging every 30 seconds would be 3.3 million writes per second, whereas lease refreshes every 5 minutes are about 333,000 per second spread across a sharded cluster. Presence is pushed only to users who currently have that contact's chat open; everyone else fetches it lazily.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Chat system: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Clients (devices)", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "L4 Load Balancer", "x": 1, "y": 3 },
    { "id": "gw", "type": "service", "label": "WS Gateway Fleet", "x": 2, "y": 3 },
    { "id": "bus", "type": "stream", "label": "Gateway Pub/Sub", "x": 3, "y": 1 },
    { "id": "chat", "type": "service", "label": "Chat Service (shards)", "x": 4, "y": 3 },
    { "id": "registry", "type": "cache", "label": "Session & Presence", "x": 5, "y": 1 },
    { "id": "users", "type": "sql", "label": "User/Group DB", "x": 7, "y": 1 },
    { "id": "log", "type": "stream", "label": "Message Event Log", "x": 6, "y": 3 },
    { "id": "msgs", "type": "nosql", "label": "Messages + Inboxes", "x": 5, "y": 5 },
    { "id": "push", "type": "worker", "label": "Push Workers", "x": 8, "y": 3 },
    { "id": "apns", "type": "external", "label": "APNs / FCM", "x": 9, "y": 5 },
    { "id": "cdn", "type": "cdn", "label": "CDN (media)", "x": 1, "y": 6 },
    { "id": "media", "type": "object-store", "label": "Media Store", "x": 3, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb", "label": "WSS" },
    { "from": "lb", "to": "gw" },
    { "from": "gw", "to": "registry", "label": "sessions" },
    { "from": "gw", "to": "chat", "label": "send" },
    { "from": "chat", "to": "registry", "label": "lookup" },
    { "from": "chat", "to": "users", "label": "membership" },
    { "from": "chat", "to": "msgs", "label": "persist" },
    { "from": "chat", "to": "bus", "label": "route" },
    { "from": "bus", "to": "gw", "label": "deliver" },
    { "from": "chat", "to": "log", "label": "events" },
    { "from": "log", "to": "msgs", "label": "inbox fan-out" },
    { "from": "log", "to": "push" },
    { "from": "push", "to": "apns" },
    { "from": "client", "to": "cdn", "label": "media" },
    { "from": "cdn", "to": "media" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat. The main ones here:

**1. Holding 100 million connections.** Gateways are stateful, which breaks the usual [horizontal scaling](#horizontal-scaling) story.

* Use a [layer 4 load balancer](#layer-4-load-balancing) (or DNS-based spreading) with least-connections; long-lived sockets make round robin uneven.
* Size gateways by concurrent connections and memory, not requests per second.
* Deploys and crashes cause **reconnect storms**: clients must reconnect with exponential backoff and jitter ([resilience patterns](supp:resilience-patterns)), and gateways should be drained gradually.
* Keep a long-polling fallback for networks that break WebSockets ([real-time communication](supp:real-time-communication#scaling-persistent-connections)).

**2. Routing between servers.** Rather than the Chat Service calling thousands of gateways directly, each gateway subscribes to its own topic on a **pub/sub bus**, and the router publishes to the topics of the gateways that hold the recipients. This decouples the services and lets either side scale independently ([event-driven architecture](supp:event-driven-architecture)). The trade-off is one more hop (a few milliseconds).

**3. Message store write throughput.** At ~700,000 messages per second at peak plus inbox pointers, a single database is out of the question.

* [Shard](#sharding) by `conversation_id`; the bucket in the partition key prevents hot, unbounded partitions in long-lived groups. Inboxes are partitioned by `user_id`.
* An LSM-based store turns these writes into sequential I/O; tune [consistency](#consistency-patterns) to quorum writes and reads (for example, replication factor 3, `QUORUM` both ways) so an acknowledged message is never "lost" by reading a stale replica.
* Recent messages are read far more than old ones; cache the last page of each active conversation ([cache-aside](#cache-aside)) and move old buckets to cheaper storage.

**4. Asynchronous side effects.** Inbox fan-out, push notifications, search indexing (if added later), abuse detection and analytics should not slow down the send path. Each stored fan-out event is relayed to a durable **message event log** (Kafka or similar), and separate consumers do the slow work ([message queues](#message-queues)). Relaying from the store, rather than having the Chat Service write to the database and Kafka as two separate steps, avoids the dual-write problem ([transactional outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)). If push providers throttle us, the queue absorbs the burst ([back pressure](#back-pressure)).

**5. Hot conversations and very large groups.** A 500-member group writing 500 inbox pointers per message is fine; a 100,000-member broadcast channel is not. For channels above a threshold, switch to **fan-out on read**: store the message once and let members pull the channel's sequence when they open it, while online members get a best-effort live push. This mirrors the celebrity problem in the primer's [Twitter timeline design](primer:solutions/system_design/twitter/README.md).

**6. Session registry and presence.** Shard Redis by `user_id`, keep it replicated, and accept that it is soft state: if a registry shard is lost, gateways re-register their connections and clients fall back to push plus sync. Presence fan-out is the hidden cost — only send it to interested viewers.

**7. Multiple regions.** Users connect to the nearest region via DNS. Each conversation has a **home region** that owns its sequence numbers; gateways in other regions forward sends there. This keeps ordering simple at the cost of extra latency for cross-region conversations ([multi-region](supp:multi-region-and-disaster-recovery)).

**8. Media.** Clients upload photos and videos directly to object storage with a pre-signed URL and send only the reference in the message; downloads go through a [CDN](#content-delivery-network) ([object storage](supp:blob-and-object-storage#upload-and-download-directly)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **What if the recipient's gateway crashes after the message is persisted but before it is pushed?** Nothing is lost: the message is in the store and in the recipient's inbox, so the device receives it on its next sync after reconnecting.
* **How do you guarantee no duplicates?** Idempotent sends keyed by `client_msg_id` on the server, and deduplication by `(conversation_id, seq)` on the client; delivery itself is at least once.
* **Why not order messages by timestamp?** Phone clocks drift and two messages can share a millisecond; a server-assigned per-conversation sequence is unambiguous.
* **How would you add message editing and deletion?** As new events in the conversation sequence (`edit seq=1081`, `delete seq=1081`) that clients apply on top of the original, rather than in-place updates that offline devices would miss.
* **How do you support multiple devices per user?** Each device has its own session and sync cursor; messages are routed to all of a user's devices, including the sender's other devices.
* **What changes with end-to-end encryption?** The server routes and stores opaque ciphertext and cannot run server-side search or moderation on content; key distribution per device becomes a new service.

### Common mistakes

* Treating the chat server like a stateless REST API and forgetting that someone must know *which* server holds each connection.
* Acknowledging the sender before the message is durably stored, or doing per-recipient fan-out inline so a crash halfway leaves some recipients without the message.
* Using client timestamps for ordering, or assuming sequence numbers have no gaps.
* Writing every heartbeat or presence change to a database.
* Sending one receipt per message instead of per-conversation watermarks.
* Ignoring offline users — push notifications and the sync protocol are half of the design.

## Source(s) and further reading

* [Real-Time Communication: Polling, Long Polling, WebSockets and SSE](supp:real-time-communication)
* [RFC 6455: The WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455)
* [The WhatsApp architecture Facebook bought for $19 billion](http://highscalability.com/blog/2014/2/26/the-whatsapp-architecture-facebook-bought-for-19-billion.html) — linked from the primer
* [Erlang at Facebook (Facebook chat)](http://www.erlang-factory.com/upload/presentations/31/EugeneLetuchy-ErlangatFacebook.pdf) — linked from the primer
* [How Discord stores billions of messages](https://discord.com/blog/how-discord-stores-billions-of-messages)
* [Signal protocol documentation](https://signal.org/docs/)
* [Apache Cassandra documentation](https://cassandra.apache.org/doc/latest/)
