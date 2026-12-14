import { lazyComponent } from '../components/common/lazyComponent.jsx';
import { Link, useParams } from 'react-router';
import { Calculator, Gauge, Timer, HardDrive, Split, Database, Network, Boxes, Unplug, Inbox, Globe, ArrowLeft, Filter, ShieldCheck, PencilRuler } from 'lucide-react';
import { getItem } from '../content/catalog.js';
import { SupplementaryBadge, useDocumentTitle } from '../components/common/ui.jsx';
import { ItemLink } from '../components/learning/LessonParts.jsx';
import NotFound from './NotFound.jsx';

// Tools render directly (no Suspense spinner): the route loader preloads the selected tool's code.
const calc = (name) => lazyComponent(() => import('../components/toolkit/Calculators.jsx'), { pick: (m) => m[name] });
export const TOOLS = [
  { id: 'board', group: 'Practice', title: 'Drawing board', icon: PencilRuler, text: 'Sketch architectures with ready-made components, connect them and export as SVG or JSON.', lessons: ['interview-design-steps', 'load-balancer', 'cache-fundamentals'], Component: lazyComponent(() => import('../components/board/BoardTool.jsx')) },
  { id: 'capacity', group: 'Calculators', title: 'Capacity estimation calculator', icon: Calculator, text: 'Requests per second, storage growth, replication and bandwidth from user counts.', lessons: ['back-of-the-envelope', 'interview-approach', 'sd-pastebin'], Component: calc('CapacityCalculator') },
  { id: 'availability', group: 'Calculators', title: 'Availability calculator', icon: Gauge, text: 'Allowed downtime for any number of nines; availability in sequence vs parallel.', lessons: ['availability-in-numbers', 'availability-patterns'], Component: calc('AvailabilityCalculator') },
  { id: 'latency', group: 'Calculators', title: 'Latency reference explorer', icon: Timer, text: 'The primer’s latency numbers on a log scale, searchable.', lessons: ['latency-numbers', 'back-of-the-envelope'], Component: calc('LatencyExplorer') },
  { id: 'units', group: 'Calculators', title: 'Storage unit converter', icon: HardDrive, text: 'Bytes to petabytes, decimal (KB) vs binary (KiB) units.', lessons: ['powers-of-two', 'back-of-the-envelope'], Component: calc('UnitConverter') },
  { id: 'bloom', group: 'Calculators', title: 'Bloom filter calculator', icon: Filter, text: 'Bits, memory and hash functions for a target false-positive rate.', lessons: ['probabilistic-data-structures', 'storage-engines'], Component: calc('BloomCalculator') },
  { id: 'load-balancer', group: 'Simulations', title: 'Load balancing simulator', icon: Network, text: 'Round robin, weighted, least-loaded, random and sticky sessions; failures and uneven capacity.', lessons: ['load-balancer', 'lb-layer-4-7', 'horizontal-scaling'], Component: lazyComponent(() => import('../components/simulations/LoadBalancerSim.jsx')) },
  { id: 'cache', group: 'Simulations', title: 'Caching simulator', icon: Database, text: 'Cache-aside with LRU, TTL, skewed keys, hit rate, latency, DB load and stale reads.', lessons: ['cache-fundamentals', 'cache-aside', 'cache-locations'], Component: lazyComponent(() => import('../components/simulations/CacheSim.jsx')) },
  { id: 'sharding', group: 'Simulations', title: 'Database sharding visualizer', icon: Split, text: 'Partition by initial, geography, modulo or consistent hashing; hot shards and rebalancing.', lessons: ['sharding', 'federation'], Component: lazyComponent(() => import('../components/simulations/ShardingSim.jsx')) },
  { id: 'replication', group: 'Simulations', title: 'Replication visualizer', icon: Boxes, text: 'Synchronous vs asynchronous replication, replication lag, stale reads and failover data loss.', lessons: ['master-slave-replication', 'replication-tradeoffs', 'consistency-patterns'], Component: lazyComponent(() => import('../components/simulations/ReplicationSim.jsx')) },
  { id: 'cap', group: 'Simulations', title: 'CAP theorem demonstration', icon: Unplug, text: 'What CP and AP systems do when the network partitions.', lessons: ['cap-theorem', 'consistency-patterns'], Component: lazyComponent(() => import('../components/simulations/CapSim.jsx')) },
  { id: 'queue', group: 'Simulations', title: 'Message queue & back pressure', icon: Inbox, text: 'Producers, a queue and consumers; bottlenecks, memory spill, 503s and backoff.', lessons: ['message-task-queues', 'back-pressure', 'asynchronism-overview'], Component: lazyComponent(() => import('../components/simulations/QueueSim.jsx')) },
  { id: 'rate-limiter', group: 'Simulations', title: 'Rate limiter simulator', icon: ShieldCheck, text: 'Fixed window, sliding window log/counter, token bucket and leaky bucket on the same traffic.', lessons: ['rate-limiting', 'back-pressure'], Component: lazyComponent(() => import('../components/simulations/RateLimiterSim.jsx')) },
  { id: 'cdn', group: 'Simulations', title: 'CDN request flow', icon: Globe, text: 'Edge hits vs origin fetches, TTL expiry and push vs pull CDNs.', lessons: ['cdn', 'cache-locations'], Component: lazyComponent(() => import('../components/simulations/CdnSim.jsx')) },
];

export default function Toolkit() {
  const { toolId } = useParams();
  const tool = TOOLS.find((t) => t.id === toolId);
  useDocumentTitle(tool ? tool.title : 'Toolkit');
  if (toolId && !tool) return <NotFound what="tool" />;
  if (tool) {
    const C = tool.Component;
    return (
      <div className="page">
        <Link to="/toolkit" className="muted" style={{ fontSize: 13.5 }}>
          <ArrowLeft className="inline-icon" /> All tools
        </Link>
        <header className="page-header" style={{ marginTop: 8 }}>
          <div className="eyebrow" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {tool.group} <SupplementaryBadge title="Interactive tools are built for this platform to illustrate the primer's concepts. They are simplified models, not part of the original repository." />
          </div>
          <h1>{tool.title}</h1>
          <p>{tool.text}</p>
          <div className="related-inline">
            <span className="faint">Related lessons:</span>
            {tool.lessons.map((id) => (
              <ItemLink key={id} id={id} />
            ))}
          </div>
        </header>
        <C />
      </div>
    );
  }
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          Toolkit <SupplementaryBadge title="Supplementary learning tools built for this platform." />
        </div>
        <h1>System design toolkit</h1>
        <p>
          Calculators for back-of-the-envelope estimation and interactive simulations of the building blocks. They are supplementary: each one states its assumptions and links to
          the original lessons it illustrates. Everything runs locally in your browser.
        </p>
      </header>
      {['Practice', 'Calculators', 'Simulations'].map((g) => (
        <section key={g} className="section" style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 18, marginBottom: 12 }}>{g}</h2>
          <div className="grid grid-3">
            {TOOLS.filter((t) => t.group === g).map((t) => (
              <Link key={t.id} to={`/toolkit/${t.id}`} className="card card-link tile">
                <t.icon aria-hidden="true" />
                <div>
                  <div className="card-title">{t.title}</div>
                  <div className="card-sub">{t.text}</div>
                  <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>
                    For: {t.lessons.map((id) => getItem(id)?.title).join(' · ')}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
