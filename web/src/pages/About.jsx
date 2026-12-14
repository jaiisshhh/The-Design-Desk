import { Link } from 'react-router';
import { ExternalLink, Download, Languages, ShieldCheck, Sparkles, BookOpen, Layers, FileCheck, Boxes } from 'lucide-react';
import { catalog, loadPages, getItem, GITHUB_URL } from '../content/catalog.js';
import { useAsync } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { useDocumentTitle } from '../components/common/ui.jsx';

const fmtBytes = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

export default function About() {
  useDocumentTitle('About & license');
  const { data: pages } = useAsync(() => loadPages(), []);
  const s = catalog.stats;
  const lld = (catalog.sources || []).find((x) => x.id === 'awesome-lld');
  const asdr = (catalog.sources || []).find((x) => x.id === 'awesome-sdr');
  const showCoverage = import.meta.env.DEV || import.meta.env.VITE_ENABLE_COVERAGE_PAGE === 'true';
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">About</div>
        <h1>About The Design Desk</h1>
        <p>
          A structured learning platform built on <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">The System Design Primer</a>, the open-source guide by{' '}
          <strong>Donne Martin</strong> and its contributors. Its low-level design section also draws on{' '}
          <a href={lld?.repository} target="_blank" rel="noopener noreferrer">
            awesome-low-level-design
          </a>{' '}
          by <strong>Ashish Pratap Singh</strong> and its contributors, and its <Link to="/topics">Topic map</Link> follows{' '}
          <a href={asdr?.repository} target="_blank" rel="noopener noreferrer">
            awesome-system-design-resources
          </a>{' '}
          by the same author.
        </p>
      </header>

      <div className="callout callout-info">
        <ShieldCheck aria-hidden="true" />
        <span>
          This is an independent learning project. It is <strong>not affiliated with, sponsored by or endorsed by</strong> Donne Martin, Ashish Pratap Singh, the contributors to these
          repositories, or any company mentioned in the content.
        </span>
      </div>

      <section className="section prose" style={{ fontSize: 15.5 }}>
        <h2>Where the content comes from</h2>
        <p>
          All educational text, diagrams, interview questions, solutions, code and flashcards are taken from the System Design Primer repository (a local copy is the source of truth
          for this build). The content pipeline parses the original Markdown, notebooks and Anki decks and renders them here without rewriting them. Every lesson shows a source note
          linking to the original file and heading on GitHub.
        </p>
        <p>
          The low-level design problems, their class diagrams and Python solutions, the OOP concept lessons and the design-pattern example code come from awesome-low-level-design.
          A copy of the parts this site uses is kept unmodified in the repository (<code>sources/awesome-low-level-design</code>, commit <code>{lld?.commit?.slice(0, 7)}</code>) and
          rendered the same way, with a source note on every page.
        </p>
        <p>
          The <Link to="/topics">Topic map</Link> follows the structure of awesome-system-design-resources, a curated list of system design reading (copy kept unmodified in{' '}
          <code>sources/awesome-system-design-resources</code>, commit <code>{asdr?.commit?.slice(0, 7)}</code>). Each of its topics links to the lessons that teach it here and to
          the article the list recommends; those articles are third-party pages and are not reproduced. Its Python reference implementations (rate limiting, load balancing,
          consistent hashing) are shown unmodified under the matching lessons, with notes and corrected versions where they have bugs. The {s.topicLessons || 0} in-depth topic lessons
          that fill out the map are original writing for this site.
        </p>
        <h2>What this platform changes</h2>
        <ul>
          <li>
            <strong>Reorganized:</strong> the single long README is split into {s.primerLessons} lessons, ordered by prerequisites (for
            example, TCP/UDP come before layer-4/layer-7 load balancing).
          </li>
          <li>
            <strong>Restructured:</strong> the {s.systemDesignProblems} worked problems are presented step by step with a practice mode; OOD notebooks are shown with their Python files.
          </li>
          <li>
            <strong>Localized assets:</strong> diagrams that the original Markdown loads from Imgur are served from the identical local copies in the repository.
          </li>
        </ul>
        <h2>What is supplementary (not from the primer)</h2>
        <p>
          Anything labelled <span className="badge badge-supplementary"><Sparkles /> Supplementary</span> was written for this platform: key takeaways, knowledge checks, module "why"
          and outcomes, practice hints (derived from solution headings), the derived OOD object model, the study planner, difficulty labels, time estimates, the toolkit's
          calculators and simulations, the {s.supplementaryLessons} supplementary lessons and their two modules (Distributed Systems Deep Dive, Reliability & Operations), and the
          notes on the {s.lldPatterns || 0} design-pattern pages. They are grounded in the original text but are not part of it.
        </p>
      </section>

      <section className="section" id="supplementary">
        <h2 style={{ fontSize: 20, marginBottom: 10 }}>
          <Sparkles className="inline-icon" /> Supplementary lessons ({s.supplementaryLessons})
        </h2>
        <p style={{ fontSize: 14.5, color: 'var(--text-2)', marginBottom: 10 }}>
          These lessons cover topics the primer does not include or lists as "under development". They were written for this platform (source files in{' '}
          <code>web/supplementary/</code>), cite their sources, link back to the related primer lessons, and are excluded from the content-coverage metrics.
        </p>
        <ul className="plain-list" style={{ columns: '2 280px' }}>
          {catalog.items
            .filter((i) => i.supplementary && !i.origin)
            .map((i) => (
              <li key={i.id}>
                <Link to={i.route}>{i.title}</Link>
              </li>
            ))}
        </ul>
      </section>

      <section className="section">
        <div className="grid grid-3">
          <div className="card">
            <BookOpen className="inline-icon" /> <strong>{s.primerLessons}</strong> primer lessons + <strong>{s.supplementaryLessons}</strong> supplementary
          </div>
          <div className="card">
            <Layers className="inline-icon" /> <strong>{s.systemDesignProblems + s.oodProblems + (s.lldProblems || 0)}</strong> problems with full solutions
          </div>
          <div className="card">
            <FileCheck className="inline-icon" /> <strong>{s.externalResources}</strong> external resources preserved
          </div>
        </div>
      </section>

      <section className="section" id="license">
        <h2 style={{ fontSize: 20, marginBottom: 10 }}>License</h2>
        <p style={{ fontSize: 14.5, color: 'var(--text-2)' }}>
          The primer is licensed under the Creative Commons Attribution 4.0 International License (CC BY 4.0). The original LICENSE.txt reads:
        </p>
        <pre className="license-box">{catalog.license}</pre>
        <p style={{ fontSize: 14, color: 'var(--muted)' }}>
          Attribution: "The System Design Primer" by Donne Martin and contributors, <a href={GITHUB_URL}>{GITHUB_URL}</a>, licensed under{' '}
          <a href="http://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
            CC BY 4.0
          </a>
          . Changes: content reorganized into lessons, rendered as a web application, with supplementary material clearly labelled. Third-party diagrams carry the source credits given
          in the primer. See also <Link to={getItem('credits-license').route}>Credits, contact and license</Link> and the{' '}
          <Link to="/docs/contributing-guidelines">contributing guidelines</Link>.
        </p>
        {lld && (
          <>
            <h3 style={{ fontSize: 17, margin: '22px 0 8px' }}>
              <Boxes className="inline-icon" /> awesome-low-level-design and this site's license
            </h3>
            <p style={{ fontSize: 14.5, color: 'var(--text-2)' }}>
              awesome-low-level-design by {lld.author} (
              <a href={lld.repository} target="_blank" rel="noopener noreferrer">
                {lld.repository}
              </a>
              ) is licensed under the GNU General Public License v3.0
              {lld.licenseUrl && (
                <>
                  {' '}
                  (
                  <a href={lld.licenseUrl} download>
                    full license text
                  </a>
                  )
                </>
              )}
              . Because this site includes that code, The Design Desk itself is released under GPL-3.0; the primer's text keeps its CC BY 4.0 license. The repository's{' '}
              <code>LICENSING.md</code> explains which license covers which part. Changes: problems, diagrams and code are presented as web pages with navigation, progress tracking
              and notes; the files themselves are not modified.
            </p>
          </>
        )}
      </section>

      <section className="section" id="translations">
        <h2 style={{ fontSize: 20, marginBottom: 10 }}>
          <Languages className="inline-icon" /> Translations
        </h2>
        <p style={{ fontSize: 14.5, color: 'var(--text-2)', marginBottom: 10 }}>
          The repository ships complete translations, rendered here in full. The curriculum itself uses the English original.
        </p>
        <ul className="plain-list">
          {catalog.documents
            .filter((d) => d.kind === 'translation')
            .map((d) => (
              <li key={d.id}>
                <Link to={`/docs/${d.id}`}>{d.title}</Link> <span className="faint">({d.file})</span>
              </li>
            ))}
          <li>
            <Link to="/docs/translations">Translation status and maintainers (TRANSLATIONS.md)</Link>
          </li>
        </ul>
        {pages?.['about-translations'] && (
          <details style={{ marginTop: 12 }}>
            <summary className="muted" style={{ cursor: 'pointer', fontSize: 13.5 }}>
              Original language bar from the top of the README (links to in-progress translations)
            </summary>
            <HastRenderer nodes={pages['about-translations']} />
          </details>
        )}
      </section>

      <section className="section" id="downloads">
        <h2 style={{ fontSize: 20, marginBottom: 10 }}>
          <Download className="inline-icon" /> Downloadable originals ({catalog.downloads.length})
        </h2>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Size</th>
              </tr>
            </thead>
            <tbody>
              {catalog.downloads.map((d) => (
                <tr key={d.path}>
                  <td>
                    <a href={d.url} download>
                      {d.path}
                    </a>
                  </td>
                  <td className="tabular">{fmtBytes(d.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
          <code>.graffle</code> files are OmniGraffle diagram sources; <code>.apkg</code> files open in{' '}
          <a href="https://apps.ankiweb.net/" target="_blank" rel="noopener noreferrer">
            Anki <ExternalLink className="inline-icon" />
          </a>
          ; notebooks open in Jupyter.
        </p>
      </section>

      {showCoverage && (
        <section className="section">
          <h2 style={{ fontSize: 20, marginBottom: 10 }}>Content coverage</h2>
          <p style={{ fontSize: 14.5 }}>
            Inspect how every repository file and section maps to this site: <Link to="/dev/coverage">coverage inspector</Link> (development only). The same data is in{' '}
            <code>planning/coverage-report.md</code>.
          </p>
        </section>
      )}
    </div>
  );
}
