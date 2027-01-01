'use strict';

// The inbox's record of checks between your own devices (encrypted-workspaces-plan.md, decision 51):
// a line when one of your devices was given your encrypted workspaces' keys, and one when you said a
// device asking for them wasn't yours. Access changes like these are what people come back asking
// about, so they stay until you clear them, like every inbox card.
//
// Inbox rows are shaped around notes (a doc, a workspace, a note), and these are about none, so the
// note fields are empty, the workspace is the nil id, and the card opens nothing (deepLink none).
// Both are your own doing, so they arrive already read: the badge is for news, and you were there.

const { emitActivity } = require('./activityEmitter');

const NO_WORKSPACE = '00000000-0000-0000-0000-000000000000';
const KINDS = { 'set-up': 'e2ee_device_added', 'not-me': 'e2ee_device_refused' };

/**
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {{ userId: string, sessionId: string, label: string, outcome: 'set-up' | 'not-me' }} ending
 * @returns {Promise<string | null>} the activity's id
 */
async function recordDeviceCheckEnding(prisma, { userId, sessionId, label, outcome }) {
	const kind = KINDS[outcome];
	if (!kind || !userId || !sessionId) return null;
	return emitActivity(prisma, {
		kind,
		actorId: userId,
		sourceDocId: '',
		sourceWorkspaceId: NO_WORKSPACE,
		sourceNoteId: '',
		subjectType: 'device',
		subjectId: sessionId,
		deepLink: { kind: 'none' },
		snapshot: { deviceLabel: String(label || '').slice(0, 120) },
		targetUserIds: [userId],
		readUserIds: [userId],
	});
}

module.exports = { recordDeviceCheckEnding, NO_WORKSPACE };
