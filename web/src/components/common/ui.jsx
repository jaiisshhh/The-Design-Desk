import { useEffect, useRef } from 'react';
import { CircleCheck, Circle, CircleDot, X, Sparkles } from 'lucide-react';
import { useUi } from '../../context/UiContext.jsx';

const DIFF_LABEL = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', 'beginner-intermediate': 'Beginner–Intermediate' };

export function DifficultyBadge({ level, compact = false }) {
  if (!level) return null;
  const cls = level.startsWith('beginner') ? 'beginner' : level;
  return (
    <span className={`badge badge-${cls}`} title={`Difficulty: ${DIFF_LABEL[level] || level}`}>
      {compact ? (DIFF_LABEL[level] || level).slice(0, 3) : DIFF_LABEL[level] || level}
    </span>
  );
}

export function StatusIcon({ status, size = 16, label = true }) {
  const Icon = status === 'completed' ? CircleCheck : status === 'in-progress' ? CircleDot : Circle;
  const text = status === 'completed' ? 'Completed' : status === 'in-progress' ? 'In progress' : 'Not started';
  return (
    <span className={`status-icon ${status}`} style={{ width: size, height: size }} title={text}>
      <Icon width={size} height={size} aria-hidden="true" />
      {label && <span className="sr-only">{text}</span>}
    </span>
  );
}

export function ProgressBar({ value, label, success, showLabel = true }) {
  const v = Math.max(0, Math.min(100, Math.round(value || 0)));
  return (
    <div>
      {showLabel && label !== undefined && (
        <div className="progress-label">
          <span>{label}</span>
          <span className="tabular">{v}%</span>
        </div>
      )}
      <div className={`progress${success || v === 100 ? ' success' : ''}`} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={typeof label === 'string' ? label : 'Progress'}>
        <span style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export function Ring({ value, size = 44 }) {
  const v = Math.max(0, Math.min(100, Math.round(value || 0)));
  return (
    <div className="ring" style={{ '--pct': v, '--size': `${size}px` }} role="img" aria-label={`${v}% complete`}>
      <span>{v}%</span>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action, level = 2 }) {
  const H = `h${level}`;
  return (
    <div className="empty">
      {Icon && <Icon aria-hidden="true" />}
      <H className="empty-title">{title}</H>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** Friendly replacement for a failed content load, with a retry. */
export function LoadError({ what = 'this page' }) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <div className="callout callout-warning" role="alert" style={{ alignItems: 'center' }}>
      <span style={{ flex: 1 }}>
        We couldn’t load {what}. {offline ? 'You appear to be offline — reconnect and try again.' : 'Please check your connection and try again.'}
      </span>
      <button className="btn btn-sm" onClick={() => window.location.reload()}>
        Try again
      </button>
    </div>
  );
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

export function SupplementaryBadge({ title = 'Written for this platform and grounded in the original lesson text. Not part of the original repository.' }) {
  return (
    <span className="badge badge-supplementary" title={title}>
      <Sparkles aria-hidden="true" /> Supplementary
    </span>
  );
}

/** Accessible modal dialog: Esc closes, focus moves in and is restored on close. */
export function Dialog({ open, onClose, title, children, wide = false, labelledBy }) {
  const ref = useRef(null);
  const lastFocus = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    lastFocus.current = document.activeElement;
    const el = ref.current;
    const focusable = el?.querySelector('input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])');
    (focusable || el)?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll('input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      lastFocus.current?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={wide ? { width: 'min(860px, 100%)' } : undefined} role="dialog" aria-modal="true" aria-labelledby={labelledBy || 'dialog-title'} ref={ref} tabIndex={-1}>
        {title && (
          <div className="dialog-header">
            <h2 id="dialog-title" style={{ fontSize: 16 }}>
              {title}
            </h2>
            <button className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close dialog">
              <X />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useUi();
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.message}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action.onClick();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Segmented({ value, onChange, options, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} title={o.title}>
          {o.icon && <o.icon aria-hidden="true" />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label, panels = false }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={value === t.id}
          aria-controls={panels && value === t.id ? `panel-${t.id}` : undefined}
          className="tab"
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            const i = tabs.findIndex((x) => x.id === value);
            if (e.key === 'ArrowRight') onChange(tabs[(i + 1) % tabs.length].id);
            if (e.key === 'ArrowLeft') onChange(tabs[(i - 1 + tabs.length) % tabs.length].id);
          }}
        >
          {t.icon && <t.icon width={15} height={15} aria-hidden="true" />}
          {t.label}
          {t.count !== undefined && <span className="badge" style={{ height: 18 }}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · The Design Desk` : 'The Design Desk';
  }, [title]);
}
