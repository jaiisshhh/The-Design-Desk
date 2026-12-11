// Extracts the original Anki decks (.apkg = zip containing a SQLite collection)
// using fflate + Node's built-in node:sqlite. Card HTML is sanitized (inline
// styles removed) and camo/imgur images are mapped to local copies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { DatabaseSync } from 'node:sqlite';
import { fromHtml } from 'hast-util-from-html';
import { sanitize } from 'hast-util-sanitize';
import { visit } from 'unist-util-visit';
import { toString as hastToString } from 'hast-util-to-string';
import { sanitizeSchema } from './render.mjs';
import { REPO_ROOT, stripPositions } from './util.mjs';

export const DECKS = [
  { id: 'system-design', file: 'resources/flash_cards/System Design.apkg', title: 'System Design' },
  { id: 'system-design-exercises', file: 'resources/flash_cards/System Design Exercises.apkg', title: 'System Design Exercises' },
  { id: 'oo-design', file: 'resources/flash_cards/OO Design.apkg', title: 'Object-Oriented Design Exercises' },
];

export function extractDecks({ resolveImage, resolveLink }) {
  const decks = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sda-anki-'));
  try {
    for (const deck of DECKS) {
      const files = unzipSync(new Uint8Array(fs.readFileSync(path.join(REPO_ROOT, deck.file))));
      const dbPath = path.join(tmp, `${deck.id}.anki2`);
      fs.writeFileSync(dbPath, files['collection.anki2']);
      const media = files.media ? JSON.parse(Buffer.from(files.media).toString('utf8') || '{}') : {};
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const notes = db.prepare('SELECT id, guid, flds, tags FROM notes ORDER BY id').all();
      db.close();
      const cards = notes.map((n, i) => {
        const [front, back] = String(n.flds).split('\x1f');
        const frontTree = clean(front, deck.file, resolveImage, resolveLink);
        const backTree = clean(back || '', deck.file, resolveImage, resolveLink);
        return {
          id: `${deck.id}:${n.id}`,
          ankiNoteId: String(n.id),
          ankiGuid: n.guid,
          order: i,
          front: hastToString(frontTree).replace(/\s+/g, ' ').trim(),
          back: backTree,
          backText: hastToString(backTree).replace(/\s+/g, ' ').trim(),
          tags: String(n.tags || '').trim().split(/\s+/).filter(Boolean),
        };
      });
      decks.push({ ...deck, mediaFiles: Object.keys(media).length, cards });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return decks;
}

function clean(html, file, resolveImage, resolveLink) {
  const tree = fromHtml(html, { fragment: true });
  const safe = sanitize(tree, sanitizeSchema);
  visit(safe, 'element', (node) => {
    if (node.tagName === 'img' && node.properties.src) {
      const info = resolveImage(String(node.properties.src), file, { anki: true });
      node.properties.src = info.src;
      node.properties.loading = 'lazy';
      if (!node.properties.alt) node.properties.alt = 'Flashcard diagram';
      node.properties.dataResolution = info.resolution;
      if (info.remoteUrl) node.properties.dataRemote = info.remoteUrl;
    }
    if (node.tagName === 'a' && node.properties.href) {
      const res = resolveLink(String(node.properties.href), file, null);
      node.properties.href = res.href;
      node.properties.dataLinkKind = res.kind;
      if (res.kind === 'external') {
        node.properties.target = '_blank';
        node.properties.rel = 'noopener noreferrer';
      }
    }
  });
  return stripPositions(safe);
}
