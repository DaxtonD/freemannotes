'use strict';

// Workspace names are unique per owner, so somebody can have their own "Family" and be a member of
// someone else's. In a list they pick a workspace from, the one that isn't theirs says whose it is,
// and theirs keeps its plain name. Nothing changes for a name with no twin.
//
// Run individually:  node --test tests/workspace-choice-labels.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { labelWorkspaceChoices } = require('../src/core/workspaceDisplay.ts');

const MESSAGES = {
	'workspace.personal': 'Personal',
	'workspace.sharedWithMe': 'Shared With Me',
	'workspace.unnamed': 'Untitled',
	'workspace.nameWithOwner': '{name} ({owner})',
	'workspace.nameSomeoneElses': "{name} (someone else's)",
};
const t = (key) => MESSAGES[key] ?? key;

describe('labelling workspaces to choose from', () => {
	it('names the owner of the twin that is not yours', () => {
		const labels = labelWorkspaceChoices([
			{ id: 'mine', name: 'Family', mine: true },
			{ id: 'kathys', name: 'family', mine: false, ownerName: 'Kathy' },
			{ id: 'work', name: 'Work', mine: false, ownerName: 'Bob' },
		], t);
		assert.equal(labels.get('mine'), 'Family');
		assert.equal(labels.get('kathys'), 'family (Kathy)', 'twins are found whatever their capitals');
		assert.equal(labels.get('work'), 'Work', 'no twin, no owner tacked on');
	});

	it("says someone else's when the owner's name isn't known", () => {
		const labels = labelWorkspaceChoices([
			{ id: 'a', name: 'Family', mine: true },
			{ id: 'b', name: 'Family', mine: false, ownerName: '  ' },
		], t);
		assert.equal(labels.get('b'), "Family (someone else's)");
	});

	it('tells two other people\u2019s twins apart from each other', () => {
		const labels = labelWorkspaceChoices([
			{ id: 'a', name: 'Recipes', mine: false, ownerName: 'Kathy' },
			{ id: 'b', name: 'Recipes', mine: false, ownerName: 'Bob' },
		], t);
		assert.equal(labels.get('a'), 'Recipes (Kathy)');
		assert.equal(labels.get('b'), 'Recipes (Bob)');
	});

	it('still shows Personal and Shared With Me by their display names', () => {
		const labels = labelWorkspaceChoices([
			{ id: 'p', name: 'Personal (11111111-1111-4111-8111-111111111111)', ownerUserId: '11111111-1111-4111-8111-111111111111', systemKind: 'PERSONAL', mine: true },
			{ id: 's', name: 'whatever', systemKind: 'SHARED_WITH_ME', mine: true },
		], t);
		assert.equal(labels.get('p'), 'Personal');
		assert.equal(labels.get('s'), 'Shared With Me');
	});
});
