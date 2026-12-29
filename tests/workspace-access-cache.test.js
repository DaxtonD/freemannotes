'use strict';

// Workspace ids in their one standard spelling (server/canonicalUuid.js), and the membership cache
// that depends on it (server/workspaceAccess.js). The database finds the same workspace for an id in
// capitals, without hyphens or in braces, so anything that compares ids as text has to agree on a
// spelling first: otherwise removing someone clears "member" under one spelling and leaves it under
// the others.
//
// Run individually:  node --test tests/workspace-access-cache.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { canonicalUuid } = require('../server/canonicalUuid');
const { findLiveWorkspaceMembership, invalidateMembershipCache } = require('../server/workspaceAccess');

describe('workspace ids in one spelling', () => {
	it('brings every spelling of a UUID to the standard one, and anything else to null', () => {
		const id = randomUUID();
		for (const spelling of [id, id.toUpperCase(), id.replace(/-/g, ''), `{${id}}`, `urn:uuid:${id}`, ` ${id.toUpperCase()} `]) {
			assert.equal(canonicalUuid(spelling), id, spelling);
		}
		for (const notOne of [null, undefined, '', 'note-1', 'markup', `${id}0`, 'g'.repeat(32)]) assert.equal(canonicalUuid(notOne), null, String(notOne));
	});

	it('caches a membership once, whichever spelling asked, and a removal clears every spelling', async () => {
		const user = randomUUID();
		const workspace = randomUUID();
		let member = true;
		let lookups = 0;
		const prisma = {
			workspaceMember: {
				findFirst: async () => {
					lookups += 1;
					return member ? { role: 'EDITOR' } : null;
				},
			},
		};
		assert.deepEqual(await findLiveWorkspaceMembership(prisma, user, workspace.toUpperCase()), { role: 'EDITOR' });
		assert.deepEqual(await findLiveWorkspaceMembership(prisma, user, workspace), { role: 'EDITOR' });
		assert.deepEqual(await findLiveWorkspaceMembership(prisma, user, workspace.replace(/-/g, '')), { role: 'EDITOR' });
		assert.equal(lookups, 1);

		// Removed, and the cache cleared the way the app does it: with the standard spelling.
		member = false;
		invalidateMembershipCache(user, workspace);
		assert.equal(await findLiveWorkspaceMembership(prisma, user, workspace.toUpperCase()), null);
		assert.equal(lookups, 2);
	});

	it('a lookup that read "member" before a removal and answers after it doesn\'t put it back in the cache', async () => {
		const user = randomUUID();
		const workspace = randomUUID();
		let member = true;
		let release;
		const held = new Promise((resolve) => { release = resolve; });
		let hold = true;
		const prisma = {
			workspaceMember: {
				findFirst: async () => {
					const answer = member ? { role: 'EDITOR' } : null;
					if (hold) await held;
					return answer;
				},
			},
		};
		const slow = findLiveWorkspaceMembership(prisma, user, workspace);
		// Removed while it waited.
		member = false;
		invalidateMembershipCache(user, workspace);
		hold = false;
		release();
		assert.deepEqual(await slow, { role: 'EDITOR' }, 'its own caller still gets what it read');
		assert.equal(await findLiveWorkspaceMembership(prisma, user, workspace), null, 'the next one asks again');
		// And an ordinary lookup is cached as before.
		member = true;
		invalidateMembershipCache(user, workspace);
		assert.deepEqual(await findLiveWorkspaceMembership(prisma, user, workspace), { role: 'EDITOR' });
		member = false;
		assert.deepEqual(await findLiveWorkspaceMembership(prisma, user, workspace), { role: 'EDITOR' }, 'cached');
	});
});
