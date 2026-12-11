// =============================================================================
// Supplementary lessons — topics the System Design Primer does not cover (or lists
// as "under development"). The lesson text lives in web/supplementary/*.md and is
// written for this platform, not taken from the repository. Every item defined here
// is flagged `supplementary: true` by the pipeline and labelled in the UI.
// IDs are permanent (progress is keyed by them).
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SUPP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supplementary');
const s = (id, file, title, extra) => ({ id, slug: file, title, refs: [`supp:${file}`], ...extra });

export const supplementaryLessons = {
  'consistent-hashing': s('consistent-hashing', 'consistent-hashing', 'Consistent Hashing', {
    difficulty: 'intermediate',
    prerequisites: ['sharding'],
    tags: ['interview', 'revision'],
    toolkit: ['sharding'],
    takeaways: [
      'With hash(key) mod N, changing N moves almost every key (about N/(N+1) of them).',
      'On a hash ring each key belongs to the next server clockwise, so adding or removing a server moves only about K/N keys.',
      'Virtual nodes even out the distribution, spread a failed server’s load, and let bigger machines take more keys.',
      'Hashing balances keys, not traffic: hot keys and range queries still need separate solutions.',
    ],
    checks: [
      { q: 'Going from 4 to 5 servers with hash(key) mod N, roughly what fraction of keys move?', options: ['About 20%', 'About 50%', 'About 80%', 'None'], answer: 2 },
      { q: 'What problem do virtual nodes mainly solve?', options: ['Hash collisions', 'Uneven load distribution across servers', 'Range queries', 'Clock skew'], answer: 1 },
    ],
  }),
  'unique-id-generation': s('unique-id-generation', 'unique-id-generation', 'Unique ID Generation', {
    difficulty: 'intermediate',
    prerequisites: ['sharding'],
    tags: ['interview'],
    takeaways: [
      'Once data is sharded, per-database auto-increment ids collide; choose a scheme by size, ordering and coordination needs.',
      'Snowflake ids pack a millisecond timestamp, a worker id and a per-millisecond sequence into 64 bits — time-ordered with no coordination per id.',
      'UUIDv4 is random (poor index locality); UUIDv7 and ULID put a timestamp first so they sort by creation time.',
      'Sequential ids are easy to enumerate: never treat an id as a secret.',
    ],
    checks: [
      { q: 'In a Snowflake id, what are the 12 low-order bits used for?', options: ['The worker id', 'A per-millisecond sequence number', 'A checksum', 'The region'], answer: 1 },
      { q: 'Why can random UUIDv4 primary keys hurt a B-tree index?', options: ['They are too short', 'Inserts land at random places in the index, causing page splits and poor locality', 'They cannot be indexed', 'They require a central server'], answer: 1 },
    ],
  }),
  'rate-limiting': s('rate-limiting', 'rate-limiting', 'Rate Limiting', {
    difficulty: 'intermediate',
    prerequisites: ['load-balancer', 'back-pressure', 'http'],
    tags: ['interview', 'revision'],
    toolkit: ['rate-limiter'],
    takeaways: [
      'Rate limits protect availability and fairness per client; rejected requests get HTTP 429 with Retry-After.',
      'Fixed windows are cheap but allow 2× bursts at boundaries; sliding window counters approximate a true sliding window cheaply.',
      'A token bucket allows bursts up to its capacity while enforcing an average rate; a leaky bucket smooths output to a constant rate.',
      'Distributed limiters need atomic counters (e.g. Redis INCR or a Lua script) and a fail-open or fail-closed decision.',
    ],
    checks: [
      { q: 'Which algorithm can let through up to twice the limit around a window boundary?', options: ['Token bucket', 'Sliding window log', 'Fixed window counter', 'Leaky bucket'], answer: 2 },
      { q: 'Which HTTP status code signals that a client exceeded its rate limit?', options: ['403', '409', '429', '503'], answer: 2 },
    ],
  }),
  'cache-eviction-failures': s('cache-eviction-failures', 'cache-eviction-and-failures', 'Cache Eviction, Stampedes and Hot Keys', {
    difficulty: 'intermediate',
    prerequisites: ['cache-aside', 'refresh-ahead'],
    tags: ['interview', 'revision'],
    toolkit: ['cache'],
    takeaways: [
      'Eviction policies (LRU, LFU, FIFO, random, TTL) decide what leaves a full cache; real systems use approximations and hybrids.',
      'A stampede happens when a hot key expires and every request rebuilds it; fix with request coalescing, leases, stale-while-revalidate or early refresh.',
      'Avalanches (mass expiry), penetration (lookups of missing keys) and hot keys each need their own mitigation: TTL jitter, negative caching or Bloom filters, and local or replicated copies.',
    ],
    checks: [
      { q: 'Requests for keys that do not exist keep bypassing the cache. What is this called, and what helps?', options: ['Stampede — add locks', 'Penetration — cache negative results or use a Bloom filter', 'Avalanche — use LRU', 'Hot key — shorten TTLs'], answer: 1 },
      { q: 'Why add random jitter to cache TTLs?', options: ['To save memory', 'So many keys do not expire at the same moment', 'To make eviction LRU', 'To encrypt values'], answer: 1 },
    ],
  }),
  'batch-stream-processing': s('batch-stream-processing', 'batch-and-stream-processing', 'Batch and Stream Processing', {
    difficulty: 'advanced',
    prerequisites: ['message-task-queues', 'event-driven-architecture'],
    tags: ['interview'],
    takeaways: [
      'MapReduce splits work into map, shuffle (group by key) and reduce, with data locality and re-execution for fault tolerance.',
      'Batch jobs process bounded data with high latency; stream processors handle unbounded events within seconds.',
      'Streaming needs event-time windows, watermarks for late data, checkpointed state, and idempotent sinks for effectively-once results.',
    ],
    checks: [
      { q: 'In MapReduce, what happens during the shuffle?', options: ['Input files are split', 'Map output is grouped by key and sent to reducers', 'Results are written to the database', 'Stragglers are killed'], answer: 1 },
      { q: 'What does a watermark tell a stream processor?', options: ['How much memory is free', 'That events older than a time T are no longer expected, so a window can be emitted', 'Which partition to read', 'The replication factor'], answer: 1 },
    ],
  }),
  'scatter-gather': s('scatter-gather', 'scatter-gather', 'Scatter-Gather', {
    difficulty: 'intermediate',
    prerequisites: ['sharding', 'microservices'],
    tags: ['interview'],
    takeaways: [
      'Scatter-gather sends a request to many shards or services in parallel and merges partial results.',
      'For top-k queries where each item lives on one shard, merge each shard’s local top k — the global answer is always among them; counts split across shards need more care.',
      'Fan-out multiplies tail latency; use timeouts with partial results, hedged requests and fewer shards per query.',
    ],
    checks: [
      { q: 'Each shard is slow on 1% of requests. A query hits 100 shards. Roughly how often is the query affected by at least one slow shard?', options: ['1%', '10%', '63%', '100%'], answer: 2 },
    ],
  }),
  'consensus-quorums': s('consensus-quorums', 'consensus-and-quorums', 'Quorums, Leader Election and Consensus', {
    difficulty: 'advanced',
    prerequisites: ['master-slave-replication', 'cap-theorem', 'consistency-patterns'],
    tags: ['interview'],
    takeaways: [
      'Two majorities always overlap, so a cluster of 2f+1 nodes tolerates f failures; that is why clusters have 3 or 5 members.',
      'With N replicas, W write acks and R read replies, W + R > N makes reads overlap the latest successful write.',
      'Leader election needs a majority plus leases and fencing tokens to avoid split brain; use ZooKeeper, etcd or Consul rather than building it.',
      'Raft elects a leader per term and commits log entries once a majority stores them.',
    ],
    checks: [
      { q: 'How many node failures can a 5-node consensus cluster tolerate?', options: ['1', '2', '3', '4'], answer: 1 },
      { q: 'With N = 3, which (W, R) pair guarantees reads overlap the latest successful write?', options: ['W=1, R=1', 'W=1, R=2', 'W=2, R=2', 'W=1, R=1 with sloppy quorums'], answer: 2 },
    ],
  }),
  'consistency-models': s('consistency-models', 'consistency-models-and-pacelc', 'Consistency Models and PACELC', {
    difficulty: 'advanced',
    prerequisites: ['consistency-patterns', 'consensus-quorums'],
    tags: ['interview', 'revision'],
    toolkit: ['cap'],
    takeaways: [
      'Consistency is a spectrum: linearizable, sequential, causal, session guarantees, eventual.',
      'Read-your-writes and monotonic reads fix most user-visible anomalies of eventual consistency cheaply.',
      'Replica consistency (CAP) and transaction isolation (ACID) are different axes; strict serializability combines both.',
      'PACELC: during a Partition choose Availability or Consistency; Else choose Latency or Consistency.',
    ],
    checks: [
      { q: 'A user edits their profile but sees the old version after refreshing. Which guarantee is missing?', options: ['Monotonic writes', 'Read your writes', 'Linearizable reads for all users', 'Serializable isolation'], answer: 1 },
      { q: 'What does the "E…L/C" half of PACELC describe?', options: ['Encryption vs latency', 'The latency vs consistency trade-off when there is no partition', 'Elections vs leaders', 'Errors vs logs'], answer: 1 },
    ],
  }),
  'distributed-transactions': s('distributed-transactions', 'distributed-transactions-and-idempotency', 'Distributed Transactions, Sagas and Idempotency', {
    difficulty: 'advanced',
    prerequisites: ['rdbms-acid', 'message-task-queues'],
    tags: ['interview'],
    takeaways: [
      'Two-phase commit gives atomicity across participants but blocks if the coordinator fails after prepare.',
      'Sagas use local transactions plus compensating actions; they give up isolation, so intermediate states are visible.',
      'The transactional outbox avoids the dual-write problem; consumers must be idempotent because delivery is at least once.',
      'Idempotency keys, deduplication tables and conditional writes make retries safe.',
    ],
    checks: [
      { q: 'What is the main weakness of two-phase commit?', options: ['It cannot roll back', 'Participants can block holding locks if the coordinator fails', 'It requires NoSQL', 'It loses data on success'], answer: 1 },
      { q: 'How do you get "exactly-once" effects with an at-least-once queue?', options: ['Acknowledge before processing', 'Make processing idempotent or deduplicate messages', 'Use UDP', 'Increase the TTL'], answer: 1 },
    ],
  }),
  'conflict-resolution': s('conflict-resolution', 'conflict-resolution', 'Conflict Resolution: Clocks, Versions and CRDTs', {
    difficulty: 'advanced',
    prerequisites: ['master-master-replication', 'consistency-models'],
    tags: ['interview'],
    takeaways: [
      'Last-write-wins is simple but silently drops concurrent writes and is vulnerable to clock skew.',
      'Lamport timestamps give a total order; vector clocks can tell whether two versions are concurrent.',
      'State-based CRDTs merge with commutative, associative, idempotent functions, so replicas converge whatever the order of syncs.',
    ],
    checks: [
      { q: 'Vector clocks {A:2, B:1} and {A:1, B:2} are…', options: ['Equal', 'Ordered: the first is newer', 'Concurrent', 'Invalid'], answer: 2 },
      { q: 'How does a G-Counter CRDT merge two replicas?', options: ['Sum all counts', 'Take the per-node maximum', 'Keep the newest timestamp', 'Ask the user'], answer: 1 },
    ],
  }),
  'storage-engines': s('storage-engines', 'storage-engines-and-indexes', 'Storage Engines and Indexes: B-Trees, LSM-Trees and Inverted Indexes', {
    difficulty: 'advanced',
    prerequisites: ['rdbms-acid', 'key-value-store', 'wide-column-store'],
    tags: ['interview'],
    takeaways: [
      'B-trees update fixed-size pages in place: fast reads and range scans, random writes.',
      'LSM-trees append to a memtable and immutable SSTables, compacting in the background: high write throughput, more read work (helped by Bloom filters).',
      'Inverted indexes map terms to postings lists and power full-text search; column stores suit analytics.',
    ],
    checks: [
      { q: 'Which engine turns writes into sequential appends followed by background compaction?', options: ['B-tree', 'LSM-tree', 'Hash index', 'R-tree'], answer: 1 },
      { q: 'A composite index on (country, city) helps which query most?', options: ['WHERE city = ?', 'WHERE country = ? AND city = ?', 'ORDER BY city only', 'Full-text search'], answer: 1 },
    ],
  }),
  'event-driven-architecture': s('event-driven-architecture', 'event-driven-architecture', 'Event-Driven Architecture: Pub/Sub, Logs, Event Sourcing and CQRS', {
    difficulty: 'intermediate',
    prerequisites: ['message-task-queues'],
    tags: ['interview'],
    toolkit: ['queue'],
    takeaways: [
      'Work queues deliver each message to one consumer; pub/sub delivers each event to every subscriber group.',
      'Log-based brokers retain events, order them per partition and let consumers replay by resetting offsets.',
      'Event sourcing stores events as the source of truth; CQRS builds separate, eventually consistent read models.',
    ],
    checks: [
      { q: 'In a Kafka-style log, where is ordering guaranteed?', options: ['Across the whole topic', 'Within a partition', 'Across all topics', 'Nowhere'], answer: 1 },
    ],
  }),
  'resilience-patterns': s('resilience-patterns', 'resilience-patterns', 'Resilience Patterns: Timeouts, Retries, Circuit Breakers and Bulkheads', {
    difficulty: 'intermediate',
    prerequisites: ['back-pressure', 'availability-patterns'],
    tags: ['interview'],
    takeaways: [
      'Every remote call needs a timeout; propagate deadlines down the call chain.',
      'Retry only transient failures of idempotent operations, with exponential backoff and jitter, at one layer.',
      'Circuit breakers fail fast while a dependency is down; bulkheads isolate resources; load shedding and fallbacks degrade gracefully.',
    ],
    checks: [
      { q: 'Three layers each make up to 3 attempts. One failing request at the top can cause up to how many calls at the bottom?', options: ['3', '9', '27', '81'], answer: 2 },
      { q: 'What does a circuit breaker do in the OPEN state?', options: ['Retries every call', 'Fails fast without calling the dependency', 'Queues calls forever', 'Restarts the dependency'], answer: 1 },
    ],
  }),
  observability: s('observability', 'observability', 'Observability: Metrics, Logs, Traces and SLOs', {
    difficulty: 'intermediate',
    prerequisites: ['availability-in-numbers'],
    tags: ['interview'],
    toolkit: ['availability'],
    takeaways: [
      'Metrics show trends, logs explain individual events, traces show where time goes across services.',
      'Watch latency percentiles, not averages, and aggregate histograms rather than averaging percentiles.',
      'An SLO defines an error budget (1 − SLO); alert on user-visible symptoms and burn rate.',
    ],
    checks: [
      { q: 'What is the monthly error budget for a 99.9% availability SLO?', options: ['About 4 minutes', 'About 44 minutes', 'About 8 hours', 'About 3 days'], answer: 1 },
    ],
  }),
  'real-time-communication': s('real-time-communication', 'real-time-communication', 'Real-Time Communication: Polling, Long Polling, WebSockets and SSE', {
    difficulty: 'intermediate',
    prerequisites: ['http', 'tcp', 'load-balancer'],
    tags: ['interview'],
    takeaways: [
      'Short polling is simple but wasteful; long polling holds requests open; SSE streams server→client over HTTP; WebSockets are full duplex.',
      'Persistent connections need gateway servers, a user→gateway registry and pub/sub between gateways.',
      'Clients reconnect with backoff and resume from the last message id; heartbeats detect dead connections.',
    ],
    checks: [
      { q: 'Which technique gives a one-directional server→client stream with automatic browser reconnection?', options: ['Short polling', 'Server-Sent Events', 'WebRTC', 'gRPC'], answer: 1 },
    ],
  }),
  'api-design-practices': s('api-design-practices', 'api-design-practices', 'API Design in Practice: Pagination, Versioning, gRPC and GraphQL', {
    difficulty: 'intermediate',
    prerequisites: ['rest', 'rpc-vs-rest'],
    tags: ['interview'],
    takeaways: [
      'Cursor (keyset) pagination is fast and stable for feeds; offset pagination is simple but slow on deep pages.',
      'Evolve APIs additively; version only for breaking changes; use ETags for caching and optimistic concurrency.',
      'gRPC suits typed, fast internal calls; GraphQL lets clients fetch exactly what they need but complicates caching.',
    ],
    checks: [
      { q: 'Why does offset pagination get slow on deep pages?', options: ['Cursors expire', 'The database still reads and discards all skipped rows', 'It needs GraphQL', 'It disables indexes'], answer: 1 },
      { q: 'Which status code reports a failed If-Match version check?', options: ['304', '409', '412', '422'], answer: 2 },
    ],
  }),
  'authentication-authorization': s('authentication-authorization', 'authentication-and-authorization', 'Authentication and Authorization', {
    difficulty: 'intermediate',
    prerequisites: ['security', 'http'],
    tags: ['interview'],
    takeaways: [
      'Store passwords with a slow salted hash (Argon2id, scrypt or bcrypt), add MFA and rate-limit login.',
      'Sessions are easy to revoke; JWTs verify without lookups but are signed, not encrypted, and hard to revoke.',
      'OAuth 2.0 delegates authorization (use Authorization Code + PKCE); OpenID Connect adds authentication.',
      'Check object ownership on every request — broken object level authorization is the top API risk.',
    ],
    checks: [
      { q: 'Which statement about JWTs is true?', options: ['The payload is encrypted', 'They are easy to revoke instantly', 'Anyone can read the payload; the signature only prevents tampering', 'They must be stored in the database'], answer: 2 },
      { q: 'Which OAuth 2.0 flow is recommended for single-page and mobile apps?', options: ['Implicit', 'Password grant', 'Authorization Code with PKCE', 'Client credentials'], answer: 2 },
    ],
  }),
  'multi-region-dr': s('multi-region-dr', 'multi-region-and-disaster-recovery', 'Multi-Region Architecture and Disaster Recovery', {
    difficulty: 'advanced',
    prerequisites: ['availability-patterns', 'replication-tradeoffs', 'dns'],
    tags: ['interview'],
    toolkit: ['availability'],
    takeaways: [
      'RTO is how long recovery may take; RPO is how much data may be lost. Both drive cost.',
      'DR strategies range from backup and restore through pilot light and warm standby to active-active.',
      'Active-active needs a conflict strategy (home regions, global consensus or CRDTs); replicas are not backups.',
    ],
    checks: [
      { q: 'Which objective measures how much data loss is acceptable?', options: ['RTO', 'RPO', 'SLA', 'TTL'], answer: 1 },
    ],
  }),
  'object-storage': s('object-storage', 'blob-and-object-storage', 'Blob and Object Storage', {
    difficulty: 'intermediate',
    prerequisites: ['rdbms-acid', 'cdn'],
    tags: ['interview'],
    takeaways: [
      'Keep metadata in a database and large payloads in an object store addressed by key.',
      'Pre-signed URLs and multipart uploads let clients transfer files directly, bypassing app servers.',
      'Durability comes from replication or erasure coding plus checksums; replicas still need versioning and backups.',
    ],
    checks: [
      { q: 'Why hand clients a pre-signed URL for uploads?', options: ['To encrypt the file', 'So large files go directly to the object store instead of through app servers', 'To skip authorization', 'To enable SQL joins'], answer: 1 },
    ],
  }),
  'geospatial-indexing': s('geospatial-indexing', 'geospatial-indexing', 'Geospatial Indexing: Geohash, Quadtrees and Friends', {
    difficulty: 'advanced',
    prerequisites: ['sharding', 'storage-engines'],
    tags: ['interview'],
    takeaways: [
      'Map 2-D locations to 1-D cell ids, fetch candidates from nearby cells, then filter by exact (haversine) distance.',
      'Geohash prefixes identify cells but nearby points can straddle boundaries — query the 8 neighbours too.',
      'Quadtrees adapt cell size to density; S2 and H3 offer global hierarchical cells; moving objects need in-memory, sharded indexes.',
    ],
    checks: [
      { q: 'Why query a geohash cell’s eight neighbours?', options: ['To save memory', 'Nearby points can fall into adjacent cells with different prefixes', 'Geohashes are random', 'To compute haversine distance'], answer: 1 },
    ],
  }),
  'probabilistic-data-structures': s('probabilistic-data-structures', 'probabilistic-data-structures', 'Probabilistic Data Structures: Bloom Filters, HyperLogLog and Count-Min Sketch', {
    difficulty: 'advanced',
    prerequisites: ['key-value-store', 'storage-engines'],
    tags: ['interview'],
    toolkit: ['bloom'],
    takeaways: [
      'A Bloom filter answers "definitely not" or "probably yes" — about 9.6 bits per item for a 1% false-positive rate.',
      'HyperLogLog estimates distinct counts in kilobytes with ~1% error, and sketches merge across shards and days.',
      'A count-min sketch estimates frequencies (never undercounting) and, with a heap, finds heavy hitters.',
    ],
    checks: [
      { q: 'Which errors can a Bloom filter make?', options: ['False negatives only', 'False positives only', 'Both', 'Neither'], answer: 1 },
      { q: 'Which structure estimates the number of unique visitors?', options: ['Bloom filter', 'Count-min sketch', 'HyperLogLog', 'Quadtree'], answer: 2 },
    ],
  }),
  'containers-orchestration': s('containers-orchestration', 'containers-and-orchestration', 'Containers, Orchestration and Autoscaling', {
    difficulty: 'intermediate',
    prerequisites: ['horizontal-scaling', 'microservices'],
    tags: ['interview'],
    toolkit: ['queue'],
    takeaways: [
      'Containers share the host kernel and start fast; images make stateless clones reproducible.',
      'Orchestrators reconcile declared desired state: deployments, services (discovery), probes, rescheduling on failure.',
      'Autoscale on the right signal (CPU, latency, queue depth) with headroom and stabilization; deploy with rolling, blue-green or canary releases.',
    ],
    checks: [
      { q: '4 replicas run at 90% CPU with a 60% target. How many replicas does the horizontal autoscaler want?', options: ['4', '5', '6', '8'], answer: 2 },
    ],
  }),
};

// Where each supplementary lesson sits in the curriculum.
export const placements = [
  { after: 'sharding', ids: ['consistent-hashing', 'unique-id-generation'] },
  { after: 'unique-id-generation', ids: ['scatter-gather'] },
  { after: 'refresh-ahead', ids: ['cache-eviction-failures'] },
  { after: 'rpc-vs-rest', ids: ['api-design-practices', 'real-time-communication'] },
  { after: 'security', ids: ['authentication-authorization'] },
  { module: 'nosql', chapter: { id: 'storage-internals', title: 'Storage internals and specialized data (supplementary)' }, ids: ['storage-engines', 'object-storage', 'geospatial-indexing', 'probabilistic-data-structures'] },
  { module: 'asynchronism', chapter: { id: 'events-and-processing', title: 'Events and data processing (supplementary)' }, ids: ['event-driven-architecture', 'batch-stream-processing'] },
  { module: 'apis-security', chapter: { id: 'protecting-services', title: 'Protecting services (supplementary)' }, ids: ['rate-limiting'] },
];

export const newModules = [
  {
    afterModule: 'asynchronism',
    module: {
      id: 'distributed-systems',
      slug: 'distributed-systems',
      title: 'Distributed Systems Deep Dive',
      supplementary: true,
      summary: 'Quorums and consensus, consistency models and PACELC, distributed transactions and sagas, conflict resolution and CRDTs.',
      why: 'The primer’s replication and CAP lessons stop short of how real systems agree, order writes and recover from conflicts.',
      outcomes: ['Reason about quorums and leader election', 'Choose a consistency model for a feature', 'Keep multi-service operations correct with sagas and idempotency'],
      chapters: [
        { id: 'agreement', title: 'Agreement and consistency', lessons: ['consensus-quorums', 'consistency-models'] },
        { id: 'correctness', title: 'Correctness under failure', lessons: ['distributed-transactions', 'conflict-resolution'] },
      ],
    },
  },
  {
    afterModule: 'apis-security',
    module: {
      id: 'reliability-operations',
      slug: 'reliability-and-operations',
      title: 'Reliability & Operations',
      supplementary: true,
      summary: 'Resilience patterns, observability and SLOs, containers and autoscaling, multi-region architecture and disaster recovery.',
      why: 'Designs are judged on how they behave in production: under failure, under load and during disasters.',
      outcomes: ['Stop cascading failures with timeouts, retries, circuit breakers and bulkheads', 'Define SLOs and useful alerts', 'Plan RTO/RPO and a multi-region strategy'],
      chapters: [
        { id: 'resilience', title: 'Resilience and visibility', lessons: ['resilience-patterns', 'observability'] },
        { id: 'operations', title: 'Running at scale', lessons: ['containers-orchestration', 'multi-region-dr'] },
      ],
    },
  },
];

// Learning-path additions (ids are inserted after the given anchor id, or appended).
export const pathAdditions = {
  interview: [
    { after: 'sharding', ids: ['consistent-hashing', 'unique-id-generation'] },
    { after: 'refresh-ahead', ids: ['cache-eviction-failures'] },
    { after: 'back-pressure', ids: ['event-driven-architecture', 'consensus-quorums', 'consistency-models', 'distributed-transactions'] },
    { after: 'rpc-vs-rest', ids: ['api-design-practices', 'real-time-communication', 'rate-limiting'] },
    { after: 'security', ids: ['authentication-authorization', 'resilience-patterns', 'probabilistic-data-structures', 'geospatial-indexing'] },
  ],
  revision: [
    { after: 'sharding', ids: ['consistent-hashing'] },
    { after: 'refresh-ahead', ids: ['cache-eviction-failures'] },
    { after: 'back-pressure', ids: ['consistency-models'] },
    { after: 'rpc-vs-rest', ids: ['rate-limiting'] },
  ],
};

export const supplementaryPath = {
  id: 'beyond-primer',
  title: 'Beyond the Primer',
  audience: 'Learners who have finished the primer’s topics and want the distributed-systems and production topics it does not cover.',
  objectives: ['Fill the gaps the primer lists as "under development"', 'Learn consensus, consistency models and distributed transactions', 'Cover production concerns: resilience, observability, multi-region'],
  difficulty: 'Intermediate → Advanced (supplementary content)',
  lessons: [
    'consistent-hashing', 'unique-id-generation', 'scatter-gather', 'cache-eviction-failures', 'rate-limiting',
    'storage-engines', 'probabilistic-data-structures', 'geospatial-indexing', 'object-storage',
    'event-driven-architecture', 'batch-stream-processing',
    'consensus-quorums', 'consistency-models', 'distributed-transactions', 'conflict-resolution',
    'api-design-practices', 'real-time-communication', 'authentication-authorization',
    'resilience-patterns', 'observability', 'containers-orchestration', 'multi-region-dr',
  ],
  extras: ['toolkit'],
};

/** Merge supplementary lessons into the primer curriculum (mutates modules and paths). */
export function applySupplementary(modules, paths) {
  const lesson = (id) => {
    const l = supplementaryLessons[id];
    if (!l) throw new Error(`Unknown supplementary lesson ${id}`);
    return l;
  };
  for (const { afterModule, module } of newModules) {
    const idx = modules.findIndex((m) => m.id === afterModule);
    modules.splice(idx + 1, 0, { ...module, chapters: module.chapters.map((c) => ({ ...c, lessons: c.lessons.map(lesson) })) });
  }
  for (const p of placements) {
    if (p.after) {
      for (const m of modules)
        for (const c of m.chapters) {
          const i = c.lessons.findIndex((l) => l.id === p.after);
          if (i >= 0) c.lessons.splice(i + 1, 0, ...p.ids.map(lesson));
        }
    } else {
      const m = modules.find((x) => x.id === p.module);
      m.chapters.push({ ...p.chapter, lessons: p.ids.map(lesson) });
    }
  }
  for (const [pathId, adds] of Object.entries(pathAdditions)) {
    const path = paths.find((x) => x.id === pathId);
    for (const a of adds) {
      const i = path.lessons.indexOf(a.after);
      if (i >= 0) path.lessons.splice(i + 1, 0, ...a.ids);
      else path.lessons.push(...a.ids);
    }
  }
  paths.push(supplementaryPath);
}


// -----------------------------------------------------------------------------
// Sidecar discovery: problems/*.json, ood/*.json and **/*.meta.json written per
// web/supplementary/AUTHORING.md are turned into curriculum items automatically.
// -----------------------------------------------------------------------------
const DIFF_ORDER = { beginner: 0, intermediate: 1, advanced: 2 };
export const discoveryWarnings = [];

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    discoveryWarnings.push(`${path.relative(SUPP_DIR, file)}: ${e.message}`);
    return null;
  }
}
function listDir(dir) {
  const full = path.join(SUPP_DIR, dir);
  return fs.existsSync(full) ? fs.readdirSync(full).sort() : [];
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function discoverSidecars() {
  const problems = [];
  for (const f of listDir('problems').filter((x) => x.endsWith('.json'))) {
    const slug = f.replace(/\.json$/, '');
    if (!fs.existsSync(path.join(SUPP_DIR, 'problems', `${slug}.md`))) continue;
    const j = readJson(path.join(SUPP_DIR, 'problems', f));
    if (!j?.id) continue;
    problems.push({ ...j, type: 'problem', slug, refs: [`supp:problems/${slug}`], prerequisites: j.prerequisites || [], tags: ['interview'] });
  }
  problems.sort((a, b) => (DIFF_ORDER[a.difficulty] ?? 1) - (DIFF_ORDER[b.difficulty] ?? 1) || a.title.localeCompare(b.title));

  const ood = [];
  for (const f of listDir('ood').filter((x) => x.endsWith('.json'))) {
    const slug = f.replace(/\.json$/, '');
    if (!fs.existsSync(path.join(SUPP_DIR, 'ood', `${slug}.md`)) || !fs.existsSync(path.join(SUPP_DIR, 'ood', `${slug}.py`))) continue;
    const j = readJson(path.join(SUPP_DIR, 'ood', f));
    if (!j?.id) continue;
    ood.push({ ...j, type: 'ood', slug: `x-${slug}`, refs: [`supp:ood/${slug}`], pyFile: `supplementary/ood/${slug}.py`, related: j.related || [], tags: ['interview'] });
  }
  ood.sort((a, b) => (DIFF_ORDER[a.difficulty] ?? 1) - (DIFF_ORDER[b.difficulty] ?? 1) || a.title.localeCompare(b.title));

  const lessons = [];
  if (fs.existsSync(SUPP_DIR)) {
    for (const full of walk(SUPP_DIR).filter((x) => x.endsWith('.meta.json')).sort()) {
      const relPath = path.relative(SUPP_DIR, full).split(path.sep).join('/');
      if (/^(problems|ood|data)\//.test(relPath)) continue;
      const name = relPath.replace(/\.meta\.json$/, '');
      if (!fs.existsSync(path.join(SUPP_DIR, `${name}.md`))) continue;
      const j = readJson(full);
      if (!j?.id || !j.placement) continue;
      lessons.push({ ...j, slug: name.split('/').pop().replace(/^\d+-/, ''), refs: [`supp:${name}`], prerequisites: j.prerequisites || [], tags: j.tags || [] });
    }
  }
  return { problems, ood, lessons };
}

export const paperNotesModule = {
  id: 'paper-notes',
  slug: 'paper-notes',
  title: 'Paper Notes',
  supplementary: true,
  summary: 'Plain-language notes on the classic papers the primer links to: GFS, MapReduce, Bigtable, Dynamo, Cassandra, Kafka and Spanner.',
  why: 'Interviewers borrow ideas from these systems constantly; knowing where each idea came from makes trade-offs concrete.',
  outcomes: ['Explain the core ideas of each landmark system', 'Borrow the right idea for a design question'],
  chapters: [{ id: 'papers', title: 'Classic papers', lessons: [] }],
};

/** Merge discovered sidecars (call after applySupplementary). */
export function applyDiscovered(modules, paths) {
  const { problems, ood, lessons } = discoverSidecars();
  const known = new Set(modules.flatMap((m) => m.chapters.flatMap((c) => c.lessons.map((l) => l.id))));
  const fresh = (x) => {
    if (known.has(x.id)) {
      discoveryWarnings.push(`duplicate id ${x.id} ignored`);
      return false;
    }
    known.add(x.id);
    return true;
  };

  const sd = modules.find((m) => m.id === 'system-design-problems');
  const newProblems = problems.filter(fresh);
  if (newProblems.length) {
    const i = sd.chapters.findIndex((c) => c.id === 'sd-more-practice');
    sd.chapters.splice(i < 0 ? sd.chapters.length : i, 0, { id: 'sd-supp-problems', title: 'More worked problems (supplementary)', lessons: newProblems });
  }
  const oodMod = modules.find((m) => m.id === 'object-oriented-design');
  const newOod = ood.filter(fresh);
  if (newOod.length) oodMod.chapters.push({ id: 'ood-supp-problems', title: 'More OOD problems (supplementary)', lessons: newOod });

  const papers = lessons.filter((l) => l.placement.newModule === 'paper-notes').filter(fresh);
  if (papers.length) {
    const idx = modules.findIndex((m) => m.id === 'real-world');
    modules.splice(idx + 1, 0, { ...paperNotesModule, chapters: [{ ...paperNotesModule.chapters[0], lessons: papers }] });
  }
  const placed = [];
  for (const l of lessons.filter((x) => !x.placement.newModule)) {
    if (!fresh(l)) continue;
    const p = l.placement;
    if (p.after) {
      let done = false;
      for (const m of modules)
        for (const c of m.chapters) {
          const i = c.lessons.findIndex((x) => x.id === p.after);
          if (i >= 0 && !done) {
            c.lessons.splice(i + 1, 0, l);
            done = true;
          }
        }
      if (done) placed.push(l.id);
      else discoveryWarnings.push(`${l.id}: placement after "${p.after}" not found`);
    } else if (p.module) {
      const m = modules.find((x) => x.id === p.module);
      if (!m) {
        discoveryWarnings.push(`${l.id}: module ${p.module} not found`);
        continue;
      }
      let ch = m.chapters.find((c) => c.id === p.chapter.id);
      if (!ch) {
        ch = { id: p.chapter.id, title: p.chapter.title, lessons: [] };
        const bi = p.beforeChapter ? m.chapters.findIndex((c) => c.id === p.beforeChapter) : -1;
        m.chapters.splice(bi < 0 ? m.chapters.length : bi, 0, ch);
      }
      ch.lessons.push(l);
      placed.push(l.id);
    }
  }

  const beyond = paths.find((x) => x.id === 'beyond-primer');
  const interview = paths.find((x) => x.id === 'interview');
  const lessonIds = [...papers.map((l) => l.id), ...placed];
  for (const id of lessonIds) if (!beyond.lessons.includes(id)) beyond.lessons.push(id);
  const addAfter = (pth, anchor, ids) => {
    const add = ids.filter((id) => !pth.lessons.includes(id));
    const i = pth.lessons.indexOf(anchor);
    if (i >= 0) pth.lessons.splice(i + 1, 0, ...add);
    else pth.lessons.push(...add);
  };
  addAfter(interview, 'interview-design-steps', lessonIds.filter((id) => id === 'interview-strategy'));
  addAfter(interview, 'cdn', lessonIds.filter((id) => id === 'url-to-page'));
  addAfter(interview, 'sd-sales-rank', newProblems.map((x) => x.id));
  addAfter(interview, 'ood-overview', lessonIds.filter((id) => ['ood-approach', 'oo-principles', 'design-patterns'].includes(id)));
  addAfter(interview, 'ood-online-chat', newOod.map((x) => x.id));
  paths.push({
    id: 'problem-practice',
    title: 'Problem Practice',
    audience: 'Candidates who know the building blocks and want to practise complete designs.',
    objectives: ['Work through every worked system design problem in practice mode', 'Practise the object-oriented design problems', 'Use mock interviews to simulate the real thing'],
    difficulty: 'Intermediate → Advanced',
    lessons: [
      'interview-approach', 'interview-design-steps', ...lessonIds.filter((id) => id === 'interview-strategy'), 'back-of-the-envelope',
      'sd-scaling-aws', 'sd-pastebin', 'sd-query-cache', 'sd-social-graph', 'sd-web-crawler', 'sd-twitter', 'sd-mint', 'sd-sales-rank', ...newProblems.map((x) => x.id),
      'ood-overview', ...lessonIds.filter((id) => id === 'ood-approach'),
      'ood-hash-map', 'ood-lru-cache', 'ood-deck-of-cards', 'ood-call-center', 'ood-parking-lot', 'ood-online-chat', ...newOod.map((x) => x.id),
    ],
    extras: ['mock', 'toolkit'],
  });
}
