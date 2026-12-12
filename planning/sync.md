# Cross-device sync (Phase 3, minimal)

Approved by the owner on 2026-12-11: Cloudflare Pages + Pages Functions + D1, storing only a username, a password hash and one progress document per user.

## Pieces

| Piece | File |
|---|---|
| Database schema (users, sessions, progress, login_attempts) | `web/migrations/0001_init.sql` |
| API logic (register, login, logout, me, get/put progress) | `web/functions/_lib/api.js` |
| Pages Function entry (all `/api/*`, same-origin check) | `web/functions/api/[[path]].js` |
| Cloudflare config (D1 binding, `ALLOW_SIGNUP`) | `web/wrangler.toml` |
| Client sync engine | `web/src/services/sync/SyncEngine.js` |
| Account page / top-bar indicator | `web/src/pages/Account.jsx`, `web/src/components/sync/SyncIndicator.jsx` |
| Tests (real SQLite via node:sqlite, two simulated devices) | `web/tests/sync.test.js` |

## API

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/register` | `{ username, password }` | 201 + session cookie; 409 if taken; 403 if `ALLOW_SIGNUP="false"` |
| POST | `/api/login` | `{ username, password }` | 200 + cookie; 401; 429 after 10 failures in 15 min (per IP + username) |
| POST | `/api/logout` | — | Session deleted |
| GET | `/api/me` | — | `{ username }` or 401 |
| GET | `/api/progress` | — | `{ doc, version, updatedAt }` |
| PUT | `/api/progress` | `{ doc, baseVersion }` | `{ version }`; **409** with the server copy if `baseVersion` is stale |

## Security (deliberately small)

- Passwords: PBKDF2-SHA256, 100,000 iterations (Workers maximum), 16-byte random salt, constant-time compare; a dummy hash runs for unknown users so timing does not reveal usernames.
- Sessions: 32-byte random token in an `HttpOnly; SameSite=Lax; Secure` cookie scoped to `/api`, 30 days; only its SHA-256 is stored.
- Non-GET requests from another origin are refused (CSRF). Each query is scoped to the session's user id.
- Progress document capped at 1.5 MB.

## Sync behaviour

Local-first: the browser copy is always written first; the app works offline and signed out.

- Pull on sign-in, app start, window focus and when the network returns. If this device has no unsynced changes, the server copy replaces the local one (so deletions propagate); otherwise the two are merged with `ProgressRepository.importProgress(…, { mode: 'merge' })`.
- Push 8 s after the last change (at most 30 s after the first), and on `pagehide`, with optimistic concurrency (`baseVersion`). On 409: merge the server copy and retry.
- First sign-in on a device merges whatever progress it already had into the account.
- Known limitation: if two devices both change things while one of them is offline, merge rules apply — a bookmark removed on one device can come back if the other still had it. Any new progress fields must be handled in `importProgress` merge to survive conflicts.

## Run locally

```
cd web
npm run build:app          # the Functions serve dist/
npm run api:dev            # applies migrations to a local D1 and serves http://127.0.0.1:8788 (site + API)
# optional: npm run dev in another terminal — Vite proxies /api to 8788
```

## Deploy (needs the owner's Cloudflare account)

```
cd web
npx wrangler login                          # opens the browser — owner signs in
npx wrangler d1 create sda-sync             # copy the printed database_id into wrangler.toml
npx wrangler pages project create system-design-academy --production-branch main
npm run deploy                              # build + remote migrations + pages deploy
```

After the group has registered, set `ALLOW_SIGNUP = "false"` in `wrangler.toml` and run `npm run deploy` again.

## Live deployment

- URL: https://system-design-academy-5yh.pages.dev (Cloudflare Pages project `system-design-academy`, D1 database `sda-sync`, region APAC), first deployed 2026-12-11.
- Redeploy after changes: `cd web && npm run deploy`.

## Hosting the site on Vercel (2026-12-11, owner's choice)

The owner chose Vercel for the site while **keeping the sync backend on Cloudflare** (no backend changes, same accounts and data):

- `web/vercel.json` rewrites `/api/:path*` to `https://system-design-academy-5yh.pages.dev/api/:path*`. Vercel proxies the request server-side, so the browser only ever talks to the Vercel domain: the session cookie is set for that domain (`Path=/api`, `SameSite=Lax`, `HttpOnly`, `Secure`), and the CSRF check still passes because the browser sends `Sec-Fetch-Site: same-origin`.
- Every other path falls back to `index.html` (SPA); `/assets/*` is cached immutably; `sw.js`, the web manifest and `offline-manifest.json` are `no-cache`; `/api/*` is `no-store`.
- Build on Vercel: Root Directory `web`, Node 22.x (`engines`), `npm ci`, `npm run build` (content pipeline + validate + Vite + offline manifest), output `dist`. The pipeline reads the primer from the repository root, so **"Include source files outside of the Root Directory in the Build Step" must stay enabled** (Vercel's default).
- Verified: a fresh clone of the repository builds with exactly these commands (140 items, validate 0 problems).
- **Trade-off:** behind the proxy, Cloudflare sees Vercel's servers as the client address, so the login limiter (10 failures per 15 min per IP + username) effectively becomes per username: someone could temporarily lock out a known username. Acceptable for a small group; the fix would be a signed shared-secret header from a Vercel function, or moving the API to Vercel.
- The Cloudflare deployment keeps serving the API (and its own copy of the site). Backend changes are still deployed with `npm run deploy` (Cloudflare); site changes deploy automatically when `main` is pushed to GitHub (Vercel).
- **Live on Vercel:** https://the-design-desk-pink.vercel.app (verified 2026-12-12): home and deep links (lesson, supplementary problem, OOD, practice, unknown route) return the app; `/assets/*` immutable, `sw.js` and manifests `no-cache`, security headers present; `/api/me` → 401 through the proxy; a same-origin `POST /api/logout` → 200 with the session cookie passed through (`HttpOnly; Secure; SameSite=Lax; Path=/api`); a cross-site POST → 403. In a real browser: service worker active, offline download cached 316/316 files. Not tested on the live site: creating an account / signing in (would write to the production database), and a fully offline reload (verified on the identical build locally).

