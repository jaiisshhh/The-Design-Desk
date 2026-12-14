// Converts mdast sections into sanitized, enhanced HAST that the React app
// renders with hast-util-to-jsx-runtime. All heavy lifting (sanitizing raw HTML,
// syntax highlighting, link + image resolution) happens at build time.
import { unified } from 'unified';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { visit, SKIP } from 'unist-util-visit';
import { toString as hastToString } from 'hast-util-to-string';
import { common, createLowlight } from 'lowlight';
import { stripPositions, words } from './util.mjs';

const lowlight = createLowlight(common);

export const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes['*'] || []), 'id'],
    code: [...(defaultSchema.attributes.code || []), ['className', /^language-./]],
    img: ['src', 'alt', 'title', 'width', 'height'],
    a: ['href', 'title', 'name'],
  },
  tagNames: [...defaultSchema.tagNames, 'figure', 'figcaption', 'u'],
};

const processor = unified()
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, sanitizeSchema);

export function sectionKind(title) {
  if (/^disadvantage/i.test(title)) return 'disadvantages';
  if (/^source\(s\)/i.test(title)) return 'sources';
  return 'content';
}

/**
 * Render one source section to a HAST <section> element.
 * ctx: { resolveLink(href, fromFile) -> {href, kind}, resolveImage(src, fromFile, usage) -> info,
 *        headingLevel(depth) -> 2..6 | null (null hides the heading), file, ownerId,
 *        externalLinks: [], images: [], codeBlocks: [] }
 */
export function renderSection(section, ctx) {
  const mdRoot = { type: 'root', children: [] };
  const level = section.heading ? ctx.headingLevel(section) : null;
  if (section.heading && level) {
    mdRoot.children.push({
      ...section.heading,
      depth: level,
      data: { hProperties: { id: section.anchor } },
    });
  }
  mdRoot.children.push(...section.nodes.map((n) => structuredClone(n)));
  const hast = processor.runSync(mdRoot);
  enhance(hast, section, ctx);

  const kind = sectionKind(section.title || '');
  const props = { className: ['src-section', `src-${kind}`], dataSourceKey: section.key, dataSourceLine: String(section.startLine || 1) };
  // When the heading is hidden we still keep the original anchor addressable.
  if (section.heading && !level) props.id = section.anchor;
  return stripPositions({ type: 'element', tagName: 'section', properties: props, children: hast.children });
}

function enhance(tree, section, ctx) {
  // 1) figures: <p align=center><img><br><i><a>Source: x</a></i></p>
  visit(tree, 'element', (node, index, parent) => {
    if (node.tagName !== 'p' || !parent) return;
    const kids = node.children.filter((c) => !(c.type === 'text' && !c.value.trim()));
    const img = kids.find((c) => c.tagName === 'img');
    if (!img) return;
    const caption = kids.find((c) => c.tagName === 'i' || c.tagName === 'em');
    const others = kids.filter((c) => c !== img && c !== caption && c.tagName !== 'br');
    if (others.length) return; // inline image inside prose: leave as-is
    const figure = {
      type: 'element',
      tagName: 'figure',
      properties: { className: ['diagram'] },
      children: [img, ...(caption ? [{ type: 'element', tagName: 'figcaption', properties: {}, children: caption.children }] : [])],
    };
    parent.children[index] = figure;
    return SKIP;
  });

  // 2) images
  visit(tree, 'element', (node) => {
    if (node.tagName !== 'img') return;
    const original = node.properties.src;
    const info = ctx.resolveImage(original, section.file, { sectionKey: section.key, line: section.startLine, ownerId: ctx.ownerId });
    node.properties.src = info.src;
    node.properties.loading = 'lazy';
    node.properties.decoding = 'async';
    if (info.width) {
      node.properties.width = info.width;
      node.properties.height = info.height;
    }
    const alt = (node.properties.alt || '').trim();
    if (!alt || /^imgur$/i.test(alt)) node.properties.alt = `Diagram: ${section.title || 'illustration'}`;
    node.properties.dataOriginalSrc = original;
    node.properties.dataResolution = info.resolution;
    if (info.repoPath) node.properties.dataRepoPath = info.repoPath;
    if (info.bytes) node.properties.dataBytes = String(info.bytes);
    if (info.remoteUrl) node.properties.dataRemote = info.remoteUrl;
    if (info.originalUrl) node.properties.dataOriginalUrl = info.originalUrl;
    if (info.missingUpstream) node.properties.dataMissing = 'upstream';
    ctx.images.push({ ...info, sectionKey: section.key, sectionTitle: section.title });
  });

  // 3) links
  visit(tree, 'element', (node, index, parent) => {
    if (node.tagName !== 'a' || !node.properties.href) return;
    const res = ctx.resolveLink(String(node.properties.href), section.file, section);
    node.properties.href = res.href;
    node.properties.dataLinkKind = res.kind;
    if (res.kind === 'external') {
      node.properties.target = '_blank';
      node.properties.rel = 'noopener noreferrer';
      // Links into a vendored source's non-vendored files (res.upstream) are not cited reading.
      if (!res.upstream) ctx.externalLinks.push({
        url: res.href,
        text: hastToString(node).trim(),
        sectionKey: section.key,
        sectionTitle: section.title,
        sectionKind: sectionKind(section.title || ''),
        inFigureCaption: parent?.tagName === 'figcaption' || parent?.tagName === 'i',
      });
    } else if (res.kind === 'download') {
      node.properties.download = '';
    } else if (res.kind === 'broken') {
      ctx.brokenLinks.push({ href: res.original, sectionKey: section.key, reason: res.reason });
    }
  });

  // 4) code blocks — highlight at build time
  visit(tree, 'element', (node) => {
    if (node.tagName !== 'pre') return;
    const code = node.children.find((c) => c.tagName === 'code');
    if (!code) return;
    const cls = (code.properties.className || []).find((c) => String(c).startsWith('language-'));
    const lang = cls ? String(cls).slice(9) : null;
    const text = hastToString(code).replace(/\n$/, '');
    // ```diagram blocks (supplementary content) become interactive architecture diagrams.
    if (lang === 'diagram') {
      try {
        const board = JSON.parse(text);
        node.tagName = 'figure';
        node.properties = { className: ['arch-diagram'], dataBoard: JSON.stringify(board) };
        node.children = [];
        ctx.boards = (ctx.boards || 0) + 1;
      } catch (e) {
        ctx.brokenLinks.push({ href: 'diagram', reason: `invalid diagram JSON in "${section.title}": ${e.message}` });
      }
      return SKIP;
    }
    let children;
    let detected = lang;
    try {
      if (lang && lowlight.registered(lang)) children = lowlight.highlight(lang, text).children;
    } catch { /* fall back to plain */ }
    if (!children) {
      children = [{ type: 'text', value: text }];
      detected = lang || 'text';
    }
    code.children = children;
    code.properties.className = ['hljs', `language-${detected}`];
    node.properties.dataLang = detected;
    node.properties.dataLines = String(text.split('\n').length);
    ctx.codeBlocks.push({ sectionKey: section.key, lang: detected, lines: text.split('\n').length });
    return SKIP;
  });
}

/** Highlight a source file (e.g. Python) into a HAST <pre><code>. */
export function highlightFile(text, lang) {
  let children;
  try {
    children = lowlight.highlight(lang, text).children;
  } catch {
    children = [{ type: 'text', value: text }];
  }
  return stripPositions({
    type: 'element',
    tagName: 'pre',
    properties: { dataLang: lang, dataLines: String(text.split('\n').length) },
    children: [{ type: 'element', tagName: 'code', properties: { className: ['hljs', `language-${lang}`] }, children }],
  });
}

/**
 * Content statistics for reading-time estimation. Code and table text are
 * counted separately so they are never double-counted as prose.
 */
export function measure(hastNodes) {
  let proseWords = 0;
  let codeLines = 0;
  let tableRows = 0;
  let images = 0;
  let links = 0;
  const imageBytes = [];
  const walk = (node, inCode, inTable) => {
    if (node.type === 'text') {
      if (!inCode && !inTable) proseWords += words(node.value);
      return;
    }
    if (node.type !== 'element' && node.type !== 'root') return;
    if (node.tagName === 'pre') {
      codeLines += Number(node.properties?.dataLines || 0);
      inCode = true;
    }
    if (node.tagName === 'table') inTable = true;
    if (node.tagName === 'tr' && inTable) tableRows++;
    if (node.tagName === 'img') {
      images++;
      imageBytes.push(Number(node.properties?.dataBytes || 0));
    }
    if (node.tagName === 'figure' && (node.properties?.className || []).includes('arch-diagram')) {
      images++;
      imageBytes.push(1e9); // architecture diagrams count as complex diagrams
    }
    if (node.tagName === 'a' && node.properties?.dataLinkKind === 'external') links++;
    (node.children || []).forEach((c) => walk(c, inCode, inTable));
  };
  hastNodes.forEach((n) => walk(n, false, false));
  return { proseWords, codeLines, tableRows, images, links, imageBytes };
}

/** Plain text of a HAST node, for search indexing. */
export function plainText(node) {
  return hastToString(node).replace(/\s+/g, ' ').trim();
}
