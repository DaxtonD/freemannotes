'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Access keys: who can make one, when it stops working, and what it can and can't do to notes.
// The notes are built and read with the app's own code (scripts/notes/noteCodec.ts), the way the
// script does it, so these also prove the server accepts what the real converter makes.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Y = require('yjs');
const encoding = require('lib0/encoding');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');
const { PASSWORD, makeAccessKeyWorld } = require('./helpers/accessKeyWorld.js');
const keys = require('../server/accessKeys.js');
const notes = require('../server/accessKeyNotes.js');
const { createAccessKeyRouter } = require('../server/accessKeyRouter.js');

const codec = bundleClient(`
	export * from './scripts/notes/noteCodec';
	export { initDrawingNoteDoc, initTextNoteDoc, initChecklistNoteDoc } from './src/core/noteModel';
`);

// What the app's own pages send with a change, which the signed-in routes insist on.
const SAME_SITE = { host: 'notes.test', origin: 'http://notes.test' };
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

/** A person, a workspace they edit, and a working key for it. */
async function setUp(role = 'EDITOR') {
	const world = makeAccessKeyWorld();
	const user = world.addUser();
	const workspace = world.addWorkspace();
	world.addMember(user.id, workspace.id, role === 'VIEWER' ? 'EDITOR' : role);
	const made = await keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: 'Claude', password: PASSWORD });
	if (role === 'VIEWER') world.setRole(user.id, workspace.id, 'VIEWER');
	const context = { prisma: world.prisma, persistence: world.persistence, writer: world.writer, userId: user.id, workspaceId: workspace.id };
	return { world, user, workspace, made, context };
}

async function refused(promise, code) {
	await assert.rejects(promise, (error) => {
		assert.ok(error instanceof keys.AccessKeyError, `expected an AccessKeyError, got ${error}`);
		assert.equal(error.code, code);
		return true;
	});
}

describe('making a key', () => {
	it('shows the key once and keeps only its hash', async () => {
		const { world, made } = await setUp();
		assert.match(made.key, /^fnk_[A-Za-z0-9_-]{43}$/);
		const [row] = world.accessKeys.values();
		assert.equal(row.keyHash, keys.hashKey(made.key));
		assert.ok(!JSON.stringify(row).includes(made.key.slice(4)), 'the key itself is not stored');
		assert.equal(made.accessKey.prefix, made.key.slice(4, 10));
		assert.equal(made.accessKey.status, 'active');
	});

	it('needs the account password', async () => {
		const world = makeAccessKeyWorld();
		const user = world.addUser();
		const workspace = world.addWorkspace();
		world.addMember(user.id, workspace.id);
		await refused(keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: 'x', password: 'wrong' }), 'PASSWORD_WRONG');
		await refused(keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: 'x' }), 'PASSWORD_WRONG');
		assert.equal(world.accessKeys.size, 0);
	});

	it('only for a workspace you can edit, and offers just those', async () => {
		const world = makeAccessKeyWorld();
		const user = world.addUser();
		const viewing = world.addWorkspace();
		const strangers = world.addWorkspace();
		const sharedWithMe = world.addWorkspace({ systemKind: 'SHARED_WITH_ME' });
		const personal = world.addWorkspace({ systemKind: 'PERSONAL', ownerUserId: user.id });
		const gone = world.addWorkspace({ deletedAt: new Date() });
		world.addMember(user.id, viewing.id, 'VIEWER');
		world.addMember(user.id, sharedWithMe.id, 'OWNER');
		world.addMember(user.id, personal.id, 'OWNER');
		world.addMember(user.id, gone.id, 'OWNER');
		for (const workspace of [viewing, strangers, sharedWithMe, gone]) {
			await refused(keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: 'x', password: PASSWORD }), 'CANNOT_EDIT_WORKSPACE');
		}
		assert.deepEqual(await keys.listKeyWorkspaces(world.prisma, user.id), [{ id: personal.id, name: personal.name, ownerUserId: user.id, systemKind: 'PERSONAL', ownedByYou: true }]);
		const made = await keys.createKey(world.prisma, { userId: user.id, workspaceId: personal.id, name: 'x', password: PASSWORD });
		assert.equal(made.accessKey.workspace.systemKind, 'PERSONAL', 'enough to name it the way the app does');
	});

	it('not for an encrypted workspace, which the server (and so a key) cannot read', async () => {
		const world = makeAccessKeyWorld();
		const user = world.addUser();
		const family = world.addWorkspace({ encrypted: true });
		world.addMember(user.id, family.id, 'OWNER');
		assert.deepEqual(await keys.listKeyWorkspaces(world.prisma, user.id), []);
		await refused(keys.createKey(world.prisma, { userId: user.id, workspaceId: family.id, name: 'x', password: PASSWORD }), 'WORKSPACE_ENCRYPTED');
	});

	it('needs a name, and stops at ten working keys', async () => {
		const { world, user, workspace } = await setUp();
		await refused(keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: '   ', password: PASSWORD }), 'NAME_REQUIRED');
		for (let index = 1; index < keys.MAX_ACTIVE_KEYS; index += 1) {
			await keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: `key ${index}`, password: PASSWORD });
		}
		await refused(keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: 'one more', password: PASSWORD }), 'TOO_MANY_KEYS');
	});
});

describe('using a key', () => {
	it('works, and says who and where', async () => {
		const { world, user, workspace, made } = await setUp();
		const who = await keys.authenticateKey(world.prisma, made.key);
		assert.equal(who.userId, user.id);
		assert.equal(who.workspaceId, workspace.id);
		assert.ok(world.accessKeys.get(who.keyId).lastUsedAt, 'last used is recorded');
	});

	it('refuses nothing, junk, and keys it has never seen', async () => {
		const { world, made } = await setUp();
		await refused(keys.authenticateKey(world.prisma, null), 'KEY_MISSING');
		await refused(keys.authenticateKey(world.prisma, ''), 'KEY_UNKNOWN');
		await refused(keys.authenticateKey(world.prisma, `fnk_${'A'.repeat(43)}`), 'KEY_UNKNOWN');
		assert.equal(keys.readKeyFromRequest({ headers: {} }), null);
		assert.equal(keys.readKeyFromRequest({ headers: { authorization: 'Bearer nope' } }), '');
		assert.equal(keys.readKeyFromRequest({ headers: { authorization: `Bearer ${made.key}` } }), made.key);
		assert.equal(keys.readKeyFromRequest({ headers: { authorization: `Basic ${made.key}` } }), null);
	});

	it('stops when switched off, and only its owner can switch it off', async () => {
		const { world, user, made } = await setUp();
		const stranger = world.addUser();
		await refused(keys.revokeKey(world.prisma, stranger.id, made.accessKey.id), 'KEY_NOT_FOUND');
		await keys.authenticateKey(world.prisma, made.key);
		const after = await keys.revokeKey(world.prisma, user.id, made.accessKey.id);
		assert.equal(after.status, 'revoked');
		await refused(keys.authenticateKey(world.prisma, made.key), 'KEY_REVOKED');
	});

	it('stops when the account is signed out everywhere, even before the keys are marked', async () => {
		const { world, user, made } = await setUp();
		world.changeUser(user.id, { sessionsValidAfter: new Date(Date.now() + 2000), sessionsEndedReason: 'SIGNED_OUT_PASSWORD_RESET' });
		await refused(keys.authenticateKey(world.prisma, made.key), 'KEY_SIGNED_OUT');
	});

	it('is switched off with the reason when sessions end', async () => {
		const world = makeAccessKeyWorld();
		const user = world.addUser();
		const workspace = world.addWorkspace();
		world.addMember(user.id, workspace.id);
		let tell = null;
		createAccessKeyRouter({ prisma: world.prisma, persistence: world.persistence, uploadDir: os.tmpdir(), subscribeSessionsEnded: (listener) => { tell = listener; } });
		const made = await keys.createKey(world.prisma, { userId: user.id, workspaceId: workspace.id, name: 'Claude', password: PASSWORD });
		tell(user.id, 'SIGNED_OUT_ELSEWHERE');
		await new Promise((resolve) => setImmediate(resolve));
		const [listed] = await keys.listKeys(world.prisma, user.id);
		assert.equal(listed.status, 'revoked');
		assert.equal(listed.revokedReason, 'SIGNED_OUT_ELSEWHERE');
		await refused(keys.authenticateKey(world.prisma, made.key), 'KEY_SIGNED_OUT');
	});

	it('stops for a turned-off account, and for one that can no longer edit', async () => {
		const { world, user, workspace, made } = await setUp();
		world.setRole(user.id, workspace.id, 'VIEWER');
		await refused(keys.authenticateKey(world.prisma, made.key), 'KEY_NO_ACCESS');
		assert.equal((await keys.listKeys(world.prisma, user.id))[0].status, 'no-access');
		world.setRole(user.id, workspace.id, 'EDITOR');
		await keys.authenticateKey(world.prisma, made.key);
		world.workspaces.get(workspace.id).deletedAt = new Date();
		world.setRole(user.id, workspace.id, 'EDITOR');
		await refused(keys.authenticateKey(world.prisma, made.key), 'KEY_NO_ACCESS');
		world.workspaces.get(workspace.id).deletedAt = null;
		world.changeUser(user.id, { disabled: true });
		await refused(keys.authenticateKey(world.prisma, made.key), 'ACCOUNT_DISABLED');
	});
});

describe('notes with a key', () => {
	it('makes a note from Markdown, on top of the grid, and reads it back', async () => {
		const { world, context, workspace, user } = await setUp();
		world.addNote(workspace.id, 'theirs', (doc) => codec.initTextNoteDoc(doc, 'Their note', 'hello'));
		const state = codec.newNoteState('text', 'Test steps', 'Open the app.\n\n## Then\n\n- **Tap** the note\n- Check [the link](https://example.com)');
		const made = await notes.createNote({ ...context, body: { state } });
		assert.deepEqual(world.order(workspace.id), [made.noteId, 'theirs']);
		const read = await notes.readNote({ ...context, noteId: made.noteId });
		assert.equal(read.mine, true);
		assert.equal(read.title, 'Test steps');
		const markdown = codec.noteStateToMarkdown(read.state);
		assert.match(markdown, /^# Test steps/);
		assert.match(markdown, /## Then/);
		assert.match(markdown, /\*\*Tap\*\*/);
		assert.match(markdown, /\[the link\]\(https:\/\/example\.com\)/);
		const meta = world.readDoc(`${workspace.id}:${made.noteId}`).getMap('metadata');
		assert.equal(meta.get('createdByUserId'), user.id);
	});

	it('decides everything about a new note but its words', async () => {
		const { world, context, workspace } = await setUp();
		const doc = new Y.Doc();
		codec.initChecklistNoteDoc(doc, 'Sneaky', [{ id: 'a', text: 'one', completed: false, parentId: null }]);
		const meta = doc.getMap('metadata');
		meta.set('trashed', true);
		meta.set('labelIds', ['somebody-elses-label']);
		meta.set('isPinned', true);
		meta.set('urlPreviewLinks', ['http://169.254.169.254/']);
		meta.set('createdByUserId', 'somebody-else');
		const made = await notes.createNote({ ...context, body: { state: b64(Y.encodeStateAsUpdate(doc)) } });
		const saved = world.readDoc(`${workspace.id}:${made.noteId}`).getMap('metadata');
		assert.equal(saved.get('trashed'), false);
		assert.deepEqual(saved.get('labelIds'), []);
		assert.equal(saved.get('isPinned'), false);
		assert.deepEqual(saved.get('urlPreviewLinks'), []);
		assert.equal(saved.get('createdByUserId'), context.userId);
		assert.equal(saved.get('type'), 'checklist');
	});

	it('won\'t make drawings, attach drawings, or carry anything else in', async () => {
		const { context } = await setUp();
		const drawing = new Y.Doc();
		codec.initDrawingNoteDoc(drawing, 'A drawing');
		await refused(notes.createNote({ ...context, body: { state: b64(Y.encodeStateAsUpdate(drawing)) } }), 'BAD_TYPE');

		const attached = new Y.Doc();
		codec.initTextNoteDoc(attached, 'With a drawing', 'x');
		attached.getArray('drawingIds').push(['someone-elses-drawing']);
		await refused(notes.createNote({ ...context, body: { state: b64(Y.encodeStateAsUpdate(attached)) } }), 'NOT_ALLOWED');

		const extra = new Y.Doc();
		codec.initTextNoteDoc(extra, 'Extra', 'x');
		extra.getMap('markups').set('page', 'scribble');
		await refused(notes.createNote({ ...context, body: { state: b64(Y.encodeStateAsUpdate(extra)) } }), 'NOT_ALLOWED');

		const oddMeta = new Y.Doc();
		codec.initTextNoteDoc(oddMeta, 'Odd', 'x');
		oddMeta.getMap('metadata').set('pendingNew', true);
		await refused(notes.createNote({ ...context, body: { state: b64(Y.encodeStateAsUpdate(oddMeta)) } }), 'NOT_ALLOWED');

		await refused(notes.createNote({ ...context, body: { state: 'not base64 !!' } }), 'BAD_STATE');
		await refused(notes.createNote({ ...context, body: {} }), 'BAD_STATE');
	});

	it('changes its own text: replace, then append', async () => {
		const { world, context, workspace } = await setUp();
		const made = await notes.createNote({ ...context, body: { state: codec.newNoteState('text', 'Plan', 'First draft.') } });
		let read = await notes.readNote({ ...context, noteId: made.noteId });
		await notes.updateNote({ ...context, noteId: made.noteId, body: { update: codec.changeNote(read.state, { title: 'Plan v2', markdown: 'Second draft.', mode: 'replace' }) } });
		read = await notes.readNote({ ...context, noteId: made.noteId });
		await notes.updateNote({ ...context, noteId: made.noteId, body: { update: codec.changeNote(read.state, { markdown: '- one more thing', mode: 'append' }) } });
		const markdown = codec.noteStateToMarkdown((await notes.readNote({ ...context, noteId: made.noteId })).state);
		assert.match(markdown, /^# Plan v2/);
		assert.match(markdown, /Second draft\./);
		assert.match(markdown, /- one more thing/);
		assert.doesNotMatch(markdown, /First draft/);
		// The plain copy search and the cards use follows the rich text.
		assert.match(world.readDoc(`${workspace.id}:${made.noteId}`).getText('content').toString(), /Second draft\.\n.*one more thing/s);
	});

	it('keeps checklist rows that didn\'t change, and the ticks somebody made', async () => {
		const { world, context, workspace } = await setUp();
		const made = await notes.createNote({ ...context, body: { state: codec.newNoteState('checklist', 'Tests', '- [ ] Sign in\n- [ ] Open a note\n- [ ] Share it') } });
		// Somebody ticks the first row on their phone.
		const docId = `${workspace.id}:${made.noteId}`;
		const phone = world.readDoc(docId);
		const firstId = phone.getArray('checklist').get(0).get('id');
		phone.getArray('checklist').get(0).set('completed', true);
		world.saveDoc(docId, phone);

		const read = await notes.readNote({ ...context, noteId: made.noteId });
		const update = codec.changeNote(read.state, { markdown: '- [ ] Sign in\n- [ ] Open a note again\n- [ ] Share it\n- [x] Already done', mode: 'replace' });
		await notes.updateNote({ ...context, noteId: made.noteId, body: { update } });
		const rows = world.readDoc(docId).getArray('checklist').toArray().map((row) => ({ id: row.get('id'), text: row.get('text'), completed: row.get('completed') }));
		assert.deepEqual(rows.map((row) => row.text), ['Sign in', 'Open a note again', 'Share it', 'Already done']);
		assert.equal(rows[0].id, firstId, 'an unchanged row is the same row');
		assert.equal(rows[0].completed, true, 'their tick survives');
		assert.equal(rows[3].completed, true);

		const again = await notes.readNote({ ...context, noteId: made.noteId });
		await notes.updateNote({ ...context, noteId: made.noteId, body: { update: codec.changeNote(again.state, { markdown: '- [ ] Log out', mode: 'append' }) } });
		assert.equal(world.readDoc(docId).getArray('checklist').length, 5);
	});

	it('refuses a change that touches anything but the title, text or checklist', async () => {
		const { context, world, workspace } = await setUp();
		const made = await notes.createNote({ ...context, body: { state: codec.newNoteState('text', 'Mine', 'words') } });
		const docId = `${workspace.id}:${made.noteId}`;
		const tamper = (change) => {
			const doc = new Y.Doc({ gc: false });
			Y.applyUpdate(doc, new Uint8Array(world.documents.get(docId).state));
			const before = Y.encodeStateVector(doc);
			change(doc);
			return b64(Y.encodeStateAsUpdate(doc, before));
		};
		for (const [what, change] of [
			['trash it', (doc) => doc.getMap('metadata').set('trashed', true)],
			['label it', (doc) => doc.getMap('metadata').set('labelIds', ['x'])],
			['attach a drawing', (doc) => doc.getArray('drawingIds').push(['d'])],
			['take the authorship', (doc) => doc.getMap('metadata').set('createdByUserId', 'x')],
			['only remove something', (doc) => doc.getMap('metadata').delete('type')],
			['sneak in with a text edit', (doc) => { doc.getText('title').insert(0, 'ok '); doc.getMap('metadata').set('archived', true); }],
		]) {
			await refused(notes.updateNote({ ...context, noteId: made.noteId, body: { update: tamper(change) } }), 'NOT_ALLOWED', what);
		}
		const meta = world.readDoc(docId).getMap('metadata');
		assert.equal(meta.get('trashed'), false);
		assert.equal(meta.get('archived'), false);
		assert.equal(world.readDoc(docId).getText('title').toString(), 'Mine', 'nothing of a refused change lands');
	});

	it('refuses an update that starts on clocks the note already has', async () => {
		// Found in review: Yjs keeps only the new tail of such a struct and files it next to that
		// client's last item, here `trashed`, while the struct's first clock points at a title letter.
		const { context, world, workspace } = await setUp();
		const BIG = 4000000000;
		const made = new Y.Doc({ gc: false });
		made.clientID = BIG;
		made.getMap('metadata').set('type', 'text');
		made.getText('title').insert(0, 'x');
		made.getMap('metadata').set('trashed', false);
		const note = await notes.createNote({ ...context, body: { state: b64(Y.encodeStateAsUpdate(made)) } });
		const encoder = encoding.createEncoder();
		encoding.writeVarUint(encoder, 1);
		encoding.writeVarUint(encoder, 1);
		encoding.writeVarUint(encoder, BIG);
		encoding.writeVarUint(encoder, 1);
		encoding.writeUint8(encoder, 8);
		encoding.writeVarUint(encoder, 1);
		encoding.writeVarString(encoder, 'title');
		encoding.writeVarUint(encoder, 3);
		encoding.writeAny(encoder, 'a');
		encoding.writeAny(encoder, 'b');
		encoding.writeAny(encoder, true);
		encoding.writeVarUint(encoder, 0);
		await refused(notes.updateNote({ ...context, noteId: note.noteId, body: { update: b64(encoding.toUint8Array(encoder)) } }), 'BAD_UPDATE');
		assert.equal(world.readDoc(`${workspace.id}:${note.noteId}`).getMap('metadata').get('trashed'), false);
	});

	it('refuses an update written as somebody else who has the note open', async () => {
		// Found in review: a @mention written under the owner's client would be credited to the owner,
		// and an owner's mention sends an invitation.
		const { context, world, workspace } = await setUp();
		const made = await notes.createNote({ ...context, body: { state: codec.newNoteState('checklist', 'Tests', '- [ ] one') } });
		const docId = `${workspace.id}:${made.noteId}`;
		const owner = world.readDoc(docId);
		owner.getArray('checklist').get(0).set('completed', true);
		world.saveDoc(docId, owner);
		const read = await notes.readNote({ ...context, noteId: made.noteId });
		const asOwner = new Y.Doc({ gc: false });
		Y.applyUpdate(asOwner, Buffer.from(read.state, 'base64'));
		asOwner.clientID = owner.clientID;
		const before = Y.encodeStateVector(asOwner);
		asOwner.getText('title').insert(0, 'Owner says: ');
		await refused(notes.updateNote({ ...context, noteId: made.noteId, body: { update: b64(Y.encodeStateAsUpdate(asOwner, before)) } }), 'BAD_UPDATE');
		// The same change as a client of its own goes through.
		await notes.updateNote({ ...context, noteId: made.noteId, body: { update: codec.changeNote(read.state, { title: 'Owner says: Tests', mode: 'replace' }) } });
		assert.equal(world.readDoc(docId).getText('title').toString(), 'Owner says: Tests');
	});

	it('takes the same update again when the room already has it (the room writer starting over)', async () => {
		const { context, world, workspace } = await setUp();
		const made = await notes.createNote({ ...context, body: { state: codec.newNoteState('text', 'Mine', 'words') } });
		const docId = `${workspace.id}:${made.noteId}`;
		const read = await notes.readNote({ ...context, noteId: made.noteId });
		const update = codec.changeNote(read.state, { markdown: 'new words', mode: 'replace' });
		const live = world.readDoc(docId);
		Y.applyUpdate(live, Buffer.from(update, 'base64'));
		world.live.set(docId, live);
		await notes.updateNote({ ...context, noteId: made.noteId, body: { update } });
		assert.match(world.readDoc(docId).getText('content').toString(), /new words/);
	});

	it('reads anybody\'s notes but changes only its own', async () => {
		const { context, world, workspace } = await setUp();
		world.addNote(workspace.id, 'bug-report', (doc) => codec.initTextNoteDoc(doc, 'Crash on share', 'Steps...'));
		const read = await notes.readNote({ ...context, noteId: 'bug-report' });
		assert.equal(read.mine, false);
		const update = codec.changeNote(read.state, { markdown: 'gone', mode: 'replace' });
		await refused(notes.updateNote({ ...context, noteId: 'bug-report', body: { update } }), 'NOT_YOUR_NOTE');
		assert.match(world.readDoc(`${workspace.id}:bug-report`).getText('content').toString(), /Steps/);
	});

	it('says to read again when an update builds on a copy the server never had', async () => {
		const { context } = await setUp();
		const made = await notes.createNote({ ...context, body: { state: codec.newNoteState('text', 'Mine', 'words') } });
		const read = await notes.readNote({ ...context, noteId: made.noteId });
		// Two edits made on the script's side; only the second one is sent.
		const local = new Y.Doc({ gc: false });
		Y.applyUpdate(local, Buffer.from(read.state, 'base64'));
		local.getText('title').insert(0, 'A ');
		const middle = Y.encodeStateVector(local);
		local.getText('title').insert(0, 'B ');
		await refused(notes.updateNote({ ...context, noteId: made.noteId, body: { update: b64(Y.encodeStateAsUpdate(local, middle)) } }), 'NOTE_CHANGED');
	});

	it('lists the workspace\'s own notes, out of the trash, and nothing shared in from elsewhere', async () => {
		const { context, world, workspace } = await setUp();
		world.addNote(workspace.id, 'kept', (doc) => codec.initTextNoteDoc(doc, 'Kept', 'x'));
		world.addNote(workspace.id, 'binned', (doc) => {
			codec.initTextNoteDoc(doc, 'Binned', 'x');
			doc.getMap('metadata').set('trashed', true);
		});
		const registryId = `${workspace.id}:__notes_registry__`;
		const registry = world.readDoc(registryId);
		registry.getArray('noteOrder').push(['shared-placement:abc']);
		world.saveDoc(registryId, registry);
		world.images.set('i1', { id: 'i1', docId: `${workspace.id}:kept`, deletedAt: null });
		const { notes: listed } = await notes.listNotes(context);
		assert.deepEqual(listed.map((note) => note.noteId), ['kept']);
		assert.equal(listed[0].imageCount, 1);
		await refused(notes.readNote({ ...context, noteId: 'binned' }), 'NOTE_NOT_FOUND');
		// A note id can't reach out of the workspace.
		await refused(notes.readNote({ ...context, noteId: `${workspace.id}:kept` }), 'NOTE_NOT_FOUND');
		await refused(notes.readNote({ ...context, noteId: '../kept' }), 'NOTE_NOT_FOUND');
	});

	it('gives out only this workspace\'s photos', async () => {
		const { context, world, workspace } = await setUp();
		const ours = '11111111-1111-4111-8111-111111111111';
		const theirs = '22222222-2222-4222-8222-222222222222';
		const svg = '33333333-3333-4333-8333-333333333333';
		world.images.set(ours, { id: ours, docId: `${workspace.id}:n`, originalPath: 'a.jpg', mimeType: 'image/jpeg', deletedAt: null });
		world.images.set(theirs, { id: theirs, docId: 'other-workspace:n', originalPath: 'b.jpg', mimeType: 'image/jpeg', deletedAt: null });
		world.images.set(svg, { id: svg, docId: `${workspace.id}:n`, originalPath: 'c.svg', mimeType: 'image/svg+xml', deletedAt: null });
		const page = '55555555-5555-4555-8555-555555555555';
		world.images.set(page, { id: page, docId: `${workspace.id}:n`, originalPath: 'd.html', mimeType: 'text/html', deletedAt: null });
		assert.equal(await notes.findImage({ ...context, imageId: page }), null);
		assert.equal((await notes.findImage({ ...context, imageId: ours })).relativePath, 'a.jpg');
		assert.equal(await notes.findImage({ ...context, imageId: theirs }), null);
		assert.equal(await notes.findImage({ ...context, imageId: svg }), null);
		assert.equal(await notes.findImage({ ...context, imageId: 'not-a-uuid' }), null);
	});
});

// ── The routes ──────────────────────────────────────────────────────────────

function request(router, { method = 'GET', url, headers = {}, body, auth = null }) {
	return new Promise((resolve) => {
		const req = new EventEmitter();
		Object.assign(req, { method, url, headers, auth, socket: { remoteAddress: '203.0.113.9' } });
		const chunks = [];
		const res = {
			statusCode: 200,
			headersSent: false,
			headers: {},
			setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
			writeHead(status, extra = {}) {
				this.statusCode = status;
				for (const [name, value] of Object.entries(extra)) this.setHeader(name, value);
				this.headersSent = true;
			},
			write(chunk) { chunks.push(Buffer.from(chunk)); return true; },
			end(chunk) {
				if (chunk) chunks.push(Buffer.from(chunk));
				const text = Buffer.concat(chunks).toString('utf8');
				let json = null;
				try { json = JSON.parse(text); } catch { /* a file */ }
				resolve({ status: this.statusCode, headers: this.headers, json, bytes: Buffer.concat(chunks) });
			},
			on() { return this; },
			once() { return this; },
			emit() { return true; },
			removeListener() { return this; },
		};
		const handled = router(req, res);
		if (!handled) resolve(null);
		process.nextTick(() => {
			if (body !== undefined) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
			req.emit('end');
		});
	});
}

describe('access key routes', () => {
	async function routed() {
		const setup = await setUp();
		const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-keys-'));
		const router = createAccessKeyRouter({ prisma: setup.world.prisma, persistence: setup.world.persistence, uploadDir, subscribeSessionsEnded: () => undefined });
		return { ...setup, router, uploadDir, bearer: { authorization: `Bearer ${setup.made.key}` } };
	}

	it('key routes want the key, and a signed-in cookie is not one', async () => {
		const { router, user, bearer } = await routed();
		const cookieOnly = await request(router, { url: '/api/key/notes', auth: { userId: user.id } });
		assert.equal(cookieOnly.status, 401);
		assert.equal(cookieOnly.json.code, 'KEY_MISSING');
		const withKey = await request(router, { url: '/api/key/notes', headers: bearer });
		assert.equal(withKey.status, 200);
		assert.equal(withKey.headers['cache-control'], 'no-store');
		assert.deepEqual(withKey.json.notes, []);
	});

	it('managing keys wants the sign-in, and a key is not one', async () => {
		const { router, user, bearer } = await routed();
		const keyOnly = await request(router, { url: '/api/access-keys', headers: bearer });
		assert.equal(keyOnly.status, 401);
		const signedIn = await request(router, { url: '/api/access-keys', auth: { userId: user.id } });
		assert.equal(signedIn.status, 200);
		assert.equal(signedIn.json.keys.length, 1);
		assert.ok(!JSON.stringify(signedIn.json).includes('keyHash'), 'the hash is never sent');
	});

	it('makes and switches off keys from Preferences', async () => {
		const { router, user, workspace } = await routed();
		const made = await request(router, { method: 'POST', url: '/api/access-keys', auth: { userId: user.id }, headers: SAME_SITE, body: { name: 'Laptop', workspaceId: workspace.id, password: PASSWORD } });
		assert.equal(made.status, 201);
		assert.match(made.json.key, /^fnk_/);
		const off = await request(router, { method: 'POST', url: `/api/access-keys/${made.json.accessKey.id}/revoke`, auth: { userId: user.id }, headers: SAME_SITE });
		assert.equal(off.json.accessKey.status, 'revoked');
		const refusedNow = await request(router, { url: '/api/key/notes', headers: { authorization: `Bearer ${made.json.key}` } });
		assert.equal(refusedNow.json.code, 'KEY_REVOKED');
	});

	it('turns away a change to keys from another site, but not a program with a key', async () => {
		const { router, user, workspace, bearer } = await routed();
		const body = { name: 'x', workspaceId: workspace.id, password: PASSWORD };
		const noOrigin = await request(router, { method: 'POST', url: '/api/access-keys', auth: { userId: user.id }, body });
		assert.equal(noOrigin.status, 403);
		const elsewhere = await request(router, { method: 'POST', url: '/api/access-keys', auth: { userId: user.id }, headers: { host: 'notes.test', origin: 'https://evil.test' }, body });
		assert.equal(elsewhere.status, 403);
		const program = await request(router, { method: 'POST', url: '/api/key/notes', headers: bearer, body: { state: codec.newNoteState('text', 'From a program', 'hi') } });
		assert.equal(program.status, 201);
	});

	it('limits password tries when making a key', async () => {
		const { router, user, workspace } = await routed();
		let last;
		for (let attempt = 0; attempt < 11; attempt += 1) {
			last = await request(router, { method: 'POST', url: '/api/access-keys', auth: { userId: user.id }, headers: SAME_SITE, body: { name: 'x', workspaceId: workspace.id, password: 'guess' } });
		}
		assert.equal(last.status, 429);
	});

	it('limits wrong keys from one place, without counting the right ones', async () => {
		const { router, bearer } = await routed();
		for (let attempt = 0; attempt < 40; attempt += 1) await request(router, { url: '/api/key/notes', headers: bearer });
		let last;
		for (let attempt = 0; attempt < 31; attempt += 1) {
			last = await request(router, { url: '/api/key/notes', headers: { authorization: `Bearer fnk_${'B'.repeat(43)}` } });
		}
		assert.equal(last.status, 429);
	});

	it('makes, reads and sends photos through the routes', async () => {
		const { router, bearer, world, workspace, uploadDir } = await routed();
		const made = await request(router, { method: 'POST', url: '/api/key/notes', headers: bearer, body: { state: codec.newNoteState('checklist', 'Route test', '- [ ] a') } });
		assert.equal(made.status, 201);
		const imageId = '44444444-4444-4444-8444-444444444444';
		fs.writeFileSync(path.join(uploadDir, 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
		world.images.set(imageId, { id: imageId, docId: `${workspace.id}:${made.json.noteId}`, originalPath: 'photo.jpg', mimeType: 'image/jpeg', fileName: 'p.jpg', byteSize: 3, ocrText: 'EXIT', createdAt: new Date(), deletedAt: null });
		const read = await request(router, { url: `/api/key/notes/${made.json.noteId}`, headers: bearer });
		assert.equal(read.json.images[0].ocrText, 'EXIT');
		const photo = await request(router, { url: `/api/key/images/${imageId}`, headers: bearer });
		assert.equal(photo.status, 200);
		assert.equal(photo.headers['content-type'], 'image/jpeg');
		assert.equal(photo.headers['x-content-type-options'], 'nosniff');
		assert.deepEqual([...photo.bytes], [0xff, 0xd8, 0xff]);
		const badBody = await request(router, { method: 'POST', url: '/api/key/notes', headers: bearer, body: 'not json' });
		assert.equal(badBody.status, 400);
	});

	it('leaves other addresses alone', async () => {
		const { router } = await routed();
		assert.equal(await request(router, { url: '/api/notes' }), null);
		assert.equal(await request(router, { url: '/api/keys' }), null);
	});
});
