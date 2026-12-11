// Markdown parsing helpers for the content pipeline.
// Parses source Markdown into an mdast tree, then splits it into a flat list of
// heading-delimited "source sections" with GitHub-compatible anchors.
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import GithubSlugger, { slug as plainSlug } from 'github-slugger';
import { toString as mdToString } from 'mdast-util-to-string';

/**
 * GitHub (cmark-gfm) accepts inline HTML with unquoted URL attributes such as
 * `<a href=http://x.com/y>1</a>`; micromark does not, and would autolink the
 * URL together with the trailing `>1`. Quoting the attribute value restores
 * GitHub's rendering without altering any content. See DECISIONS.md D-011.
 */
export function normalizeHtmlCompat(source) {
  return source.replace(/<a\s+href=([^\s"'>]+)>/gi, '<a href="$1">');
}

export function parseMarkdown(source) {
  return unified().use(remarkParse).use(remarkGfm).parse(normalizeHtmlCompat(source));
}

/**
 * Split an mdast root into sections. Each section = one heading + the block
 * nodes that follow it until the next heading (of any depth).
 * Content before the first heading becomes a "_preamble" section (depth 0).
 *
 * Returned sections carry:
 *  - anchor: GitHub-style anchor (deduplicated exactly like GitHub does)
 *  - path:   stable heading path ("parent-slug/child-slug"), used as the section key
 *  - parentKey, depth, title, nodes, line range
 */
export function splitSections(root, file) {
  const slugger = new GithubSlugger();
  const sections = [];
  const stack = []; // open ancestors
  let current = {
    key: `${file}#_preamble`,
    file,
    anchor: '_preamble',
    title: '(preamble before first heading)',
    depth: 0,
    parentKey: null,
    nodes: [],
    startLine: 1,
  };
  sections.push(current);

  for (const node of root.children) {
    if (node.type === 'heading') {
      const title = mdToString(node).trim();
      const anchor = slugger.slug(title);
      while (stack.length && stack[stack.length - 1].depth >= node.depth) stack.pop();
      const parent = stack[stack.length - 1] || null;
      const localSlug = plainSlug(title) || 'section';
      let pathKey = parent ? `${parent.pathKey}/${localSlug}` : localSlug;
      // Disambiguate identical sibling paths with an ordinal suffix.
      const dupes = sections.filter((s) => s.pathKey === pathKey || (s.pathKey || '').startsWith(pathKey + '~'));
      if (dupes.length) pathKey = `${pathKey}~${dupes.length + 1}`;
      current = {
        key: `${file}#${pathKey}`,
        file,
        anchor,
        pathKey,
        title,
        depth: node.depth,
        parentKey: parent ? parent.key : null,
        heading: node,
        nodes: [],
        startLine: node.position?.start.line,
      };
      sections.push(current);
      stack.push(current);
    } else {
      current.nodes.push(node);
    }
  }
  // end lines
  for (let i = 0; i < sections.length; i++) {
    const next = sections[i + 1];
    sections[i].endLine = next ? next.startLine - 1 : root.position?.end.line;
  }
  // drop an empty preamble
  if (!sections[0].nodes.length) sections.shift();
  return sections;
}

/** All descendant sections (by parentKey chain) of a section, in document order. */
export function descendantsOf(sections, key) {
  const result = [];
  const keys = new Set([key]);
  for (const s of sections) {
    if (s.parentKey && keys.has(s.parentKey)) {
      keys.add(s.key);
      result.push(s);
    }
  }
  return result;
}

export { mdToString };
