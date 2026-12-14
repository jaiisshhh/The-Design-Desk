// =============================================================================
// The Design Desk — curriculum definition (hand-authored source of truth)
// =============================================================================
// This file decides HOW the original System Design Primer content is organized.
// It never contains original repository prose: lessons reference source sections
// by GitHub anchor and the pipeline (scripts/build-content.mjs) pulls the text.
//
// Source reference syntax (README.md unless `file:` prefix is given):
//   "anchor"               -> that section AND all of its sub-sections
//   "anchor!"              -> only that section's own content (not sub-sections)
//   "anchor > Child title" -> a sub-section (by exact heading title) of `anchor`
//   "file:<path>"          -> an entire Markdown file (used for solution READMEs)
// Ownership rule: a section belongs to the reference whose target is its nearest
// ancestor-or-self, so a more specific reference always wins.
//
// Fields marked `supplementary` (takeaways, checks, why, outcomes) are written for
// this platform, grounded in the referenced source text, and are rendered with a
// "Supplementary" label so they are never confused with original content.
//
// IDs are permanent. Never reuse or rename an id — add `aliases` instead so stored
// learner progress keeps working (see docs in README "Adding a lesson").
// =============================================================================

import { applySupplementary, applyDiscovered } from './supplementary.mjs';
import { applyLld, lldReadme } from './lld.mjs';
import { asdrReadme } from './asdr.mjs';
import { applyTracks } from './tracks.mjs';

export const modules = [
  {
    id: 'getting-started',
    slug: 'getting-started',
    title: 'Getting Started',
    summary: 'What the primer is, how the topics fit together, and how to plan your study.',
    why: 'Sets expectations and gives you a map of every topic before you dive in.',
    outcomes: ['Know what the primer covers', 'Pick a study plan that matches your timeline'],
    chapters: [
      {
        id: 'orientation',
        title: 'Orientation',
        lessons: [
          {
            id: 'welcome',
            slug: 'welcome',
            title: 'Welcome to the System Design Primer',
            refs: ['the-system-design-primer!', 'motivation'],
            difficulty: 'beginner',
            tags: ['orientation'],
            takeaways: [
              'The primer has two goals: learning to design large-scale systems and preparing for the system design interview.',
              'It is an organized, community-maintained collection of resources rather than a single textbook.',
            ],
          },
          {
            id: 'topic-index',
            slug: 'index-of-topics',
            title: 'Index of System Design Topics',
            refs: ['index-of-system-design-topics'],
            difficulty: 'beginner',
            tags: ['orientation', 'revision'],
            takeaways: [
              'Each topic is summarized with its pros and cons — "everything is a trade-off".',
              'Every section links to more in-depth external resources.',
            ],
          },
          {
            id: 'study-guide',
            slug: 'study-guide',
            title: 'Study Guide',
            refs: ['study-guide'],
            difficulty: 'beginner',
            tags: ['orientation', 'interview'],
            takeaways: [
              'You do not need to know everything in the primer to prepare for an interview.',
              'Start broad, then go deeper in a few areas; adjust depth to a short, medium or long timeline.',
              'Longer timelines mean more depth and solving more of the practice questions.',
            ],
            checks: [
              {
                q: 'According to the study guide, what should a candidate on a short timeline aim for?',
                options: ['Depth in one area', 'Breadth across system design topics', 'Only object-oriented design', 'Memorizing every solution'],
                answer: 1,
              },
            ],
          },
          {
            id: 'start-here',
            slug: 'start-here',
            title: 'System Design Topics: Start Here',
            refs: ['system-design-topics-start-here'],
            difficulty: 'beginner',
            tags: ['orientation'],
            takeaways: [
              'Begin with the Harvard scalability lecture and the scalability article series.',
              'The next topics are the high-level trade-offs: performance vs scalability, latency vs throughput, availability vs consistency.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'core-tradeoffs',
    slug: 'core-trade-offs',
    title: 'Core Trade-offs',
    summary: 'Performance vs scalability, latency vs throughput, CAP, consistency and availability patterns.',
    why: 'Every later design decision is framed by these trade-offs.',
    outcomes: ['Explain CAP and its practical CP/AP choice', 'Compare weak, eventual and strong consistency', 'Compute availability in sequence and in parallel'],
    chapters: [
      {
        id: 'performance-scalability',
        title: 'Performance and scalability',
        lessons: [
          {
            id: 'performance-vs-scalability',
            slug: 'performance-vs-scalability',
            title: 'Performance vs Scalability',
            refs: ['performance-vs-scalability'],
            difficulty: 'beginner',
            prerequisites: ['start-here'],
            tags: ['interview', 'revision'],
            takeaways: [
              'A service is scalable if performance increases in proportion to the resources added.',
              'Performance problem: slow for a single user. Scalability problem: fast for one user, slow under heavy load.',
            ],
            checks: [
              {
                q: 'Your system is fast for a single user but slow under heavy load. What kind of problem is this?',
                options: ['A performance problem', 'A scalability problem', 'A consistency problem', 'A latency-only problem'],
                answer: 1,
              },
            ],
          },
          {
            id: 'latency-vs-throughput',
            slug: 'latency-vs-throughput',
            title: 'Latency vs Throughput',
            refs: ['latency-vs-throughput'],
            difficulty: 'beginner',
            prerequisites: ['performance-vs-scalability'],
            tags: ['interview', 'revision'],
            takeaways: [
              'Latency is the time to perform an action; throughput is the number of actions per unit of time.',
              'Aim for maximal throughput with acceptable latency.',
            ],
            checks: [
              {
                q: 'Which statement matches the primer\'s guidance?',
                options: ['Minimize throughput to reduce latency', 'Aim for maximal throughput with acceptable latency', 'Latency and throughput are the same metric', 'Always optimize latency at any throughput cost'],
                answer: 1,
              },
            ],
          },
        ],
      },
      {
        id: 'availability-consistency',
        title: 'Availability and consistency',
        lessons: [
          {
            id: 'cap-theorem',
            slug: 'cap-theorem',
            title: 'Availability vs Consistency: the CAP Theorem',
            refs: ['availability-vs-consistency'],
            difficulty: 'intermediate',
            prerequisites: ['latency-vs-throughput'],
            tags: ['interview', 'revision'],
            toolkit: ['cap'],
            takeaways: [
              'CAP: Consistency, Availability and Partition tolerance — a distributed system can only support two.',
              'Networks are unreliable, so partition tolerance is required; the real choice is consistency vs availability.',
              'CP fits needs for atomic reads and writes (may time out); AP fits eventual consistency (may return stale data).',
            ],
            checks: [
              {
                q: 'Why does the primer say you will need to support partition tolerance?',
                options: ['Because it is cheapest', 'Because networks are not reliable', 'Because consistency is impossible', 'Because availability requires it by definition'],
                answer: 1,
              },
              {
                q: 'During a partition, a CP system waiting on a partitioned node might…',
                options: ['Return stale data', 'Return a timeout error', 'Silently drop writes', 'Become a master-master system'],
                answer: 1,
              },
            ],
          },
          {
            id: 'consistency-patterns',
            slug: 'consistency-patterns',
            title: 'Consistency Patterns',
            refs: ['consistency-patterns'],
            difficulty: 'intermediate',
            prerequisites: ['cap-theorem'],
            tags: ['interview', 'revision'],
            toolkit: ['replication'],
            takeaways: [
              'Weak consistency: reads may or may not see a write (e.g. memcached, VoIP, real-time games).',
              'Eventual consistency: reads eventually see a write; data is replicated asynchronously (e.g. DNS, email).',
              'Strong consistency: reads see the write; data is replicated synchronously (e.g. file systems, RDBMSes).',
            ],
            checks: [
              {
                q: 'Which consistency pattern replicates data synchronously?',
                options: ['Weak', 'Eventual', 'Strong', 'None of them'],
                answer: 2,
              },
            ],
          },
          {
            id: 'availability-patterns',
            slug: 'availability-patterns',
            title: 'Availability Patterns: Fail-over and Replication',
            refs: ['availability-patterns!', 'fail-over', 'disadvantages-failover', 'replication'],
            difficulty: 'intermediate',
            prerequisites: ['cap-theorem'],
            tags: ['interview'],
            takeaways: [
              'Fail-over and replication are complementary patterns for high availability.',
              'Active-passive: a standby takes over when heartbeats stop; active-active: both servers handle traffic.',
              'Fail-over adds hardware and complexity, and data can be lost if the active fails before replicating.',
            ],
            checks: [
              {
                q: 'In active-passive fail-over, what triggers the passive server to take over?',
                options: ['A DNS change by the client', 'An interrupted heartbeat', 'A cache miss', 'A schema migration'],
                answer: 1,
              },
            ],
          },
          {
            id: 'availability-in-numbers',
            slug: 'availability-in-numbers',
            title: 'Availability in Numbers',
            refs: ['availability-in-numbers'],
            difficulty: 'intermediate',
            prerequisites: ['availability-patterns'],
            tags: ['interview', 'revision'],
            toolkit: ['availability'],
            takeaways: [
              'Availability is measured in "nines": 99.9% allows about 8h 45m downtime per year, 99.99% about 52m.',
              'Components in sequence multiply availabilities (lower total); components in parallel raise availability.',
            ],
            checks: [
              {
                q: 'Two components each at 99.9% placed in sequence have a total availability of about…',
                options: ['99.9999%', '99.9%', '99.8%', '100%'],
                answer: 2,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'networking',
    slug: 'networking',
    title: 'Networking & Communication Protocols',
    summary: 'The OSI model, HTTP, TCP and UDP, then DNS and CDNs for routing requests.',
    why: 'Load balancers, proxies and APIs build directly on these protocols.',
    outcomes: ['Choose between TCP and UDP', 'Explain DNS resolution and record types', 'Compare push and pull CDNs'],
    chapters: [
      {
        id: 'protocols',
        title: 'Protocols',
        lessons: [
          {
            id: 'communication-osi',
            slug: 'communication-osi-model',
            title: 'Communication and the OSI Model',
            refs: ['communication!'],
            difficulty: 'beginner',
            prerequisites: ['start-here'],
            takeaways: ['The Communication section opens with the OSI 7-layer model; HTTP (application layer) relies on lower-level protocols such as TCP and UDP.'],
          },
          {
            id: 'http',
            slug: 'http',
            title: 'Hypertext Transfer Protocol (HTTP)',
            refs: ['hypertext-transfer-protocol-http'],
            difficulty: 'beginner',
            prerequisites: ['communication-osi'],
            tags: ['interview'],
            takeaways: [
              'HTTP encodes and transports data between a client and a server as a request/response protocol.',
              'HTTP is an application-layer protocol relying on lower-level protocols such as TCP and UDP.',
              'Verbs differ in idempotency, safety and cacheability (see the verb table).',
            ],
            checks: [
              {
                q: 'According to the HTTP verb table, which verb is idempotent but not safe?',
                options: ['GET', 'POST', 'PUT', 'PATCH'],
                answer: 2,
              },
            ],
          },
          {
            id: 'tcp',
            slug: 'tcp',
            title: 'Transmission Control Protocol (TCP)',
            refs: ['transmission-control-protocol-tcp'],
            difficulty: 'intermediate',
            prerequisites: ['communication-osi'],
            tags: ['interview', 'revision'],
            takeaways: [
              'TCP is a connection-oriented protocol over IP; packets arrive in order and uncorrupted.',
              'Reliability comes from sequence numbers, checksums, acknowledgements and retransmission; it also has flow and congestion control.',
              'Use TCP when you need all data intact and want automatic best-estimate use of throughput.',
            ],
          },
          {
            id: 'udp',
            slug: 'udp',
            title: 'User Datagram Protocol (UDP)',
            refs: ['user-datagram-protocol-udp'],
            difficulty: 'intermediate',
            prerequisites: ['tcp'],
            tags: ['interview', 'revision'],
            takeaways: [
              'UDP is connectionless: datagrams may arrive out of order or not at all, with no congestion control.',
              'It is more efficient than TCP and supports broadcast (useful for DHCP).',
              'Use UDP when you need the lowest latency and late data is worse than lost data (VoIP, video chat, real-time games).',
            ],
            checks: [
              {
                q: 'Which use case does the primer associate with UDP?',
                options: ['Web servers', 'SMTP and FTP', 'VoIP and real-time multiplayer games', 'Database replication'],
                answer: 2,
              },
            ],
          },
        ],
      },
      {
        id: 'request-routing',
        title: 'Routing requests',
        lessons: [
          {
            id: 'dns',
            slug: 'domain-name-system',
            title: 'Domain Name System (DNS)',
            refs: ['domain-name-system'],
            difficulty: 'beginner',
            prerequisites: ['communication-osi'],
            tags: ['interview'],
            takeaways: [
              'DNS translates a domain name to an IP address; it is hierarchical and heavily cached (TTL).',
              'Key records: NS, MX, A and CNAME.',
              'Managed DNS can route by weighted round robin, latency or geolocation.',
            ],
            checks: [
              {
                q: 'Which DNS record points a name to an IP address?',
                options: ['NS', 'MX', 'A', 'CNAME'],
                answer: 2,
              },
            ],
          },
          {
            id: 'cdn',
            slug: 'content-delivery-network',
            title: 'Content Delivery Networks (CDNs)',
            refs: ['content-delivery-network'],
            difficulty: 'beginner',
            prerequisites: ['dns'],
            tags: ['interview', 'revision'],
            toolkit: ['cdn'],
            takeaways: [
              'A CDN serves content from globally distributed proxies close to users and offloads your servers.',
              'Push CDNs: you upload content when it changes — good for low traffic or rarely updated content.',
              'Pull CDNs: content is fetched on the first request and cached by TTL — good for heavy traffic.',
            ],
            checks: [
              {
                q: 'Which CDN type grabs new content from your server when the first user requests it?',
                options: ['Push CDN', 'Pull CDN', 'Both', 'Neither'],
                answer: 1,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'web-tier',
    slug: 'load-balancing-and-application-layer',
    title: 'Load Balancing & Application Architecture',
    summary: 'Load balancers, layer 4 vs layer 7, horizontal scaling, reverse proxies, the application layer and microservices.',
    why: 'These components are how a single server becomes a fleet that survives failures and growth.',
    outcomes: ['Explain what a load balancer and a reverse proxy each add', 'Describe why horizontally scaled servers must be stateless'],
    chapters: [
      {
        id: 'load-balancing',
        title: 'Load balancing',
        lessons: [
          {
            id: 'load-balancer',
            slug: 'load-balancer',
            title: 'Load Balancers',
            refs: ['load-balancer!', 'disadvantages-load-balancer', 'load-balancer > Source(s) and further reading'],
            difficulty: 'intermediate',
            prerequisites: ['dns', 'availability-patterns'],
            tags: ['interview'],
            toolkit: ['load-balancer'],
            takeaways: [
              'Load balancers distribute client requests across servers, avoid unhealthy servers and help remove single points of failure.',
              'Extras include SSL termination and session persistence.',
              'Routing can be random, least loaded, session/cookie based, (weighted) round robin, layer 4 or layer 7.',
              'A single load balancer is itself a single point of failure.',
            ],
            checks: [
              {
                q: 'Which is NOT listed as a load balancer routing method in the primer?',
                options: ['Least loaded', 'Weighted round robin', 'Session/cookies', 'Write-behind'],
                answer: 3,
              },
            ],
          },
          {
            id: 'lb-layer-4-7',
            slug: 'layer-4-vs-layer-7',
            title: 'Layer 4 vs Layer 7 Load Balancing',
            refs: ['layer-4-load-balancing', 'layer-7-load-balancing'],
            difficulty: 'intermediate',
            prerequisites: ['load-balancer', 'tcp', 'http'],
            tags: ['interview', 'revision'],
            takeaways: [
              'Layer 4 balancers use transport-layer info (IPs, ports) and forward packets via NAT.',
              'Layer 7 balancers read the application message (headers, cookies) and can route by content.',
              'Layer 4 needs less time and compute; layer 7 is more flexible.',
            ],
            checks: [
              {
                q: 'Which balancer can send video traffic and billing traffic to different server pools based on content?',
                options: ['Layer 4', 'Layer 7', 'DNS round robin', 'A push CDN'],
                answer: 1,
              },
            ],
          },
          {
            id: 'horizontal-scaling',
            slug: 'horizontal-scaling',
            title: 'Horizontal Scaling',
            refs: ['horizontal-scaling'],
            difficulty: 'intermediate',
            prerequisites: ['load-balancer'],
            tags: ['interview'],
            takeaways: [
              'Scaling out on commodity machines is typically more cost-efficient and available than scaling up (vertical scaling).',
              'Horizontally scaled servers should be stateless; keep sessions in a central database or persistent cache.',
              'Downstream caches and databases must handle more simultaneous connections.',
            ],
          },
        ],
      },
      {
        id: 'proxies-application',
        title: 'Proxies and the application layer',
        lessons: [
          {
            id: 'reverse-proxy',
            slug: 'reverse-proxy',
            title: 'Reverse Proxy (Web Server)',
            refs: ['reverse-proxy-web-server'],
            difficulty: 'intermediate',
            prerequisites: ['load-balancer'],
            tags: ['interview', 'revision'],
            takeaways: [
              'A reverse proxy centralizes internal services behind one public interface.',
              'Benefits: security, scalability/flexibility, SSL termination, compression, caching and static content.',
              'Unlike a load balancer, a reverse proxy is useful even with a single server.',
            ],
            checks: [
              {
                q: 'When is a reverse proxy useful even though a load balancer is not?',
                options: ['Never', 'With only one web or application server', 'Only with layer 4 traffic', 'Only with NoSQL databases'],
                answer: 1,
              },
            ],
          },
          {
            id: 'application-layer',
            slug: 'application-layer',
            title: 'The Application Layer',
            refs: ['application-layer!', 'disadvantages-application-layer', 'application-layer > Source(s) and further reading'],
            difficulty: 'intermediate',
            prerequisites: ['reverse-proxy'],
            tags: ['interview'],
            takeaways: [
              'Separating the web layer from the application (platform) layer lets each scale independently.',
              'Small, autonomous services follow the single responsibility principle.',
              'Loosely coupled services need different architecture, operations and processes than a monolith.',
            ],
          },
          {
            id: 'microservices',
            slug: 'microservices-and-service-discovery',
            title: 'Microservices and Service Discovery',
            refs: ['microservices', 'service-discovery'],
            difficulty: 'intermediate',
            prerequisites: ['application-layer'],
            tags: ['interview'],
            takeaways: [
              'Microservices are independently deployable, small, modular services communicating via lightweight mechanisms.',
              'Service discovery (Consul, Etcd, Zookeeper) tracks names, addresses and ports; health checks verify integrity.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'relational-databases',
    slug: 'relational-databases',
    title: 'Relational Databases',
    summary: 'RDBMS and ACID, replication, federation, sharding, denormalization and SQL tuning.',
    why: 'The database is usually the hardest component to scale; these are the standard techniques.',
    outcomes: ['Compare master-slave and master-master replication', 'Explain federation vs sharding', 'Know when denormalization pays off'],
    chapters: [
      {
        id: 'rdbms-replication',
        title: 'RDBMS and replication',
        lessons: [
          {
            id: 'rdbms-acid',
            slug: 'relational-databases-and-acid',
            title: 'Relational Databases and ACID',
            refs: ['database!', 'relational-database-management-system-rdbms!'],
            difficulty: 'beginner',
            prerequisites: ['start-here'],
            tags: ['interview', 'revision'],
            takeaways: [
              'A relational database is a collection of data items organized in tables.',
              'ACID: Atomicity, Consistency, Isolation, Durability.',
              'Scaling techniques: master-slave and master-master replication, federation, sharding, denormalization, SQL tuning.',
            ],
            checks: [
              {
                q: 'Which ACID property means "each transaction is all or nothing"?',
                options: ['Atomicity', 'Consistency', 'Isolation', 'Durability'],
                answer: 0,
              },
            ],
          },
          {
            id: 'master-slave-replication',
            slug: 'master-slave-replication',
            title: 'Master-Slave Replication',
            refs: ['master-slave-replication'],
            difficulty: 'intermediate',
            prerequisites: ['rdbms-acid', 'availability-patterns'],
            tags: ['interview'],
            toolkit: ['replication'],
            takeaways: [
              'The master serves reads and writes and replicates writes to slaves that serve reads only.',
              'If the master fails the system can run read-only until a slave is promoted.',
              'Promoting a slave requires additional logic.',
            ],
          },
          {
            id: 'master-master-replication',
            slug: 'master-master-replication',
            title: 'Master-Master Replication',
            refs: ['master-master-replication!', 'disadvantages-master-master-replication'],
            difficulty: 'intermediate',
            prerequisites: ['master-slave-replication'],
            tags: ['interview'],
            takeaways: [
              'Both masters serve reads and writes and coordinate with each other.',
              'You need a load balancer or application logic to decide where to write.',
              'Most master-master systems are loosely consistent or have higher write latency due to synchronization.',
            ],
          },
          {
            id: 'replication-tradeoffs',
            slug: 'replication-trade-offs',
            title: 'Replication Trade-offs',
            refs: ['disadvantages-replication', 'sources-and-further-reading-replication'],
            difficulty: 'intermediate',
            prerequisites: ['master-master-replication'],
            tags: ['interview', 'revision'],
            takeaways: [
              'Data can be lost if the master fails before new writes are replicated.',
              'Replicas replaying writes can bog down; more replicas means more replication lag.',
              'Replication adds hardware and complexity.',
            ],
          },
        ],
      },
      {
        id: 'scaling-sql',
        title: 'Scaling relational databases',
        lessons: [
          {
            id: 'federation',
            slug: 'federation',
            title: 'Federation',
            refs: ['federation'],
            difficulty: 'intermediate',
            prerequisites: ['rdbms-acid'],
            tags: ['interview'],
            takeaways: [
              'Federation (functional partitioning) splits databases by function, e.g. forums, users, products.',
              'Smaller databases mean less traffic per database and better cache hit rates.',
              'Joining data across federated databases is more complex.',
            ],
          },
          {
            id: 'sharding',
            slug: 'sharding',
            title: 'Sharding',
            refs: ['sharding'],
            difficulty: 'intermediate',
            prerequisites: ['federation'],
            tags: ['interview', 'revision'],
            toolkit: ['sharding'],
            takeaways: [
              'Sharding distributes data across databases so each manages a subset (e.g. users by last-name initial or location).',
              'Benefits: less traffic, less replication, more cache hits, writes in parallel.',
              'Risks: uneven load ("power users"), rebalancing, complex joins; consistent hashing can reduce data movement.',
            ],
            checks: [
              {
                q: 'Which technique does the primer mention to reduce the amount of transferred data when rebalancing shards?',
                options: ['Consistent hashing', 'Write-behind caching', 'Layer 7 routing', 'Denormalization'],
                answer: 0,
              },
            ],
          },
          {
            id: 'denormalization',
            slug: 'denormalization',
            title: 'Denormalization',
            refs: ['denormalization'],
            difficulty: 'intermediate',
            prerequisites: ['federation'],
            tags: ['interview'],
            takeaways: [
              'Denormalization improves read performance at the expense of some write performance by storing redundant copies.',
              'Useful once data is distributed (federation/sharding) and cross-datacenter joins become expensive.',
              'Constraints help keep redundant copies in sync, at the cost of design complexity.',
            ],
          },
          {
            id: 'sql-tuning',
            slug: 'sql-tuning',
            title: 'SQL Tuning',
            refs: ['sql-tuning'],
            difficulty: 'advanced',
            prerequisites: ['rdbms-acid'],
            takeaways: [
              'Benchmark and profile before optimizing.',
              'Tighten the schema, use good indices, avoid expensive joins, partition tables and tune the query cache.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'nosql',
    slug: 'nosql',
    title: 'NoSQL & Choosing a Datastore',
    summary: 'BASE, key-value, document, wide column and graph stores, and the SQL vs NoSQL decision.',
    why: 'Picking the right datastore is one of the most common interview trade-off discussions.',
    outcomes: ['Describe the four NoSQL families', 'Argue SQL vs NoSQL for a given workload'],
    chapters: [
      {
        id: 'nosql-families',
        title: 'NoSQL families',
        lessons: [
          {
            id: 'nosql-basics',
            slug: 'nosql-and-base',
            title: 'NoSQL and BASE',
            refs: ['nosql!', 'sources-and-further-reading-nosql'],
            difficulty: 'intermediate',
            prerequisites: ['rdbms-acid', 'consistency-patterns'],
            tags: ['interview', 'revision'],
            takeaways: [
              'NoSQL data is denormalized, joins are generally done in application code, and most stores lack true ACID transactions and favor eventual consistency.',
              'BASE (Basically available, Soft state, Eventual consistency) chooses availability over consistency.',
            ],
            checks: [
              {
                q: 'What does the "E" in BASE stand for?',
                options: ['Exactly-once', 'Eventual consistency', 'Encryption', 'Elasticity'],
                answer: 1,
              },
            ],
          },
          {
            id: 'key-value-store',
            slug: 'key-value-store',
            title: 'Key-Value Stores',
            refs: ['key-value-store'],
            difficulty: 'intermediate',
            prerequisites: ['nosql-basics'],
            takeaways: [
              'Abstraction: a hash table. Typically O(1) reads and writes, backed by memory or SSD.',
              'Basis for more complex systems and often used for simple models or rapidly changing data such as an in-memory cache.',
            ],
          },
          {
            id: 'document-store',
            slug: 'document-store',
            title: 'Document Stores',
            refs: ['document-store'],
            difficulty: 'intermediate',
            prerequisites: ['key-value-store'],
            takeaways: [
              'Abstraction: a key-value store with documents (XML, JSON, binary) as values.',
              'Documents can be queried by internal structure; provides high flexibility for occasionally changing data.',
            ],
          },
          {
            id: 'wide-column-store',
            slug: 'wide-column-store',
            title: 'Wide Column Stores',
            refs: ['wide-column-store'],
            difficulty: 'advanced',
            prerequisites: ['key-value-store'],
            takeaways: [
              'Abstraction: nested map ColumnFamily<RowKey, Columns<ColKey, Value, Timestamp>>.',
              'Examples include Bigtable, HBase and Cassandra; offers high availability and scalability for very large data sets.',
            ],
          },
          {
            id: 'graph-database',
            slug: 'graph-database',
            title: 'Graph Databases',
            refs: ['graph-database'],
            difficulty: 'advanced',
            prerequisites: ['nosql-basics'],
            takeaways: [
              'Abstraction: a graph — nodes are records, arcs are relationships.',
              'Optimized for complex relationships with many foreign keys or many-to-many relationships (e.g. social networks).',
            ],
          },
        ],
      },
      {
        id: 'choosing-datastore',
        title: 'Choosing a datastore',
        lessons: [
          {
            id: 'sql-or-nosql',
            slug: 'sql-or-nosql',
            title: 'SQL or NoSQL',
            refs: ['sql-or-nosql'],
            difficulty: 'intermediate',
            prerequisites: ['nosql-basics', 'sharding'],
            tags: ['interview', 'revision'],
            takeaways: [
              'Reasons for SQL: structured data, strict schema, relational data, complex joins, transactions, clear scaling patterns.',
              'Reasons for NoSQL: semi-structured or dynamic data, non-relational data, very data-intensive workloads, very high IOPS.',
            ],
            checks: [
              {
                q: 'Which is listed as a reason to choose SQL?',
                options: ['Dynamic or flexible schema', 'Need for complex joins and transactions', 'Very high throughput for IOPS', 'Store many TB of data'],
                answer: 1,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'caching',
    slug: 'caching',
    title: 'Caching',
    summary: 'Where to cache, what to cache, and when to update the cache: cache-aside, write-through, write-behind, refresh-ahead.',
    why: 'Caching is the most common answer to read-heavy scaling problems — and a source of subtle consistency bugs.',
    outcomes: ['Name the cache layers from client to database', 'Compare the four cache update strategies'],
    chapters: [
      {
        id: 'where-what',
        title: 'Where and what to cache',
        lessons: [
          {
            id: 'cache-fundamentals',
            slug: 'cache-fundamentals',
            title: 'Cache Fundamentals',
            refs: ['cache!', 'disadvantages-cache', 'cache > Source(s) and further reading'],
            difficulty: 'beginner',
            prerequisites: ['rdbms-acid'],
            tags: ['interview'],
            toolkit: ['cache'],
            takeaways: [
              'Caching improves page load times and reduces load on servers and databases.',
              'Caches help absorb uneven loads and traffic spikes on popular items.',
              'Cache invalidation is a difficult problem: you must keep the cache consistent with the source of truth.',
            ],
          },
          {
            id: 'cache-locations',
            slug: 'where-to-cache',
            title: 'Where to Cache: Client, CDN, Web Server, Database, Application',
            refs: ['client-caching', 'cdn-caching', 'web-server-caching', 'database-caching', 'application-caching'],
            difficulty: 'intermediate',
            prerequisites: ['cache-fundamentals', 'cdn', 'reverse-proxy'],
            tags: ['interview'],
            takeaways: [
              'Caches exist on the client, in CDNs, on web servers/reverse proxies, inside databases and in the application layer.',
              'In-memory caches such as Memcached and Redis are key-value stores between the application and storage; RAM is limited, so algorithms such as LRU keep hot data in memory.',
            ],
          },
          {
            id: 'cache-what-to-cache',
            slug: 'what-to-cache',
            title: 'What to Cache: Query-level vs Object-level',
            refs: ['caching-at-the-database-query-level', 'caching-at-the-object-level'],
            difficulty: 'intermediate',
            prerequisites: ['cache-locations'],
            tags: ['interview', 'revision'],
            takeaways: [
              'Query-level caching hashes a query as the key; it is hard to invalidate when any cell changes.',
              'Object-level caching stores assembled objects, making invalidation and asynchronous work easier.',
            ],
          },
        ],
      },
      {
        id: 'update-strategies',
        title: 'When to update the cache',
        lessons: [
          {
            id: 'cache-aside',
            slug: 'cache-aside',
            title: 'Cache-Aside',
            refs: ['when-to-update-the-cache!', 'cache-aside'],
            difficulty: 'intermediate',
            prerequisites: ['cache-what-to-cache'],
            tags: ['interview', 'revision'],
            toolkit: ['cache'],
            takeaways: [
              'The application reads from the cache; on a miss it loads from the database, adds to the cache and returns.',
              'Also called lazy loading — only requested data is cached.',
              'Each miss costs three trips; data can become stale (mitigated by TTL or write-through).',
            ],
            checks: [
              {
                q: 'In cache-aside, who is responsible for loading data into the cache?',
                options: ['The cache itself', 'The application', 'The database', 'The CDN'],
                answer: 1,
              },
            ],
          },
          {
            id: 'write-through',
            slug: 'write-through',
            title: 'Write-Through',
            refs: ['write-through'],
            difficulty: 'intermediate',
            prerequisites: ['cache-aside'],
            tags: ['interview', 'revision'],
            takeaways: [
              'The application writes to the cache, which synchronously writes to the data store.',
              'Write-through is slow overall due to the write, but subsequent reads of just-written data are fast and cached data is not stale.',
              'New nodes have empty caches until data is written; most written data might never be read (TTL helps).',
            ],
          },
          {
            id: 'write-behind',
            slug: 'write-behind',
            title: 'Write-Behind (Write-Back)',
            refs: ['write-behind-write-back'],
            difficulty: 'advanced',
            prerequisites: ['write-through'],
            related: ['message-task-queues'], // asynchronous writes are covered later, in Asynchronism
            tags: ['interview', 'revision'],
            takeaways: [
              'The application writes to the cache and the cache asynchronously writes to the data store, improving write performance.',
              'Data may be lost if the cache goes down before its contents reach the data store.',
            ],
          },
          {
            id: 'refresh-ahead',
            slug: 'refresh-ahead',
            title: 'Refresh-Ahead',
            refs: ['refresh-ahead'],
            difficulty: 'advanced',
            prerequisites: ['cache-aside'],
            tags: ['interview', 'revision'],
            takeaways: [
              'The cache automatically refreshes recently accessed entries before they expire.',
              'It can reduce latency vs read-through if the cache predicts future needs accurately; bad predictions cost performance.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'asynchronism',
    slug: 'asynchronism',
    title: 'Asynchronism',
    summary: 'Message queues, task queues and back pressure.',
    why: 'Asynchronous workflows keep request times low by moving expensive work out of the request path.',
    outcomes: ['Explain how message and task queues decouple work', 'Explain back pressure and HTTP 503 with backoff'],
    chapters: [
      {
        id: 'async-workflows',
        title: 'Asynchronous workflows',
        lessons: [
          {
            id: 'asynchronism-overview',
            slug: 'asynchronism-overview',
            title: 'Asynchronism Overview',
            refs: ['asynchronism!', 'disadvantages-asynchronism', 'asynchronism > Source(s) and further reading'],
            difficulty: 'intermediate',
            prerequisites: ['application-layer'],
            tags: ['interview'],
            takeaways: [
              'Asynchronous workflows reduce request times for expensive operations that would otherwise be performed in-line.',
              'Time-consuming work can also be done in advance, such as periodic aggregation.',
              'Inexpensive calculations and real-time workflows may be better as synchronous operations.',
            ],
          },
          {
            id: 'message-task-queues',
            slug: 'message-and-task-queues',
            title: 'Message Queues and Task Queues',
            refs: ['message-queues', 'task-queues'],
            difficulty: 'intermediate',
            prerequisites: ['asynchronism-overview'],
            tags: ['interview'],
            toolkit: ['queue'],
            takeaways: [
              'Message queues receive, hold and deliver messages; the client is not blocked while a worker processes the job.',
              'Examples: Redis (simple broker, can lose messages), RabbitMQ (AMQP), Amazon SQS (possible duplicate delivery).',
              'Task queues receive tasks and their data, run them and deliver results (e.g. Celery).',
            ],
          },
          {
            id: 'back-pressure',
            slug: 'back-pressure',
            title: 'Back Pressure',
            refs: ['back-pressure'],
            difficulty: 'intermediate',
            prerequisites: ['message-task-queues'],
            tags: ['interview', 'revision'],
            toolkit: ['queue'],
            takeaways: [
              'If queues grow larger than memory, cache misses, disk reads and slower performance follow.',
              'Back pressure limits queue size; when full, clients get HTTP 503 and retry later, perhaps with exponential backoff.',
            ],
            checks: [
              {
                q: 'With back pressure, what do clients receive when the queue is full?',
                options: ['HTTP 200 with stale data', 'HTTP 503 Server Busy (retry later)', 'A redirect to a CDN', 'A cache-aside miss'],
                answer: 1,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'apis-security',
    slug: 'apis-and-security',
    title: 'APIs, Communication Styles & Security',
    summary: 'RPC, REST, how they compare, and core security practices.',
    why: 'Every design needs an API — and every API needs to be secured.',
    outcomes: ['Choose between RPC and REST for internal and public APIs', 'List baseline security practices'],
    chapters: [
      {
        id: 'api-styles',
        title: 'API styles',
        lessons: [
          {
            id: 'rpc',
            slug: 'rpc',
            title: 'Remote Procedure Call (RPC)',
            refs: ['remote-procedure-call-rpc'],
            difficulty: 'intermediate',
            prerequisites: ['http', 'tcp'],
            tags: ['interview'],
            takeaways: [
              'RPC makes a remote procedure call look like a local one; it is focused on exposing behaviours.',
              'Often used for performance on internal communications.',
              'Clients become tightly coupled to the service implementation; new APIs are needed for new operations.',
            ],
          },
          {
            id: 'rest',
            slug: 'rest',
            title: 'Representational State Transfer (REST)',
            refs: ['representational-state-transfer-rest'],
            difficulty: 'intermediate',
            prerequisites: ['http'],
            tags: ['interview'],
            takeaways: [
              'REST is an architectural style where the client acts on resources managed by the server; all communication must be stateless and cacheable.',
              'Qualities: resource identifiers (URIs), change via representations (verbs), self-descriptive errors, HATEOAS.',
              'Focused on exposing data; minimizes client/server coupling; often used for public HTTP APIs.',
            ],
          },
          {
            id: 'rpc-vs-rest',
            slug: 'rpc-vs-rest',
            title: 'RPC vs REST: Calls Compared',
            refs: ['rpc-and-rest-calls-comparison'],
            difficulty: 'intermediate',
            prerequisites: ['rpc', 'rest'],
            tags: ['interview', 'revision'],
            takeaways: ['The comparison table maps typical operations (signup, read, update, delete) to RPC-style and REST-style calls.'],
            checks: [
              {
                q: 'In the REST column of the comparison, how is a person deleted?',
                options: ['POST /resign', 'DELETE /persons/1234', 'GET /readPerson?personid=1234', 'PUT /persons'],
                answer: 1,
              },
            ],
          },
        ],
      },
      {
        id: 'security-chapter',
        title: 'Security',
        lessons: [
          {
            id: 'security',
            slug: 'security',
            title: 'Security',
            refs: ['security'],
            difficulty: 'beginner',
            prerequisites: ['http'],
            tags: ['interview'],
            takeaways: [
              'Encrypt in transit and at rest; sanitize all user inputs and parameters to prevent XSS and SQL injection.',
              'Use parameterized queries and the principle of least privilege.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'interview-method',
    slug: 'interview-methodology',
    title: 'Interview Methodology & Estimation',
    summary: 'The four-step approach to a design interview, back-of-the-envelope estimation, powers of two and latency numbers.',
    why: 'A repeatable process and quick estimation skills keep an open-ended interview on track.',
    outcomes: ['Lead a design discussion through four steps', 'Do back-of-the-envelope capacity estimates'],
    chapters: [
      {
        id: 'approach',
        title: 'The four-step approach',
        lessons: [
          {
            id: 'interview-approach',
            slug: 'how-to-approach-a-design-question',
            title: 'How to Approach a Design Question: Requirements',
            refs: ['how-to-approach-a-system-design-interview-question!', 'step-1-outline-use-cases-constraints-and-assumptions'],
            difficulty: 'beginner',
            prerequisites: ['study-guide'],
            tags: ['interview', 'revision'],
            takeaways: [
              'The system design interview is an open-ended conversation that you are expected to lead.',
              'Step 1: outline use cases, constraints and assumptions — who uses it, how, how many users, data volume, requests per second, read/write ratio.',
            ],
          },
          {
            id: 'interview-design-steps',
            slug: 'design-core-components-and-scale',
            title: 'High-Level Design, Core Components and Scaling',
            refs: [
              'step-2-create-a-high-level-design',
              'step-3-design-core-components',
              'step-4-scale-the-design',
              'how-to-approach-a-system-design-interview-question > Source(s) and further reading',
            ],
            difficulty: 'intermediate',
            prerequisites: ['interview-approach'],
            tags: ['interview', 'revision'],
            takeaways: [
              'Step 2: sketch the main components and connections, and justify your ideas.',
              'Step 3: dive into details of each core component.',
              'Step 4: identify and address bottlenecks given the constraints, discussing trade-offs.',
            ],
            checks: [
              {
                q: 'Which step is about identifying and addressing bottlenecks?',
                options: ['Step 1', 'Step 2', 'Step 3', 'Step 4'],
                answer: 3,
              },
            ],
          },
        ],
      },
      {
        id: 'estimation',
        title: 'Estimation references',
        lessons: [
          {
            id: 'back-of-the-envelope',
            slug: 'back-of-the-envelope-calculations',
            title: 'Back-of-the-Envelope Calculations',
            refs: ['back-of-the-envelope-calculations', 'appendix!'],
            difficulty: 'intermediate',
            prerequisites: ['interview-approach'],
            tags: ['interview'],
            toolkit: ['capacity', 'units'],
            takeaways: [
              'You may be asked to estimate by hand; the powers of two table and latency numbers are handy references.',
            ],
          },
          {
            id: 'powers-of-two',
            slug: 'powers-of-two',
            title: 'Powers of Two Table',
            refs: ['powers-of-two-table'],
            difficulty: 'beginner',
            prerequisites: ['back-of-the-envelope'],
            tags: ['interview', 'revision'],
            toolkit: ['units'],
            takeaways: ['2^10 ≈ 1 thousand (1 KB), 2^20 ≈ 1 million (1 MB), 2^30 ≈ 1 billion (1 GB), 2^40 ≈ 1 trillion (1 TB).'],
            checks: [
              {
                q: '2^30 bytes is approximately…',
                options: ['1 KB', '1 MB', '1 GB', '1 TB'],
                answer: 2,
              },
            ],
          },
          {
            id: 'latency-numbers',
            slug: 'latency-numbers',
            title: 'Latency Numbers Every Programmer Should Know',
            refs: ['latency-numbers-every-programmer-should-know'],
            difficulty: 'intermediate',
            prerequisites: ['back-of-the-envelope'],
            tags: ['interview', 'revision'],
            toolkit: ['latency'],
            takeaways: [
              'Memory is much faster than SSD, which is much faster than HDD; cross-continent round trips are ~150 ms.',
              'Handy metrics: sequential reads ~30 MB/s HDD, ~1 GB/s SSD, ~4 GB/s memory; ~2,000 round trips/s within a datacenter.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'system-design-problems',
    slug: 'system-design-problems',
    title: 'System Design Interview Problems',
    summary: 'All eight worked problems from the primer with full solutions, plus additional practice questions.',
    why: 'Applying the topics to complete designs is how the concepts become usable in an interview.',
    outcomes: ['Work through a design end-to-end using the four steps', 'Compare your design with a reference solution'],
    chapters: [
      {
        id: 'sd-overview',
        title: 'Overview',
        lessons: [
          {
            id: 'sd-questions-overview',
            slug: 'system-design-questions-overview',
            title: 'System Design Questions with Solutions',
            refs: ['system-design-interview-questions-with-solutions'],
            // The eight images are previews of diagrams studied in depth on each problem page.
            estimateOverride: { imageSeconds: 20 },
            difficulty: 'beginner',
            prerequisites: ['interview-design-steps'],
            tags: ['interview'],
            takeaways: ['Each problem has a sample discussion, code and diagrams in the solutions folder.'],
          },
        ],
      },
      {
        id: 'sd-problems',
        title: 'Worked problems',
        lessons: [
          {
            id: 'sd-scaling-aws',
            type: 'problem',
            slug: 'scaling-aws',
            title: 'Design a System that Scales to Millions of Users on AWS',
            refs: ['file:solutions/system_design/scaling_aws/README.md'],
            difficulty: 'beginner',
            solvingMinutes: 45,
            prerequisites: ['dns', 'load-balancer', 'horizontal-scaling', 'master-slave-replication', 'cdn', 'cache-fundamentals', 'asynchronism-overview'],
            tags: ['interview'],
          },
          {
            id: 'sd-pastebin',
            type: 'problem',
            slug: 'pastebin',
            title: 'Design Pastebin.com (or Bit.ly)',
            refs: ['file:solutions/system_design/pastebin/README.md'],
            difficulty: 'intermediate',
            solvingMinutes: 45,
            prerequisites: ['interview-design-steps', 'back-of-the-envelope', 'rdbms-acid', 'key-value-store', 'cache-fundamentals', 'rest'],
            tags: ['interview'],
          },
          {
            id: 'sd-query-cache',
            type: 'problem',
            slug: 'search-engine-query-cache',
            title: 'Design a Key-Value Cache for a Search Engine',
            refs: ['file:solutions/system_design/query_cache/README.md'],
            difficulty: 'intermediate',
            solvingMinutes: 40,
            prerequisites: ['interview-design-steps', 'cache-locations', 'cache-aside', 'key-value-store', 'sharding'],
            tags: ['interview'],
          },
          {
            id: 'sd-social-graph',
            type: 'problem',
            slug: 'social-network-data-structures',
            title: 'Design the Data Structures for a Social Network',
            refs: ['file:solutions/system_design/social_graph/README.md'],
            difficulty: 'intermediate',
            solvingMinutes: 45,
            prerequisites: ['interview-design-steps', 'sharding', 'graph-database', 'cache-fundamentals'],
            tags: ['interview'],
          },
          {
            id: 'sd-web-crawler',
            type: 'problem',
            slug: 'web-crawler',
            title: 'Design a Web Crawler',
            refs: ['file:solutions/system_design/web_crawler/README.md'],
            difficulty: 'advanced',
            solvingMinutes: 50,
            prerequisites: ['interview-design-steps', 'message-task-queues', 'nosql-basics', 'sharding', 'cache-fundamentals'],
            tags: ['interview'],
          },
          {
            id: 'sd-twitter',
            type: 'problem',
            slug: 'twitter-timeline-and-search',
            title: 'Design the Twitter Timeline and Search',
            refs: ['file:solutions/system_design/twitter/README.md'],
            difficulty: 'advanced',
            solvingMinutes: 55,
            prerequisites: ['interview-design-steps', 'cache-fundamentals', 'asynchronism-overview', 'sql-or-nosql', 'sharding', 'master-slave-replication'],
            tags: ['interview'],
          },
          {
            id: 'sd-mint',
            type: 'problem',
            slug: 'mint',
            title: 'Design Mint.com',
            refs: ['file:solutions/system_design/mint/README.md'],
            difficulty: 'advanced',
            solvingMinutes: 55,
            prerequisites: ['interview-design-steps', 'message-task-queues', 'rdbms-acid', 'sql-or-nosql', 'cache-fundamentals'],
            tags: ['interview'],
          },
          {
            id: 'sd-sales-rank',
            type: 'problem',
            slug: 'amazon-sales-rank',
            title: "Design Amazon's Sales Rank by Category Feature",
            refs: ['file:solutions/system_design/sales_rank/README.md'],
            difficulty: 'advanced',
            solvingMinutes: 50,
            prerequisites: ['interview-design-steps', 'asynchronism-overview', 'rdbms-acid', 'sql-or-nosql', 'cache-fundamentals'],
            tags: ['interview'],
          },
        ],
      },
      {
        id: 'sd-more-practice',
        title: 'More practice',
        lessons: [
          {
            id: 'additional-questions',
            slug: 'additional-interview-questions',
            title: 'Additional System Design Interview Questions',
            refs: ['additional-system-design-interview-questions'],
            difficulty: 'advanced',
            prerequisites: ['sd-questions-overview'],
            tags: ['interview'],
            takeaways: ['These questions have no worked solution in the repository — only links to external references.'],
          },
        ],
      },
    ],
  },
  {
    id: 'object-oriented-design',
    slug: 'object-oriented-design',
    title: 'Object-Oriented Design',
    summary: 'Six object-oriented design problems with constraints and original Python implementations.',
    why: 'OOD questions test how you model responsibilities and relationships in code.',
    outcomes: ['Model classes, responsibilities and relationships for a classic OOD prompt'],
    chapters: [
      {
        id: 'ood-overview-chapter',
        title: 'Overview',
        lessons: [
          {
            id: 'ood-overview',
            slug: 'object-oriented-design-overview',
            title: 'Object-Oriented Design Questions with Solutions',
            refs: ['object-oriented-design-interview-questions-with-solutions'],
            difficulty: 'beginner',
            tags: ['interview'],
            takeaways: ['The section is marked "under development"; "Design a circular array" has no solution yet.'],
          },
        ],
      },
      {
        id: 'ood-problems',
        title: 'Problems',
        lessons: [
          { id: 'ood-hash-map', type: 'ood', slug: 'hash-map', title: 'Design a Hash Map', dir: 'hash_table', notebook: 'hash_map.ipynb', difficulty: 'beginner', solvingMinutes: 20, related: ['key-value-store'], tags: ['interview'] },
          { id: 'ood-lru-cache', type: 'ood', slug: 'lru-cache', title: 'Design an LRU Cache', dir: 'lru_cache', notebook: 'lru_cache.ipynb', difficulty: 'intermediate', solvingMinutes: 25, related: ['cache-locations', 'cache-fundamentals'], tags: ['interview'] },
          { id: 'ood-deck-of-cards', type: 'ood', slug: 'deck-of-cards', title: 'Design a Deck of Cards', dir: 'deck_of_cards', notebook: 'deck_of_cards.ipynb', difficulty: 'beginner', solvingMinutes: 25, tags: ['interview'] },
          { id: 'ood-call-center', type: 'ood', slug: 'call-center', title: 'Design a Call Center', dir: 'call_center', notebook: 'call_center.ipynb', difficulty: 'intermediate', solvingMinutes: 30, related: ['message-task-queues'], tags: ['interview'] },
          { id: 'ood-parking-lot', type: 'ood', slug: 'parking-lot', title: 'Design a Parking Lot', dir: 'parking_lot', notebook: 'parking_lot.ipynb', difficulty: 'intermediate', solvingMinutes: 30, tags: ['interview'] },
          { id: 'ood-online-chat', type: 'ood', slug: 'online-chat', title: 'Design an Online Chat Server', dir: 'online_chat', notebook: 'online_chat.ipynb', difficulty: 'advanced', solvingMinutes: 35, related: ['microservices'], tags: ['interview'] },
        ],
      },
    ],
  },
  {
    id: 'real-world',
    slug: 'real-world-architectures',
    title: 'Real-World Architectures',
    summary: 'Papers and talks on real systems, company architectures and engineering blogs.',
    why: 'Seeing how real companies combine the building blocks grounds the theory.',
    outcomes: ['Identify shared principles and patterns across real systems'],
    chapters: [
      {
        id: 'architectures',
        title: 'Architectures',
        lessons: [
          {
            id: 'real-world-architectures',
            slug: 'real-world-systems',
            title: 'Real World Architectures',
            refs: ['real-world-architectures'],
            difficulty: 'advanced',
            prerequisites: ['sql-or-nosql', 'asynchronism-overview'],
            tags: ['interview'],
            takeaways: [
              'Do not focus on nitty-gritty details: identify shared principles, technologies and patterns.',
              'Study which problems each component solves, where it works and where it does not.',
            ],
          },
          {
            id: 'company-architectures',
            slug: 'company-architectures',
            title: 'Company Architectures',
            refs: ['company-architectures'],
            difficulty: 'advanced',
            prerequisites: ['real-world-architectures'],
            tags: ['interview'],
          },
          {
            id: 'company-engineering-blogs',
            slug: 'company-engineering-blogs',
            title: 'Company Engineering Blogs',
            refs: ['company-engineering-blogs'],
            difficulty: 'intermediate',
            tags: ['interview'],
            takeaways: ['Read the engineering blogs of companies you are interviewing with — questions may come from the same domain.'],
          },
        ],
      },
    ],
  },
  {
    id: 'reference',
    slug: 'revision-and-reference',
    title: 'Revision & Reference',
    summary: 'Anki flashcard decks, topics under development, contributing, credits and license.',
    why: 'Tools for retention, and the provenance of everything on this platform.',
    outcomes: ['Use spaced repetition to retain key concepts'],
    chapters: [
      {
        id: 'reference-chapter',
        title: 'Reference',
        lessons: [
          {
            id: 'anki-flashcards',
            slug: 'anki-flashcards',
            title: 'Anki Flashcards',
            refs: ['anki-flashcards'],
            difficulty: 'beginner',
            tags: ['revision'],
            takeaways: ['Three decks are provided: system design, system design exercises, and object-oriented design exercises. All are integrated into this site\'s flashcard trainer.'],
          },
          {
            id: 'under-development',
            slug: 'under-development',
            title: 'Topics Under Development',
            refs: ['under-development'],
            difficulty: 'advanced',
            takeaways: ['MapReduce, consistent hashing and scatter-gather are listed as topics still to be written in the primer.'],
          },
          {
            id: 'contributing',
            slug: 'contributing',
            title: 'Contributing to the Primer',
            refs: ['contributing'],
            difficulty: 'beginner',
          },
          {
            id: 'credits-license',
            slug: 'credits-and-license',
            title: 'Credits, Contact and License',
            refs: ['credits', 'contact-info', 'license'],
            difficulty: 'beginner',
          },
        ],
      },
    ],
  },
];

// Non-lesson destinations that render original content elsewhere in the app.
export const pages = [
  { id: 'about-translations', route: '/about', title: 'Language links and translation call-out', refs: ['_preamble'] },
];

// Repository documents rendered on /docs/:id (repository metadata & translations).
export const documents = [
  { id: 'awesome-system-design-resources', file: asdrReadme, title: 'awesome-system-design-resources — README (resource list)', kind: 'source-readme', origin: 'awesome-sdr' },
  { id: 'awesome-low-level-design', file: lldReadme, title: 'awesome-low-level-design — README (resource list)', kind: 'source-readme', origin: 'awesome-lld' },
  { id: 'contributing-guidelines', file: 'CONTRIBUTING.md', title: 'Contributing Guidelines', kind: 'repository-document' },
  { id: 'translations', file: 'TRANSLATIONS.md', title: 'Translations', kind: 'repository-document' },
  { id: 'readme-ja', file: 'README-ja.md', title: '日本語 (Japanese) — full primer', kind: 'translation', lang: 'ja', translationOf: 'README.md' },
  { id: 'readme-zh-hans', file: 'README-zh-Hans.md', title: '简体中文 (Simplified Chinese) — full primer', kind: 'translation', lang: 'zh-Hans', translationOf: 'README.md' },
  { id: 'readme-zh-tw', file: 'README-zh-TW.md', title: '繁體中文 (Traditional Chinese) — full primer', kind: 'translation', lang: 'zh-TW', translationOf: 'README.md' },
  ...['mint', 'pastebin', 'query_cache', 'sales_rank', 'scaling_aws', 'social_graph', 'twitter', 'web_crawler'].map((d) => ({
    id: `solution-${d.replace(/_/g, '-')}-zh-hans`,
    file: `solutions/system_design/${d}/README-zh-Hans.md`,
    title: `简体中文 — solution: ${d.replace(/_/g, ' ')}`,
    kind: 'translation',
    lang: 'zh-Hans',
    translationOf: `solutions/system_design/${d}/README.md`,
  })),
];

// Learning paths reference canonical lesson ids only.
const ALL = '*';
export const paths = [
  {
    id: 'complete',
    title: 'Complete System Design Mastery',
    audience: 'Anyone who wants to work through the entire primer systematically.',
    objectives: ['Cover every topic in a prerequisite-respecting order', 'Solve every system design and OOD problem', 'Finish with real-world architectures and revision'],
    difficulty: 'Beginner → Advanced',
    lessons: ALL,
  },
  {
    id: 'beginner',
    title: 'Beginner Foundations',
    audience: 'Engineers who are new to system design.',
    objectives: ['Understand the core building blocks one at a time', 'Learn the four-step interview approach', 'Finish two approachable worked problems'],
    difficulty: 'Beginner → Intermediate',
    lessons: [
      'welcome', 'topic-index', 'study-guide', 'start-here',
      'performance-vs-scalability', 'latency-vs-throughput', 'cap-theorem', 'consistency-patterns', 'availability-patterns', 'availability-in-numbers',
      'communication-osi', 'http', 'tcp', 'udp', 'dns', 'cdn',
      'load-balancer', 'lb-layer-4-7', 'horizontal-scaling', 'reverse-proxy', 'application-layer', 'microservices',
      'rdbms-acid', 'master-slave-replication', 'master-master-replication', 'federation', 'sharding', 'denormalization',
      'nosql-basics', 'key-value-store', 'document-store', 'sql-or-nosql',
      'cache-fundamentals', 'cache-locations', 'cache-aside', 'write-through',
      'asynchronism-overview', 'message-task-queues', 'back-pressure',
      'rest', 'security',
      'interview-approach', 'interview-design-steps', 'back-of-the-envelope',
      'sd-scaling-aws', 'sd-pastebin',
    ],
    extras: ['flashcards'],
  },
  {
    id: 'interview',
    title: 'Interview Preparation',
    audience: 'Candidates preparing for system design and object-oriented design interviews.',
    objectives: ['Master the interview method and estimation', 'Review the most-used trade-offs and components', 'Practise every worked problem, then the additional questions'],
    difficulty: 'Intermediate → Advanced',
    lessons: [
      'study-guide', 'interview-approach', 'interview-design-steps', 'back-of-the-envelope', 'powers-of-two', 'latency-numbers',
      'performance-vs-scalability', 'latency-vs-throughput', 'cap-theorem', 'consistency-patterns', 'availability-patterns', 'availability-in-numbers',
      'dns', 'cdn', 'load-balancer', 'lb-layer-4-7', 'horizontal-scaling', 'reverse-proxy', 'application-layer', 'microservices',
      'master-slave-replication', 'master-master-replication', 'replication-tradeoffs', 'federation', 'sharding', 'denormalization',
      'nosql-basics', 'sql-or-nosql',
      'cache-fundamentals', 'cache-locations', 'cache-what-to-cache', 'cache-aside', 'write-through', 'write-behind', 'refresh-ahead',
      'asynchronism-overview', 'message-task-queues', 'back-pressure', 'rpc-vs-rest', 'security',
      'sd-questions-overview', 'sd-scaling-aws', 'sd-pastebin', 'sd-query-cache', 'sd-social-graph', 'sd-web-crawler', 'sd-twitter', 'sd-mint', 'sd-sales-rank',
      'additional-questions',
      'ood-overview', 'ood-hash-map', 'ood-lru-cache', 'ood-deck-of-cards', 'ood-call-center', 'ood-parking-lot', 'ood-online-chat',
      'real-world-architectures', 'company-architectures', 'company-engineering-blogs',
    ],
    extras: ['flashcards', 'toolkit'],
  },
  {
    id: 'revision',
    title: 'Quick Revision',
    audience: 'Engineers who already know system design and want a fast refresher.',
    objectives: ['Revisit definitions, comparison tables and trade-offs', 'Refresh estimation numbers', 'Drill with spaced-repetition flashcards'],
    difficulty: 'Review',
    lessons: [
      'topic-index', 'performance-vs-scalability', 'latency-vs-throughput', 'cap-theorem', 'consistency-patterns', 'availability-in-numbers',
      'tcp', 'udp', 'cdn', 'lb-layer-4-7', 'reverse-proxy',
      'rdbms-acid', 'replication-tradeoffs', 'sharding', 'nosql-basics', 'sql-or-nosql',
      'cache-what-to-cache', 'cache-aside', 'write-through', 'write-behind', 'refresh-ahead',
      'back-pressure', 'rpc-vs-rest',
      'interview-approach', 'interview-design-steps', 'powers-of-two', 'latency-numbers',
    ],
    extras: ['flashcards', 'revision'],
  },
];

// Supplementary lessons (web/supplementary/*.md) are merged into the modules and
// paths above. They are written for this platform and labelled in the UI.
applySupplementary(modules, paths);
// Sidecar-discovered supplementary problems, OOD problems, extra lessons and paper notes.
applyDiscovered(modules, paths);
// Low-Level Design track from the vendored awesome-low-level-design (GPL-3.0) — see curriculum/lld.mjs.
applyLld(modules, paths);
// Two separate tracks, System Design and Low-Level Design, each with its own modules and paths (D-030).
applyTracks(modules, paths);

// Reading-time heuristics (configurable). See planning/DECISIONS.md D-007.
export const estimation = {
  // Deliberately conservative (owner request: overestimate rather than underestimate).
  // 130 wpm is a careful first read of dense technical prose; casual reading is ~200-250 wpm.
  proseWordsPerMinute: 130,
  codeLinesPerMinute: 8, // reading code closely enough to follow it
  simpleDiagramSeconds: 75,
  complexDiagramSeconds: 180,
  complexDiagramMinBytes: 180000, // larger architecture PNGs (and every interactive diagram) are treated as complex
  tableRowSeconds: 10,
  externalLinkSeconds: 3, // scanning reference lists
  readingMargin: 1.15, // +15% for pauses, scrolling back and looking things up
  minimumMinutes: 2,
  studyMultiplier: 2, // estimated study time = reading time * multiplier (re-reading, notes, checks)
  problemReviewMultiplier: 1.5,
};
