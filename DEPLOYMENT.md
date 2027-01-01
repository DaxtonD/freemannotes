# Docker Deployment

Freeman Notes runs as one container. It serves the app, the API, uploaded files and the live-sync WebSockets on a single port, and it needs a PostgreSQL database. Two more containers are optional:

| Service | Needed? | What it's for |
|---|---|---|
| PostgreSQL 16 | **Yes** | Accounts, notes, everything |
| Redis 7 | Optional | Keeps recently used notes in memory so they load faster. Only *required* if you run more than one copy of the app against the same database |
| Gotenberg 8 | Optional | Opens Word, Excel, PowerPoint and OpenDocument files in the in-app viewer. See [Office Documents](#office-documents-gotenberg) |

What's in the repository:

- `Dockerfile`: the app image, with text recognition (OCR) built in
- `docker-compose.yml`: the full stack, app + PostgreSQL + Redis, with Gotenberg as an opt-in extra
- `docker-compose.local.yml`: only the app, for a database you already run
- `.env.docker.example`: every setting, with comments
- `docker-entrypoint.sh`: checks the settings at startup and warns about common mistakes in the log
- `third-party/freemannotes.xml`: the Unraid template

There's no manual database step. On every start the server creates the database if it's missing and applies any new migrations.

## Quick Start

1. Copy the settings template:
   ```bash
   cp .env.docker.example .env.docker
   ```
2. Edit `.env.docker` and set at least:
   - `POSTGRES_PASSWORD`, **and the same password inside `DATABASE_URL`**
   - `APP_URL`: the address people will use, such as `https://notes.example.com`
3. Start it:
   ```bash
   docker compose --env-file .env.docker up -d --build
   ```
4. Open `http://<server>:27015` and register. **The first account becomes the admin.** After that, nobody else can sign up on their own: invite people from Preferences → Send invite, or set `AUTH_ALLOW_REGISTER=true` if you want anyone with the address to be able to.

To check the settings before starting, run `docker compose --env-file .env.docker config`. To check it's healthy, open `/healthz` (the server is up) and `/readyz` (its database is ready too).

### Using the published image

Compose builds the image from the source you cloned. Ready-made images are at `ghcr.io/daxtond/freemannotes`:

| Tag | What you get |
|---|---|
| `latest` | The current release |
| `1.39.0`, `1.39`, `1` | That exact release, or the newest in that line |
| `dev` | Work in progress. Not for notes you care about |

## Updating

```bash
git pull
docker compose --env-file .env.docker up -d --build
```

On Unraid, use the normal container update. Migrations run by themselves when the new version starts. They only go forward, so **take a backup first** if you might want to go back to an older version.

## Backups

Two things hold everything: the database and the uploads folder. You need both, from the same moment.

```bash
docker compose --env-file .env.docker exec -T postgres pg_dump -U freemannotes freemannotes > freemannotes.sql
docker compose --env-file .env.docker cp freemannotes:/app/uploads ./uploads-backup
```

Redis is only a cache and doesn't need backing up. **Export workspace** in the app makes a readable copy of one workspace. That's handy for taking your notes elsewhere, but it isn't a backup of the server.

## What Persists

| Volume | Holds |
|---|---|
| `freemannotes-pgdata` | The PostgreSQL database |
| `freemannotes-uploads` | Photos, documents and profile pictures |
| `freemannotes-redis` | Redis's own data. Safe to lose |

The container runs as user 1000. If you map the uploads folder to a folder on the host and the log says `UPLOAD_DIR is not writable`, give it to that user: `chown -R 1000:1000 /path/to/uploads`.

That user can read the app's own code but not change it: if anything ever managed to run code inside the container, it couldn't rewrite the server for next time. The only folders in `/app` it writes to are `uploads`, `logs` and `.paddleocr` (the text recognition models). Map your own folders onto those, never onto the rest of `/app`.

## Reverse Proxy

Send everything to the one port. Five things matter:

1. **WebSockets.** Three paths need upgrades: `/yjs` (notes syncing), `/e2ee` (notes in encrypted workspaces) and `/ws/metadata` (everything else that updates live, such as the bell, sharing and workspace lists). Without them the app loads but stays stuck reconnecting. A proxy that upgrades every path (Nginx Proxy Manager's "Websockets Support" switch) covers all three.
2. **The `Host` header.** Pass the original through, or set `X-Forwarded-Host`. If the app sees a different host from the browser, it refuses to sign anyone in with `Cross-site request blocked`.
3. **`X-Forwarded-Proto`.** This is how the app knows it's behind HTTPS and marks its cookies Secure. If your proxy can't send it, set `AUTH_COOKIE_SECURE=true`.
4. **`X-Forwarded-For`.** The proxy has to add the visitor's address to it. Nearly all of them do. nginx doesn't unless you tell it to, and passes on whatever the visitor wrote there instead, so keep that line from the example below. See [Who a Request Is From](#who-a-request-is-from).
5. **Upload size.** Allow a little more than `DOCUMENT_UPLOAD_MAX_MB`. Cloudflare's free plan stops at 100 MB whatever you set here.

For nginx:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    server_name notes.example.com;
    # ...your listen and ssl lines...

    client_max_body_size 110m;

    location / {
        proxy_pass http://127.0.0.1:27015;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 1h;
    }
}
```

In Nginx Proxy Manager, turn on **Websockets Support** for the host. Caddy's `reverse_proxy` does all of this by itself.

HTTPS isn't optional if you want the app on a phone's home screen, offline use or push notifications: browsers only allow those on a secure address (or `localhost`).

## Who a Request Is From

Wrong passwords are limited three ways:

- **Per account:** 10 in 15 minutes and 50 in a day, wherever they come from.
- **Per device**, for one that has signed in to that account before. It has the same limits but its own count, so nobody can lock you out by guessing at your account.
- **Per address:** 30 in 15 minutes, for everybody else.

The first two don't depend on your network. The last one needs to know the visitor's real address, and behind a proxy the app has to work that out. It knows the usual setups, Cloudflare included, so most people have nothing to do here. For the rest, `TRUSTED_PROXY_COUNT` says how many proxies a visitor passes through:

| How people reach the app | `TRUSTED_PROXY_COUNT` |
|---|---|
| One reverse proxy (Nginx Proxy Manager, Caddy, Traefik, nginx) | Leave it empty |
| Cloudflare (the orange cloud), with or without a reverse proxy | Leave it empty |
| A Cloudflare Tunnel straight to the app | Leave it empty |
| A Cloudflare Tunnel to a reverse proxy | `2` |
| Another CDN or a load balancer, then a reverse proxy | `2` |
| One reverse proxy on a different machine with a public address | `1` |
| No proxy: your own network, a VPN, or a port opened to the internet | `0` |

If you're not sure, leave it empty. When the app can't tell visitors apart it counts them together, so the worst you'd see is somebody told to wait because of somebody else's wrong passwords. A number that's too high is worse, because then visitors can make up their own address.

**To check it,** type a wrong password on a phone that isn't on your wifi, then look in the log:

```bash
docker logs freemannotes 2>&1 | grep "sign-in failed"
```

`from` should be the phone's public address. If it's one of Docker's (`172.…`) or Cloudflare's, use the table.

**Locked out, with no email set up?** An admin can set a new password for you, which clears the count. So does restarting the app.

**New passwords can't be common ones.** Signing up, resetting a password and an admin setting one all refuse the 10,000 most-guessed passwords (with numbers, symbols and look-alike letters such as `p@ssw0rd` seen through), runs like `12345678`, and passwords made from the person's own name or email address. Passwords already set keep working.

## The Signing Secret

Every sign-in is a cookie signed with a secret. Whoever knows the secret can make a cookie for any account, admin included, so it has to be long, random and private.

**You don't have to set it.** With `AUTH_JWT_SECRET` empty, the app makes a long random secret the first time it starts and keeps it in the database. It's the same after every restart and for every copy of the app that shares the database, and it's in your database backups, so restoring one keeps everybody signed in.

**When to set your own:** only when something outside this database needs it, such as two servers with separate databases sharing sign-ins. Use `openssl rand -hex 32`. Yours always wins over the one the app made.

**What's ignored:** an empty value, any placeholder from our example files (`change-me-before-beta` and friends), and anything under 32 characters. The app uses its own instead and says so in the log:

```
[auth] AUTH_JWT_SECRET is one of the example placeholders, which anyone can look up, so it isn't used. Made a new one and kept it in the database. Everybody signed in before will need to sign in again, this once.
```

If you had been running on a placeholder, that's the one time everybody signs in again. After that, nothing.

**To change it** (because you think it got out, say): set a new `AUTH_JWT_SECRET`, or if you're using the one the app made, delete it and restart, and the app makes a fresh one:

```bash
docker exec -it freemannotes-postgres psql -U freemannotes -d freemannotes -c "DELETE FROM server_setting WHERE key = 'auth_signing_secret';"
docker restart freemannotes
```

Either way, everybody is signed out and signs in again.

## Security Headers

The app tells browsers what it will and won't do, so a mistake somewhere can't be turned against the people using it:

- **No other site may show it in a frame.** Otherwise a page could show the app invisibly over its own and steer a click onto something like "Delete workspace". If you show the app in a dashboard, list the dashboard's address in `ALLOW_FRAMING_FROM`.
- **Files are never second-guessed** (`nosniff`): a picture stays a picture, even one that's secretly a web page.
- **Links to other sites say which server they came from, never the page,** so an address with a share link in it stays here.
- **A content security policy, in report-only mode for now.** Browsers report what it would block without blocking anything, and the log shows each kind once, like `[csp] would block img-src: https://example.com on /`. If you see lines like that in normal use, please open an issue with them: once the log stays quiet, the policy gets switched on for real.

**HSTS** (telling browsers to always use HTTPS) belongs at your HTTPS proxy or Cloudflare, not here: only the proxy knows HTTPS is really there, and an app that sends it and later loses its proxy locks people out.

## Access Keys

People can let a program, a script on their own computer for example, read and write the notes in one of their workspaces. They make a key in **Preferences → Access keys**, for a workspace they can edit, with their password. There's nothing to set up: no settings, and the table it needs is made on start.

What a key can do is deliberately small. It can read every note and photo in its one workspace, make notes and checklists there, and change notes it made itself. It can't trash, share, label or move anything, change anybody else's notes, or reach another workspace. The server checks every change against that, not just the address it was sent to.

What you might want to know as the person running the server:

- **Only a fingerprint of each key is kept** (SHA-256), so a copy of the database or a backup can't be used to get in.
- **A key stops working at once** when it's switched off, when its account is turned off or signed out everywhere (a password reset, or "Sign out other devices"), or when its account can no longer edit the workspace.
- **Programs send the key as `Authorization: Bearer fnk_...`** to addresses under `/api/key/`. If your proxy or Cloudflare blocks requests that don't come from a browser (Bot Fight Mode, some firewall rules), those programs will be refused before they reach the app. Allow `/api/key/*` through if people need it.
- **The log notes each key being made or switched off, and each note a key makes or changes**, with the key's first few characters, never the key itself and never the note's words: `[access-key] note made {"keyId":"…","prefix":"kS2qsE","noteId":"…"}`.
- **There are limits**: 30 wrong keys per network per 15 minutes, 300 requests and 60 changes a minute per key, 10 tries at making a key per person per 15 minutes (it checks a password), and 10 working keys per person.

A ready-made program comes with the source: `scripts/notes/notes-cli.cjs` lists, reads, makes and changes notes in Markdown (CONTRIBUTING.md, "Access Keys").

## Fingerprint Lock

People can ask for their fingerprint (or face, or their device's screen lock or PIN) before the app shows anything, in **Preferences → Lock**. There's nothing to set up: no settings, and what it needs in the database is made on start.

What you might want to know as the person running the server:

- **It needs the app on `https`** (or `localhost`). Browsers only allow passkeys on a secure address, so on a plain `http://` LAN address the switch is greyed out and says why.
- **A passkey belongs to the address it was made on.** Someone who sets it up at `https://notes.example.com` can't use that passkey at `https://192.168.1.10`. If people reach your server by more than one name, they need to set up the lock on the one they use.
- **The check happens on the device.** The server only remembers that the lock is on, when to ask again, and which passkeys exist (their ids, not their keys), so nothing it stores can sign anyone in. It keeps someone who picks up an unlocked phone out of the notes; it doesn't encrypt what's stored on the device.
- **"Use your password instead"** checks the account password, limited to 10 tries per person per 15 minutes, like sign-in.

## Office Documents (Gotenberg)

Without Gotenberg, office files still upload, sync, download and work offline, and opening one shows its text. With it, each one gets a PDF copy made in the background, which opens in the same viewer as any PDF. Downloads always give back the original.

With Compose it's an opt-in profile. Set this in `.env.docker`:

```env
GOTENBERG_URL=http://gotenberg:3000
```

then start the stack with the profile:

```bash
docker compose --env-file .env.docker --profile gotenberg up -d
```

Anywhere else, run Gotenberg 8 yourself and point `GOTENBERG_URL` at it. Files that are already uploaded convert the first time the server starts with it set. The server log says whether it's connected, and if it goes down, files wait until it's back.

**Keep Gotenberg off the internet.** It has no login by default, and its web-page converter will fetch any address it's given. The Compose service publishes no port and switches that converter off with `--chromium-disable-routes=true`. If other machines can reach yours, turn on its basic auth and set `GOTENBERG_USERNAME` and `GOTENBERG_PASSWORD` here to match.

## Text Recognition (OCR)

Photos and scanned PDFs are read so you can search for the words in them. Everything it needs is inside the image, models included, so nothing is downloaded at runtime and no extra volume is needed.

It's the most demanding thing the server does. Each job loads its own copy of the model, about 0.5 to 1.5 GB of memory, so the defaults run one photo and one document at a time. On a small server, `OCR_DOCUMENTS_DISABLED=1` keeps photos searchable and skips scanned PDFs, which are the expensive half. `OCR_DISABLED=1` turns it all off.

## Settings

Keep them in `.env.docker` and pass it with `--env-file .env.docker`. Defaults are what you get from `docker-compose.yml`.

### Core

| Variable | Default | What it does |
|---|---|---|
| `APP_URL` | *(unset)* | The address people use. Goes into invitations, password resets and notification links |
| `APP_PORT` | `27015` | Port on the host |
| `PORT` / `HOST` | `27015` / `0.0.0.0` | Where the app listens inside the container |
| `NODE_ENV` | `production` | Leave it |
| `DNS_SERVER_1` / `DNS_SERVER_2` | `8.8.8.8` / `8.8.4.4` | Who the app asks when it looks up an address, such as a push service or your mail server. The defaults are Google's. Use your own (a router, a Pi-hole) if you'd rather not, or if the app has to find names that only exist on your network. Only one? Put it in both. Docker Compose only |
| `UPLOAD_DIR` | `/app/uploads` | Uploads folder inside the container |
| `PGTIMEZONE` | *(unset, UTC)* | Timezone for times shown in emails and by the server, such as `America/Regina` |
| `DEBUG_LOGGING` | `0` | `1` writes detailed logs, to `/app/logs/freeman-debug.log` in the container. Leave it off unless you're chasing something |
| `DEBUG_LOG_DIR` | `/app/logs` | Where those logs go. Set by the image; only change it to a folder the container's user can write |

### Database and cache

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | the bundled PostgreSQL | Connection string. Required: without a database there are no accounts and nothing is saved |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `freemannotes` | For the bundled PostgreSQL only. Change the password **before the first start**: PostgreSQL only reads these when it creates its data |
| `DB_SCHEMA_SYNC` | `deploy` | `deploy` applies migrations. `none` skips them. `push` is for development and can drop data |
| `DB_BASELINE_ON_NON_EMPTY` | *(unset)* | One-time fix for error P3005. See [below](#recovering-from-p3005-after-a-failed-first-install) |
| `REDIS_URL` | the bundled Redis | Set it to nothing (`REDIS_URL=`) to run without |

### Accounts

| Variable | Default | What it does |
|---|---|---|
| `AUTH_JWT_SECRET` | *(made for you)* | Signs everyone's session. Leave it empty and the app makes a long random one on first start and keeps it in the database. Set your own only if you need to (two servers sharing sign-ins, say): `openssl rand -hex 32`. Placeholders from the examples and anything under 32 characters are ignored, and the log says so. Anyone who knows it can sign in as anybody, and changing it signs everyone out. See [The Signing Secret](#the-signing-secret) |
| `AUTH_ALLOW_REGISTER` | `false` | `true` lets anyone with the address sign up. Either way the first account can always be made (it becomes the admin), and admins can invite people |
| `ALLOW_PRIVATE_NETWORK_FETCH` | `false` | Link previews and "add image from URL" skip addresses on your own network (192.168.x.x, 10.x.x.x, Tailscale, other containers), so nobody with an account can make the server read pages off your router or NAS. `true` lets them through: only if you trust every account. The server itself and cloud metadata addresses stay blocked either way |
| `ENCRYPTED_WORKSPACES` | `false` | End-to-end encrypted workspaces are still being built: leave it off unless this is a test server. `true` lets people make new encrypted workspaces. Turning it off again never locks anyone out: encrypted workspaces already made keep working, only new ones are refused |
| `TRUSTED_PROXY_COUNT` | *(automatic)* | How many proxies a visitor passes through before reaching the app. Most setups, Cloudflare included, don't need it. See [Who a Request Is From](#who-a-request-is-from) |
| `ALLOW_FRAMING_FROM` | *(none)* | Dashboards allowed to show the app in a frame (Homarr, Home Assistant, Organizr), separated by spaces: `https://dash.example.com http://192.168.1.20:7575`. Anything that isn't an address like that is ignored and logged. See [Security Headers](#security-headers) |
| `AUTH_SESSION_DAYS` | `14` | Days before you have to sign in again, counted from your last visit. `never` keeps you signed in |
| `AUTH_COOKIE_SECURE` | *(automatic)* | `true` or `false` overrides what the proxy's headers say. Don't set `true` on a plain `http://` address, or nobody can stay signed in |
| `AUTH_COOKIE_NAME` | `freemannotes_session` | Change it if you run two instances on one domain |
| `AUTH_BCRYPT_ROUNDS` | `12` | Password hashing strength. Higher is slower |

### Photos and documents

| Variable | Default | What it does |
|---|---|---|
| `DOCUMENT_UPLOAD_MAX_MB` | `100` | Largest document, 1 to 2048 |
| `IMAGE_CAPTURE_MAX_DIMENSION_PX` | `2560` | Longest side a photo is kept at, 320 to 6000 |
| `IMAGE_CAPTURE_JPEG_QUALITY` | `0.82` | Photo quality, 0.1 to 1. The files are WebP these days; the name stuck |
| `GOTENBERG_URL` | *(unset)* | Turns on [office conversion](#office-documents-gotenberg) |
| `GOTENBERG_USERNAME` / `GOTENBERG_PASSWORD` | *(unset)* | Only if you turned on basic auth in Gotenberg |

At the defaults a photo takes about 0.5 MB, so allow that times the number of photos you expect. Changing the photo settings only affects new ones.

### Text recognition

| Variable | Default | What it does |
|---|---|---|
| `OCR_DISABLED` | `0` | `1` turns it off completely |
| `OCR_DOCUMENTS_DISABLED` | `0` | `1` reads photos but not scanned PDFs |
| `OCR_MAX_CONCURRENT_JOBS` | `1` | Photos read at once. Allow 1.5 GB of memory each |
| `OCR_DOCUMENT_MAX_CONCURRENT` | `1` | Scanned PDFs read at once. Same memory, and separate from photos |
| `OCR_DOCUMENT_PAGE_BATCH` | `4` | Pages per round. More is faster on long scans and uses more memory |
| `OCR_DOCUMENT_RENDER_WIDTH_PX` | `1600` | Page width used for reading. Raise it if small print gets missed |
| `OCR_LOG_OUTPUT` | `0` | `1` shows the reader's own output in the log |
| `OCR_PYTHON_BIN` | `/opt/ocr-venv/bin/python` | Only for a custom OCR setup |
| `PADDLE_PDX_MODEL_SOURCE` | `BOS` | Where a custom OCR setup downloads its models from. The built-in one never needs to |

### Email

Used for workspace and account invitations, password resets, and reminders for anyone who can't get push notifications.

| Variable | Default | What it does |
|---|---|---|
| `SMTP_HOST` / `SMTP_PORT` | *(unset)* / `587` | Your mail server |
| `SMTP_SECURE` | `false` | `true` for port 465, `false` for 587 |
| `SMTP_USER` / `SMTP_PASS` | *(unset)* | Its login |
| `SMTP_FROM` | `Freeman Notes <no-reply@example.com>` | Who the mail comes from |

### Notifications

| Variable | Default | What it does |
|---|---|---|
| `WEB_NOTIFICATION_MODE` | `auto` | Computers |
| `ANDROID_NOTIFICATION_MODE` | `auto` | Android browsers and installed apps |
| `IOS_NOTIFICATION_MODE` | `auto` | iPhones and iPads, with the app added to the home screen |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | *(unset)* | Push for computers, Android, and iPhones and iPads (iOS 16.4 or newer, with the app added to the home screen). No Apple account needed. Make a pair with `npx web-push generate-vapid-keys` |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | How the push service can reach you, such as `mailto:you@example.com`. Use a real address: Apple is the pickiest about it |
| `FCM_PROJECT_ID` / `FCM_CLIENT_EMAIL` / `FCM_PRIVATE_KEY` | *(unset)* | Only for a native iOS build of the app, which isn't part of this repository. Leave them empty: iPhones use the VAPID keys above |

The modes are `auto` (push if it's set up, otherwise email), `push`, `email` and `off`. `off` only stops what leaves the server; the bell inside the app still works.

### Housekeeping

| Variable | Default | What it does |
|---|---|---|
| `TRASH_CLEANUP_INTERVAL_MS` | `3600000` (1 hour) | How often to look for trashed notes that are past their time. Each person sets how long that is (30 days to start with) |
| `WORKSPACE_CLEANUP_INTERVAL_MS` | `3600000` (1 hour) | How often to look for deleted workspaces |
| `WORKSPACE_CLEANUP_GRACE_MS` | `86400000` (1 day) | How long a deleted workspace is kept before it's gone for good |

`0` isn't "off" for any of these. It means "use the default".

`VITE_*` variables are built into the app when the image is made, so setting them on a running container does nothing.

## Your Own PostgreSQL

Point `DATABASE_URL` (and `REDIS_URL`, if you have one) at what you already run, then use the file that starts only the app:

```bash
docker compose -f docker-compose.local.yml --env-file .env.docker up -d --build
```

`scripts/run-docker.sh` and `scripts/run-docker.ps1` do the same with less typing. The database user needs permission to create tables, and to create the database itself if it doesn't exist yet.

## Unraid

Use the template in `third-party/freemannotes.xml`. You need a PostgreSQL 16 container first (several are in Community Applications). MariaDB won't do: it isn't PostgreSQL.

- **Required:** `DATABASE_URL`
- **Set it too:** `APP_URL`, or links in invitations and notifications won't work
- **Optional:** `REDIS_URL`, `GOTENBERG_URL` (Gotenberg is in Community Applications too), `SMTP_*`, `VAPID_*`

The container uses your server's own DNS. To give it a different one, add `--dns=192.168.1.1` to **Extra Parameters** (next to `--init`, in the advanced view).

Keep the uploads path on persistent storage. Behind a reverse proxy, see [Reverse Proxy](#reverse-proxy).

## Troubleshooting

| What you see | What it usually is |
|---|---|
| Signing in does nothing, or you're signed out straight away | `AUTH_COOKIE_SECURE=true` on a plain `http://` address |
| `Cross-site request blocked` | The proxy isn't passing the original `Host` header on |
| "Too many attempts from your network" for people who haven't tried | The app is counting visitors together. See [Who a Request Is From](#who-a-request-is-from) |
| The app loads but keeps reconnecting | WebSockets aren't getting through on `/yjs`, `/e2ee` and `/ws/metadata` |
| `ENOTFOUND` or `EAI_AGAIN` in the log | The container can't look up an address. Set `DNS_SERVER_1` and `DNS_SERVER_2`, or `--dns` on Unraid |
| A large upload fails at the same size every time | The proxy's upload limit, or Cloudflare's 100 MB |
| `UPLOAD_DIR is not writable` in the log | The folder on the host belongs to somebody else. See [What Persists](#what-persists) |
| A blank page, but `/healthz` is fine | `dist/` is incomplete, usually from an interrupted build. Build again |
| `P3005` in the log | See the next section |

## Recovering From P3005 After A Failed First Install

If an earlier start created the tables but never finished, later ones can stop with `P3005`: Prisma finds a database with tables in it and no record of how they got there.

If there's nothing in it you care about, delete the database (or its volume) and start again. To keep it, set this in `.env.docker` for one start:

```env
DB_BASELINE_ON_NON_EMPTY=true
```

The server then brings the tables up to date, marks the existing migrations as applied and carries on. Once it has started, take the line out again.
