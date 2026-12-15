// System design topic map from the vendored, unmodified copy of awesome-system-design-resources
// (GPL-3.0, by Ashish Pratap Singh) in ../../sources/awesome-system-design-resources.
// See sources/README.md and planning/DECISIONS.md D-029.
//
// The upstream repository is a curated link list (README.md), two images and small reference
// implementations. The site uses it three ways:
//   1. The README is rendered unmodified on /docs/awesome-system-design-resources.
//   2. Its topic structure becomes the Topic map (/topics): every README link is mapped below to
//      the lessons, problems and paper notes that teach it here (TOPICS). The linked articles
//      themselves (mostly algomaster.io) are third-party, copyrighted pages: the site links to them
//      and never copies them. The in-depth lessons are original writing in web/supplementary/topics/.
//   3. The Python implementations are shown under the matching lessons (CODE), unmodified, with
//      notes on their defects and corrected versions in web/supplementary/asdr-code/.
// Item ids are permanent; never derive them from titles.

export const ASDR_ROOT = 'sources/awesome-system-design-resources';
export const ASDR_REPO = 'https://github.com/ashishps1/awesome-system-design-resources';
// The upstream commit the vendored copy was taken from (also recorded in sources/README.md).
export const ASDR_COMMIT = 'a2b05176b75e3baa90cc975d3c993b353a8f96f9';
export const ASDR_ORIGIN = 'awesome-sdr';
export const asdrReadme = `${ASDR_ROOT}/README.md`;

// README link text -> item ids that teach the topic on this site (primer lessons first, then the
// in-depth supplementary lessons, then problems). An empty list means "external reading only".
// Every link in the README must appear here: the build fails on an unmapped link.
export const TOPICS = {
  // Core concepts
  Scalability: ['performance-vs-scalability', 'scaling-in-depth'],
  Availability: ['availability-patterns', 'availability-in-numbers', 'reliability-fault-tolerance'],
  Reliability: ['reliability-fault-tolerance'],
  SPOF: ['reliability-fault-tolerance'],
  'Latency vs Throughput vs Bandwidth': ['latency-vs-throughput', 'networking-fundamentals', 'design-tradeoffs'],
  'Consistent Hashing': ['consistent-hashing'],
  'CAP Theorem': ['cap-theorem', 'consistency-models'],
  Failover: ['availability-patterns', 'reliability-fault-tolerance'],
  'Fault Tolerance': ['reliability-fault-tolerance', 'resilience-patterns'],
  // Networking
  'OSI Model': ['communication-osi', 'networking-fundamentals'],
  'IP Addresses': ['networking-fundamentals'],
  'Domain Name System (DNS)': ['dns', 'dns-in-depth'],
  'Proxy vs Reverse Proxy': ['reverse-proxy', 'load-balancing-algorithms'],
  'HTTP/HTTPS': ['http', 'http-and-https'],
  'TCP vs UDP': ['tcp', 'udp', 'networking-fundamentals'],
  'Load Balancing': ['load-balancer', 'lb-layer-4-7', 'load-balancing-algorithms'],
  Checksums: ['networking-fundamentals'],
  // APIs
  APIs: ['api-design-practices', 'api-gateway-graphql-webhooks'],
  'API Gateway': ['api-gateway-graphql-webhooks'],
  'REST vs GraphQL': ['rest', 'api-gateway-graphql-webhooks'],
  WebSockets: ['real-time-communication'],
  Webhooks: ['api-gateway-graphql-webhooks'],
  Idempotency: ['distributed-transactions'],
  'Rate limiting': ['rate-limiting', 'sd-x-api-rate-limiter'],
  'API Design': ['rest', 'api-design-practices'],
  // Databases
  'Databases Types': ['nosql-basics', 'key-value-store', 'document-store', 'wide-column-store', 'graph-database', 'sql-or-nosql'],
  'ACID Transactions': ['rdbms-acid', 'transactions-isolation'],
  'SQL vs NoSQL': ['sql-or-nosql'],
  'Database Scaling': ['federation', 'replication-in-depth', 'partitioning-in-depth'],
  'Database Indexes': ['sql-tuning', 'storage-engines'],
  'Database Partitioning': ['federation', 'partitioning-in-depth'],
  'Database Sharding': ['sharding', 'partitioning-in-depth'],
  'Database Replication': ['master-slave-replication', 'master-master-replication', 'replication-in-depth'],
  'Bloom Filters': ['probabilistic-data-structures'],
  // Caching
  'Caching 101': ['cache-fundamentals', 'cache-locations', 'distributed-caching'],
  'Caching Strategies': ['cache-aside', 'write-through', 'write-behind', 'refresh-ahead', 'distributed-caching'],
  'Cache Eviction Policies': ['cache-eviction-failures'],
  'Distributed Caching': ['distributed-caching'],
  'Content Delivery Network (CDN)': ['cdn', 'cdn-in-depth'],
  // Asynchronous communication
  'Pub/Sub': ['messaging-in-depth', 'event-driven-architecture'],
  'Message Queues': ['message-task-queues', 'messaging-in-depth'],
  'Message Brokers': ['messaging-in-depth'],
  'Change Data Capture (CDC)': ['messaging-in-depth'],
  // Distributed systems and microservices
  HeartBeats: ['membership-and-discovery'],
  'Service Discovery': ['microservices', 'membership-and-discovery'],
  'Consensus Algorithms': ['consensus-quorums'],
  'Distributed Locking': ['distributed-locking'],
  'Gossip Protocol': ['membership-and-discovery'],
  'Circuit Breaker': ['resilience-patterns'],
  'Disaster Recovery': ['multi-region-dr'],
  'Distributed Tracing': ['observability'],
  // Architectural patterns
  'Client-Server Architecture': ['architectural-styles'],
  'Microservices Architecture': ['microservices', 'architectural-styles'],
  'Serverless Architecture': ['architectural-styles'],
  'Event-Driven Architecture': ['event-driven-architecture', 'architectural-styles'],
  'Peer-to-Peer (P2P) Architecture': ['architectural-styles'],
  // Trade-offs
  'Top 15 Tradeoffs': ['design-tradeoffs'],
  'Vertical vs Horizontal Scaling': ['horizontal-scaling', 'scaling-in-depth'],
  'Concurrency vs Parallelism': ['design-tradeoffs'],
  'Long Polling vs WebSockets': ['real-time-communication'],
  'Batch vs Stream Processing': ['batch-stream-processing'],
  'Stateful vs Stateless Design': ['scaling-in-depth'],
  'Strong vs Eventual Consistency': ['consistency-patterns', 'consistency-models'],
  'Read-Through vs Write-Through Cache': ['distributed-caching'],
  'Push vs Pull Architecture': ['design-tradeoffs'],
  'REST vs RPC': ['rpc-vs-rest'],
  'Synchronous vs. asynchronous communications': ['asynchronism-overview', 'design-tradeoffs'],
  'Latency vs Throughput': ['latency-vs-throughput', 'design-tradeoffs'],
  // Interview method (a linked ## heading in the README)
  'How to Answer a System Design Interview Problem': ['interview-approach', 'interview-design-steps', 'interview-strategy'],
  // Interview problems: worked problems here that cover the same (or a closely related) prompt
  'Design URL Shortener like TinyURL': ['sd-pastebin'],
  'Design Autocomplete for Search Engines': ['sd-x-typeahead-autocomplete'],
  'Design Load Balancer': ['sd-x-load-balancer', 'load-balancing-algorithms'],
  'Design Content Delivery Network (CDN)': ['sd-x-content-delivery-network', 'cdn-in-depth'],
  'Design Parking Garage': ['sd-x-parking-garage-system'],
  'Design Vending Machine': ['sd-x-vending-machine-fleet'],
  'Design Distributed Key-Value Store': ['sd-x-distributed-key-value-store'],
  'Design Distributed Cache': ['sd-x-distributed-cache-service', 'sd-query-cache', 'distributed-caching'],
  'Design Authentication System': ['sd-x-authentication-service', 'authentication-authorization'],
  'Design Unified Payments Interface (UPI)': ['sd-x-upi-payments', 'sd-x-payment-system'],
  'Design WhatsApp': ['sd-x-chat-system'],
  'Design Spotify': ['sd-x-music-streaming'],
  'Design Instagram': ['sd-x-photo-sharing', 'sd-twitter'],
  'Design Notification Service': ['sd-x-notification-system'],
  'Design Distributed Job Scheduler': ['sd-x-job-scheduler'],
  'Design Tinder': ['sd-x-dating-app'],
  'Design Facebook': ['sd-x-news-feed', 'sd-social-graph', 'sd-twitter'],
  'Design Twitter': ['sd-twitter'],
  'Design Reddit': ['sd-x-social-news-site'],
  'Design Netflix': ['sd-x-video-streaming'],
  'Design Youtube': ['sd-x-video-streaming'],
  'Design Google Search': ['sd-x-web-search-engine', 'sd-web-crawler'],
  'Design E-commerce Store like Amazon': ['sd-x-ecommerce-marketplace', 'sd-sales-rank'],
  'Design TikTok': ['sd-x-video-streaming'],
  'Design Shopify': ['sd-x-multi-tenant-ecommerce'],
  'Design Airbnb': ['sd-x-hotel-reservation'],
  'Design Rate Limiter': ['sd-x-api-rate-limiter'],
  'Design Distributed Message Queue like Kafka': ['sd-x-distributed-message-queue'],
  'Design Flight Booking System': ['sd-x-flight-booking', 'sd-x-ticket-booking'],
  'Design Online Code Editor': ['sd-x-online-code-editor'],
  'Design an Analytics Platform (Metrics & Logging)': ['sd-x-metrics-monitoring'],
  'Design Payment System': ['sd-x-payment-system'],
  'Design a Digital Wallet': ['sd-x-digital-wallet', 'sd-x-payment-system'],
  'Design Location Based Service like Yelp': ['sd-x-nearby-places'],
  'Design Uber': ['sd-x-ride-hailing'],
  'Design Food Delivery App like Doordash': ['sd-x-food-delivery', 'sd-x-ride-hailing'],
  'Design Google Docs': ['sd-x-collaborative-editor'],
  'Design Google Maps': ['sd-x-maps-navigation', 'geospatial-indexing'],
  'Design Zoom': ['sd-x-video-conferencing'],
  'Design File Sharing System like Dropbox': ['sd-x-file-sync'],
  'Design Ticket Booking System like BookMyShow': ['sd-x-ticket-booking'],
  'Design Distributed Web Crawler': ['sd-web-crawler'],
  'Design Code Deployment System': ['sd-x-code-deployment-system'],
  'Design Distributed Cloud Storage like S3': ['sd-x-object-storage-service', 'object-storage'],
  'Design Distributed Locking Service': ['sd-x-distributed-lock-service', 'distributed-locking'],
  // Engineering articles and papers
  'How Discord stores trillions of messages': ['wide-column-store'],
  'Building In-Video Search at Netflix': [],
  'How Canva scaled Media uploads from Zero to 50 Million per Day': ['object-storage'],
  'How Airbnb avoids double payments in a Distributed Payments System': ['distributed-transactions', 'sd-x-payment-system'],
  'Stripe’s payments APIs - The first 10 years': ['api-design-practices'],
  'Real time messaging at Slack': ['real-time-communication', 'sd-x-chat-system'],
  'Paxos: The Part-Time Parliament': ['consensus-quorums'],
  'MapReduce: Simplified Data Processing on Large Clusters': ['paper-mapreduce'],
  'The Google File System': ['paper-gfs'],
  'Dynamo: Amazon’s Highly Available Key-value Store': ['paper-dynamo'],
  'Kafka: a Distributed Messaging System for Log Processing': ['paper-kafka'],
  'Spanner: Google’s Globally-Distributed Database': ['paper-spanner'],
  'Bigtable: A Distributed Storage System for Structured Data': ['paper-bigtable'],
  'ZooKeeper: Wait-free coordination for Internet-scale systems': ['membership-and-discovery', 'distributed-locking'],
  'The Log-Structured Merge-Tree (LSM-Tree)': ['storage-engines'],
  'The Chubby lock service for loosely-coupled distributed systems': ['distributed-locking'],
};

// README sections that are plain resource lists (courses, newsletters, books, channels, the
// newsletter call-out): shown on the Topic map as links, with no mapping required.
export const RESOURCE_SECTIONS = ['Courses', 'Newsletters', 'Books', 'YouTube Channels'];

// Upstream README defects, shown on the Topic map next to the affected link.
export const README_NOTES = {
  'Design Autocomplete for Search Engines': 'Upstream links this entry to the “Design Instagram” article (the same URL as the Instagram entry).',
};

// Python implementations shown under a lesson, in the order the lesson teaches them. Notes describe
// upstream defects (the files are shown unmodified); `fixed` names a corrected version written for
// this site in web/supplementary/asdr-code/.
const SKETCH_NOTE = 'Like the other files in this folder, it runs its demo when imported (there is no `if __name__ == "__main__":` guard), reads the wall clock with `time.time()` rather than `time.monotonic()`, and keeps state in one process without locking: a teaching sketch, not a production limiter.';
export const CODE = {
  'rate-limiting': {
    dir: 'implementations/python/rate_limiting',
    files: [
      { file: 'fixed_window_counter.py', title: 'Fixed window counter', note: SKETCH_NOTE },
      { file: 'sliding_window_log.py', title: 'Sliding window log' },
      {
        file: 'sliding_window_counter.py', title: 'Sliding window counter', fixed: 'sliding_window_counter',
        note: 'Bug: when one or more whole windows pass with no requests, `previous_count` keeps the count of the last active window instead of 0, so the limiter can reject requests that should pass.',
      },
      { file: 'token_bucket.py', title: 'Token bucket' },
      {
        file: 'leaky_bucket.py', title: 'Leaky bucket', fixed: 'leaky_bucket',
        note: 'Bug: when requests leak, `last_leak` jumps to the current time and the fractional remainder is thrown away, so the bucket drains more slowly than `leak_rate` (checking every 1.9 s at 1 request/s leaks one request per check, not 1.9).',
      },
    ],
  },
  'load-balancing-algorithms': {
    dir: 'implementations/python/load_balancing_algorithms',
    files: [
      { file: 'round_robin.py.py', title: 'Round robin', note: 'The upstream file name has a doubled extension (`round_robin.py.py`).' },
      { file: 'weighted_round_robin.py', title: 'Weighted round robin', note: 'The proportions are right, but the order is bursty: with weights 5, 1, 1 it sends five requests in a row to Server1. Nginx’s smooth weighted round robin spreads the same weights as Server1, Server1, Server2, Server1, Server3, Server1, Server1.' },
      { file: 'ip_hash.py', title: 'IP hash', note: 'It uses `hash mod N`, so adding or removing a server remaps most clients: the problem consistent hashing solves.' },
      { file: 'least_connections.py', title: 'Least connections', note: 'The demo releases every connection straight away, so each request sees all servers at zero and the pick is random; the algorithm only shows its effect when requests overlap.' },
      {
        file: 'least_response_time.py', title: 'Least response time', fixed: 'least_response_time',
        note: 'Flaw: it keeps only the latest sample per server and measures a server only when it is chosen, so one slow response can starve a server for good: its stored time never gets a chance to improve.',
      },
    ],
  },
  'consistent-hashing': {
    dir: 'implementations/python/consistent_hashing',
    files: [
      { file: 'consistent-hashing.py', title: 'Consistent hashing ring', note: 'It places only 3 virtual nodes per server by default, which spreads keys unevenly; real rings use 100 or more (as in the lesson’s implementation). The hyphen in the file name means it cannot be imported as a module.' },
    ],
  },
};
