import { getItem } from '../../content/catalog.js';
import { Link } from 'react-router';
import { Clock, MessageSquare, Boxes, BookOpen, TriangleAlert } from 'lucide-react';
import { useProgress } from '../../context/ProgressContext.jsx';
import { DifficultyBadge, StatusIcon, SupplementaryBadge } from '../common/ui.jsx';
import { statusOf, prerequisitesMet } from '../../services/stats.js';

const TYPE = { lesson: { label: 'Lesson', icon: BookOpen }, problem: { label: 'System design problem', icon: MessageSquare }, ood: { label: 'OOD problem', icon: Boxes } };

/** One curriculum item in a list: status, title, type, difficulty, time, readiness. */
export function ItemRow({ item, index, showModule, module }) {
  const { progress } = useProgress();
  const status = statusOf(progress, item.id);
  const ready = prerequisitesMet(progress, item);
  const T = TYPE[item.type];
  return (
    <li className={`item-row ${status}`}>
      <StatusIcon status={status} size={18} />
      {index !== undefined && <span className="item-row-index tabular">{index}</span>}
      <div className="item-row-main">
        <Link to={item.route} className="item-row-title">
          {item.title}
        </Link>
        <div className="item-row-meta">
          {item.type !== 'lesson' && (
            <span>
              <T.icon className="inline-icon" /> {T.label}
            </span>
          )}
          {showModule && module && <span>{module.title}</span>}
          {item.supplementary && <SupplementaryBadge title="Supplementary lesson written for this platform; not part of the System Design Primer." />}
          {!ready && status !== 'completed' && (
            <span className="warn" title={`Prerequisites: ${item.prerequisites.map((id) => getItem(id)?.title || id).join(', ')}`}>
              <TriangleAlert className="inline-icon" /> prerequisites not completed
            </span>
          )}
        </div>
      </div>
      <DifficultyBadge level={item.difficulty} />
      <span className="item-row-time" title={item.type === 'lesson' ? 'Estimated reading time (deliberately generous: careful first read, rounded up)' : 'Statement + solving + solution review (generous estimate)'}>
        <Clock className="inline-icon" /> {item.type === 'lesson' ? `${item.readingMinutes} min` : `~${item.studyMinutes} min`}
      </span>
    </li>
  );
}
