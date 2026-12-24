#!/usr/bin/env node
'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Read-only audit: collaborator rows the attached-drawing route should never have made.
//
// Before server/attachedDrawingAccess.js existed, that route would hand out ANY room in the
// parent note's workspace. Every row it creates has no invitation behind it (invitation and
// share-link accepts always set one, and moving a note only renames existing rows), so those are
// the rows worth looking at. Each one is judged with the same rules the route now applies:
//
//   SHOULD NOT EXIST    the room is a registry, a note in the workspace's list, or not a
//                       drawing. Nothing legitimate makes one of these.
//   NOT ATTACHED        a drawing, but no note in the workspace lists it in `drawingIds` any
//                       more. Usually a drawing someone detached; worth a glance, not proof.
//   ok                  a drawing some note still lists.
//
// It changes nothing. It prints, and deciding what to revoke is a person's job.
//
// Usage (inside the container, where DATABASE_URL is already set):
//   docker exec freemannotes node server/auditAttachedDrawingGrants.js
//   node server/auditAttachedDrawingGrants.js --all     # also list the rows that look fine
// ─────────────────────────────────────────────────────────────────────────────

try {
	require('dotenv').config();
} catch {
	// Optional: the container sets DATABASE_URL itself.
}

const Y = require('yjs');
const { judgeRoomContents, judgeRoomNames } = require('./attachedDrawingAccess');
const { splitDocRoomId } = require('./noteShareRouter');

async function readSavedState(prisma, docId) {
	const row = await prisma.document.findUnique({ where: { docId }, select: { state: true } });
	return row && row.state && row.state.length > 0 ? row.state : null;
}

/** Every id any note in the workspace lists in its top-level `drawingIds`. */
async function readAttachedDrawingIds(prisma, workspaceId) {
	const rows = await prisma.document.findMany({ where: { workspaceId }, select: { state: true } });
	const ids = new Set();
	for (const row of rows) {
		if (!row.state || row.state.length === 0) continue;
		const doc = new Y.Doc();
		try {
			Y.applyUpdate(doc, new Uint8Array(row.state));
			for (const value of doc.getArray('drawingIds').toArray()) {
				const id = String(value ?? '').trim();
				if (id) ids.add(id);
			}
		} catch {
			// A row we can't decode lists nothing.
		} finally {
			doc.destroy();
		}
	}
	return ids;
}

/** @returns {Promise<Array<{ verdict: string, reason: string, row: any }>>} */
async function auditAttachedDrawingGrants(prisma) {
	const rows = await prisma.noteCollaborator.findMany({
		where: { invitationId: null, revokedAt: null },
		include: { user: { select: { email: true, name: true } } },
		orderBy: { createdAt: 'asc' },
	});
	const registryByWorkspace = new Map();
	const attachedByWorkspace = new Map();
	const findings = [];
	for (const row of rows) {
		const room = splitDocRoomId(row.docId);
		const byName = judgeRoomNames(room ? { sourceWorkspaceId: room.sourceWorkspaceId, sourceNoteId: null } : null, room);
		if (!byName.ok) {
			findings.push({ verdict: 'SHOULD NOT EXIST', reason: byName.reason, row });
			continue;
		}
		const workspaceId = room.sourceWorkspaceId;
		if (!registryByWorkspace.has(workspaceId)) {
			registryByWorkspace.set(workspaceId, await readSavedState(prisma, `${workspaceId}:__notes_registry__`));
		}
		const byContents = judgeRoomContents(room.sourceNoteId, {
			registryState: registryByWorkspace.get(workspaceId),
			targetState: await readSavedState(prisma, row.docId),
		});
		if (!byContents.ok) {
			findings.push({ verdict: 'SHOULD NOT EXIST', reason: byContents.reason, row });
			continue;
		}
		if (!attachedByWorkspace.has(workspaceId)) {
			attachedByWorkspace.set(workspaceId, await readAttachedDrawingIds(prisma, workspaceId));
		}
		if (!attachedByWorkspace.get(workspaceId).has(room.sourceNoteId)) {
			findings.push({ verdict: 'NOT ATTACHED', reason: byContents.empty ? 'empty-room' : 'no-parent-lists-it', row });
			continue;
		}
		findings.push({ verdict: 'ok', reason: '', row });
	}
	return findings;
}

async function main() {
	const showAll = process.argv.includes('--all');
	if (!String(process.env.DATABASE_URL || '').trim()) {
		console.error('DATABASE_URL is not set.');
		process.exit(1);
	}
	const { PrismaClient } = require('@prisma/client');
	const prisma = new PrismaClient();
	try {
		const findings = await auditAttachedDrawingGrants(prisma);
		const counts = findings.reduce((totals, finding) => {
			totals[finding.verdict] = (totals[finding.verdict] || 0) + 1;
			return totals;
		}, {});
		console.log(`Collaborator rows with no invitation behind them: ${findings.length}`);
		for (const [verdict, count] of Object.entries(counts)) console.log(`  ${verdict}: ${count}`);
		const shown = showAll ? findings : findings.filter((finding) => finding.verdict !== 'ok');
		for (const { verdict, reason, row } of shown) {
			const who = row.user ? `${row.user.name || ''} <${row.user.email || ''}>`.trim() : row.userId;
			console.log([
				verdict.padEnd(16),
				(reason || '-').padEnd(20),
				row.role.padEnd(7),
				row.createdAt.toISOString(),
				`collaborator=${row.id}`,
				`room=${row.docId}`,
				`user=${who}`,
			].join('  '));
		}
		if (shown.length === 0) console.log('Nothing to look at.');
	} finally {
		await prisma.$disconnect();
	}
}

if (require.main === module) {
	main().catch((error) => {
		console.error('[audit] failed:', error);
		process.exit(1);
	});
}

module.exports = { auditAttachedDrawingGrants };
