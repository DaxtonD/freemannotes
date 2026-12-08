'use strict';

// The chip-row counts the note digest sends (server/noteDigestCounts.js). The collaborator count
// has to come out the same as the card's own chip will, or the row is drawn from the digest with
// one number and then corrected to another, so the rule is pinned down here.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { countCardCollaborators, loadDigestCounts } = require('../server/noteDigestCounts.js');

describe('countCardCollaborators', () => {
	it('counts each other person once, never the viewer', () => {
		assert.equal(countCardCollaborators({
			viewerUserId: 'me',
			directUserIds: ['a', 'b', 'me'],
			workspaceMemberUserIds: ['me', 'b', 'c'],
		}), 3);
	});

	it('is zero for a note in a workspace of one, shared with nobody', () => {
		assert.equal(countCardCollaborators({ viewerUserId: 'me', directUserIds: [], workspaceMemberUserIds: ['me'] }), 0);
	});

	it('counts whoever shared a note with you, alongside its other collaborators', () => {
		assert.equal(countCardCollaborators({ viewerUserId: 'me', directUserIds: ['other'], sharedByUserId: 'owner' }), 2);
		assert.equal(countCardCollaborators({ viewerUserId: 'me', directUserIds: ['owner'], sharedByUserId: 'owner' }), 1);
	});

	it('ignores blanks and non-strings', () => {
		assert.equal(countCardCollaborators({ viewerUserId: 'me', directUserIds: ['', null, '  ', 'a'], sharedByUserId: undefined }), 1);
	});
});

function fakePrisma({ images = [], documents = [], collaborators = [] }) {
	const calls = [];
	return {
		calls,
		noteImage: { groupBy: async (args) => { calls.push(['images', args]); return images; } },
		noteDocument: { groupBy: async (args) => { calls.push(['documents', args]); return documents; } },
		noteCollaborator: { findMany: async (args) => { calls.push(['collaborators', args]); return collaborators; } },
	};
}

describe('loadDigestCounts', () => {
	it('counts an owned note\'s attachments and its workspace members, and a shared note without them', async () => {
		const prisma = fakePrisma({
			images: [{ docId: 'ws:own', _count: { _all: 2 } }],
			documents: [{ docId: 'ws:own', _count: { _all: 1 } }, { docId: 'other:shared', _count: { _all: 4 } }],
			collaborators: [
				{ id: 'c-mine', docId: 'other:shared', userId: 'me' },
				{ id: 'c-x', docId: 'other:shared', userId: 'x' },
				{ id: 'c-y', docId: 'ws:own', userId: 'y' },
			],
		});
		const counts = await loadDigestCounts(prisma, {
			viewerUserId: 'me',
			workspaceMemberUserIds: ['me', 'teammate'],
			targets: [
				{ storedDocId: 'ws:own' },
				{ storedDocId: 'other:shared', viaCollaboratorId: 'c-mine', sharedByUserId: 'owner' },
			],
		});
		// Owned: direct collaborator y plus teammate (the viewer is never counted).
		assert.deepEqual(counts.get('ws:own'), { imageCount: 2, documentCount: 1, collaboratorCount: 2 });
		// Shared: x plus the owner who shared it; the viewer's own row is not "another person", and
		// the members of the workspace the viewer happens to keep it in are not its collaborators.
		assert.deepEqual(counts.get('other:shared'), { imageCount: 0, documentCount: 4, collaboratorCount: 2 });
	});

	it('uses the same filters as the lists the cards read', async () => {
		const prisma = fakePrisma({});
		await loadDigestCounts(prisma, { viewerUserId: 'me', targets: [{ storedDocId: 'ws:a' }] });
		const where = Object.fromEntries(prisma.calls.map(([name, args]) => [name, args.where]));
		assert.deepEqual(where.images, { docId: { in: ['ws:a'] }, deletedAt: null, assetStatus: 'READY' });
		assert.deepEqual(where.documents, { docId: { in: ['ws:a'] }, deletedAt: null });
		assert.deepEqual(where.collaborators, { docId: { in: ['ws:a'] }, revokedAt: null });
	});

	it('asks nothing when there is nothing to count', async () => {
		const prisma = fakePrisma({});
		const counts = await loadDigestCounts(prisma, { viewerUserId: 'me', targets: [] });
		assert.equal(counts.size, 0);
		assert.equal(prisma.calls.length, 0);
	});
});
