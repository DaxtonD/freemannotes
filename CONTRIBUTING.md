# Contributing to Freeman Notes

Thanks for your interest in helping with Freeman Notes. This document covers how to set up a local development environment, run the app, and use the built-in debug tools to investigate and report issues.

---

## Table of Contents

- [Branches and Deploy Channels](#branches-and-deploy-channels)
  - [Running a staging container alongside production](#running-a-staging-container-alongside-production)
- [Prerequisites](#prerequisites)
- [Local Setup](#local-setup)
- [Running the App](#running-the-app)
  - [Testing Through a Reverse Proxy](#testing-through-a-reverse-proxy)
  - [Banner Artwork](#banner-artwork)
- [Running in Docker](#running-in-docker)
- [Environment Configuration](#environment-configuration)
  - [Server config (`.env`)](#server-config-env)
  - [Client build config (`env.vite/`)](#client-build-config-envvite)
- [Debug Tools](#debug-tools)
  - [1. Service Worker / PWA Update Debug Logging](#1-service-worker--pwa-update-debug-logging)
  - [2. Application Debug Logging](#2-application-debug-logging)
  - [3. Masonry Layout Debug System](#3-masonry-layout-debug-system)
  - [4. Masonry Visual Overlay](#4-masonry-visual-overlay)
  - [5. Workspace Move Tracing](#5-workspace-move-tracing)
  - [6. Heading Collapse Debug](#6-heading-collapse-debug)
  - [7. Global Debug Flag (`window.DEBUG`)](#7-global-debug-flag-windowdebug)
  - [8. View Transition Trace](#8-view-transition-trace)
  - [9. Media Sheet Tap Diagnostic](#9-media-sheet-tap-diagnostic)
  - [10. Always-On Diagnostic Logs](#10-always-on-diagnostic-logs)
  - [11. Force Grid Virtualization](#11-force-grid-virtualization)
  - [12. Note-Card Height Diagnostics](#12-note-card-height-diagnostics)
  - [13. Grid Scroll Recorder](#13-grid-scroll-recorder)
  - [14. Sync Timing Probe](#14-sync-timing-probe)
- [Encrypted Workspaces: What the Server Must Never Do](#encrypted-workspaces-what-the-server-must-never-do)
- [The Fingerprint Lock](#the-fingerprint-lock)
- [Access Keys](#access-keys)
- [Documents and Uploaded Files](#documents-and-uploaded-files)
- [PDF Markup: Selection and the Clipboard](#pdf-markup-selection-and-the-clipboard)
- [PDF Markup: Layers](#pdf-markup-layers)
- [PDF Markup: Bookmarks](#pdf-markup-bookmarks)
- [PDF Markup: Added Pages and Sheet Overlays](#pdf-markup-added-pages-and-sheet-overlays)
- [Default Note Banners](#default-note-banners)
- [PDF Markup: Count Circuits, Phase Colours, Ctrl+Click](#pdf-markup-count-circuits-phase-colours-ctrlclick)
- [PDF Markup: Custom Colours and Placing Symbols](#pdf-markup-custom-colours-and-placing-symbols)
- [Your Own Theme](#your-own-theme)
- [PDF Viewer: Drawing Pages](#pdf-viewer-drawing-pages)
- [Photos as Documents](#photos-as-documents)
- [Share Links](#share-links)
- [The Archive](#the-archive)
- [Switching Workspaces One-Handed](#switching-workspaces-one-handed)
- [Opening a Note: the Card-to-Editor Grow](#opening-a-note-the-card-to-editor-grow)
- [Notifications, the Inbox and the Bell](#notifications-the-inbox-and-the-bell)
- [Drawings](#drawings)
- [Reporting a Layout Bug](#reporting-a-layout-bug)
- [Canvases Don't Survive Backgrounding](#canvases-dont-survive-backgrounding)
- [The Mobile Toolbar Is Gone While a Native Picker Is Open](#the-mobile-toolbar-is-gone-while-a-native-picker-is-open)
- [Startup Only Flushes Workspaces That Owe the Server Something](#startup-only-flushes-workspaces-that-owe-the-server-something)
- [Connections Are Staggered, and the Window Is Fixed on Purpose](#connections-are-staggered-and-the-window-is-fixed-on-purpose)
- [Deleting a Note Has to Tell the Server, and Then Stop It Saving It Back](#deleting-a-note-has-to-tell-the-server-and-then-stop-it-saving-it-back)
- [The Trash Auto-Delete Goes by the Server's Own Record](#the-trash-auto-delete-goes-by-the-servers-own-record)
- [The Orphaned-Document Cleanup Tool, and Its Four Exclusions](#the-orphaned-document-cleanup-tool-and-its-four-exclusions)
- [The Note Digest (`GET /api/note-digest`) — Read by the Grid](#the-note-digest-get-apinote-digest--read-by-the-grid)
- [Holding a Card's Height Was Tried Twice and Reverted Twice — Read Before Attempt Three](#holding-a-cards-height-was-tried-twice-and-reverted-twice--read-before-attempt-three)
- [Changes From Other People Are Held, Not Applied](#changes-from-other-people-are-held-not-applied)
- [Connections Go Where Attention Is, Not Where Documents Are](#connections-go-where-attention-is-not-where-documents-are)
- [A Room With No Provider Syncs Nothing, Forever](#a-room-with-no-provider-syncs-nothing-forever)
- [Diagnosing an Unexpected Reload](#diagnosing-an-unexpected-reload)
- [PWA Version Changes](#pwa-version-changes)
- [Native Platform Companions](#native-platform-companions)
  - [Architecture overview](#architecture-overview)
  - [Building the shared JS bundle](#building-the-shared-js-bundle)
  - [Android](#android)
  - [iOS](#ios)
  - [Browser extension](#browser-extension)
  - [Adding or changing conversion logic](#adding-or-changing-conversion-logic)
- [Moving Code Out of App.tsx](#moving-code-out-of-apptsx)
- [The Screenshot Demo](#the-screenshot-demo)
- [Running Tests](#running-tests)
  - [Testing a sync or merge bug: don't go to the shop, write three Y.Docs](#testing-a-sync-or-merge-bug-dont-go-to-the-shop-write-three-ydocs)
  - [End-to-End Smoke Journeys](#end-to-end-smoke-journeys)
- [Import and Export](#import-and-export)
- [Global Search](#global-search)

---

## Branches and Deploy Channels

**Open pull requests against `dev`, not `main`.**

| Branch | Container tag | Who runs it |
|---|---|---|
| `main` | `ghcr.io/daxtond/freemannotes:latest` | Production. Real people with real notes. |
| `dev` | `ghcr.io/daxtond/freemannotes:dev` | Staging. Maintainer testing only. |
| `feature/<thing>` | — nothing is built | One per piece of work; branched from `dev`, merged back into `dev`, then deleted. |

A release is cut by tagging on `main`, which publishes `X.Y.Z`, `X.Y` and `X`, plus `:latest` when
that tag is the highest semver in the repository. Older tags can therefore be rebuilt without
dragging `:latest` backwards.

**A branch other than `main` or `dev` builds no image at all.** `.github/workflows/docker.yml`
filters on exactly those two names, so a push elsewhere does not start the workflow — there is no
failed run to notice, just silence. If you are wondering why your staging container has not changed,
check which branch you actually pushed.

### Running a staging container alongside production

The two channels are meant to run as two containers. They must not share state, and three of these
are easy to get wrong:

- **Give the staging container its own Redis, or no Redis at all.** This is the one that can corrupt
  real data. Yjs document state is cached in Redis under `fn:yjs:<workspaceId>:<docName>`
  (`server/YjsPersistenceAdapter.js`) with a 24-hour TTL, and **that key contains nothing that
  identifies the environment.** Point staging at production's Redis with a copied database — same
  workspace IDs, same document IDs — and staging's writes become cache hits that production serves
  as authoritative. Note content, silently, in the live app.
  A different Redis *database number* (`redis://host:6379/1`) is **not sufficient**: it isolates
  keys, but Redis pub/sub is instance-wide regardless of the selected database, so the
  `freemannotes:workspace:metadata` channel (`server/workspaceMetadataEvents.js`) would still
  cross-broadcast workspace events between the two environments. Use a separate Redis container, or
  leave `REDIS_URL` unset on staging — it is optional, and PostgreSQL remains the source of truth.
- **Separate `DATABASE_URL` and separate `UPLOAD_DIR` volume.** Sharing the upload volume mixes both
  environments' images and documents into one directory, and the soft-delete/cleanup jobs will
  happily act across the whole thing.
- **Separate `APP_URL`, port, and `AUTH_JWT_SECRET`.** `APP_URL` is baked into invite links and deep
  links, so a staging invite emailed with the production URL sends people to the wrong instance. A
  distinct JWT secret keeps a session from one environment from validating against the other.

### Why `main` is protected

`main` is the production channel: every push to it builds and moves `:latest`, and running
containers pull that. Direct pushes, force-pushes and branch deletion are therefore blocked. This is
not about distrust of contributors — contributors cannot push to this repository at all without
being added as collaborators, and the normal path is a fork plus a pull request. The protection
exists to stop an accidental local push from deploying straight to production.

---

## Prerequisites

- **Node.js** 20.19+ or 22.12+ (Vite needs it)
- **PostgreSQL** 14+ (running locally or in Docker; the containers use 16)
- **npm** 10+
- **Python 3** with PaddleOCR (optional — only needed for OCR; set `OCR_DISABLED=1` without it)

---

## Local Setup

```bash
git clone https://github.com/DaxtonD/freemannotes.git
cd freemannotes
git checkout dev
npm ci --legacy-peer-deps
```

Keep the `--legacy-peer-deps` flag. The lockfile was made with it, and without it npm adds about 80 peer packages nobody asked for.

**There are two `overrides` entries in `package.json`, and both are deliberate.**
`tests/dependency-pins.test.js` reads the lockfile and fails if either is undone, or if any copy of
`ws` or `domutils` slips back below its patched version.

- **`y-websocket` → `ws` `^6.2.9`.** `y-websocket` 2.1.0 pins `ws` at `^6`, and the v6 line carries
  the same denial-of-service advisories as the 8.x line the server runs on (the server's own `ws`
  is held at `^8.23.4` in `dependencies`). The override keeps that nested copy on v6, at the
  patched **6.2.9**, rather than forcing it up to 8.x, because `y-websocket` was written against the
  v6 API and a major jump inside someone else's dependency is a gamble with no upside here. In the
  browser that copy is never loaded at all, since `y-websocket` uses the native `WebSocket` there.
- **`domutils` `^4.1.2`.** The link-preview article extractor uses `linkedom`, and even the newest
  `linkedom` still asks for `htmlparser2` 10, which brings `domutils` 3. Every 3.x has advisories for
  deeply nested documents (quadratic time, stack overflows), and link previews parse pages from any
  address someone pastes. `htmlparser2` 10 only uses `domutils` for its RSS feed helpers, which
  nothing here calls, so pinning the fixed 4.x under it changes no parsing. `domutils` 4 is ESM-only;
  the CommonJS server loads it the same way it already loads `@extractus/article-extractor`, which
  needs Node 20.19 or later. (An override nested under `linkedom` didn't take: npm marked it and kept
  the locked 3.2.2. The flat one is what works.) Drop it once `linkedom` moves to `htmlparser2` 12.

If you ever remove one, `npm audit` will start reporting it again, and that is the reason why.

**`xlsx` comes from SheetJS's own CDN, not the npm registry — so install needs `cdn.sheetjs.com`
reachable.** SheetJS stopped publishing to npm at 0.18.5, and that version has two HIGH advisories
(prototype pollution, fixed in 0.19.3; a ReDoS, fixed in 0.20.2). It matters here more than most:
the server runs it on spreadsheets that users upload, so a crafted file goes straight into the
parser, and a ReDoS in Node stalls the whole server, not one request. `package.json` therefore names
the vendor tarball by URL, and the lockfile pins its SHA-512, so a build fails rather than installing
anything that doesn't match. Two consequences:

- **Do not run `npm install xlsx`** (or accept a bot PR that "updates" it from the registry). It
  quietly replaces the patched build with the vulnerable one and nothing breaks.
  `tests/note-document-workbook.test.js` checks the installed version and fails if this happens.
- **To upgrade,** check `https://cdn.sheetjs.com/` for the newest version and install its URL:
  `npm install https://cdn.sheetjs.com/xlsx-<version>/xlsx-<version>.tgz --legacy-peer-deps`.
  The same test file round-trips `.xlsx`, `.xls` and `.ods` through the real extractor, which is
  how you find out whether the upgrade still reads everything we accept.

Copy the config templates:

```bash
cp .env.example .env
cp env.vite/.env.example env.vite/.env.development   # optional
```

Edit `.env` at minimum:

```
DATABASE_URL=postgresql://freemannotes:freemannotes@localhost:5432/freemannotes?schema=public
# AUTH_JWT_SECRET can stay unset: the server makes one and keeps it in your database.
```

No PostgreSQL yet? The README's [Local Development](README.md#local-development) section has a one-line container that matches those settings.

`npm run dev` and `npm start` both create the database and apply migrations before they start. To do only that, run `npm run db:init`.

---

## Running the App

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on 5173 + Node backend, with HMR. **Use this for development.** |
| `npm start` | Full production build, then starts the server on 27015. |
| `npm run start:server` | Start the backend only (no build). |
| `npm run build` | Builds to `dist-build-temp/`, checks the result, then swaps it into `dist/`. Stop the server first on Windows: it holds `dist/` open and the swap fails. |
| `npm run preview` | Serve the last build locally via Vite preview. |

For development, `npm run dev` is the right command. It starts both the backend (`server.js`) and the Vite dev server concurrently, with hot module replacement for the client.

### Testing Through a Reverse Proxy

If you're reaching the app through a reverse proxy (Nginx Proxy Manager, Cloudflare Tunnel, etc.) instead of `localhost` — e.g. testing on a phone over a domain name — **the proxy's target port determines which build you're actually testing, and the two builds do not update the same way:**

- Proxy pointed at **27015** (or wherever `npm start`/the production server binds): you're hitting the static `dist/` build. Source edits have zero effect until you run `npm run build` and restart the server.
- Proxy pointed at **5173** (Vite's dev server): you're hitting the live dev server. **Hot reload is deliberately disabled on a proxied origin** (see below), so edits apply on your next manual refresh rather than automatically.

**Why hot reload is off behind a proxy.** Vite's dev client calls `location.reload()` every time its HMR WebSocket closes, and there is no option to disable that — the disconnect is synthesised in the browser by the socket's own `close` handler, so the dev server can't suppress it. Behind a proxy that has an idle timeout, and on a phone that closes the socket every time the tab or PWA is backgrounded, this means the page hard-refreshes constantly. It makes debugging anything stateful on a real device effectively impossible.

So when `VITE_DEV_PUBLIC_ORIGIN` is set, `vite.config.ts` sets `server.hmr: false` **and** strips the injected `<script src="/@vite/client">` tag. Both halves are required: `hmr: false` alone stops update messages and makes `@vitejs/plugin-react` skip Fast Refresh (so no module gets `import.meta.hot`), but Vite still injects the client script, and that script opens the socket on its own.

Plain `localhost` development is unaffected and keeps hot reload. Set `VITE_DEV_HMR=1` to force it back on for a proxied origin, or `VITE_DEV_HMR=0` to turn it off for localhost too. The trade-off: no hot reload and no Vite error overlay in that mode.

Mixing these up produces "my fix isn't showing up" reports that have nothing to do with the fix itself. The tell: a completely silent console for a log line you just added — that means the JS actually running predates your change. You can also tell from the served bundle shape: Vite dev serves many small, unminified per-module files under `/src/...`; a production build serves one or a few minified, content-hashed files like `index-[hash].js`.

**The other reason "my fix isn't showing up":** some features are implemented more than once, and you may be editing the copy that isn't running. The worst offender is checklists:

| File | When it runs |
|---|---|
| `src/components/Editors/ChecklistEditor.tsx` | **Only** the new-note composer (`editorMode === 'checklist'`). Not imported by `NoteEditor`. |
| `src/components/Editors/NoteEditor.tsx` | Every **existing** checklist note opened from the grid. Has its own inline rows, × buttons and delete/focus logic. |

The two contain near-identical twins of the same functions (`removeItemAndFocus` ⇄ `removeChecklistItem`), which is exactly what makes it dangerous: reading one and reasoning carefully about it feels completely sound while the other is the code under test. Three consecutive fixes for one checklist bug went into the composer while all the testing happened on saved notes, so none of them could work. Before changing checklist behaviour, confirm which component actually renders the case you're reproducing — and if a fix appears to have no effect, add a one-line log on mount to prove your code is executing *before* theorising about why the behaviour didn't change.

**Clearing completed duplicates** (`src/core/checklistDuplicates.ts`, wired only into `NoteEditor.tsx`, since a note being composed has no history) runs when somebody moves on from a row they typed in: the active row changing, or the editor's cleanup when the note closes or switches. Not per keystroke and not on accepting a suggestion, either of which would clear "Milk" history on the way to "Milk chocolate". It deletes completed rows only, never moves or revives one: the revive-the-completed-row merge was removed on 2026-11-27 because rows jumping into the active list on a shared list read as a bug. Keep it that way. `tests/checklist-duplicates.test.js` covers it, including two people at once.

**A see-through overlay can still hold the focus.** The mobile search row is hidden with `opacity: 0` and `pointer-events: none`, which hides it from eyes and taps and from nothing else: closed by the back button, its input kept the focus and the keyboard kept coming back for it. Anything hidden that way and containing an input needs `inert` while hidden, and its close path needs to blur, whichever way it was closed.

One more wrinkle: `npm run dev`'s backend binds to `PORT` from `.env`, which is 27015 if you copied `.env.example`, and only falls back to 27016 when `PORT` isn't set at all. Check your own `.env` before assuming which port the dev backend is listening on, especially if you've pointed a proxy at a specific port from memory. And if your proxy points at the dev server, it needs WebSocket upgrades on `/yjs`, `/e2ee` and `/ws/metadata`, the same as production.

### Banner Artwork

Freeman Notes now keeps note banner artwork in theme-specific folders with separate card and list-view SVGs.

Required banner files:

- `public/CardBanners/Dark/title.svg` for the dark card banner at `800x230`
- `public/CardBanners/Dark/titleW.svg` for the dark list/strip banner at `1000x240`
- `public/CardBanners/Light/title.svg` for the light card banner at `800x230`
- `public/CardBanners/Light/titleW.svg` for the light list/strip banner at `1000x240`

Naming rules:

- Use a lowercase base name across all four files, for example `calendar.svg` and `calendarW.svg`
- The only uppercase character in the filename should be the `W` suffix used by the list/strip variant
- The picker modal label is resolved from the banner i18n key `noteBanners.images.<stem>`, where `<stem>` is the banner filename without the extension or `W` suffix. For `calendar.svg`, the key is `noteBanners.images.calendar`
- Card views load `title.svg`
- List and strip views automatically load `titleW.svg`
- Stored banner preferences still persist only the base filename, so no preference migration is needed

Why this matters:

- Production Docker deployments run on Linux, which is case-sensitive. Mixed-case banner filenames can appear to work on Windows/macOS development machines and then fail in production.

If you add a new banner, you must add all four files. Do not add only a light theme, only a dark theme, or only one size.

If you add a new banner, you must also add its label key manually so shipped locales stay correct:

- Add `noteBanners.images.<stem>` to `src/locales/en.json`
- Add `noteBanners.images.<stem>` to `src/locales/es.json`
- Add the same English fallback entry to `src/core/i18n.tsx` under `noteBanners.images`

Example for `travel.svg`:

- `src/locales/en.json` → `noteBanners.images.travel = "Travel"`
- `src/locales/es.json` → `noteBanners.images.travel = "Viajes"`
- `src/core/i18n.tsx` → `noteBanners.images.travel = "Travel"`

Without those manual keys, new banner images will still load but the picker label will fall back to the filename-derived English display name instead of a localized string.

Recommended workflow after changing banner art:

```bash
npm run build
```

If a banner appears unchanged after updating the SVGs, refresh the app or clear any cached service worker assets before retesting.

The banners are generated. `node scripts/cardbanners/build.mjs` draws all of them, or name the ones you want (`build.mjs recipes`). Each is drawn once in greys and tinted per category and theme, so light and dark always match. Change the scene, not the SVG: anything edited by hand is lost at the next build. `scripts/cardbanners/README.md` explains how a scene is put together.

---

## Running in Docker

Sometimes you want to run the app **as a container** — the same way it runs in production — rather than through `npm`. The most common reason: reproducing a bug that only shows up in a production build (grid virtualization, service-worker/PWA behavior), or getting true prod parity by pointing at real data.

This repo ships two ways to do that:

| File | What it starts | When to use |
|---|---|---|
| `docker-compose.yml` | The **full stack** — app **plus** its own PostgreSQL and Redis containers. | You want a completely self-contained instance and don't already have a database. Run: `docker compose --env-file .env.docker up -d --build` (see [DEPLOYMENT.md](DEPLOYMENT.md)). |
| `docker-compose.local.yml` + the `run-docker` scripts | **Only the app**, pointed at Postgres/Redis you already run elsewhere (e.g. Unraid containers). | You already have a database/cache (dev or prod) and just want to plug in its IP. |

The rest of this section covers the second case — the app container against your **existing** Postgres/Redis.

### Quick start

There's a wrapper script per platform so you don't retype the build/run command every time. From the repo root:

**Windows (PowerShell):**
```powershell
.\scripts\run-docker.ps1
```

**Linux / macOS:**
```bash
./scripts/run-docker.sh
```

**First run** copies `.env.docker.example` → `.env.docker` and stops, asking you to fill in your connection details. Edit `.env.docker` and set at least:

```dotenv
# Your existing Postgres (e.g. an Unraid container) — IP/host, port, db, credentials:
DATABASE_URL=postgresql://USER:PASS@POSTGRES_IP:5432/DBNAME?schema=public

# Your existing Redis (optional but recommended). Leave empty to run without it:
REDIS_URL=redis://REDIS_IP:6379          # or redis://:PASSWORD@REDIS_IP:6379

# AUTH_JWT_SECRET can stay unset: the server makes one and keeps it in this database.
```

**Run the script again** and it builds the image **from your current working tree** (so uncommitted changes and dev flags are included) and starts the container at **http://localhost:27015**.

### Script subcommands

| Windows | Linux / macOS | Action |
|---|---|---|
| `.\scripts\run-docker.ps1` | `./scripts/run-docker.sh` | Build from current code and start (default). |
| `.\scripts\run-docker.ps1 -Logs` | `./scripts/run-docker.sh logs` | Follow the container logs. |
| `.\scripts\run-docker.ps1 -Down` | `./scripts/run-docker.sh down` | Stop and remove the container. |

Both scripts `cd` to the repo root themselves, so they work from any directory. Under the hood they just run `docker compose -f docker-compose.local.yml --env-file .env.docker up -d --build`, so you can run that directly too if you prefer.

### Data: which database do I point at?

- **A dev / throwaway database** is the safe default. The container runs `prisma migrate deploy` on boot, which only *applies committed migrations* and never drops data — but a dev DB removes any doubt.
- **Your production database** gives the truest bug repro (real notes, real volume), but remember the container is a **real client**: notes you create/edit/delete while testing hit that database for real. If you point at prod, either accept that, or set `DB_SCHEMA_SYNC=none` in `.env.docker` so the container never even attempts a migration on boot.
- **Uploaded images won't render** when pointed at a remote database: the image *metadata* is in the DB, but the actual files live on that server's uploads volume, not your machine. Harmless for layout/grid debugging — just don't be alarmed by broken thumbnails.

### Notes

- `.env.docker` is **git-ignored** — it holds your IPs and secrets. The `.env.docker.example` template stays in version control.
- This runs a real **production build** (`NODE_ENV=production`, minified client, active service worker), so it matches your deployed instance far more closely than `npm run dev`. To iterate on UI with hot-reload, `npm run dev` is still the faster loop; use Docker when you specifically need production behavior.
- After code changes, just run the script again — it rebuilds. (Docker layer caching keeps rebuilds reasonably quick.)

---

## Environment Configuration

Freeman Notes has two separate env config files that serve different purposes.

### Server config (`.env`)

This file is read by `server.js` at runtime. Copy from `.env.example`.

Key settings relevant to debugging:

```dotenv
# Enable structured server-side debug logging → writes to freeman-debug.log
# Client layout events are also POSTed to /api/debug-log and appended there.
DEBUG_LOGGING=1

```

The browser has its own switch, `VITE_DEBUG_LOGGING`, which goes in `env.vite/` (see below).

All available options are documented in `.env.example`.

#### `NODE_ENV`

The container image sets `NODE_ENV=production` by default (see `Dockerfile`), and you should leave it that way in any real deployment. Its scope in Freeman Notes is deliberately small — it is **not** a general on/off switch for app behavior:

- **Server (read at runtime):** gates verbose dev-only logging (`server/trashCleanup.js`, the startup debug line in `server.js`), and acts as a *fallback* for the schema-sync mode in `server/dbInit.js` — but only when no committed migrations exist. This repo always ships committed migrations, so that fallback never fires; both dev and prod resolve to `deploy` regardless, and `DB_SCHEMA_SYNC` is the real control. Keep it `production` on production for least-surprise (some third-party libraries read it); leaving it unset (`development`) on a dev box is harmless.
- **Client (browser bundle):** `NODE_ENV` is **not** read at runtime. Vite replaces `process.env.NODE_ENV` with a literal at build time (`vite build` → `production`, `vite dev` → `development`), so the shell variable on your server never reaches the browser. On the client it only toggles debug overlays and logging — never layout or data behavior.
- **What it does *not* affect:** it has no bearing on note-grid virtualization, card layout, or any dev/prod rendering divergence. Grid virtualization is driven purely by note count per column (`VirtualizedNoteColumn.tsx`), not by any environment flag.

### Client build config (`env.vite/`)

This directory holds Vite build-time env vars (only `VITE_*` keys are exposed to the browser). Copy from `env.vite/.env.example`.

Key settings:

```dotenv
# Bake client-side debug logging into the built bundle.
# When set to 1, you don't need to use the URL flag or localStorage below.
VITE_DEBUG_LOGGING=1
```

> **Note:** These values are baked in at build time. Changing them after a build has no effect — you must rebuild.

---

## Debug Tools

Freeman Notes ships fourteen independent debug systems. Each targets a different layer of the app.

---

### 1. Service Worker / PWA Update Debug Logging

**What it covers:** Every PWA lifecycle decision that can trigger a page reload — service worker controller changes, background/foreground visibility transitions, network version checks, idle-timer checks, and the immediate cause of any `location.replace()` call. Useful for diagnosing unexpected app reloads on mobile PWAs.

**How to enable:**

1. Open the app and go to **Settings → About** (tap the version badge 10 times to unlock Developer Tools).
2. Tap **"Enable SW debug logging"**.
3. The button label changes to "Disable SW debug logging" and a confirmation message appears.

All subsequent PWA lifecycle events are written to `localStorage` and survive page reloads, so the log from before an unexpected reload is available after it happens.

**How to retrieve the log:**

1. After reproducing the issue (e.g. an unexpected reload after backgrounding the app), open Settings → About → Developer Tools.
2. Tap **"Copy SW debug log"** — the log is copied to the clipboard.
3. Paste it into the bug report.

**What the log contains** (one JSON line per event):

| Event | When it fires |
|---|---|
| `init` | Fresh page load, with app version and whether a SW was already controlling |
| `visibilitychange` | Every foreground / background transition, with full state snapshot |
| `controllerchange` | SW controller swap, with `wasAutoApplying` flag |
| `onNeedRefresh` | New SW version detected and waiting |
| `versionMismatch` | `/api/version` returned a newer version than the running client |
| `updateNow` | Timer, focus, or visibility event triggered an update check |
| `canSafelyApply` | Every update-safety check, with the exact reason it blocked or passed |
| `deferredCheck-firing` | Idle timer passed — an update is about to be applied |
| `swApply-start` | SW skip-waiting is being sent |
| `RELOAD_network` | `location.replace('/')` is about to fire from a network version mismatch |
| `RELOAD_controllerchange` | `location.replace()` is about to fire from a SW controller change |

**How to disable:**

Tap **"Disable SW debug logging"** in Developer Tools, or tap **"Clear SW debug log"** to wipe existing entries without disabling capture.

**Note:** Logging is a no-op when disabled — zero localStorage writes. It is safe to leave the flag enabled long-term during active debugging.

---

### 2. Application Debug Logging

**What it covers:** General client-side events (Yjs sync, document load, workspace changes) POSTed to `/api/debug-log`, plus IndexedDB state tracing.

**How to enable — three methods, in priority order:**

#### Option A — Build-time flag (permanent for all users of that build)

In `env.vite/.env`:
```dotenv
VITE_DEBUG_LOGGING=1
```
Then rebuild. All clients using this build will log automatically.

#### Option B — URL query parameter (persists in localStorage after first visit)

Append `?debugLogging=1` to any page URL:
```
http://localhost:27015/?debugLogging=1
```
This sets a localStorage key and stays enabled for subsequent reloads until explicitly disabled:
```
http://localhost:27015/?debugLogging=0
```

#### Option C — localStorage (manual, survives reloads)

In the browser console:
```js
localStorage.setItem('freemannotes.debugLogging', '1')
// then reload
location.reload()
```

To disable:
```js
localStorage.setItem('freemannotes.debugLogging', '0')
location.reload()
```

**Where to find the logs:**

- Server writes to `freeman-debug.log` in the project root (when `DEBUG_LOGGING=1`).
- Client events are batched and POSTed to `/api/debug-log` every ~400 ms.

The server-side writer uses a persistent stream and auto-rotates (truncates) the file at 2MB, so it's safe to leave enabled for a long session. If you ever see this file growing unbounded, that's a regression worth fixing immediately — an earlier version reopened and appended to the file on every single event with no cap, and once it grew past a few MB, per-write latency got roughly 100x worse (almost certainly antivirus scanning it on every write), which was enough on its own to cause multi-second database transaction timeouts and make the app look severely broken with no actual app bug involved.

---

### 3. Masonry Layout Debug System

**What it covers:** The note card grid layout engine — every repack decision, column assignment, card height measurement, drag-drop event, checklist expand/collapse, and viewport anchor calculation.

This is the primary tool for investigating layout bugs such as cards jumping columns or unbalanced columns after drag-drop.

**How to enable:**

#### In development (`npm run dev`)

In the browser console, set the flag then reload:
```js
window.__noteGridDebug = true
```
This must be set before the events you want to capture, as the flag is read at the time each event fires.

#### In production (`npm start`) — or any build

```js
localStorage.setItem('__ngDebug', '1')
location.reload()
```

This works in any build. After reload, all masonry events are recorded in memory until you call a retrieval command or reload again.

To disable:
```js
localStorage.removeItem('__ngDebug')
location.reload()
```

**Retrieval commands** (run in the browser console after triggering the issue):

| Command | Returns |
|---|---|
| `window.__ngImportant()` | Full debug payload as a JS object (inspectable in DevTools) |
| `window.__ngImportantText()` | Same payload as a formatted JSON string (copy-paste ready) |
| `window.__noteGridDebugDownloadImportant()` | Downloads a `.json` file to your device |
| `window.__noteGridDebugSummary()` | Current snapshot of grid state (no event history) |
| `window.__ngReset()` | Clears the in-memory event log (useful before reproducing a bug) |

**What the payload contains:**

- `recentImportantEvents` — chronological log of layout events, each with a timestamp and structured data. Key event types:
  - `REPACK_START` / `REPACK_END` — every layout recalculation, including which column each note was placed in and its measured height
  - `REPACK_REASON` — what triggered the recalculation (`drag-drop`, `measured-card-height`, `checklist-expand`, etc.)
  - `COLUMN_ASSIGNMENT_CHANGED` — a note moved to a different column
  - `COLUMN_SWAP` — two notes exchanged columns
  - `CHECKLIST_EXPAND` / `CHECKLIST_COLLAPSE` — a completed-items section was toggled, with the note ID
  - `DRAG_START` / `DRAG_END` — drag-drop lifecycle
  - `VIEWPORT_STABILITY_OVERRIDE` — a note was kept in its column because it was visible in the viewport
  - `STICKY_COLUMNS_SET` / `STICKY_COLUMNS_REJECTED` — column pinning after drag-drop
- `summary.noteColumnAssignments` — current column index for every note ID
- `summary.noteMeasuredHeights` — last measured pixel height for every note ID
- `summary.columnHeightsBefore` / `columnHeightsAfter` — column heights immediately before and after the last repack
- `liveState` — live snapshot of grid state at the time of the call

**Recommended workflow for intermittent bugs:**

1. Enable debug mode via localStorage (works in production):
   ```js
   localStorage.setItem('__ngDebug', '1'); location.reload()
   ```
2. Use the app normally until the layout issue appears.
3. **Immediately** after the issue appears, run:
   ```js
   window.__noteGridDebugDownloadImportant()
   ```
   This downloads the full event log before you do anything else.
4. Attach the downloaded JSON to your bug report.

---

### 4. Masonry Visual Overlay

**What it covers:** A live on-screen HUD showing real-time column heights, note positions, repack count, and placement decisions directly on top of the grid. Useful when actively working on layout algorithm changes.

**How to enable** (dev build only):

```js
window.__noteGridDebugOverlay = true
```

No reload is needed — the overlay appears within ~250 ms. To hide it, set the flag to `false` or reload without it.

> **Note:** This overlay is only available in development builds (`npm run dev`). It is stripped from production bundles.

---

### 5. Workspace Move Tracing

**What it covers:** End-to-end tracing for note moves between workspaces, including the optimistic client move, the server-side move transaction, and follow-up media/collaborator access requests.

**How to enable:**

#### Option A — URL query parameter (recommended during live repros)

Append `?moveDebug=1` to the app URL before reproducing the move:

```
http://localhost:27015/?moveDebug=1
```

Equivalent query aliases also work:

- `?debugMove=1`
- `?moveTrace=1`

The flag is copied into localStorage so it stays enabled across reloads until you disable it.

#### Option B — localStorage (manual, survives reloads)

In the browser console:

```js
localStorage.setItem('freemannotes.moveDebug', '1')
location.reload()
```

**How to disable:**

Use either of these:

```js
localStorage.setItem('freemannotes.moveDebug', '0')
location.reload()
```

or append `?moveDebug=0` to the URL once.

**What you should see:**

- The browser console prints a `[move-debug] trace started` message.
- That log includes a `traceId` and a `traceUrl` like `/api/debug/move-trace?traceId=...`.
- Subsequent move phases are logged as `[move-debug] ...` console entries while the trace is enabled.

**How to retrieve the trace:**

1. Reproduce the move issue with tracing enabled.
2. Copy the `traceUrl` from the initial console log.
3. Open that URL while authenticated, or fetch it from DevTools / your browser.
4. Save the returned JSON and include it with the bug report.

**What the trace contains:**

- Client-side move phases such as `move-start`, `local-move-complete`, `server-move-error`, and `rollback-start`
- Server-side phases such as `move-preflight`, `move-doc-state`, `move-related-state`, `move-success`, and `move-error`
- Related follow-up checks such as note-media access and collaborator snapshot requests

---

### 6. Heading Collapse Debug

**What it covers:** Instrumentation for diagnosing collapse/expand jitter on collapsible rich-text headings — decoration refresh counts, `ResizeObserver` firings, note height measurements, and repack timing tied to a specific collapse/expand action.

**How to enable:**

```js
localStorage.setItem('__headingCollapseDebug', '1')
location.reload()
```

Equivalent: `window.__enableHeadingCollapseDebug()` in the console. Combine with the Masonry Layout Debug System (`__ngDebug`, above) for the fullest picture — the two systems track overlapping but distinct events (heading-collapse-specific timing vs. general repack/column data).

**How to disable:**

```js
localStorage.removeItem('__headingCollapseDebug')
location.reload()
```

**Retrieval:**

```js
window.__printHeadingCollapseDebugSummary()
```

or inspect `window.__headingCollapseDebugSessions` directly in DevTools.

**What it logs:** `console.debug('[heading-collapse-debug]', ...)` entries for each tracked event (`decorationRefresh`, `resizeObserver`, `noteMeasure`, `heightVersionBump`, `repackStart`/`repackEnd`, React re-renders of `NoteCard`/`RichTextEditor`, the actual toggle event, preference-store notifications, and animation-refresh events), plus a structured session object per collapse/expand action with before/after container heights.

---

### 7. Global Debug Flag (`window.DEBUG`)

**What it covers:** A blanket, non-persistent debug flag — never written to `localStorage`, resets on every reload — that gates a handful of otherwise-unrelated verbose console logs:

- Drag-and-drop pointer/touch sensor internals (`src/core/dndSensors.ts`) — every `pointerdown` / `touchstart` / `touchmove` decision the custom drag sensor makes.
- "Bubble score" metadata-change tracing in Bubble View (`src/core/DocumentManager.ts`, `src/components/BubbleView/BubbleView.tsx`) — fires on Yjs metadata changes that touch a note's bubble score.

**How to enable** (console only; does not survive reload):

```js
window.DEBUG = true
```

**How to disable:**

```js
window.DEBUG = false
```

or simply reload — this flag is never persisted, so a stray `window.DEBUG = true` from an earlier console session can never be the cause of unexpected logging after a reload.

**When to use it:** diagnosing drag-and-drop gesture recognition (why a touch didn't start a drag, or started one unexpectedly) or unexpected Bubble View re-scoring.

---

### 8. View Transition Trace

**What it covers:** Timing/phase tracing for animated view transitions (switching between card / list / bubble view, opening or closing the editor overlay).

**How to enable:**

```
http://localhost:27015/?viewTransitionTrace=1
```

Aliases: `?traceView=1`, `?debugViewTransition=1`. Or manually:

```js
window.__fnEnableViewTransitionTrace(true)
// equivalent to:
localStorage.setItem('freemannotes.viewTransitionTrace', '1')
location.reload()
```

> **This one behaves differently from every other system on this page: in a development build (`npm run dev`), it is ON BY DEFAULT**, even with nothing explicitly set — the code falls back to "enabled" whenever it's a dev build and no explicit `localStorage`/query preference has ever been recorded for it. If you're on a dev build and seeing `[view-transition-trace]` console entries with no memory of turning this on, that default is why.

**How to disable** (required on a dev build, since the default is "on"):

```js
localStorage.setItem('freemannotes.viewTransitionTrace', '0')
location.reload()
```

or append `?viewTransitionTrace=0` once.

**Retrieval:**

```js
window.__fnPrintViewTransitionTrace()
```

prints a table of the buffered events (last 300) for the most recent trace, or pass a specific `traceId` to filter to one transition.

---

### 9. Media Sheet Tap Diagnostic

`src/core/mediaSheetTapDiagnostic.ts`, wired up in `NoteEditor.tsx`. Shares the service-worker debug toggle (Preferences → tap the icon 10x to unlock Dev Tools → enable SW debug logging), writes to the same buffer, and is picked up by the same "Copy log" button. Completely inert with the toggle off.

It exists for one recurring bug: on a coarse pointer the browser sometimes does not dispatch a `click` for the first tap on a control inside the open media sheet, so the control appears dead until you tap a second time. That was fixed in 1.19.4 with a delegated touchend handler on the sheet, but the failure returns whenever the delegate is bypassed or a control is added that swallows its own touch events — so the instrument was kept rather than deleted.

Attaches in the **capture** phase on `document`, because the sheet's own drag handlers call `stopPropagation()` and anything listening lower would be told a different story than the browser is acting on.

| Entry | Means |
|---|---|
| `media-tap-start` / `media-tap-end` | element under the finger at touchdown and liftoff, how far it moved, and the sheet's transform at both moments (`settled: false` means the open animation was still running) |
| `media-tap-click` with `sameAsStart: true` | the click reached the right element — the fault is above this, in a handler that didn't run |
| `media-tap-click` with `sameAsStart: false` | the click landed elsewhere; the element moved out from under the finger |
| `media-tap-noclick` | **the signature of this bug** — no click within 500ms of touchend |
| `media-tap-end-bubble` | `defaultPrevented` measured after every handler has run: `true` means our own code suppressed the click, `false` means the browser declined to synthesise one. Opposite fixes. |
| `media-tap-CANCELLED` | the browser cancelled the touch outright, so no click was ever coming |

**Use it rather than reasoning about the source.** Five consecutive source-reading diagnoses of this bug were wrong; one capture settled it in about a minute.

### 10. Always-On Diagnostic Logs

A few `console.debug` / `console.log` calls in the codebase have no enable/disable flag at all — either temporary scaffolding tied to an active bug investigation, or low-frequency enough (only fires on one specific, rare user action) that no toggle was ever added. Listed here so they aren't mistaken for one of the systems above, and so the temporary one actually gets removed once its investigation closes rather than lingering indefinitely.

| Log prefix | File | Why it's unconditional |
|---|---|---|
| `[import]`, `[export]` | `src/core/import/`, `src/core/export/`, `server/workspaceImport.js` | Only when something goes wrong during an import or export somebody started themselves. |
| `[InboxView.onOpenNote]` | `src/App.tsx` | Single low-frequency line — only fires when opening a note from the Inbox view. |

---

### 11. Force Grid Virtualization

**What it covers:** Forces the note-grid's windowed virtualization ON with only a handful of notes, so a small dev dataset reproduces production behavior.

**Why it exists:** The grid only virtualizes a column once it crosses ~18–20 notes (`VirtualizedNoteColumn.tsx`, `shouldVirtualize`). Below that, every card mounts once and stays mounted — so the entire estimate→measure→reposition path (windowed cards mounting/unmounting on scroll) never runs. A dev instance with a dozen notes is therefore *structurally* blind to any bug that only appears under virtualization (e.g. cards oscillating vertically while scrolling, or a checklist card's visible item count changing as it scrolls in and out of view). This flag closes that gap without having to hand-seed 40+ notes.

**How to enable** — URL query parameter (persists in localStorage after first visit), same mechanism as Application Debug Logging:

```
http://localhost:27015/?forceVirtualization=1
```

To disable:

```
http://localhost:27015/?forceVirtualization=0
```

Or via the browser console:

```js
localStorage.setItem('freemannotes.forceVirtualization', '1') // '0' to disable
location.reload()
```

There is also a build-time env var, `VITE_FORCE_VIRTUALIZATION=1` in `env.vite/.env`, for the `npm run dev` convenience case — but the URL/localStorage toggle is preferred because it works on **any** build, including a production build (`npm start`), where a build-time flag would behave differently.

**What it does when on:** drops the virtualize threshold to 4 notes/column **and** lowers the overscan to 2. The low overscan is essential — otherwise a small dev list fits entirely inside the overscan window and nothing is ever actually unmounted/remounted, so the bug wouldn't reproduce.

**How to test with it:** enable the flag, then put ~12+ notes in a workspace (enough that windowing actually kicks in), including at least one long checklist card (many active + completed items, long wrapping text). Scroll the grid to reproduce virtualization-only layout bugs.

> **Safety:** The flag reads at runtime and only activates in a browser that explicitly opted in, so it is harmless even if the code ships to production — it changes nothing for any visitor who hasn't set it. It is *not* gated on a dev build, deliberately, so it also works under `npm start`.

---

### 12. Note-Card Height Diagnostics

**What it covers:** Captures every number that decides a note card's height — each term of the formula, what was computed, what actually rendered, and exactly how many pixels are being clipped off which element.

**Why it exists:** A checklist card's height is the product of a lot of interacting parts (header/banner, meta chips, URL preview rail, the completed-items row, per-item line costs that depend on *measured* wrap state, the text-size preference, the max-card-height preference). When a card clips its completed row or a URL preview, a screenshot can't tell you *why*: the formula may have under-reserved, a measurement may be stale, or something may have overridden the height. Those three causes have completely different fixes, and guessing between them from a picture has repeatedly cost days. This turns the question into arithmetic.

**How to enable** — URL query parameter (persists in localStorage), same mechanism as Force Grid Virtualization:

```
http://localhost:27015/?cardDiag=1
```

To disable:

```
http://localhost:27015/?cardDiag=0
```

**How to use it:** a small `card diag` button appears bottom-left (bottom-*left* so it never sits under the mobile FAB). Tap it to capture every currently-rendered card. The report appears in a selectable textarea with a `copy` button.

> The textarea matters: when testing on a phone against the dev server over the LAN, the page is plain `http`, so `navigator.clipboard` is unavailable (it requires a secure context). The copy button falls back to selecting the text so you can use your device's own copy gesture.

**What it reports, per card:**

- **variant** — banner yes/no, chip count, URL-preview count, completed section expanded/collapsed
- **inputs** — font scale, max card height, resolved row pitch (`lineH`), any `forcedHeightPx`
- **chrome** — header, meta, preview rail, card bottom padding, body vertical padding, and their sum
- **parts** — completed-row base height, the line budget, lines used, items shown vs. total
- **height** — computed collapsed/expanded height vs. the card's *actual* rendered height, plus the delta
- **regions** — `clientHeight` vs `scrollHeight` for the content region and body. **This is the key signal:** on a container with `overflow: hidden`, `scrollHeight − clientHeight` is literally how many pixels are being thrown away
- **clipped** — pixels cut off the completed row, split into *total* clipped vs **CONTENT-LOSS**, and how many URL previews are fully visible
- **box** — the card's height reconciled against its real parts (`cardPadT`, `borderY`, header, meta, contentRegion), with any leftover reported as **`unaccounted`**

**Severity matters — read `CONTENT-LOSS`, not raw clipping.** A few pixels shaved off the completed row's own bottom *padding* is invisible: the text and menu button still render in full. Only clipping that reaches *past* that padding removes something you can see. The report classifies each checklist card as `ok`, `(cosmetic)`, or `*** CONTENT LOSS ***`, sorts worst-first, and the headline counts them separately. An earlier version of this tool flagged any clip over 0.5px, which made all eight checklist cards look broken at every font scale and buried the two that were genuinely wrong.

Non-checklist cards (text/drawing) are listed separately as context only — they have no completed row and no line budget, so the checklist-specific numbers are meaningless for them and are omitted rather than printed as noise.
- **dock** — the desktop hover dock's height, the card's reserved bottom padding, and whether real content would sit underneath the dock once revealed (measured from its reserved geometry, so you don't have to hold a hover while capturing)

**How to test with it:** enable the flag, then capture once per text-size setting (e.g. 60% / 85% / 115% / 150%) and per max-card-height setting, on both desktop and mobile. Each capture covers every visible card at once, so a handful of pastes covers the whole variant matrix (chips, banners, previews, expanded/collapsed).

> **Safety:** Runtime opt-in, identical to the virtualization flag — inert for anyone who hasn't set it, and the capture is strictly read-only, so it cannot perturb the layout it is measuring.

---

### 13. Grid Scroll Recorder

**What it covers:** Cards shifting, oscillating, or jumping columns while you scroll the note grid. It records what every mounted card does, frame by frame, and says why each movement happened.

**Why it exists:** The card that causes a shift is almost never the one you see move. A card above it (often off-screen, or not mounted at all) changed height, or the virtualizer's spacer was corrected when a card scrolled in at a different height than it had been guessed at — and everything below pays for it. Watching the grid can't separate those; a frame-by-frame record can.

**How to enable** — URL query parameter (persists in localStorage), same mechanism as the others. Works on production builds:

```
https://your-host/?scrollDiag=1
```

To disable: `?scrollDiag=0`.

**How to use it:** a `● scroll diag` button appears bottom-left (just above the `card diag` button if both are on). Tap it to start, scroll through the area where cards misbehave — up and down, 15–30 seconds is plenty — then tap `■ stop`. Recording stops on its own after 2 minutes. The report opens in a selectable textarea with a `copy` button (same clipboard fallback as the card diag).

**What it reports:**

- **Header** — app version and build tag, pointer type, viewport, column count, notes per column, how many columns are actually virtualized, frames recorded, scroll distance
- **SUMMARY** — frames where mounted cards moved inside their column, broken down by cause:
  - `spacer-mismatch` — a card mounted or unmounted above, and the virtualizer's spacer changed by a different amount than the card's real height (either its height was guessed wrong, or it came back at a different height than when it left)
  - `virtual-padding` — the spacer changed with no mount change (an off-screen card above was re-measured)
  - `card-above-resized` — a mounted card above changed height
  - `mount-above-no-padding` — cards mounted/unmounted above with no spacer compensation
  - `reordered` / `unexplained` — the order changed, or nothing visible explains it (itself a useful clue — check the layout animation count)
- **CARDS WHOSE HEIGHT CHANGED** — each card's height sequence on screen and as committed to the grid, `flips` (went back to a previous height — the oscillation signature), mount count, and **what changed inside the card** for each change
- **WORST HEIGHT GUESSES** — cards the virtualizer placed on an estimate before they were ever measured, and how far off the estimate was
- **MOST-SHIFTED CARDS**, **LAYOUT RECOMPUTES** that moved a card's column, and a **TIMELINE** of the last 300 events

**Card parts.** Whenever a card's height changes, the recorder diffs the card's parts against the last time it saw that card: `header`, `banner` (none / loaded / LOADING), `chips` (count/height), `body` (text / checklist / drawing / media-grid, with height), checklist `items` shown/total, `completed` (EXPANDED or collapsed, count, height), `urlPreviews` (count/height), `mediaGrid` cells, `images` loaded/total, and any `forcedHeight`. So a line reads `604→368: completed EXPANDED→collapsed(4)/…` rather than just a number. If the height changed but none of the parts did, it says so — which points outside the card. These parts come from the same per-card registry as the card diag, which registers whenever either flag is on.

**Mount trace (checklist cards).** For each card whose height changed, the report also prints its last two mounts, one row per React commit in the first 1.5 seconds: every term the collapsed-checklist height formula was fed (`used:` header, meta, preview, card/body padding, completed-row base, body term with both its line-count estimate and its measured value, and the resulting height) next to what the DOM actually laid out (`dom:`), plus the line budget and how many rows had their wrapped line count measured yet. A card that paints at the wrong height and then corrects itself shows up as a term that changes between rows while the DOM parts don't — that term is the bug.

> Titles are included (first 28 characters) so you can tell which card is which. Keep that in mind before pasting a report somewhere public.

> **Safety:** Runtime opt-in. Every hook bails on its first line unless a recording is running, and sampling only reads geometry, so it can't cause the movement it's recording.

---

### 14. Sync Timing Probe

**What it covers:** how long the app takes to actually become current after you open it, and
**where** that time goes. Use it for "I opened the app and my changes from the other device
weren't there for twenty seconds", "the cards came up blank and then resized", and anything
else about sync feeling late.

**Why it exists:** the grid opens a Y.Doc — and therefore an IndexedDB provider *and its own
WebSocket* — for every note in the workspace, not just the ones on screen (the loading effect
iterates `orderedIds`). Each socket costs a permission check and a workspace-scoped Postgres
read on the server. At 86 notes through Cloudflare that is 86 handshakes and 86 queries on
every open, and the grid only waits `SHIMMER_STALL_TIMEOUT_MS` (5 s) before giving up and
painting whatever it has — which for a note this device has never seen is an empty card. All
of that is read off the code. This measures it, because the fix depends on which part is
actually slow and those point at completely different work:

| phase | if it dominates, the cost is |
|---|---|
| `requested -> wsCreated` | our own client-side queuing |
| `wsCreated -> connected` | the handshake — browser socket ceiling, Cloudflare, nginx |
| `connected -> synced` | the server — auth query + Postgres state read + sync step 1/2 |

**How to enable** — URL query parameter (persists in localStorage), same mechanism as the
others. Works on production builds:

```
https://your-host/?syncDiag=1
```

To disable: `?syncDiag=0`.

**How to use it:** there is deliberately **no record button** — the probe starts itself on page
load, because the window of interest is the boot and you cannot press Record before the thing
you want to record. A `… sync diag · 12/87 · 4s` button appears bottom-left and counts up as
rooms sync; it turns green with a `✓` once nothing is outstanding. Wait for it to settle (or
don't — the report is valid at any point), tap it, and the report opens in a selectable
textarea with a `copy` button, same clipboard fallback as the other two.

To measure a *resume* rather than a cold boot, background the app, wait, come back, then take
a second report — `visibilitychange` tears down and reopens every provider at once, so the
numbers for that path are different and worth having separately.

**What it reports:**

- **HEADLINE** — rooms opened (notes vs registries), how many ever synced, and `last room
  synced`, which is the number that corresponds to "when the app actually became current"
- **WHERE THE TIME GOES** — n / p50 / p90 / max / sum for each phase in the table above
- **CONCURRENCY** — max simultaneous connecting and open sockets, plus a sample every 250 ms.
  A `connecting` count that sits at a ceiling while `open` climbs slowly is the browser
  queuing sockets, which is the signature worth looking for
- **MARKS** — boot milestones, the important two being `shimmer-stall-timeout-fired` (the grid
  stopped waiting) and whether the reveal was `grid-revealed-ALL-LOADED` or
  `grid-revealed-GAVE-UP`. The second one means you were shown empty cards
- **SLOWEST 20 ROOMS** — per-room phase breakdown, including `idb?` (whether the room had any
  local content, i.e. whether this device had ever seen that note)
- **NEVER SYNCED**, **STUCK ROOM FORENSICS** and **RECONNECTS / CLOSES / ERRORS** — with close
  codes; a `1008` is the server refusing access. The forensics block prints, for each room that
  never synced, its provider construction count, teardown count, what `connect:` it was built
  with, and a **live read of the provider's flags** — or `NO PROVIDER (doc alive / GONE TOO)`.
  That block exists because `connects=0 closes=0 errors=0` cannot be diagnosed from event
  counts: there were no events
- **WATCHDOG RESCUES** — rooms the connection watchdog had to attach or cycle
- **STORAGE NEVER FINISHED LOADING** — rooms whose IndexedDB copy was asked for and never came
  back. y-indexeddb reports a database it can't open or read by rejecting a promise nobody
  catches: no `synced`, no `error`, so anything awaiting that room (a share pick, the editor's
  "Loading editor…") waits for ever. A room listed here with `destroys=0` is that case
- **SHARE, EDITOR AND STORAGE EVENTS** — its own list so a boot can't crowd it out: each step of
  a share pick (`loading the note from this device` with no `loaded` after it is the hang above),
  `editor: loading` / `loaded` / `FAILED` around every note the editor opens, what the editor
  looked like once up (touch layout, keyboard, where the attachments sheet sits), and every
  **uncaught promise failure** with the rooms still waiting on their storage at that moment
- **BACK BUTTON / HISTORY** — the last 80 history steps (`src/core/historyDiagnostics.ts`): every
  `push`, `replace`, `back()` and `go()` with the entry it came from, every `LANDED`, and
  `tap=yes/no` (whether Chrome counted a user tap at that moment; its back button skips entries a
  page pushed without one). `[ROOT grid]` is the exit guard, `[app note=1a2b3c4d]` an editor
  entry, `{__moreMenu}` and friends are dismiss layers. A hardware Back press is a `LANDED` with no
  `back()` just before it. App code adds notes at its own forks (`Done: …`, `goBack: …`), so
  the list says which way the close path went as well as what the browser did. Read this before
  theorising about any back-button bug: the Android back button has a long record of making
  source-reading diagnoses wrong

> Room names contain note ids, not titles or content. Still worth a glance before pasting a
> report somewhere public.

**Safety:** runtime opt-in, and every hook returns on its first line when the flag is off.
Everything is accumulated in memory and formatted only when you ask — deliberately **not**
built on `DEBUG_LOGGING`, which POSTs client events to the server and appends them to a file
that gets dramatically slower as it grows (~115x was measured once). Using that here would
manufacture the very latency we are trying to measure. The overlay polls for its counter
rather than subscribing, so nothing the probe records can trigger a React render.

---

## Wrong Passwords, and Who a Request Is From

**Never read `X-Forwarded-For` yourself.** `clientAddresses` in `server/clientAddress.js` is the only thing that should, and `limiter.takeRequest(req)` uses it for you. Proxies add to the *end* of that header, so the first entry is whatever the visitor typed.

- It can return two addresses. That's for a request that says it came through Cloudflare when we can't tell. It counts against both, because a visitor can fake either one but not both. Nginx Proxy Manager believes `X-Real-IP` from Cloudflare, which is how "take the last one" goes wrong there.
- When it can't tell visitors apart, it groups them. Keep any change failing in that direction.
- **The limit that stops password guessing is the one per account** (`server/loginGuard.js`), because it doesn't look at addresses. A browser that has signed in before gets its own count from a signed cookie (`server/knownDevice.js`). Without that, a limit per account is a way to lock somebody out.
- Count an attempt *before* checking the password and undo it if it was right. The other way round, a thousand sent at once all get checked.
- An address with no account gets the same answers, limits and delay as one that has one. Keep it that way in anything new on these routes.
- For a signed-in route, count per user and leave addresses out of it.
- Sign something new with `deriveKey('its purpose')` from `server/auth.js`, never with the session secret.
- Use `isValidEmail` from `server/emailAddress.js`. The usual pattern takes the square of the length, so the length has to be checked first.

The tests try each kind of network with a visitor who lies: `tests/client-address.test.js` and `tests/sign-in-limits.test.js`.

---

## One Id, One Spelling

Prisma takes a UUID column's value in any spelling (capitals, no hyphens, braces, `urn:uuid:`) and
finds the same row. Code that compares ids as text doesn't: a room name, a cache key, the
`<workspaceId>:` prefix that closing a removed member's sockets looks for. So an id spelled
differently can pass the database check and then slip past the text one.

- **Before comparing ids as text or keying anything on them, bring them to the standard spelling**
  with `canonicalUuid` (`server/canonicalUuid.js`). The membership cache does
  (`server/workspaceAccess.js`).
- **A live room must spell its workspace the standard way**, or it isn't opened
  (`server/roomAccess.js`, which is also the one place that decides who may open a room).
- **Anything that reads a note for someone later asks again at that moment.** A reminder reads the
  note when it goes off, hours or days after it was set. `findNoteRoomReader` (same file) needs only
  the person and the room name, so the scheduler can ask it then; someone taken off the note in
  between gets the reminder, but nothing from the note.
- **A refusal that will never change carries a code the app knows** (`REMINDER_REFUSED`), so an
  offline retry queue drops that request instead of keeping it at the front for ever, with
  everything queued behind it waiting.

`tests/workspace-access-cache.test.js` and `tests/room-access.test.js` try the other spellings;
`tests/reminder-access.test.js` covers reminders.

---

## Who May Open a Socket

Three doors take live connections: `/ws/metadata`, `/yjs` and `/e2ee/`. `server/socketUpgrade.js`
is server.js's only `upgrade` listener, and it decides before `ws` reads a single frame:

1. **A path no door serves** gets a 404. It used to be left hanging.
2. **Another site's page** gets a 403 (`server/socketOrigin.js`).
3. **A cookie that isn't good for the door** gets a 401: none, not signed by us, expired, or (for
   `/yjs` and `/e2ee/`) with no workspace in it. It's the same `getSessionFromRequest` and the same
   rule each connection handler applies, so the two can't disagree. It needs no database.

Only then does `ws` take the socket. The handlers check the sign-in again and do what needs the
database: 4401 for a cookie signed out elsewhere (still validly signed, so it gets past the door, and
the app needs that code to say why), then access to the room, then read-only. Don't move those checks
to the door, and don't drop them from the handlers because the door has them.

Why bother, when the handlers refused a bad cookie anyway: before, they refused it *after* the
upgrade, so anybody without an account got a WebSocket and `ws`'s frame parser to feed. Four
advisories against that parser were patched in 1.57.1.

**The app can't see a refusal.** A browser reports a refused upgrade as a plain failed connection
(1006), the same as a server that's down. So when the metadata socket closes without ever opening,
the app asks `/api/auth/me` who is signed in (`src/core/signInWatch.ts`):

- Only the server's own answer counts. "Nobody" goes through `probeSession`, which shows the sign-in
  screen, with the reason when the server gives one.
- "You are signed in" means a real network problem, so nothing is asked again until a socket opens.
- No answer (offline, a proxy's error page, a Cloudflare challenge) is never taken as "nobody", and
  the next failure asks again. A server restarting with a new signing secret fails the first few
  tries by being down, and the one that can be refused comes after.

Nothing in it is timed. Note rooms don't report to it: a refused room just retries with y-websocket's
backoff, as it would with the server down, until the metadata socket's answer turns sync off. The
one gap is a cookie that expires (`AUTH_SESSION_DAYS`) while the metadata socket stays open: rooms
opened after that retry until the metadata socket next reconnects.

`tests/socket-upgrade.test.js` covers the doors (real server, real cookies, real client) and checks
server.js has only the one listener; `tests/sign-in-watch.test.js` covers the app's side.

---

## Taking Access Away Reaches Sockets Still Being Let In

Removing somebody, changing their role or taking a note off them closes their open note sockets
(`server/liveConnections.js`), and the app reconnects each one through the access check. Two things
make that hold for a socket that was still connecting when the change landed:

- **A socket is tracked as soon as we know whose it is**, as `pending`, before its access check and
  its room's load wait on the database (both doors: `server.js`'s /yjs handler and
  `server/encryptedRelay.js`). Tracked only once its room was ready, it opened on the answer from
  before the change. A pending socket is closed by an access change in any workspace: it hasn't
  been let in anywhere yet, so that costs only a reconnect.
- **A membership lookup that overlapped an invalidation isn't cached** (`server/workspaceAccess.js`).
  One that read "member" before a removal and answered after it would otherwise put that answer back
  for 30 seconds, and the reconnect would go straight through it.

`tests/live-connections.test.js`, the mid-admit test in `tests/encrypted-relay.test.js` and
`tests/workspace-access-cache.test.js` cover it.

---

## A Room Always Names Its Workspace

One Yjs room is one IndexedDB database on the device and one room on the server, all under one
name: `<workspaceId>:<id>`. A connection syncs a doc with the server's room of that name in **both
directions**, so a doc connected under the wrong name doesn't just read the wrong room, it copies
itself into it and takes that room's contents back.

That happened. `roomNameFor` fell back to the bare id while the app had no workspace set (signing in
or out), so `__notes_registry__` had one local copy shared by every workspace, and the server filed a
bare name under whichever workspace the sign-in cookie named at that moment. The connection watchdog
treats a list as must-connect even under its bare name, so after a workspace switch the shared copy
carried one workspace's whole note list into the other's room and back. Dozens of notes turned up in
the wrong workspace, titles included, each pointing at a room that was empty there: skeletons for
ever, on every device.

- **Never open a room without its workspace.** `getOrCreateDocEntry` returns nothing for a bare
  name; the async openers throw `WorkspaceChangedError`, which their callers already handle; the
  synchronous `getDoc` hands back a loose doc that is saved nowhere (`src/core/roomNames.ts`).
- **Wire a doc up under the name it was opened as.** `getDocWithSync` used to work the name out
  again after waiting for IndexedDB, so a switch in between named the new workspace's room. It now
  takes the name from `getDocReadyEntry`, and `ensureWebsocketProvider` refuses a doc not
  registered under the name it's given.
- **The server refuses a bare room name** (`server/roomAccess.js`). It no longer guesses the
  workspace from the cookie.
- **The server refuses a list holding another list's entries** (`server/registryCrossover.js`). An
  entry written for a list is always a new Yjs item; a crossed list carries items another of the
  person's lists already has, which shows in the state vectors. Checked by client numbers alone,
  loaded once per connection, and the socket is closed with `list-from-another-workspace`. The app
  then throws its copy away (`discardRefusedList`) and reloads once, saying why
  (`src/core/listRefusedReload.ts`).
- **Leftover bare copies are deleted at startup** (`removeUnscopedRoomDatabases`), leaving a
  breadcrumb, and **the server repairs crossed lists as it starts** (`server/crossedListRepair.js`):
  an entry held by two lists stays only where its note has content, and is left alone otherwise.

`tests/registry-crossover.test.js`, `tests/document-manager-room-names.test.js`,
`tests/room-names.test.js` and `tests/crossed-list-repair.test.js` pin this down. The DocumentManager
test builds a real one in Node with recording fakes for the two providers; copy its setup if you
need another.

---

## Fetching an Address a User Gave You

**Every request the server makes to a URL that came from a user goes through `fetchUserUrl` in `server/outboundFetch.js`.** Today that's link previews (`noteLinkPreview.js`) and "add image from URL" (`fetchImportUrlBuffer` in `noteMediaRouter.js`). Both used to call `fetch()` directly. The server lives inside somebody's home network, so anybody with an account could have it read the router's admin page, the NAS, other containers, or anything that trusts local traffic, and then read the result out of their own note. The image path also told you which internal hosts and ports answered. Reported 2026-12-22 by Ugur Celik (ucsurf).

What the guard does, and why each part matters:

- **Look the name up once, refuse it if any address is private or local, then connect to exactly those addresses** (the `lookup` option on `http.request`). If you check the name and let the HTTP client look it up again, the second answer can be 127.0.0.1: that's DNS rebinding.
- **Redirects are followed by hand, and every hop is checked again.** A public page that 302s to `http://192.168.1.1/` is the usual way round a check that only looks at the first address.
- **One deadline covers DNS, every hop and the body.** A socket idle timeout doesn't: a server dripping one byte a second never goes idle.
- **The body cap counts decompressed bytes**, so a small gzip bomb can't expand past it. HTML is truncated at the cap; images over it are refused.
- **Blocked, unresolvable and unreachable all give the same message** ("Couldn't reach that address"). The real reason is on `error.detail`, which goes in the server log and never in a response.
- **Local** (loopback, link-local including 169.254.169.254, multicast, reserved) is always refused. **Private** (RFC 1918, CGNAT/Tailscale 100.64/10, IPv6 ULA, Docker networks) is refused unless the operator sets `ALLOW_PRIVATE_NETWORK_FETCH=true`. IPv4 hiding inside IPv6 (`::ffff:`, NAT64 `64:ff9b::`, 6to4 `2002:`) is judged by the IPv4 address inside it.

`article-extractor` is used through `extractFromHtml` on the page we already have. Its `extract(url)` fetches the page itself, without the guard; that was a second, quieter way in.

`tests/outbound-fetch.test.js` holds the address table, the reporter's list of URLs, redirect, rebinding and deadline tests, and a **tripwire**: it fails if any file in `server/` calls `fetch(`, `http(s).get/request(` or `extract(` without being on its short list of fixed destinations (Google push, Gotenberg, the startup health check). If you add an outbound call, either route it through `fetchUserUrl` or add it to that list with the reason.

---

## Encrypted Workspaces: What the Server Must Never Do

An encrypted workspace's notes are stored on the server but can't be read by it (the design is in the
maintainers' plan; the parts a contributor needs are here). Five rules follow, and each has a check
that fails if it's broken:

- **Server code that reads or writes what's inside a note asks first.** `server/encryptedWorkspaces.js`
  answers "is this workspace encrypted?" (cached; the answer never changes), and anything that would
  decode or build a note's Yjs state refuses an encrypted workspace with `EncryptedWorkspaceError`,
  which routes answer as 409 with a sentence the app shows as it is. `tests/encrypted-content-readers.test.js`
  lists every server file that touches note content and fails when a new one appears, until it's
  added with what it must do for an encrypted workspace. `tests/encrypted-workspace-guards.test.js`
  checks the refusals happen before anything is read.
- **An encrypted room never becomes a Yjs document on the server.** Its notes travel over `/e2ee`
  (`server/encryptedRelay.js`) as encrypted frames the server stores and relays; `/yjs` refuses them,
  and `YjsPersistenceAdapter` refuses to bind or save them.
- **Its `document` row stays empty.** The sharing and attachment tables point at `document.doc_id`, so
  each encrypted room keeps a row, with an empty `state`; its content lives in `encrypted_room` and
  `encrypted_room_update`. A database trigger refuses anything else, and others refuse encrypting
  Personal or Shared With Me, or changing whether a workspace is encrypted after it's made. Prisma
  doesn't know about triggers: `DB_SCHEMA_SYNC=push` won't create them (deploy, the default, does).
  `tests/encrypted-relay-postgres.test.js` checks them against a real database when
  `E2EE_TEST_DATABASE_URL` names a throwaway one (the file says how to get one in Docker).
- **Who may open a room is decided once.** `/yjs` and `/e2ee` both call `server/roomAccess.js`; don't
  copy the check.
- **An account's first encryption identity takes the password.** Whoever stores it owns the account's
  encryption, so a sign-in cookie alone mustn't be enough. `writeWorkspaceKeys` creates one only when its
  caller's `mayCreateIdentity` says a live pass from the password came with the request
  (`server/e2eeSetupGrant.js`), and says no when the caller says nothing. A new way to create an
  identity goes through the same check. `tests/e2ee-setup-grant.test.js` covers it.
- **A server only makes new ones when it's switched on.** Encryption isn't finished (plan phases 6 to
  8), so `ENCRYPTED_WORKSPACES` (`server/encryptionSwitch.js`) is off by default, and on only for a test
  server. Off, a new encrypted create is refused with 409 `ENCRYPTION_OFF`, after the replay check so a
  create that already went through still finds its workspace. `/api/config` says `encryptedWorkspaces`,
  and the app offers "Encrypt it" only then, and lists Preferences › Encryption only then or when the
  person has encrypted workspaces already. **Off must never take anything away:** don't gate the relay,
  keys, pairing, recovery, Start over or sign-out on it, or switching a server off would lock people out of
  their notes. A queued create refused this way keeps its key and stays queued.
- **People get in by invitation only, and then wait to be checked in** (plan decision 66). Share links
  and inviting someone to a single note are still answered 409 `WORKSPACE_ENCRYPTED` by their routes
  (`shareRouter.js`, `noteShareRouter.js` on create and on accept), before the person is looked up: a
  link lets in whoever has it, and nobody would know whom to check. A workspace invitation
  (`inviteRouter.js`) goes through, but only from someone who could check the person in afterwards
  (`mayCheckPeopleIn` in `server/e2eePeople.js`: an owner or admin holding the key, not locked), else
  409 `E2EE_CANT_INVITE`. Joining hands over no key.
- **A member who hasn't been checked in has nothing there yet**, whatever their role. "Checked in"
  means holding any copy of the workspace's key (`isCheckedIn`); the maker's go in with the workspace,
  everyone else's only with an admission. Until then the relay closes their rooms 1008
  `not-checked-in` (before it would say `deleted`), and they can't delete a note, report one trashed or
  restored, list the trash, invite, remove or re-role anyone, see or withdraw invitations, or rename the
  workspace: 403 `E2EE_NOT_CHECKED_IN`, or plain 403 from the admin checks. An invited admin could
  otherwise remove the real members, and an invited editor delete notes they can't even read. Your own
  copy of the key (`addOwnDeviceWrap`) needs you to be the maker or hold an admission for the identity
  you have now (`mayHoldOwnKey`). Setting up encryption to join someone else's workspace is
  `POST /api/e2ee/setup`: the same first setup and password pass as a first workspace, with no workspace.
  On the device, a workspace invitation by email or username goes out and is queued offline like any
  other (the server decides); share links and single-note invitations are still refused before asking
  (`refuseSharingIfEncrypted` in `src/core/sharingRefusal.ts`). The invite window says the person is
  checked in first, and the invitee's bell says so before they accept (`encrypted` on
  `GET /api/invites`). `tests/encrypted-workspace-sharing.test.js`, `tests/sharing-refusal.test.js` and
  `tests/e2ee-people-postgres.test.js` cover it.
- **The members list shows who let each person in, or that they're waiting**
  (`readCheckInState`/`checkInFields` in `server/inviteRouter.js`, drawn by
  `src/components/Invites/MemberCheckInStatus.tsx`). Only admins read that list. Its Check in button
  shows only for someone in your own list of people to check in (`GET /api/e2ee/awaiting`), so the list
  never offers what the server would refuse. `tests/e2ee-member-check-in.test.js` covers it.
- **Encryption asks for notifications at the end of its flows** (plan decision 65): the waiting panel,
  "Family is ready" after making one (a screen that exists only when it would ask), a device's set-up
  done screen, and a standing card in Preferences > Encryption. What shows is decided once, before it
  draws, from the device alone (`src/core/pushHere.ts`): the browser's permission, the server's
  `pushPlatforms` in `GET /api/config` as last cached, and whether this device last subscribed or
  unsubscribed (`pushHereMemory.ts`, written by `pushManager.ts` and corrected by Preferences >
  Notifications from the server). Turning them on is `subscribeToPush`, the one way there is. The flows
  ask once per device; Preferences asks until they're on. `tests/encryption-notify.test.js` covers it.
- **Checking a person in is the device check with two people in it** (`server/e2eePersonCheck.js`,
  routes in `server/e2eePeopleRouter.js`). It shares `e2ee_pairing_session` with your own devices'
  checks, as `purpose 'person'`, and **every own-device query in `server/e2eePairing.js` filters on
  `purpose: 'own-device'`**: a person's check belongs to the one being checked in, so without the filter
  their own other devices would list it as "one of your devices wants the keys" and could answer it. A
  new query there needs the filter too. The differences: a side is its token AND its account; the
  session opens empty, because the joiner's commitment binds who answered (`ceremony.ts`), so the joiner
  commits only after someone has; both sides hand over their identity key before the joiner's `done`;
  and every step checks again that the joiner is still in and the holder still may let people in
  (`mayCheckPeopleIn`), ending the check `access-changed` for both otherwise. Removal and demotion end
  them straight away, in their own transaction (`endChecksOf` in `server/workspaceMembers.js`).
- **Letting them in needs the admitter's own trust row for the key the person has now**
  (`server/e2eeAdmission.js`). Each side signs a trust row after the check; the admission is signed
  by the admitter, goes in with the key sealed to the person's live devices or not at all, and needs
  that trust row, so the same route serves someone checked before (no pictures) and a first check.
  Trust rows are never changed or deleted; someone who starts over has a new key and stops matching.
  The server can't make a key trustworthy: the device accepts a sealed key only if it was signed by its
  own person or someone they checked (step 4). Who's told is `server/e2eePeopleNotices.js`; the bell's
  "check in" item is worked out from who's waiting (`listAwaiting`), not stored.
  `tests/e2ee-person-check-postgres.test.js` covers it on a real database.
- **On the device, a key from someone else is trusted once, at adoption, and then never again**
  (`adoptFromSomeoneElse` in `src/core/e2ee/becomeDevice.ts`). A workspace key sealed to this device by
  another person opens only if that sender is in the person's own trust rows with the key they had
  (`src/core/e2ee/trustedPeople.ts`, each row checked against the person's OWN identity, so the server
  can't add one). Then the person's recovery copy goes to the server first, and only then is the key kept
  here, re-sealed by the person themselves: from there `openWorkspaceKey` still refuses anything not
  sealed by its own person, and every other device of theirs gets in through the recovery copy. Don't
  teach `openWorkspaceKey` to accept other senders; put any new way in through adoption. The check itself
  is `src/core/e2ee/personCheckFlow.ts` (the same `Flow` as `pairingFlow.ts`): each side holds the
  identity handed over in the checked channel against what the server shows, and it ends with the
  joiner's `done` (it has recorded who checked it) and then the holder's (it let them in), so nobody is
  let in before their device trusts the key coming. `letPersonIn` seals only to devices signed by the
  checked identity; one that isn't stops the lot. What both sides sign is in
  `src/core/crypto/personSignatures.ts`, held byte-for-byte against the server by
  `tests/e2ee-person-signatures.test.js`; `tests/e2ee-person-flow-postgres.test.js` runs two people's
  devices end to end.

The relay's wire format exists twice, `server/encryptedRelayProtocol.js` and
`src/core/encryptedRelay/protocol.ts`; `tests/encrypted-relay-protocol.test.js` encodes with each and
decodes with the other. The relay keeps each room's writes in order with an in-process queue, so it
assumes one server process per database, which is how Freeman runs.

**Keys.** `server/e2eeKeys.js` keeps three kinds of bytes it can't open: a person's identity (public
key, private key wrapped under their recovery master key, and the recovery kit), their devices' public
keys, and each workspace's key wrapped per device and for recovery. They're written in the same
transaction as the encrypted workspace itself (`POST /api/workspaces` with `encrypted: true`), so
neither exists without the other, and a replayed offline request changes nothing. The server works
out a device's key id and checks the identity's signature over its keys itself, mirroring
`src/core/crypto/deviceKeys.ts` and `identityKeys.ts`: `tests/e2ee-keys.test.js` signs with the app's
code and verifies with the server's, so change both or neither. Reads (`server/e2eeRouter.js`) only
ever return the caller's own rows, and removing a member deletes their wraps for that workspace.

**Checking two of your devices** (`server/e2eePairing.js`, the check itself in
`src/core/crypto/ceremony.ts`). One device asks, another of the same person's answers, and the server
passes the messages between them in a short-lived session. It can't use them: what it could do is
swap keys in the middle, and the pictures plus a confirmation on both devices catch that. So the
server's checks keep the session honest rather than secret, and each one is load-bearing:

- Both sides are the same account, so the cookie can't tell them apart. Each side gets a random token
  (stored only as a SHA-256) and shows it with every message; the first device to answer is the
  holder, and nobody else can take either side.
- Messages must come in the check's order, from the right side, at their exact sizes; the hand-over
  only after both confirms. A session lasts 10 minutes, is single use, and its messages are deleted
  when it ends. The database checks the same shapes (`20261227010000_e2ee_pairing`).
- The asking device picks the session id, because its first message (the commitment) binds it.
- What's handed over is the recovery master key and the identity public key, nothing else. The new
  device unwraps its identity key and every workspace key from what the server already keeps, signs
  and registers its own keys (`POST /api/e2ee/devices`, signature checked), and uploads its own
  sealed copies (`POST /api/workspaces/:id/e2ee-keys`, never over an existing one). Recovery with the
  phrase ends in the same routine.
- Removing a device (`POST /api/e2ee/devices/:keyId/revoke`) deletes its copies and ends any check it
  was answering, and it can never be registered again. It keeps what it already had; only rotating
  the key cuts that off.
- Removing a device also signs its browser out. The session cookie carries the browser's id (`kd`,
  `server/knownDevice.js`), the device row records it, and the removal writes a `browser_sign_out`
  cut-off for it (`server/sessionState.js`). **A session's `kd` is never replaced after sign-in.**
  `/api/auth/me` only fills one in for a cookie made before it existed, and otherwise puts the
  browser cookie back in step with the session's id. Letting a request without the browser cookie
  pick a new `kd` meant a copied session could step out from under the cut-off.
  `tests/session-cut-off.test.js` pins it. The limit: a cookie from before `kd` existed gets its id on
  its first check, wherever that check comes from. "Sign out other devices" and a password change
  end every session regardless.

Covered by `tests/e2ee-pairing.test.js` (the rules, then the whole check with the real crypto ending
in a working second device) and `tests/e2ee-pairing-postgres.test.js`.

**Getting back in with a passkey, and a new phrase** (`server/e2eeRecovery.js`,
`src/core/e2ee/passkeyCopy.ts`). Each of the fingerprint lock's passkeys can hold a sealed copy of the
recovery master key. It's made with no extra touch: every fingerprint check asks the passkey for its
PRF secret (`src/core/appLock.ts`), and a device holding the keys that unlocks with a passkey whose
copy is missing seals one under a key derived from that secret, bound to the person, the passkey and
the recovery generation. After a cleared browser, "Unlock with fingerprint" opens the copy and ends in
the same routine as the phrase. The server can't open or forge a copy, since it never sees the secret.
The rules that hold it together:

- Both writes that change how someone gets back in (a passkey's copy, a new phrase) are signed by the
  identity key. Without that, a stolen session alone could overwrite a copy or post a junk phrase and
  destroy the real one.
- The server counts new phrases (`recovery_generation`), and refuses anything sealed under an older
  one (409 `E2EE_RECOVERY_CHANGED`). Writers lock the identity row first, so a workspace made at the
  same moment as a new phrase can't slip in a recovery copy under the replaced key. Each device stores
  which generation its key belongs to, so it never seals an old key as the current one.
- Removing a passkey from the lock deletes its copy: a foreign key with `ON DELETE CASCADE`, so no
  code path can forget.
- A new phrase must cover every recovery copy the person has, but a deleted workspace's copy isn't
  counted: the key routes already refuse a deleted workspace, so no device could send it, and the
  cleanup that removes it runs a day later. The change deletes that copy instead, so the old phrase
  opens nothing, deleted workspaces included.

Preferences → Encryption (`src/components/Preferences/EncryptionSection.tsx`) says which passkeys
open the keys and makes a new phrase (`src/components/Encryption/NewRecoveryPhraseSteps.tsx`). That
flow asks for the fingerprint (or the password, with the lock off) before any words appear, then checks
this device holds the current key: words shown on a device that can't make them the phrase would be
saved and then mean nothing. The fingerprint's secret is held until the request is sent, so the
passkey just touched gets its copy under the new key in the same request. The six words and the
two-word check are shared with the first encrypted workspace (`recoveryPhraseParts.tsx`): change them
there, once. That file also handles the clipboard, through `createPhraseClipboard`. "I've saved it" empties it, and so does
leaving any other way (Cancel, Back, the phone's back button), but only while the words are still in it.
Only a write that worked changes what it knows, so something copied after the words is left alone. The
copy never promises more than that: a clipboard history (a phone keyboard's, Windows' Win+V) keeps its
own copy, and the line after the tap says so.

A device that missed a new phrase (no new key was left for it, which is rare) still opens everything
it had, but not a workspace made since. The locked panel then shows for that workspace, saying why,
with the phrase as the only way in. Preferences → Encryption offers the same. Typing the phrase goes
through `src/core/e2ee/openWithPhrase.ts`, whatever the device holds. Don't treat "this device already
has keys" as done there: that once told people a workspace had opened when it hadn't.

Covered by `tests/e2ee-recovery.test.js`, `tests/e2ee-recovery-postgres.test.js` (the races, on a real
database), `tests/e2ee-passkey-copy.test.js`, `tests/e2ee-recovery-change.test.js` and
`tests/new-recovery-phrase-screens.test.js`.

**Signing out with encrypted workspaces** (`src/core/e2ee/signOutHere.ts`,
`src/components/Encryption/useEncryptedSignOut.tsx`). A sign-out the person chose takes them off the
device: every room's IndexedDB copy, the relay positions, the grid's saved titles and order, share
destinations, a workspace made offline, and the keys. Online, this device is also removed from their
devices on the server. Changes not sent yet are listed first, and losing them takes typing "lose my
changes". The rules:

- Only the chosen path (`confirmAndSignOut` in App.tsx) removes anything. Don't call the removal from
  `signOut()`: a sign-out nobody chose (password changed elsewhere, Sign out other devices) must leave
  everything here, locked.
- From the fingerprint lock, the screen is drawn inside the lock (its `signOutScreen` prop), because the
  lock makes the rest of the page inert. It shows counts, never note titles or workspace names.
- What hasn't been sent comes from the unsent-edit markers, and the screen updates on
  `onRoomOfflineEditsChanged`, never on a timer.
- Encrypted notes' trash states waiting to be sent are kept on purpose (the server still needs them to
  auto-delete).

Covered by `tests/e2ee-sign-out-removal.test.js` and `tests/encrypted-sign-out-screen.test.js`.

**Start over locks the old workspaces, it doesn't delete them** (`server/e2eeStartOver.js`,
`src/core/e2ee/oldPhrase.ts`, `src/components/Encryption/StartOverSteps.tsx`). It's for someone who has
lost the phrase and every device. It takes the account password, against the same five tries as the
first-setup password, and runs as one transaction. The identity and its live devices are copied into an
archive, and every encrypted workspace not already locked gets `e2eeLockedArchiveId`. Then the identity,
its live devices, their copies of workspace keys, the passkeys' copies and any pairing checks are
deleted. The recovery copies stay, because the old phrase opens them. Start over is refused while an
encrypted workspace has anyone else in it. The rules:

- **The server enforces "locked", not the device.** The relay opens a locked room read-only, asking
  `isLockedWorkspace` fresh on every connect (never cached). Posting workspace keys and replaying a
  create both answer 409 `E2EE_WORKSPACE_LOCKED`. Start over, restore and move all close the open
  sockets (`lockChanged`), so each comes back through that check. The device's list
  (`src/core/e2ee/lockedWorkspacesHere.ts`) only decides what to draw.
- **The locked panel shows on every device**, including one that still holds the old keys. The relay
  drops that device's edits, so letting it type would lose them.
- **Finding the phrase.** With nothing set up since, it's a *restore*: the old identity signs
  `archive-restore` over the person and the archive, and the identity and its devices come back as they
  were. A removed device stays removed. With encryption set up since, it's a *move*: the old and the
  current identity both sign `archive-move` over every wrap sent. It takes every locked workspace of
  that archive or none, re-wraps them under today's recovery key, and is checked against the recovery
  generation. The two purposes keep a signature for one from being used as the other. The device
  keeps no key until the server has said yes.
- **A new phrase skips locked workspaces.** Their recovery copies are under the old key, which no
  device holds. Both the device and the server skip them, and a change that tries to cover one is
  refused.
- **Two start overs keep two archives**, and each phrase opens only its own. A device holding the
  second set of keys is told so (`OtherKeysHereError`) rather than having them replaced.
- Deleting a locked workspace goes through the ordinary delete, and deleting the last one of an archive
  deletes the archive (`forgetEmptyArchive`).
- **Known gap:** take a device that kept the old keys and turns up after the person has started over
  and set up again. It can't be set up (it already holds keys), and it can't move the workspaces (it
  isn't on the new keys). Nothing on it is thrown away.

Covered by `tests/e2ee-start-over.test.js`, `tests/e2ee-old-phrase.test.js`,
`tests/e2ee-locked-here.test.js` and `tests/encrypted-workspace-locked.test.js`. On a real database,
`tests/e2ee-start-over-postgres.test.js` covers the migration's checks and the races, with each order
forced by watching Postgres's own lock queue (`pg_blocking_pids`), not by waiting. Start over checks the
password before its transaction begins, so a timer says nothing about where it has got to.

**The recovery phrase's Argon2id runs in a worker** (`src/core/crypto/argon2OffThread.ts`). It takes
64 MiB and a second or two on a phone, every time a phrase is made or typed. `main.tsx` registers the
worker through `setPassphraseKdfRunner` in `src/core/crypto/recovery.ts`. The crypto code never names
the worker itself, because only Vite understands `new Worker(new URL(..., import.meta.url))` and the
tests load that code under ts-node. Without a worker (tests, an old browser, a script that won't
load) it runs on the page's own thread, as before. The kit's settings are checked before either runs.
Covered by `tests/argon2-worker.test.js`.

---

## The Fingerprint Lock

Preferences → Lock asks for a fingerprint (or face, screen lock, PIN) before the app shows anything
(DEPLOYMENT.md, "Fingerprint Lock", for the server side). It's a privacy lock: the check is WebAuthn
with user verification, done on the device, and the app opens if the device says yes. The server
verifies nothing and keeps no public keys. Don't describe it anywhere as encryption.

| File | What it does |
|---|---|
| `src/core/appLock.ts` | The rules (lock on a cold start unless you just signed in with your password; lock on return after longer away than the setting), the per-user cache that makes it work offline, the server calls, and the WebAuthn calls |
| `src/components/AppLock/AppLockGate.tsx` | The lock screen, the cover drawn while the page is hidden, and the card after a password sign-in. A child of App, so its hooks are its own (App.tsx's hook order is untouched); drawn into a container of its own at the end of `<body>`, with every other child of `<body>` made `inert` while it shows, including ones added meanwhile (viewers and pop-ups portal outside `#root`) |
| `src/components/Preferences/LockSection.tsx` | Switching it on (makes a passkey on this device) and off, when to ask again, and the passkeys. Switching off and removing a passkey ask for the fingerprint or the password first |
| `server/appLockRouter.js` | `/api/app-lock`: the setting, the passkey ids, and "use your password instead" (rate limited like sign-in) |

Things that would be easy to get wrong:

- **Every passkey is made with the PRF extension requested**, and as a discoverable credential with
  the user id as its handle, and **every check asks it for its PRF secret**
  (`verifyFingerprintWithSecret`). Encrypted workspaces use that secret to keep and open the
  passkey's copy of their keys (see "Getting back in with a passkey" above), so keep all three. The
  secret is released only for an answer the device verified, and goes to one listener
  (`setFingerprintSecretListener`) whichever screen asked. Never change `PASSKEY_PRF_INPUT`: every
  copy stops opening. And await nothing before `navigator.credentials.get`, since some browsers
  refuse a prompt that doesn't come straight from the tap.
- **"Every time Freeman opens" allows 30 seconds away** (`OPEN_GRACE_MS`): a glance at a
  notification, the share sheet, a file picker or the camera app isn't opening the app. It's a
  human-scale duration, not a network guess.
- **A password sign-in skips the next lock** (`markFreshSignIn`), because it just proved who you are.
  Good for one gate only: the gate clears it as it mounts.
- **Only a fingerprint or the password takes a showing lock away.** An answer saying the lock is
  off updates the saved copy and applies from the next start. A stale or forged "off" must never open
  it, which is also why `/api/app-lock` is kept out of the service worker's cache.
- **An answer saying "on" locks at once** unless this gate was already unlocked, and the gate asks
  again whenever the connection comes back. A device with no saved copy shows a plain cover while it
  waits, for up to 8 seconds (`COVER_PATIENCE_MS`, a person's patience, not a network guess; it
  fails open, and the answer still locks the app whenever it arrives).
- **Sign-out keeps the saved copy unless the server really signed the device out.** A sign-out that
  never reached the server leaves the sign-in cookie, and the next start must still find the lock on.
  For the same reason, "Sign out" on the lock screen needs a connection.
- **Undoing the lock asks for the fingerprint or the password**: switching it off, or removing a
  passkey while it's on. Changing "ask again" doesn't, either way: to use a longer wait somebody would
  need the phone again, past its own screen lock, and asking in one direction only looked like a
  glitch. Password fields use `autoComplete="new-password"`, so a saved password can't fill itself in
  for whoever holds the phone.
- **Each device remembers which passkey answered there** (`rememberThisDevicePasskey`), because
  browsers won't say which device holds which passkey. With a password manager that syncs
  (Bitwarden, Google, Apple), the passkey made on the phone also opens the computer, so that's not
  always the one made here. It's a hint for the screen, never a check. Preferences shows it in the
  "This device" box (unlocks with the passkey made on X / Try it now / Set up this device), and the
  list is of passkeys, not devices: listing devices made a computer opened by the phone's synced
  passkey look unlocked.
- **Setting up a device passes `excludeCredentials`**, so a device or password manager that already
  holds one of the person's passkeys refuses to make another (`InvalidStateError`) instead of
  offering to save over it, which would leave the phone's passkey dead. "Set up this device" only
  appears after Try it now found nothing.
- **A password sign-in on a device that has never unlocked with the fingerprint shows a card** saying
  the lock is on, since the lock itself didn't show. Once per sign-in, drawn over the notes so it
  moves nothing, closed for good by OK or by the lock showing.
- **The lock asks for the fingerprint as it appears**, once each time, as soon as the page has the
  focus, but only on a device that has unlocked with it before (`shouldAskStraightAway`). Anywhere
  else the browser would open its "no passkeys here, use a phone?" window on every open. A
  fingerprint that works restarts the clock on time away (`onFingerprintVerified`), since the
  device's own prompt can hide the page and a slow finger mustn't unlock only to be locked again.
- **The gate is the first child of a fragment in every signed-in view** (the app, a share link, an
  invitation), so moving between them keeps the same gate and doesn't ask twice.
- **The cover doesn't keep notes out of the Recent apps picture, and can't.** Phones take that
  picture as the app leaves the screen, before the page hears it's hidden. Raising the cover the
  moment the window lost focus was tried in December 2026 (`flushSync`, so it was in the very next
  frame) and still lost the race on an Android phone, while blanking the app behind every
  notification shade, so it came out. Don't try it again from a web page: a native app can forbid
  the picture outright (Android's secure-window flag), a browser gives pages no such switch. The
  cover that remains, on hide, makes nothing inert, so the cursor survives a trip to another app;
  only the lock screen does.
- **No lock without a passkey**: the server refuses to switch it on with none, and removing the
  last one switches it off, so nobody is locked out with only their password.

`tests/app-lock-rules.test.js` pins the rules; `tests/app-lock-router.test.js` the server.

---

## Access Keys

A program can read and write one workspace's notes with a key its owner makes in Preferences → Access keys (DEPLOYMENT.md, "Access Keys", says what one can do). The pieces:

| File | What it does |
|---|---|
| `server/accessKeys.js` | Making, checking and switching off keys. Only a SHA-256 hash is stored; making one needs the password; every request checks again that the key is on, the account isn't turned off or signed out everywhere since the key was made, and it can still edit the workspace |
| `server/accessKeyNotes.js` | What a key may do to notes, and the check on every change |
| `server/accessKeyRouter.js` | `/api/access-keys` (signed in, from Preferences) and `/api/key/*` (with a key, from programs) |
| `src/components/Preferences/AccessKeysSection.tsx` | The Preferences screen |
| `scripts/notes/notes-cli.cjs` + `noteCodec.ts` | A program that uses a key: list, read, create and update notes in Markdown |

**The program builds the note, the server checks it.** Like the importer, the server never turns Markdown into a note itself (that would be a second, slightly different idea of what a note is). The script bundles the app's own converter and note makers (`noteCodec.ts`, through `scripts/testing/bundleClient.cjs`) and sends Yjs. The server then looks up everything the update adds or removes and finds where in the note it sits: under `title`, `content`, `contentRich` or `checklist` is allowed, and so is `metadata.updatedAt`. Anything else, and the whole change is refused. Three Yjs details that check depends on:

- **Everything an update adds must be written as a client the note has never seen.** The script always is (a fresh copy gets a fresh client id). A review before release found two ways in through clients the note already had: a struct starting on clocks the note already has is only partly new, and Yjs files the new tail next to that client's last item, which can be a metadata field, while the struct's first clock points at a harmless title letter. And writing as an owner's client credits a @mention to the owner, whose mentions send invitations. A struct wholly inside what the note has changes nothing and is let through: that's the room writer applying the same update again on a newer copy.
- **An update carries every removal its sender has ever seen**, not just new ones. Only a removal of something that's still in the note counts. Checking them all refuses every edit to a note whose settings were ever changed.
- **An update that builds on edits the server never had** stays pending in Yjs instead of applying. That's answered with `409 NOTE_CHANGED`, and the script reads the note again.

**New notes get their settings from the server.** The script's note is checked the same way (title, text, checklist, and the metadata fields the app's own note makers write), then the server overwrites every setting but the type: not trashed, no labels or collection, no preview links to fetch, and `createdByUserId` is the key's account. That field is what "notes it made itself" means for changes later.

**The key routes run ahead of the auth router.** The auth router's same-origin check refuses any change without an `Origin`, which every program would fail. The key routes never read the cookie that check protects, so they don't need it, and the signed-in key routes run it themselves.

**Using it:** put the server's address and the key in `~/.freemannotes/access-key` (or point `FREEMAN_NOTES_KEY_FILE` at another file), one per line, then `node scripts/notes/notes-cli.cjs list`. `read <noteId> --images <folder>` saves the note's photos too; `create --checklist --file list.md` and `update <noteId> --append|--replace --file note.md` write. A checklist replace keeps the rows whose words didn't change, and never unticks one somebody ticked.

`tests/access-keys.test.js` covers making keys, every way one stops, what changes are refused, and the routes.

---

## Documents and Uploaded Files

**Who can read `/uploads/`** is decided in `server/uploadAccess.js`, not by the static file handler. The path shape says what a file is:

| Path | Kind | Rule |
|---|---|---|
| `<userId>.webp` | avatar | any logged-in user |
| `users/<uploader>/notes/<imageId>/…` | note image | access to the image's note |
| `users/<uploader>/documents/<versionId>/…` | document version | access to the document's note |
| `users/<uploader>/notes/<documentId>/documents/…` | document from before versions existed | same |

Rows are looked up by the id in the path, never the uploader folder, because moving a note rewrites the row's `docId` but doesn't move files. Anything else is a 404 (so is every refusal). Responses are `Cache-Control: private` with `nosniff`; document originals go out as `attachment`. If you add a new kind of uploaded file, add its path shape and rule there, with a test in `tests/upload-access.test.js`.

**Documents are a document plus versions.** `note_document` is the item on the note; each uploaded file is a `note_document_version`. The list API still returns the latest version's fields flat (`fileName`, `ocrText`, `originalUrl`, …) plus `versionCount`/`latestVersionId`, and search only looks at the latest version.

**Offline store:** `src/core/noteDocumentStore.ts` keeps the server list, a copy of each file, an upload queue and a **delete queue** in IndexedDB. Deletes flush before uploads. An empty server list is trusted, except for 15 seconds after a note move. Uploads the server rejects (400/413/415) stop retrying until the user retries; a dropped connection just leaves them waiting.

**Page names live with the markup, not on the document.** A PDF page can be labelled ("Level 2 — Electrical") and everyone sees it. The names are a `pageNames` Y.Map in the version's `markup:<versionId>` room, alongside `markups`, `replies` and `scales` — so they sync live, work offline, are persisted in `note_document_markup`, and inherit the same access rules (anyone who can open the note reads them, EDITOR renames). Deliberately scoped to the **version**, like the markup and the measurement scales: page 12 of revision B is rarely page 12 of revision A, so carrying names across a re-upload would mislabel pages rather than save work.

**Upload size and streaming:** the limit is `DOCUMENT_UPLOAD_MAX_MB` (default 100, clamped 1–2048), sent to clients as `documentUploadMaxBytes` in `/api/config` (`getDocumentUploadMaxBytes()` in `src/core/instanceConfig.ts`). Uploads stream to `<UPLOAD_DIR>/.incoming/<uuid>.part` and are renamed into their version folder (copy and delete across disks). `.incoming` isn't a path `uploadAccess.js` knows, so it's never served, and parts older than a day are swept at startup. Wait for the write stream's `close`, not `finish`, before moving the file: Windows won't rename a file that's still open. The client's upload timeout is 90 s plus 1 s per 128 KB.

**PDF viewer:** `src/components/NoteDocuments/PdfViewer.tsx` is lazy-loaded and uses `pdfjs-dist`. Its worker is an `.mjs` file, which is why `mjs` is in the PWA precache glob in `vite.config.ts` — take it out and the viewer still works online but can't open anything offline. Failures log `[pdf-viewer] failed while <step>` with the real error.

**Attachment sheet tabs** are remembered per note by index (`src/components/Editors/mediaDockTabs.ts`). Only ever add tabs at the end.

**Card/list preferences** for attachment panels go through `usePanelViewMode` in `src/core/panelViewMode.ts` (one localStorage key per panel; two open copies of the same panel stay in sync).

**Server text extraction** (`server/noteDocumentPreview.js`): `pdf-parse` 2.x is a class (`new PDFParse({ data }).getText()`), not a function. Extraction failures must return their error, not an empty result — an empty result is how a broken extractor hid for a very long time. Uploads and the conversion queue call it through `extractDocumentTextInWorker` (`server/documentTextExtraction.js` → `documentTextWorker.js`): a worker thread, two at a time, 120 s, 1 GB heap, and it never throws. **Load `pdf-parse` on the main thread before any worker does:** if a worker is the first to load its native canvas library, the next worker crashes the whole process (an access violation on Windows). Both worker runners preload it; keep that if you add another. `sharp` is loaded lazily in `noteDocumentPreview.js` so the text worker never loads it.

**Office → PDF (optional Gotenberg):** `server/documentConverter.js` talks to Gotenberg's LibreOffice route; `server/documentConversionQueue.js` turns PENDING versions into a `view.pdf` next to the original, one at a time, so `uploadAccess.js` and version deletion already cover the copy. The state lives on the version (`conversionStatus`, `viewPdfPath`, `conversionError`). Outages and setup mistakes (unreachable, 401/403/404) never mark a file failed: the queue backs off from 30 s to 10 min and retries. A 400 fails the file at once; a 500, a timeout or output that isn't a PDF gets three tries. On startup, existing office files are queued when `GOTENBERG_URL` is set, and leftover PENDING rows are reset when it isn't, so devices never wait on a converter that isn't there. `/api/config` returns `documentConversion` so clients know which experience they're getting. To try it locally: `docker run --rm -p 3000:3000 gotenberg/gotenberg:8 gotenberg --chromium-disable-routes=true` and set `GOTENBERG_URL=http://localhost:3000`.

**First-page previews:** upload writes a generated text card (`preview.webp`/`thumb.webp`) straight away. `server/documentThumbnails.js` then renders page 1 of the PDF, or of the Gotenberg copy, into `preview-page.webp` (960 px) and `thumb-page.webp` (480 px) and repoints the version at them. Rendering runs in a worker thread (`documentThumbnailWorker.js`, pdf-parse's `getScreenshot` on `@napi-rs/canvas`) with a 20 s limit and a memory cap, because drawing a heavy scanned page on the main thread would stall every request and WebSocket. New names on purpose: the service worker caches images by URL, so overwriting the text card would keep it on screen forever on devices that had seen it. The queue picks work by query (PDF, or COMPLETE conversion, whose thumbnail isn't `thumb-page.webp` yet), runs at startup and after uploads and conversions, and skips a failed file until the next restart.

**Scanned PDFs are OCR'd page by page** (`server/documentOcrQueue.js`). `server/noteDocumentPreview.js` only reads a PDF's *text layer*, which a camera scan doesn't have — so extraction returns `''`, nothing throws, and for a long time the row was then stamped `ocrStatus: COMPLETE` with no text in it. PaddleOCR existed but was wired only to `NoteImage`. Things to know before touching this:

- **The trigger is per page, not per document.** A page whose text layer yields ≥ `MIN_TEXT_LAYER_CHARS_PER_PAGE` (16, after whitespace collapsing) keeps that text verbatim; only the rest are rendered and recognised. That covers a fully photographed scan, a digital document with one scanned page in it, and a scan carrying a junk header, without ever re-OCRing text the file already gave us. The merge is page-ordered and the text layer always wins where it exists — it's exact, OCR is a guess.
- **There is no page cap, deliberately.** Half a document's text is worse than none, because you search, find nothing, and conclude it isn't there.
- **`server/documentPageRender.js` keeps one worker alive per document** and renders chunks on request. Rendering every page at once is gigabytes of bitmaps; a fresh worker per chunk re-parses the whole PDF each time. The worker also returns the per-page text layer on its ready message, so the document is parsed once for both jobs. Same `pdf-parse` main-thread preload rule as above applies.
- **Progress is persisted, not in memory** (`ocr_pages_total`, `ocr_pages_done`, `ocr_started_at`), because other devices render a page counter and time estimate from it. `ocr_pages_total` counts only the pages needing OCR, so it is *not* `pageCount`. `ocr_started_at` is what distinguishes "queued" from "running", since both sit at `PENDING`. Progress events are throttled (4 s) — one fan-out per page is one document-list refetch per page on every open tab.
- **`ocr_completed_at` is not decoration.** An empty `ocrText` can't distinguish "never read" from "read, genuinely blank", so without that stamp the startup sweep re-renders and re-recognises every blank scan on every restart, forever.
- **A broken OCR runtime must never fail documents.** A wrong `OCR_PYTHON_BIN` or a venv that didn't build is the likeliest failure on a self-hosted box; `isOcrRuntimeUnavailable()` leaves those rows `PENDING` so fixing the config brings them back. Only document-specific failures get `FAILED`.
- **Uploads only mark `PENDING` when document OCR is enabled** (`ocrDocuments: ocrQueue.enabled` threaded into `createDocumentVersion`), and the disabled-branch startup reconcile clears *all* pending rows. Otherwise a deployment with `OCR_DISABLED=1` shows "waiting to read text" forever with nothing coming to read it.
- **Resource use is operator-tunable** because this is the expensive part of the app: `OCR_MAX_CONCURRENT_JOBS`, `OCR_DOCUMENT_MAX_CONCURRENT`, `OCR_DOCUMENT_PAGE_BATCH`, `OCR_DOCUMENT_RENDER_WIDTH_PX`, `OCR_DOCUMENTS_DISABLED`. Each concurrent job is a separate Python process holding its own copy of the model (~0.5–1.5 GB), so these multiply memory, not just CPU — document that wherever you add another.
- **Where the words are is stored too, or find-in-document can't highlight them.** Searching and highlighting are different problems: `pdfTextSearch.ts` turns a hit into a rectangle by asking which pdf.js text run it came from, and a scanned page has no runs. So the queue keeps PaddleOCR's own per-line boxes in `ocr_layout`, as **page fractions** (0–1) rather than pixels — a fraction survives any zoom and doesn't go stale if `OCR_DOCUMENT_RENDER_WIDTH_PX` changes. `buildOcrPageText()` builds the same `PdfPageText` shape `readPdfPageText()` returns, so a scanned page goes through `findMatchesOnPage`/`rectsForRange` **unchanged**; the geometry works backwards through `rectForRunSlice`'s 0.9-above/0.25-below ratios so a synthesised run draws exactly the OCR line's own box (pinned in `tests/ocr-highlight-geometry.test.js` — change one side and that fails). Boxes are per *line*, not per word, so a match inside a line is placed by character share, the same approximation pdf.js already forces for a partial run. OCR geometry is only consulted where a page has no text layer of its own.
- **`ocr_layout` is never part of a document list response.** It is megabytes on a long scan and the list refreshes constantly — `GET /api/note-documents/ocr-layout?versionId=` serves it on its own, access-checked through the version's note, and only the viewer asks. Capped at `MAX_LAYOUT_LINES`; past that the later pages aren't highlightable but their text still searches.
- **Two traps on the viewer side, both of which shipped broken once.** The OCR layout arrives over the network while `readPdfPageText` runs locally, and a scan's text layer is *empty* — so the read always won that race, every page was recorded as empty before the boxes arrived, and the read loop never revisits a page. The page-text effect must therefore depend on `ocrLayout` and discard what it read without it (`textsOcrLayoutRef`). Separately, `.canvasDetail` — the sharper redraw past `MAX_CANVAS_PIXELS` — is appended to the host *after* React's children, so an equal `z-index` with `.highlight` is a tie it always wins and every match disappears when you zoom in. Both are pinned in `tests/ocr-highlight-geometry.test.js`.
- **Don't import the Prisma namespace into the queue** (`require('@prisma/client')` for things like `Prisma.DbNull`). It drags **dotenv** in with it, which applies the server's own `.env` to any process that merely requires the file — that silently set `OCR_DISABLED=1` during the test run, turning the queue off while the tests still reported passing. Keep filters to plain scalar columns here.
- **An OCR status is `PENDING | COMPLETE | FAILED`, and never `READY`.** `READY` belongs to `NoteLinkStatus` (link previews). It had crossed over into the image panel's "OCR ready" check, where it sat unreachable through several releases because the client type for `ocrStatus` is a bare `string` and so every spelling of it typechecks. If you compare an OCR status to a literal, check it against the Prisma enum first. Treat `COMPLETE` as "we looked", not "we found something" — a photo of a brick wall completes with no text — so pair it with a non-empty `ocrText` wherever you're claiming there's text to read.
- **Attachment panels sort newest-first at the render site, never in the store.** `NoteMediaPanel`, `DocumentsPanel` and `DrawingsPanel` each sort a copy on the way to the list. The stores stay in upload order deliberately: the upload queue is FIFO, and the server takes `imageRows[0]` as the note's card thumbnail, so reordering the source changes which image represents a note. Links are exempt — they're ordered by `sortOrder`, i.e. where they appear in the note's text.
- `server/ocrRunner.py` takes **several image paths per invocation** and streams one JSON line per page, with the summary last. Building a PaddleOCR instance costs seconds, so one process per page would spend its life starting up. A single-image call still works unchanged (`text` on the summary is the first result). When reading that output back, check the last line isn't a `type: "page"` line — a run killed by the timeout ends on one, and those carry their own `ok: true`.

**Note-image offline previews must be generated from the original, not the thumbnail** (`syncRemotePreviewRows` in `src/core/noteMediaStore.ts`). `createProgressiveNoteImageThumbnail` clamps its scale with `Math.min(1, …)`, so it only ever downscales: hand it the server's 360px thumbnail and you get a 360px preview no matter what the ceiling inside it says. This produced a bug that was invisible to the person who found it least annoying — the uploader's preview is built at upload time from the full-resolution local `File` (`storeQueuedPreviewRow`) and kept afterwards, so *their* copy was always fine, while everyone they shared the note with got a 360px upscale whenever the connection read poor, a load ran past its timeout, or the full image 403'd once. If you change how that preview is produced, **bump `NOTE_MEDIA_PREVIEW_VERSION`**: cached blobs are never revisited just because the generating code changed, so that number is the only thing that repairs existing ones.

**PDF markup** lives in `src/components/NoteDocuments/markup/`. Coordinates are page units: pdf.js's viewport at scale 1, y down, page rotation applied, so markup stays on the same spot at any zoom or screen size. Stroke widths and font sizes are page units too. Everything read from storage or another device goes through `isMarkup` / `isPageScale` before it's drawn.

- One Yjs doc per document **version** (IndexedDB `freemannotes-markup:<versionId>`) with maps `markups`, `replies` (separate so two people replying at once both land), `scales` (page → `PageScale`), `pageNames`, `layers`, `bookmarks`, `blankPages`, `overlays` and `meta` (`lastCommentNumber`). `Y.UndoManager` tracks markups, replies, scales, page names, layers, blank pages and overlays, local origin only. `meta` and `bookmarks` are deliberately left out: undoing a comment must not hand its number to the next one, and the undo button belongs to the drawing.
- Symbol ids (`markupSymbols.tsx`) and stamp presets are stored in documents: never rename or remove one. An unknown symbol draws as a placeholder.
- Comment numbers come from `meta.lastCommentNumber` and are never reused. Duplicates from offline edits are renumbered by `planCommentRenumbering`, which is deterministic so every device agrees, and only runs for editors once synced.
- **Sync:** room `markup:<versionId>` over the normal `/yjs` socket. `server/markupRooms.js` authorizes it (version → note document → `resolveDocAccess`; EDITOR writes, anyone else is read-only, deleted versions are refused) and stores state in `note_document_markup` with raw SQL. The persistence adapter's markup branches skip workspaces, Redis and entity references, never write back a room whose load failed, and skip empty saves. `src/core/markupSync.ts` keeps a per-device registry of versions with unsynced changes, flushes them after sign-in and on `online`, and wipes markup on sign-out (warning first if anything is unsynced).
- **The server holds WebSocket messages from connection start** (up to 256 messages / 16 MB, then closes with 1009) until the room's saved state has loaded (`yDoc.__fnLoaded`, set in the `bindState` wrapper), then replays them. This covers every room, not just markup: without it the client's first sync step was lost during the async access checks.
- **Export** (`exportMarkupPdf.ts`) uses `pdf-lib`, lazy-loaded so only that chunk carries it. `localSpaceMatrix(viewport.transform)` maps page units into PDF user space for any rotation or crop box. Helvetica can't draw every character, so text goes through a sanitizer. `shareFile.ts` wraps the Web Share API: files only, `canShare` checked per file type, and a share that outlives the tap's user activation needs a second tap.
- **Viewer gotchas:** on phones each open layer (markup, search, page panel, markup panel) owns one history entry pushed when it opens. Never `pushState` from a `popstate` handler: Chrome skips entries added without a user activation and Back exits the app. `.page { isolation: isolate }` keeps page markup under the viewer's sheets. Tap-to-place tools place on release and cancel the phone's follow-up click with a time-windowed `touchend` preventDefault. The pinch commit must set the scroll state in the same render as the zoom, or the render window (worked out from the old scroll) unmounts the page under your fingers; the render where the fit width changes (a side panel opening) has the same trap and works its window out from the reading anchor instead. Don't call `page.cleanup()` on a zoom change, it throws away the parsed operator list; clean up only when a page leaves the render window. Past the device's canvas cap (`renderer.maxCanvasPixels`), a second canvas (`canvasDetail`) redraws just the visible part of the page using a render `transform`. See "PDF Viewer: Drawing Pages" below for the render queue.

---

## Attachment Sort and Hand-Made Order

Each tab of the attachments sheet (images, links, drawings, documents) has a sort, and in list view its rows can be dragged into a custom order. Both live in the note's own Y.Doc, in a top-level map called `attachmentOrder` (`src/core/attachmentOrder.ts`), so they're shared with everyone on the note and work offline:

- `sort:<kind>` holds the tab's sort. Viewers see it but get no sort button, since their Yjs writes are refused anyway.
- `pos:<kind>:<key>` holds one position number per item. Images, drawings and documents are keyed by their id; links by `normalizedUrl`, because a link found in the text before its preview row exists has a made-up id.

Traps:

- **One number per item, never one list of ids.** A list has to be deleted and re-inserted on every move, and two people moving different items at once would duplicate or lose entries. That's the checklist bug parked in the roadmap. A move here writes exactly one key, and a tie between equal numbers is settled by the key so every device agrees. `tests/attachment-order.test.js` pins both concurrent cases down.
- **The first drag freezes what's on screen.** Dragging from "Newest" numbers every visible item in its current order, then applies the move. Items added later have no number and show at the top, newest first.
- **Not `metadata`.** A separate map, so dragging a photo doesn't wake every observer that watches the note's title and colour. Older app versions never open the map and Yjs carries it through untouched.
- **Display only.** The stores and upload queues keep their own order (the queue is FIFO; the server takes the first image as the card thumbnail), so the order is applied where each panel renders. The card's link rail passes no doc and always shows the note's own order.
- **Never use `renderClone` for these lists.** While a clone is showing, the library unmounts the original row, and on a touchscreen the browser keeps sending the finger's moves to the element it first touched. Once that element has left the page the moves never reach the library, so the row lifts and freezes (1.44.0, phones only; the second try worked because the finger landed on the clone). `ReorderableAttachmentList` drags the real row instead, and because the sheet and the flyout sit on a transform and a blur, which turn `position: fixed` into "fixed to that ancestor", `fixedToViewport` subtracts that ancestor's offset from the library's coordinates. The grip is a `<span>`, not a `<button>`, so the sheet's delegated touchend never clicks it after a drag.
- **Never leave these lists on the library's default sensors.** Its touch sensor waits 120 ms for a long press and cancels on the first `touchmove` of any size during the wait. Press-and-go, the way people actually drag, cancels every time (reproduced with real CDP touch input: old code moved nothing, new code moved the row), and on Android an S Pen arrives as touch with a much smaller movement allowance, so it never lifted at all. The lists use `immediateListSensors` from `src/core/dndSensors.ts`, the same pointer sensor the checklists use: finger, pen and mouse alike, jitter under 6px ignored, lift on real movement. The grip carries `NO_SIDEWAYS_SNAP_ATTR`, because the checklist sensor turns a sideways start into indent/unindent and an attachment has nothing to indent. Every context using these sensors listens on the whole document, so the sensor skips handles it doesn't own (`findOptionsForDraggable`) rather than asking for a lock it can't get. The grip is 40px wide on touch screens (30px with a mouse), with the row's left padding matching so it never overlaps the thumbnail. Haptics: 12 ms on pick-up, 8 ms each time the drop spot changes, none for keyboard drags.
- **List view only.** `@hello-pangea/dnd` reorders straight lines, not grids, so card view shows the order and the sort menu says where dragging works.

## The Galleries: Loading Every Note's Attachments

The Images and Documents views (`WorkspaceImagesGallery`, `WorkspaceDocumentsGallery`) show attachments from every note in the workspace, so they're the one place that needs a list for *all* notes at once. They used to ask the server about each note separately, six at a time. A note showed nothing until its turn came, and the walk restarted from the top whenever another note finished loading (about once per note on open). After a big import that took around 20 seconds for 75 photos, on every open. Offline it was instant, because offline skipped the asking.

How it works now:

- **`POST /api/note-media/list-many` and `POST /api/note-documents/list-many`** take up to 200 room ids and return lists keyed by the id as sent, plus `denied`. The logic is in `server/attachmentListMany.js`. It fetches the rows first and runs the real `ensureMediaAccess` only for notes that have something to return. A note with nothing gets `[]` without a check, which reveals nothing, because a note you can't open and a note that doesn't exist look the same. **Never copy the access rule into this file.** It calls the per-note check on purpose.
- **`denied` means the same as a 403 from the single route.** The client keeps whatever it already had, through the same `applyDenied…` path.
- **`refreshRemoteNoteImagesMany` / `refreshRemoteNoteDocumentsMany`** (the stores) run each listed note through the same apply step as the single refresh: the move grace, file-name overrides, preview rows. A photo announced while the bulk answer was in flight gets asked about again on its own, the same way the single path handles it.
- **An older server doesn't 404 the bulk route.** A POST to a path it doesn't know falls through to the SPA fallback and comes back as `index.html` with a 200. So the stores treat any response that isn't the expected shape as "route missing" and fall back to per-note requests. Don't simplify that check to `status === 404`, or a phone on new code talking to an old server will think every note has no attachments.
- **`IncrementalDocLoader`** (`src/core/incrementalDocLoader.ts`) does the client-side ordering. It reads each note from the device once, then asks the server about it once. Only one request is out at a time, and notes that turn up meanwhile go into the next one, so a burst of new notes becomes one request without any timer. It's keyed on the ids' *content*, because the galleries rebuild the array on every render. `refreshAll()` is for coming back online.
- **The galleries load attachments for every visible note, not only the ones a collaborator filter leaves.** Knowing which notes have attachments lets the sharing lookups skip the rest: only notes with something to show ever get a card, so only theirs are ever asked about. And the cards no longer show a share count at all, so the server is only asked while the sidebar's collaborator filter is on. What the device already knows is still read for every note.
- **The connection-quality guess no longer triggers a gallery refresh.** It used to force one request per note every time it flipped back to "good", which happens whenever one photo loads quickly after a slow one. It only decides which copy of a photo to show now (see the poor-connection note in `refreshRemoteNoteImages`).

### The cards

- **One card and one stylesheet for both galleries.** `GalleryCard` and `WorkspaceGallery.module.css` in `src/components/NoteAttachments/`. The two galleries used to have a stylesheet each and drifted into different cards for the same job: three-across squares with the note's title for images, two-across 4:3 with the file name for documents, different headers, a date on one and not the other. Don't fork it again. If one gallery needs something the other doesn't, give the card a prop.
- **What a card says:** the picture (square for both, a document's from the top), the file's own name, the note it's in (with the note icon, so that line always reads as "the note"), then one details line: type · size · pages or version · date added. A document's date is `versionCreatedAt`, so a rename doesn't move it and a new version does. The note's label and collaborator counts and its collection are deliberately left off: they describe the note, the sidebar's filters already cover them, and they mostly said "0 · 0".
- **Made-up picture names are never shown.** Our camera calls every shot `photo-1` and starts again from 1 each time it opens, so one note can hold five of them, and phones are no better (`IMG_2041`, `PXL_2026…`, `Screenshot_…`). `isMadeUpImageName` in `src/core/attachmentCardText.ts` spots them, and the card says when the picture was added instead. The attachments sheet, the viewer and the sheet's Name sort follow the same rule, and so does the rename box (it starts empty rather than at "photo-1"). **Every pattern must need the digits, dates or hashes a machine puts there.** Hiding a name somebody typed is worse than showing a made-up one, and `tests/attachment-card-text.test.js` holds a list of typed names that must survive ("Screenshot of the bill", "Mom & Dad", "received 2 boxes"). Add to that list whenever you add a pattern.
- **The "···" menu.** Images use `ImageCardMenu`; documents use `DocumentShareMenu` with `leadingItems` (Open note) and the ellipsis button. Both get their placement and closing from `useFloatingMenu`, which also slides a menu back on screen before it's painted: lined up with its button's right edge, a menu from a phone's left-hand column used to hang off the left of the screen. Share and Download fetch the full-size picture, which the device doesn't keep (only a small preview), so offline they say so rather than quietly handing over the preview.
- **Open note** calls `openNoteFromGallery` in `App.tsx`, which is plain `openNoteEditor`. The editor renders whatever the sidebar view is, and the overlay snapshot keeps `sidebarView`, so Done lands back on the gallery, still mounted and scrolled where it was.

## The Image Viewer: Gestures

`NoteImageViewer` (the full-screen picture, from the galleries and the attachments sheet) gets all its touch, pen, mouse and wheel handling from `useImageZoomGestures`, and the arithmetic from `zoomPanMath.ts`, which `tests/image-zoom-math.test.js` covers.

- **One rule makes pinch feel right:** the bit of picture under the point between your fingers stays under that point (`pinchTransform`). That single rule is both "zoom around my fingers" and "pan with two fingers". The old code only changed the scale from the finger distance, so a pinch grew the picture out of its own middle and moving both fingers did nothing.
- **Zoomed in, a drag is always a pan, never "next picture".** The old code turned a long pan that reached the edge into a page turn, so flicking around a zoomed photo kept throwing you to another one. Zoom out (double tap, or pinch in) to swipe between pictures. Lifting the last finger after a pinch never counts as a swipe either, however it moved.
- **Unzoomed, the picture follows the finger sideways** and moves on once it has gone 22% of the way across or been flicked (`swipeDecision`); otherwise it springs back. With no picture that way, it moves stiffly (rubber band with no slack).
- **A flick on a zoomed picture glides** about velocity × 300 ms further and stops at the edge (`flingTarget`). Velocity is measured over the last 100 ms of the drag, plus a sample at lift, so holding still before lifting means no glide.
- **Past an edge, or past 1x / 4x, it stretches and springs back** (`rubberBand`, `softScale`, `settleTransform`). A pinch past 4x settles around the fingers, not the middle.
- **Double tap** zooms to 2.5x on the tapped spot, or back out. The 300 ms / 28 px double-tap window describes hands, not the network.
- **The transform is written straight onto the `<img>`**, not through React state, so a pinch doesn't re-render the viewer 60 times a second. The `<img>` has no `style` prop for this reason: if React owned `transform`, any re-render would snap the picture back. The glide and spring-backs are a CSS transition, and touching the picture mid-glide stops it exactly where it is on screen (`freeze` reads the computed matrix).
- **A press on a button never starts a gesture.** The hook bails before `setPointerCapture`, because capture retargets the pointerup to the stage and the button never gets its click (that's how Back and the arrows once went dead whenever the picture was zoomed).
- Checked with real two-finger CDP touch input on a phone-sized page, measuring where the picture actually lands: no drift under the fingers, two-finger pan exact, flicks never change picture, a pinch ending in a sideways sweep doesn't either.

---

## PDF Markup: Selection and the Clipboard

Selection is one `ReadonlySet<string>`, not an id plus a set. A single selection is a set of one, and everything that only makes sense for one item — resize handles, editing text, opening a comment — reads the derived `selectedMarkupId` and goes quiet as soon as a second thing joins. Keep it that way; two sources of truth for "what's picked" is how the handles end up disagreeing with the outline.

**Markup cannot leave its page.** Anything dropped past an edge is invisible three times over: the SVG layer clips it, the page panel can't list it, and `exportMarkupPdf` draws it outside the media box so it never prints. Off to the left or right there isn't even a scrollbar to hint that something is out there. `clampMoveToPage` (`markupGeometry.ts`) trims every move — drags, group drags, callout-box drags, arrow-key nudges and pastes. Groups are trimmed as one bounding box so the arrangement survives; clamping members individually piles them against the margin. A markup *wider* than the page inverts the rule and may slide within its own overhang without uncovering an edge, which is a real case rather than a theoretical one, because `markupBounds` pads an ink stroke by half its stroke width. Placement has always clamped; moving simply never did.

**Group work is one undo step.** `addMany` writes in a single Yjs transaction. The undo manager runs with `captureTimeout: 0`, so twelve separate `add()` calls would be twelve separate undos.

**A group mid-drag goes through a store, not React state.** `createMarkupGroupDraftStore` mirrors the single-item draft store so a drag repaints one SVG instead of re-rendering the page component every frame. Its empty snapshot is a shared frozen array on purpose: `useSyncExternalStore` compares snapshots by identity, and returning a fresh `[]` each call is an infinite render loop — that exact mistake cost a release to find once already.

**Group moves stay on their own page.** A single markup can still be dragged across a page boundary, clamped against the page it lands on rather than the one it left, because pages in a set aren't all the same size. Cut and paste is the route between sheets for a group.

**Comments never go on the clipboard**, and **measurements refuse to paste onto a differently-scaled page**. A comment carries a sequential number and its replies live in a separate map keyed by comment id, so a copy would either duplicate a number or drop a conversation. A measurement is raw geometry read against its page's scale, so the identical line means four metres on a 1:100 site plan and twelve feet on a quarter-inch floor plan — silently changing what a dimension claims, on drawings somebody builds from, is worse than refusing. The viewer says how many it left behind.

Marquee selection is mouse and pen by default; on touch it is behind an explicit toolbar toggle, because a one-finger drag has to keep scrolling a plan set. The toggle disarms itself when the select tool is left, so nobody is stranded with a viewer that won't scroll and no explanation.

## PDF Markup: Layers

The rules live in `markup/markupLayers.ts` (plain data, pinned by `tests/markup-layers.test.js`); `markup/useMarkupLayers.ts` wires them into the viewer so `PdfViewer.tsx` only passes things along.

**Two halves, kept apart.** Shared, in the version's markup doc: the `layers` Y.Map (name, colour, order) and each markup's optional `layerId`. Personal, never synced: the active layer, hidden layers, per-layer opacity and solo, in localStorage per user and per version (`useMarkupLayerView.ts`), wiped at sign-out in `core/markupSync.ts`. Don't move a personal setting into the doc; one person fading a layer must not fade it for everyone.

**Base is "no field".** Markup without a `layerId`, or with one that names no existing layer, is on the base layer. That is what makes old markup and older app versions work untouched, and what keeps markup visible when its layer was deleted on another device. `isMarkup` deliberately does not check `layerId`: a bad value must read as base, never make the markup disappear.

**One place decides the layer.** `add`/`addMany` in `markupStore.ts` run everything through `stampLayer`. Don't stamp layers at the call sites; there are too many of them and one will forget. Paste is the exception that sets it explicitly (`withLayer`), because copied markup still names the layer it came from.

**Only the active layer is reachable.** The pointer tools get `editableItems` (the active layer plus comment pins), not `markup.items`. Anything that hit-tests or selects in bulk must use it too.

**Fade with `<g opacity>`, never CSS opacity on a wrapper.** A wrapper becomes an isolated group and the highlighter's `mix-blend-mode: multiply` stops blending with the page.

**Trade sets carry identity.** `tradeLayerId` gives fixed ids so offline devices converge; `planTradeSet` also skips existing names. Don't switch them to random ids.

**`layers` is the same array while nothing changed** (`sameLayers` in the store's publish), and the paint/visibility memos key on strings, so a stroke or an opacity drag doesn't redraw every page. Keep both if you touch them.

## PDF Markup: Bookmarks

The rules live in `markup/markupBookmarks.ts` (plain data, pinned by `tests/markup-bookmarks.test.js`); the list is `PdfBookmarksPanel.tsx`, a dropdown on desktop and a sheet on phones.

**A bookmark is a view, stored as page fractions:** the centre of the screen (`x`, `y`) and how much of the page it held (`w`, `h`). Never store a zoom level or pixels. Zoom is relative to fit width, which differs per screen, so "400%" means nothing on another device. `zoomForView` picks the largest zoom that still shows the whole saved area on this screen, and that is what keeps a bookmark made on a monitor useful on a phone.

**Landing goes through the pinch commit.** `goToView` sets `pendingCommitRef` and commits a zoom with no gesture in front of it, so the scroll-landing maths exists once. Set the scroll state in the same render (same reason as the pinch).

**Shared, and not undoable.** The `bookmarks` map lives in the version's markup doc beside `pageNames`, and `Y.UndoManager` doesn't track it. Because a delete can't be undone and hits everyone, the panel confirms it. Edits follow markup edit rights (`canMarkup`); anyone who can open the print can use them.

**A rename ends exactly once.** The name box can end by Enter, Escape, blur, or the panel unmounting under it (Back on a phone gives no blur). `finishRename` goes through refs and runs from all four, including the unmount cleanup; don't split it back into per-event handlers, or Enter-then-blur renames twice and Back loses what was typed.

**The PDF's own outline** (`pdfOutline.ts`) is read the first time a panel that shows page names opens (bookmarks, pages, or the markup panel) and kept for that file. It's capped at 500 entries and resolves named and explicit destinations; entries that go nowhere are dropped but their children are kept. `outlineTitlesByPage` turns it into a title per page (the deepest entry wins, so a sheet beats the discipline heading pointing at the same page), and `withOutlineTitles` lays the markup's own `pageNames` over that. Never write an outline title into `pageNames`: a page only carries a markup name while it says something different, which is why the page panel stores nothing when a rename lands back on the PDF's title.

## PDF Markup: Added Pages and Sheet Overlays

The rules live in `markup/markupSheets.ts` and `markup/markupOverlays.ts` (plain data, pinned by `tests/markup-blank-pages*.test.js` and `tests/markup-overlays*.test.js`).

**A markup page number is not a place in reading order.** Blank pages added in the markup get a random number at or above `BLANK_PAGE_MIN` (1,000,000), because markup only records a page number and two devices adding a page offline would otherwise both make "page 13" and merge their sketches onto one sheet. Each blank page records the real page it follows (`after`), and `buildSheets` produces the one list the viewer works from. So: layout, scrolling and the render window use the **index** in `sheets`; anything stored (markup, scales, names, bookmarks, overlays) uses **`sheet.page`**; anything shown to a person uses the **position** (`pageLabelByPage`). Real pages keep their PDF page number as their markup page number, which is what keeps old markup working untouched. Mixing these up looks fine on a document with no added pages and breaks on the first one.

**Overlays are an affine matrix** `[a, b, c, d, e, f]` (canvas order) from the source page's units to the sheet's, in the version's `overlays` map, undoable. Placement and tint are shared; hide and fade are per device in localStorage (`useOverlayView.ts`), the same split as layers. Each overlay is its own pdf.js render through the viewer's queue, redrawn only on a zoom or scale change; moving one is a CSS transform. Export embeds the source page from a fresh load of the original bytes (so it doesn't bring that page's own markup along) with `cm = inverse(sheet viewport) · M · source viewport · translate(box)`. Tint isn't exported: a vector copy can't be recoloured.

**Setting one up is a draft** (`markup/useOverlaySetup.ts`). Picking a page in the Layers tab makes an overlay that only this device holds. `OverlaySetupPanel` fills the tab while it's being lined up and adjusted, and only "Add to layers" writes it to the shared `overlays` map, as one undo step. "Line up and adjust" on an existing overlay works on a copy until "Save". Line-up only ever operates on the draft. Once added, overlays are listed under Base (`SheetOverlayRows`), because they draw beneath all markup. The group follows the sheet on screen. Overlays belong to one sheet; markup layers span the whole document.

**Lining one up** is `markup/useOverlayAlign.ts` (the picking), `OverlayAlignGuide.tsx` (the card over the page) and `OverlayAlignMarks.tsx` (the A/B marks on the sheet). A few things in there are load-bearing:

- **The phone's Layers sheet closes when lining up starts.** Its backdrop covers the page, so it used to take the first tap on the page to mean "close" and the instructions went with it. The guide on the page is the only place the steps live.
- **The drawing tool is put away while lining up** (`useMarkupDrawing` gets `tool: null`). With a pen out, one finger draws instead of scrolling, and a tap would be a stroke rather than a pick.
- **The mouse on the target sheet belongs to the hook, not to grab-to-pan.** The pan handler takes the pointer on press, before it knows whether it's a drag, which showed the grabbing hand on every click. The hook keeps a crosshair, and pans itself only once a press travels past `TAP_SLOP_PX`.
- **A second finger cancels the pick** (`isPrimary`), so a pinch-to-zoom never lands a point.
- **B too close to A is refused on the spot** (`MIN_SPREAD_PX` on screen) instead of producing a meaningless angle after the fourth tap.
- The card reports its own height as `--pdf-guide-room`, and the pages add it to their bottom padding (only the bottom, so pinch maths is untouched). That means nothing on the last sheet can be stuck behind the card.

## Default Note Banners

A note nobody gave a banner shows one anyway (`src/core/noteBannerDefaults.ts`). The pick comes from `guessNoteBannerCategory` (title first, then the first 160 characters of a text note's text), and falls back to the note's type: `notes`, `checklist` or `drawing`. It's **worked out on the fly and never saved**: no write per note, nothing synced, and switching it off (Appearance, this device, local storage only) changes every note at once.

- **A banner doesn't colour its card** unless `useBannerColorsCard()` (`noteBannerCardColors.ts`, Appearance, this device, off by default) says so. Off, `NoteCard` doesn't sample the banner at all: title row (`.headerBannerTitleRowPlain`), body and border are a plain card's, theme or note colour. On, `headerBannerTitleColors` and `derivedBannerCardColors` paint all three. Both switches are `createLocalToggle` (`localToggle.ts`). List rows still read their text colour from the banner, because there it's behind the text.
- Cards, list rows and pickers all go through `useDisplayedNoteBannerFile` / `useChosenNoteBanner`. Don't read `readEffectiveNoteBannerFile` directly for display, or that spot will disagree with the cards.
- **A stored `bannerFile: null` is not a choice.** Every note is created with that key set to null (`noteModel.ts`), while the placeholder cards drawn before a note loads don't carry it. Counting it as "No banner" made each card show a default and then drop it as the note loaded: 143px jumps, caught by `e2e/fresh-install-grid.spec.ts`. Only a real stored file, or this user's own pick (including "No banner"), counts as chosen.
- The guesser is pinned by `tests/note-banner-category-guess.test.js`. Add a case there with any new keyword that could trip up an existing one.
- **A card with no banner** (defaults off, or "No banner" picked) gets `.headerPlain` in `NoteCard.module.css`: the bar fades from the header shade into the card colour, note colour included. Keep anything added there paint-only. The grid measures card heights, and a plain card that grows when its banner state changes moves everything under it.
- **Banner cards get the same fade, always at the top of the card** (his rule): on `.headerBannerTitleRow` when the title is above the banner, on `.headerBannerMedia::after` when it's below, chosen by the header's `data-banner-title`. Both draw from `currentColor` (the row's readable text colour), so there's no per-banner colour table to keep in step.

## PDF Markup: Count Circuits, Phase Colours, Ctrl+Click

**Count circuits** is a `MarkupTool` (`'count'`) that never draws: `drawingTool` is null while it's out, and `markup/useCircuitCount.ts` owns the drag with capture-phase listeners, the same pattern as `useOverlayAlign`. The box and the outline round each label found are plain DOM appended to the page host, never markup and never saved; they go when the card closes. The page's text comes from Find's cache, or `readPdfPageText`, or the OCR layout, in that order.
- `markup/circuitCount.ts` does the reading and grouping and is pure. Labels are matched on the folded page text, with a space put back wherever two text runs only touch in the string: pdf.js joins runs with nothing between them unless it saw a line break, and "+1000" above "PP-101:33" would otherwise read as panel "1000PP-101". Runs that continue each other along the baseline stay joined, because some PDF printers draw a label one letter at a time.
- Neutral sharing: consecutive same-side breakers (n, n+2) are different phases, so up to 3 share on a three-phase panel and 2 on single phase. A multi-pole circuit (`PP-111:32,34`) is listed whole, without a neutral until tapped: the label cannot say whether it is a straight 208/240 V load (none) or a 120/208 V load or split receptacle (one).
- Pinned by `tests/markup-circuit-count.test.js`, with his examples. `e2e/pdf-circuit-count.spec.ts` drags a real box.

**Phase colours** (`markup/circuitColors.ts`): the phase is the breaker number's row, `floor((n - 1) / 2) % 3` (`% 2` single phase). A text or callout committed with a circuit line in it saves `circuitColors: { scheme, phases }` from this device's choice (`commitTextEdit`). The viewer (`boxText` in `MarkupLayer.tsx`) and the export (`drawBoxLine`) both colour from that saved field, never from the device setting, so collaborators and the PDF agree. Older clients ignore the field and show plain text.

**Picking and tables.**
- `useCircuitCount` keeps one session per page: the areas (a box is a four-point polygon, a tapped shape any polygon, tested with `insidePolygon`), and hand overrides per label index. A label is picked if overridden in, else if its middle is inside any area.
- A tap on a label toggles it; a tap elsewhere starts a shape; Shift adds instead of replacing. Replacing gives the result a new `id`, and the card is keyed on it.
- **Phones:**
  - The card's "Add more areas" toggle (`addMode`, reset when the card closes) stands in for Shift.
  - Touch reaches further: `LABEL_REACH_TOUCH_PX` for label taps, `CLOSE_TOUCH_PX` for the tap that closes a shape.
  - A second pointer landing mid-drag drops the half-drawn box, so a pinch never leaves a stray area.
  - The card folds down to its title, and caps at 45vh on a coarse pointer.
- The card turns its groups into one table per panel (`circuitTables`) and calls `onTables`. PdfViewer's `placeCountTables` writes them as text markups with `table: true`, keeping one id per panel per result, so a change edits a table rather than adding one. It skips unchanged tables, so toggles don't spam undo, and never moves one that's been moved.
- `table: true` draws a row per line with the first as the header (`.textTable`, and `drawTextBox` in the export). Both use the geometry in `circuitColors.ts` (`TABLE_ROW_EM`, `countTableSize`).
- A table's rows carry no panel prefix, so `commitTextEdit` keeps a table's saved `circuitColors` instead of re-detecting.
- **Overlays:** `readCountLabels` (PdfViewer) adds each visible overlay's labels, mapped onto the sheet with `applyMatrix(overlay.matrix)` from the overlay page's own units (the holder's `transform-origin` is 0 0). The card's "Count the overlaid sheets too" checkbox (`freemannotes.circuitCountOverlays.v1`, on by default) re-reads the session, and that drops hand picks because they are stored by label index.

**Ctrl+click** (Cmd on a Mac) at the top of `onPointerDown` in `useMarkupDrawing.ts` hit-tests `pickableItems` (every visible layer, not just the active one) and calls `focusLayerOf`. Mouse only. A miss falls through to the tool.

## PDF Markup: Custom Colours and Placing Symbols

**Colours are any `#rrggbb`**, not just the palette (`markup/markupCustomColor.ts`, `isMarkupColor`). The palettes in `markupTypes.ts` are what the swatches offer; nothing else should treat them as an allow-list. The saved prefs and the "layer becomes active, so the pen switches to its colour" path both used to, and quietly reset custom colours to red. `CustomColorSwatch` is the one custom slot per row: it remembers the last custom colour per row on this device (`freemannotes.markupCustomColors.v1`), and applies the picker's colour on the native `change` event, not React's `onChange` (`input`). Otherwise every drag inside the picker is a shared edit and an undo step.

**Placing symbols** is `markup/useSymbolPlacement.ts`. It holds:
- the next symbol's rotation;
- the preview under the mouse, a second draft store drawn at half opacity and built by the same `newSymbol` the click uses, so they can't disagree;
- the Space handling.

Space is already the hold-to-pan key in markup mode (`spaceHeldRef`), so **a Space press is a turn only if no pointer went down while it was held**, decided on keyup. That keyup calls `preventDefault`, because a toolbar button that still has focus would otherwise be clicked by the same Space. With the select tool, the tap turns whatever is mid-drag through `rotateDragRef`, which the drawing hook fills in, or else the selection (`markupTurn.ts`). Phones get the toolbar's Turn button instead. Press-and-hold-to-place was ruled out, because it fights one-finger scrolling.

## Your Own Theme

Appearance › Theme › Your theme (`src/core/customTheme.ts`, `Preferences/CustomThemeEditor.tsx`). Someone picks four colours (background, cards, text, accent) and the other nine of a theme's 13 are worked out the way the built-in themes are built. "Show every colour" lets each of the nine be set too, and changing one of the four works the nine out again. The rules:

- **It's kept on this device only** (`freemannotes.customTheme.v1`), for any account on it. The server stores each device's theme choice by name, so it can say `custom` to a device that has no colours (cleared browser data). `getTheme`, `isLightTheme` and the stored-theme readers fall back to a built-in theme then, never a half-coloured page. **Check a theme id from anywhere else with `isUsableThemeId`, not `THEMES.some`**: the old check threw "Your theme" away, and the server's previous theme came back on the next sign-in.
- **Only `#rrggbb` reaches a CSS variable.** A stored set with one bad or missing colour is ignored whole.
- **The whole app previews the colours while they're picked**, through the same `applyThemeDefinition` as any theme (`previewCustomTheme`), at most once a frame, since a picker reports every step of a drag. Moving to another family, or closing the window any way, puts the real theme back if it wasn't saved. Save asks the browser, and says so if it refused (a private window, full storage).
- Every built-in theme sets the same 13 variables, so switching back after a preview leaves nothing behind. A theme added with fewer would break that.

Covered by `tests/custom-theme.test.js`. The theme lists themselves run lightest first in every family (`sortThemesLightestFirst`, `tests/theme-order.test.js`).

## PDF Viewer: Drawing Pages

`pdfPageRenderer.ts` gives each viewer one render queue and one keeper, shared by its pages. Pinned by `tests/pdf-page-renderer.test.js`.

**Pages never call `page.render()` straight away.** They `schedule` a job, and the queue runs one at a time, most on screen first. A running render is paused, not cancelled, through pdf.js's `RenderTask.onContinue`: the queue holds on to the continue callback and calls it when the render's turn comes back. Every render task a job starts must go through `attach`, or the queue can't pause it. Only a better *tier* interrupts (on-screen page, then on-screen sharp redraw, then off screen) so two visible pages don't trade places every slice. The queue starts work in a microtask, because pages schedule one by one from their effects and starting the first would favour document order over the screen.

**The queue is held while a zoom gesture moves** (`beginZoomGesture`) and released at the top of the zoom-commit layout effect, before any early return, whenever no gesture is active. If you add a new way to begin a gesture, it has to end in a commit.

**Leaving the render window keeps the canvas** (`renderer.keep`) instead of releasing it, and the page's markup layers stay mounted while it does (`showContent`). The keeper lets go of the page left longest ago once over its pixel budget. A page coming back checks `drawnForRef` (document, width, redraw and context-lost tokens) and skips the render when nothing changed. `page.cleanup()` still runs on leaving the window: the kept picture doesn't need the parsed instructions, and on a heavy plan those are far bigger than the picture.

**Budgets:** the per-canvas cap is pdf.js's own phone figure (5,242,880 px) on iPhones and 8 MP elsewhere.

**Measured page budget:** a whole-page canvas is also sized to what this device draws in about a second (`pageCanvasPixels`), learned from real renders. Only active drawing time counts: the clock stops while a render is paused. Only renders pdf.js finished count, so `attach(task, pixels)` must get the canvas size. The floor is 2 MP and the ceiling is the cap above. A page drawn under its wanted size sets `drawnSoft`, which turns on the sharp on-screen redraw. Samples go to the debug log as `pdf-draw`. Pinned by `tests/pdf-render-budget.test.js`.
 Kept pages may use 12 / 24 / 48 MP (iPhone / other touch / desktop). The iPhone numbers stay low because WebKit caps total canvas memory and a canvas it refuses comes out white.

**The sharp redraw only redraws when the screen has left what it already covers** (`regionCovers`). It's drawn with a margin, so small pans shouldn't cost a full page of drawing.

**Scroll state only changes when the visible pages or the page counter do** (`visiblePagesAt` in `handleScroll`), so a pan doesn't re-render the viewer every frame. If you add something that needs the exact scroll position on every frame, read the scroller directly rather than widening that state.

## Photos as Documents

A photo becomes a real `NoteDocument` rather than a new kind of attachment: `buildScanPdf` embeds it in a single-page PDF, which then inherits markup, versions, page naming, export and offline sync for free. `ScanModal`'s `mode` prop is the whole difference — `'photo'` skips edge detection and the crop step, uses the full frame, and starts in colour instead of black and white, which is right for paper and ruinous for a photo of a site. It also drops `capture="environment"` from the file input, because that attribute forces the camera and hides the gallery on Android, and "one I took earlier" is the entire point.

Previews fit their stage in both axes (`object-fit: contain` against a viewport-unit `max-height`), following `.cameraVideo`. Two things to know if you lay out anything else in that modal: a percentage `max-height` resolves to nothing there because `.dialog` is `max-height`, not `height`, so a tall photo will grow until it shoves the controls aside; and a flex item's `min-width` defaults to its intrinsic width, so `max-width: 100%` alone will not make a wide photo shrink.

## Share Links

**The server is the record of which links exist.** It briefly wasn't: the only list was a
localStorage cache, which is per-device by construction, so a link created on one device was
invisible on every other and could not be revoked from anywhere. `GET /api/share-links` lists a
note's live links for the calling user; `DELETE /api/share-links/:id` revokes one. Scoped to the
caller's own links on purpose — someone else's link to the same note is not yours to manage, even
if you can both open the note.

**Creating reuses a live link** for the same (creator, entity, permission) rather than minting
another. Without that, a second device — or a cleared cache — silently produced a second valid
token, and notes accumulated links nobody could enumerate or cancel.

**Revocation is a soft `revokedAt`, not a delete**, so an accepted share keeps its provenance.
`readShareMetadata` already refuses a revoked token, so revoking kills lookup and acceptance
together.

**Offline, the list falls back to the device cache** rather than returning empty. An empty list is
a confident lie when the real answer is "I couldn't ask" — the same mistake the shared-note
placement reconciliation had to be taught not to make. Cached entries are flagged `fromCache`,
have no server id, and must not offer Revoke.

**Both ways of accepting a note share one placement implementation.** `normalizePlacementTarget`
and `resolveTargetWorkspaceId` live in `server/systemWorkspaces.js` and are imported by both
`shareRouter` (link accept) and `noteShareRouter` (invitation accept). They used to differ — the
link accept hardcoded Shared With Me and never offered a choice — and two copies of one rule is
how the Enter-versus-click mention bug happened. Don't reintroduce a local copy.

**A link accept reads the token first and accepts second.** It used to do both in one
`Promise.all` when the route opened, which is why there was no opportunity to ask where the note
should go: access was already granted before any interface existed. Workspace shares still accept
immediately, because membership has nothing to choose between.

**Testing acceptance needs a workspace the recipient doesn't belong to.** `acceptNoteShare`
short-circuits to `already-has-access` when the recipient is a member of the note's workspace,
which is correct and silently makes any placement assertion meaningless. Assert
`status === 'accepted'`, not just a 200 — "already has access" is also a 200.

## The Archive

`metadata.archived` lives in the note's own document, like `trashed`, so everybody holding that
document holds the flag. Who it counts for is a separate question, and `src/core/noteArchive.ts` is
the one place that answers it:

- **In a workspace**, archiving is for everyone in it, the same as Trash.
- **A note shared WITH you** (`shared-placement:` id) is never archived in your grid, whatever its
  owner did, and never offers to be. It's their document. Them tidying up shouldn't make it vanish
  from yours.

So don't read `note.archived` straight into a filter. Use `isArchivedHere(noteId, archived)`.

The views live in `getVisibleNotes`: a note is in exactly one of the grid, the Archive and the Trash,
and `setNoteArchived` / `setNoteTrashed` each clear the other's flag. A card held on the grid because
somebody else trashed it (`keepNoteIds`) is held on the grid only, never in the Archive.

## Select Mode and Batch Actions

`src/core/noteSelection.ts` owns select mode: the ticked ids, the quick picks (All / None / Invert,
which only ever touch what the grid reports as visible), and a history entry (`__noteSelection`,
listed in `isMobileDismissLayerHistoryState`) so phone Back leaves select mode instead of the view.
Started from a card's ⋯ menu it *replaces* the menu's entry, the same trick the menu's modals use.
It ends by itself when the view, view mode or workspace changes.

While it's on, every card and list row gets a `NotePickOverlay` on top that takes every tap. Don't
teach each control on a card to stand down instead; one layer is the whole trick. Dragging is off
(`selectionActiveRef` in `canStartDrag`, and `canDrag` for list rows).

`src/core/noteBatchActions.ts` runs the actions. Each note still goes through App's one-note path
(`onDeleteSelectedNote` with `sharesHandled`, `manager.setNoteArchived`, `manager.restoreNote`, the
permanent delete that Empty trash uses), so the side effects stay in one place. What the batch adds
is **one** question for the whole pile, and only when it's warranted: shares end, notes shared with
you get left, or nothing can be undone. Shares are revoked *before* their notes are trashed, as in
the one-note path; a note whose revoke fails is left alone and counted in the message.

Every write is local, so cards go at once. Each changed note then needs its own socket to tell the
server (there's no bulk push route), and the handshake path runs at about 7 a second through
Cloudflare: a thousand notes take a couple of minutes to finish syncing in the background. Nothing
waits on that, and an unsent change is remembered across restarts (`roomOfflineEditMarkers`). If it
ever proves too slow, the fix is a server-side batch route, not a bigger client batch.

**The share check before a trash reads the device's cache** (`src/core/trashShareGate.ts`). It used
to await `getNoteShareCollaborators` before writing anything, which was the seconds between "Move to
trash" and the card going. The grid refreshes every visible note's collaborator list into IndexedDB
anyway; the server is only asked about a note with no cached list.

## Switching Workspaces One-Handed

Three pieces make switching a one-thumb job on a phone. Each has a trap.

**The + button's workspace row** (`MobileFab.tsx`). A pill switches workspace and leaves the menu open
for the note type.
- **The row runs edge to edge, underneath the button,** and a mask fades pills out as they're
  scrolled toward it. With the row starting beside the button instead, pills were clipped in a
  straight line there, which looked like a square box around a round button.
- **Beside the button, or a line of its own.** The button can be dragged anywhere. With less than
  `ROW_BESIDE_MIN_ROOM_PX` (about two and a half pills) beside it, the row moves onto a full-width
  line just above the button, or below it when the menu opens downward.
- **The note types are moved by measurement, not arithmetic.** The stack sits at
  `--mobile-fab-stack-offset` (default 72px), and MobileFab measures the row and its caption
  against the stack and raises the offset only as far as needed. What collides depends on the
  button's position, the language and the caption's length, so a fixed number would be wrong
  somewhere.
- **It calls `activateWorkspaceFromSidebar(id, { keepOverlays: true })`.** Without that flag the
  switch calls `closeMobileSidebar`, which steps back through history whether or not the sidebar is
  open. That pops the menu's own history entry and shuts the menu.
- **The row only offers workspaces you can create in.** The + button hides in Shared With Me and for
  viewers (`showMobileFab`), so switching there from it would make the menu vanish.
- **A workspace with no render snapshot yet closes the menu on purpose.** That switch shows the
  splash, which sits above everything.
- **The row scrolls sideways, so taps go through `onTouchEnd` with `preventDefault`.** This is the
  same fix as the media sheet ("Media Sheet: Controls Must Not Depend on click" in CLAUDE.md): Chrome
  holds back the click for a tap in a sideways scroller.
- **App's touchmove blocker for the open menu allows `.mobile-fab-workspaces`.** Without it the row
  can't scroll.
- **Its order is frozen while it's open,** so nothing moves under your finger.

**The bottom-up phone sidebar.** App adds `.is-bottom-up` to `.app-sidebar` on a phone, except in
Bubble view, and the whole layout is CSS in `layout.css`:
- **The drawer is `column-reverse`,** so the list sits at the bottom when it fits and starts scrolled
  to the bottom when it doesn't.
- **Each row's wrapper is `column-reverse`,** so a group's contents open above it.
- **`order` on `[data-sidebar-entry]` sets the reach order.** The row markup and its logic are shared
  with desktop.
- **A new sidebar entry needs an `order` value there,** or it sorts to the very top.
- **The divider above the workspace rows** is the only markup that exists just for this layout
  (`data-sidebar-slot`). Recent-workspace rows were tried there and removed again, since the + row
  already does that job.
- **Images, Documents and Trash are icon shortcuts.** They are the only sidebar rows that show their
  `.sidebar-icon` on a phone; every other row hides it.

**Recency** (`src/core/workspaceRecency.ts`) is per device:
`freemannotes.workspaceRecency.v1:<userId>::<deviceId>`. App records it in an effect on
`authWorkspaceId`, so every way of switching counts, not just the quick ones.

**Why switching is instant: the background preload writes render snapshots.**
- **The splash test.** A workspace switch skips the splash when, and only when,
  `hasWorkspaceRenderSnapshot(target)` is true.
- **What used to happen.** Only NoteGrid wrote snapshots, for the workspace on screen. So a workspace
  this device had never drawn showed the splash even though `backgroundPreloadAllWorkspaces` had
  long since put its notes in IndexedDB.
- **What happens now.** `preloadWorkspaceFromServer` hands its synced docs to an `onSynced` callback
  before destroying them, and App builds a snapshot with `buildPreloadedWorkspaceSnapshot` for any
  workspace that has none.
- **When the callback runs.** Only when the registry itself synced. A timed-out registry reads as
  empty, and an empty snapshot would promise "no notes" for a workspace that has plenty.
- **What the snapshot leaves out.** Notes shared with you, whose labels live on the server placement
  and would be cached as empty, and docs that never synced. `selectPreloadSnapshotNoteIds` in
  `noteRenderable.ts` decides this; that module also holds `hasRenderableNoteContent`, which NoteGrid
  now imports, so both sides agree on what a real note is.
- **A switch no longer ends the preload for the session.** It cancels it, and the preload resumes 5 s
  later with `{ resume: true }`, skipping workspaces it already finished this session. A workspace
  only counts as finished once it has its snapshot.

## Opening a Note: the Card-to-Editor Grow

`src/components/Motion/noteEditorMorph.ts` grows a card into the editor and shrinks it back. Read
its header before changing it. The rules that matter:

- **The editor never animates.** A viewport-sized surface div, animated with `clip-path: inset()`
  from the card's rect to the panel's, does the moving. The editor hides until the surface lands,
  then fades in. Don't make the open wait on the editor, and don't keep an editor mounted after
  close for an exit animation.
- **The open starts at the selection,** from an App layout effect (`noteMorphSelectionChanged`),
  because App loads the open note's document asynchronously and the editor mounts a frame or more
  later. While the open plays, App's loading placeholder is see-through. When the editor mounts it
  claims the open and the surface re-aims at the real panel.
- **The close starts from the editor's unmount,** so every way of closing gets it, Back included.
  The cleanup waits a microtask and checks whether the panel is still on the page. If it is, that
  was React StrictMode's rehearsal or the same editor switching notes, not a close.
- **Cards are found by `[data-note-id]` / `[data-note-card]`.** A note opened from anywhere else
  grows from the centre. An editor that doesn't take part (drawings) must call `useDismissNoteMorph`,
  or a surface could be left on screen.

### Closing a note: Cancel and Done

Every editor closes the same way, in words, never icons (a ✕ and a floppy disk until 2026-12-14).
Add a new editor and it follows these rules:

- **A new note** shows **Cancel**, which throws it away (`finalizePendingNewNote(…, 'cancel')`), and
  **Done** only once it has something App would keep. In NoteEditor that's `canSavePendingNew`; in
  the drawing editor it's a title or anything drawn, App's own keep-or-drop rule.
- **An open note** saves as you go, so it only shows **Done**. No Save button, ever.
- **Where:** on a phone, bottom right in the dock (a drawing's go top right in its header, because
  its bottom edge is the tool bar). On a desktop, at the right of the title row.
- **One set of styles:** `.editorActions` / `.editorActionButton` / `.editorActionButtonPrimary` in
  `Editors.module.css`, used by NoteEditor (`renderEditorActions`) and DrawingEditor alike. Done
  is the filled one.
- The e2e suite finds them as `[class*="editorActions"] button`: `.first()` is Cancel on a new note,
  `.last()` is always Done. Their words are translated, so tests don't key on them.
- A 360px phone only just fits five dock buttons plus Cancel and Done. The narrow-phone block at the
  end of `Editors.module.css` tightens the spacing. Adding a sixth dock button needs a re-measure.

## Notifications, the Inbox and the Bell

There are three places a user can be told something, and each one has exactly one job. An event that lands in two of them reads as duplicate notifications, which is the bug this split exists to prevent.

| Surface | Holds | Badge means | Empties when |
|---|---|---|---|
| **Notification bell** (`ShareNotificationsModal`) | only things you owe an answer to: pending note-share and workspace invitations, fired reminders, app-update prompts | you owe someone an answer | you answer |
| **Inbox** (`InboxView`) | the durable log of everything that already happened | something happened | only when the user clears it |
| **Push** | addressed to you and worth interrupting for: mentions, shares | — | — |

Rules that follow from that, all load-bearing:

- The bell's badge (`totalNotificationCount`) and the inbox's badge (`inboxBadgeCount`) are separate numbers with separate colours, and neither includes the other. Folding them together is what made one @mention show up as two notifications in the same panel.
- The bell lists **pending** invitations only. Accepting or declining happens there, never on an inbox card.
- **Nothing is ever removed from the inbox automatically** — not on accept, not on revoke, not when the note is permanently deleted (the card renders as unavailable instead), and not when the author deletes the @mention chip. Only the user's own archive/clear removes a card. If you find yourself writing `archived: true` outside `/api/inbox/archive`, `/api/inbox/archive-all` or the Preferences dev tools, you are probably about to delete someone's notification for them.
- An acceptance never sends a push. It's expected news; the inbox badge is the right volume.
- Mentioning yourself creates an inbox card but sends no push.

**`ActivityTarget.visible`** is how a pending invitation stays out of the inbox without losing the row. An `@mention` that has to create an invitation to grant access writes its `Activity` immediately — that's the only moment the ProseMirror `nodeId` for "scroll to the chip" is known — but the target row is created `visible: false`. `revealInvitationActivity()` (`server/activityEmitter.js`) flips it true on accept, and *that revealed card is the recipient's card*; they get no separate "you accepted" entry. A decline leaves it hidden forever and emits `note_share_declined` instead, because un-hiding "Alice mentioned you" with a link into a note you just refused is worse than showing nothing.

`GET /api/inbox`, `/api/inbox/count` and `/api/inbox/archive-all` must all filter on `visible: true` identically, or the badge promises unread items the list then refuses to show.

**Opening an inbox card is local-first, and must stay that way.** The note is already on the device; the only thing the server can add is "actually, it's gone", which is rare. So `onOpenNote` calls `openNoteEditor` from the local Yjs doc straight away and verifies behind it — if the check comes back 404 or trashed, the editor closes itself with a toast and the note id joins `unavailableNoteIds` so the card stops offering to open. Do not reintroduce an `await` in front of the open: it used to await an access-check first, and on a slow mobile link that was ten seconds of a card that looked broken. Two traps if you touch this path: `getDocWithSync` already returns on IndexedDB hydration rather than waiting for the socket, so awaiting it buys nothing (the editor's own load effect calls it anyway); and every outbound request here goes through `fetchWithTimeout`, because the original was a bare `fetch` with no deadline and a stalled request held the open hostage indefinitely. The one branch that still waits on purpose is a cross-workspace note reached by *membership* — the workspace switch has to land before the room is opened, or the Yjs WS handler rejects the namespace.

**Access-change events** (`note_share_declined`, `note_share_revoked`, `note_share_left`) are one `Activity` row with two targets. The wording is written per viewer from `actor.id === authUserId` ("You left" vs "Bob left"), and whether the card opens the note is decided per viewer in `isActivityOpenable()` — the person who lost access has nothing to open, the owner still does, and one server-side deep link can't express both. The actor's own copy is created pre-read via `readUserIds`.

Workspace admins are **not** notified about @mentions of existing members; a mention is addressed to a person, not broadcast to a workspace. Granting a non-member access to workspace content is a genuine access-control event and an admin may reasonably want to see it, but that belongs in a workspace audit view, not a personal inbox. Neither is built — don't bolt either onto the inbox.

**Answering an invitation must never be blocked by the network.** `navigator.onLine` only tells you an interface is up, so a throttled or half-dead connection takes the online path, times out, and would otherwise throw a raw `AbortError` at someone who just tapped Accept. Accept and decline catch anything `isNetworkUnavailableError()` recognises — timeouts, fetch-layer failures, 5xx — and put the action in the same localStorage queue a deliberate offline accept uses, telling the user the note will appear once they reconnect. The endpoints upsert, so an action that actually reached the server before the client gave up replays harmlessly. Reads get an 8s deadline (`NOTE_SHARE_FETCH_TIMEOUT_MS`); user-initiated mutations get 45s (`NOTE_SHARE_MUTATION_TIMEOUT_MS`), because a slow link that would have succeeded shouldn't be treated as a failure.

`flushPendingNoteShareActions()` stops on a network error (keeping order) but **drops** an action the server rejects outright — a revoked or already-answered invitation throws forever, and one of those used to abort the loop on every future flush, freezing every accept queued behind it.

**Known duplication, deliberate:** fired reminders appear in both the bell and the inbox's Reminders tab (both read `fetchFiredReminders()`). This is accepted, not an oversight.

---

### Push goes by the address, not the platform

A device registers either a Web Push endpoint or a Firebase token, and `server/pushChannel.js` picks the
road from that. It used to go by platform, so every iPhone was sent down the Firebase one, which needs a
native app and a paid Apple account, and none of them could register. An iPhone with the app on its home
screen (iOS 16.4 or newer) has an ordinary endpoint at `web.push.apple.com` and uses the same VAPID keys as
everything else. So never branch on `platform === 'IOS'` to decide how to send.

`platform` still picks which of the `*_NOTIFICATION_MODE` settings applies. In a plain Safari tab Apple
doesn't offer push at all, so Preferences shows the Add to Home Screen steps there instead of a button.

## Drawings

A drawing note is the PDF markup engine on blank pages, with no PDF anywhere (Excalidraw was
retired in 2026-12; the plan and its decisions live in the gitignored `drawings-on-markup-plan.md`).

- **Where the data lives:** in the note's own Yjs doc (`<workspaceId>:<noteId>`), under the same map
  names a document version's markup room uses (`markups`, `blankPages`, `layers`, `bookmarks`,
  `pageNames`…). `useDocMarkup(doc)` in `markup/markupStore.ts` binds the store onto it, so sharing,
  trash, moves, IndexedDB and offline-edit flags all work unchanged. No new rooms, endpoints or timers.
- **The first page is implied.** A doc with no `blankPages` shows `DRAWING_FIRST_PAGE`
  (`markup/drawingPages.ts`), and it's only stored alongside the second page. Writing it on open
  would be a change on every open, viewers included.
- **Page order** is `createdAt` alone, since every drawing page is "after 0". A page added in the
  middle takes the halfway point between its neighbours (`drawingPageInsert`).
- **The editor** is `Editors/DrawingEditor.tsx` (title and note actions) round
  `Editors/drawing/DrawingCanvas.tsx`, which wires the pieces PdfViewer.tsx was carved into
  (`sheet/SheetPage`, `sheet/useSheetViewport`, `sheet/useSheetBookmarks`, `markup/useMarkupEditing`,
  `markup/markupKeyboard`, `markup/markupStyleControls`). It never loads pdf.js. A change to one of
  those pieces lands in both the document viewer and drawings, so run the PDF journeys and
  `e2e/drawing-editor.spec.ts`.
- **Card thumbnails** are `markup/drawingThumbnailSvg.tsx` (loaded lazily): the first page's markup
  drawn with the page's own `MarkupShape`, cropped, rasterised to a PNG of at most 720 px. The
  thumbnail store is v2; v1 (Excalidraw pictures) is deleted on first open.
- **Export:** a single drawing exports as a PDF (`markup/exportDrawingPdf.ts`, an empty PDF handed
  to the document markup writer with every page as a blank page). The workspace export is text
  files, so a drawing goes in there as its markup JSON.
- **Old Excalidraw scenes** (`elements`, `assets`) are emptied the first time an editor opens the
  note. Nothing reads them.
- **Simple and Advanced** (`Editors/drawing/drawingMode.ts`, the header switch in DrawingEditor).
  The mode only changes which tools are offered (`SIMPLE_TOOLS` / `ADVANCED_TOOLS` and their keys
  in DrawingCanvas), never what's drawn, and it's remembered per drawing on the device. Advanced
  reuses PDF markup's own pieces rather than new UI: the symbol pop-up, `MarkupLayersPanel` (the
  markup panel's frame with only the Layers tab) around `MarkupLayersTab` with
  `tradeSets={false}`, measuring and scale through `markup/useMarkupMeasure.tsx` (shared with
  PdfViewer), and graph paper in the page panel's add menu. Going back to Simple swaps a tool it
  doesn't offer for the pen and closes Layers. Advanced also puts a Layers button in the header,
  which reaches the canvas through `DrawingCanvas`'s `controlsRef`.
- **Phone Back and the drawing's sheets** (`Editors/drawing/useSheetBackEntry.ts`). While Layers,
  the page list or bookmarks is up on a phone, it has a history entry of its own, so Back closes the
  sheet and not the drawing. The entry reuses the media sheet's `__noteEditorMediaDock` key, because
  App already treats that key as "still in the editor" and App isn't getting new keys mid-carve.
  The trap: **Done or Cancel with a sheet up.** With the sheet's entry on top, App can't step back
  over the drawing's own entry, so it closes the drawing directly; the sheet's clean-up Back then
  lands on the drawing's entry and App opens the drawing again. So Done and Cancel go through
  `beforeLeave`, which closes the sheet, takes its entry off, and closes the drawing when that
  popstate actually lands (an event, not a timer). Anything new that closes the drawing from inside
  the editor needs the same.

  **The note editor's attachments sheet has the same trap, with one twist**, and went without the
  fix until 2026-12-22 (open a note, swipe the sheet up, Done, Back: the note reopened). There the
  sheet's clean-up Back doesn't reopen the note straight away, because the editor's unmount cancels
  it; so the grid shows, both entries stay in history, and the *next* Back lands on the editor's
  entry instead. Done and Cancel now go through `leaveAfterMediaSheet` in `NoteEditor.tsx`, the
  same shape as `beforeLeave`. Anything new that closes a note from inside its editor while the
  sheet can be up should go through it too.
- **Schematic symbols** (`markup/schematicSymbols.ts`, labels in `markup/symbolLabels.ts`). A
  plain data file in the same little shape language as the rest of the library, imported into
  `SYMBOLS`; it imports only *types* from markupSymbols.tsx, so there's no runtime cycle. House
  style: every box is 100 wide at 4 units of line, a two-terminal symbol is 100 × 60 with its
  terminals at (0, 30) and (100, 30). Placing one uses the newest schematic symbol's *scale*
  (`w / definition.w`), not its bigger side like other symbols, so a tall 3-pole breaker comes out
  at the same scale as the contact beside it and leads stay level. Three new optional definition
  fields: `terminals` (box units, shown while selected, wires attach there in release 4),
  `labelPrefix` (numbered through the whole markup, highest + 1, never a gap-filler) and
  `labelGroup` / `labelFrom` (a contact takes the label of the newest symbol in its coil's group).
  A part marked `body` is painted with the markup's `fill`, which makes that symbol fillable
  (`isFillableMarkup`): the pilot lamp's lens. The label is drawn outside the symbol's turn so it
  always reads left to right (above when flat, beside when standing; `symbolLabelPlacement` is
  the one position for page, thumbnail and PDF). Text inside a symbol stays ASCII or Latin-1, or
  the PDF export's standard fonts can't draw it. Ids are stored in markup: never rename one.
- **Page sizes** (Advanced only; `markup/pageSizes.ts`, `Editors/drawing/DrawingPageSize.tsx`).
  Every `BlankPage` already carried its own `width`/`height` in points, so a size is just new numbers
  on that one entry (`resizeBlankPageIn` in `markupSheets.ts`, run by the store's
  `resizeBlankPage`). Markup is in page units from the top-left corner, so nothing drawn moves; the
  control asks first when `drawingFallsOffPage` says part of it would end up past the new right or
  bottom edge. Resizing the implied first page stores it (`impliedPagesToStore`), in the same
  transaction, so one Undo takes both back. The block sits in the Pages panel through its
  `currentPageControls` slot; PdfViewer doesn't pass one, so a PDF's own blank pages keep the size
  of the page they were added next to. Two things to know: the viewer lays every page out at the
  same width, so a Tabloid page next to a Letter one looks the same width on screen (and its pen
  lines look thinner, since they're the same number of points on a bigger sheet); and a size off
  the list (another tool's blank page) shows as Custom and is left alone until you pick one.

### What drawings added to the shared markup engine

All of these reach PDF markup too, since it's the same engine. Older apps ignore the new fields rather
than dropping the markup, with the one exception noted under rotation.

- **Fill** (`BoxMarkup.fill`, read through `markupFill()`): rectangles and ellipses only. A filled
  box is solid for picking and erasing; the PDF export draws the fill under the outline.
- **Stacking order** (`order`, sorted by `compareMarkupStack`, falling back to `createdAt`): Bring to
  front / Send to back. **Anything that draws markup must sort with `compareMarkupStack`** (the
  store, the thumbnail and the PDF export do). A pasted copy drops its `order` and lands on top.
- **Free rotation** (`rotation`, degrees clockwise, read through `markupRotation()`): rectangles,
  ellipses, text and symbols (`isRotatable`). The stored box stays the **upright** one and turns
  about its centre at draw time, the same model symbols always used. Everything that touches the box
  reads it turned: picking goes through `toBoxFrame`, handles through `fromBoxFrame`, the page box
  (`markupBounds`) is round the turned corners, and resizing keeps the opposite corner fixed on the
  page (`resizeBoxFromAnchor`). Two traps:
  - **Text is HTML**, so its turn is a CSS transform with an explicit `transform-origin` at the
    centre of the **stored** box, not the laid-out one: a browser's line heights differ a little from
    the stored `h`, and the turn has to pivot where the handles and the PDF do. Typing grows it
    downwards from its top-left corner, so saving a re-measured height goes through
    `withHeightKeepingTopLeft`, or the box jumps sideways the moment typing stops.
  - **Symbols:** apps from before free rotation only accept 0/90/180/270 and leave out a symbol at
    any other angle until they update.

- **Line styles** (`dash?: 'dashed' | 'dotted'` on ink, line, arrow, rect and ellipse; read through
  `markupDash()`, which also says no for the highlighter). Like `layerId` it is deliberately not
  checked by `isMarkup`: an unknown value reads as solid instead of dropping the markup.
  `lineDashArray(style, width)` is the one pattern the page, the thumbnail, the tool bar's icons
  and the PDF export all use; round caps make the zero-length "dots" of dotted. The choice is
  `lineDash` in the prefs, offered by `isDashableTool`.
- **Shapes** (the `'shape'` tool, `X`; which shape is `prefs.shapeKind`). None of them is a new
  kind, on purpose, so an app from before shapes still draws something:
  - **Triangle and diamond** are a `rect` with `shape: 'triangle' | 'diamond'` (read through
    `markupBoxShape()`). They keep everything a box has (fill, rotation, dash, corner handles), and
    an older app draws the rectangle. Their outline is `boxShapePoints()` inside the unturned box,
    and hit testing, `pickMarkup`'s inside test and `pickFillTarget` all use that outline, not the box.
  - **Rounded corners** are `rounded: true` on a plain `rect` (`markupRounded()`, `isRoundable()`;
    prefs `rectRounded`), radius a fifth of the shorter side (`roundedCornerRadius`). Hit testing
    stays on the square: the corner is a few units in, inside an eraser's reach.
  - `boxShapePath()` is the one outline for triangles, diamonds and rounded corners, used by the
    page (`MarkupShape`, so the thumbnail too) and the PDF export. Null means "plain rectangle".
  - **Polygon and polyline** are `ink` with `straight: true` (and `closed: true` for a polygon,
    which also makes it fillable through `markupFill`). `inkMarkupPath()` draws straight ink point
    to point and freehand ink smoothed; an older app draws a polygon as a smoothed open stroke. They
    go down a tap per point through the same `poly` machinery as a measured path or area
    (`PolyTool` in `useMarkupDrawing.ts`; polygon closes on the first point like an area), and the
    point count reaches the tool bar through `useMarkupMeasure`'s `polyPoints`. Selected, straight
    ink gets a handle per corner (`vertexHandles`/`moveVertex`, shared with measurements) instead of
    freehand ink's stretch-by-corners. On touch, the scroller's `data-markup-tool` becomes
    `shapePoints` for these two so one finger still scrolls (`PdfViewer.module.css`).
  - **Type guards narrow to an intersection** (`isStraightInk(m): m is InkMarkup & { straight: true }`).
    A bare `m is InkMarkup` makes TypeScript drop every pen stroke from the `else` branch.
- **Hidden-layer notices** (`hiddenLayerNotices.ts`, `useHiddenLayerNotices.ts`,
  `HiddenLayerBanner.tsx`, styles in `HiddenLayers.module.css`). Layer visibility is per device, so
  a collaborator's work on a layer you've hidden is invisible to you. The banner says so. How it
  knows, all of it carried in the data rather than guessed from timing:
  - **Who:** every markup carries `editedBy` (`MarkupAuthor`), stamped by the store on every save
    (`add`, `addMany`, `moveToLayer`) from the `editorRef` option the viewer passes to
    `usePdfMarkup` / `useDocMarkup`. Not checked by `isMarkup`; read it through `markupEditor()`.
    Missing or mangled reads as "Someone". Your own `editedBy.id` (another device of yours) never
    raises a notice.
  - **From someone else:** `markup.subscribeRemoteChanges` fires only for transactions whose origin
    is a `WebsocketProvider` (the PDF's markup room, or DocumentManager's provider for a drawing's
    note). Local saves (`LOCAL_ORIGIN`), undo (the UndoManager) and IndexedDB loading never count.
    Deletions don't either. `live` is the provider's `synced` at that moment: y-websocket sets it
    only after applying the first sync's reply, so the catch-up on open reads `false` ("drew on").
  - **Which layer:** the listener gets the doc's layer ids at the moment the change landed, so a
    stroke on a layer that came in with the same update finds its layer instead of reading as base.
    "Hidden" is this device's last render (`hiddenLayerIds`), so a layer it hasn't rendered yet
    is never hidden (new layers come in showing).
  - **Faded counts too:** a layer on the page at `FADED_NOTICE_OPACITY` (0.3) or less is in
    `fadedLayerIds` and gets a `reason: 'faded'` notice ("which you've faded to 20%", button
    "<layer> to full"). Hidden wins when a layer is both. The chip counts hidden layers only. The
    banner's button sets the fade to 1 whenever the layer is at or below the line, so showing a
    hidden-and-faint layer doesn't leave it a ghost.
  - Once per layer per visit (`visitKey`, one set for both reasons), oldest first, and never
    changes a layer by itself. `show` goes through `useMarkupLayers.show`, which ends solo like
    any eye. The tool bar's layer chip gets
    `hiddenCount` and `pulse` (the head notice's `seq`). If the chip is outside its scrolling
    options row when a pulse arrives, the row's edge on that side pulses instead
    (`data-layer-edge-pulse`). Testing the live path needs two people, or a Node y-websocket client
    in the room acting as one; a real second account isn't made by the e2e journeys.

- **Wires** (`wires.ts`, the `'wire'` tool, `J`). Not a new kind: a wire is straight `ink`
  (`straight: true`) with a `wire: WireInfo` field, so an app from before wires draws a polyline.
  Read it through `wireInfo()` / `isWire()`; `isMarkup` doesn't check the field.
  - **Anchors:** `from` / `to` are `{ id, terminal }` (an index into `symbolTerminals()`: a schematic
    symbol's `terminals`, else the middle of each side) or `{ id, along }` (a tee, 0 to 1 along
    another wire). `route` is `'h'` / `'v'` (square, first run that way, one bend) or `'straight'`.
    The points are always what's drawn; the anchors are what's followed.
  - **Following:** `followWires(changedIds, items, now)` routes again every wire attached, directly
    or through tees, to what changed (and the changed wires themselves). The store runs it inside
    the same transaction as `add`, `addMany`, `removeMany` and `deleteLayer`
    (`followAttachedWires`), so a moved symbol and its wires are one Undo and one update for
    collaborators. Each wire is visited at most three times, so wires teed onto each other can't loop.
  - **Loose ends keep their ids.** Deleting a symbol doesn't touch the wire's anchor; `rerouteWire`
    can't resolve it, leaves that end where it was and marks it `toEnd: 'loose'`. Undo of the
    delete puts the symbol back and the next follow reattaches it. `fromEnd` / `toEnd` (`'tee'`,
    `'loose'`) are kept by the store so the page, the card thumbnail and the PDF export draw the
    dots and rings without looking anything up.
  - **A dragged wire snaps back.** A wire saved on its own is routed again from its anchors, so
    dragging a connected wire as a whole puts its ends back on their terminals (free ends move).
    Dragging an end handle (`dragWireEnd`, wires have only `start` / `end` handles) is how it gets
    a new anchor or lets go.
  - **Paste** remaps anchors onto the pasted copies (`remapWireAnchors` in `prepareMarkupPaste`) and
    drops ones whose target wasn't copied, or a pasted wire would leap back to the originals.
  - Snapping: terminals beat tees; a tee can't land near a wire's own ends or on the wire being
    dragged. Reach is `WIRE_REACH_MOUSE_PX` / `WIRE_REACH_TOUCH_PX` in `useMarkupDrawing.ts`. New
    wires take the weight of the symbol or wire they start on (`wireWidthFor`), so the Wire tool
    offers colours only. `MarkupTerminalLayer` shows every terminal while the tool is out
    (`data-wire-terminal`, which `e2e/drawing-wires.spec.ts` uses).
  - Mid-drag, `followersOf` in useMarkupDrawing runs the same followWires on the preview and
    shows the wires that would follow through the group preview layer (originals hidden), so they
    move with the symbol instead of jumping on the drop. Not yet: sliding a run,
    tap-then-tap on phones. Wire numbers and the title block are release 4b-2 and 4c.
- **Rails** (`rails.ts` placement, `railsShape.ts` geometry, `useAddRails.ts`). A rail pair is a
  `rect` with `rails: { left, right, transformer? }` (`isRailsMarkup` in markupTypes, so geometry
  code can leave rails out without importing rails.ts): its left and right edges are the rails,
  so move and corner-resize come with the box, and an older app draws a rectangle.
  - Left out of: turning (`isRotatable`, and no rotate handle), fill, rounded corners, and the
    touch rule that a finger inside a selected box moves it (`insideOwnBox`). Hit testing is only
    the two rails, plus the transformer band across the top when there is one (`railsHit`).
  - `railsShape.ts` imports nothing but types, because markupGeometry.ts (hit testing) imports it
    and wires.ts imports markupGeometry. `railsPath` is one path: both rails, or with a
    transformer the leads, six arches (sweep 1, y down, bulges up) and the core lines above.
  - Wires tee onto a rail with anchor `{ id, along, side }` (`nearestOnRails`, `railPoint`), drawn
    and followed like any tee. In `snapWireEnd` a terminal in reach always wins; after that the
    nearest rail or wire middle does.
  - Add rails: `visiblePageRegion` (sheet/) finds the page taking up most of the scroller and the
    part of it on screen; `railsPlacement` puts the pair in `largestClearRect` (a grid of occupied
    cells, then the largest all-clear rectangle by the histogram method) at about half the page,
    with room over the top for labels and a transformer; `railsWeight` matches the newest symbol.
  - Selected rails get Left rail / Right rail fields (`SymbolLabelField` with a caption) and a
    Transformer toggle through `styleControls.rails` and the `railsLeft` / `railsRight` /
    `railsTransformer` patch.
- **Wire numbers** (`wireNumbers.ts`, `wire.number`). Only on pages with rails. `wireNets` is a
  union-find: a wire joins the wires it tees onto, everything on the same symbol terminal
  (`terminal:<id>:<n>`) and everything on the same rail (`rail:<id>:<side>`); a symbol between two
  wires separates them. `numberWires` runs in the store's `followAttachedWires`, on the pages the
  save or delete touched, after the wires are routed: a rail net takes the rail's label; other nets,
  in reading order, keep the lowest number their wires already have unless an earlier net took it
  (a split); the rest get the next free number above the oldest pair's left label when that's a
  whole number (else from 1). `renumberWires` (Renumber) is the same without keeping anything.
  Rerouting and end drags carry `number` through; paste drops it so copies are numbered as new.
  Two devices offline can both hand out the same next number; Renumber fixes that, nothing does it
  automatically yet. **Only the control circuit is numbered** (`controlCircuit`): nets traceable to
  a rail pair through devices, where a transformer (`windings` on its SymbolDefinition) joins only
  the nets on one winding. A circuit on a primary and on nobody's secondary is the line side and
  gets none, even off rails of its own, and the count starts from the control rails' left label.
- **Keeping wires apart** (`wireRouting.ts`). `routeWires` is what the store and a mid-drag preview
  call: `followWires`, then every square wire the change touched is checked. One lying along
  another net's wire or a rail it isn't on, or running back through its own symbol, takes the
  cheapest of the two one-bend routes and a spread of stepped ones (`wire.jog`, two bends; where the
  step is, is read from the points, so moving and turning carry it along). Same-net overlaps and
  crossings are fine, but not a crossing exactly at another circuit's connection (`joints`: a tee, a
  rail's end, a terminal), which reads as joined. A plain route that's clear again always wins, so a step is never permanent.
  A tee keeps its spot on the wire it's on, not its fraction of the way along (`keepTeeInPlace`), and
  one on a rail slides so the wire meets the rail level instead of running along it (`meetRails`).
- **Touching parts connect** (`wireKiss.ts`). The store's `saveWithJoints` runs `kissingWires` on
  every `add`/`addMany` with a symbol in it: a terminal that MOVED and now sits within 8% of the
  symbol's longer side from another symbol's terminal, or a rail, pulls the whole batch onto the
  nearest one and gets a zero-length wire anchored at both ends. It's a normal wire, so
  `followWires` stretches it when the parts are pulled apart, and the numbering pass treats it as one
  net. Same transaction as the move, so one Undo. Deliberately skipped: unmoved terminals (rename,
  recolour, restack), pairs inside the same batch, pairs already touching before the change (so a
  deleted joint stays deleted when you nudge one part), and pairs a wire already joins. Only the
  moving device runs it, so collaborators can't each add the same joint. Not done: a rail or wire
  moved onto a terminal; only a moved symbol looks.
- **Labels** (`labelLayout.ts`). `pageLabels(items)` lays out every rail and symbol label and wire number on a
  page together, each in the first spot nothing runs through, with a paper-coloured `backing` when
  there isn't one. `MarkupLabels` draws them after all the shapes; the thumbnail and `drawLabels` in
  the export use the same layout. `MarkupShape` draws no labels, so anything that draws shapes on
  its own (drafts, group previews) has to add `MarkupLabels` too.
- **The quarter turn** (`markupTurn.ts`). `turnSelectionQuarter` is Space and the Rotate button:
  boxes, text and symbols by their angle, everything made of points by turning the points, and
  several things about the middle of them all. Rails, stamps and a wire on its own don't turn.

**Two tool bars, one set of parts.** `MarkupToolbar.tsx` is the long bar: desktop, and PDF markup on a
phone. `MarkupPhoneBar.tsx` is a drawing's bar on a phone: one row that fits 360 px (`phoneSlots.ts` says
which tools share a spot), trays over the page for the choices, and the row swaps to actions while
something is selected. `DrawingCanvas.tsx` builds one `toolbarProps` for both. Icons and the tool table are
in `markupToolbarParts.tsx`; controls that belong to a tool or selection (symbol library, wire route,
page scale, Finish, labels) are in `markupToolbarContext.tsx`, so a new one shows up in both. A new tool
needs a place in `TOOLS`, in `TOOL_GROUPS` and in `SLOTS`; `tests/phone-slots.test.js` fails if a drawing
offers one the phone bar can't reach. The open tray is state in `DrawingCanvas`, so phone Back closes it
through `useSheetBackEntry`. Taps on the bar go through `useDirectTaps.ts`, because Chrome on Android
drops the click of a tap that follows a drag.

One thing is drawings-only:

- **Fill bucket** (`'bucket'` tool). The toolbar leaves it out unless a caller's `tools` list names
  it (`DRAWING_ONLY_TOOLS` in `MarkupToolbar.tsx`; the PDF viewer passes no list), and its `G` key
  is added in `DrawingCanvas.tsx`, not in the shared `MARKUP_TOOL_KEYS` the PDF viewer reads. A tap
  fills `pickFillTarget`'s shape: the innermost box or ellipse **visible** there (the walk down
  stops at the first filled one). A miss colours the page: the note's existing
  `metadata.drawingBackgroundColor`, one colour for every page, through `markup.setPageColor`.
  That's undoable because a drawing's handle adds the `metadata` map to its UndoManager's scope
  (`acquireBoundDoc`). Only `LOCAL_ORIGIN` writes are tracked, and `setPageColor` is the only one
  that touches metadata, so nothing else in the note's metadata (labels, pins, reminders) can ride
  along on Undo. The colour is also in the
  card thumbnail's version key (`getDrawingThumbnailVersion`), or a recoloured page keeps its old
  thumbnail.

---

## Reporting a Layout Bug

When reporting a masonry layout issue (cards in the wrong column, column imbalance, cards jumping after drag-drop), please include:

1. **Debug payload** — captured immediately after the issue appears using `window.__noteGridDebugDownloadImportant()` (see [Masonry Layout Debug System](#3-masonry-layout-debug-system) above)
2. **Card height diagnostics** — if the issue is a card *clipping* its completed-items row or a URL preview (rather than a column-placement issue), capture with `?cardDiag=1` instead; see [Note-Card Height Diagnostics](#12-note-card-height-diagnostics) above. Include one capture per text size / card-height setting involved.
3. **Scroll recording** — if cards shift, oscillate, or jump columns *while scrolling*, record with `?scrollDiag=1` and paste the report; see [Grid Scroll Recorder](#13-grid-scroll-recorder) above.
4. **Device and viewport** — device type (desktop/tablet/phone), approximate screen width, browser
5. **Steps to reproduce** — what you did before the issue appeared (e.g., "dragged card A over card B, then expanded the completed items section on card C")
6. **How reliably it reproduces** — every time, intermittently, or only after a specific sequence

---

## Canvases Don't Survive Backgrounding

Anything drawn to a `<canvas>` can come back empty after the app has been in the background.
Android reclaims canvas memory from a backgrounded tab: the element stays in the DOM at the right
size, `drawn` is still true, and the pixels are gone. This was observed in the field on a PDF at
high zoom — the SVG markup layer rendered perfectly over a blank page, which is the signature to
look for. **Anything DOM-based survives; anything canvas-based does not.**

A render effect keyed only on content will never notice, because nothing it depends on changes
when the app resumes. `PdfViewer` handles it with a `redrawToken` bumped on
`visibilitychange → visible` and passed down as a render dependency, plus a `contextlost` listener
on each canvas — that's Chrome's precise signal for this reclamation, with visibility as the
portable fallback. It is deliberately unconditional rather than threshold-based: "was it hidden
long enough to lose the pixels" is a guess, and guessing wrong leaves a blank page with no route
back to it. Only in-range pages redraw, so the cost is bounded.

**If you add a new canvas-backed surface, it needs the same treatment.** The drawing editor
draws no canvas (its pages are blank and its markup is SVG), so it isn't exposed.

## The Mobile Toolbar Is Gone While a Native Picker Is Open

Every `RichTextToolbar` render site on a phone is gated on the soft keyboard being open —
`isCoarsePointer && keyboard.isOpen` in `TextEditor`, `mobileKeyboardOpen` in `NoteEditor`. The
toolbar is a portal that exists only while the keyboard does. So anything that closes the
keyboard unmounts the entire toolbar, **including the control the user just pressed.**

Opening a native picker (`<input type="date">`, a file chooser, anything the OS draws over the
page) closes the keyboard. The control is therefore destroyed *while its own picker is still on
screen*, which means:

- a hidden input owned by the toolbar loses its event listeners before the value is committed —
  the picker works, the user picks, and nothing happens, with no error anywhere
- a popover rendered from the toolbar simply vanishes before it can be used
- a handler that completes synchronously inside the click works fine, which is what makes this
  so confusing to diagnose: half the buttons are unaffected

The desktop toolbar is a different render (inside `RichTextEditor` itself) and is not
keyboard-gated, so the whole class of bug is invisible on a desktop and reproduces every time on
a phone.

**If a toolbar control needs to outlive its own press, it cannot own state or DOM in the
toolbar's React tree.** `src/core/editorDatePicker.ts` is the worked example: one `<input
type="date">` created once, parented to `document.body`, never unmounted, with the commit handler
closing over the `Editor` instance (which survives — it belongs to the editor component, not the
toolbar). Three attempts that kept the mechanism inside the toolbar all failed before the mount
condition was read rather than the event plumbing.

Two smaller traps in the same file, both load-bearing:

- **Listen for `change` *and* `input`.** Browsers disagree about which a picker commit fires.
  Make the handler self-deduping by consuming the value — read it, blank it, then act — so
  whichever event lands second reads an empty string and no-ops.
- **Never seed the input with today's date before `showPicker()`.** Picking today then changes
  nothing, so no event fires at all. An empty date input already opens on the current month.
- The input must stay *rendered* (1px, `opacity: 0`, out of the way). `showPicker()` throws on an
  input that isn't being rendered, so `display: none` is not an option.

## Startup Only Flushes Workspaces That Owe the Server Something

`probeSession` has always flushed offline edits from workspaces other than the one you are
opening - that is what stops an edit made offline in workspace B from sitting on one device
forever if you never open workspace B again. It used to do that for **every** workspace with any
local IndexedDB data, on every boot, sequentially: a `POST /activate` each, then
`flushPreviousWorkspaceEdits`, which opens an IndexedDB provider *and a WebSocket for every room
in that workspace*, waits up to five seconds, and tears it all down. The active workspace's own
sync was held off for the whole chain.

Measured with `?syncDiag=1` on a phone through Cloudflare, 4 workspaces / 95 notes: **23 seconds
before the first note socket was even allowed to start connecting**, roughly 15 s of it this
chain. 10.5 s on desktop. Meanwhile the grid revealed cached content at 347 ms and looked
entirely settled - so you could sit reading a stale note for 24 seconds with nothing on screen
suggesting anything was outstanding. That is the "I opened the app and my partner's edit wasn't
there" report, and it was almost all self-inflicted.

`src/core/workspaceOfflineEditMarkers.ts` now records a workspace the moment a genuine local
edit lands on one of its rooms **with no live connection to push it**, and startup flushes only
the workspaces that have a marker. In the common case - nothing edited offline anywhere - the
entire chain is skipped.

Three invariants to preserve if you touch this:

- **The marker is written above the registry and `wsEverSynced` guards** in
  `ensureWebsocketProvider`'s transaction handler. Both of those guards exclude exactly the cases
  the flush exists for: a note created offline lives in the registry, and a room that has never
  synced is the whole point.
- **A marker clears only on a fully-confirmed flush** (every room reported back), or when the
  workspace is the *active* one and a room syncs - because an active workspace's rooms all
  connect as a matter of course, so there is nothing left to rescue. A flush that timed out has
  not confirmed anything; re-flushing next boot is far cheaper than stranding someone's note.
- **An uninitialised marker store means "flush everything, the old way", once.** On the first
  boot after this shipped nobody has written a marker, and an empty set would be
  indistinguishable from "nothing to send". `clearWorkspaceOfflineEditMarkers()` on logout resets
  that flag too, so the next user on the device gets the same one-time fallback rather than
  inheriting a clean bill of health from someone else.

Covered by `tests/workspace-offline-edit-markers.test.js`.

**Encrypted workspaces flush through the relay**, not `/yjs` (which refuses their rooms), in
`src/core/encryptedRelay/encryptedWorkspaceFlush.ts`. `flushPreviousWorkspaceEdits` hands them
over, and so does leaving one: the relay needs no server session, so there's no reason to wait for
the next start. The differences from the `/yjs` path, each on purpose:

- **Only marked rooms**, not every room with local data. Every relay connection is its own socket,
  and the room marks are written in the same place as the workspace's, so a workspace with no
  marked rooms owes nothing.
- **A mark clears on the relay's acknowledgement.** The relay acknowledges every update it stores,
  so this is evidence, where `/yjs` has to ask. A copy connects only once it has loaded in full, so
  the acknowledgement covers everything the device holds. A room still open in memory (leaving a
  workspace keeps its copies) is flushed from that copy; any other gets a temporary one, paused
  with every other room while the page is hidden.
- **Leaving marks what the relay still owes.** An edit sent while connected and not yet
  acknowledged was never marked, so `setActiveWorkspaceId` marks any encrypted room whose relay
  has pending changes before it drops the connection.
- **A refusal keeps the mark** (a deleted note, a removed member), so the note stays visible with
  those edits when the workspace is opened again, instead of the device dropping it.

Covered by `tests/encrypted-workspace-flush.test.js`, including a run against a real relay.

## Connections Are Staggered, and the Window Is Fixed on Purpose

`setWebsocketEnabled(true)` and `reconnectAllProviders` both used to call `connect()` on every
provider in one tight loop. The measured server path serves about **7 handshakes per second**
(13.5 s for 95 sockets on desktop, 13.8 s on a phone - near-identical, so that rate is
Cloudflare/nginx/Node, not the client), so firing 98 at once was never served any faster; it just
turned a queue into a herd. On a resume it was worse: every socket dies with 1006 when the OS
suspends the tab, and reopening all 98 with every backoff counter reset in the same instant made
them retry in lockstep - roughly 500 failed attempts and **nothing connected for over two
minutes**.

Registries connect first and unstaggered (there are three, and the grid's note list comes from
them). Everything else is spread with per-provider jitter, which is as load-bearing as the
spacing - without it, providers that fail together retry together and the herd reforms.

`CONNECT_STAGGER_WINDOW_MS` is a **total window, not a per-socket spacing**, and that distinction
is the point. A fixed per-socket delay makes the cost scale with workspace size: free on a
96-room workspace behind a slow proxy, and a real regression on a LAN deployment with a fast path
where firing everything at once genuinely is quickest. Spreading across a fixed window caps what
staggering can ever cost, at 98 rooms or 10,000. Do not convert it back to a per-item delay.

**Never split the disconnect from the connect.** The first version disconnected every provider up
front and scheduled the connects from timers, and the timer callback bailed out on
`!browserOnline`. `disconnect()` sets `shouldConnect = false`, so a provider whose callback bailed
was left disconnected, not intending to connect, with nothing pending - and y-websocket only
retries while it still intends to be connected. That is a one-way door, and on a phone waking up
(where `navigator.onLine` reading false for a moment is routine) it is how a resume ended with 0
of 96 rooms connected and nothing even trying. Each provider is now torn down and brought back in
**one callback**, so cancelling it leaves the provider exactly as it was instead of stranding it,
and only the app-level `websocketEnabled` switch is honoured - the offline handler disconnects
providers itself, and second-guessing it on a transient reading is what caused this.

Pending timers are keyed **per room**. They were a flat set, so any new pass cancelled every
pending connect including rooms it was not being asked about.

## Deleting a Note Has to Tell the Server, and Then Stop It Saving It Back

**`DocumentManager.permanentlyDeleteNote()` removed the note from the registry and destroyed the
LOCAL Yjs doc. That was all it ever did.** Nothing told the server, so the `document` row
survived — invisible in the grid and the trash (both render from the registry's `noteOrder`) but
findable by `/api/search`, which queries `prisma.document.findMany()` directly with no registry
filter. That combination is what a user reported as *"I can't find this note, but search can, and
I can still edit it."*

Measured on a dev database before the fix: **135 of 311 document rows belonged to no registry** —
72 with real content (one of them 1 MB), 63 empty drafts.

**The asymmetry that made it confusing:** the scheduled cleanup in `server/trashCleanup.js`
always deleted the row correctly. Only client-initiated paths leaked — emptying the trash by
hand, deleting a note, discarding a draft — because they had no server call to make.

### Two halves, and the second one is the interesting one

**Half one:** `DELETE /api/notes/:id/document`. Membership-gated, VIEWERs refused, idempotent (an
absent row answers 200, so a replayed delete is a success not an error), and it invalidates the
Redis cache through the **adapter's own key builder** rather than re-deriving the format.

It is **queued**, via `src/core/noteDocumentDeleteQueue.ts`. The old path was
`permanentlyDeleteNote().catch(() => undefined)` — a swallowed failure with no retry — and adding
a network call with the same handling would have moved the leak rather than fixed it.

**No `fetch` was added to `DocumentManager`.** It makes no network calls at all, and keeping that
true is worth more than the convenience of centralising this inside it, so the three call sites
in `App.tsx` are wired explicitly. There are exactly three; they were enumerated, not assumed.

**Half two — an ordering bug, and the reason two of three paths appeared to work.** `server.js`
writes a room back to Postgres when its last connection closes (`closeRoleAwareConn` and the
room-loading path, both via `getPersistence().writeState`). So **every permanent delete raced
that write.** Two paths happened to win; one lost. Caught by an attached drawing whose row
reappeared with a fresh `createdAt` while its note id dated from hours earlier.

A delete now records a **60 s tombstone** (`recentlyDeletedDocs` in `server.js`) *before* removing
the row, and the `writeState` wrapper refuses anything tombstoned. It sits at the exact line the
resurrection happened on, both callers go through it, and it needs **no changes to
`YjsPersistenceAdapter`** — the file CLAUDE.md flags for data loss and cross-workspace leakage.

Verified end to end rather than inferred: a test opened the room over WebSocket, wrote content,
waited for the autosave, deleted over HTTP, then closed the socket to force the flush. The row
went 1 -> 0 -> 0, **and the log confirmed the flush was attempted and refused** — so it passed for
the right reason rather than because the flush never happened.

**Known limit, deliberately not solved:** if another device still holds the note open, its own
disconnect flush after the tombstone expires can bring the note back. Deleting a note somebody
else is viewing is a broader design question.

### Why the orphans existed

Two causes, both confirmed:
- New notes are only committed on Save, but the editor opens the Yjs room immediately, so the
  server persists the draft before the user has decided. **Every cancelled draft leaked a row.**
- Emptying the trash by hand went through the client path above.

A third, smaller one closed a long-standing mystery: `ensureRelatedNoteAlias` registered a
**no-op alias** for a drawing on a local note, pointing the id at its own room. That promoted an
ordinary local room to an alias *target*, so `setExternalRoomAliases` would destroy it. Those
were the 2-3 "phantom" never-synced rooms in every sync report since 1.21.3; `never synced` went
to **0** when it was fixed, after three earlier attempts had aimed at the sync code instead.

## The Trash Auto-Delete Goes by the Server's Own Record

"Delete trashed notes after N days" is `server/trashCleanup.js`, hourly, for every workspace by its
owner's setting (0 means never). **When** a note went into the trash comes from the `note_trash`
table, never from `metadata.trashedAt` inside the note. That date is whatever the last device to
write it said: a phone with its clock wrong, a copy that was offline for a month. The note's own
`trashed` flag still says *whether* it's in the trash; the table says since when, and who put it
there.

`server/noteTrashRecords.js` writes the table as the server sees changes arrive on `/yjs`:

- **Into the trash** is recorded only when a person's connection delivered it (the transaction
  origin is their socket, `yjsConnectionUsers` in `server.js`), with the server's clock and their
  id. Loading a note that was already trashed is not somebody trashing it now: it reads as an `add`
  of `trashed: true` exactly like a live trash, which is why the check is on the origin and on
  `oldValue`, never the value alone (`tests/yjs-metadata-change-semantics.test.js` pins down how
  Yjs reports the two).
- **Out of the trash** removes the row, whoever did it. Keeping a note is always the safe direction.
- A note the scheduler finds in the trash with no row (trashed before the table existed, or by the
  import) is stamped then, with nobody named, and gets its full retention from that moment.

The scheduler only acts on a trash by a **member of the workspace who can edit** (OWNER, ADMIN or
EDITOR, account not disabled), checked when it runs, or on a row with nobody named. Someone a single
note is shared with leaves it rather than trashing it (that's what trashing a shared note does in
the app), so a trashed flag from them isn't the workspace's decision; that note stays in the trash
until somebody restores it or empties the trash.

If you add a path that permanently deletes notes, delete their `note_trash` rows too (the table
isn't tied to `document`, because a note can be trashed before its row is first saved). Anything
you miss is swept by the next cycle. And anything new that asks "how long has this been in the
trash" reads the table, never the note.

## The Orphaned-Document Cleanup Tool, and Its Four Exclusions

Settings -> About -> Developer Tools -> "Scan for unreachable notes".
`GET /api/maintenance/orphan-documents` audits; `POST` to the same path deletes.

**The POST takes the explicit ids the client showed the user**, not a "delete everything stale"
flag — so consent applies to a list somebody actually read, and anything that went stale between
the preview and the confirmation is not swept up with it. **Every id is then re-checked against a
fresh server-side audit**, so a stale or hand-edited list cannot delete a live note: asking it to
returns `deleted: 0` with that id refused. Verified against both a live note and a real orphan.
OWNER/ADMIN only, and it reuses the same tombstone as the single-note path.

Four exclusions, each load-bearing rather than defensive:

1. **Attached drawings.** These legitimately do NOT appear in `noteOrder` — they live in their own
   rooms, referenced by a parent note's **top-level `drawingIds` Y.Array**. An earlier version of
   the audit read `drawingIds` off the metadata **map**, reported "0 attached drawings" for an
   account that plainly had several, and would have offered to delete every drawing in it. It was
   caught only because zero was implausible. **An implausible zero means the method is wrong, not
   the data.**
2. **Anything newer than 30 minutes.** A note being drafted right now is not in the registry yet
   and looks exactly like an orphan.
3. **Registry rooms** — not notes.
4. **Markup rooms** (`markup:*`) — they belong to a document version, not a workspace.

**The workspace id is passed explicitly from App**, not left to the server's session fallback.
Those two legitimately differ — an offline workspace switch that has not synced leaves the JWT
pointing elsewhere — and it is what made the first note-digest response return a different
workspace's notes. A cleanup tool scanning the wrong workspace would be worse than useless.

## The Note Digest (`GET /api/note-digest`) — Read by the Grid

Describes a note's card shape (type, title, content preview, checklist items, counts, banner,
`drawingIds`, flags, timestamps) by projecting the stored Yjs blob **on demand**. The point is a
device that has never seen a note being able to draw a correctly-sized card for it.

- **No Prisma migration and no changes to `YjsPersistenceAdapter`.** `Document.updatedAt` is
  `@updatedAt`, so Postgres already maintains the "changed since" ordering a cursor needs. The
  original design called for a projection table plus write-time hooks in the adapter; both were
  dropped as the two most dangerous parts. **If decode CPU ever proves to matter, measure first**
  — the obvious optimisation buys a migration and a hook in the riskiest file in the server.
- The cursor is a **keyset pair `(updatedAt, docId)`**, not a bare timestamp. Documents can share
  a millisecond, and a timestamp-only cursor would skip every row that tied with the last one
  returned. Silently missing notes is the one failure this must not have.
- The cursor advances past every row **inspected**, not every note returned, or filtered rows
  would be re-read on every call forever.
- **It filters to registry-claimed notes** (`includeUnclaimed=1` keeps the raw view for
  diagnostics). This is a correctness requirement, not a tidy-up: the document table is a
  superset of what the app thinks exists, so the unfiltered table would have the grid render a
  phantom card for every attached drawing and every draft in progress — recreating the bug above
  from the other direction.
- It is a **RENDER HINT ONLY**. A real document wins unconditionally the moment it loads, which
  keeps the CRDT authoritative and makes any drift cosmetic.

**Shared notes are not covered** — their documents live in the owner's workspace, so a
workspace-scoped digest cannot see them. Accepted for now.

## Holding a Card's Height Was Tried Twice and Reverted Twice — Read Before Attempt Three

**Shipped in 1.21.9, reverted whole in 1.22.0.** The goal is the user's own, and it is still
wanted: when somebody else changes a note, don't resize the card under the reader — mark it, hold
it, and re-measure once they have opened it. Google Keep does this. The goal is good. Both
implementations of it produced more problems than the problem they solved.

### Why this is harder than it looks

**A card's height is a function of its content.** "Hold the height but show the new content" is
therefore a contradiction, and every version of this ran into it from a different direction:

- **Attempt A — clamp the card** (`forcedHeightPx`). New checklist items pushed the
  completed-items dropdown and the URL preview rail below the clip line, so **interactive
  controls silently disappeared.** Content was clipped with no affordance.
- **Attempt B — clamp, and shrink the content budget to match.** The card already computes how
  many items fit by subtracting header, meta row, preview rail and padding from
  `maxCardHeightPx`, so capping that made the item list absorb the squeeze and show its existing
  "+N more", with the controls staying put. This *worked*, and the user confirmed it. He then
  said he would prefer the card not be squeezed at all.
- **Attempt C — render the version the device last showed.** The card is internally consistent,
  nothing hidden or squeezed, and the ring says something newer is waiting. This is the most
  correct-looking of the three and it is where everything came apart.

### What attempt C actually costs, and this is the part to understand

Rendering last-seen content turns the card into a **stale snapshot**, and that cascades:

- **`isSnapshotCard` disables editing.** Correct, not a bug: a checkbox tick writes to the LIVE
  doc while the user is looking at an older version, so it could land on the wrong item. But it
  means a held card loses interactions, which the user had explicitly ruled out.
- **The chips fight the card.** `NoteAttachmentCountChip` reads its own counts from the media and
  document stores and refreshes on the very events that caused the hold, so the card body showed
  last-seen content while the chip above it showed the new number. Suspending chip refresh for
  held cards papered over it; it is a symptom of two sources of truth on one card.
- **Attachments do not live in the Yjs doc.** Images, documents and link records are SQL rows
  delivered over `/ws/metadata`, so they never move `updatedAt` and the timestamp comparison
  cannot see them. That needed a second input, a second persisted store, a local-vs-remote
  `source` on three emitters, and a docId→noteId reverse lookup. Each piece was individually
  reasonable; together they were a parallel rendering mode nobody could hold in their head.
- **Freshness state is per-device and has no natural home.** `lastAccessedAt` is shared Yjs
  metadata, so a collaborator opening a note updates it for you. The device-local map that
  replaced it had to be seeded, pruned, cleared on logout, and reconciled with local edits.

### The traps that cost real time

- **`updatedAt` is stamped on EVERY local transaction, i.e. every keystroke.** Subscribing to
  local edits and bumping React state each time re-rendered the whole grid per character typed.
- **A local edit is not news.** Ticking a checkbox advances `updatedAt` exactly as a
  collaborator's edit does, so without care the card froze mid-tap and flagged the user about
  their own action. `DocumentManager.subscribeLocalNoteEdit` existed solely for this.
- **Marking "seen" on open is not enough — you must mark on CLOSE too.** By then the user's own
  edits have advanced `updatedAt` past whatever was recorded on open, so the card comes back
  flagged by its own author's typing.
- **Seeding must be silent.** A note with no record is recorded, not flagged. That only works
  because the grid renders from IndexedDB (~400 ms) before any socket opens, so the seed captures
  the STALE timestamp and the fresher one is correctly flagged when it arrives.
- **Never withhold a real measurement to stop a card moving.** See "Virtualizer must get real
  heights" in CLAUDE.md — that broke virtualization and drag in 1.11.1. Clamping is acceptable
  because the element genuinely IS that tall; lying about the measurement is not.

### There is no attempt three — the goal was met a different way

**Holding card height was abandoned for good, and so was the snapshot/freeze variant.** Do not
rebuild either. Two reasons, and the second is the one that matters:

- A card's height is a function of its content, so holding it while the content changes gives
  either empty space or controls pushed off the card. **There is no third outcome.**
- It only ever addressed ONE of the three symptoms. Insertion and removal reflow the grid however
  the heights behave, so even a perfect hold would have left two thirds of the complaint standing.

What replaced it is **the pending-change set** — see "Changes From Other People Are Held, Not
Applied" below. It treats all three symptoms as one problem, which is what the height work could
not do.

This section is kept because the post-mortem is still worth reading: the traps above (`updatedAt`
moving on every keystroke, a local edit not being news, marking seen on close as well as open,
never withholding a real measurement) are all live, and they bite anything that touches card
rendering.


## Changes From Other People Are Held, Not Applied

**The governing principle is "The Interface Must Not Move Under the User" in
`PROJECT_PHILOSOPHY.md`. Read that first; this is how it is implemented.**

A note's position on the grid is how people find it, so rearranging the grid while somebody is
reading it costs them their place. Three symptoms, one problem: a note **added** pushes everything
below it down, a note **removed** closes the gap up, a note **edited** changes height where it
sits. More design time has gone into this than into any other part of the app, and two earlier
answers were built and reverted before this one.

### The shape of it

- `src/core/pendingNoteChanges.ts` — the rules, and **deliberately pure**: no imports, no clock,
  no side effects. `at` and `authUserId` are passed in. All the behaviour is in the precedence
  table and the edge cases, so it has to be testable in plain Node
  (`tests/pending-note-changes.test.js`).
- `src/core/noteChangeChips.ts` — contributors to drawable chips. Also pure.
- `src/core/pendingNoteChangeStore.ts` — localStorage persistence, per user **and** per workspace.
- `src/components/NoteCard/NoteChangeOverlay.tsx` — the treatment, shared by grid cards and
  list/strip rows.
- `server/noteChangeEvents.js` — attribution: who changed a note, coalesced per room.

### The rules that are load-bearing

**Your own change is never pending.** A note you made on the device in front of you must appear
instantly. This is also the subtlest part of the whole mechanism, because of an ordering problem
worth stating outright: the note list is a local Yjs array, so **your own write fires the observer
immediately**, while attribution rides on a `/ws/metadata` event that is **debounced 10 seconds**.
So at the moment a local change is seen there is never an attribution for it. Creating a note was
therefore held back from the person who created it — and so was deleting one.

The fix is `resolveNoteListChangeAuthor`: **a local Yjs transaction is by definition this client's
own work.** Yjs sets `transaction.local` false for anything applied from a remote update or loaded
out of IndexedDB, so the observer can tell the two apart without waiting for the server to agree.
If you touch this path, keep that check.

**An unattributed change counts as somebody else's.** Deliberate, not an oversight: attribution
rides on a live socket event, so a change that arrived while the tab was disconnected has none.
Deferring is the less intrusive mistake — it shows a prompt that may have been unnecessary, where
the alternative rearranges the grid under somebody's hands.

**A registry event is a trigger, not a description.** Measured, not assumed: `note-order-changed`
events arrive for reasons that have nothing to do with notes being added or removed, including for
a *different* workspace's registry. Diff the note list and let the event supply only the
attribution. Reacting to the event directly reports changes that did not happen.

**One coalesced event can name several people.** The server debounces a room's changes for 10s
(60s ceiling), so two people editing the same note near each other produce ONE event. It carries
`changedUserIds` — all of them, most recent first — and the client folds every one into a
contributor list. Reporting only the last writer throws away information nothing downstream can
recover, which is exactly what it did until it was measured.

**Edited attribution survives a reload; withholding does not.** For an added or removed note,
flushing on reload is right: a reload lays the grid out from scratch, so there is no shift to
prevent, and withholding a new note across reloads would hide it forever. An edited note's change
is *already applied*, so its pending entry carries nothing but the attribution — and that is the
one thing that cannot be reconstructed. Hence `pendingNoteChangeStore.ts` persists the edited
entries only.

### Rules for the treatment on a card

**Nothing you add may participate in layout.** A card's height is measured by a ResizeObserver and
fed straight to the masonry packer, so anything that joins the card's flex flow changes layout —
the subsystem behind the oscillation bug, the 1.11.1 drag regression and both reverted card-hold
attempts. The overlay is `position: absolute; inset: 0`, tracks the card's size for free and
contributes nothing.

**`pointer-events: none`, all of it.** The card underneath stays fully interactive. Opening the
note is what clears its chip, so the overlay has nothing to handle.

**Do not switch cards to `layout` (size + position).** `layout='position'` is deliberate: animating
size injects intermediate heights into the layout loop.

**Capacity must not be a function of card height.** The chips are a fixed three plus an overflow
count, which makes the count a constant. A height-derived capacity would change the chip count on
every resize — churn, inside the one subsystem this is all trying to protect.

**Take colours from the surface, never hard-code them.** The veil is `color-mix`ed from the card's
own TEXT colour (`--note-color-text`, falling back to `--list-row-text` on a list row). A black
wash was the first attempt and it only worked on light cards: on a dark theme, or on any of the
darker note colour tokens, darkening something already dark is invisible. Deriving from the text
colour means the veil contrasts with the card by construction, in every theme and on every token,
with no per-theme rules. The same reasoning applies to the chips, which carry the card's own
background so their contrast is a property of the chip rather than of whatever theme is active.

**The scrim and the signal are separate elements.** The veil is for legibility; the "this changed"
signal is an accent border on the card. One element cannot do both, because a veil that is light
on a dark card and dark on a light card carries no consistent meaning on its own.

### Things to check if you change the wire format

The `/ws/metadata` payload is built by `toClientMetadataPayload` in
`server/workspaceMetadataEvents.js`, beside the normaliser that defines the shape, and asserted by
`tests/workspace-metadata-wire.test.js`. **It lives there for a reason.** It used to be an inline
object literal in `server.js`'s broadcast function, forty lines from the normaliser, so adding a
field to the event shape left the wire silently behind: the server computed the full list of people
who changed a note and discarded all but one on the last line before the socket. A unit test on the
emitting side passed the whole time. If you add a field the client reads, add it to that function
and to that test.

`userIds` is deliberately **not** in the payload — it is the recipient filter the broadcaster uses
to decide who to send to, and shipping it would hand every recipient the list of everyone else with
access to the note.

### Known gaps, deliberately

- **A note edited while you were offline produces no chip at all**, not even an unattributed one.
  The event only reaches connected clients, and unlike the note list there is no local diff for
  content. Added and removed notes *are* caught on reconnect, via the registry diff. Closing this
  needs server-side per-user event persistence.
- **A chip can outlive its note.** A restored entry for a note deleted while you were away sits in
  the store until the user applies changes or it is evicted by the 200-entry cap. Pruning against
  the note list at startup was considered and rejected: shared-note aliases may not have loaded
  yet, and wrongly pruning valid chips is the worse failure.

  There is deliberately **no time-based expiry**. An earlier version dropped entries after a
  fortnight; that was removed because "somebody changed this and you have not looked" does not stop
  being true on a calendar, and the cap is what actually bounds the store. Do not re-add one
  without a reason that is about size rather than about staleness.
- **Attachments all count now, and background work deliberately doesn't.** Drawings and link
  previews always did, because they live in the Yjs doc and so trip `note-changed` for free. Images
  and documents are SQL rows and never touch the doc, so they went unnoticed for ages — the
  treatment was quietly tracking *"did the Yjs document change"*, which is an implementation detail,
  rather than *"did somebody change this note"*, which is the thing anyone actually cares about.
  `publishNoteMediaMetadataChange` now carries both a recipient list and an actor.

  **The gate is "does the event name an actor", not a list of reason strings.** The server attaches
  one only to things a person did, so OCR finishing, a thumbnail being generated and an office file
  being converted all stay anonymous — nobody did those, and they can land minutes after the upload
  that caused them. A card reading "Meshuga changed this note" because a queue drained is worse than
  saying nothing. Keeping the test in the data means a background event added later is silent by
  default and a new user action is attributed by passing the session, so nobody has to remember to
  update the client.

- **The actor is recorded ON the note, and that is not a style choice.** `createdByUserId` and
  `trashedByUserId` (see `noteAuthorFields.ts`) exist because attribution used to arrive only on a
  `/ws/metadata` event that is debounced 10s and carries *no note ids* — so the client had to match
  "a note appeared" against "somebody did something" by timing. Three separate bugs came out of
  that and every attempt to tune the window broke something else. If you need to know who did
  something, put it on the thing. See PROJECT_PHILOSOPHY.md → "A Hardcoded Time Window Is Usually A
  Missing Piece Of Data".

- **A Yjs key APPEARING is not a key CHANGING, and this one is genuinely nasty.**
  `event.keysChanged` plus the current value reads *identically* for a cold load and a live edit, so
  "is `trashed` true?" was true for every note already in the bin the moment its document loaded.
  Result: seven already-applied deletions came back as tombstones after a cache clear, demanding a
  flush for work the user had seen days earlier. Read `event.changes.keys.get(k)` and check
  `action` (`'add'` vs `'update'`) and `oldValue`. `tests/yjs-metadata-change-semantics.test.js`
  pins the semantics down precisely so this cannot be "simplified" back.

- **Held note ids stay OUT of the order written to Yjs, and go back INTO the order used for
  drawing.** Both halves are load-bearing and they pull in opposite directions.
  `mergeVisibleOrderIntoFullOrder` appends any visible id it cannot place, so a deleted id reaching
  the commit order writes the dead note back into the shared registry *for everybody* — and that
  fires on dragging **any** card while a tombstone is on screen, not just the tombstone. But
  `renderedIds` reads that same committed order straight after a drop, so excluding them from both
  made the dimmed card vanish the instant a neighbour shifted, which is the one thing it exists to
  prevent. `reinsertIdsAtPreviousPositions` puts them back where they were; appending would move the
  card.

- **A note that isn't rendered gets no socket.** The viewport list is built by an
  IntersectionObserver over *rendered* cards, and a held note is deliberately not one — so nothing
  that happened to it ever arrived, and a phone went on offering a note whose owner had already
  binned it. Held ids are therefore published to the viewport list explicitly, appended after the
  visible cards so the rooms somebody is actually looking at keep the front of the connect queue.

## Connections Go Where Attention Is, Not Where Documents Are

**Asking for a document and opening a socket used to be the same action.** `getDocWithSync` did
both, and NoteGrid called it for every id in `orderedIds` — every note in the workspace, not the
viewport. y-websocket is one socket per room, so that was ~96 sockets through a path measured at
~7 handshakes a second: **~20 s of a cold boot, and a note's freshness decided by its position in
a queue it had no way to jump.** That is the whole of the "my shared list takes 6-17 seconds to
update" report. The server was never implicated — 76-109 ms p50 across every measurement.

**Documents are still eager. Only sockets are not.** Cards render correctly from IndexedDB at
~390 ms and every measured report showed every room cached locally, so `getDocWithSync(id,
{ connect: false })` is what the bulk readers now use. There were **four** of them, and finding
only the first would have achieved nothing: `NoteGrid`, `WorkspaceImagesGallery`,
`WorkspaceDocumentsGallery` and `offlineSearch` — the last meaning a single offline search
re-opened every socket startup had just avoided. `connect` defaults to `true`, so every
single-note caller (the editor, moves, creation, drawings) is untouched.

`connect: false` is **not a veto.** `shouldRoomConnect` overrides it for four cases, each one a
bug rather than a performance tradeoff:

- **the registries** — nothing renders without them
- **a room with unsent local edits** — see the hazard below
- **a room with no IndexedDB content that the bulk route couldn't fill** — see "A Device's First
  Copy of a Note Comes in Bulk" below. Self-draining, and it keeps NoteGrid's `pendingNoteWsSync`
  shimmer gate meaningful.
- **the upgrade boot** — until the room markers have been initialised once, an empty marker set
  cannot be told apart from "nothing to send". Rooms that started out empty on this device are
  exempt: nothing can have been left behind in them

### A Device's First Copy of a Note Comes in Bulk

Somebody imported 1,343 Google Keep notes, 1,057 of them archived, and the grid spent seven minutes
filling in while cards resized and vanished under them. Any new device opening a workspace that size
did the same. Four things were wrong, and all four are easy to bring back:

- **Every never-seen note opened its own live connection.** Now they queue for
  `POST /api/notes/states` (`server/noteStates.js`), a hundred to a request, what's on screen first.
  `firstLoadQueue.ts` decides what to ask for and when; `DocumentManager.mergeBulkLoad` merges the
  answers. All 1,343 arrive in 0.37 s on a local server. A note the server had nothing for, or every
  note if the server is too old to know the route, still gets a live connection.
- **The grid redid the whole workspace for every arrival**, about 70 ms at that size. Documents now
  reach React in bursts (`useLoadedInBursts`), the manager reports its pending count the same way,
  `noteSnapshots` reads `readNoteFacts` rather than each note's whole body, and the saved snapshot is
  built when it's written instead of on every render.
- **A note nobody knew anything about was drawn as an ordinary one.** The grid now leaves it out until
  it's known, and grows from the top down (`findHeldNotes.ts`). It stops waiting the moment waiting is
  pointless: offline, requests failing, or 20 s of silence. Notes an import is still bringing in
  appear together when it's done.
- **What we did know was thrown away.** Digest shells were capped at 200 in memory as well as on disk,
  and the saved snapshot of a big workspace was 3.4 of the 5 million characters localStorage has for
  the whole app. Shells are capped on disk only, and the snapshot keeps a million characters of what
  the grid draws first, plus the bare ids of what's archived or trashed.

Not done: `preloadWorkspaceFromServer`, which fetches your *other* workspaces in the background,
still opens a connection per note.

### The hazard that made this more than a subtraction

**`onAfterTransaction` — the handler that records "you edited this with nothing to push it" —
used to be installed inside `ensureWebsocketProvider`.** So "no socket for this room" and "no
record that you edited this room" were the same condition, which is harmless when every doc gets
a socket and a silent way to lose an offline edit the moment they do not. Not even the
workspace-level marker from 1.21.2 would have been written.

It is a doc listener. It now lives in `ensureLocalEditTracking`, called from
`getOrCreateDocEntry` beside `ensureUpdatedAtTracking`, and looks the provider up
(`isRoomConnected`) rather than closing over one. **Do not move it back into the socket setup**,
and note that `detachWebsocketProvider` deliberately does *not* run `docCleanup` for exactly
this reason.

`roomOfflineEditMarkers.ts` is the durable half — the per-room twin of
`workspaceOfflineEditMarkers.ts`. The workspace marker is not sufficient on its own: it is
cleared as soon as the *active* workspace's registry syncs, which says nothing about whether a
given note's edits ever left the device.

**`getOrCreateDocEntry`'s early-return branch now re-attaches both doc listeners.** It did not,
and the workspace-switch teardown keeps the docs while running `docCleanup` — so a surviving doc
had its listeners detached with nothing to put them back, and the create path never runs again
for that room. That was already a live bug for `updatedAt` (local edits stopped stamping
`metadata.updatedAt` for the rest of the session after a workspace round-trip, skewing
sort-by-recency and bubble scores) and would have been an edit-losing one for the marker.

### The pool, and why it is not just the viewport

`roomConnectionPool.ts` is a **pure function** so the rules can be tested without a browser
(`tests/room-connection-pool.test.js`). Each rule answers a specific way this can feel wrong:

- **On screen wins and is never capped.** Refusing to connect what the user is looking at is the
  one unambiguous regression available here.
- **The pinned room wins** — the open editor, via `setPinnedRoom`. Timestamped interest is
  actively wrong for this: a note open longer than the grace window would lose its connection
  under the person typing into it. A drawing opens through the same editor, so one id covers both.
- **Interest decays over `ROOM_INTEREST_GRACE_MS` (30 s), it is not dropped instantly.** This is
  what makes scrolling down and straight back up cost zero handshakes.
- **The warm tail is capped at `MAX_WARM_ROOMS` (25).** Without it a long session arrives at one
  socket per note by a slower route — and browsers cap at ~200 (Firefox) / ~255 (Chromium).
- **Squeezed out is not expired.** A room that did not fit keeps its interest entry and returns
  as warmer rooms age out.

### Queue POSITION, not queue length, is what the user experiences

**This is the least intuitive part of the whole change, and it was measured the hard way.** 1.21.6
cut sockets from ~96 to 16 and dropped `last room synced` from ~22 s to 6.0 s — and the number
that actually matters, how long until a collaborator's edit to the note you just opened appears,
went from "6-17 s, random" to "6-8 s, consistent" and no further.

The prod concurrency trace says why: open count went 2 -> 16 between 2648 ms and 6398 ms, so the
real handshake rate is **~4.3 sockets/second** (not the ~7/s measured earlier). Sixteen sockets
take ~3.7 s to drain, and the queue was **unordered** — `connectProvidersStaggered` iterated
`websocketProviders.values()` in insertion order. The note the user was waiting on sat at a
random position in that batch. Same bug as before, one sixth the size.

`connectProvidersStaggered` fires index 0 immediately and spreads the rest, so **sort order is
the entire lever.** `connectionRank` (in `roomConnectionPool.ts`, pure and tested) gives:

| tier | rooms |
|---|---|
| 0 | the pinned room — whatever is open in the editor |
| 1 | on screen, in reading order from the top |
| 2 | warm rooms, most recently wanted first (the recent-notes seed lands here) |
| 3 | anything else |

Three things that are easy to get wrong here, two of which were:

- **Recency must be a separate sort key, not folded into the tier number.** The first version did
  `100_000 - (lastWantedAt / 1000) % 99_999`. Epoch milliseconds do not survive being squeezed
  into an arbitrary range; the ordering would have gone wrong whenever the modulo rolled over.
  Hence a `{ tier, within }` tuple and a two-key comparison, with a test using real
  ~1.79e12 timestamps.
- **The visible set must be published in VISUAL order.** `publishViewportRooms` used `.sort()`,
  which is stable (good for the signature check) and meaningless as a priority. It now orders by
  position in `renderedIdsRef.current`, read at call time because `renderedIds` is computed
  further down the component.
- **`reconcileRoomConnections` must create providers in priority order too.** A provider connects
  the moment it is constructed (`connect: this.websocketEnabled`), so creation order *is* queue
  order for anything attached after sync is enabled. It used to iterate `this.docs` directly,
  which is arbitrary.

`setPinnedRoom` also calls `connectRoomNow`, which cancels any pending staggered timer for that
room and connects it. Opening a note is the one moment someone is unambiguously waiting on one
specific room. It never disconnects first — see the stranding trap above.

**Known floor, so nobody promises better again without doing the arithmetic:** ~1 s before
`websocket-ENABLED` (visible in the report's LIFECYCLE block), plus the better part of 2 s for a
single mobile TLS handshake, plus ~100 ms of server. **About 2.5-3 s is the ceiling** until the
pre-enable gate is attacked, which is separate work.

NoteGrid supplies the viewport via **one IntersectionObserver** over `[data-note-id]`, plus a
MutationObserver to hand it nodes as the virtualizer mounts them. Deriving visibility from what
is *rendered* instead would have been wrong in the least obvious place: a column is only
virtualized past ~18 cards, so a 6-column desktop with 96 notes mounts **every** card, and the
change would have silently done nothing there.

- **`SCROLL_IDLE_PUBLISH_MS` (250 ms) is load-bearing, and it gates the SCROLL, not the card.**
  The visible set is tracked continuously; *acting* on it waits until scrolling has been quiet.
  The first version timed each card holding still instead, and **it did not work** — measured on
  a dev server, flicking the grid without pausing still flooded the server with room loads. The
  reason is that `rootMargin` is a whole viewport tall, so a card entering that band stays
  intersecting for roughly two screen-heights of travel, comfortably longer than any per-element
  window even at flick speed. The element was never the thing holding still. Do not reintroduce
  a per-card timer here.
- **`publishViewportRooms` does nothing while the grid is not the visible view.** An open editor
  makes every card report itself off-screen, and acting on that would close the socket for the
  note being read.
- **`RECENT_CONNECTION_SEED_COUNT` (5)** seeds the pool from `lastAccessedAt`, which costs no new
  tracking (documents are eager, so it is known at ~390 ms). This exists because people arrange
  their most-used notes at the **top and the bottom** of the grid, and a purely viewport-driven
  pool would leave the bottom ones cold until you arrived there. They sort into tier 2, behind
  everything visible, so they cost on-screen notes no queue position — only batch size, which is
  why 8 became 5.
- **`VIEWPORT_CONNECT_OVERSCAN_RATIO_COARSE` / `_FINE` are both 1, and the phone value is a
  reverted experiment.** 1.21.7 cut the coarse value to 0.5 to shorten the connect queue; the
  user reported visible card-height twitching while scrolling and that was why. **What the
  lookahead buys is not speed, it is that a card settles to its final height BEFORE it scrolls
  into view.** Halve it and the card arrives first and resizes in front of the user. It is also
  much cheaper than it was, because `connectRoomNow` means the note being opened no longer waits
  behind the batch — so lookahead stopped competing with the thing the user is waiting for. If
  you are tempted to trim it again for queue length, re-read this.

### `setWebsocketEnabled` Takes a `reason`, and There Is a Live Mystery Behind It

Two of three prod cold boots showed `setWebsocketEnabled(false)` followed by `(true)` ~640 ms
later, **several seconds after startup had already enabled it**. It disconnects every provider
and reconnects them all, and the concurrency trace priced it at **~3.9 s of connection work
discarded** — open count reached 4, dropped to 0, and did not rebuild until ~10 s.

There are ~28 call sites in App.tsx. Reading them did not find it: `refreshAuthenticatedProfile`
looks like the shape but its disable branch leaves sync off rather than re-enabling,
`activateWorkspaceFromSidebar` and `onBeforeWorkspaceActivated` are user-initiated switches that
did not happen during the test, and `submitAuth` is the login form. So every call site now
passes a short label, and the lifecycle log records it alongside the active workspace id.

**The workspace id is in there because it decides the fix.** If the disable and the re-enable
name the same workspace, no switch happened and the teardown was pure waste, which can be
coalesced. If they differ, something is genuinely switching workspaces during startup and the
fix belongs at that call site instead.

**Do not add a debounce or coalescing to `setWebsocketEnabled` before that report exists.** The
tempting fix (defer the disconnect briefly, cancel it if a matching enable arrives) would work
and would also hide a spurious workspace switch if that is what this is. This repo has a
documented five-for-five failure rate on diagnosing timing bugs by source-reading — see the
media-sheet section — and every single thing that has actually been solved in this work was
solved by a measurement or a user observation.

### Two traps specific to this

**`sweepStuckProviders` must consult `shouldRoomConnect`.** It attaches a provider to any live
doc that has none, which under lazy sockets describes every lazily-loaded note — it would have
re-opened all ~96 within one 10 s tick and quietly undone the change.

**`maybeMarkRoomTrackingInitialised` must not require every room to have synced.** The obvious
condition is "the eager upgrade boot has fully drained", and on this codebase it can never be
met: two or three rooms are known not to sync (the destroyed-doc bug), plus anything the server
refuses with a 1008. The flag would stay false forever and every boot would keep paying the full
connect bill — the feature would appear to do nothing. Hence `LEGACY_FLUSH_CEILING_MS` (45 s) as
a ceiling, with all-synced as a fast path.

**The sync report distinguishes intent now.** `recordSyncDiagConnectionIntent` exists because
`never synced` would otherwise have read ~85 of 96 — true, useless, and enough to bury the two or
three rooms that genuinely should have connected. `document-only` is the deliberate count.

**`--- LIFECYCLE ---` records app-level actions, and it earned its place immediately.** A dev
report showed every open socket drop to zero and climb back around the seven-second mark, with
every room reporting `connects=2 disconnects=1 closes=1`, and nothing in the report could say
what did it. Room timings describe rooms; they are silent about the app reaching in and cycling
all of them. Two runs with the lifecycle log answered two separate questions outright:

- the cycle is `websocket-DISABLED` followed by `websocket-ENABLED` ~400 ms later, a few seconds
  after sync was first enabled — so every connected room pays a second handshake on every boot
- the rooms that "never sync" are destroyed by **`setExternalRoomAliases`**, not
  `teardownAllRooms()`: the destroy count per room equalled the number of alias passes exactly,
  in both runs, and `destroyed=3` matched `never synced 3`

That second one reframed a bug three previous releases had tried to fix. Events are counted AND
timestamped because "once, during bootstrap" and "every few seconds, forever" look identical in
a first-occurrence-only mark.

**Both concurrency gauges are per-room occupancy, not bare counters.** `max simultaneous open`
read 35 while no sample exceeded 21, because it incremented on `connected` and decremented only
on a `disconnected` status — and a provider that is *destroyed* emits no such status, so its slot
was never returned. `releaseOpen`/`releaseConnecting` are called from every path that ends a
socket, teardown and pool eviction included. This is the second time this exact leak has shipped
(the connecting half was fixed in 1.21.3); if you add another gauge, make it occupancy-based from
the start.

**`destroyRoom` takes a `reason`, and the report prints it.** `alias-shadowed-local-room`,
`stale-alias-target`, `teardown-all`, `pool-evicted`. Added because working out which teardown was
responsible previously required correlating counters by hand across two runs.

## A Room With No Provider Syncs Nothing, Forever

Three note rooms turned up unconnected in every single sync-timing report across two devices
and three releases: slowest on the phone (50 s), then **never connected at all** on desktop
after 230 seconds of sitting still, then 145 s on the phone once startup had been sped up, at
which point they were the entire remaining cost of a cold boot.

Their event counts were `connects=0 disconnects=0 closes=0 errors=0`. That is worth dwelling on,
because it was misread for three rounds as "a socket that failed and gave up". It is not. It is
a socket that was **never opened** - a provider that existed and never made one attempt. Event
counts cannot diagnose an absence of events, and the mistake was reading zeros as evidence for a
theory instead of as a contradiction of it.

What actually identified it was a user observation: *scrolling the notes grid moves the sync
count past those rooms*. Scrolling re-runs NoteGrid's doc-loading effect, which re-requests every
note. If re-requesting a room makes it connect, then re-requesting is what **creates** its
provider - so there wasn't one.

The sequence: a doc created early enough to be caught by a teardown (bootstrap reaches
`setActiveWorkspaceId`, which calls `teardownAllRooms()`, deleting the doc and its provider), and
then nothing re-requests it. NoteGrid's loading effect only re-runs when its dependencies change,
and a room being destroyed underneath it changes none of them. So the note has no connection
until something incidentally re-triggers that effect. That also explains why phones recovered and
desktop did not: a phone fires `visibilitychange` constantly, and plenty of things re-render a
grid you are touching.

**`sweepStuckProviders` handles two distinct failure shapes, and the order matters.** It sweeps
`this.docs` *first*, attaching a provider to any live doc that has none - the first version of
the watchdog only iterated `websocketProviders`, which cannot by construction contain a room with
no provider, so it would have shipped and done nothing for the actual bug. The stuck-provider
pass (unconnected beyond `WATCHDOG_STUCK_MS`) is second, for the other shape.

**Confirmed: it is the doc.** Identical forensics on both a phone and a desktop -
`providerCreations=1 destroys=1 createdWithConnect=false`, and `live: NO PROVIDER (doc GONE
TOO)`. So the room is torn down entirely, which is why a watchdog sweeping live docs could never
rescue it: there is no doc to sweep.

**This is still unfixed, and the obvious fix is a trap.** `DocumentManager.subscribeRoomDestroyed()`
exists so teardown is no longer silent. NoteGrid subscribed to it in 1.21.4 and re-requested any
note whose room had gone. That shipped, and **it broke image loading across the whole app.**

`setExternalRoomAliases` destroys rooms *every time it runs*, and it runs on every
`refreshNoteShareState`. So: the alias refresh destroyed a room, the grid re-requested it, the
room was recreated (under the wrong name, if the alias that justified it was gone), the next
alias refresh destroyed it again, and round it went. An unbounded create/destroy loop, each turn
opening another WebSocket, which saturated the socket budget and left `/uploads/` image requests
queued behind ~90 pending handshakes. Reverted in 1.21.5.

A correct subscriber has to be **bounded** (at most one re-request per room per session) *and*
has to distinguish "torn down because the workspace changed, and this note is still wanted" from
"torn down because this room should not exist any more". Teardown alone does not tell you which,
and guessing is what produced the loop.

**Better still, do not fix this at all — delete the code path.** These rooms only exist because
the grid eagerly opens a doc and a socket for *every note in the workspace* during startup, which
is also the single largest remaining cost of a cold boot (~20 s to open ~96 sockets at the ~7/s
the proxy serves). Load docs and sockets for what is actually on screen and the early-startup
teardown has nothing to catch. The bug goes away as a consequence rather than needing a fourth
attempt at a patch.

**The watchdog was cut back to one case, because the other one did harm.** It originally also
cycled providers that existed but looked stuck - built on a "wedged socket" theory that the
forensics had already disproved (`connects=0 closes=0 errors=0` is a socket never opened, not one
that failed). Shipped anyway, it cycled ~40 rooms four or five times each on a resume,
contributed 10-15 closes and 9-11 errors per room, and that resume ended with **0 of 96 rooms
connected**. What remains is the non-destructive case only: attach a provider to a live doc that
has none. Anything that tears down a working connection in the hope of a better one needs
evidence first.

## A Paused Copy of the App Can Hold a Note's Storage

**Symptom (2026-12-22, Android PWA):** share a photo into a note, leave, share another, and that one
note sits on "Loading editor…" (or the share row on "Adding…") until site data is cleared. Every
other note opens. `?syncDiag=1` showed it plainly: the room under **STORAGE NEVER FINISHED
LOADING**, `destroys=0`, no uncaught error, and `history.length=1` when the share opened the page,
a fresh copy of the app.

**Cause:** a page Android freezes in the background keeps whatever IndexedDB transaction was in
flight when it froze, and with it the lock on that note's database. y-indexeddb opens a readwrite
transaction for every update and for the first read, so the next copy of the app asked for the
same note and queued behind the frozen one for ever: no error, no timeout, nothing. Playwright
reproduces it exactly by freezing a page (CDP `Page.setWebLifecycleState`) that holds a write on one
note's database: a second page sits on "Loading editor…" for that note only. Firefox has the same
bug filed; Chromium treats frozen pages as inactive, which evidently doesn't cover this.

**Fix:** `src/core/yIndexeddb.ts` is our copy of y-indexeddb 9.0.12 (MIT, same storage layout) with
`pause()`/`resume()` built on `src/core/pausableWrites.ts`. On touch devices only (`pointer: coarse`, where Android freezes a backgrounded copy and a share opens a second; desktop saves exactly as before), DocumentManager pauses every room's
provider on `visibilitychange` → hidden, `pagehide` and `freeze`, resumes on visible, `pageshow` and
`resume`, and creates rooms paused while hidden. While paused nothing opens a transaction: updates
wait in memory (written back as one merged update on resume), and the first read and compactions
wait too. A hidden page runs for a while before it's frozen, so what was in flight finishes and the
frozen page holds no lock. Nothing that matters is lost: nobody edits a hidden page, and what
arrives from others while it's hidden is on the server. Verified in Playwright: typing while
(faked) hidden starts no transactions on the note's database, coming back writes one, and a page
frozen after going hidden no longer blocks a second page; an item typed offline, then the page hidden at once and hard-killed, is in the note's IndexedDB on relaunch; and a desktop (non-touch) page still writes while hidden.

**The gap that's left:** transactions created *before* the page went hidden still need a moment to
finish. Normally there's plenty (the user spends seconds in another app), but it isn't a hard
guarantee. If the report ever shows the room stuck again, the next step is the safety net we
discussed and didn't build: let a room waiting on its storage resolve once the server's copy has
synced, so the note opens from that.

**Also changed:** the package rejected a promise nobody catches when a database couldn't be opened
or read, so it emitted neither `synced` nor `error` and the room waited for ever. Our copy emits
`error`; `waitForSynced` records it (`storage FAILED` in the diagnostics) and resolves, so the room
carries on as a no-local-copy stub and fetches the server's copy like a fresh install would.
Bubble view's cross-workspace viewer and PDF markup still use the package.

## Diagnosing an Unexpected Reload

The app can restart for three reasons, and before the boot forensics existed they were
indistinguishable in the log — which is how a session-restore fix once got built on an assumption
instead of evidence. Turn the service-worker debug toggle on in Preferences, reproduce, then use
**Copy log**. Every boot writes an `init` entry; what sits immediately *before* it is the answer:

| Preceding entry | Cause |
|---|---|
| `RELOAD_controllerchange` | A new service worker claimed the page and reloaded it. App's fault. |
| `RELOAD_network` | A version mismatch forced a navigation. App's fault. |
| `applyPwaUpdate-manual` | The user accepted the update banner. Working as intended. |
| nothing, plus a gap in `msSinceLastSeen` | Something outside the app killed the process. OS, not us. |

Each `init` carries the signals needed to tell those apart without guessing:

- **`wasDiscarded`** — Chrome's own answer to "did the browser drop this page to reclaim memory and
  is now restoring it". `null` where unimplemented (Safari), which is itself informative.
- **`sessionSurvived`** — a tab discard keeps `sessionStorage`; a full process kill does not. This is
  what separates the two.
- **`msSinceLastSeen`** — `markPwaAlive()` stamps localStorage every 15s while visible, and on
  `pagehide` and on backgrounding. The gap is how long the app was away before it booted.
- **`navigationType`** and **`buildTag`** — reload versus fresh navigation, and whether the running
  code is the deployed code.

The heartbeat writes unconditionally rather than behind the debug flag, deliberately: a few bytes
every 15 seconds costs nothing, and the point is to have the evidence already when a report arrives
rather than needing to reproduce it first. It only runs while visible — a backgrounded page should
not be writing storage, and the gap while hidden is the thing being measured.

**Don't conclude "the OS killed it" from a bare `init` alone** without checking `msSinceLastSeen`
and `sessionSurvived`. An ordinary cold start looks identical otherwise, and that ambiguity is
exactly what previously sent a diagnosis the wrong way.

## PWA Version Changes

**Where the version comes from.** `version` in `package.json` is the only place it's written. `vite.config.ts` puts it into the app as `__APP_VERSION__`, along with `__BUILD_TAG__`, four random characters made fresh every time Vite starts. Both show in Preferences → About, and they're the first thing the app logs.

**Use the build tag to check what's running.** The version rarely changes between two builds of the same work, so it can't tell you whether a phone picked up the one you just made. The tag can.

**How an installed app updates.** The browser notices that `sw.js` is different, installs the new service worker, and the app offers the update. The app also asks the server for `/api/version`, because iPhones are unreliable about the first part. Cached files are kept under the app's version, so a new release starts clean.

**Android always shows version "1" under App info.** That number belongs to the wrapper Chrome builds around the app, and nothing in our manifest can change it. `version` and `version_name` are fields for Chrome *extensions*; browsers ignore them in a web app's manifest. We had them for a long time. Don't bring them back.

**In development**, a service worker runs so that notifications can be tested from an installed app, but it never answers a request from its cache (`IS_DEV_BUILD` in `src/sw.js`). An ordinary browser tab unregisters it.

**Home-screen shortcuts and Share to Freeman Notes** are both manifest entries (`shortcuts`, `share_target` in `vite.config.ts`) that open the app with a parameter, acted on once the app is signed in and knows its workspace: `?shortcut=` by `useLaunchShortcut.ts`, `?share=<id>` by `sharedInbox.ts`. A share is a multipart POST to `/share-target` that the service worker answers itself (`receiveShare`): it puts the title, text, link and files in the `freemannotes-share-inbox` IndexedDB and redirects to `/?share=<id>`. Nothing reaches the server, so sharing works offline and waits out a sign-in. This one route is answered in dev too, ahead of the `IS_DEV_BUILD` early return, since it caches nothing. The app takes the share out of IndexedDB as it reads it (so a reload can't make a second note) and shows the "Save to" screen (see below); New note opens the new-note editor already filled in: links become link previews, photos and documents go on the normal upload queues (`shareDraftFiles.ts`), and anything else is named in a message. The accepted document types must match `NOTE_DOCUMENT_ACCEPT` (`noteDocumentTypes.ts`); `tests/share-target.test.js` checks that, and that the SW and the app agree on the database name. **The server has a fallback** (`server/shareTargetFallback.js`, ahead of the method guard; proxied in dev): the phone fetches the new manifest, and so offers us in the share sheet, before it switches to the new service worker (which waits for the update prompt), so the first shares after an update reach the server. It reads the text fields, drops and counts the files, and redirects to `/?share=inline&shareTitle=&shareText=&shareUrl=&shareFiles=`, which `readInlineShare` picks up; the user is told to reopen the app and share the files again. Shortcut order matters: Android shows only the first three, because Chrome adds its own "Site settings" as a fourth. Android picks up manifest changes when it next refreshes the installed app (up to a day, or reinstall); iPhones support neither feature for home-screen apps.

**Sharing into an existing note.** Android allows one share target per app, so where a share goes is chosen in the app: `useShareIntoNote.ts` (in `src/components/Share/`) takes the arrival and shows `ShareDestinationScreen`. A page opened by a share address gets `ShareArrivingCover` (the screen's top bar and summary card, "Getting what you shared…") from its first signed-in render, so the grid never shows first and the screen doesn't land on top of it a beat later; `useShareTarget` reports `gone` for a share that's no longer in the inbox (a reload), so the cover can come down and take its Back entry with it. The screen is a full screen (not a sheet, so the keyboard can't resize it under the user's thumb) with New note, recent destinations (`shareDestinations.ts`, localStorage, per user), the current workspace's notes read from the grid's render snapshot, and a search over every workspace. The screen is built to hold still: the recent and workspace lists are read once when it opens; search results for the same query keep their places as later batches land (`stableResults.ts`; only typing re-sorts); and a note that can't take the share stays in place, greyed, with the reason (view-only, or a drawing for a share with text). Search results carry `canEdit` for that: the server works it out from the workspace role and each share's role (`buildAccessibleDocContext`), and the on-device search from the active workspace's role and the placement's role. Picking a note switches workspace if needed (with `keepOverlays`, because on a phone the switch otherwise steps back through history and would pop the screen's own `__shareDestination` entry), waits for App's workspace id to change rather than a timer, checks the note's room resolves to the row's `docId` (a shared alias only does once the shares are read), and for text **waits for the note's real content before writing** (`waitForRealNote`): writing into an empty stub would put "the end" at the top once the server's copy merged. Offline with the note not on the device, the row says so and the share stays put. `shareIntoNote.ts` only ever inserts: new paragraph elements after the last one, new checklist rows on the end (then `removeCompletedDuplicates` per row, as typing does), never a read-modify-write of the whole fragment, because the note may be open elsewhere. The screen's history entry is taken off before the note opens, waiting on that popstate, or the late Back would close the editor just opened. The note opens at the bottom through a one-shot request (`noteScrollRequest.ts`) NoteEditor takes on open.

**Cutting a release** is the maintainer's job. `npm run release:patch`, `release:minor` and `release:major` bump the version, commit and tag it, **and push both**. A pushed tag publishes a container image, so don't run one to see what it does. Versions have no "v", and the last number stays a single digit: `1.9.9` is followed by `1.10.0`.

---

## Native Platform Companions

The `platforms/` directory contains companion utilities for Android, iOS, and browsers. These are **not ports of the full notes app**. They are lightweight clipboard conversion tools that integrate with each platform's native share/selection system and allow users to convert copied text between Markdown and Rich Text formats.

```
platforms/
  android/          — Android text-selection action (Kotlin)
  ios/              — iOS Share Extension (Swift)
  browser-extension/— Chrome/Firefox extension (MV3)
  shared/           — TypeScript entry point for the shared JS bundle
```

### Architecture overview

All conversion logic lives in one place: `src/core/clipboardConversion.ts`. It isn't tied to the app's screens, but it does need a browser's `DOMParser`, and it brings the editor's schema with it, so the bundle is close to 3 MB.

Each native platform runs this logic through an embedded WebView (Android) or WKWebView (iOS). The flow on every platform is identical:

1. **Get text** — receive the selected or shared text from the OS
2. **Run converter** — call `globalThis.FreemanClipboardConverter` inside the WebView using the bundled JS artifact
3. **Write clipboard** — put the converted Markdown or Rich Text result onto the system clipboard

Platform code is intentionally thin. If it does more than those three steps, it belongs in the shared TypeScript instead.

### Building the shared JS bundle

Before building any native app you need to produce the standalone JavaScript bundle that the WebView loads. The entry point is `platforms/shared/clipboard-converter-global.ts`, which re-exports the functions from `src/core/clipboardConversion.ts` and attaches them to `globalThis.FreemanClipboardConverter`.

Use any bundler that can produce a self-contained IIFE or ESM file from TypeScript. With esbuild:

```bash
npx esbuild platforms/shared/clipboard-converter-global.ts \
  --bundle \
  --format=iife \
  --outfile=clipboard-converter.bundle.js
```

The output file (`clipboard-converter.bundle.js`) must then be placed in each platform's asset directory before building that platform:

| Platform | Asset path |
|---|---|
| Android | `platforms/android/app/src/main/assets/clipboard-converter.bundle.js` |
| iOS | Add to the Xcode target as a bundle resource; load via `Bundle.main.path(forResource:ofType:)` |
| Browser extension | Bundle directly into `background.js` (or load as a separate asset) |

### Android

**Requirements:**
- Android Studio (Hedgehog or later recommended)
- Android SDK — minimum API level 23 (Android 6.0) for the `PROCESS_TEXT` intent; WebView is bundled with the OS
- Kotlin (handled automatically by Gradle)

**What the app does:**

Registers two activities (`CopyMarkdownActivity`, `CopyRichTextActivity`) that appear in the Android text-selection popup ("Copy Markdown" / "Copy Rich Text") whenever the user long-presses text in any app. Each activity:

1. Receives the selected text via `Intent.EXTRA_PROCESS_TEXT`
2. Loads `clipboard-converter.bundle.js` from the APK's assets into a headless `WebView`
3. Calls `FreemanClipboardConverter.prepareConvertedClipboardPayload(...)` via `evaluateJavascript`
4. Writes the result to the system clipboard and finishes

**Build steps:**

1. Generate the bundle (see [Building the shared JS bundle](#building-the-shared-js-bundle)) and copy it to `platforms/android/app/src/main/assets/`.
2. Open `platforms/android/` in Android Studio.
3. Sync Gradle (`File → Sync Project with Gradle Files`).
4. Run on a physical device or emulator (`Run → Run 'app'`).

To test: open any app with selectable text, long-press a word, tap the overflow (⋮) in the toolbar, and "Copy Markdown" / "Copy Rich Text" should appear.

**Package:** `com.freemannotes.clipboard`

### iOS

**Requirements:**
- macOS with Xcode 15 or later
- An Apple Developer account (free tier is sufficient for device testing via Xcode)
- iOS 14+ deployment target (uses `UIKit`, `WKWebView`, `UniformTypeIdentifiers`)
- Swift (no Objective-C)

**What the app does:**

Implements a **Share Extension** (`ClipboardConvertExtension`) that appears in the iOS Share Sheet when sharing or selecting text. The extension:

1. Receives the shared text via the extension context's input items
2. Loads a hidden `WKWebView` and injects `clipboard-converter.bundle.js`
3. Presents two buttons: "Copy Markdown" and "Copy Rich Text"
4. On tap, calls the appropriate converter function via `evaluateJavaScript`, writes the result to `UIPasteboard.general`, and dismisses

**Build steps:**

1. Generate the bundle (see [Building the shared JS bundle](#building-the-shared-js-bundle)).
2. Open `platforms/ios/` in Xcode (or create an Xcode project targeting the `ClipboardConvertExtension` directory).
3. Add `clipboard-converter.bundle.js` to the extension target's bundle resources (drag into the Xcode project and ensure "Copy items if needed" and the extension target are checked).
4. Set the deployment target and signing team in the target settings.
5. Build and run on a simulator or device.

To test: share text from Safari or Notes to the extension, or long-press text and choose "Share…".

**No server dependency.** The extension runs fully offline. It never contacts the Freeman Notes backend.

### Browser extension

**Requirements:**
- Chrome, Edge, or any Chromium browser (Manifest V3); or Firefox with MV3 support
- No build step required for the extension shell itself — `background.js` and `content-script.js` are plain JavaScript files

**What the extension does:**

Adds "Copy Markdown" and "Copy Rich Text" items to the browser right-click context menu on any selected text. The `background.js` service worker handles the context menu events; `content-script.js` runs in page context to access the selection's HTML (needed for Rich Text conversion).

**Load the extension in Chrome for development:**

1. Generate the bundle if you need updated conversion logic and include it in `background.js` or load it as an importable module.
2. Go to `chrome://extensions/`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `platforms/browser-extension/`.

The extension will appear immediately. Right-click any selected text on a webpage to see the "Copy Markdown" / "Copy Rich Text" menu items.

**Permissions used:** `contextMenus`, `activeTab`, `scripting`, `clipboardWrite`.

### Adding or changing conversion logic

All conversion behavior — Markdown rendering, Rich Text → Markdown, format detection — lives in `src/core/clipboardConversion.ts` and its dependencies in `src/core/`. Editing that file automatically affects all three platforms on the next bundle build.

The shared entry point (`platforms/shared/clipboard-converter-global.ts`) only re-exports the public API. It should not contain logic.

If you add a new conversion function:
1. Export it from `src/core/clipboardConversion.ts`
2. Add it to the `api` object in `platforms/shared/clipboard-converter-global.ts`
3. Rebuild the bundle
4. Update each platform to call the new function if needed

---

## Moving Code Out of App.tsx

`src/App.tsx` reached 15,293 lines and was never meant to be. The project's rule from the start
was component-scoped files, and it slipped. It is being taken apart one self-contained piece at a
time ("carved"), and the method matters more than the speed:

1. **Pick a cluster that only talks to itself.** State names group by subject (`auth*`,
   `bubble*`, `import*`), and a group nothing else reads is the easy case.
2. **Write the end-to-end journey against the existing code first**, and run it with
   `--repeat-each=10`. A test written after the move only proves the move agrees with itself.
3. **Move the code and change nothing else.** No rewording, no translation fixes, no tidying,
   however tempting. A move with a behaviour change mixed in is a diff nobody can check. Those
   fixes get their own commits.
4. **Run the same journey, unedited, ten more times**, then the unit tests, the type-check error
   set and the build.

**Component or hook? It depends on whether App reads the state.**

- If nothing outside the piece needs its state (the two password dialogs), make it a component
  that owns its state, and have App mount it only while it's open. Fresh state on every open,
  with no reset logic to forget.
- If App needs the result (the sign-up photo, which App's submit uploads), keep the state in a
  custom hook that App calls, and make the component plain markup that takes the hook's value.
  The tempting alternative, a component that owns the state and reports it upward, leaves two
  copies of the same thing, and they will disagree eventually. For the photo, that meant a
  released picture still referenced in App and an "upload failed" error for someone who never
  picked one.
- If App reads only *whether it's open* (to highlight the button that opened it, say), App keeps
  that, and everything that exists only while it's open moves into the component: refs,
  document-level listeners, positioning. The Bubble view colour picker is the example. Its
  outside-click listener used to sit in App behind an `if (!open) return`; in the component it is
  attached on mount and removed on unmount, which is the same thing said by React instead of by
  hand.

Hooks inside a custom hook still run as part of App's render, so React sees the same hooks in the
same order either way. Call the custom hook after everything it takes is declared and before
anything reads what it returns, which is usually where the original `useState` calls were but not
always: `useGlobalSearch` needs `viewMode`, declared a couple of hundred lines after the search
state used to be, so it is called just after `viewMode` instead. **Never move it below App's early
`return`s**: that changes the hook count between renders (React error #310), and the result is a
blank white screen.

**When a lot of props cross, give each the name it already had in App.** A markup move out of App
routinely hands over twenty or thirty values, several of the same type: a few booleans, some
string-or-null ids, a handful of setters. The type checker accepts any two of those swapped, and a
swap throws nothing. Keeping every prop's name identical to App's variable, passed as
`name={name}`, leaves nothing to swap, and a generated prop list keeps it that way. See
`SidebarWorkspacesMenu`.

**Plain helpers above `App` are the exception to step 2.** Types, constants and functions that sit
outside the component have no render timing to get wrong, and the type checker is the stronger
guard for them: a misspelled name or a missing import fails every time, where a browser test only
fails if it happens to reach that line. They move with the type check, the unit tests, the build
and one full browser run. The one thing the type checker cannot see is *when* module-level code
runs. Code at the top level of `App.tsx` runs after all of its imports have loaded; the same code in
a new module runs part-way through them. So anything that **does** something at load time (reads
`history.state`, touches the URL, writes storage) stays in `App.tsx`, as the overlay-restore read
does.

## The Screenshot Demo

`npm run demo:fill` builds a separate copy of the app with nine made-up people in it: a family, a small
electrical contractor, and some friends going camping. They have workspaces, labels, collections, shared notes,
mentions, reminders, unanswered invitations and an inbox with a past. It takes under a minute. `npm run demo` then
runs it on <http://localhost:27030>, using whatever is in `dist/`, so build first.

| Command | Does |
|---|---|
| `npm run demo:fill` | Fills an empty demo. Add `-- --start-over` to wipe it and fill it again |
| `npm run demo` | Runs it until Ctrl+C |
| `npm run demo:save` | Keeps one copy of everything, hand-added photos and drawings included |
| `npm run demo:restore` | Goes back to that copy |

The accounts and their shared password are in `demo-data/GUIDE.md`, along with the notes that are waiting for a photo,
a PDF or a drawing. `demo-data/` is ignored by git and by Docker.

How it's put together (`scripts/demo/`):

- **Nothing is written to the database behind the app's back.** People register, invite and accept through the API, and
  notes go in over the same sockets a browser uses, built by the real `noteModel.ts` (`appCode.cjs` bundles it for Node).
  So the inbox, the bell and the access rules are the app's own. The one exception is `history.cjs`, which moves dates
  into the past afterwards.
- **The content is plain text** in `scripts/demo/content/`, in a small markup explained at the top of `writing.cjs`.
- **It borrows the database server from `.env`, and only ever touches `freemandemo` and `freemandemo_saved`.** That
  login can usually drop every other database on the server too, so the two names are constants and everything that
  drops or copies checks them first. Don't make them configurable, and don't write a test that calls the dropping
  functions with a real name to prove they refuse: if the check ever broke, the test would do the damage.
- **Email, push and Redis are blanked out**, and every address is `@example.com`.
- **Starting over refuses if you've added anything by hand.** It compares the demo with `filled.json`, its own record of
  what it made.

A bug fix doesn't need a refill: rebuild and run it again.

## Running Tests

```bash
npm test               # the suite alone
npm run verify         # the whole gate: tsc error-set diff + tests + a throwaway build
npm run verify:fast    # same, minus the build (~20s faster)
npm run verify:accept  # re-record the tsc baseline after genuinely fixing errors
```

**Use `npm run verify` before every commit.** It replaced a three-command ritual plus a comparison done by eye, and the comparison was the part that got skipped.

The tree carries a pile of pre-existing `tsc` errors, so "did the type-check pass" is not a question anyone can answer usefully here — the only meaningful check is **whether the error *set* changed**. Counting is actively misleading: two errors can cancel out and the total holds steady while something real broke. So `scripts/verify.cjs` normalises each error (strips line/column so moving code around isn't 72 new errors and 72 fixed ones), compares against the committed `scripts/tsc-baseline.txt` as a multiset, and prints only the difference. New errors fail the gate; errors you fixed pass it and tell you to run `verify:accept` so the gain is locked in and can't silently regress.

The build goes to a temp directory on purpose: building into `dist/` while a production-style server is running fails `EPERM` on Windows and can leave `dist/` empty, which presents as a completely broken app.

Tests live in the `tests/` directory. The test runner is Node's built-in `node:test`; TypeScript source files are required directly via `ts-node/register/transpile-only` (no separate build step).

**A TS module is only testable if it doesn't drag the client graph in with it.** `ts-node` here transpiles to CommonJS, and several client dependencies are ESM-only (TipTap most notably), so requiring a module that reaches them fails with `exports is not defined` — not a type error, not your test's fault, and it will not be obvious. `mergeSearchResults` was moved out of `offlineSearch.ts` into `src/core/searchResultMerge.ts` for exactly this reason: the function that decides whether a bad network costs you your search results deserved real tests, and its old home transitively imported Yjs, TipTap and the IndexedDB stores. If a pure function is worth testing, give it a module whose only imports are `type` ones — those are erased at compile time, so the module has no runtime dependencies at all.

### Testing a sync or merge bug: don't go to the shop, write three Y.Docs

**A multi-user merge bug does not need multiple devices, a bad connection, or a reproduction you can't summon.** CRDT convergence is pure logic. `tests/checklist-convergence.test.js` is the pattern: N `Y.Doc`s, each with an `online` flag, a `syncAll()` that exchanges state between whichever ones are "online", and assertions that they converge without duplicating anything.

It was written for a report that had taken weeks to see twice — three people on one shared checklist in a warehouse with no signal, every label coming back repeated once per person — and it reproduced the bug deterministically, in milliseconds, on the first run. The counts matched the report exactly (three shoppers, three copies). Reach for this before reasoning about a merge from the source; the odds here are not good (see [Reporting a Layout Bug](#reporting-a-layout-bug) for the same lesson in a different subsystem).

Two things make the difference between a harness that proves something and one that just agrees with you:

- **Use the real functions wherever they'll load.** `y-prosemirror` and `prosemirror-model` both load in Node fine, so the conversion at the heart of that bug is exercised for real; only the four-line wrapper around it is mirrored. Where a module genuinely can't be loaded (see the paragraph above — `richText.ts` and `noteModel.ts` both fail under ts-node), bundle it first with `scripts/testing/bundleClient.cjs` (see [Import and Export](#import-and-export)). If even that won't do, transcribe the operation **and** add a block that reads the real source and asserts the pattern is still there. Otherwise the harness quietly keeps describing code that no longer exists.
- **Keep the broken version around.** That file still contains the old clear-then-insert in one `REGRESSION GUARD` test, which reproduces the original bug on demand. A comment hopes the next person reads it; a failing test tells them what they just re-broke.

**The lesson worth carrying out of it: "the CRDT merged it wrong" is almost never true.** Yjs converges, and merging never duplicates — that's the entire point of the data structure. So duplication means something *other than* the merge is creating nodes, and the thing to suspect first in this codebase is a helper that clears a shared Y type before rewriting it. Clear-then-insert is only a replace on one client; across two, each client's delete cancels only what that client can see and both inserts survive.

**UI copy lives in three places and `tests/locale-parity.test.js` enforces it**: `src/locales/en.json`, `src/locales/es.json`, and `FALLBACK_MESSAGES` in `src/core/i18n.tsx`. `t()` falls back English → key name, so a missing translation never crashes — which is exactly why this needs a test rather than trust, and four keys had already drifted out of Spanish before it existed. It also checks that `{placeholder}` tokens survive translation, since a string that loses its `{n}` silently drops the number at runtime. `public/locales/` is deliberately not checked: it's a legacy URL-served copy, not the runtime source.

### End-to-End Smoke Journeys

```bash
npm run test:e2e         # headless, what you'd run before committing
npm run test:e2e:ui      # Playwright's visual runner — watch it click through the app
npm run test:e2e:headed  # a real visible browser window
```

One-time setup, since the browser binary and the credentials aren't in the repo:

```bash
npx playwright install chromium
```

Then add a **dev-instance** account to your gitignored `.env`:

```dotenv
E2E_EMAIL=you@example.test
E2E_PASSWORD=whatever-you-set
```

There is no committed default and there must never be one — this repository is public, and a password in a tracked file is a password in everyone's hands however disposable the account is. Point it at your development database, never production: these journeys create and delete real notes.

The runner starts `npm run dev` itself and shuts it down afterwards, so you don't need a server already up — though it will reuse one if you have it running. It forces `VITE_DEV_HMR=0` for the run, and that's load-bearing rather than tidiness: Vite's dev client calls `location.reload()` whenever its HMR socket closes, with no way to opt out, so without it a reload can land mid-assertion and present as a random failure.

**What this suite is for, and it's narrower than it looks.** One job: catching the app failing to boot, render or persist. Above all React error #310 — *"Rendered more hooks than during the previous render"* — which `App.tsx` invites, because it holds roughly 700 hook calls above a set of early `return`s for the unauthenticated states, and React requires every one of those hooks to run in the same order on every render. Move one across an early return and React throws, the tree unmounts, and you get a white screen.

So the most valuable thing in `e2e/` isn't any assertion we wrote. It's the auto-fixture in `e2e/support/fixtures.ts` that **fails a test on any uncaught page error**, whether or not that test thought to look. Without it, `page.goto()` resolves, the document exists, and a test checking "the login form is visible" passes happily while the app is dead a moment later on another route.

`console.error` deliberately does *not* fail a test, and that's a judgement call rather than laziness. This app is offline-first: it fires requests that are *expected* to fail and logs about it. A suite that goes red for healthy behaviour is a suite everyone learns to ignore, which is the one outcome worth avoiding. Console errors get attached to the report instead, for when something else has already gone wrong.

**What this suite is deliberately NOT for: mobile.** We spent a day on that in July 2026 and got nothing. Real soft-keyboard `visualViewport` geometry doesn't simulate in a headless browser; `hasTouch: true` silently forces the entire mobile app shell regardless of viewport width, so you can't have "desktop toolbar plus real touch" in one context; and the mobile formatting toolbar only mounts once a real on-screen keyboard has resized the viewport, which automation can never cause. Worse than useless — a Playwright "reproduction" of a mobile keyboard bug actively pointed away from the real cause, which was found by reading code. **Mobile is verified by a human on a real Android device, and that is not a gap in this suite.** Desktop boot/render/persist, by contrast, is deterministic logic and exactly what a browser harness is good at.

Five conventions that keep it from rotting:

- **Selectors key on structure, never on visible text.** `form.auth-form input[type="email"]`, not `getByLabel('Email')`. Every user-facing string is supposed to go through `t()` and the app ships English and Spanish, so a test written against English copy breaks on a locale change or a reworded button. Structural selectors also survive the constant copy edits.
- **No retries, and a hard rule: a test that can't pass ten runs out of ten gets deleted, not retried.** `retries` is `0` in `playwright.config.ts` on purpose. A retry turns a flaky test into a green tick, and a suite you've learned to re-run is a suite you've learned to ignore. `--repeat-each=4` is the cheap way to check a new journey before committing it.
- **Fake a server's answer only when the real one would cost something.** The password-reset journeys send a made-up token to the real endpoint, because the server can only ever refuse it. The one journey that needs a *yes* fakes the 200 with `page.route`, since the honest alternative is resetting the test account's password on every run. A faked response proves the client handles that answer and proves nothing about the server, so use the real endpoint whenever it's safe to.
- **Mind the server's rate limits, because tripping one looks exactly like a broken app.** They're in-memory, per IP, and count refused attempts too (`server/rateLimit.js`): 30 sign-ins per 15 minutes, 40 invite accepts, 10 forgot-password requests, and so on. A journey that signs in five times, run `--repeat-each=10`, passes for the first 25 tests and then "fails" every remaining one on a sign-in screen reading *Too many requests*. Where signing in is only the way to the screen under test, use `loginReusingSession()` from `e2e/support/app.ts`, which signs in once per worker and reuses the cookie; keep plain `login()` for journeys that are about signing in. If you've already tripped one, restarting the dev server clears it, or wait out the window.

- **Check the dev server didn't restart under a failed run before blaming the code.** `npm run dev:server` runs `node --watch server.js`, and on Windows that watcher restarts the server now and then with no file changed. Usually it comes back and costs one test a 502 at sign-in; occasionally the restart fails outright (`Failed running server.js`) and every test after it fails the same way. Count `Restarting` in the server's output before and after a long run, and redo a run that lost a test to one. (Running `node server.js` directly to dodge the watcher hasn't really been tried yet. The one attempt ran it on port 27017, which on that machine is MongoDB's port, so every sign-in went to the wrong server and reset with no log. That says nothing about the idea itself. If you try it, pick a port nothing else is using.)

Also worth knowing before writing a journey that cares which workspace it starts in: it may not be the one you expect. A few seconds after start-up the app quietly activates each of your other workspaces on the server to preload them, then activates yours again. A test that finishes inside that window (and plenty do) leaves the server remembering the other one, and a fresh browser context, with no device-side choice of its own, signs in there. Find rows by their `is-active` class, not by assuming position.

`fullyParallel` is off and `workers` is 1, because every journey logs into the same account against the same database and two of them creating notes at once would fight over the note grid and the Yjs registry. Parallelism would buy seconds and cost a trustworthy suite.

## Import and Export

**One Markdown converter each way, and they have to agree.** `src/core/markdown/` holds the grammar (`markdownParser.ts`, which paste uses too), the reader (`fromMarkdown.ts`) and the writer (`toMarkdown.ts`). There used to be four converters and no two agreed on what `__text__` meant. `tests/markdown-round-trip.test.js` writes and rereads 4,000 made-up notes, so teach it any new formatting you add. Copying out of a note still goes through Turndown (`clipboardConversion.ts`).

**A paragraph is a line here.** The editor gives paragraphs no gap, so a Markdown line break comes in as a new paragraph and a Markdown blank line as an empty one. Export does the reverse.

**Export** (`src/core/export/`, `server/workspaceExport.js`): the server hands over the notes as they are and the browser writes the files. Anything that can't be fetched is named in the ZIP and on screen. The server merges a note's saved copy with its live one, because a room counts as open before it has loaded.

**Import** (`src/core/import/`, `server/workspaceImport.js`): each file in `platforms/` turns one app's export into `ParsedNote`s, and everything after that is shared. To add an app, write the parser, add it to `parseImport.ts` and `detectPlatform.ts`, and add a made-up export to `tests/import-platforms.test.js`.

- `sourceKey` says which note this was in the other app. It must stay the same from one export to the next, because it's what stops a second import from doubling everything.
- Every request can be sent twice. A note that already exists is never written over.
- Photos go through the ordinary upload queue. `files_pending` stays set until they're in it, so an import that dies in between gets its photos on the next run.
- To change a room from the server, use `changeRoom` (`server/roomWriter.js`). Writing only to the database gets undone by the next open tab that saves.
- **Imported notes are placed by when they were made**, each just above the first note in the workspace that's older (`placeByDate`, `server/workspaceImport.js`). Not by last edited: Freeman places its own notes by creation (a new one goes on top, editing doesn't move it), and the two only interleave sensibly if both sides use the same date. A note with no date goes on top, in the order sent, as every import did before.
- **The "where they came from" label** is just one more label added to every note in `runImport.ts`, so making it, finding it by name and undoing it all go through the same code as the labels the notes brought with them. It goes on NEW notes only, and is only made (in a second `prepare` call, which the server treats as adding to the same import) once at least one note turns out to be new. Notes already here from an earlier import of the same export are never touched, and re-importing something already imported doesn't leave an empty label in the sidebar.

**Evernote** (`platforms/evernote.ts`, `platforms/enml.ts`) is read by hand rather than with an XML parser, because nearly all of a big `.enex` is base64 and a file is only decoded if it's uploaded. Each note's body (ENML) is turned into Markdown and read by the same converter as everything else. Evernote has written to-dos and code blocks two ways over the years (`<en-todo>` / `<pre>` in old notes, `--en-todo` / `--en-codeblock` styles in new ones), and real exports mix both, so both are tested. Pictures are left out of the text and every attachment goes on the note instead, since photos sit beside a note here.

**Joplin JEX** is a tar of the RAW export, read by hand in `src/core/import/readTar.ts` (ustar headers, GNU `L` and PAX `x` long names) and fed to the same RAW reader. Each file stays a slice of the original Blob until it's uploaded. Don't look a photo up by `id + file_extension` alone: Joplin leaves `file_extension` blank for some resources while the saved file still has one, so `joplin.ts` finds it by its 32-character id first.

**Testing code that reaches `richText.ts` or `noteModel.ts`:** ts-node can't load either. `scripts/testing/bundleClient.cjs` bundles them first, so a test can use the real note schema.

## Global Search

**Local and remote results are independent, and that is the whole design.** The device's own index and `/api/search` run as two separate requests; whichever answers first is rendered, the other is merged in by `mergeSearchResults` when it arrives. They used to be a single `Promise.all`, which made the local results hostage to the network: one rejected fetch discarded an offline result set that had already resolved, blanked the list, and printed the raw DOMException (`"signal is aborted without reason"`) in its place. If you touch this effect, the invariant is that **a network failure must never remove a result that is already on screen**.

Three rules fall out of that, all of them learned the hard way:

- **The search effect restarts only for what should start a new search**: the query, who's signed in and which workspace, going offline, and the view. The lists it reads (shared placements, collections, labels, the manager, the workspace name, `t`) come through `searchInputsRef`, **never** its dependency array. They used to be dependencies, and online they're replaced constantly (every `refreshNoteShareState` sets `sharedPlacements` twice, and it runs on every workspace socket event and push), so an idle search kept aborting the server request and starting over: "Loading…" blinking and the count going 30 → 18 → 12 → 30 with nobody typing. Offline nothing replaces them, so it never showed there.
- **The quick in-memory pass can't overwrite the full result.** `searchLoadedNotes` can resolve after the device index has already published; `fullResultsShown` keeps its shorter list off the screen.
- **`searchResultsBusy` means "nothing to show yet", not "a request is open."** Otherwise the header reads "Loading…" over results rendered beneath it for the whole length of the timeout.
- **An empty local result is not an answer while the server is still being asked.** Publishing it flashes "0 notes" and then contradicts itself. `publish()` holds an empty merge back until everything has settled.
- **A superseded query is aborted**, via an `AbortSignal` passed to `searchNotes` and `remoteAbort.abort()` in the effect cleanup. This is what makes `SEARCH_REMOTE_TIMEOUT_MS` (12 s) safe; without it, a long deadline piles abandoned searches onto the bad connection that motivated it. `requestName: 'global-search'` tags those requests in the `NETWORK_REQUEST_*` telemetry so the timeout can eventually be set from measured latency rather than judgement.

**Opening a result closes the phone's search bar, by taking its history entry away.** Search pushes an entry of its own (`openMobileSearch`). Whatever a result opens has to leave no trace of that entry behind, or closing the thing lands back on an empty, open search bar:

- A note result replaces the search entry with the editor (`handleSearchResultSelect`, `replaceTop`), so Done steps back past both.
- A picture or document result goes through `openAfterClosingMobileSearch`, which steps back off the search entry (`history.back()`) and opens the viewer from a one-time `popstate` listener once that has landed. The viewer then pushes its own entry where the search's was. **Don't "simplify" this to repainting the search entry as closed.** That was tried in the same fix, and it leaves a second copy of the grid's entry, so the next Back visibly does nothing (caught by the end-to-end run). Picture and document results used to clear only the text, and the picture result opened the note's whole image browser instead of the picture.
- A link result opens its tab first (browsers block a window opened after the tap) and closes the search bar after.
- A picture opened from search is `SearchImageMatchViewer`: that picture, the note's other matching pictures behind the arrows, and the matched text over the bottom (`NoteImageViewer`'s `caption`) with the searched word marked.

**The X on the Documents / Images / Archive / Trash chip leaves the view, and everything on top of it.** On a phone the view has history entries of its own ([grid] [Documents], plus [Documents + search] with search open). `exitSpecialSidebarView` steps back off all of them until it reaches the grid's, via `exitingSpecialViewRef`, which the popstate handler checks first: entries still in the view are skipped without being drawn (no gallery flash), and the landing entry is rewritten to show notes. It used to repaint only the top entry, so the search bar stayed open and the [Documents] entry under it survived; closing search or pressing Back brought the gallery straight back. If the view turns out to be the bottom of the app's history (a restored session), it stays in the app on the grid rather than asking to exit.

Checked end to end in a phone-sized "installed" browser (standalone faked) against a temporary backend: chip X then Back gives "Press back again to exit"; picture result, close (either Back), then Back gives it too. **In dev, the first Back on a fresh grid shows no exit prompt**: React StrictMode runs the root-guard effect twice and pushes two guards. Production pushes one. Don't chase it.

**Find in note: a note opened from a result marks what was found.** `handleSearchResultSelect` keeps `{ noteId, query }` in App (`noteFind`) and the editor gets it as `findQuery`; it's dropped the moment a different note (or none) is open, so a later normal open shows nothing. The pieces:

- **Matching** is `findTextMatches` in `src/core/noteFind.ts`, the same rule as the results' own `SearchHighlight` (trimmed, case ignored, non-overlapping), so the note marks what the snippet marked. It lower-cases one character at a time so positions survive letters like "İ".
- **Rich text** (the body, and a checklist row being edited) gets `NoteFindMarks` (`src/core/noteFindMarks.ts`), a ProseMirror decoration plugin in every editor `createRichTextExtensions` builds. **Decorations, never marks**: nothing is written into the Yjs doc, so nothing syncs and undo never sees it. The query and the current index arrive as transaction meta (`setNoteFind`), never as editor options, so changing them never rebuilds the editor; the count comes back through `onFindMatchCount`, a ref-stable callback for the same reason.
- **Checklist rows not being edited** are React previews; `markFindMatches.tsx` splits their text pieces in order. **`ChecklistRowContent` has a hand-written `React.memo` comparator**: a new prop that changes what a row shows must be added to it, or the row never re-renders. `findQuery`/`findCurrentLocal` weren't at first, and the marks neither moved on nor cleared (caught by the end-to-end check).
- **The title is a `<textarea>`**, which can't hold marks, so `TitleFindOverlay.tsx` lays a see-through copy exactly over it (copied font, padding, wrapping; invisible text; only the marks show; pointer-events none).
- **`useNoteFind`** numbers the matches across title, body and rows in reading order and scrolls only twice: on opening (once counts are known, and dropped if there are none, so typing the word later can't make the note jump) and on each up/down press. It waits until the current mark is actually shown (a section may still be opening) and lands it a third of the way down. Title matches never scroll.
- **Hidden matches open for this visit only.** Completed items: `setShowCompleted(true)` without `onShowCompletedChange`. Collapsed rich headings: `openRichHeadingsForVisit` in `collapsibleHeadingPreferences.ts`, an unsaved override inside `getRichHeadingCollapsed`, cleared when the note closes. **The grid's `NoteCard` reads `getSavedRichHeadingCollapsed` instead**, so a card behind the open editor never changes height (and reflows the grid) because the editor opened a section. Somebody tapping the chevron themselves drops the override and saves their choice as usual.
- Opening from search skips "scroll to the bottom on open" (marked as done, so closing the bar later doesn't trigger it either).

Checked end to end (scratchpad `share-repro/step22-note-find.cjs`): rich text 10/10 (bar, 7 marks, opened at 25% down, collapsed section opened and still saved collapsed, step to 2 at ~40%, X clears, reopen shows nothing and re-collapses) and checklist 5/5 (completed list opens, step to the ticked-off match, X clears).

**The "why" chips merge the two picture kinds.** `ocr` and `imageName` are one chip, "Images" (`facetKindFor`). On a computer (`pointer: fine`) chip rows wrap instead of scrolling sideways, because a mouse wheel can't scroll them and the scrollbar is hidden.

**A result is the note, and the rows under it are what's inside it that matched** (Dax's picks R1 + B1 + O1, 2026-12-22, after a grocery list showed up wearing a rewards card under an "OCR" badge, quoting its own checklist):

- **The card's tile is the note's own look** (`SearchResultThumb`: banner, colour, guessed banner, neutral), never a picture from inside it. The server still sends `thumbnailUrl` (the note's FIRST image, document or link, not the one that matched) for older clients; nothing current reads it. The tile's glyph is the note's type, not the match kind, so the tile is the same online and offline.
- **The card's text is the note's own.** `snippet` is centred on the match when `'note'` is in `matchKinds`, and is the note's plain opening otherwise (the share-to picker uses it as a preview line, which is why it's still sent). The card shows it only when the note matched and says "No match in the note itself" otherwise. Never put an attachment's, label's or collaborator's text in `snippet`: each has its own row or context chip.
- **No match-kind badge on the card.** The rows say what matched. The archived badge and the age stay.
- **Each row says what it is** (Image / Document / Link) above its name, then what matched: a picture's OCR text when that matched, else its name; a document's text, else whichever name matched (`matchedText` only when neither name did); a link's page text only when the title doesn't show the match. A match line that just repeats the name is left off.
- **Both sides build the rows**, from two copies of one set of rules: `src/core/searchAttachmentMatches.ts` (device, from the stored lists) and `server/searchAttachmentMatches.js`. `tests/search-attachment-matches.test.js` runs the same cases through both, snippets included; change one, change both. `mergeSearchResults` unions them by id (server's copy wins, a device-only row goes after) and keeps four of each kind.
- **Both sides list a note's attachments in the same order** (pictures and documents oldest first, links by `sortOrder`), which is what keeps rows from swapping places when the second answer lands. The search's attachment queries have `orderBy` for this; don't drop it.
- A picture opened from an offline search falls back to its stored preview (`SearchImageMatchViewer` reads `readStoredNoteImagePreviewRows`). The row's own thumbnail just falls back to the icon.

**Search timing in `?syncDiag=1`.** `/api/search` returns `timing: { documents, loadMs, decodeMs, totalMs }` (its own work: loading every accessible note's Yjs state, and decoding them), and the hook records a line per search start, device answer and server answer in SHARE, EDITOR AND STORAGE EVENTS. The server decodes every note on every query; whether to cache decoded snapshots by `(docId, updatedAt)` waits on these numbers from production.

**Every count in the results panel counts notes.** The header and each filter chip report how many *notes* match, which is why a chip can read 6 while seven document rows are visible — one note can match through two of its documents. The chip counts have to work that way: a filter count's job is to predict how many cards you will be left with. The header says "notes" rather than "results" so the number is checkable against what's on screen.

**Writing a test that imports a `.ts` file which itself imports another local `.ts` file** (e.g. a test requires `src/core/noteLinkAutoLink.ts`, which imports from `./noteLinks`): this works today, but didn't always. `tsconfig.json`'s top-level `compilerOptions` target `module: "ESNext"` / `moduleResolution: "Bundler"` for Vite's sake, and ts-node's transpile-only mode used to inherit that, emitting literal `import`/`export` syntax into the JS it hands to Node. Node then resolved that file's *own* further relative imports as real ESM specifiers, which require exact extensions — so a perfectly normal extensionless import (fine for Vite) failed at test time with a confusing `ERR_MODULE_NOT_FOUND` that named the wrong file. Fixed via tsconfig.json's `"ts-node"` block, which overrides `module`/`moduleResolution` to `commonjs`/`node` for ts-node specifically — Vite and `tsc` never read that key, so this changes nothing about the production build or the type-check.
