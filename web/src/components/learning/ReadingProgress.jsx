import { useScrollRatio } from '../../hooks/useContent.js';

/** Thin reading-progress bar at the top of a page. */
export function ReadingProgressBar() {
  const ratio = useScrollRatio();
  return <div className="reading-progress" style={{ transform: `scaleX(${ratio})` }} aria-hidden="true" />;
}

/** "Read N% of page" text. */
export function ReadPercent() {
  const ratio = useScrollRatio();
  return <>Read {Math.round(ratio * 100)}% of page</>;
}
