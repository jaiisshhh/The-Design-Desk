import { Link } from 'react-router';
import { Brain, Swords, Calculator, PencilRuler, MessageSquare, Boxes, NotebookText, Pin } from 'lucide-react';
import { catalog, problemItems, oodItems } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { SupplementaryBadge, useDocumentTitle } from '../components/common/ui.jsx';
import { dayKey } from '../services/progress/schema.js';

export default function Practice() {
  useDocumentTitle('Practice');
  const { progress } = useProgress();
  const today = progress.reviewLog[dayKey()];
  const tiles = [
    { to: '/review', icon: Brain, title: 'Daily review', text: today ? `Done today: ${today.cards} cards, ${today.questions} questions` : 'Due flashcards + spaced quiz questions + one estimate' },
    { to: '/mock', icon: Swords, title: 'Mock interview', text: `${progress.mocks.length} sessions so far · timed phases, follow-ups and a rubric` },
    { to: '/interview', icon: MessageSquare, title: 'System design problems', text: `${problemItems.length} worked problems with practice mode` },
    { to: '/ood', icon: Boxes, title: 'Low-level design', text: `${oodItems.filter((i) => i.lld?.kind !== 'pattern').length} problems with Python solutions, plus ${catalog.stats.lldPatterns || 0} design patterns` },
    { to: '/practice/estimation', icon: Calculator, title: 'Estimation practice', text: `${catalog.stats.estimationExercises || 0} back-of-the-envelope exercises` },
    { to: '/toolkit/board', icon: PencilRuler, title: 'Drawing board', text: 'Sketch architectures, export SVG/JSON' },
    { to: '/flashcards', icon: Brain, title: 'Flashcards', text: `${catalog.stats.flashcards + (catalog.stats.supplementaryFlashcards || 0)} cards with spaced repetition` },
    { to: '/notebook', icon: NotebookText, title: 'My notebook', text: 'All your notes and highlights, exportable' },
    { to: '/cheatsheet', icon: Pin, title: 'My cheat sheet', text: `${progress.pins.length} pinned items, printable` },
  ];
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          Practice <SupplementaryBadge title="Practice tools built for this platform." />
        </div>
        <h1>Practise until it sticks</h1>
        <p>Reading is not enough. Review a little every day, solve problems under time pressure, and keep your own notes and cheat sheet.</p>
      </header>
      <div className="grid grid-3">
        {tiles.map((t) => (
          <Link key={t.to} to={t.to} className="card card-link tile">
            <t.icon aria-hidden="true" />
            <div>
              <div className="card-title">{t.title}</div>
              <div className="card-sub">{t.text}</div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
