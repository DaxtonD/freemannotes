'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// FreemanNotes – Production Runtime Server (Phase 10)
//
// Serves the Vite build output, hosts the Yjs WebSocket sync endpoint, and
// integrates PostgreSQL persistence (via Prisma) as the canonical source of
// truth for all document state. Optional Redis for caching + pub/sub.
//
// Architecture:
//   HTTP (same port) ─┬─ Static files from ./dist (SPA fallback)
//                     ├─ REST API (/api/*, /healthz, /readyz)
//                     └─ WebSocket upgrade /yjs/* → y-websocket rooms
//
// Persistence modes (selected via environment variables):
//   1. Relay-only (no DATABASE_URL, no YPERSISTENCE) — pure in-memory relay.
//   2. LevelDB (YPERSISTENCE=/path) — y-websocket's built-in LevelDB (legacy).
//   3. PostgreSQL (DATABASE_URL=...) — Prisma-based durable persistence.
//      Optional: REDIS_URL for fast doc-state caching layer.
//
// Prisma schema uses the `Document` model (mapped to the `document` table)
// to store Yjs binary state. Workspace scoping provides a lightweight
// tenant boundary ready for Phase 11 auth.
//
// Docker / Unraid:
//   - Set DATABASE_URL to your PostgreSQL connection string.
//   - Optionally set REDIS_URL for Redis caching.
//   - Startup automatically syncs schema (defaults to `npx prisma migrate deploy`
//     when prisma/migrations exist). Override with DB_SCHEMA_SYNC=deploy|push|none.
//
// ─────────────────────────────────────────────────────────────────────────────

// ── Load environment (.env) before anything reads process.env ─────────────
try {
	require('dotenv').config();
} catch {
	// ignore if dotenv isn't installed
}

// ── Core Node.js modules ─────────────────────────────────────────────────
const http = require('http');
const fs = require('fs');
const path = require('path');
const {
	logEvent,
	getRoomDebugContext,
	registerRoomSession,
	unregisterRoomSession,
	attachPrismaDebugLogging,
	instrumentRedisClient,
	DEBUG_LOGGING_ENABLED,
} = require('./server/debugLogger');

// ── Configuration (read from environment) ────────────────────────────────
const YPERSISTENCE = String(process.env.YPERSISTENCE || '').trim();
const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();
const REDIS_URL = String(process.env.REDIS_URL || '').trim();
const PORT = Number(process.env.PORT || 27015);
const HOST = String(process.env.HOST || '0.0.0.0').trim() || '0.0.0.0';
const APP_URL = String(process.env.APP_URL || '').trim();
const PGTIMEZONE = String(process.env.PGTIMEZONE || '').trim();
const DIST_DIR = path.join(__dirname, 'dist');
const UPLOAD_DIR = String(process.env.UPLOAD_DIR || path.join(__dirname, 'uploads')).trim();
const APP_VERSION_STRING = (() => { try { return String(require('./package.json').version || 'dev'); } catch { return 'dev'; } })();

// ── y-websocket LevelDB persistence normalization ────────────────────────
// y-websocket reads process.env.YPERSISTENCE at import time.
// Normalize empty/whitespace values before requiring it.
if (YPERSISTENCE.length > 0) {
	process.env.YPERSISTENCE = YPERSISTENCE;
} else {
	delete process.env.YPERSISTENCE;
}

// ── WebSocket + y-websocket ──────────────────────────────────────────────
const WebSocket = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const { getYDoc, docs, getPersistence } = require('y-websocket/bin/utils');
const {
	normalizeWorkspaceMetadataEvent,
	toClientMetadataPayload,
	publishWorkspaceMetadataEvent,
	subscribeToWorkspaceMetadataEvents,
} = require('./server/workspaceMetadataEvents');
const { announceNoteAccessChanged, resolveDocAccess } = require('./server/noteShareRouter');
const { resolveNoteRoomAccess } = require('./server/roomAccess');
const { isWorkspaceEncrypted, isWorkspaceLocked } = require('./server/encryptedWorkspaces');
const { isCheckedIn } = require('./server/e2eePeople');
const { createEncryptedRelay, createPrismaEncryptedRoomStore } = require('./server/encryptedRelay');
const {
	REGISTRY_CROSSOVER_REASON,
	applyRegistryUpdate,
	createRegistryCrossoverCheck,
	loadOtherRegistries,
	registryRoomOf,
} = require('./server/registryCrossover');

// ── Phase 11 auth helpers (JWT cookie sessions) ───────────────────────
const { getSessionFromRequest, setSigningSecret } = require('./server/auth');
const { settleSigningSecret } = require('./server/signingSecret');
const { baseSecurityHeaders, createPagePolicy, readFramingOrigins, summarizeReport } = require('./server/securityHeaders');
const { createRateLimiter } = require('./server/rateLimit');
const { readJsonBody } = require('./server/jsonBody');

// Security headers (server/securityHeaders.js). The page policy is report-only for now; reports are
// logged once per kind, from at most 50 reports per network every 10 minutes, so a stranger posting
// junk can't fill the log.
const FRAMING_ORIGINS = readFramingOrigins();
const BASE_SECURITY_HEADERS = baseSecurityHeaders(FRAMING_ORIGINS);
const pagePolicyFor = createPagePolicy(FRAMING_ORIGINS);
const cspReportLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 50 });
// The grid's diagnostics flush every quarter second while they're on; this is well above that.
const debugLogLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 3000 });
const loggedCspReports = new Set();
const { onSessionsEnded, readLiveSession, whySessionEnded } = require('./server/sessionState');
const { trackConnection, closeConnectionsOf } = require('./server/liveConnections');

// Who each note socket signed in as. Every change a client sends is applied with its socket as the
// transaction origin, so this is how the persistence layer learns who wrote which part of a note
// (YjsPersistenceAdapter._recordUpdateAuthor), and so who placed each @mention.
const yjsConnectionUsers = new WeakMap();
const { isOwnOrigin } = require('./server/socketOrigin');
const { createUpgradeHandler, refuseUpgrade } = require('./server/socketUpgrade');
const { resolveStaticPath } = require('./server/staticPath');

// Signed out (a password reset, "sign out other devices"): close everything that person has open, so
// it all reconnects and is checked again. We can't tell here which sockets belong to the device that
// pressed the button, and it shouldn't lose anything: it reconnects with its fresh cookie.
// A cookie from before the cut-off is turned away at connect with SESSION_ENDED_CODE, not 1008,
// because 1008 makes the app give the room up for good, and the device that pressed the button may
// reconnect before its new cookie has arrived on a slow link. On this code the app keeps retrying
// note rooms, and the metadata socket makes it ask /api/auth/me, which shows the sign-in screen with
// the reason on every device that really was signed out.
const SESSION_ENDED_CODE = 4401;
onSessionsEnded((userId) => {
	closeConnectionsOf(userId, { reason: 'session-ended' });
});
const { shareTargetFallback } = require('./server/shareTargetFallback');
const { createUploadAccessResolver } = require('./server/uploadAccess');
const { markupRoomName, parseMarkupRoomName, resolveMarkupRoomAccess } = require('./server/markupRooms');

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
/**
 * "Have you actually received my edits?" — our own addition to the protocol, because Yjs has no
 * answer for it. A client holding an unsent-edit marker for a room asks, we reply with our live
 * state vector, and it clears the marker only if ours covers its own.
 *
 * It exists because `provider.synced` fires on an INBOUND SyncStep2 (us answering their
 * SyncStep1), which is evidence about the wrong direction of transfer entirely. The client used
 * to clear its marker on that, so a socket dying between their SyncStep1 reply and their
 * SyncStep2 lost the edits silently and permanently. See `src/core/syncConfirm.ts` for the full
 * story.
 *
 * ## THESE INTEGERS ARE DUPLICATED IN `src/core/syncConfirm.ts` AND MUST AGREE.
 * `tests/sync-confirm-protocol-parity.test.js` reads both files and fails if they drift. There
 * is no shared module across the CJS/ESM boundary here, so the duplication is deliberate.
 */
const MESSAGE_SYNC_CONFIRM_REQUEST = 120;
const MESSAGE_SYNC_CONFIRM_STATE = 121;
/** Bit 0 of the reply's flags: this connection may not write, so do not try to push us a diff. */
const SYNC_CONFIRM_FLAG_READ_ONLY = 1;
const WS_READY_STATE_CONNECTING = 0;
const WS_READY_STATE_OPEN = 1;
const PING_TIMEOUT_MS = 30_000;

if (DEBUG_LOGGING_ENABLED) {
	logEvent('SERVER_EVENT', {
		event: 'startup',
		pid: process.pid,
		nodeEnv: String(process.env.NODE_ENV || 'development'),
	});
}

function closeRoleAwareConn(doc, conn) {
	logEvent('WS_EVENT', {
		...getRoomDebugContext(doc && doc.name ? doc.name : null),
		event: 'close-connection',
	});
	if (doc.conns.has(conn)) {
		const controlledIds = doc.conns.get(conn);
		doc.conns.delete(conn);
		awarenessProtocol.removeAwarenessStates(doc.awareness, Array.from(controlledIds || []), null);
		const persistence = getPersistence();
		if (doc.conns.size === 0 && persistence !== null) {
			persistence.writeState(doc.name, doc).then(() => {
				doc.destroy();
			});
			docs.delete(doc.name);
		}
	}
	conn.close();
}

function sendRoleAware(doc, conn, message) {
	logEvent('WS_EVENT', {
		...getRoomDebugContext(doc && doc.name ? doc.name : null),
		event: 'send',
		size: message ? message.length ?? message.byteLength ?? 0 : 0,
	});
	if (conn.readyState !== WS_READY_STATE_CONNECTING && conn.readyState !== WS_READY_STATE_OPEN) {
		closeRoleAwareConn(doc, conn);
		return;
	}
	try {
		conn.send(message, {}, (err) => {
			if (err != null) closeRoleAwareConn(doc, conn);
		});
	} catch {
		closeRoleAwareConn(doc, conn);
	}
}

function setupRoleAwareWSConnection(conn, req, { docName = (req.url || '').slice(1).split('?')[0], gc = true, readOnly = false, userId = null, registryCheck = null } = {}) {
	conn.binaryType = 'arraybuffer';
	const doc = getYDoc(docName, gc);
	// Reads one update from the client and applies it. A list room (notes, labels, collections) is
	// handed a check first (server/registryCrossover.js): an update carrying another workspace's list
	// is not applied, and the socket is closed with the reason the app answers by throwing its local
	// copy of the list away. Every other room reads exactly as it always has. False when refused.
	const applyClientUpdate = (decoder, read) => {
		if (!registryCheck) {
			read(decoder, doc, conn);
			return true;
		}
		const update = decoding.readVarUint8Array(decoder);
		const { crossed } = applyRegistryUpdate({ update, doc, origin: conn, check: registryCheck });
		if (!crossed) return true;
		console.warn('[ws] REFUSED a list update holding entries from another workspace', JSON.stringify({
			room: docName,
			alreadyIn: crossed.from,
			clients: crossed.clients,
			userId,
		}));
		logEvent('WS_EVENT', {
			...getRoomDebugContext(docName),
			event: 'registry-crossover-refused',
			alreadyIn: crossed.from,
			clients: crossed.clients,
			userId,
		});
		conn.close(1008, REGISTRY_CROSSOVER_REASON);
		return false;
	};
	// Watch for changes that matter before any sync message is processed, so both the per-update
	// path and the SyncStep2 (reconnect / page refresh) path are judged the same way. WeakSet-guarded
	// inside, so this is a no-op after the first connection to a room.
	watchNoteDocForMeaningfulChanges(isNoteRoomName(docName) ? doc : null);
	doc.conns.set(conn, new Set());
	// So it can be closed the moment this person's access changes (server/liveConnections.js).
	if (userId) {
		trackConnection(conn, { userId, kind: 'yjs', room: docName });
		yjsConnectionUsers.set(conn, userId);
	}

	conn.on('message', (message) => {
		try {
			logEvent('WS_EVENT', {
				...getRoomDebugContext(docName),
				event: 'receive',
				size: message ? message.length ?? message.byteLength ?? 0 : 0,
			});
			const encoder = encoding.createEncoder();
			const decoder = decoding.createDecoder(new Uint8Array(message));
			const messageType = decoding.readVarUint(decoder);
			switch (messageType) {
				case MESSAGE_SYNC: {
					const syncMessageType = decoding.readVarUint(decoder);
					// Only updates are write operations — close read-only connections that attempt one.
					// SyncStep2 is the client's required response to the server's own SyncStep1 and
					// is part of the normal handshake.  Closing on SyncStep2 would put the Yjs
					// provider into an infinite reconnect loop because the server itself requested it.
					if (readOnly && syncMessageType === syncProtocol.messageYjsUpdate) {
						console.warn('[ws] read-only client attempted write update, closing:', docName);
						conn.close(1008, 'read-only');
						return;
					}
					encoding.writeVarUint(encoder, MESSAGE_SYNC);
					if (syncMessageType === syncProtocol.messageYjsSyncStep1) {
						syncProtocol.readSyncStep1(decoder, encoder, doc);
					} else if (syncMessageType === syncProtocol.messageYjsSyncStep2) {
						if (readOnly) {
							// Consume bytes without applying to the doc.  Read-only clients must not
							// push their local state to the server document.
							decoding.readVarUint8Array(decoder);
						} else {
							// Applied with this socket as the origin, so whatever it brings back from
							// offline is credited to whoever it signed in as (yjsConnectionUsers).
							if (!applyClientUpdate(decoder, syncProtocol.readSyncStep2)) return;
							if (userId) {
								// SyncStep2 is also what a plain PAGE REFRESH sends, so announcing it
								// unconditionally told the other side "they edited it" every time
								// somebody reloaded. Only announce if the merge actually moved
								// something a card would show.
								if (announceNoteChangeIfMeaningful(docName, doc, userId)) {
									noteChangeNotifier?.recordChange(docName, userId);
								}
							}
						}
					} else if (syncMessageType === syncProtocol.messageYjsUpdate) {
						watchNoteDocForMeaningfulChanges(isNoteRoomName(docName) ? doc : null);
						if (!applyClientUpdate(decoder, syncProtocol.readUpdate)) return;
						if (userId) {
							// Fires per keystroke. recordChange coalesces per room - see
							// server/noteChangeEvents.js, where the debouncing is the whole point.
							if (announceNoteChangeIfMeaningful(docName, doc, userId)) {
								noteChangeNotifier?.recordChange(docName, userId);
							}
						}
					}
					if (encoding.length(encoder) > 1) {
						sendRoleAware(doc, conn, encoding.toUint8Array(encoder));
					}
					break;
				}
				case MESSAGE_AWARENESS:
					awarenessProtocol.applyAwarenessUpdate(doc.awareness, decoding.readVarUint8Array(decoder), conn);
					break;
				case MESSAGE_SYNC_CONFIRM_REQUEST: {
					// Answer from the LIVE doc, not from Postgres. The persisted stateVector trails by
					// up to the 5s trailing debounce in YjsPersistenceAdapter, and the question being
					// asked is "did you receive this", not "did you write it to disk" — answering the
					// latter would mean either stalling on that debounce or forcing a database write
					// per confirmation.
					//
					// The doc is guaranteed loaded here: attachRoomConnection awaits `doc.__fnLoaded`
					// (holding the client's messages meanwhile) before this handler is ever attached,
					// so there is no window where we could answer with a convincingly empty vector.
					//
					// No auth work: this socket already passed the room access check in the upgrade
					// handler, and a state vector is strictly less than the document contents we are
					// already streaming over it.
					const confirmEncoder = encoding.createEncoder();
					encoding.writeVarUint(confirmEncoder, MESSAGE_SYNC_CONFIRM_STATE);
					encoding.writeVarUint(confirmEncoder, readOnly ? SYNC_CONFIRM_FLAG_READ_ONLY : 0);
					encoding.writeVarUint8Array(confirmEncoder, Y.encodeStateVector(doc));
					sendRoleAware(doc, conn, encoding.toUint8Array(confirmEncoder));
					break;
				}
			}
		} catch (err) {
			console.error(err);
			doc.emit('error', [err]);
		}
	});

	let pongReceived = true;
	const pingInterval = setInterval(() => {
		if (!pongReceived) {
			if (doc.conns.has(conn)) {
				closeRoleAwareConn(doc, conn);
			}
			clearInterval(pingInterval);
		} else if (doc.conns.has(conn)) {
			pongReceived = false;
			try {
				conn.ping();
			} catch {
				closeRoleAwareConn(doc, conn);
				clearInterval(pingInterval);
			}
		}
	}, PING_TIMEOUT_MS);

	conn.on('close', (code, reason) => {
		logEvent('WS_EVENT', {
			...getRoomDebugContext(docName),
			event: 'socket-close',
		});
		closeRoleAwareConn(doc, conn);
		clearInterval(pingInterval);
	});
	conn.on('pong', () => {
		logEvent('WS_EVENT', {
			...getRoomDebugContext(docName),
			event: 'pong',
		});
		pongReceived = true;
	});

	const syncEncoder = encoding.createEncoder();
	encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
	syncProtocol.writeSyncStep1(syncEncoder, doc);
	sendRoleAware(doc, conn, encoding.toUint8Array(syncEncoder));
	const awarenessStates = doc.awareness.getStates();
	if (awarenessStates.size > 0) {
		const awarenessEncoder = encoding.createEncoder();
		encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
		encoding.writeVarUint8Array(awarenessEncoder, awarenessProtocol.encodeAwarenessUpdate(doc.awareness, Array.from(awarenessStates.keys())));
		sendRoleAware(doc, conn, encoding.toUint8Array(awarenessEncoder));
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// Prisma + Redis initialization (conditional — only when DATABASE_URL is set).
// When DATABASE_URL is absent, the server runs in relay-only mode (legacy).
// ─────────────────────────────────────────────────────────────────────────────

/** @type {import('@prisma/client').PrismaClient | null} */
let prisma = null;

// Gatekeeper for /uploads/. Takes a getter because prisma is only assigned once the
// database connects, well after this module-level code runs.
const uploadAccess = createUploadAccessResolver({ getPrisma: () => prisma });

/** @type {import('ioredis').Redis | null} */
let redis = null;

/** @type {import('ioredis').Redis | null} */
let redisSubscriber = null;

let unsubscribeWorkspaceMetadataEvents = async () => {};

const {
	watchNoteDocForMeaningfulChanges,
	consumeMeaningfulChange,
} = require('./server/noteChangeEvents');

const SERVER_INSTANCE_ID = `${process.pid}:${Math.random().toString(36).slice(2, 10)}`;

/** @type {import('./server/YjsPersistenceAdapter').YjsPersistenceAdapter | null} */
let persistAdapter = null;

/** @type {ReturnType<import('./server/apiRouter').createApiRouter> | null} */
let apiRouter = null;
/**
 * Turns "an authenticated socket wrote to room R" into something clients can act on.
 *
 * Assigned during startup, read from the Yjs websocket handler above it - hence a module-level
 * handle rather than a parameter. Null until persistence is up, and the handler is written to cope
 * with that, because a change nobody can be told about is not worth failing a write over.
 */
let noteChangeNotifier = null;

/**
 * Is this a NOTE room, as opposed to a registry or a markup room?
 *
 * Only note rooms get the meaningful-change filter. A registry update is allowed through
 * unconditionally, because the client treats that event as nothing more than attribution and works
 * out for itself - by diffing the note list - whether anything was added or removed. So a
 * redundant registry event costs nothing, while a missed one would lose the attribution.
 */
function isNoteRoomName(docName) {
	const { parseRoomName, classifyRoom } = require('./server/noteChangeEvents');
	const parsed = parseRoomName(docName);
	if (!parsed) return false;
	return classifyRoom(parsed.rest) === 'note-changed';
}

/**
 * Should this update be announced?
 *
 * Note rooms have to have changed something a card would display; everything else passes through.
 * See UNINTERESTING_METADATA_KEYS in server/noteChangeEvents.js for what does not count - opening
 * a note writes `lastAccessedAt` into SHARED metadata, so reading somebody's note used to tell
 * them you had edited it.
 */
function announceNoteChangeIfMeaningful(docName, doc, userId) {
	if (!userId) return false;
	if (!isNoteRoomName(docName)) return true;
	return consumeMeaningfulChange(doc);
}

/** @type {ReturnType<import('./server/authRouter').createApiAuthRouter> | null} */
let authRouter = null;

/** @type {ReturnType<import('./server/workspaceRouter').createWorkspaceRouter> | null} */
let workspaceRouter = null;

/** @type {ReturnType<import('./server/inviteRouter').createInviteRouter> | null} */
let inviteRouter = null;

/** @type {ReturnType<import('./server/shareRouter').createShareRouter> | null} */
let shareRouter = null;

/** @type {ReturnType<import('./server/noteShareRouter').createNoteShareRouter> | null} */
let noteShareRouter = null;

/** @type {ReturnType<import('./server/profileRouter').createProfileRouter> | null} */
let profileRouter = null;

/** @type {ReturnType<import('./server/noteMediaRouter').createNoteMediaRouter> | null} */
let noteMediaRouter = null;

/** @type {ReturnType<import('./server/activityRouter').createActivityRouter> | null} */
let activityRouter = null;

/** @type {ReturnType<import('./server/importRouter').createImportRouter> | null} */
let importRouter = null;
/** @type {ReturnType<import('./server/accessKeyRouter').createAccessKeyRouter> | null} */
let accessKeyRouter = null;
/** @type {ReturnType<import('./server/appLockRouter').createAppLockRouter> | null} */
let appLockRouter = null;
/** @type {ReturnType<import('./server/e2eeRouter').createE2eeRouter> | null} */
let e2eeRouter = null;
/** @type {ReturnType<import('./server/e2eePeopleRouter').createE2eePeopleRouter> | null} */
let e2eePeopleRouter = null;
/** @type {ReturnType<import('./server/noteStates').createNoteStatesRouter> | null} */
let noteStatesRouter = null;

/** @type {ReturnType<import('./server/supporterRouter').createSupporterRouter> | null} */
let supporterRouter = null;

/** @type {ReturnType<import('./server/adminRouter').createAdminRouter> | null} */
let adminRouter = null;

/** @type {ReturnType<import('./server/preferencesRouter').createPreferencesRouter> | null} */
let preferencesRouter = null;


/** @type {ReturnType<import('./server/pushRouter').createPushRouter> | null} */
let pushRouter = null;

/** @type {ReturnType<import('./server/trashCleanup').createTrashCleanup> | null} */
let trashCleanup = null;

/** @type {ReturnType<import('./server/workspaceCleanup').createWorkspaceCleanup> | null} */
let workspaceCleanup = null;

if (DATABASE_URL.length > 0) {
	// ── PostgreSQL via Prisma ─────────────────────────────────────────────
	try {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({
			// Log warn/error in all environments; opt-in to query logging via LOG_PRISMA_QUERIES=true.
			log: process.env.LOG_PRISMA_QUERIES === 'true'
				? ['query', 'warn', 'error']
				: ['warn', 'error'],
		});
		attachPrismaDebugLogging(prisma);
		console.info('[server] Prisma client initialized (DATABASE_URL is set)');

		// Log PGTIMEZONE if configured. The actual SET timezone = '...' runs
		// in the async boot sequence after database provisioning, so it takes
		// effect before any timestamp-returning queries execute.
		if (PGTIMEZONE.length > 0) {
			console.info(`[server] PGTIMEZONE configured: ${PGTIMEZONE}`);
		}
	} catch (err) {
		console.error('[server] Failed to initialize Prisma client:', err.message);
		console.error('[server] PostgreSQL persistence will be DISABLED.');
		prisma = null;
	}

	// ── Redis (optional, only if REDIS_URL is set) ───────────────────────
	if (REDIS_URL.length > 0) {
		try {
			const Redis = require('ioredis');
			const redisClient = new Redis(REDIS_URL, {
				// Reconnect automatically with exponential backoff (max 10 s).
				retryStrategy: (times) => Math.min(times * 200, 10_000),
				// ── Key resilience settings ──
				// null = commands queue indefinitely until Redis reconnects instead
				// of failing after N attempts. This prevents unhandled rejections
				// from crashing the process during transient network outages.
				maxRetriesPerRequest: null,
				// Keep the offline queue enabled (default true) — pending commands are
				// buffered and replayed automatically once the connection is restored.
				enableOfflineQueue: true,
				lazyConnect: false,
				// Automatically reconnect when the server sends a read-only or
				// connection-reset error (ECONNRESET, READONLY, etc.).
				reconnectOnError: (err) => {
					const msg = err.message || '';
					return msg.includes('READONLY') || msg.includes('ECONNRESET');
				},
			});
			redisClient.on('connect', () => console.info('[server] Redis connected'));
			redisClient.on('ready', () => console.info('[server] Redis ready'));
			redisClient.on('close', () => console.warn('[server] Redis connection closed'));
			redisClient.on('reconnecting', (ms) => console.info(`[server] Redis reconnecting in ${ms}ms`));
			redisClient.on('error', (err) => console.warn('[server] Redis error:', err.message));
			const subscriberClient = redisClient.duplicate();
			subscriberClient.on('connect', () => console.info('[server] Redis subscriber connected'));
			subscriberClient.on('ready', () => console.info('[server] Redis subscriber ready'));
			subscriberClient.on('close', () => console.warn('[server] Redis subscriber connection closed'));
			subscriberClient.on('reconnecting', (ms) => console.info(`[server] Redis subscriber reconnecting in ${ms}ms`));
			subscriberClient.on('error', (err) => console.warn('[server] Redis subscriber error:', err.message));
			redis = instrumentRedisClient(redisClient, 'redis');
			redisSubscriber = instrumentRedisClient(subscriberClient, 'redis-subscriber');
			console.info('[server] Redis client initialized (REDIS_URL is set)');
		} catch (err) {
			console.error('[server] Failed to initialize Redis client:', err.message);
			console.error('[server] Redis caching will be DISABLED.');
			redis = null;
		}
	}

	// ── Persistence adapter + API router (only with valid Prisma) ────────
	if (prisma) {
		// Guard: if Prisma Client is stale (schema changed but `prisma generate` wasn't run),
		// model delegates will be missing and device-scoped preference persistence will fail.
		if (!prisma.userDevicePreference) {
			console.error('[server] Prisma Client is missing model delegate: userDevicePreference');
			console.error('[server] This usually means the schema changed but Prisma Client was not regenerated.');
			console.error('[server] Fix: stop the dev server, run `npm run db:generate`, then restart.');
			throw new Error('Stale Prisma Client: missing userDevicePreference delegate');
		}
		// Persistence adapter is optional; auth/workspaces should still work even
		// if persistence fails to initialize.
		try {
			const { YjsPersistenceAdapter } = require('./server/YjsPersistenceAdapter');
			persistAdapter = new YjsPersistenceAdapter(prisma, {
				redis: redis || null,
				workspaceName: 'default',
				debounceMs: 2000,
				connectionUserId: (origin) => (origin && typeof origin === 'object' ? yjsConnectionUsers.get(origin) || null : null),
				// The Share box's own test: a mention invites someone only if its author passes it.
				canShareNote: async (userId, docId) => {
					const actor = await prisma.user.findUnique({ where: { id: userId }, select: { disabled: true } });
					if (!actor || actor.disabled) return false;
					const access = await resolveDocAccess(prisma, { userId }, docId, { context: 'mention-invitation' });
					return Boolean(access && access.canManage);
				},
				onActivityEmitted: ({ targetUserIds: userIds }) => {
					broadcastWorkspaceMetadataChanged({
						reason: 'inbox_updated',
						workspaceId: null,
						userIds,
					});
				},
				// An @mention of someone without access quietly creates a share invitation,
				// and that invitation is the ONLY thing the recipient can act on — it sits
				// in their notification bell awaiting an answer. This hook existed on the
				// adapter but was never wired here, so nothing told the recipient's client
				// that its pending-invitation count had changed: the bell badge stayed at
				// zero until something else happened to refresh share state, and the
				// invitation only appeared once they opened the panel by hand. It went
				// unnoticed because the mention ALSO used to drop a visible inbox card,
				// whose unread count was folded into the same badge and covered for it.
				// Splitting the two surfaces took that cover away and exposed the real gap.
				//
				// 'note-share-' prefix matters: the client keys its debounced
				// refreshNoteShareState() off exactly that prefix (App.tsx,
				// isNoteShareMetadataEvent). Push is NOT sent from here — onMentionNotification
				// below already sends one for this same mention, and two would be two buzzes.
				onMentionInvitationCreated: async ({ targetUserId, docId }) => {
					broadcastWorkspaceMetadataChanged({
						reason: 'note-share-invited',
						workspaceId: null,
						docId,
						userIds: [targetUserId],
					});
					// And to everyone in the note, so the mention reads "invited" for its sharers.
					announceNoteAccessChanged(prisma, broadcastWorkspaceMetadataChanged, docId).catch(() => {});
				},
				onMentionRevoked: ({ revokedUserIds }) => {
					broadcastWorkspaceMetadataChanged({
						reason: 'inbox_updated',
						workspaceId: null,
						userIds: revokedUserIds,
					});
				},
				onMentionNotification: async ({ targetUserId, actorId, docId, noteTitle, mentionExcerpt }) => {
					try {
						// Don't buzz someone's phone to tell them what they just typed. Mentioning
						// yourself is a bookmark — it still earns an inbox card, because that's the
						// point of tagging yourself, but a push is pure noise.
						if (actorId && targetUserId === actorId) return;

						// Check if the user has opted out of mention push notifications.
						const pref = await prisma.userPreference.findUnique({
							where: { userId: targetUserId },
							select: { mentionNotifications: true },
						});
						if (pref && pref.mentionNotifications === false) return;

						// Resolve actor name for the push title.
						let actorName = 'Someone';
						if (actorId) {
							const actor = await prisma.user.findUnique({
								where: { id: actorId },
								select: { name: true },
							});
							if (actor?.name) actorName = actor.name;
						}

						const { sendPushToUser } = require('./server/pushService');
						await sendPushToUser(prisma, targetUserId, {
							type: 'mention',
							title: `${actorName} mentioned you`,
							body: mentionExcerpt || noteTitle || 'in a note',
							data: { type: 'mention', docId, url: '/' },
						});
					} catch (pushErr) {
						console.warn('[push] mention push failed:', pushErr.message);
					}
				},
			});
			console.info('[server] YjsPersistenceAdapter initialized');
		} catch (err) {
			console.error('[server] Failed to initialize persistence adapter:', err && err.stack ? err.stack : err.message);
			persistAdapter = null;
		}

		// REST API router requires persistence adapter.
		if (persistAdapter) {
			try {
				const { createApiRouter } = require('./server/apiRouter');
				// Same emit path as onWorkspaceMetadataChanged below: broadcast locally, then publish
				// to Redis for the other instances when Redis is present. Redis is optional, so the
				// local broadcast cannot be conditional on it.
				const { createNoteChangeNotifier } = require('./server/noteChangeEvents');
				noteChangeNotifier = createNoteChangeNotifier({
					prisma,
					emit: (event) => {
						const normalized = normalizeWorkspaceMetadataEvent({
							...event,
							type: 'workspace-metadata-changed',
							origin: SERVER_INSTANCE_ID,
						});
						if (!normalized) return;
						broadcastWorkspaceMetadataChanged(normalized);
						if (redis) {
							void publishWorkspaceMetadataEvent(redis, normalized).catch(() => undefined);
						}
					},
				});

				apiRouter = createApiRouter({
					prisma,
					adapter: persistAdapter,
					timezone: PGTIMEZONE || null,
					// Lets a permanent delete stop the room being flushed back. Same
					// dependency-injection shape as onWorkspaceMetadataChanged below.
					onNoteDocumentDeleted: markNoteDocumentDeleted,
					// An encrypted note's tombstone is written with the delete; this closes the copies that
					// have its room open on the relay. Looked up when called: the relay is made further down.
					onEncryptedRoomDeleted: (docName) => encryptedRelay?.roomDeleted(docName),
					onWorkspaceMetadataChanged: async (event) => {
						const normalized = normalizeWorkspaceMetadataEvent({
							...event,
							type: 'workspace-metadata-changed',
							origin: SERVER_INSTANCE_ID,
						});
						if (!normalized) return;
						broadcastWorkspaceMetadataChanged(normalized);
						if (redis) {
							await publishWorkspaceMetadataEvent(redis, normalized);
						}
					},
				});
				console.info('[server] REST API router initialized');
			} catch (err) {
				console.error('[server] Failed to initialize REST API router:', err.message);
				apiRouter = null;
			}
		}

		// Auth + tenancy routers should come up whenever Prisma is available.
		try {
			const { createApiAuthRouter } = require('./server/authRouter');
			authRouter = createApiAuthRouter({ prisma });
			console.info('[server] Auth API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Auth API router:', err.message);
			authRouter = null;
		}

		try {
			const { createWorkspaceRouter } = require('./server/workspaceRouter');
			workspaceRouter = createWorkspaceRouter({
				prisma,
				onWorkspaceMetadataChanged: async (event) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						...event,
						type: 'workspace-metadata-changed',
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Workspace API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Workspace API router:', err.message);
			workspaceRouter = null;
		}

		// Wakes these people's open apps about people in an encrypted workspace (plan decision 66): a
		// check's other side, a waiting panel, the bell's "check in" item. Names nothing: the apps fetch.
		const wakeForPeople = (userIds, workspaceId, reason = 'e2ee-people') => {
			// No one named means EVERYONE connected to broadcastWorkspaceMetadataChanged: never that here.
			const named = Array.isArray(userIds) ? userIds.filter((id) => typeof id === 'string' && id) : [];
			if (named.length === 0) return;
			const normalized = normalizeWorkspaceMetadataEvent({
				type: 'workspace-metadata-changed',
				reason,
				workspaceId: workspaceId || null,
				userIds: named,
				origin: SERVER_INSTANCE_ID,
			});
			if (!normalized) return;
			broadcastWorkspaceMetadataChanged(normalized);
			if (redis) void publishWorkspaceMetadataEvent(redis, normalized).catch(() => undefined);
		};
		// Pushes and inbox lines about people being checked in (server/e2eePeopleNotices.js), shared by the
		// invite router (someone joined and waits) and the people router (checks and admissions).
		const { createPeopleNotices } = require('./server/e2eePeopleNotices');
		const peopleNotices = createPeopleNotices({
			prisma,
			sendPushToUser: (...args) => require('./server/pushService').sendPushToUser(...args),
			emitActivity: (...args) => require('./server/activityEmitter').emitActivity(...args),
			wake: wakeForPeople,
		});

		try {
			const { createInviteRouter } = require('./server/inviteRouter');
			inviteRouter = createInviteRouter({
				prisma,
				onJoinedEncryptedWorkspace: (joined) => peopleNotices.waiting(joined),
				onWorkspaceMetadataChanged: async (event) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						...event,
						type: 'workspace-metadata-changed',
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Invite API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Invite API router:', err.message);
			inviteRouter = null;
		}

		try {
			const { createShareRouter } = require('./server/shareRouter');
			shareRouter = createShareRouter({ prisma, persistence: persistAdapter, timezone: PGTIMEZONE || null });
			console.info('[server] Share API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Share API router:', err.message);
			shareRouter = null;
		}

		try {
			const { createNoteShareRouter } = require('./server/noteShareRouter');
			noteShareRouter = createNoteShareRouter({
				prisma,
				persistence: persistAdapter,
				onWorkspaceMetadataChanged: async (event) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						...event,
						type: 'workspace-metadata-changed',
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Note share API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Note share API router:', err.message);
			noteShareRouter = null;
		}

		try {
			const { createProfileRouter } = require('./server/profileRouter');
			profileRouter = createProfileRouter({
				prisma,
				uploadDir: UPLOAD_DIR,
				onWorkspaceMetadataChanged: async (event) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						...event,
						type: 'workspace-metadata-changed',
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Profile API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Profile API router:', err.message);
			profileRouter = null;
		}

		try {
			const { createNoteMediaRouter } = require('./server/noteMediaRouter');
			noteMediaRouter = createNoteMediaRouter({
				prisma,
				uploadDir: UPLOAD_DIR,
				onWorkspaceMetadataChanged: async (event) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						...event,
						type: 'workspace-metadata-changed',
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Note media API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Note media API router:', err.message);
			noteMediaRouter = null;
		}

		try {
			const { createActivityRouter } = require('./server/activityRouter');
			activityRouter = createActivityRouter({
				prisma,
				onWorkspaceMetadataChanged: async (event) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						...event,
						type: 'workspace-metadata-changed',
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Activity / Inbox API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Activity API router:', err.message);
			activityRouter = null;
		}

		try {
			const { createImportRouter } = require('./server/importRouter');
			importRouter = createImportRouter(prisma, persistAdapter);
			console.info('[server] Import / Export API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Import/Export router:', err.message);
			importRouter = null;
		}

		try {
			const { createAccessKeyRouter } = require('./server/accessKeyRouter');
			accessKeyRouter = createAccessKeyRouter({ prisma, persistence: persistAdapter, uploadDir: UPLOAD_DIR });
			console.info('[server] Access key API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Access key router:', err.message);
			accessKeyRouter = null;
		}

		try {
			const { createAppLockRouter } = require('./server/appLockRouter');
			appLockRouter = createAppLockRouter({ prisma });
			console.info('[server] Fingerprint lock API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Fingerprint lock router:', err.message);
			appLockRouter = null;
		}

		try {
			const { createE2eeRouter } = require('./server/e2eeRouter');
			e2eeRouter = createE2eeRouter({
				prisma,
				// Wakes the person's other devices for a check between two of them (plan decision 47e).
				// Names no session: the devices fetch their own requests and messages.
				onPairingChanged: (userId) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						type: 'workspace-metadata-changed',
						reason: 'e2ee-pairing',
						workspaceId: null,
						userIds: [userId],
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) void publishWorkspaceMetadataEvent(redis, normalized).catch(() => undefined);
				},
				// A removed device's browser was signed out (decision 49a): forget the cached answer and
				// close the account's sockets, so that browser's reconnect is refused and the rest carry on.
				onDeviceRemoved: (userId) => {
					const { forgetSessionState } = require('./server/sessionState');
					forgetSessionState(userId);
					closeConnectionsOf(userId, { reason: 'session-ended' });
				},
				// Start over locked workspaces, or the old phrase opened them: their sockets reconnect, read-only
				// or writable again (server/encryptedRelay.js), and every device redraws its list.
				onLockChanged: (userId, workspaceIds) => {
					const { accessChanged } = require('./server/liveConnections');
					for (const workspaceId of workspaceIds) accessChanged(userId, workspaceId);
				},
				// The inbox's line for a device set up, or a Not me; then the inbox refreshes.
				onPairingEnded: (ending) => {
					const { recordDeviceCheckEnding } = require('./server/deviceCheckActivity');
					void recordDeviceCheckEnding(prisma, ending)
						.then((activityId) => {
							if (activityId) broadcastWorkspaceMetadataChanged({ reason: 'inbox_updated', workspaceId: null, userIds: [ending.userId] });
						})
						.catch((error) => console.warn('[inbox] device check record failed:', error?.message || error));
				},
				// A request is something to answer: it pushes once to the person's devices that hold their
				// keys, never the one that asked (decision 47g; 51: only the ones that can answer).
				onPairingRequested: ({ userId, appDeviceId }) => {
					const { sendPushToUser } = require('./server/pushService');
					const { answeringAppDeviceIds } = require('./server/e2eePairing');
					void answeringAppDeviceIds(prisma, userId, appDeviceId)
						.then((onlyDeviceIds) => sendPushToUser(
							prisma,
							userId,
							{
								type: 'e2ee-pairing',
								title: 'Another of your devices wants your encrypted workspaces',
								body: 'Open Freeman here to compare pictures with it, or say no if it isn\'t yours.',
								data: { type: 'e2ee-pairing', url: '/' },
							},
							{ onlyDeviceIds, excludeDeviceId: appDeviceId || undefined }
						))
						.catch((error) => console.warn('[push] e2ee-pairing push failed:', error?.message || error));
				},
			});
			console.info('[server] Encrypted workspaces keys router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize encrypted workspaces keys router:', err.message);
			e2eeRouter = null;
		}

		try {
			const { createE2eePeopleRouter } = require('./server/e2eePeopleRouter');
			e2eePeopleRouter = createE2eePeopleRouter({
				prisma,
				notices: peopleNotices,
				onPeopleChanged: (userIds, workspaceId) => wakeForPeople(userIds, workspaceId),
			});
			console.info('[server] Encrypted workspaces people router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize encrypted workspaces people router:', err.message);
			e2eePeopleRouter = null;
		}

		try {
			const { createNoteStatesRouter } = require('./server/noteStates');
			noteStatesRouter = createNoteStatesRouter(prisma, persistAdapter);
			console.info('[server] Note states API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Note states router:', err.message);
			noteStatesRouter = null;
		}

		try {
			const { createSupporterRouter } = require('./server/supporterRouter');
			supporterRouter = createSupporterRouter({ prisma });
			console.info('[server] Supporter API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Supporter API router:', err.message);
			supporterRouter = null;
		}

		try {
			const { createAdminRouter } = require('./server/adminRouter');
			adminRouter = createAdminRouter({ prisma });
			console.info('[server] Admin API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Admin API router:', err.message);
			adminRouter = null;
		}

		try {
			const { createPreferencesRouter } = require('./server/preferencesRouter');
			preferencesRouter = createPreferencesRouter({
				prisma,
				timezone: PGTIMEZONE || null,
				onUserPreferencesChanged: async (userId) => {
					const normalized = normalizeWorkspaceMetadataEvent({
						type: 'workspace-metadata-changed',
						reason: 'user-preferences-changed',
						userIds: [userId],
						origin: SERVER_INSTANCE_ID,
					});
					if (!normalized) return;
					broadcastWorkspaceMetadataChanged(normalized);
					if (redis) {
						await publishWorkspaceMetadataEvent(redis, normalized);
					}
				},
			});
			console.info('[server] Preferences API router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Preferences API router:', err.message);
			preferencesRouter = null;
		}

		try {
			const { createPushRouter } = require('./server/pushRouter');
			pushRouter = createPushRouter({ prisma, redis });
			console.info('[server] Push notification router initialized');
		} catch (err) {
			console.error('[server] Failed to initialize Push notification router:', err.message);
			pushRouter = null;
		}

		// Start reminder scheduler — fires push notifications for due note reminders.
		try {
			const { startReminderScheduler } = require('./server/pushService');
			// Pass a broadcast callback that (a) directly notifies WS clients in this
			// process so the bell badge refreshes even without Redis, and (b) publishes
			// to Redis for cross-instance delivery in multi-instance deployments.
			// Using origin: SERVER_INSTANCE_ID prevents the Redis subscriber from
			// re-broadcasting the event on this instance (no double delivery).
			startReminderScheduler(prisma, redis, async ({ userId, workspaceId }) => {
				const normalized = normalizeWorkspaceMetadataEvent({
					type: 'workspace-metadata-changed',
					reason: 'reminder-fired',
					userIds: [userId],
					workspaceId,
					origin: SERVER_INSTANCE_ID,
				});
				if (!normalized) return;
				broadcastWorkspaceMetadataChanged(normalized);
				if (redis) {
					await publishWorkspaceMetadataEvent(redis, normalized);
				}
			});
		} catch (err) {
			console.warn('[server] Reminder scheduler failed to start:', err.message);
		}
	}
} else {
	console.info('[server] DATABASE_URL not set — running in relay-only mode (no PostgreSQL persistence)');
}

// ─────────────────────────────────────────────────────────────────────────────
// y-websocket custom persistence binding.
//
// When the PostgreSQL persistence adapter is active, we register it as
// y-websocket's persistence layer. This replaces the built-in LevelDB
// persistence (YPERSISTENCE env var) when both are configured — PostgreSQL
// takes precedence.
// ─────────────────────────────────────────────────────────────────────────────
// ── Deleted-document tombstones ──────────────────────────────────────────
//
// Deleting a note's row is not enough on its own, because the server writes a room back to
// Postgres when its last connection closes (see closeRoleAwareConn and the room-loading path,
// both via getPersistence().writeState). Permanently deleting a note therefore races that
// write: destroy the local doc, the socket closes, the server flushes the room, and the DELETE
// that follows may land either side of it.
//
// Measured, not theorised: an attached drawing was deleted and its row reappeared with a fresh
// `createdAt` while its note id dated from hours earlier. Two of the three delete paths happened
// to win the race; this one lost. A fix that depends on winning a race is not a fix.
//
// So a delete leaves a short-lived tombstone and the write path refuses to resurrect it. The TTL
// only has to outlive an in-flight flush, hence a minute rather than anything persistent.
//
// Known limit, deliberately not solved here: if ANOTHER device still holds the room open, its
// own disconnect flush after the tombstone expires can bring the note back. Deleting a note
// somebody else has open is a broader design question than this fix.
const DELETED_DOC_TOMBSTONE_MS = 60_000;
/** @type {Map<string, number>} docName -> expiry timestamp */
const recentlyDeletedDocs = new Map();

function markNoteDocumentDeleted(docName) {
	const name = String(docName || '').trim();
	if (!name) return;
	recentlyDeletedDocs.set(name, Date.now() + DELETED_DOC_TOMBSTONE_MS);
}

function isRecentlyDeletedDoc(docName) {
	const expiry = recentlyDeletedDocs.get(docName);
	if (expiry === undefined) return false;
	if (expiry <= Date.now()) {
		recentlyDeletedDocs.delete(docName);
		return false;
	}
	return true;
}


if (persistAdapter) {
	// y-websocket's utils.js exposes `setPersistence(persistence)` which
	// accepts an object with { bindState, writeState } methods. This is the
	// official extension point for custom persistence backends.
	try {
		const { setPersistence } = require('y-websocket/bin/utils');
		// The server's own record of when a note went into the trash and whose connection put it there,
		// which the trash auto-delete goes by (server/noteTrashRecords.js). Watching starts before the
		// saved copy loads; loading isn't anyone's connection, so it records nothing.
		const { createNoteTrashRecorder } = require('./server/noteTrashRecords');
		const noteTrashRecorder = prisma
			? createNoteTrashRecorder({
					prisma,
					connectionUserId: (origin) => (origin && typeof origin === 'object' ? yjsConnectionUsers.get(origin) || null : null),
				})
			: null;
		setPersistence({
			bindState: (docName, yDoc) => {
				if (noteTrashRecorder && isNoteRoomName(docName)) noteTrashRecorder.watch(yDoc, docName);
				// Kept on the room so a new connection can wait for the saved copy to load before
				// answering its client (see attachRoomConnection in the /yjs connection handler).
				//
				// A REJECTION here means the stored copy could not be read, so the room is empty
				// when it should not be. That is recorded on the doc rather than rethrown: the
				// promise y-websocket gets must still resolve, or the rejection surfaces as an
				// unhandled one somewhere inside its own plumbing. attachRoomConnection reads the
				// flag and refuses to serve the room.
				const loaded = persistAdapter.bindState(docName, yDoc);
				yDoc.__fnLoaded = Promise.resolve(loaded).then(
					() => { yDoc.__fnLoadFailed = false; },
					(err) => {
						yDoc.__fnLoadFailed = true;
						console.error(
							`[server] room ${docName} failed to load its saved copy; refusing to serve it empty:`,
							err && err.message ? err.message : String(err)
						);
					}
				);
				return yDoc.__fnLoaded;
			},
			writeState: (docName, yDoc) => {
				// The exact line the resurrection happened on. Both callers of writeState go
				// through this object (getPersistence()), so guarding here covers them both.
				if (isRecentlyDeletedDoc(docName)) {
					console.info(`[server] refused to re-persist deleted doc ${docName}`);
					return Promise.resolve();
				}
				return persistAdapter.writeState(docName, yDoc);
			},
		});
		console.info('[server] y-websocket persistence bound to PostgreSQL adapter');
	} catch (err) {
		console.error('[server] Failed to bind y-websocket persistence:', err.message);
		console.error('[server] Falling back to default y-websocket persistence (LevelDB or none).');
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// URL / path helpers (unchanged from original server.js)
// ─────────────────────────────────────────────────────────────────────────────

function normalizedAppUrl() {
	if (APP_URL.length === 0) {
		return `http://localhost:${PORT}`;
	}
	try {
		const u = new URL(APP_URL);
		u.pathname = '/';
		u.search = '';
		u.hash = '';
		return String(u).replace(/\/$/, '');
	} catch {
		return `http://localhost:${PORT}`;
	}
}

function wsUrlFromAppUrl(baseUrl) {
	try {
		const u = new URL(baseUrl);
		const wsProtocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
		return `${wsProtocol}//${u.host}/yjs/<room>`;
	} catch {
		return `ws://localhost:${PORT}/yjs/<room>`;
	}
}

function safePathFromUrl(urlPathname) {
	// Never outside dist/ (server/staticPath.js).
	return resolveStaticPath(DIST_DIR, urlPathname);
}

function contentTypeFor(filePath) {
	const ext = path.extname(filePath).toLowerCase();
	if (ext === '.html') return 'text/html; charset=utf-8';
	if (ext === '.js') return 'text/javascript; charset=utf-8';
	if (ext === '.mjs') return 'text/javascript; charset=utf-8';
	if (ext === '.css') return 'text/css; charset=utf-8';
	if (ext === '.json') return 'application/json; charset=utf-8';
	if (ext === '.svg') return 'image/svg+xml';
	if (ext === '.png') return 'image/png';
	if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
	if (ext === '.webp') return 'image/webp';
	if (ext === '.ico') return 'image/x-icon';
	if (ext === '.txt') return 'text/plain; charset=utf-8';
	return 'application/octet-stream';
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP server — serves static files, REST API, and SPA fallback.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The session a request may use, or null. A cookie from before the account's cut-off (a password
 * reset, "sign out other devices"), or for an account that's turned off or gone, counts as none, and
 * `req.sessionEndedBecause` says which so /api/auth/me can tell the person.
 *
 * If the lookup itself fails, the cookie is taken at its word, as it always was before: a database
 * hiccup must not sign everybody out, and the route will hit the same database and fail anyway.
 */
async function readRequestSession(req) {
	const session = getSessionFromRequest(req);
	if (!session || !prisma) return session;
	try {
		const live = await readLiveSession(prisma, req);
		req.sessionEndedBecause = live.endedBecause;
		return live.session;
	} catch (err) {
		console.warn('[session] could not check a session, letting it through:', err?.message || err);
		return session;
	}
}

const server = http.createServer(async (req, res) => {
	try {
		// Attach auth context (if session cookie is present).
		req.auth = await readRequestSession(req);
		for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) res.setHeader(name, value);

		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

		// What the report-only page policy would have blocked. Logged once per kind; never answers
		// anything but 204, and never logs a full address (they can hold share tokens).
		if (req.method === 'POST' && url.pathname === '/api/csp-report') {
			void (async () => {
				const body = cspReportLimiter.allowRequest(req) ? await readJsonBody(req, { maxBytes: 16 * 1024 }) : null;
				for (const report of body ? summarizeReport(body) : []) {
					const kind = `${report.directive} ${report.what} ${report.page}`;
					if (loggedCspReports.has(kind) || loggedCspReports.size >= 500) continue;
					loggedCspReports.add(kind);
					console.warn(`[csp] would block ${report.directive}: ${report.what || '(unknown)'} on ${report.page || '(unknown page)'}`);
				}
				if (!res.headersSent) {
					res.writeHead(204);
					res.end();
				}
			})();
			return;
		}

		// The app's own diagnostics. Signed-in people only, a megabyte a batch, and a generous limit
		// per person: it used to take any amount from anyone, and a client-sent `channel: "masonry"`
		// wrote to disk even with DEBUG_LOGGING off. The app drops a refused batch without retrying.
		if (req.method === 'POST' && url.pathname === '/api/debug-log') {
			if (!req.auth || !debugLogLimiter.allow(req.auth.userId)) {
				res.writeHead(req.auth ? 429 : 401, { 'Cache-Control': 'no-store' });
				res.end();
				return;
			}
			void (async () => {
				const body = await readJsonBody(req, { maxBytes: 1024 * 1024 });
				if (!body || typeof body !== 'object') {
					res.writeHead(400);
					res.end('Bad Request');
					return;
				}
				const events = Array.isArray(body) ? body : Array.isArray(body.events) ? body.events : [body];
				for (const entry of events.slice(0, 1000)) {
					if (!entry || typeof entry !== 'object') continue;
					const eventType = typeof entry.type === 'string' && entry.type.trim() ? entry.type.trim().slice(0, 80) : 'CLIENT_EVENT';
					// Ours after theirs, so a client can't pass itself off as someone or somewhere else.
					logEvent(eventType, { ...entry, source: 'client', ip: req.socket.remoteAddress || null, userId: req.auth.userId });
				}
				res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
				res.end('{"ok":true}');
			})();
			return;
		}

		// ── Access keys: Preferences (signed in) and programs (with a key) ──
		// Ahead of the auth router, whose same-origin check would turn every program away: a key
		// request has no Origin, and needs none, because the key routes never read the cookie that
		// check protects. The router runs that check itself for its signed-in routes.
		if (accessKeyRouter && accessKeyRouter(req, res)) {
			return;
		}

		// ── Auth API router ──────────────────────────────────────────────
		if (authRouter && authRouter(req, res)) {
			return;
		}

		// ── Fingerprint lock: the setting and this person's passkeys ─────
		if (appLockRouter && appLockRouter(req, res)) {
			return;
		}

		// ── Encrypted workspaces: your own keys (ahead of the workspaces router, which shares a prefix) ──
		if (e2eeRouter && e2eeRouter(req, res)) {
			return;
		}
		// ── …and people in them: checks and admissions (also ahead of the workspaces router) ──
		if (e2eePeopleRouter && e2eePeopleRouter(req, res)) {
			return;
		}

		// ── Workspaces API router ───────────────────────────────────────
		if (workspaceRouter && workspaceRouter(req, res)) {
			return;
		}

		// ── Invites API router ──────────────────────────────────────────
		if (inviteRouter && inviteRouter(req, res)) {
			return;
		}

		// ── Share API router ────────────────────────────────────────────
		if (shareRouter && shareRouter(req, res)) {
			return;
		}

		// ── Note-share collaboration router ─────────────────────────────
		if (noteShareRouter && noteShareRouter(req, res)) {
			return;
		}

		// ── Activity / Inbox router ──────────────────────────────────────
		if (activityRouter && activityRouter(req, res)) {
			return;
		}

		// ── Import / Export router ───────────────────────────────────────
		if (importRouter && importRouter(req, res)) {
			return;
		}

		// ── Notes in bulk, for a device that hasn't got them yet ─────────
		if (noteStatesRouter && noteStatesRouter(req, res)) {
			return;
		}

		// ── Supporter router ─────────────────────────────────────────────
		if (supporterRouter && supporterRouter(req, res)) {
			return;
		}

		// ── Profile API router ──────────────────────────────────────────
		if (profileRouter && profileRouter(req, res)) {
			return;
		}

		if (noteMediaRouter && noteMediaRouter(req, res)) {
			return;
		}

		// ── Admin API router ────────────────────────────────────────────
		if (adminRouter && adminRouter(req, res)) {
			return;
		}

		// ── REST API router (when PostgreSQL persistence is active) ──────
		// Try the API router first. If it handles the request, we're done.
		if (apiRouter && apiRouter(req, res)) {
			return;
		}

		// ── Preferences API router ───────────────────────────────────────
		// Handles /api/user/preferences GET and POST endpoints.
		if (preferencesRouter && preferencesRouter(req, res)) {
			return;
		}

		// ── Push notification router ─────────────────────────────────────
		// Handles /api/push/* — subscription management, test push, reminders.
		if (pushRouter && pushRouter(req, res)) {
			return;
		}

		// ── Share to Freeman Notes, when no service worker caught it ─────
		// (server/shareTargetFallback.js). Before the method guard: it's a POST.
		if (shareTargetFallback(req, res)) {
			return;
		}

		// ── Method guard ─────────────────────────────────────────────────
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			res.writeHead(405);
			res.end('Method Not Allowed');
			return;
		}

		// ── Health endpoint (always available, even without PostgreSQL) ──
		if (url.pathname === '/healthz') {
			res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('ok');
			return;
		}

		// ── Version endpoint (unauthenticated — used by PWA update polling) ──
		// Returns the running server build version so the client can detect
		// when a new deployment is available without relying solely on the
		// service-worker update mechanism (unreliable on iOS standalone PWA).
		if (url.pathname === '/api/version') {
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
			res.end(JSON.stringify({ version: APP_VERSION_STRING }));
			return;
		}

		// ── Static file serving from dist ────────────────────────────────
		// IMPORTANT:
		// This server assumes Vite has produced a complete dist/ directory
		// containing index.html plus the hashed assets/ bundle. If a build is
		// interrupted, or Vite clears dist/ and then fails before rewriting the
		// shell, the reverse-proxied site can appear "down" at / even though the
		// Node process and /healthz still respond normally.
		//
		// In practice that means operators should avoid swapping in a partially
		// written dist/, and should prefer building to a fresh outDir before
		// replacing the live dist/ contents when diagnosing Windows file-lock or
		// deployment issues.
		if (url.pathname.startsWith('/uploads/')) {
			// Uploaded avatars, note photos and note documents. These used to be served to
			// anyone holding the URL, with a public cache header on top. Now every request
			// goes through uploadAccess (server/uploadAccess.js): avatars need a login,
			// note media needs access to the note. Refusals are 404, never 403, so nobody
			// can probe for which files exist.
			let requestedRelativePath;
			try {
				requestedRelativePath = decodeURIComponent(url.pathname.slice('/uploads/'.length));
			} catch {
				res.writeHead(400);
				res.end('Bad Request');
				return;
			}
			const resolved = path.resolve(UPLOAD_DIR, '.' + path.sep + requestedRelativePath);
			const base = path.resolve(UPLOAD_DIR);
			if (!resolved.startsWith(base + path.sep)) {
				res.writeHead(400);
				res.end('Bad Request');
				return;
			}
			const sendNotFound = () => {
				if (res.headersSent) return;
				res.writeHead(404, { 'Cache-Control': 'no-store' });
				res.end('Not Found');
			};
			(async () => {
				const decision = await uploadAccess.resolve(req.auth, requestedRelativePath);
				if (!decision.allowed) {
					sendNotFound();
					return;
				}
				let stat;
				try {
					stat = await fs.promises.stat(resolved);
				} catch {
					sendNotFound();
					return;
				}
				if (!stat.isFile()) {
					sendNotFound();
					return;
				}
				res.setHeader('Content-Type', contentTypeFor(resolved));
				// private: the browser and the service worker may keep a copy, but Cloudflare
				// and any other shared cache in between must not.
				res.setHeader('Cache-Control', 'private, max-age=86400');
				res.setHeader('X-Content-Type-Options', 'nosniff');
				if (decision.kind === 'document-original') {
					// Never let an uploaded document render as a page on our own origin. Today
					// only pdf/office types get through upload validation, but txt/csv/md are
					// coming, and "attachment" keeps the browser from getting creative.
					const downloadName = String(decision.fileName || path.basename(resolved)).replace(/[\r\n"]/g, '');
					res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);
				}
				if (req.method === 'HEAD') {
					res.writeHead(200);
					res.end();
					return;
				}
				fs.createReadStream(resolved)
					.on('error', () => {
						if (!res.headersSent) res.writeHead(500);
						res.end();
					})
					.pipe(res);
			})().catch((err) => {
				console.error('[uploads] access check failed:', err && err.message ? err.message : String(err));
				if (!res.headersSent) {
					res.writeHead(500, { 'Cache-Control': 'no-store' });
				}
				res.end();
			});
			return;
		}

		let filePath = safePathFromUrl(url.pathname);
		if (!filePath) {
			res.writeHead(400);
			res.end('Bad Request');
			return;
		}

		// Directory → index.html
		if (url.pathname.endsWith('/')) {
			filePath = path.join(filePath, 'index.html');
		}

		// SPA fallback: if file doesn't exist and it isn't an asset, serve index.html.
		// If dist/index.html itself is missing because of an incomplete frontend
		// build, root requests will fail here even though the API server is up.
		const looksLikeFile = path.extname(filePath).length > 0;
		if (!fs.existsSync(filePath)) {
			if (!looksLikeFile) {
				filePath = path.join(DIST_DIR, 'index.html');
			} else {
				res.writeHead(404);
				res.end('Not Found');
				return;
			}
		}

		const stat = fs.statSync(filePath);
		if (!stat.isFile()) {
			res.writeHead(404);
			res.end('Not Found');
			return;
		}

		res.setHeader('Content-Type', contentTypeFor(filePath));
		// Cache policy:
		// - Hashed build assets: immutable
		// - Service worker + HTML shell: no-store (fast updates; SW handles offline)
		// - Everything else: revalidate
		if (filePath.includes(path.sep + 'assets' + path.sep)) {
			res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
		} else if (path.basename(filePath) === 'sw.js' || path.extname(filePath).toLowerCase() === '.html') {
			res.setHeader('Cache-Control', 'no-store');
		} else {
			res.setHeader('Cache-Control', 'no-cache');
		}
		if (path.extname(filePath).toLowerCase() === '.html') {
			res.setHeader('Content-Security-Policy-Report-Only', pagePolicyFor(filePath));
		}

		if (req.method === 'HEAD') {
			res.writeHead(200);
			res.end();
			return;
		}

		fs.createReadStream(filePath)
			.on('error', () => {
				// If the stream errors after we've started sending the file,
				// we cannot change headers/status. Just terminate the response.
				if (res.headersSent || res.writableEnded) {
					try {
						res.destroy();
					} catch {
						// ignore
					}
					return;
				}
				res.writeHead(500);
				res.end('Internal Server Error');
			})
			.pipe(res);
	} catch {
		if (!res.headersSent) {
			res.writeHead(500);
		}
		if (!res.writableEnded) {
			res.end('Internal Server Error');
		}
	}
});

server.on('error', (err) => {
	console.error('[server] http error:', err);
});

// ─────────────────────────────────────────────────────────────────────────────
// WebSocket server for Yjs, attached to same HTTP server.
//
// Server-side ping/pong keep-alive:
//   Every 30 s the server sends a WebSocket ping frame to each connected
//   client. If no pong is received within 10 s the connection is considered
//   dead and is terminated. This is critical for mobile clients on cellular
//   networks where TCP connections can die silently (NAT timeout, cell tower
//   handoff) without either side receiving a FIN. Without server-side pings
//   the dead socket would linger until y-websocket's internal 30 s idle
//   check fires, wasting memory and blocking Yjs awareness cleanup.
//
//   The `ws` library (v8+) handles pong responses automatically on the
//   client side — no application-level code needed.
// ─────────────────────────────────────────────────────────────────────────────

const WS_PING_INTERVAL_MS = 30_000;
const WS_PONG_TIMEOUT_MS = 10_000;

const wss = new WebSocket.Server({ noServer: true });
const metadataWss = new WebSocket.Server({ noServer: true });

const metadataClientSessionMap = new WeakMap();

// ── Server-side ping/pong keep-alive ─────────────────────────────────────
// Track liveness per connection so we can terminate unresponsive clients.
const wsAliveMap = new WeakMap();

function broadcastWorkspaceMetadataChanged(rawEvent) {
	const event = normalizeWorkspaceMetadataEvent(rawEvent);
	if (!event) return;
	const allowedUserIds = event.userIds.length > 0 ? new Set(event.userIds) : null;
	// Field list lives with the normaliser in server/workspaceMetadataEvents.js, not here - when it
	// was inline, adding a field to the event shape left the wire silently behind.
	const payload = JSON.stringify(toClientMetadataPayload(event));
	for (const ws of metadataWss.clients) {
		if (ws.readyState !== WebSocket.OPEN) continue;
		const session = metadataClientSessionMap.get(ws);
		if (allowedUserIds && (!session || !allowedUserIds.has(session.userId))) continue;
		try {
			ws.send(payload);
		} catch {
			// Ignore per-socket send failures; liveness tracking will clean them up.
		}
	}
}

const wsPingInterval = setInterval(() => {
	for (const serverInstance of [wss, metadataWss]) {
		for (const ws of serverInstance.clients) {
			if (wsAliveMap.get(ws) === false) {
				// No pong received since last ping — connection is dead.
				ws.terminate();
				continue;
			}
			wsAliveMap.set(ws, false);
			ws.ping();
		}
	}
}, WS_PING_INTERVAL_MS);

// Clean up the interval when the WebSocket server closes.
wss.on('close', () => {
	clearInterval(wsPingInterval);
});

metadataWss.on('close', () => {
	clearInterval(wsPingInterval);
});

// End-to-end encrypted workspaces: their rooms come through /e2ee and never become a Yjs document on
// this server (server/encryptedRelay.js, plan decision 14). Who may open a room is the same check as
// /yjs (server/roomAccess.js). Needs the database; without one there are no encrypted workspaces.
const encryptedRelay = prisma
	? createEncryptedRelay({
		store: createPrismaEncryptedRoomStore(prisma),
		getSession: getSessionFromRequest,
		checkSessionEnded: (session) => whySessionEnded(prisma, session),
		resolveAccess: (session, raw) => resolveNoteRoomAccess({ prisma, session, raw }),
		isEncryptedWorkspace: (workspaceId) => isWorkspaceEncrypted(prisma, workspaceId),
		isCheckedIn: (userId, workspaceId) => isCheckedIn(prisma, { userId, workspaceId }),
		isLockedWorkspace: (workspaceId) => isWorkspaceLocked(prisma, workspaceId),
		trackConnection,
		sessionEndedCode: SESSION_ENDED_CODE,
		log: (level, message, details) => console[level](`[e2ee] ${message}`, details ? JSON.stringify(details) : ''),
	})
	: null;

// The only upgrade listener. Origin, then the door's sign-in rule, both before ws reads a frame
// (server/socketUpgrade.js); the connection handlers below check the sign-in again, with the database.
server.on('upgrade', createUpgradeHandler({
	getSession: getSessionFromRequest,
	isOwnOrigin,
	routes: {
		metadata: (req, socket, head) => {
			metadataWss.handleUpgrade(req, socket, head, (conn) => {
				metadataWss.emit('connection', conn, req);
			});
		},
		e2ee: (req, socket, head) => {
			// No database, so no encrypted workspaces.
			if (!encryptedRelay) {
				refuseUpgrade(socket, 503);
				return;
			}
			encryptedRelay.handleUpgrade(req, socket, head);
		},
		yjs: (req, socket, head) => {
			wss.handleUpgrade(req, socket, head, (conn) => {
				wss.emit('connection', conn, req);
			});
		},
	},
}));

metadataWss.on('connection', (conn, req) => {
	wsAliveMap.set(conn, true);
	conn.on('pong', () => {
		wsAliveMap.set(conn, true);
	});

	const session = getSessionFromRequest(req);
	if (!session || !session.userId) {
		conn.close(1008, 'unauthorized');
		return;
	}

	metadataClientSessionMap.set(conn, { userId: session.userId });
	trackConnection(conn, { userId: session.userId, kind: 'metadata' });
	// Checked after the handlers are attached, so nothing the app says first is missed. A cookie from
	// before a sign-out is closed with the code that makes the app ask /api/auth/me why.
	if (prisma) {
		whySessionEnded(prisma, session)
			.then((endedBecause) => { if (endedBecause) conn.close(SESSION_ENDED_CODE, 'session-ended'); })
			.catch(() => { /* a database hiccup is not a sign-out */ });
	}

	// The only thing a client ever says here: "are you still there?" (src/core/socketLiveness.ts). A
	// page can't see the protocol pings above, so it needs an answer it can read.
	conn.on('message', (data) => {
		if (!data || data.length > 64) return;
		try {
			if (JSON.parse(String(data)).type === 'ping') conn.send(JSON.stringify({ type: 'pong' }));
		} catch {
			// Not for us.
		}
	});

	conn.on('close', () => {
		metadataClientSessionMap.delete(conn);
	});

	conn.on('error', (err) => {
		console.warn('[ws-metadata] socket error:', err.message);
	});

	try {
		conn.send(JSON.stringify({ type: 'workspace-metadata-ready' }));
	} catch {
		// Ignore eager send failures.
	}
});

// How much a client may send before its room is ready (see pendingMessages below). A reconnecting
// client's first sync reply can carry a lot of offline work, so this is generous; anything past it
// is a client that isn't waiting its turn.
const MAX_PENDING_WS_MESSAGES = 256;
const MAX_PENDING_WS_BYTES = 16 * 1024 * 1024;

wss.on('connection', (conn, req) => {
	// ── Ping/pong liveness tracking ──────────────────────────────────────
	// Mark this connection as alive. The wsPingInterval periodically sets
	// alive=false then sends a ping; if no pong arrives before the next
	// cycle the connection is terminated.
	wsAliveMap.set(conn, true);
	conn.on('pong', () => {
		wsAliveMap.set(conn, true);
	});

	// ── Hold messages until the room is ready ────────────────────────────
	// Nothing listened for messages until setupRoleAwareWSConnection ran, and that only happens after
	// the access checks below have awaited the database. A y-websocket client sends its sync step 1
	// the moment the socket opens, so it arrived during those checks and was silently dropped: the
	// client then never got the server's copy of the room until its next resync (30 s for notes,
	// never for a client without one). Caught by the markup live check: connected at 4 ms, synced
	// at 1 s, exactly on the first resend, every time. Hold what arrives early and hand it to the
	// room's own handler once that's attached, so access checks and read-only rules still apply to
	// every message.
	const pendingMessages = [];
	let pendingBytes = 0;
	const holdMessage = (message) => {
		pendingMessages.push(message);
		pendingBytes += message ? message.length ?? message.byteLength ?? 0 : 0;
		if (pendingMessages.length > MAX_PENDING_WS_MESSAGES || pendingBytes > MAX_PENDING_WS_BYTES) {
			conn.off('message', holdMessage);
			pendingMessages.length = 0;
			conn.close(1009, 'too much data before the room was ready');
		}
	};
	conn.on('message', holdMessage);
	const attachRoomConnection = async (options) => {
		// Find (or create) the room and wait for its saved copy to load, still holding the client's
		// messages. Answering its sync step 1 any earlier hands it an empty document and marks it
		// synced; the app treats "synced" as "I have the server's copy". (Before messages were held,
		// that reply only ever came from a resend, after loading, so waiting keeps the same promise.)
		const docName = (req.url || '').slice(1).split('?')[0];
		let doc = getYDoc(docName, options.gc);
		for (let attempt = 0; attempt < 3; attempt += 1) {
			if (doc.__fnLoaded) await doc.__fnLoaded;
			// The last client leaving can save and release a room while this waited; then a fresh one
			// (with its own load) takes its place.
			const current = getYDoc(docName, options.gc);
			if (current === doc) break;
			doc = current;
		}
		if (doc.__fnLoadFailed) {
			/**
			 * The saved copy did not load, so this room is empty when it should not be. Serving it
			 * would answer the client's sync step 1 with nothing, which the app reads as "I have
			 * the server's copy" - and from there the client happily syncs its own partial state
			 * into the void and that becomes the new truth.
			 *
			 * Closing instead costs a reconnect. y-websocket retries with backoff, so a database
			 * blip becomes a slightly slower note rather than a silently emptied one.
			 */
			if (docs.get(docName) === doc && doc.conns.size === 0) {
				// Dropped WITHOUT writeState on purpose: persisting a room that never loaded is
				// the exact thing being prevented. The next connection binds afresh.
				docs.delete(docName);
				try {
					doc.destroy();
				} catch {
					// Already gone; nothing to clean up.
				}
			}
			conn.close(1011, 'room failed to load, please reconnect');
			return;
		}
		// A list room checks every update against the person's other lists of the same kind
		// (server/registryCrossover.js). Loaded while the client's messages are still held, so the
		// very first update it sends is checked too. If the lookup fails, the socket closes the way a
		// room that failed to load does, and the readyState branch below releases the room: a list
		// is never opened unchecked.
		let registryCheck = null;
		if (!options.readOnly && options.userId && registryRoomOf(docName)) {
			try {
				const others = await loadOtherRegistries({ prisma, userId: options.userId, docName });
				registryCheck = createRegistryCrossoverCheck({ others, liveDocs: docs });
			} catch (err) {
				console.warn('[ws] could not load the lists to check a list room against:', err?.message || err);
				conn.close(1011, 'room failed to load, please reconnect');
			}
		}
		if (conn.readyState !== WS_READY_STATE_OPEN) {
			// The client left while the room was loading. If nobody else is in it, save and release it
			// the way the last connection leaving does (closeRoleAwareConn).
			const persistence = getPersistence();
			if (doc.conns.size === 0 && persistence !== null && docs.get(docName) === doc) {
				persistence.writeState(doc.name, doc).then(() => {
					doc.destroy();
				});
				docs.delete(doc.name);
			}
			return;
		}
		conn.off('message', holdMessage);
		setupRoleAwareWSConnection(conn, req, { ...options, docName, registryCheck });
		for (const message of pendingMessages.splice(0)) conn.emit('message', message, true);
	};

	// ── Yjs WebSocket setup (Phase 11: auth + workspace isolation) ───────
	(async () => {
		try {
			const cookieHeader = String(req.headers.cookie || '');
			const session = getSessionFromRequest(req);
			if (!session || !session.userId || !session.workspaceId) {
				console.warn(
					'[ws] close unauthorized',
					JSON.stringify({
						hasCookie: cookieHeader.length > 0,
						userId: session && session.userId ? String(session.userId) : null,
						workspaceId: session && session.workspaceId ? String(session.workspaceId) : null,
						path: String(req.url || ''),
					})
				);
				logEvent('WS_EVENT', {
					...getRoomDebugContext(null),
					event: 'connection-close',
					reason: 'unauthorized',
					code: 1008,
					hasCookie: cookieHeader.length > 0,
					path: String(req.url || ''),
				});
				conn.close(1008, 'unauthorized');
				return;
			}
			// Before anything waits: a change to this person's access while the checks below and the
			// room's load wait on the database closes this socket too, and the app reconnects through
			// them. setupRoleAwareWSConnection tracks it again with its room (server/liveConnections.js).
			trackConnection(conn, { userId: session.userId, kind: 'yjs', room: null, pending: true });
			const endedBecause = prisma ? await whySessionEnded(prisma, session).catch(() => null) : null;
			if (endedBecause) {
				console.warn('[ws] close session ended', JSON.stringify({ userId: session.userId, endedBecause }));
				conn.close(SESSION_ENDED_CODE, 'session-ended');
				return;
			}
			if (!prisma) {
				console.warn(
					'[ws] close server not ready',
					JSON.stringify({
						hasPrisma: false,
						hasPersistAdapter: Boolean(persistAdapter),
						userId: session.userId,
						workspaceId: session.workspaceId,
						path: String(req.url || ''),
					})
				);
				logEvent('WS_EVENT', {
					...getRoomDebugContext(null, { userId: session.userId, workspaceId: session.workspaceId }),
					event: 'connection-close',
					reason: 'server not ready',
					code: 1011,
					hasPersistAdapter: Boolean(persistAdapter),
				});
				conn.close(1011, 'server not ready');
				return;
			}
			if (!persistAdapter) {
				console.warn(
					'[ws] persistence adapter unavailable; running relay-only for this connection',
					JSON.stringify({
						userId: session.userId,
						workspaceId: session.workspaceId,
						path: String(req.url || ''),
					})
				);
			}

			const requestUrl = new URL(req.url || '/', 'http://localhost');
			const clientSessionId = String(requestUrl.searchParams.get('sessionId') || '').trim();

			// Extract raw room from /yjs/<room>
			const raw = String(requestUrl.pathname || '/').replace(/^\/yjs\/?/, '').replace(/^\/+/, '');
			if (!raw) {
				console.warn('[ws] close invalid room', JSON.stringify({ path: String(req.url || '') }));
				logEvent('WS_EVENT', {
					...getRoomDebugContext(null, { userId: session.userId, workspaceId: session.workspaceId }),
					event: 'connection-close',
					reason: 'invalid room',
					code: 1008,
					path: String(req.url || ''),
				});
				conn.close(1008, 'invalid room');
				return;
			}

			// PDF markup rooms ("markup:<versionId>") belong to a document version, not a workspace
			// note, so they skip the namespacing below and get their own access check: the note the
			// document is attached to decides, EDITOR access draws, VIEWER access is read-only, and a
			// deleted version or document is refused (see server/markupRooms.js).
			const markupVersionId = parseMarkupRoomName(raw);
			if (markupVersionId !== undefined) {
				const markupAccess = markupVersionId ? await resolveMarkupRoomAccess(prisma, session, markupVersionId) : null;
				if (!markupAccess) {
					console.warn('[ws] close forbidden markup room', JSON.stringify({ userId: session.userId, rawRoom: raw }));
					logEvent('WS_EVENT', {
						...getRoomDebugContext(raw, { userId: session.userId, workspaceId: session.workspaceId }),
						event: 'connection-close',
						reason: 'forbidden markup room',
						code: 1008,
					});
					conn.close(1008, 'forbidden');
					return;
				}
				const markupRoom = markupRoomName(markupAccess.versionId);
				logEvent('WS_EVENT', {
					...getRoomDebugContext(markupRoom, { sessionId: clientSessionId || null, userId: session.userId }),
					event: 'connection-open',
					readOnly: markupAccess.readOnly,
				});
				req.url = `/${markupRoom}`;
				await attachRoomConnection({ gc: true, readOnly: markupAccess.readOnly, userId: session.userId });
				return;
			}

			// Who may open this room, and whether read-only: one check, shared with the encrypted relay
			// (server/roomAccess.js), so the two doors can't disagree.
			const access = await resolveNoteRoomAccess({ prisma, session, raw });
			if (!access.ok) {
				console.warn(
					access.reason === 'forbidden namespace' ? '[ws] close forbidden namespace' : '[ws] close forbidden',
					JSON.stringify({
						userId: session.userId,
						workspaceId: session.workspaceId,
						rawRoom: raw,
						...(access.debug || {}),
					})
				);
				logEvent('WS_EVENT', {
					...getRoomDebugContext(raw, { userId: session.userId, workspaceId: session.workspaceId }),
					event: 'connection-close',
					reason: access.reason,
					code: 1008,
				});
				conn.close(1008, 'forbidden');
				return;
			}
			const { docName, readOnly } = access;
			// An encrypted room is never opened here (plan decision 14): it goes through /e2ee, and the
			// server must never build a Yjs document from one. An app that doesn't know about encryption
			// lands here; 1008 tells it the room isn't available to it.
			if (await isWorkspaceEncrypted(prisma, access.workspaceId)) {
				console.warn('[ws] close encrypted room', JSON.stringify({ userId: session.userId, room: docName }));
				logEvent('WS_EVENT', {
					...getRoomDebugContext(docName, { userId: session.userId, workspaceId: session.workspaceId }),
					event: 'connection-close',
					reason: 'encrypted room',
					code: 1008,
				});
				conn.close(1008, 'encrypted-room');
				return;
			}
			persistAdapter?.registerDocWorkspace(docName, access.workspaceId);
			if (clientSessionId) {
				registerRoomSession(docName, clientSessionId, {
					userId: session.userId,
					workspaceId: session.workspaceId,
				});
				conn.on('close', () => {
					unregisterRoomSession(docName, clientSessionId);
				});
			}
			logEvent('WS_EVENT', {
				...getRoomDebugContext(docName, {
					sessionId: clientSessionId || null,
					userId: session.userId,
				}),
				event: 'connection-open',
				readOnly,
			});

			// y-websocket expects req.url === '/<room>'
			req.url = `/${docName}`;
			await attachRoomConnection({ gc: true, readOnly, userId: session.userId });
		} catch (err) {
			console.error('[ws] connection setup error:', err.message);
			logEvent('WS_EVENT', {
				event: 'connection-close',
				reason: 'internal error',
				code: 1011,
				error: err && err.message ? err.message : String(err),
				path: String(req.url || ''),
			});
			try {
				conn.close(1011, 'internal error');
			} catch {
				// ignore
			}
		}
	})();
});

// ─────────────────────────────────────────────────────────────────────────────
// Graceful shutdown — flush all persisted docs before exit.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Performs a clean shutdown: flushes all active Yjs docs to PostgreSQL,
 * disconnects Redis, closes the Prisma client, and stops the HTTP server.
 *
 * @param {string} signal — The signal that triggered the shutdown (e.g. "SIGTERM").
 */
async function gracefulShutdown(signal) {
	console.info(`[server] ${signal} received — starting graceful shutdown...`);

	// 1. Stop the trash cleanup scheduler (no more periodic cycles).
	if (trashCleanup) {
		try {
			trashCleanup.stop();
		} catch (err) {
			console.error('[server] Error stopping trash cleanup:', err.message);
		}
	}

	if (noteMediaRouter && typeof noteMediaRouter.stop === 'function') {
		try {
			noteMediaRouter.stop();
		} catch (err) {
			console.error('[server] Error stopping document conversion:', err.message);
		}
	}

	if (workspaceCleanup) {
		try {
			workspaceCleanup.stop();
		} catch (err) {
			console.error('[server] Error stopping workspace cleanup:', err.message);
		}
	}

	// 2. Flush all active docs to PostgreSQL.
	if (persistAdapter) {
		try {
			await persistAdapter.destroy();
			console.info('[server] Persistence adapter flushed and destroyed');
		} catch (err) {
			console.error('[server] Error flushing persistence adapter:', err.message);
		}
	}

	// 3. Disconnect Prisma client.
	if (prisma) {
		try {
			await prisma.$disconnect();
			console.info('[server] Prisma client disconnected');
		} catch (err) {
			console.error('[server] Error disconnecting Prisma:', err.message);
		}
	}

	try {
		await unsubscribeWorkspaceMetadataEvents();
	} catch (err) {
		console.error('[server] Error unsubscribing workspace metadata events:', err.message);
	}

	if (redisSubscriber) {
		try {
			redisSubscriber.disconnect();
			console.info('[server] Redis subscriber disconnected');
		} catch (err) {
			console.error('[server] Error disconnecting Redis subscriber:', err.message);
		}
	}

	// 4. Close the HTTP + WebSocket server.
	try {
		// Terminate all active WebSocket connections so server.close() doesn't
		// hang waiting for long-lived WS connections to drain naturally.
		for (const client of wss.clients) {
			client.terminate();
		}
		for (const client of metadataWss.clients) {
			client.terminate();
		}
		wss.close();
		metadataWss.close();
		encryptedRelay?.close();
		// Force-close any remaining HTTP keep-alive connections (Node 18.2+).
		if (typeof server.closeAllConnections === 'function') {
			server.closeAllConnections();
		}
		server.close(() => {
			console.info('[server] HTTP server closed');
			process.exit(0);
		});
	} catch {
		process.exit(1);
	}

	// Safety net: force exit after 10 seconds if graceful shutdown stalls.
	setTimeout(() => {
		console.error('[server] Forced exit after timeout');
		process.exit(1);
	}, 10000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ── Safety net: prevent unhandled rejections from crashing the process ────
// Redis (and other async subsystems) can produce promise rejections that
// escape all try/catch guards during edge-case timing scenarios. Since Redis
// is a non-critical cache layer, these should never bring down the server.
process.on('unhandledRejection', (reason) => {
	console.error('[server] Unhandled promise rejection (server continues):', reason);
});

// ── Safety net: prevent uncaught synchronous exceptions from crashing ────
// Any throw that escapes all try/catch guards would otherwise terminate the
// process with exit code 1. Log it and keep running.
process.on('uncaughtException', (err) => {
	console.error('[server] Uncaught exception (server continues):', err);
});

// ─────────────────────────────────────────────────────────────────────────────
// Start listening
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Async boot sequence:
//   1. If DATABASE_URL is set → ensure the database exists & schema is current.
//   2. Initialize the default workspace so it's ready before any client connects.
//   3. Start listening for HTTP / WebSocket connections.
//
// All database work happens BEFORE the server starts accepting traffic. This
// guarantees that the first client connection has a fully-provisioned backend.
// ─────────────────────────────────────────────────────────────────────────────

(async function boot() {
	// ── Step 1: Automatic database provisioning ─────────────────────────
	// Creates the database if it doesn't exist and syncs the Prisma schema
	// without data loss. Safe to run on every startup (idempotent).
	if (DATABASE_URL.length > 0) {
		try {
			const { ensureDatabase } = require('./server/dbInit');
			await ensureDatabase(DATABASE_URL);
		} catch (err) {
			console.error('[server] Database initialization failed:', err.message);
			console.error('[server] Startup requires a valid, migrated database. Exiting.');
			process.exit(1);
		}

		// ── Set PostgreSQL session timezone ───────────────────────────
		// Must happen after ensureDatabase (schema may not exist yet) and
		// before any Prisma queries that return timestamps. The SET command
		// applies to the current connection and affects all subsequent
		// timestamptz → text conversions in query results.
		if (prisma && PGTIMEZONE.length > 0) {
			try {
				await prisma.$executeRawUnsafe(`SET timezone = '${PGTIMEZONE.replace(/'/g, "''")}';`);
				console.info(`[server] PostgreSQL session timezone set to: ${PGTIMEZONE}`);
			} catch (err) {
				console.warn('[server] Failed to set PostgreSQL timezone:', err.message);
				console.warn('[server] Timestamps will be returned in UTC.');
			}
		}
	}

	// ── Step 2: Eagerly resolve the default workspace ───────────────────
	// The workspace row is needed before any Yjs doc can be persisted.
	// We do this after schema sync so the workspace table is guaranteed to exist.
	if (persistAdapter) {
		try {
			await persistAdapter._ensureWorkspace();
			console.info('[server] Default workspace initialized');
		} catch (err) {
			console.error('[server] WARNING: workspace initialization failed:', err.message);
			console.error('[server] PostgreSQL may not be reachable. Persistence writes will fail until resolved.');
		}
	}

	// ── Step 3: Start the trash cleanup scheduler ──────────────────────
	// Automatically deletes notes where trashed=true and trashedAt is older
	// than the user's deleteAfterDays preference. Runs periodically in the
	// background. Must start after workspace initialization so the adapter
	// has a valid workspace ID.
	if (persistAdapter && prisma) {
		try {
			const { createTrashCleanup } = require('./server/trashCleanup');
			trashCleanup = createTrashCleanup({
				prisma,
				adapter: persistAdapter,
				redis: redis || null,
				// The delete route's tombstone, so a room still open can't write a deleted note back.
				onNoteDocumentDeleted: markNoteDocumentDeleted,
				// Expired encrypted notes are tombstoned and deleted; this closes their open copies.
				onEncryptedRoomDeleted: (docName) => encryptedRelay?.roomDeleted(docName),
				// Default: run every 60 minutes. Can be overridden via env var.
				intervalMs: Number(process.env.TRASH_CLEANUP_INTERVAL_MS) || 60 * 60 * 1000,
			});
			console.info('[server] Trash cleanup scheduler initialized');
		} catch (err) {
			console.error('[server] Failed to initialize trash cleanup:', err.message);
		}
	}

	// ── Step 4: Start the workspace cleanup scheduler ──────────────────
	// Soft-deleted workspaces are hard-deleted only after a grace period so
	// active websocket/Yjs sessions have time to disconnect naturally.
	if (prisma) {
		try {
			const { createWorkspaceCleanup } = require('./server/workspaceCleanup');
			workspaceCleanup = createWorkspaceCleanup({
				prisma,
				intervalMs: Number(process.env.WORKSPACE_CLEANUP_INTERVAL_MS) || 60 * 60 * 1000,
				gracePeriodMs: Number(process.env.WORKSPACE_CLEANUP_GRACE_MS) || 24 * 60 * 60 * 1000,
			});
			console.info('[server] Workspace cleanup scheduler initialized');
			// Office → PDF conversion (optional Gotenberg). Needs the schema in place, hence here.
			if (noteMediaRouter && typeof noteMediaRouter.startBackgroundWork === 'function') {
				void noteMediaRouter.startBackgroundWork();
			}
		} catch (err) {
			console.error('[server] Failed to initialize workspace cleanup:', err.message);
		}
	}

	if (redisSubscriber) {
		try {
			unsubscribeWorkspaceMetadataEvents = await subscribeToWorkspaceMetadataEvents(redisSubscriber, (event) => {
				if (event.origin && event.origin === SERVER_INSTANCE_ID) return;
				broadcastWorkspaceMetadataChanged(event);
			});
			console.info('[server] Workspace metadata Redis subscription initialized');
		} catch (err) {
			console.error('[server] Failed to subscribe to workspace metadata events:', err.message);
		}
	}

	// ── Note lists that took each other's entries ──────────────────────
	// Undoes what the crossed-lists mix-up already did (server/crossedListRepair.js). Before the
	// first connection on purpose: an open list is held in memory and written back over the database
	// every few seconds, which would undo a repair made while it was open. Finds nothing to do once
	// the lists are clean, and a failure here never stops the server starting.
	if (prisma && persistAdapter) {
		try {
			const { repairCrossedLists } = require('./server/crossedListRepair');
			const { createRoomWriter } = require('./server/roomWriter');
			const repair = await repairCrossedLists({
				prisma,
				writer: createRoomWriter({ prisma, persistence: persistAdapter }),
				apply: true,
				log: (line) => console.warn(line),
			});
			if (repair.entriesRemoved > 0 || repair.undecided.length > 0) {
				console.warn(`[crossed-lists] removed ${repair.entriesRemoved} entries from ${repair.removals.length} lists, deleted ${repair.roomsDeleted} empty rooms, left ${repair.undecided.length} alone`);
			}
		} catch (err) {
			console.error('[crossed-lists] repair failed; starting anyway:', err?.message || err);
		}
	}

	// ── The secret sign-in cookies are signed with ─────────────────────
	// Settled before the first request: AUTH_JWT_SECRET if it's usable, otherwise one this server
	// made and keeps in the database. Never a placeholder (server/signingSecret.js).
	setSigningSecret((await settleSigningSecret(prisma)).secret);

	// ── Step 4: Start the HTTP + WebSocket server ──────────────────────
	server.listen(PORT, HOST, () => {
		const publicBaseUrl = normalizedAppUrl();
		console.log(`[server] listening on ${HOST}:${PORT}`);
		console.log(`[server] http ${publicBaseUrl}`);
		console.log(`[server] yjs websocket ${wsUrlFromAppUrl(publicBaseUrl)}`);

		// ── Persistence status log ────────────────────────────────────
		if (persistAdapter) {
			console.log('[server] persistence: PostgreSQL (Prisma)');
			if (redis) {
				console.log('[server] cache: Redis');
			}
		} else if (YPERSISTENCE.length > 0) {
			console.log(`[server] persistence: LevelDB at ${YPERSISTENCE}`);
		} else {
			console.log('[server] persistence: NONE (relay-only)');
		}
	});
})().catch((err) => {
	// Catch-all for unexpected boot errors. Log and exit with non-zero code
	// so Docker/systemd can detect the failure and restart.
	console.error('[server] Fatal boot error:', err);
	process.exit(1);
});
