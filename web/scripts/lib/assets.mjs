// Image/asset resolution. Original Markdown references images three ways:
//   1. relative paths (images/xyz.png)                       -> copied locally
//   2. remote Imgur URLs in solution READMEs (i.imgur.com/ID) -> mapped to the
//      identical local copy shipped in the repository
//   3. GitHub camo URLs (hex-encoded Imgur URL) in README/Anki -> decoded, then (2)
// Anything that has no local copy stays remote and is rendered with a fallback.
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, PUBLIC_DIR, toPosix, copyFile, imageSize } from './util.mjs';

export const ASSET_URL_PREFIX = '/content-assets';

// Remote Imgur IDs used by solution READMEs whose local equivalents live in the
// solution folders under a descriptive name. Verified as follows:
//  - scaling_aws_1..5: visually compared against the surrounding README text
//    (single box -> +object store -> +load balancer/CDN -> +cache/replicas -> +autoscaling).
//  - *_basic.png: each solution references exactly two diagrams, the Step 2
//    "high level design" (basic) and the Step 4 "scale the design" diagram whose
//    Imgur ID also exists in images/. The basic diagram therefore maps to *_basic.png.
export const IMGUR_ALIASES = {
  E8klrBh: 'solutions/system_design/mint/mint_basic.png',
  BKsBnmG: 'solutions/system_design/pastebin/pastebin_basic.png',
  KqZ3dSx: 'solutions/system_design/query_cache/query_cache_basic.png',
  vwMa1Qu: 'solutions/system_design/sales_rank/sales_rank_basic.png',
  wxXyq2J: 'solutions/system_design/social_graph/social_graph_basic.png',
  '48tEA2j': 'solutions/system_design/twitter/twitter_basic.png',
  xjdAAUv: 'solutions/system_design/web_crawler/web_crawler_basic.png',
  B8LDKD7: 'solutions/system_design/scaling_aws/scaling_aws_1.png',
  rrfjMXB: 'solutions/system_design/scaling_aws/scaling_aws_2.png',
  raoFTXM: 'solutions/system_design/scaling_aws/scaling_aws_3.png',
  OZCxJr0: 'solutions/system_design/scaling_aws/scaling_aws_4.png',
  '3X8nmdL': 'solutions/system_design/scaling_aws/scaling_aws_5.png',
};

export function decodeCamo(url) {
  const m = /^https?:\/\/camo\.githubusercontent\.com\/[0-9a-f]+\/([0-9a-f]+)$/i.exec(url);
  if (!m) return null;
  try {
    return Buffer.from(m[1], 'hex').toString('utf8');
  } catch {
    return null;
  }
}

export function imgurId(url) {
  const m = /^https?:\/\/i\.imgur\.com\/([A-Za-z0-9]+)\.(png|jpe?g|gif)$/i.exec(url);
  return m ? m[1] : null;
}

/** Registry of every image the pipeline touches, for the asset inventory. */
export class AssetRegistry {
  constructor() {
    this.assets = new Map(); // key: local repo path or remote url
  }

  /**
   * Resolve an image reference found in `fromFile`.
   * Returns { src, local, repoPath?, remoteUrl?, resolution, width?, height?, bytes? }
   */
  resolveImage(ref, fromFile, usage) {
    let resolution = 'local-relative';
    let local = null;
    let remoteUrl = null;
    const original = ref;
    if (/^https?:/i.test(ref)) {
      remoteUrl = ref;
      const decoded = decodeCamo(ref);
      const target = decoded || ref;
      const id = imgurId(target);
      if (id) {
        if (fs.existsSync(path.join(REPO_ROOT, 'images', `${id}.png`))) local = `images/${id}.png`;
        else if (fs.existsSync(path.join(REPO_ROOT, 'images', `${id}.jpg`))) local = `images/${id}.jpg`;
        else if (IMGUR_ALIASES[id]) local = IMGUR_ALIASES[id];
        resolution = local ? (decoded ? 'camo-mapped-to-local' : 'imgur-mapped-to-local') : 'remote-only';
        if (!local && decoded) remoteUrl = decoded.replace(/^http:/, 'https:');
      } else {
        resolution = 'remote-only';
      }
    } else {
      const rel = toPosix(path.normalize(path.join(path.dirname(fromFile), decodeURIComponent(ref))));
      local = rel;
      if (!fs.existsSync(path.join(REPO_ROOT, rel))) resolution = 'missing';
    }

    const key = local || remoteUrl;
    let entry = this.assets.get(key);
    if (!entry) {
      entry = { key, local, remoteUrl: local ? null : remoteUrl, originalRefs: [], usages: [], resolution };
      if (local && resolution !== 'missing') {
        const abs = path.join(REPO_ROOT, local);
        entry.bytes = fs.statSync(abs).size;
        Object.assign(entry, imageSize(abs) || {});
        entry.publicUrl = `${ASSET_URL_PREFIX}/${local}`;
        copyFile(abs, path.join(PUBLIC_DIR, 'content-assets', local));
      }
      this.assets.set(key, entry);
    }
    if (!entry.originalRefs.includes(original)) entry.originalRefs.push(original);
    if (usage) entry.usages.push({ file: fromFile, ...usage });
    if (entry.resolution !== resolution && resolution.endsWith('to-local')) entry.resolution = resolution;
    return {
      src: entry.publicUrl || entry.remoteUrl || original,
      local: Boolean(entry.publicUrl),
      repoPath: entry.local,
      remoteUrl: entry.remoteUrl,
      originalRef: original,
      resolution: entry.resolution,
      width: entry.width,
      height: entry.height,
      bytes: entry.bytes,
    };
  }

  /** Register image files that exist locally but are not referenced anywhere. */
  registerUnreferenced(allFiles) {
    for (const f of allFiles) {
      if (!/\.(png|jpe?g|gif|svg)$/i.test(f)) continue;
      if (this.assets.has(f)) continue;
      const abs = path.join(REPO_ROOT, f);
      const entry = {
        key: f,
        local: f,
        remoteUrl: null,
        originalRefs: [],
        usages: [],
        resolution: 'unreferenced-local',
        bytes: fs.statSync(abs).size,
        ...(imageSize(abs) || {}),
        publicUrl: `${ASSET_URL_PREFIX}/${f}`,
      };
      copyFile(abs, path.join(PUBLIC_DIR, 'content-assets', f));
      this.assets.set(f, entry);
    }
  }

  list() {
    return [...this.assets.values()];
  }
}
