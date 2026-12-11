# Design a Notification System

*Almost every product needs to tell users that something happened: an order shipped, a password changed, a friend replied, a sale started. A notification system is the shared platform that other teams call to do this. It decides which channels to use (mobile push, SMS, email, in-app), respects each user's preferences and quiet hours, renders localized content from templates, hands the message to third-party providers, retries when they fail, and does all of this without spamming anyone or sending the same alert twice. Most of the difficulty lies in reliability and policy rather than raw throughput.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Producer service** sends a notification to one user or a list of users through an API, naming a template, parameters, a category and a priority
* **Service** delivers through mobile push (APNs / FCM), SMS, email and an in-app inbox
* **User** manages preferences: opt out per category and channel, set quiet hours
* **Service** retries failed deliveries while suppressing duplicates, so the same notification reaches an address at most once in all but rare failure cases
* **Service** rate-limits notifications per user (frequency caps) and per provider
* **Producer service** queries the delivery status of a notification
* **Service** has high availability; critical notifications (security codes, payments) are delivered within seconds

#### Out of scope

* A campaign builder UI, audience segmentation and A/B testing
* Content personalization and send-time optimization with machine learning
* Running our own SMS gateways or mail servers (we use providers)

### Constraints and assumptions

#### State assumptions

* 500 million users, ~800 million registered devices
* 1 billion notifications per day, split by channel:
    * Push: 600 million
    * In-app: 250 million
    * Email: 130 million
    * SMS: 20 million
* Traffic is bursty: marketing sends and breaking-news style events cause peaks of about 10× the average
* A notification record (rendered payload plus metadata) is ~1 KB; status history is kept for 90 days
* Critical notifications must not wait behind bulk ones

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Average throughput: 1 billion / 86,400 s ≈ **11,600 notifications per second**
    * Cross-check with the primer's monthly conversion: 30 billion per month / 2.5 million s ≈ 12,000 per second
* Peak throughput: 10 × 11,600 ≈ **116,000 notifications per second**
* Per channel on average:
    * Push: 600 million / 86,400 ≈ 6,900 per second
    * Email: 130 million / 86,400 ≈ 1,500 per second
    * SMS: 20 million / 86,400 ≈ 230 per second (small, but by far the most expensive per message)
* Notification log: 1 billion × 1 KB = **1 TB per day**
    * 90-day retention: ~90 TB, or ~270 TB with 3× replication
* Status events (queued, sent, delivered, opened…): ~3 per notification × ~100 bytes ≈ 300 GB per day
* Idempotency keys: 1 billion per day × ~100 bytes ≈ 100 GB if kept for 24 hours — large enough that the key store must be sharded
* Preferences and devices: 500 million users × ~200 bytes ≈ 100 GB, plus 800 million devices × ~300 bytes ≈ 240 GB

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 billion per day ≈ 11,600 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Notification system: high-level design",
  "nodes": [
    { "id": "prod", "type": "client", "label": "Producer Services", "x": 0, "y": 3 },
    { "id": "api", "type": "service", "label": "Notification API", "x": 2, "y": 3 },
    { "id": "tmpl", "type": "sql", "label": "Templates DB", "x": 2, "y": 1 },
    { "id": "prefs", "type": "sql", "label": "Prefs & Devices DB", "x": 2, "y": 5 },
    { "id": "queue", "type": "queue", "label": "Channel Queues", "x": 4, "y": 3 },
    { "id": "workers", "type": "worker", "label": "Channel Workers", "x": 6, "y": 3 },
    { "id": "apns", "type": "external", "label": "APNs / FCM", "x": 8, "y": 1 },
    { "id": "sms", "type": "external", "label": "SMS Provider", "x": 8, "y": 3 },
    { "id": "email", "type": "external", "label": "Email Provider", "x": 8, "y": 5 },
    { "id": "log", "type": "nosql", "label": "Notification Log", "x": 6, "y": 5 }
  ],
  "edges": [
    { "from": "prod", "to": "api", "label": "POST" },
    { "from": "api", "to": "tmpl", "label": "render" },
    { "from": "api", "to": "prefs", "label": "resolve" },
    { "from": "api", "to": "queue", "label": "enqueue" },
    { "from": "queue", "to": "workers" },
    { "from": "workers", "to": "apns" },
    { "from": "workers", "to": "sms" },
    { "from": "workers", "to": "email" },
    { "from": "workers", "to": "log", "label": "status" }
  ]
}
```

* A **producer** (order service, security service, marketing tool) calls the **Notification API** with a template id and parameters — never with raw text, so content, translations and legal footers are managed in one place.
* The API checks the idempotency key, looks up the recipient's **preferences and devices**, renders the **template** for the user's locale and each chosen channel, and puts one job per (recipient, channel, address) on a **channel queue**.
* **Channel workers** call the provider for their channel (APNs/FCM for push, an SMS provider, an email provider) and record the outcome in the **notification log**. In-app notifications are written to the user's inbox and pushed over a live connection if the user is online.
* The queue is what makes the system reliable: producers get a fast `202 Accepted`, and provider slowness or outages turn into a growing queue rather than failed requests ([message queues](#message-queues), [asynchronism](#asynchronism)).

## Step 3: Design core components

> Dive into details for each core component.

### Use case: A producer service sends a notification

```text
POST /v1/notifications
Idempotency-Key: order-shipped-8812
{
  "recipients": {"user_ids": [123]},
  "template_id": "order_shipped",
  "params": {"order_id": "8812", "eta": "Friday"},
  "category": "transactional",
  "priority": "high",
  "channels": ["push", "email"]
}

202 Accepted
{"notification_id": "ntf_01JF3Q8Z6K", "status": "queued"}
```

* **Idempotency.** Producers retry on timeouts, so the same request may arrive twice. The API stores `(producer, Idempotency-Key) → notification_id` for 24 hours (an atomic "set if absent" in Redis or a unique index) and returns the original response on a repeat ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)). Mind the gap between "key stored" and "job enqueued": if the API crashes in between, a naive retry would get `202` for a notification that was never queued. Store the key with a `pending` state and switch it to `queued` only after the enqueue succeeds; a retry that finds an old `pending` key re-runs the enqueue (which is safe, because the workers deduplicate too).
* **Fan-out.** For a single user the API does the work inline. For a list of millions (a marketing send), it creates a *fan-out job* that pages through the recipients in batches of, say, 1,000 and enqueues them, so one huge request cannot block the API.
* **Channel selection.** Use the requested channels, intersected with what the template supports and what the user allows. If a user has no registered device, push falls back to the next channel the template specifies.

Templates, preferences and devices are relational and read-heavy:

```sql
CREATE TABLE templates (
    template_id  VARCHAR(64)  NOT NULL,
    version      INT          NOT NULL,
    channel      VARCHAR(8)   NOT NULL,   -- push | sms | email | in_app
    locale       VARCHAR(16)  NOT NULL,   -- e.g. en-US, fr-FR
    subject      VARCHAR(255),
    body         TEXT         NOT NULL,   -- "Order {{order_id}} arrives {{eta}}"
    category     VARCHAR(32)  NOT NULL,   -- security | transactional | social | marketing
    PRIMARY KEY (template_id, version, channel, locale)
);

CREATE TABLE user_settings (
    user_id      BIGINT PRIMARY KEY,
    locale       VARCHAR(16) NOT NULL,
    timezone     VARCHAR(64) NOT NULL,    -- IANA name, e.g. Europe/Paris
    quiet_start  TIME,
    quiet_end    TIME,
    email        VARCHAR(255),
    phone_e164   VARCHAR(16)
);

CREATE TABLE user_preferences (
    user_id   BIGINT      NOT NULL,
    category  VARCHAR(32) NOT NULL,
    channel   VARCHAR(8)  NOT NULL,
    enabled   BOOLEAN     NOT NULL,
    PRIMARY KEY (user_id, category, channel)
);

CREATE TABLE devices (
    device_id   BIGINT PRIMARY KEY,
    user_id     BIGINT       NOT NULL,
    platform    VARCHAR(8)   NOT NULL,    -- ios | android | web
    push_token  VARCHAR(512) NOT NULL UNIQUE,
    last_seen   TIMESTAMP    NOT NULL
);
CREATE INDEX idx_devices_user ON devices (user_id);
```

The notification log is append-heavy and queried by id or by user, so it fits a [wide-column or key-value store](#nosql):

```text
notification:{notification_id}   -> {producer, user_id, template_id, category, created_at}
delivery:{notification_id}:{channel}:{address_hash} -> [(status, timestamp, provider_msg_id), ...]
inbox:{user_id}                  -> sorted by created_at: in-app notifications (read/unread)
```

### Use case: Service applies preferences, quiet hours and rate limits

Before enqueuing a job, the fan-out step decides whether to send now, later, or not at all. Critical categories bypass quiet hours and frequency caps (nobody wants their login code delayed until 8 a.m.); the user can never opt out of security alerts.

```python
from datetime import datetime, time
from zoneinfo import ZoneInfo

CRITICAL = {"security", "transactional"}


def in_quiet_hours(t: time, start: time | None, end: time | None) -> bool:
    if start is None or end is None:
        return False
    return start <= t < end if start <= end else (t >= start or t < end)  # may span midnight


def decide(user, category: str, channel: str, now_utc: datetime) -> str:
    """Return 'send', 'defer' or 'drop' for one user and channel."""
    if category != "security" and not prefs.enabled(user.id, category, channel):
        return "drop"                                         # user opted out
    if category in CRITICAL:
        return "send"
    local = now_utc.astimezone(ZoneInfo(user.timezone)).time()
    if in_quiet_hours(local, user.quiet_start, user.quiet_end):
        return "defer"                                        # re-enqueue for quiet_end
    if not limiter.allow(f"cap:{user.id}:{category}", limit=3, window_seconds=86_400):
        return "drop"                                         # frequency cap reached
    return "send"
```

* **Per-user frequency caps** (here, at most 3 notifications per day in each non-critical category; real limits are tuned per category) use a sliding-window or fixed-window counter in Redis keyed by user and category.
* **Per-provider rate limits** protect us from being throttled or blocked by providers, and protect the SMS budget. Each worker takes a token from a shared [token bucket](supp:rate-limiting#token-bucket) per provider before calling it; if none is available, the job waits in the queue instead of failing.
* **Deferred** jobs go to a delay queue (or a scheduler table indexed by `deliver_at`) and are re-enqueued when quiet hours end.

### Use case: Channel workers deliver with retries, without duplicates

Delivery to an external provider is a network call that can time out *after* the provider has accepted the message, so exactly-once delivery is impossible to guarantee in general. We aim for **at-least-once delivery with deduplication**, which makes duplicates rare:

```python
import random

RETRYABLE = {"timeout", "rate_limited", "provider_5xx"}
MAX_ATTEMPTS = 6
LEASE_S = 300


def process(job) -> None:
    key = f"sent:{job.notification_id}:{job.channel}:{job.address_hash}"
    # A short lease: if this worker dies mid-send, another may retry after 5 minutes.
    if not dedupe.set_if_absent(key, "in_flight", ttl_seconds=LEASE_S):
        if dedupe.get(key) == "sent":
            return                               # duplicate job: already delivered
        # Another worker holds the lease. Do not drop the job: that worker may have
        # crashed before sending. Check again once the lease could have expired.
        delay_queue.put(job, delay_seconds=LEASE_S)
        return
    try:
        result = providers[job.channel].send(job.address, job.payload)
    except ProviderError as err:
        dedupe.delete(key)
        if err.kind == "invalid_address":        # e.g. app uninstalled, token unregistered
            devices.disable(job.address)
            status.record(job, "failed_permanent", err.kind)
        elif err.kind in RETRYABLE and job.attempt < MAX_ATTEMPTS:
            delay = min(3600, 30 * 2 ** job.attempt) * random.uniform(0.5, 1.0)
            delay_queue.put(job.next_attempt(), delay_seconds=delay)
            status.record(job, "retrying", err.kind)
        else:
            dead_letters.put(job)                # inspected and replayed by operators
            status.record(job, "failed", err.kind)
        return
    dedupe.set(key, "sent", ttl_seconds=86_400)
    status.record(job, "sent", result.provider_message_id)
```

* **Classify errors.** Retry transient failures (timeouts, 5xx, 429) with exponential backoff and jitter (with `attempt` counting from 0: 30 s, 1, 2, 4, 8 and 16 minutes before jitter, so up to about half an hour of retrying in total) ([retries](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)); never retry permanent ones (invalid token, unsubscribed address, malformed payload). Providers report unregistered push tokens, and we delete them so we stop paying for dead devices.
* **Dead-letter queue.** After the last attempt, jobs go to a DLQ with the error so they can be inspected and replayed.
* **Priorities.** Each channel has separate queues per priority, with a dedicated worker pool (or reserved capacity) for the high-priority queue. A 50-million-user marketing send can then never delay a two-factor code — as long as the high-priority queue also gets its own share of the provider rate limit.
* **Expiry.** Jobs carry a `deliver_before` time; a "your driver is arriving" push that is 20 minutes late is dropped rather than sent.

### Use case: Producer queries delivery status

Status flows back from several places: the worker records `sent`; providers call our webhooks for `delivered`, `bounced` or `complained` (email) and delivery reports (SMS); the client app reports `opened` for push and in-app. All of these are appended as events to the log, and the API returns the timeline:

```text
GET /v1/notifications/ntf_01JF3Q8Z6K
{"notification_id": "ntf_01JF3Q8Z6K",
 "deliveries": [
   {"channel": "push",  "status": "opened",    "at": "2026-12-11T09:30:15Z"},
   {"channel": "email", "status": "delivered", "at": "2026-12-11T09:30:19Z"}]}
```

Hard bounces and spam complaints automatically disable the email address — continuing to send to them hurts the sender reputation that every other email depends on.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Notification system: scaled design",
  "nodes": [
    { "id": "prod", "type": "client", "label": "Producer Services", "x": 0, "y": 3 },
    { "id": "api", "type": "service", "label": "Notification API", "x": 1, "y": 3 },
    { "id": "idem", "type": "cache", "label": "Idempotency Keys", "x": 1, "y": 1 },
    { "id": "fanout", "type": "worker", "label": "Fan-out & Render", "x": 3, "y": 3 },
    { "id": "pcache", "type": "cache", "label": "Prefs/Template Cache", "x": 3, "y": 1 },
    { "id": "prefsdb", "type": "sql", "label": "Prefs DB (sharded)", "x": 3, "y": 5 },
    { "id": "queues", "type": "queue", "label": "Priority Queues", "x": 5, "y": 3 },
    { "id": "sched", "type": "scheduler", "label": "Delay Scheduler", "x": 5, "y": 6 },
    { "id": "workers", "type": "worker", "label": "Channel Workers", "x": 7, "y": 3 },
    { "id": "limiter", "type": "cache", "label": "Rate Limiter", "x": 7, "y": 1 },
    { "id": "dlq", "type": "queue", "label": "Dead-letter Queue", "x": 7, "y": 5 },
    { "id": "providers", "type": "external", "label": "Push/SMS/Email APIs", "x": 9, "y": 3 },
    { "id": "events", "type": "stream", "label": "Delivery Events", "x": 9, "y": 5 },
    { "id": "log", "type": "nosql", "label": "Status Store", "x": 9, "y": 7 }
  ],
  "edges": [
    { "from": "prod", "to": "api" },
    { "from": "api", "to": "idem", "label": "dedupe" },
    { "from": "api", "to": "fanout", "label": "jobs" },
    { "from": "fanout", "to": "pcache" },
    { "from": "fanout", "to": "prefsdb", "label": "cache miss" },
    { "from": "fanout", "to": "queues" },
    { "from": "queues", "to": "workers" },
    { "from": "workers", "to": "limiter", "label": "take token" },
    { "from": "workers", "to": "providers", "label": "send" },
    { "from": "workers", "to": "events", "label": "sent / failed" },
    { "from": "workers", "to": "dlq", "label": "give up" },
    { "from": "workers", "to": "sched", "label": "retry later" },
    { "from": "sched", "to": "queues", "label": "re-enqueue" },
    { "from": "providers", "to": "events", "label": "webhooks" },
    { "from": "events", "to": "log" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Load test with a realistic burst (a 50-million-recipient send) and fix what breaks first.

**1. Bursts overwhelm downstream providers.** Peaks are ~116,000 per second, but providers and our budget cap what we can send. The queue is the shock absorber; workers pull at the rate the token buckets allow ([back pressure](#back-pressure)). Use a durable, partitioned log or queue (Kafka, SQS, RabbitMQ) with separate topics per channel and priority so that one slow provider only backs up its own channel — a [bulkhead](supp:resilience-patterns#bulkheads).

**2. Preference and template lookups.** Every notification reads preferences, settings, devices and a template. Cache them with [cache-aside](#cache-aside) (templates change rarely and can be cached in-process; preferences in Redis with invalidation on update). [Shard](#sharding) the preferences database by `user_id`; it is read-mostly, so add [read replicas](#master-slave-replication).

**3. Fan-out of huge sends.** Split a large send into many batch jobs processed in parallel by the fan-out workers. Spread marketing sends over a window (for example, an hour) to smooth the peak, and send in each user's local time where that matters.

**4. Provider outages.** Wrap each provider in a [circuit breaker](supp:resilience-patterns#circuit-breakers). For SMS and email, keep a secondary provider and fail over when the breaker opens; for push there is only one provider per platform, so jobs wait in the queue (until their `deliver_before`) instead.

**5. Idempotency and status stores.** Idempotency keys (~100 GB/day) live in a sharded Redis cluster with TTLs; losing a shard risks only a small number of duplicates, which is the accepted trade-off. Status events go to a [stream](supp:event-driven-architecture) and are written in batches to a wide-column store partitioned by `notification_id`, with a 90-day TTL. Aggregate open and delivery rates per template in a separate analytics pipeline ([batch and stream processing](supp:batch-and-stream-processing)).

**6. Exactly-once is not on offer.** Between "provider accepted" and "we recorded sent" there is always a window where a crash causes a resend. Keep it small with short leases and provider-side idempotency keys where a provider supports them, and design content so an occasional duplicate is harmless.

**7. Availability.** All components except the providers are stateless or replicated; run them in at least two availability zones. The API's only synchronous dependency should be the idempotency store and the queue — everything else can lag without losing data ([availability patterns](#availability-patterns)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How do you avoid notifying a user about something they already saw?** Producers can attach a `collapse_key`; workers drop or replace pending jobs with the same key, and both APNs and FCM support collapsing on the device.
* **How do you support scheduled notifications ("remind me at 9 a.m.")?** Store them in a scheduler table indexed by `deliver_at`, sharded by time; a poller enqueues due rows, using the same idempotency key so a double poll cannot double-send.
* **How do you send to a user who is in the app right now?** Deliver in-app over the live WebSocket/SSE connection ([real-time communication](supp:real-time-communication)) and suppress the matching push.
* **What if a producer has a bug and sends a million notifications in a loop?** Per-producer quotas at the API, per-user frequency caps, and an emergency kill switch per template.
* **How do you handle unsubscribe links in email?** A signed, per-user token in the link updates `user_preferences` without requiring login; bulk mail should also offer one-click unsubscribe through the `List-Unsubscribe` and `List-Unsubscribe-Post` headers ([RFC 8058](https://www.rfc-editor.org/rfc/rfc8058)), which mailbox providers can show as an unsubscribe button.

### Common mistakes

* Calling providers synchronously from the API, so a provider outage becomes an outage for every producer.
* Claiming exactly-once delivery to third-party providers.
* One shared queue for everything, letting marketing traffic delay security codes.
* Retrying permanent errors forever, or never cleaning up invalid device tokens.
* Forgetting time zones for quiet hours, and forgetting that critical alerts must bypass them.
* Leaving out preferences and opt-out entirely — they are legal requirements in many countries, not just nice-to-haves.

## Source(s) and further reading

* [Apple User Notifications documentation](https://developer.apple.com/documentation/usernotifications)
* [Firebase Cloud Messaging documentation](https://firebase.google.com/docs/cloud-messaging)
* [RFC 8030: Generic Event Delivery Using HTTP Push (Web Push)](https://www.rfc-editor.org/rfc/rfc8030)
* [Exponential Backoff and Jitter (AWS Architecture Blog)](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
* [Designing robust and predictable APIs with idempotency (Stripe)](https://stripe.com/blog/idempotency)
* [Rate limiting](supp:rate-limiting) and [Distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)
