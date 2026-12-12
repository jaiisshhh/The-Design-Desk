import { useMemo, useState } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import { toString } from 'hast-util-to-string';
import { Check, Copy, ChevronDown, ChevronRight, Download } from 'lucide-react';

const LANG_LABEL = { python: 'Python', json: 'JSON', bash: 'Shell', shell: 'Shell', sql: 'SQL', javascript: 'JavaScript', text: 'Text', plaintext: 'Text' };
const COLLAPSE_AT = 28;

/**
 * Code block from build-time HAST (<pre data-lang data-lines><code class="hljs">…</code></pre>).
 * Features: language label, optional file name, copy, line numbers, expand/collapse.
 */
export function CodeBlock({ node, fileName, download, defaultExpanded, showLineNumbers }) {
  const [copied, setCopied] = useState(false);
  const code = node?.children?.find((c) => c.tagName === 'code') || node;
  const lang = node?.properties?.dataLang || 'text';
  const text = useMemo(() => toString(code), [code]);
  const lines = text.split('\n').length;
  const long = lines > COLLAPSE_AT;
  const [expanded, setExpanded] = useState(defaultExpanded ?? !long);
  const numbers = showLineNumbers ?? lines > 3;
  const rendered = useMemo(() => toJsxRuntime({ type: 'root', children: code.children || [] }, { Fragment, jsx, jsxs }), [code]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="lang">{LANG_LABEL[lang] || lang}</span>
        {fileName && <span className="file">{fileName}</span>}
        <span className="faint">{lines} lines</span>
        <span className="spacer" />
        {download && (
          <a className="btn btn-ghost btn-sm" href={download} download>
            <Download /> Download
          </a>
        )}
        {long && (
          <button className="btn btn-ghost btn-sm" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? <ChevronDown /> : <ChevronRight />} {expanded ? 'Collapse' : 'Expand'}
          </button>
        )}
        <button className="btn btn-ghost btn-sm" onClick={copy} aria-label="Copy code to clipboard">
          {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className={`code-body${!expanded ? ' collapsed' : ''}`} tabIndex={0} role="region" aria-label={`${LANG_LABEL[lang] || lang} code${fileName ? ` ${fileName}` : `: ${text.trim().split(/\r?\n/)[0].slice(0, 50)}`}`}>
        {numbers && (
          <div className="code-gutter" aria-hidden="true">
            {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
          </div>
        )}
        <pre>
          <code className={`hljs language-${lang}`}>{rendered}</code>
        </pre>
      </div>
      {long && !expanded && (
        <div className="code-expand">
          <button className="btn btn-sm" onClick={() => setExpanded(true)}>
            Show all {lines} lines
          </button>
        </div>
      )}
    </div>
  );
}
