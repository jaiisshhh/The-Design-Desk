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
