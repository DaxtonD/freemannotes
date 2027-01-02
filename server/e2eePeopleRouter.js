'use strict';

// People in an encrypted workspace (encrypted-workspaces-plan.md, decision 66): who's waiting, the check
// between two people, the trust it leaves, and letting them in. The rules live in
// server/e2eePersonCheck.js and server/e2eeAdmission.js; this is the doors.
//
//   GET  /api/e2ee/people/awaiting                          people waiting for you to check them in
//   GET  /api/e2ee/people/trust                             the people you've checked, with their keys
//   POST /api/e2ee/people/trust                             you checked this person; this is their key
//   GET  /api/e2ee/people/:userId?workspace=<id>            their identity key (and, to someone who may
//                                                           let them in while they wait, their devices')
//   GET  /api/e2ee/people/:userId/facts?workspace=<id>      what the check screen says about them
//   POST /api/e2ee/people/:userId/nudge {workspaceId}       ask them to open the app to be checked in
//   POST /api/e2ee/people/checks {workspaceId}              your waiting panel opens a check
//   POST /api/e2ee/people/checks/:id/accept                 you answer it
//   GET  /api/e2ee/people/checks/:id/messages?after=<seq>   the other side's messages (X-Pairing-Token)
//   POST /api/e2ee/people/checks/:id/messages               this side's next message
//   POST /api/e2ee/people/checks/:id/abort                  end the check
//   POST /api/workspaces/:id/e2ee-admissions                let a checked person in, with the key
//                                                           sealed to their devices

const { enforceSameOrigin } = require('./auth');
const { E2eeRequestError } = require('./e2eeKeys');
const { admitPerson, listAwaiting, listOwnTrust, readPersonKeys, recordPersonTrust, userIdField, workspaceIdField } = require('./e2eeAdmission');
const { awaitingCheck, checkFacts, mayCheckPeopleIn } = require('./e2eePeople');
const { answerPersonCheck, endPersonCheck, openPersonCheck, postPersonMessage, readPersonMessages } = require('./e2eePersonCheck');
const { readJsonBody } = require('./jsonBody');
const { createRateLimiter } = require('./rateLimit');

const PERSON_PATH = /^\/api\/e2ee\/people\/([^/]+)(?:\/(facts|nudge))?$/;
const CHECK_PATH = /^\/api\/e2ee\/people\/checks\/([^/]+)\/(accept|messages|abort)$/;
const ADMISSION_PATH = /^\/api\/workspaces\/([^/]+)\/e2ee-admissions$/;

// A trust row or a nudge is a few ids and keys. A check's largest message is the same as between your
// own devices (the 1216-byte reveal, or a hand-over of at most 4 KiB). An admission carries a sealed
// key for each of the person's devices, at most 8 KiB each (about 11 KB as base64) and 32 of them.
const SMALL_BODY_MAX_BYTES = 4 * 1024;
const CHECK_BODY_MAX_BYTES = 8 * 1024;
const ADMISSION_BODY_MAX_BYTES = 384 * 1024;

function sendJson(res, status, body) {
	if (res.headersSent) return;
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

function decodeSegment(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		return '';
	}
}

/** Over the cap, or not JSON, reads as a 400. */
async function readObjectBody(req, maxBytes) {
	const body = await readJsonBody(req, { maxBytes });
	if (!body || typeof body !== 'object' || Array.isArray(body)) throw new E2eeRequestError('Request body must be a JSON object');
	return body;
}

/**
 * @param {{
 *   prisma: any,
 *   notices?: ReturnType<import('./e2eePeopleNotices').createPeopleNotices> | null,
 *   onPeopleChanged?: (userIds: string[], workspaceId: string | null) => void,
 *   now?: () => number,
 * }} deps
 *   onPeopleChanged wakes these people's open apps: the other side of a check moves on without waiting
 *   for its next look.
 */
function createE2eePeopleRouter({ prisma, notices = null, onPeopleChanged = null, now = Date.now }) {
	// A waiting panel reopens a check every ten minutes at most; a person in a few workspaces stays
	// far under this. Someone hammering it gets told to wait.
	const checksOpened = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10, now });
	// A nudge buzzes someone else's phone: a few an hour, and fewer at the same person.
	const nudges = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10, now });
	const nudgesOfOne = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 3, now });

	function changed(userIds, workspaceId) {
		if (typeof onPeopleChanged !== 'function') return;
		try {
			onPeopleChanged([...new Set(userIds.filter(Boolean))], workspaceId || null);
		} catch (error) {
			console.warn('[e2ee] could not wake the other side:', error?.message || error);
		}
	}

	function tooMany(res, taken, message, code) {
		res.setHeader('Retry-After', String(Math.ceil(taken.retryAfterMs / 1000)));
		sendJson(res, 429, { error: message, code });
	}

	/** The people on both sides of a check, once it's been answered, for waking them. */
	async function sidesOf(sessionId) {
		const row = await prisma.e2eePairingSession.findFirst({ where: { id: sessionId, purpose: 'person' }, select: { userId: true, holderUserId: true, workspaceId: true } }).catch(() => null);
		return row ? { userIds: [row.userId, row.holderUserId], workspaceId: row.workspaceId } : { userIds: [], workspaceId: null };
	}

	async function handle(req, res, route, url) {
		try {
			if (!enforceSameOrigin(req, res)) return;
			const userId = req.auth?.userId;
			if (!userId) {
				sendJson(res, 401, { error: 'Unauthorized' });
				return;
			}
			const method = req.method;
			const t = now();

			if (route.kind === 'awaiting') {
				if (method !== 'GET') return void sendJson(res, 405, { error: 'Method not allowed' });
				sendJson(res, 200, { people: await listAwaiting(prisma, { userId, now: t }) });
				return;
			}

			if (route.kind === 'trust') {
				if (method === 'GET') {
					sendJson(res, 200, { trust: await listOwnTrust(prisma, { userId }) });
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, SMALL_BODY_MAX_BYTES);
				sendJson(res, 200, await recordPersonTrust(prisma, { userId, raw: body }));
				return;
			}

			if (route.kind === 'person') {
				if (method !== 'GET') return void sendJson(res, 405, { error: 'Method not allowed' });
				sendJson(res, 200, await readPersonKeys(prisma, { callerUserId: userId, subjectUserId: route.userId, workspaceId: url.searchParams.get('workspace') || '' }));
				return;
			}

			if (route.kind === 'person-facts') {
				if (method !== 'GET') return void sendJson(res, 405, { error: 'Method not allowed' });
				const subjectUserId = userIdField(route.userId, 'person');
				const workspaceId = workspaceIdField(url.searchParams.get('workspace') || '');
				// Only to someone who may check them in, only while they wait: otherwise there's nothing.
				const facts = await checkFacts(prisma, { callerUserId: userId, workspaceId, subjectUserId });
				if (!facts) return void sendJson(res, 404, { error: 'Not found', code: 'NOT_FOUND' });
				sendJson(res, 200, {
					...facts,
					accountMadeAt: facts.accountMadeAt ? facts.accountMadeAt.toISOString() : null,
					sharedSince: facts.sharedSince ? facts.sharedSince.toISOString() : null,
				});
				return;
			}

			if (route.kind === 'person-nudge') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, SMALL_BODY_MAX_BYTES);
				const subjectUserId = userIdField(route.userId, 'person');
				const workspaceId = workspaceIdField(body.workspaceId);
				if (subjectUserId === userId
					|| !(await mayCheckPeopleIn(prisma, { userId, workspaceId }))
					|| !(await awaitingCheck(prisma, { userId: subjectUserId, workspaceId }))) {
					return void sendJson(res, 404, { error: 'Not found', code: 'NOT_FOUND' });
				}
				const mine = nudges.take(userId);
				if (!mine.ok) return void tooMany(res, mine, 'Too many requests; try again later', 'E2EE_NUDGE_RATE_LIMITED');
				const theirs = nudgesOfOne.take(`${userId}|${subjectUserId}`);
				if (!theirs.ok) {
					mine.undo();
					return void tooMany(res, theirs, "They've been asked a few times already; try again later", 'E2EE_NUDGE_RATE_LIMITED');
				}
				sendJson(res, 200, { ok: true });
				if (notices) void notices.nudged({ workspaceId, joinerUserId: subjectUserId, holderUserId: userId });
				return;
			}

			if (route.kind === 'checks') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, CHECK_BODY_MAX_BYTES);
				const allowed = checksOpened.take(userId);
				if (!allowed.ok) return void tooMany(res, allowed, 'Too many requests; try again later', 'E2EE_PAIRING_RATE_LIMITED');
				let result;
				try {
					result = await openPersonCheck({ prisma, userId, workspaceId: body.workspaceId, appDeviceId: body.appDeviceId, label: body.label, now: t });
				} catch (error) {
					// Refused for what it carried: doesn't count against them.
					allowed.undo();
					throw error;
				}
				sendJson(res, 201, result);
				// Whoever is waiting to check them in sees the check appear and carries on by itself
				// (decision 66 B4): the session's creation is the signal, not a timer.
				const waitingFor = await listCheckersOf(result.sessionId);
				changed([userId, ...waitingFor.userIds], waitingFor.workspaceId);
				return;
			}

			if (route.kind === 'check-accept') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, CHECK_BODY_MAX_BYTES);
				const result = await answerPersonCheck({ prisma, userId, sessionId: route.sessionId, deviceKeyId: body.deviceKeyId, now: t });
				sendJson(res, 200, { session: result.session, token: result.token, messages: [] });
				changed([result.joinerUserId, userId], result.workspaceId);
				if (notices) void notices.checkStarted({ workspaceId: result.workspaceId, joinerUserId: result.joinerUserId, holderUserId: userId });
				return;
			}

			if (route.kind === 'check-messages') {
				if (method === 'GET') {
					const token = req.headers['x-pairing-token'];
					sendJson(res, 200, await readPersonMessages({
						prisma,
						userId,
						sessionId: route.sessionId,
						token: typeof token === 'string' ? token : '',
						after: url.searchParams.get('after'),
						now: t,
					}));
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, CHECK_BODY_MAX_BYTES);
				const result = await postPersonMessage({ prisma, userId, sessionId: route.sessionId, token: body.token, type: body.type, body: body.body, now: t });
				sendJson(res, 201, result);
				const sides = await sidesOf(route.sessionId);
				changed(sides.userIds, sides.workspaceId);
				return;
			}

			if (route.kind === 'check-abort') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, CHECK_BODY_MAX_BYTES);
				const result = await endPersonCheck({ prisma, userId, sessionId: route.sessionId, token: body.token, reason: body.reason, now: t });
				sendJson(res, 200, result);
				const sides = await sidesOf(route.sessionId);
				changed(sides.userIds, sides.workspaceId);
				return;
			}

			if (route.kind === 'admission') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, ADMISSION_BODY_MAX_BYTES);
				const result = await admitPerson(prisma, { userId, workspaceId: route.workspaceId, raw: body });
				sendJson(res, 201, { ok: true, ...result });
				if (notices) void notices.admitted({ workspaceId: result.workspaceId, admitterUserId: userId, subjectUserId: result.subjectUserId });
				else changed([result.subjectUserId, userId], result.workspaceId);
				return;
			}

			sendJson(res, 404, { error: 'Not found' });
		} catch (error) {
			if (error instanceof E2eeRequestError) {
				sendJson(res, error.status, { error: error.message, code: error.code });
				return;
			}
			console.error('[e2ee-people]', req.method, route.kind, 'failed:', error?.message || error);
			sendJson(res, 500, { error: 'Internal server error' });
		}
	}

	/** The members who may answer a just-opened check: they get woken so a waiting screen carries on. */
	async function listCheckersOf(sessionId) {
		const row = await prisma.e2eePairingSession.findFirst({ where: { id: sessionId, purpose: 'person' }, select: { workspaceId: true } }).catch(() => null);
		if (!row?.workspaceId) return { userIds: [], workspaceId: null };
		const members = await prisma.workspaceMember.findMany({ where: { workspaceId: row.workspaceId }, select: { userId: true } });
		const userIds = [];
		for (const member of members) {
			if (await mayCheckPeopleIn(prisma, { userId: member.userId, workspaceId: row.workspaceId })) userIds.push(member.userId);
		}
		return { userIds, workspaceId: row.workspaceId };
	}

	function routeFor(pathname) {
		if (pathname === '/api/e2ee/people/awaiting') return { kind: 'awaiting' };
		if (pathname === '/api/e2ee/people/trust') return { kind: 'trust' };
		if (pathname === '/api/e2ee/people/checks') return { kind: 'checks' };
		let match = CHECK_PATH.exec(pathname);
		if (match) return { kind: `check-${match[2]}`, sessionId: decodeSegment(match[1]) };
		match = ADMISSION_PATH.exec(pathname);
		if (match) return { kind: 'admission', workspaceId: decodeSegment(match[1]) };
		match = PERSON_PATH.exec(pathname);
		if (match) return { kind: match[2] ? `person-${match[2]}` : 'person', userId: decodeSegment(match[1]) };
		return null;
	}

	// Synchronous, like the other routers: says straight away whether the request is ours.
	return function handleE2eePeopleRequest(req, res) {
		const url = new URL(req.url || '/', 'http://localhost');
		const route = routeFor(url.pathname);
		if (!route) return false;
		void handle(req, res, route, url);
		return true;
	};
}

module.exports = { createE2eePeopleRouter };
