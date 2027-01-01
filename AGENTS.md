# Repository Guidelines

## Project Overview

`lushu-travel-map` — 路书地图: a lightweight, single-machine trip roadbook map for a solo planner and 2–8 friends. React 18 + TypeScript + Vite frontend, Express 4 + native `node:sqlite` backend, AMap JS API 2.0 with a built-in offline vector canvas fallback. Two modes: read-only share link (`/trip/<slug>`) and passcode-unlocked collaborative editing; a wishlist pool (备选池) separate from per-day committed routes. No external services are required — the app must boot with **zero env vars** (offline canvas + seeded demo trips).

## Architecture & Data Flow

```mermaid
flowchart LR
  subgraph client["src/ (Vite, TS strict)"]
    App["App.tsx<br/>all state, no router"]
    MC["MapCanvas<br/>AMap branch"]
    CC["CartographicCanvas<br/>offline SVG branch"]
    API["lib/api.ts<br/>requestJson + api"]
    AM["lib/amap.ts<br/>SDK load, creds, JS routing"]
    App --> MC & CC
    App --> API & AM
  end
  subgraph server["server/ (ESM .mjs, untyped)"]
    IDX["index.mjs<br/>dotenv + listen"]
    APP["app.mjs<br/>createApp(): routes, syncDaySegments"]
    DB["db.mjs<br/>node:sqlite schema"]
    AUTH["auth.mjs<br/>scrypt + HMAC token"]
    GEO["geo.mjs<br/>haversine + estimates"]
    SEED["seed.mjs<br/>demo trips, BUILT_IN_POIS"]
    IDX --> APP
    APP --> DB & AUTH & GEO & SEED
  end
  API -->|relative /api/*| APP
  MC -->|/_AMapService proxy| APP
  APP --> DBD[("data/travel.db")]
```

- **Transport**: every client call is a *relative* path (`/api/...`, `/_AMapService`) — no base URL, no `import.meta.env`. Dev: Vite proxies `/api` + `/_AMapService` → `http://127.0.0.1:3001`. Prod: the same Express app serves `dist/` with an SPA fallback that skips `/api` and `/_AMapService` (`server/app.mjs:1028-1036`).
- **Single response shape**: mutating and reading endpoints return `TripPayload` from `serializeTripPayload` (`server/app.mjs:107-176`): `{ trip, days, stops, segments, photos, dayStats, wishlistCount, undo }`. `trip` is a hand-mapped projection that **omits `passcode_hash`**; `days`/`stops` are raw DB rows; `segments[].polyline` is parsed from `polyline_json`.
- **Segment lifecycle**: `syncDaySegments(db, tripId, dayId)` (`server/app.mjs:42-105`) deletes a day's segments and reinserts `n-1` adjacent pairs, reusing a previous row (same `id`, mode, distance, polyline, `source`) only when the `from_stop_id::to_stop_id` key survives. New pairs get `estimateRouteSegment` from `server/geo.mjs`. Client must never cache segment ids.
- **Map dual mode**: `resolveAmapCredentials` (`src/lib/amap.ts`) — client localStorage key (`lushu_amap_settings`) → `GET /api/config` `amapKey` → `none` (offline canvas). `MapCanvas` renders `CartographicCanvas` when no key or SDK load fails.
- **Base-map style**: `AmapClientSettings.mapStyle` (`src/types.ts`, default `whitesmoke`, options in `AMAP_MAP_STYLES` in `src/lib/amap.ts`, picked in `AmapSettingsModal`). AMap JS API 2.0 has **no subway layer** — the style decides whether metro lines render (`whitesmoke` shows none; `light`/`macaron`/`fresh`/`normal` do). Changing it calls `map.setMapStyle()` on the existing instance — never recreate the map for a style switch.
- **AMap quota thrift**: 500 ms search debounce (`src/components/PoiSearchBox.tsx`), POI hits and computed route segments cached in SQLite (`poi_search_cache` 7-day TTL, `route_segments.source = 'amap'`).
- **POI preview**: clicking a search-result row sets App's `previewPoi` — the map flies there (zoom ≥ 16) and shows a temporary accent pin; nothing is written. Adding stays on the row's `+ 备选池` / `Day N` buttons (`e.stopPropagation()`). Cleared by map click, successful add, trip switch. `centerOffsetY` (App, mobile only) lifts the pin above the bottom sheet; both canvases take `previewPoi` / `onClearPreview` / `centerOffsetY`.
- **Selection follows the list**: `selectedStopId` drives a scroll-into-view of `[data-stop-id]` (StopCard root + overview chips, rendered twice — desktop aside and mobile sheet). Selecting a stop that has no row in the current tab switches to its tab first (`pendingScrollStopId` ref, then scroll on `activeTab` change). The effect depends on `selectedStopId` only — a **manual** tab switch must never snap back to the selected stop.

## Key Directories

| Path | Purpose |
|---|---|
|`src/`|Frontend. `App.tsx` (single stateful root, ~1.2k lines), `types.ts` (DTO contract mirroring server payloads), `index.css` (Tailwind v4 + design tokens + semantic component classes)|
| `src/components/` | `MapCanvas` (AMap), `CartographicCanvas` (offline SVG map), `StopCard`, `PoiSearchBox`, `Modals` |
| `src/lib/` | `api.ts` (fetch wrapper + `api` object + token storage), `amap.ts` (SDK/creds/JS search+routing), `format.ts` (meta tables, formatters, AMap nav URI) |
| `server/` | `app.mjs` (`createApp` factory — all routes), `index.mjs` (process shell), `db.mjs`, `auth.mjs`, `geo.mjs`, `seed.mjs` |
| `tests/` | `api.test.mjs` (API flows) + `photos.test.mjs` (uploads, orphan pruning, undo) — `node:test` |
| `scripts/` | `dev.mjs` — spawns backend + Vite |
| `data/` | Runtime only: `travel.db` + `-wal`/`-shm`. Gitignored; never commit, never hand-edit, never delete casually (holds all trips **and** `app_meta.token_secret`) |
| `dist/` | Build output, gitignored. Its presence makes `createApp` mount static + SPA fallback (affects non-`/api` 404 expectations in tests) |

## Development Commands

```bash
npm run dev          # scripts/dev.mjs: node --watch server/index.mjs (:3001) + npx vite (:5173)
npm run dev:server   # backend only (serves stale dist/ if present)
npm run dev:client   # Vite only; /api proxy fails without a backend on :3001
npm run build        # vite build → dist/
npm start            # single process: API + dist/ on PORT (default 3001)
npm run typecheck    # tsc --noEmit — covers src/ ONLY
npm test             # node --test tests/*.test.mjs
```

Run everything from the repo root: `DB_PATH` and `distDir` are resolved with `path.resolve` against CWD.

## Code Conventions & Common Patterns

- **Language**: identifiers and code are English; all user-facing copy, API error messages (`{ error: '中文消息' }`), server logs and most comments are Chinese. New errors/UI strings must be Chinese.
- **Formatting**: single quotes, semicolons, 2-space indent, trailing commas, arrow functions, template literals, ~100-col soft wrap. No ESLint/Prettier config exists — match surrounding style; don't add one unprompted.
- **Naming**: components `export const X: React.FC<XProps>` with a local `interface XProps` (modals use inline prop types); handlers `handleXxx`, props `onXxx`; `api` methods are camelCase verbs (`api.getTrip`, `api.addStop`, `api.reorderStops`, `api.updateSegment`). DB/JSON row fields are snake_case; computed fields are camelCase (`dayCount`, `dayStats`, `wishlistCount`, `createdStopId`, `editToken`, `hasServerJsCodeProxy`).
- **Types**: `src/types.ts` mirrors server payloads exactly. A server field rename must be mirrored there, or `npm run typecheck` passes while runtime shapes diverge. `any` is deliberate for the AMap namespace and its globals.
- **Client async/errors**: `async` handlers + `try/catch` → `handleAuthError` (`src/App.tsx:172-183`): `err.status === 401` clears the stored token, opens `UnlockModal`, toasts `编辑暗号已失效，请重新输入`; otherwise toasts `err.message`. `requestJson` throws `Error` with a non-standard `err.status`. Modals own `loading`/`error` state and call `onClose()` only on success.
- **Server async/errors**: synchronous prepared statements inside `runInTx` (`BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`); `await fetch` only in the `/_AMapService` proxy and `/api/poi/search`, each degrading locally (502 JSON / builtin POI fallback) instead of throwing. Auth failures: `404 未找到该行程`, `401 当前为只读模式，请先输入编辑暗号解锁`.
- **React**: no router, no context, no store. Routing is `history.pushState` + a `/^\/trip\/([^/]+)/` regex (`src/App.tsx`): `/` and `/index.html` render `src/components/HomePage.tsx` (app intro + city roadbook cards + create-trip entry), `/trip/<slug>` renders the workspace. A city-pinyin alias (`/trip/chongqing`) is resolved via `GET /api/config` `citySlugs` + the trips list (newest first) and `replaceState`-normalized to the real slug. Derived collections are `useMemo` Maps (`stopsByDay`, `segmentsByPair` keyed `` `${from.id}::${to.id}` ``). Third-party objects live in refs. Effects use `let cancelled = false` guards. `renderItineraryPanelContent(compact?)` is a plain function rendered twice (desktop aside + mobile sheet, the sheet passes `compact` unless fully expanded) — **never put hooks in it**. Mobile sheet heights are `peek` 118px / `half` 38vh (default) / `full` 85vh; `mapCenterOffsetY` mirrors the same numbers, so change both together.
- **State**: `activeTab` is the string union `'all' | 'wishlist' | dayId`; a new tab kind must be handled in App's panel, `MapCanvas` focus logic and `CartographicCanvas` `fitBounds`.
- **Styling**: Tailwind v4 only (`@tailwindcss/vite` + `@import "tailwindcss";`, no `tailwind.config.js`, no PostCSS). **Apple-minimal design system lives in `src/index.css`**: `:root` tokens (`--bg #F5F5F7`, `--surface`, `--ink`, `--ink-2`, `--ink-3`, `--hairline`, `--accent #0071E3`, `--danger`, `--success`, radii, shadows) plus semantic classes in `@layer components` (`card` `card-quiet` `hairline-t|b|r` `btn` + `btn-primary|secondary|plain|danger|sm|icon` `segmented` / `segmented-item[aria-selected]` `field` `field-label` `chip` + `chip-accent|chip-success|chip-dot` `nav-blur` `scrim` `modal-panel` `sheet` `toast-island` `pin-badge` `pin-label[data-selected]` `map-control` `t-display|t-title|t-headline|t-body|t-foot|t-cap`). Components MUST use those classes; hardcoded hex / arbitrary Tailwind color values are forbidden, only token references (`text-[var(--ink-2)]`, `ring-[var(--accent)]`, `shadow-[var(--shadow-pop)]`) are allowed. Utilities are for neutral layout only; utilities beat the components layer, so spacing/size overrides work. Mobile `≤767px` block raises `btn`/`field` to 44px and inputs to 16px — don't hardcode button heights. Color is rationed to `day.color` (server `DAY_PALETTE`), `CATEGORY_META[...].dot` and the single `--star` yellow used for the cover-photo star in `StopPhotoGallery`. Use `.tabular-nums` for numbers, `.thin-scroll` for scrollbars. **Exception — home page**: `src/components/HomePage.tsx` is a separate Claude-style light theme whose type scale follows apple.com (semibold headings with negative tracking, regular 17px body, Apple system font stack) — built from the `.home-*` classes and `--home-*` tokens scoped to `.home` in `src/index.css`. No divider lines: sections are separated by whitespace, and roadbooks are borderless rounded cards in a horizontal scroll-snap rail with prev/next round buttons (`.home-rail` / `.home-trip` / `.home-arrow`). Never mix the two systems; trip pages keep the Apple tokens. v4-only utilities are in use (`h-4.5`, `z-35`, `z-60`) — do not downgrade to v3. `.impeccable.md` binds the UI.

## Important Files

| File | Why it matters |
|---|---|
| `server/app.mjs` | `createApp(options)` — every route, `syncDaySegments`, `serializeTripPayload`, `requireTripAndEditAuth`, AMap jscode proxy, static/SPA fallback. Options (`dbPath`, `amapKey`, `amapJsCode`, `amapWebKey`, `distDir`) override env; returns `{ app, db, close }` without listening |
| `server/index.mjs` | Only place that loads `dotenv/config`, resolves `PORT`/`DB_PATH`, listens, handles SIGINT/SIGTERM |
| `server/db.mjs` | `node:sqlite` `DatabaseSync`, `CREATE TABLE IF NOT EXISTS` schema (`app_meta`, `trips`, `trip_days`, `trip_stops`, `route_segments`, `poi_search_cache`, `stop_photos`, `trip_snapshots`), WAL + `foreign_keys = ON`, `getOrCreateTokenSecret`. **No migration framework** |
| `server/auth.mjs` | `hashPasscode`/`verifyPasscode` (scrypt + `timingSafeEqual`), `signEditToken`/`verifyEditToken` (HMAC, `{ slug, exp }`, 7-day TTL) |
| `server/geo.mjs` | `haversineDistanceMeters`, `pickDefaultMode` (≤1600 m walk / ≤5500 m transit / else drive), `buildCurvedPolyline`, `estimateRouteSegment` |
|`server/seed.mjs`|`DAY_PALETTE`, `CITY_CENTERS`, `CITY_SLUGS`, `BUILT_IN_POIS` (also the offline search corpus), `seedIfEmpty` (no-ops if any trip exists). Demo passcodes `6688` 杭州 / `8888` 成都 are hardcoded in UI hints too |
| `src/types.ts` | Frontend/backend contract |
| `src/lib/api.ts` | `requestJson`, `api` methods, `localStorage` key `lushu_edit_token:<slug>` |
| `src/lib/amap.ts` | `resolveAmapCredentials`, `AMAP_MAP_STYLES` / `DEFAULT_AMAP_MAP_STYLE`, `loadAmapSdk` (sets `window._AMapSecurityConfig` **before** load), `searchWithAmapJs`, `computeAmapRoute` |
| `vite.config.ts` | Plugins + dev proxy; **hardcodes `127.0.0.1:3001`** |
| `tsconfig.json` | `strict`, `noUnusedLocals`, `noUnusedParameters`, `isolatedModules`, `include: ["src"]`, no path aliases |
| `.env.example` | `PORT`, `DB_PATH`, `AMAP_KEY`, `AMAP_JSCODE`, `AMAP_WEB_KEY` — all server-side |
| `.impeccable.md` | Design context and binding UI principles |

## Runtime/Tooling Preferences

- **Node ≥ 22.13 / 24** (README says 24): `node:sqlite` is imported at module load, so older Node fails at import. `node --watch`, global `fetch`, `node --test` are used. No `engines`, no `.nvmrc`.
- **npm only** (`package-lock.json` v3; no bun/pnpm/yarn).
- **ESM everywhere** (`"type": "module"`): server/tests/scripts are `.mjs` with explicit relative extensions (`../server/app.mjs`); no `require`, no `__dirname`.
- **No native deps by design** — do not add `better-sqlite3` or any other native module.
- **No client env**: no `VITE_*`, no `import.meta.env`, no `define`. Extend `GET /api/config` + `AppConfig` in `src/types.ts` instead.
- **Secrets stay server-side**: `AMAP_JSCODE` never reaches the bundle; the `/_AMapService` reverse proxy injects `jscode=` (503 if unset).
- **Express 4 runtime with `@types/express` v5**; server `.mjs` is outside tsconfig, so don't "fix" the mismatch — `app.get('*')` is Express-4 style.
- Changing `PORT` requires editing the Vite proxy targets too. A new server route prefix must be added to **both** the Vite proxy and the SPA-fallback skip list (`server/app.mjs:1030-1033`).

## Invariants Not to Break

1. **Coordinates are GCJ-02 and always `[lng, lat]`** — polylines, AMap `center`/`position`/`panTo`, canvas projection, `buildAmapNavigationUrl` (`from`/`to` = `"lng,lat,name"`), server POI mapping. There is no conversion code; any WGS-84 source must be converted before storage. Swapping order fails silently.
2. **Never spread a raw `trips` row into a response** — `passcode_hash` must stay out (`tests/api.test.mjs:68` asserts it).
3. **Edit tokens are per-slug**, HMAC-signed with `app_meta.token_secret`, 7-day TTL, sent as `x-edit-token` (server also accepts `Authorization: Bearer`). Deleting `data/travel.db` invalidates all tokens.
4. **AMap segment writes need `polyline.length >= 2` plus finite `distance_m`/`duration_sec`**; anything else silently falls back to `estimateRouteSegment`. Never PATCH a `computeAmapRoute` result of `null`.
5. **`POST /api/trips/:slug/reorder` assigns `day_id` to every id in `orderedStopIds`** — a partial list silently reparents stops.
6. **Deleting a day returns its stops to the wishlist** and re-indexes remaining days; the client refuses to delete the last day.
7. **`BUILT_IN_POIS` is indexed positionally by the demo trips** — reordering entries silently changes seeded content.
8. **Slugs**: known cities get the pinyin short link from `CITY_SLUGS` (`server/seed.mjs`) — `chongqing`, then `chongqing-2`…; other cities fall back to `city-title` ASCII with a hex suffix. Existing random-hex slugs stay valid, and edit tokens are per-slug, so never rewrite an existing trip's slug. Client uses `encodeURIComponent` and decodes in `getSlugFromLocation` — keep both sides consistent.
9. `MapCanvas` rebuilds all overlays whenever App re-renders (inline `onSelectStop`); keep new callbacks stable with `useCallback` or accept the churn. Don't "correct" intentionally under-specified effect deps — they can cause reload loops.
10. **Deletion is undoable, one step only**: `DELETE` stop/day/photo routes capture a whole-trip snapshot (`captureSnapshot` + `sealSnapshot`) inside the same transaction; `POST /api/trips/:slug/undo` restores it and deletes the row. **At most one snapshot per trip** — `captureSnapshot` clears older rows first, and every non-delete write route calls `clearSnapshots` (add/patch stop, day, photo, reorder, segment, trip), so undo only ever reverts the *last* delete and any new edit makes it unavailable (`404 没有可撤销的操作`). `pruneStaleSnapshots` trims legacy multi-row history at startup. `undo.count` (0/1) / `undo.label` ride along in every `TripPayload`. `409 { needsConfirm: true }` + `{ force: true }` remains as a concurrency backstop for a fingerprint mismatch — don't turn it into a silent overwrite.
11. **Photo files outlive their rows**: deletes no longer `unlink`; orphans are pruned only after `PHOTO_GRACE_MS` (7 days) by `pruneOrphanPhotos` — at startup, after each photo delete, **and on a daily timer at `PHOTO_PRUNE_AT` (04:00 local, `scheduleDailyPhotoPrune`, overridable via `createApp({ photoPruneAt: 'HH:MM' })`; `close()` cancels it, timer is `unref`'d)**. Never delete files eagerly — undo depends on them.
12. **Never call `map.setZoomAndCenter`** — measured on the bundled AMap 2.0 build it leaves `getZoom()` at `null`, which breaks projection (markers land tens of thousands of px off-screen, tiles stop loading) without throwing. Use `setZoom(zoom)` then `setCenter([lng, lat])`; for pixel offsets use `panBy(0, -dy)` (negative moves content up) *after* the zoom animation (~320 ms).

## Testing & QA

- **Framework**: `node:test` + `node:assert/strict`. No Jest/Vitest, no supertest, no coverage tooling, no lint script, no CI.
- **Harness** (`tests/api.test.mjs`): one describe-level `before`/`after`; `createApp({ dbPath: ':memory:' })` (seeding runs automatically), `app.listen(0, '127.0.0.1')`, and a file-local `requestJson(baseUrl, method, path, body, headers)` → `{ status, body }`.
- **Covered**: `api.test.mjs` — 4 integration flows: seed shape and no hash leak; read-only guard (401 without token, 401 on wrong passcode, 200 + `editToken` on `6688`); full create-trip → add wishlist/day stops → `PATCH` segment with `source: 'amap'` → reorder → fork-without-token; POI cache write + `cached: true` hit. `photos.test.mjs` — upload/serve/cover handover, 9-photo cap, orphan-file grace window, fork file sharing, and undo (restore stop/day/photo, snapshot dropped on any new edit, only the latest of consecutive deletes survives).
- **Untested**: all of `src/`, `geo.mjs`/`auth.mjs`/`db.mjs` as units, every 400/404 validation branch, `PATCH /trips/:slug`, days CRUD, stop PATCH/DELETE, the re-estimate branch of segment PATCH, `/_AMapService` error paths, static/SPA fallback.
- **Adding a test**: name it `tests/*.test.mjs` (helpers must NOT match that pattern or they run as suites); import `createApp` from `../server/app.mjs` or the pure modules directly. Keep `':memory:'` and `listen(0, '127.0.0.1')`.
- **Gotchas**: all `it`s share one in-memory DB and run in declaration order — never mutate `hangzhou-weekend` / `chengdu-chill`; create a fresh trip and use its `slug` + `editToken`. Don't set `AMAP_*` env in tests (turns them into live network calls). `dist/` presence makes unknown non-`/api` paths return `index.html`, not 404.
- **Fragile assertions** (update deliberately, not accidentally): seed floors (`days.length === 2`, `stops.length >= 10`, `wishlistCount >= 4`, `segments.length >= 5`), `passcode_hash === undefined`, `segments[0]` positional index after a single-segment PATCH, `forked_from === slug`, `cached === true` + `results[0].name === '郭庄茶室'`.
- **Verification by change type**: frontend → `npm run typecheck` (and `npm run build` if the change touches Vite/CSS); backend → `npm test`; both → both. Server `.mjs` gets zero static checking.
