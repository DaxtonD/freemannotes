# Freeman Notes

![Freeman Notes in dark mode on a computer and light mode on a phone](screenshots/hero.webp)

> **Freeman Notes is in beta.** I use it every day, but it moves fast and the odd thing still breaks. Keep a backup of anything you can't lose, and if you find a bug, please [report it](https://github.com/DaxtonD/freemannotes/issues/new?template=bug_report.yml).

Freeman Notes exists because I got tired of trying to find a notes app that I wanted.
One app forced me into split-pane markdown.
One was secure, but isolated and didn't allow collaboration. 

I've been using Google Keep ever since it was released. I love it. It's so quick and easy to take a note.
That feeling stuck with me. Everything else didn’t, so I stopped looking and built what I actually wanted.
It started out as a simple Google Keep clone. Then exploded to include all the features I felt were lacking.

---

## Why "Freeman"?

Many reasons. 1. I devoted a decent amount my life to the Freeman on the Land movement. It was an interesting endeavor which filled me with knowledge. I'm not passionate about it anymore but it had a memorable impact on my life. 2. Who doesn't like Half Life? 3. A good notes app should be free and allow you to take notes freely.

---

## What This Is

Freeman Notes is a self-hosted, offline-first notes app.

I designed it to make note taking easy. No hoops to jump through...Just open the app and take a note.
It's simple where you need it to be simple, but has a ton of features if you want to use them.

Built with:

* React + TypeScript
* Yjs (real-time + offline sync)
* PostgreSQL + Prisma
* Gotenberg for document conversion (optional)
* Docker / Unraid-friendly setup

---

## What It Does (So Far)

* Fast note creation
* Rich text editing. Supports markdown input if that's your jam.
* Offline-first (works when your network doesn’t)
* Real-time collaboration
* Workspaces
* Collections + labels for actual organization
* Drag-and-drop note layout
* Image support with previews and OCR search
* Link previews
* Documents with sync'd markup
* Drawings, from campsite maps to motor starter schematics
* Reminders, by push or email
* Search across *everything*
* Bring your notes in from Google Keep, Obsidian, Notion, Joplin or a folder of Markdown, and take them all back out whenever you like
* Fully self-hosted

---

## A Look Around

Everyone in these screenshots is made up. So are their notes, and the building on the plan.

### Your notes, your way

Cards, a detailed list, a plain list, or bubbles, where the notes you've worked on lately are the biggest. Light or dark.

![The same notes as cards, a detailed list, a plain list and bubbles](screenshots/views.webp)

### Write

Headings, tables, checklists, highlights, code, @mentions and links to your other notes.

![The note editor with headings, a table, a checklist, a mention and a highlighted heading](screenshots/editor.webp)

### Share

Share one note or a whole workspace. Mention someone to hand them a task. Leave comments right on a drawing.
The bell holds whatever is waiting for your answer, and the inbox remembers everything else.

![A note invitation waiting for an answer, a comment and its reply pinned to a floor plan, and the inbox on a phone](screenshots/sharing.webp)

### Mark up PDFs

Clouds, stamps, callouts, highlights, measurements and layers. Drag a box around part of an electrical plan and it
lists the circuits for you, sorted by which ones can share a neutral. I'm an electrician, so I built some of the markup features for the trades.

![An electrical floor plan with clouds, stamps and a measured pipe run, and a list of the circuits found in one apartment](screenshots/pdf-markup.webp)

### Draw

Pen strokes, shapes and colours for the campsite map.

![An illustrated campsite map with tents, a fire pit, a lake and a canoe, open in the drawing editor](screenshots/drawings.webp)

Schematic symbols, wires and wire numbers for the motor starter.

![A motor starter schematic with a control transformer, push buttons and numbered wires](screenshots/schematic.webp)

### Find it again

| Filter, sort and group | Every photo in one place |
|---|---|
| ![Notes filtered by collection and label, then grouped by week](screenshots/organize.webp) | ![A gallery of lake photos from one note](screenshots/photos.webp) |

---

## Why I’m Sharing This

This started as a small personal project and then it turned into a year of work and endless nights. 

Time away from other projects, work, family..
And I’m still going because I think this can be something genuinely solid.

---

## Where You Come In

I can’t test everything and I don't have:
* iOS devices
* Safari testing
* Every edge-case setup

If you can help test, break things, suggest ideas, or contribute — I’d really appreciate it.
Even small feedback helps.

**Getting in touch:** bugs and feature requests go in [Issues](https://github.com/DaxtonD/freemannotes/issues),
questions and setup help in [Discussions](https://github.com/DaxtonD/freemannotes/discussions), and security
problems [privately](SECURITY.md). I'm one person doing this in my spare time, so replies may take a
few days. GitHub is the only place I offer support.

---

## Licence

Freeman Notes is free software under the **GNU Affero General Public License v3.0**
([LICENSE](LICENSE)).

Self-host it for anything you like, personal or commercial, and your notes are yours alone. If you
modify it and let other people use your modified version over a network, the AGPL asks you to share
those changes back. That's the only string attached, and
[LICENSING.md](LICENSING.md) explains it in plain English — including the part that matters most:
**every released version stays AGPL forever**, so this project can never be taken away from the
people running it.

If the AGPL doesn't work for your organisation, a commercial licence is available — open an issue
and let's talk.

Contributions are welcome and need a one-time [CLA](CLA.md) signature. You keep the copyright in
your work. [CONTRIBUTING.md](CONTRIBUTING.md) gets you set up.

---

## Support the Project

If you like what I’m building and want to support it:

👉 https://buymeacoffee.com/DaxtonD

No pressure — but it helps justify the late nights.

---

## Install With Docker Compose (Recommended)

Full setup with PostgreSQL and Redis included:

```bash
git clone https://github.com/DaxtonD/freemannotes.git
cd freemannotes
cp .env.docker.example .env.docker
```

Edit `.env.docker` and set at least:

* `AUTH_JWT_SECRET` (a long random value, like the output of `openssl rand -hex 32`)
* `POSTGRES_PASSWORD`, and the same password inside `DATABASE_URL`
* `APP_URL`

Optional (for invitations, password resets and reminders by email):

* `SMTP_HOST`
* `SMTP_PORT`
* `SMTP_USER`
* `SMTP_PASS`
* `SMTP_FROM`

Start everything:

```bash
docker compose --env-file .env.docker up -d --build
```

What you get:

* App at http://localhost:27015. The first account you register is the admin.
* PostgreSQL with persistent storage
* Redis, which keeps recent notes close at hand
* Persistent uploads (images + docs)
* Auto database migrations
* OCR support built-in
* Gotenberg available as an opt-in profile for office-to-PDF (see [Document Conversion](#document-conversion-optional))

Before first boot you can validate the rendered stack config with:

```bash
docker compose --env-file .env.docker config
```

Health checks:

```
http://localhost:27015/healthz
http://localhost:27015/readyz
```

Behind a reverse proxy, both `/yjs` and `/ws/metadata` need WebSocket upgrades, and the original `Host` header has to come through.

**[DEPLOYMENT.md](DEPLOYMENT.md) has the rest:** every setting, reverse proxy examples, updating, backups and troubleshooting.

---

## Install With Docker (External Database)

If you already have PostgreSQL:

```bash
docker run -d \
  --name freemannotes \
  -p 27015:27015 \
  -v freemannotes-uploads:/app/uploads \
  -e APP_URL=http://your-server:27015 \
  -e AUTH_JWT_SECRET=replace-this-with-something-long-and-random \
  -e "DATABASE_URL=postgresql://user:password@host:5432/freemannotes?schema=public" \
  ghcr.io/daxtond/freemannotes:latest
```

Optional:

* `REDIS_URL` — keeps recent notes in memory so they load faster
* `GOTENBERG_URL` — office documents open in the in-app viewer (see [Document Conversion](#document-conversion-optional))
* `SMTP_*` settings
* `OCR_DISABLED=1`
* `IMAGE_CAPTURE_MAX_DIMENSION_PX` / `IMAGE_CAPTURE_JPEG_QUALITY` — image quality ceiling for uploads and in-app camera capture. Defaults to 2560px / 0.82 (~0.5MB per photo — budget that × images-per-user × user-count for your uploads volume). Raise or lower to trade image sharpness against storage/bandwidth for your deployment's size. Only affects new uploads.
* `DOCUMENT_UPLOAD_MAX_MB` — largest document upload in MB (default 100). Raise it for big print sets, and raise your reverse proxy's upload limit to match (Cloudflare's free plan caps requests at 100 MB).

---

## Install on Unraid

Works as a standard custom container:

* Repository: `ghcr.io/daxtond/freemannotes:latest` (or pin a release, e.g. `ghcr.io/daxtond/freemannotes:1.39.0`)
* Port: `27015`
* AppData: `/app/uploads`
* Set:

  * `DATABASE_URL` (you need a PostgreSQL container first; MariaDB won't do)
  * `AUTH_JWT_SECRET`
  * `APP_URL`

Optional:

  * `REDIS_URL`
  * `GOTENBERG_URL` (install Gotenberg from Community Applications; see [Document Conversion](#document-conversion-optional))
  * `SMTP_*`
  * `WEB_NOTIFICATION_MODE` / `ANDROID_NOTIFICATION_MODE` / `IOS_NOTIFICATION_MODE`
  * `VAPID_*` when push notifications are enabled, iPhones included

The included Unraid template lives at `third-party/freemannotes.xml`.

If you use a reverse proxy:

* Make sure `/yjs` and `/ws/metadata` both support WebSocket upgrades. In Nginx Proxy Manager that's one switch, "Websockets Support"

---

## Document Conversion (Optional)

Word, Excel, PowerPoint and OpenDocument files can open in the same in-app viewer as PDFs (zoom, page panel, search) when a [Gotenberg](https://gotenberg.dev) container is available. Like Redis, it's optional:

* **Without it:** office files still upload, sync, work offline and download. Opening one shows its text.
* **With it:** each office file gets a PDF copy made in the background. Downloads still give you the original file.

Docker Compose ships Gotenberg as an opt-in profile:

```bash
docker compose --env-file .env.docker --profile gotenberg up -d
```

and in `.env.docker`:

```env
GOTENBERG_URL=http://gotenberg:3000
```

On Unraid, install Gotenberg from Community Applications and set `GOTENBERG_URL` on Freeman Notes to `http://<server-ip>:<gotenberg-port>`.

Existing office files convert automatically the first time the server starts with `GOTENBERG_URL` set, and the server log says whether Gotenberg is connected. If Gotenberg goes down, files simply wait and conversion picks up again when it's back.

Security: Gotenberg has no login by default, and its Chromium routes can fetch any web address. Don't publish its port to the internet. The bundled Compose service keeps it on the internal network and starts it with `--chromium-disable-routes=true`. If other machines can reach it, turn on its basic auth (`--api-enable-basic-auth` with `GOTENBERG_API_BASIC_AUTH_USERNAME` / `GOTENBERG_API_BASIC_AUTH_PASSWORD`) and set `GOTENBERG_USERNAME` / `GOTENBERG_PASSWORD` on Freeman Notes.

---

## Notifications (Optional)

Supports:

* Web push
* Android PWA push
* iPhone and iPad push, with the app added to the home screen (iOS 16.4 or newer). No Apple developer account, no annual fee.
* Email fallback

Modes:

* `auto`
* `push`
* `email`
* `off`

### SMTP (required for email)

```
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=mailer@example.com
SMTP_PASS=your-password
SMTP_FROM="Freeman Notes <no-reply@example.com>"
```

### Push (VAPID)

One pair of keys covers computers, Android, iPhones and iPads.

```bash
npx web-push generate-vapid-keys
```

Add to `.env.docker`:

```
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:you@example.com
```

On an iPhone or iPad, open the app in Safari, tap Share, then **Add to Home Screen**. Open it from
the home screen and turn notifications on in Preferences. Apple doesn't offer them in a Safari tab.

### Native iOS App (FCM)
You don't need this. It's only for a native iOS build, which isn't in this repository. If you're
making one: easy. Set up a developer account and pay Apple a bunch of money every year just so you
can send a notification to your device.

```
FCM_PROJECT_ID=...
FCM_CLIENT_EMAIL=...
FCM_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
```

---

## Local Development

Requires **Node 20.19+** (or 22.12+), **PostgreSQL 14+**, and Docker if you want the database in a container. Python 3 is only needed for OCR.

```bash
git clone https://github.com/DaxtonD/freemannotes.git
cd freemannotes

# Keep the flag: the lockfile was made with it, and without it npm adds about 80
# packages nobody asked for.
npm ci --legacy-peer-deps

# A throwaway database matching the defaults in .env.example. The Compose
# postgres service deliberately publishes no host port, so it can't be reached
# from a dev server running outside Docker — use this instead.
docker run -d \
  --name freemannotes-dev-db \
  -p 5432:5432 \
  -e POSTGRES_USER=freemannotes \
  -e POSTGRES_PASSWORD=freemannotes \
  -e POSTGRES_DB=freemannotes \
  postgres:16-alpine

cp .env.example .env
cp env.vite/.env.example env.vite/.env.development   # optional

npm run dev
```

That gives you:

* The app on **http://localhost:5173**, with hot reload
* The API and WebSockets on the `PORT` in your `.env` (27015 in the example, 27016 if you leave it out). Vite passes requests through to it, exactly as production does

The schema is created and migrated automatically on startup — `npm run dev` runs the database init itself, and `postinstall` generates the Prisma client. After pulling changes that add a migration, restart it.

To run the production build locally instead, `npm start` builds the frontend and serves everything from **http://localhost:27015**.

---

## The Goal

A notes app that feels effortless at first but doesn’t fall apart when you expect more from it.


---

## Final Note

This isn’t trying to be everything.

It’s trying to be *right*.

---

## Acknowledgements

A sincere thank you to Claude, Anthropic’s AI. Freeman Notes is the app I always wanted and could never find, and working with Claude is how it went from an idea to something my family uses every day. The ideas, decisions and testing are mine; a great deal of the code we wrote together.

Thanks to Claude, I’ve been able to make this vision a reality.


## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=DaxtonD/freemannotes&type=Date)](https://star-history.com/#DaxtonD/freemannotes&Date)
