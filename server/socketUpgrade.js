'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Who may open a live connection, decided before the WebSocket library reads a single frame.
//
// Three doors: /ws/metadata (the app's "something changed" channel), /yjs (ordinary note rooms) and
// /e2ee/ (encrypted rooms, server/encryptedRelay.js). Each connection handler checks the sign-in
// again, then does the checks that need the database: signed out elsewhere (closed with 4401 so the
// app can say why), access to this room, read-only. Until 2027-01 the only thing checked before the
// upgrade was the origin, and a client that isn't a browser sets Origin to whatever it likes. So a
// stranger with no account got a socket, and ws's frame parser to play with: 1.57.1 patched four
// advisories against that parser. This closes the door instead of waiting for the fifth.
//
// Here, with no database (cookie and signature only, the same getSessionFromRequest the handlers
// use, so the two can't disagree), each door's own rule runs first:
//   metadata    somebody signed in
//   yjs, e2ee   somebody signed in, with a workspace in their cookie
// Anything else gets a 401 and no upgrade. A validly signed cookie that was signed out elsewhere
// still gets in and is closed with 4401 inside: the 4401 is how the app learns the reason.
//
// A refused upgrade reaches the page as a plain failed connection (1006): a browser never tells a
// page the status. The app notices through src/core/signInWatch.ts. See CONTRIBUTING.md, "Who May
// Open a Socket".
// ─────────────────────────────────────────────────────────────────────────────

const DOORS = [
	{ name: 'metadata', prefix: '/ws/metadata', needsWorkspace: false },
	{ name: 'e2ee', prefix: '/e2ee/', needsWorkspace: true },
	{ name: 'yjs', prefix: '/yjs', needsWorkspace: true },
];

const STATUS_TEXT = {
	401: 'Unauthorized',
	403: 'Forbidden',
	404: 'Not Found',
	503: 'Service Unavailable',
};

// How often the "refused, no sign-in" line may be written. A device with a stale cookie retries
// every room it has open every few seconds until the app notices, so one line per refusal would bury
// the log. This is about how much a person reading the log wants to see, nothing on the network
// depends on it: every refusal is still counted, and the count goes out with the next line.
const REFUSAL_LOG_EVERY_MS = 60_000;

/** Which door this path is, or null for a path nothing here serves. */
function doorFor(url) {
	const path = String(url || '/');
	return DOORS.find((door) => path.startsWith(door.prefix)) || null;
}

/** The same rule the door's own connection handler applies to the cookie. */
function mayEnter(door, session) {
	if (!session || !session.userId) return false;
	return !door.needsWorkspace || Boolean(session.workspaceId);
}

/** Answer with a status and hang up: no upgrade, and nothing read from the socket. */
function refuseUpgrade(socket, status) {
	try {
		// Let the answer go out before the socket goes: destroy() straight after write() can drop it.
		socket.once('finish', () => socket.destroy());
		socket.end(`HTTP/1.1 ${status} ${STATUS_TEXT[status] || 'Error'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	} catch {
		try {
			socket.destroy();
		} catch {
			// Already gone.
		}
	}
}

function createRefusalLog({ log, now, everyMs }) {
	let lastAt = -Infinity;
	let counts = {};
	return (doorName) => {
		counts[doorName] = (counts[doorName] || 0) + 1;
		const at = now();
		if (at - lastAt < everyMs) return;
		lastAt = at;
		log('[ws] refused connections with no valid sign-in', JSON.stringify({
			refused: counts,
			hint: 'Usually a device whose sign-in is out of date; it asks to sign in again on its own.',
		}));
		counts = {};
	};
}

/**
 * server.js's one `upgrade` listener.
 *
 * @param {object} options
 * @param {(req: import('http').IncomingMessage) => ({ userId: string, workspaceId?: string } | null)} options.getSession
 * @param {(req: import('http').IncomingMessage) => boolean} options.isOwnOrigin
 * @param {{ metadata: Function, yjs: Function, e2ee: Function }} options.routes  Each takes (req, socket, head) and does the upgrade.
 * @param {(message: string, details: string) => void} [options.log]
 * @param {() => number} [options.now]
 */
function createUpgradeHandler({ getSession, isOwnOrigin, routes, log = console.warn, now = Date.now }) {
	const noteRefusal = createRefusalLog({ log, now, everyMs: REFUSAL_LOG_EVERY_MS });

	return (req, socket, head) => {
		socket.on('error', () => {
			// ignore (ECONNRESET etc)
		});

		const door = doorFor(req.url);
		if (!door) {
			refuseUpgrade(socket, 404);
			return;
		}
		// Only our own pages may open a live connection (server/socketOrigin.js). Said in the log, with
		// what to do, because the only innocent way to land here is a proxy that rewrites Host.
		if (!isOwnOrigin(req)) {
			log('[ws] refused a connection opened by another site', JSON.stringify({
				origin: String(req.headers.origin || '').slice(0, 200),
				host: String(req.headers.host || '').slice(0, 200),
				hint: 'If this is your own address, set APP_URL to it (your proxy is changing the Host header).',
			}));
			refuseUpgrade(socket, 403);
			return;
		}
		let session = null;
		try {
			session = getSession(req);
		} catch {
			session = null;
		}
		if (!mayEnter(door, session)) {
			noteRefusal(door.name);
			refuseUpgrade(socket, 401);
			return;
		}
		try {
			routes[door.name](req, socket, head);
		} catch {
			try {
				socket.destroy();
			} catch {
				// ignore
			}
		}
	};
}

module.exports = { createUpgradeHandler, refuseUpgrade, doorFor, mayEnter, REFUSAL_LOG_EVERY_MS };
