// Object-oriented design problems: notebooks (.ipynb) + Python sources.
// Python is never executed; classes are derived with a small line-based scanner
// that only reads `class` and `def` declarations.
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './util.mjs';

export function readNotebook(relPath) {
  const nb = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
  return nb.cells.map((c, i) => ({
    index: i,
    type: c.cell_type,
    source: Array.isArray(c.source) ? c.source.join('') : String(c.source || ''),
  }));
}

/** Strip a leading IPython `%%writefile name.py` magic; return {filename, code}. */
export function splitWritefile(source) {
  const m = /^%%writefile\s+(\S+)\s*\n/.exec(source);
  if (!m) return { filename: null, code: source };
  return { filename: m[1], code: source.slice(m[0].length) };
}

/** True when a method body contains only pass / ... / comments / a docstring. */
function isStubBody(bodyLines) {
  const text = bodyLines.join('\n').replace(/"""[\s\S]*?"""/g, '').replace(/'''[\s\S]*?'''/g, '');
  const meaningful = text.split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#'));
  return meaningful.every((x) => x === 'pass' || x === '...');
}

/** Derive classes, bases, enum members, attributes and methods from Python source text. */
export function scanPythonClasses(code) {
  const lines = code.split('\n');
  const classes = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cm = /^class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/.exec(line);
    if (cm) {
      const bases = (cm[2] || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && s !== 'object' && !s.startsWith('metaclass'));
      current = { name: cm[1], bases, methods: [], abstract: /metaclass\s*=\s*ABCMeta/.test(cm[2] || ''), enumMembers: [], attributes: [] };
      classes.push(current);
      continue;
    }
    if (!current) continue;
    if (/^\S/.test(line) && line.trim()) {
      current = null;
      continue;
    }
    const mm = /^\s{4}def\s+(\w+)\s*\(([^)]*)\)?/.exec(line);
    if (mm) {
      const inlineStub = /#\s*\.\.\.\s*$/.test(line);
      const body = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() && !/^\s{8}/.test(lines[j])) break;
        body.push(lines[j]);
      }
      const abstractMethod = /@abstractmethod/.test(lines[i - 1] || '');
      current.methods.push({
        name: mm[1],
        params: (mm[2] || '').split(',').map((s) => s.trim()).filter((p) => p && p !== 'self'),
        stub: inlineStub || (!abstractMethod && isStubBody(body)),
        abstract: abstractMethod,
      });
      continue;
    }
    const em = /^\s{4}([A-Z][A-Z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (em && current.bases.includes('Enum')) current.enumMembers.push(em[1]);
    const am = /^\s{8}self\.(\w+)\s*=/.exec(line);
    if (am && !current.attributes.includes(am[1])) current.attributes.push(am[1]);
  }
  return classes;
}
