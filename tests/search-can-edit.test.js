'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Search results say whether the user may write to each note (canEdit), so the share-to screen can
// grey out a view-only note instead of letting a pick fail after it's made. Worked out from the
// same rows the search already reads: the user's role in each workspace, and the role of each share.
//
// Run individually:  node --test tests/search-can-edit.test.js
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildAccessibleDocContext } = require('../server/noteMediaRouter');

function fakePrisma({ memberships, placements }) {
	return {
		workspaceMember: { findMany: async () => memberships },
		noteSharePlacement: { findMany: async () => placements },
	};
}

const workspace = (name, systemKind = null) => ({ name, systemKind, ownerUserId: 'owner' });

describe('canEdit in search contexts', () => {
	it('follows the role in the workspace and the role of each share', async () => {
		const { docContext } = await buildAccessibleDocContext(fakePrisma({
			memberships: [
				{ workspaceId: 'home', role: 'OWNER', workspace: workspace('Home') },
				{ workspaceId: 'family', role: 'EDITOR', workspace: workspace('Family') },
				{ workspaceId: 'club', role: 'VIEWER', workspace: workspace('Club') },
			],
			placements: [
				{
					id: 'p1', targetWorkspaceId: 'home', folderName: null,
					collaborator: { docId: 'mom:recipes', sourceWorkspaceId: 'mom', sourceNoteId: 'recipes', role: 'VIEWER' },
					invitation: { inviter: { name: 'Mom', email: 'mom@example.com' } },
				},
				{
					id: 'p2', targetWorkspaceId: 'home', folderName: 'Trip',
					collaborator: { docId: 'pat:packing', sourceWorkspaceId: 'pat', sourceNoteId: 'packing', role: 'EDITOR' },
					invitation: null,
				},
			],
		}), 'me');
		assert.equal(docContext.get('workspace:home').canEdit, true);
		assert.equal(docContext.get('workspace:family').canEdit, true);
		assert.equal(docContext.get('workspace:club').canEdit, false);
		assert.equal(docContext.get('mom:recipes').canEdit, false);
		assert.equal(docContext.get('pat:packing').canEdit, true);
	});
});
