'use strict';

// The encrypted / not-encrypted folder beside every workspace name (board 17 of the encryption
// canvas, his pick 2027-01-02), and the sidebar's order, which no longer moves the workspace you
// open to the top ("I don't want the workspace names (in the sidebar only) to rearrange
// themselves").

require('ts-node/register/transpile-only');

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { WorkspaceEncryptionIcon, EncryptionNameLine } = require('../src/components/Workspaces/WorkspaceEncryptionIcon.tsx');
const { orderSidebarWorkspaces } = require('../src/core/sidebarWorkspaceOrder.ts');
const { workspaceNameForDoc, isPersonalWorkspace, getWorkspaceDisplayName } = require('../src/core/workspaceDisplay.ts');

const t = (key) => ({ 'workspace.personal': 'Personal', 'workspace.sharedWithMe': 'Shared With Me', 'workspace.unnamed': 'Untitled' })[key] || key;
const render = (element) => renderToStaticMarkup(element);
const source = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('the icon', () => {
	it('an encrypted workspace gets the folder with the lock, labelled for a screen reader', () => {
		const html = render(React.createElement(WorkspaceEncryptionIcon, { encrypted: true, label: 'Encrypted' }));
		assert.match(html, /data-encrypted="yes"/);
		assert.match(html, /role="img"/);
		assert.match(html, /aria-label="Encrypted"/);
		assert.match(html, /<rect/, 'the lock');
		assert.match(html, /class="icon encrypted"/);
	});

	it('an ordinary one gets the plain folder, in the muted colour', () => {
		const html = render(React.createElement(WorkspaceEncryptionIcon, { encrypted: false, label: 'Not encrypted' }));
		assert.match(html, /data-encrypted="no"/);
		assert.doesNotMatch(html, /<rect/);
		assert.match(html, /class="icon plain"/);
	});

	it('Shared With Me keeps the space, empty, so names still line up', () => {
		const html = render(React.createElement(WorkspaceEncryptionIcon, { encrypted: null, size: 16 }));
		assert.doesNotMatch(html, /<svg/);
		assert.match(html, /aria-hidden="true"/);
		assert.match(html, /width:16px;height:16px/);
	});

	it('with no label it stays out of the way of a screen reader (words beside it already say it)', () => {
		const html = render(React.createElement(WorkspaceEncryptionIcon, { encrypted: true }));
		assert.doesNotMatch(html, /role="img"/);
		assert.match(html, /^<span[^>]*aria-hidden="true"/);
	});

	it("the + button's row takes the workspace's own colour instead", () => {
		const html = render(React.createElement(WorkspaceEncryptionIcon, { encrypted: true, inheritColor: true, className: 'mobile-fab-workspace-icon' }));
		assert.match(html, /class="icon mobile-fab-workspace-icon"/);
	});

	it("the Share windows' heading: the name, large, and the words under it", () => {
		const html = render(React.createElement(EncryptionNameLine, { name: 'Family', encrypted: true, detail: 'Encrypted' }));
		assert.match(html, /<span class="name">Family<\/span>/);
		assert.match(html, /<p class="detail encrypted">Encrypted<\/p>/);
		const plain = render(React.createElement(EncryptionNameLine, { name: 'Grocery list', encrypted: false, detail: 'In Work · Not encrypted' }));
		assert.match(plain, /class="detail plain">In Work · Not encrypted</);
	});

	it('names are text, never markup', () => {
		const html = render(React.createElement(EncryptionNameLine, { name: '<img src=x onerror=alert(1)>', encrypted: false, detail: 'x' }));
		assert.doesNotMatch(html, /<img/);
	});
});

describe("the sidebar's order", () => {
	const ws = (id, name, extra = {}) => ({ id, name, ownerUserId: 'me', role: 'OWNER', ...extra });
	const order = (list, me = 'me') => orderSidebarWorkspaces(list, {
		isPersonal: isPersonalWorkspace,
		displayName: (workspace) => getWorkspaceDisplayName(workspace, t),
		isMine: (workspace) => workspace.ownerUserId === me,
	}).map((workspace) => workspace.id);

	it('Personal, then Shared With Me, then the rest by name, whatever order they came in', () => {
		const list = [
			ws('c3', 'work'),
			ws('s1', 'x', { systemKind: 'SHARED_WITH_ME' }),
			ws('a1', 'Christmas'),
			ws('p1', 'x', { systemKind: 'PERSONAL' }),
			ws('b2', 'Family'),
		];
		assert.deepEqual(order(list), ['p1', 's1', 'a1', 'b2', 'c3']);
		assert.deepEqual(order([...list].reverse()), ['p1', 's1', 'a1', 'b2', 'c3'], 'the same whichever order the server sent');
	});

	it("opening one moves nothing: there's no 'active' in it at all", () => {
		const app = source('src/App.tsx');
		const memo = app.slice(app.indexOf('const sidebarWorkspacesSorted'), app.indexOf('const activateWorkspaceFromSidebar'));
		assert.match(memo, /orderSidebarWorkspaces\(/);
		assert.doesNotMatch(memo, /authWorkspaceId/, 'the open workspace must not decide the order');
	});

	it('numbers sort as numbers, and case makes no difference', () => {
		assert.deepEqual(order([ws('1', 'Project 10'), ws('2', 'project 9'), ws('3', 'Alpha')]), ['3', '2', '1']);
	});

	it('two with the same name: yours first, then always the same one', () => {
		const list = [ws('z9', 'Family', { ownerUserId: 'kathy' }), ws('y8', 'Family'), ws('x7', 'Family', { ownerUserId: 'sam' })];
		assert.deepEqual(order(list), ['y8', 'x7', 'z9']);
	});
});

describe("the note's Share window names its workspace", () => {
	const list = [{ id: 'AAAA-1', name: 'Work', ownerUserId: 'me' }, { id: 'bbbb-2', name: 'Personal (x)', systemKind: 'PERSONAL' }];
	it('from the room name, case aside', () => {
		assert.equal(workspaceNameForDoc('aaaa-1:note-1', list, t), 'Work');
		assert.equal(workspaceNameForDoc('bbbb-2:note-2', list, t), 'Personal');
	});
	it("nothing for a note from a workspace that isn't yours, or no note", () => {
		assert.equal(workspaceNameForDoc('cccc-3:note-3', list, t), null);
		assert.equal(workspaceNameForDoc(null, list, t), null);
		assert.equal(workspaceNameForDoc('', list, t), null);
	});
});

describe('every place that names a workspace shows it', () => {
	it('the sidebar, from what the device knows, with Shared With Me left empty', () => {
		const menu = source('src/components/Sidebar/SidebarWorkspacesMenu.tsx');
		assert.match(menu, /<WorkspaceEncryptionIcon\s+encrypted=\{ws\.systemKind === 'SHARED_WITH_ME' \? null : ws\.encrypted === true\}/);
	});
	it('the Manage workspaces rows', () => {
		assert.match(source('src/components/Workspaces/WorkspaceRow.tsx'), /<WorkspaceEncryptionIcon encrypted=\{props\.encrypted\}/);
		assert.match(source('src/components/Workspaces/WorkspaceSwitcherModal.tsx'), /encrypted=\{ws\.systemKind === 'SHARED_WITH_ME' \? null : ws\.encrypted === true\}/);
	});
	it("the + button's row, in place of the colour dot", () => {
		const fab = source('src/components/MobileFab/MobileFab.tsx');
		assert.match(fab, /<WorkspaceEncryptionIcon encrypted=\{workspace\.encrypted === true\}/);
		assert.doesNotMatch(fab, /mobile-fab-workspace-dot/);
		assert.match(source('src/App.tsx'), /encrypted: workspace\.encrypted === true,\s+encryptionLabel:/);
	});
	it('both Share windows, from the same rule that refuses sharing', () => {
		const invite = source('src/components/Invites/SendInviteModal.tsx');
		assert.match(invite, /<EncryptionNameLine[\s\S]{0,200}encrypted=\{isEncrypted\}/);
		assert.match(invite, /const isEncrypted = isEncryptedSharingTarget\('workspace', props\.workspaceId\)/);
		const note = source('src/components/Share/CollaboratorModal.tsx');
		assert.match(note, /<EncryptionNameLine[\s\S]{0,200}encrypted=\{sharingNotYet\}/);
		assert.match(note, /const sharingNotYet = isEncryptedSharingTarget\('note', props\.docId\)/);
	});
});
