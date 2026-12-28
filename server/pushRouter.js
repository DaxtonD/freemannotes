'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// pushRouter.js — REST API for push notification subscriptions.
//
// Endpoints:
//   GET  /api/push/vapid-public-key           – Returns the VAPID public key.
//   GET  /api/push/status                     – Subscription status + recent logs.
//   POST /api/push/subscribe                  – Upsert a push subscription.
//   DELETE /api/push/subscribe                – Remove a push subscription.
//   POST /api/push/test                       – Send a test notification.
//   GET  /api/push/reminders/fired           – List of unacknowledged fired reminders.
//   GET  /api/push/reminders/pending          – Count of unacknowledged fired reminders.
//   POST /api/push/reminders/acknowledge      – Mark all fired reminders as seen.
//   PUT  /api/push/reminder                   – Register or clear a note reminder.
//
// All mutating endpoints enforce same-origin CSRF check and require auth.
// Subscription endpoint URLs are validated to prevent SSRF.
// ─────────────────────────────────────────────────────────────────────────────

const { enforceSameOrigin } = require('./auth');
const { readJsonBody: readCappedJsonBody, JSON_BODY_MAX_BYTES } = require('./jsonBody');
const { createRateLimiter } = require('./rateLimit');
const { normalizeWorkspaceMetadataEvent, publishWorkspaceMetadataEvent } = require('./workspaceMetadataEvents');
const {
	createTestNotificationPayload,
	sendExternalNotificationToUser,
	getNotificationPolicies,
	getNotificationPolicy,
	getVapidPublicKey,
	isVapidConfigured,
	isFcmConfigured,
} = require('./pushService');
const { isKnownPushService, readPushAddress } = require('./pushChannel');
const { isRoomEncrypted } = require('./encryptedWorkspaces');
const { findNoteRoomReader } = require('./roomAccess');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { canonicalUuid } = require('./canonicalUuid');

// A reminder the server won't take, ever, as asked: the app drops it from its retry queue instead of
// sending it again on every reconnect (and holding up the reminders queued behind it).
const REMINDER_REFUSED = 'REMINDER_REFUSED';

async function isLiveMemberOf(prisma, userId, workspaceId) {
	if (!workspaceId || canonicalUuid(workspaceId) !== workspaceId) return false;
	return Boolean(await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true }));
}

const subscribeLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
const testLimiter = createRateLimiter({ windowMs: 60_000, max: 5 });

// ── Helpers ───────────────────────────────────────────────────────────────────

function jsonResponse(res, status, body) {
	const json = JSON.stringify(body);
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(json);
}

// Capped (server/jsonBody.js): a body over the limit reads as nothing, like one that isn't JSON.
function readJsonBody(req) {
	return readCappedJsonBody(req, { maxBytes: JSON_BODY_MAX_BYTES });
}

/** Extract authenticated userId from req.auth, or return null. */
function getAuthUserId(req) {
	return req.auth && typeof req.auth.userId === 'string' && req.auth.userId
		? req.auth.userId
		: null;
}

/** Normalise and cap device ID length to prevent oversized input. */
function normalizeDeviceId(id) {
	return String(id ?? '').trim().slice(0, 120);
}

/** Map raw platform string to the PushPlatform enum value. */
function normalizePlatform(p) {
	if (p === 'IOS') return 'IOS';
	if (p === 'ANDROID') return 'ANDROID';
	return 'WEB';
}

// A push address is somewhere the server will send requests: only browsers' own push services
// (pushChannel.js isKnownPushService), never an arbitrary https host.
const isValidEndpoint = isKnownPushService;

// ── Router factory ────────────────────────────────────────────────────────────

/**
 * @param {{ prisma: import('@prisma/client').PrismaClient, redis?: any }} deps
 * @returns {(req: import('http').IncomingMessage, res: import('http').ServerResponse) => boolean | Promise<boolean>}
 */
function createPushRouter({ prisma, redis = null }) {
	/**
	 * Main handler — returns true if the request was handled, false to pass through.
	 * Synchronous outer shell (matches all other routers); async work runs inside an IIFE.
	 */
	return function pushRouter(req, res) {
		const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
		if (!url.pathname.startsWith('/api/push')) return false;

		;(async () => {

		const method = String(req.method ?? 'GET').toUpperCase();

		// ── GET /api/push/vapid-public-key — no auth required ─────────────
		if (method === 'GET' && url.pathname === '/api/push/vapid-public-key') {
			jsonResponse(res, 200, {
				publicKey: getVapidPublicKey(),
				vapidConfigured: isVapidConfigured(),
				fcmConfigured: isFcmConfigured(),
				deliveryPolicies: getNotificationPolicies(),
			});
			return true;
		}

		// All remaining endpoints require an authenticated session.
		const userId = getAuthUserId(req);
		if (!userId || !prisma) {
			if (url.pathname.startsWith('/api/push/')) {
				jsonResponse(res, 401, { error: 'Authentication required' });
				return true;
			}
			return false;
		}

		// ── GET /api/push/status — subscription status + recent delivery logs ─
		if (method === 'GET' && url.pathname === '/api/push/status') {
			try {
				const deviceId = normalizeDeviceId(url.searchParams.get('deviceId') ?? '');
				const currentPlatform = normalizePlatform(url.searchParams.get('platform') ?? 'WEB');
				const [sub, logs] = await Promise.all([
					deviceId
						? prisma.pushSubscription.findUnique({
								where: { userId_deviceId: { userId, deviceId } },
								select: {
									platform: true,
									enabled: true,
									endpoint: true,
									lastSeenAt: true,
									updatedAt: true,
								},
							})
						: null,
					prisma.pushNotificationLog.findMany({
						where: { userId },
						orderBy: { sentAt: 'desc' },
						take: 10,
						select: { type: true, title: true, status: true, latencyMs: true, error: true, sentAt: true },
					}),
				]);
				jsonResponse(res, 200, {
					subscription: sub ?? null,
					recentLogs: logs,
					deliveryPolicy: getNotificationPolicy(sub?.platform ?? currentPlatform),
					deliveryPolicies: getNotificationPolicies(),
				});
			} catch (err) {
				console.error('[push] status error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── POST /api/push/subscribe — create or update subscription ──────────
		if (method === 'POST' && url.pathname === '/api/push/subscribe') {
			if (!enforceSameOrigin(req, res)) return true;
			if (!subscribeLimiter.allow(userId)) {
				jsonResponse(res, 429, { error: 'Too many requests' });
				return true;
			}
			try {
				const body = await readJsonBody(req);
				if (!body) { jsonResponse(res, 400, { error: 'Invalid JSON body' }); return true; }

				const deviceId = normalizeDeviceId(body.deviceId ?? '');
				if (!deviceId) { jsonResponse(res, 400, { error: 'deviceId is required' }); return true; }

				const platform = normalizePlatform(body.platform);
				// isValidEndpoint is the SSRF check.
				const address = readPushAddress(platform, body, isValidEndpoint);
				if (address.error) { jsonResponse(res, 400, { error: address.error, ...(address.code ? { code: address.code } : {}) }); return true; }
				const data = { platform, ...address.data, enabled: true, lastSeenAt: new Date() };

				const sub = await prisma.pushSubscription.upsert({
					where: { userId_deviceId: { userId, deviceId } },
					create: { userId, deviceId, ...data },
					update: data,
					select: { id: true, platform: true },
				});

				jsonResponse(res, 200, { ok: true, id: sub.id, platform: sub.platform });
			} catch (err) {
				console.error('[push] subscribe error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── DELETE /api/push/subscribe — remove subscription ──────────────────
		if (method === 'DELETE' && url.pathname === '/api/push/subscribe') {
			if (!enforceSameOrigin(req, res)) return true;
			try {
				const body = await readJsonBody(req);
				const deviceId = normalizeDeviceId((body && body.deviceId) ?? '');
				if (deviceId) {
					await prisma.pushSubscription.deleteMany({ where: { userId, deviceId } });
				} else {
					// No deviceId — delete all subscriptions for user
					await prisma.pushSubscription.deleteMany({ where: { userId } });
				}
				jsonResponse(res, 200, { ok: true });
			} catch (err) {
				console.error('[push] unsubscribe error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── POST /api/push/test — send test notification ──────────────────────
		if (method === 'POST' && url.pathname === '/api/push/test') {
			if (!enforceSameOrigin(req, res)) return true;
			if (!testLimiter.allow(userId)) {
				jsonResponse(res, 429, { error: 'Too many requests' });
				return true;
			}
			try {
				const body = await readJsonBody(req);
				const result = await sendExternalNotificationToUser(prisma, userId, createTestNotificationPayload(), {
					deviceId: normalizeDeviceId(body?.deviceId),
					platformHint: normalizePlatform(body?.platform),
				});
				jsonResponse(res, 200, {
					ok: true,
					sent: result.sent,
					failed: result.failed,
					emailSent: result.emailSent,
					emailError: result.emailError,
				});
			} catch (err) {
				console.error('[push] test error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── GET /api/push/reminders/fired — list for notification panel ───────
		// Returns fired reminders that haven't been acknowledged yet, so the
		// notifications panel can display note title, due time, and a deep link.
		if (method === 'GET' && url.pathname === '/api/push/reminders') {
			try {
				const reminders = await prisma.noteReminder.findMany({
					where: { userId },
					select: {
						docId: true,
						noteId: true,
						workspaceId: true,
						reminderAt: true,
						noteTitle: true,
						fired: true,
					},
				});
				jsonResponse(res, 200, {
					reminders: reminders.map((reminder) => ({
						docId: reminder.docId,
						noteId: reminder.noteId,
						workspaceId: reminder.workspaceId,
						reminderAt: reminder.reminderAt.toISOString(),
						noteTitle: reminder.noteTitle ?? null,
						// Deliberately NOT filtered/joined against notificationAcknowledgedAt —
						// this feeds the note editor's per-note overdue chip, and acknowledging
						// the bell notification must not silently resolve that chip too. Only an
						// actual mark-complete/reschedule (which deletes or resets this row)
						// should. /reminders/fired below is the acknowledgment-aware query used
						// by the bell badge and Inbox tab.
						fired: reminder.fired,
					})),
				});
			} catch (err) {
				console.error('[push] reminders error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		if (method === 'GET' && url.pathname === '/api/push/reminders/fired') {
			try {
				const reminders = await prisma.noteReminder.findMany({
					where: {
						userId,
						fired: true,
						notificationAcknowledgedAt: null,
					},
					select: {
						id: true,
						noteId: true,
						workspaceId: true,
						noteTitle: true,
						reminderAt: true,
						firedAt: true,
					},
					orderBy: { firedAt: 'desc' },
					take: 20,
				});
				jsonResponse(res, 200, { reminders });
			} catch (err) {
				console.error('[push] reminders/fired error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── GET /api/push/reminders/pending — bell badge count ───────────────
		// Returns the number of fired reminders the user hasn't acknowledged yet.
		// Used by the frontend notification bell to display a badge.
		if (method === 'GET' && url.pathname === '/api/push/reminders/pending') {
			try {
				const count = await prisma.noteReminder.count({
					where: {
						userId,
						fired: true,
						notificationAcknowledgedAt: null,
					},
				});
				jsonResponse(res, 200, { count });
			} catch (err) {
				console.error('[push] reminders/pending error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── POST /api/push/reminders/acknowledge — clear bell badge ──────────
		// Marks all fired, unacknowledged reminders for this user as seen.
		// The frontend calls this when the user opens the notifications panel.
		if (method === 'POST' && url.pathname === '/api/push/reminders/acknowledge') {
			if (!enforceSameOrigin(req, res)) return true;
			try {
				await prisma.noteReminder.updateMany({
					where: {
						userId,
						fired: true,
						notificationAcknowledgedAt: null,
					},
					data: { notificationAcknowledgedAt: new Date() },
				});
				jsonResponse(res, 200, { ok: true });
			} catch (err) {
				console.error('[push] reminders/acknowledge error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// ── PUT /api/push/reminder — register or clear a note reminder ─────────
		if (method === 'PUT' && url.pathname === '/api/push/reminder') {
			if (!enforceSameOrigin(req, res)) return true;
			try {
				const body = await readJsonBody(req);
				if (!body || !body.docId) {
					jsonResponse(res, 400, { error: 'docId is required' });
					return true;
				}

				const docId = String(body.docId).trim().slice(0, 100);
				const noteId = String(body.noteId ?? '').trim().slice(0, 100);
				const workspaceId = String(body.workspaceId ?? '').trim().slice(0, 50);
				const reminderAt = body.reminderAt ? new Date(body.reminderAt) : null;

				if (reminderAt && isNaN(reminderAt.getTime())) {
					jsonResponse(res, 400, { error: 'Invalid reminderAt date' });
					return true;
				}

				if (!reminderAt) {
					// Clear reminder — delete the row. Always allowed: it's the caller's own row, and
					// someone who has lost access to the note must still be able to drop the reminder.
					await prisma.noteReminder.deleteMany({ where: { userId, docId } });
					if (redis && (await isLiveMemberOf(prisma, userId, workspaceId))) {
						const event = normalizeWorkspaceMetadataEvent({
							workspaceId,
							reason: 'reminder-state-changed',
							userIds: [userId],
							docIds: docId ? [docId] : undefined,
							noteIds: noteId ? [noteId] : undefined,
						});
						await publishWorkspaceMetadataEvent(redis, event);
					}
					jsonResponse(res, 200, { ok: true, cleared: true });
					return true;
				}

				// Only on a note the caller can read now: a member of its workspace, or someone it's
				// shared with. A reminder reads the note when it goes off (a preview in the push and
				// the email), so one set on any other note would read that note out to them.
				const reader = await findNoteRoomReader(prisma, userId, docId);
				if (!reader) {
					jsonResponse(res, 404, { error: 'Note not found', code: REMINDER_REFUSED });
					return true;
				}
				// Filed under the caller's own workspace: the app sends the one they're in (for a note
				// shared with them, theirs, not the owner's), and the notification names it. One they
				// aren't in isn't taken. Nothing sent: the note's own, if they're a member there.
				const roomWorkspaceId = docId.slice(0, docId.indexOf(':'));
				let filedUnder = null;
				if (workspaceId) {
					if (await isLiveMemberOf(prisma, userId, workspaceId)) filedUnder = workspaceId;
				} else if (reader.via === 'member') {
					filedUnder = roomWorkspaceId;
				}
				if (!filedUnder) {
					jsonResponse(res, 400, { error: 'Not a workspace you are in', code: REMINDER_REFUSED });
					return true;
				}

				const deviceId = normalizeDeviceId(body.deviceId ?? '');
				// An encrypted workspace's note: its title is part of what's encrypted, so none is kept
				// even if one is sent (an older app, a hand-made request). The reminder says when, not what.
				const encryptedNote = await isRoomEncrypted(prisma, docId);
				const noteTitle = !encryptedNote && body.noteTitle ? String(body.noteTitle).slice(0, 200) : null;

				await prisma.noteReminder.upsert({
					where: { userId_docId: { userId, docId } },
					create: { userId, deviceId, docId, noteId, workspaceId: filedUnder, reminderAt, noteTitle, fired: false },
					// Reset fired, firedAt, and notificationAcknowledgedAt so the new
					// reminder cycle starts fresh. Without clearing notificationAcknowledgedAt,
					// a reminder that was previously fired and acknowledged would never show
					// a bell badge again when re-scheduled on the same note.
					update: { deviceId, noteId, workspaceId: filedUnder, reminderAt, noteTitle, fired: false, firedAt: null, notificationAcknowledgedAt: null },
				});
				if (redis) {
					const event = normalizeWorkspaceMetadataEvent({
						workspaceId: filedUnder,
						reason: 'reminder-state-changed',
						userIds: [userId],
						docIds: [docId],
						noteIds: noteId ? [noteId] : undefined,
					});
					await publishWorkspaceMetadataEvent(redis, event);
				}

				jsonResponse(res, 200, { ok: true });
			} catch (err) {
				console.error('[push] reminder error:', err.message);
				jsonResponse(res, 500, { error: 'Internal server error' });
			}
			return true;
		}

		// Unrecognised /api/push/* sub-path — return 404.
		jsonResponse(res, 404, { error: 'Not found' });
		})().catch((err) => {
			console.error('[push] unhandled error:', err.message);
			if (!res.headersSent) jsonResponse(res, 500, { error: 'Internal server error' });
		});

		return true;
	};
}

module.exports = { createPushRouter };
