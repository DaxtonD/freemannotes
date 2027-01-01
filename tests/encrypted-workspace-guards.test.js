'use strict';

// Every server path that would read or write an encrypted workspace's notes as plaintext refuses
// (encrypted-workspaces-plan.md section 1a, server/encryptedWorkspaces.js). The fake database below
// throws on any document read or write a guarded path shouldn't reach, so these fail if a guard is
// missing OR comes too late, after the damage.
//
// Run individually:  node --test tests/encrypted-workspace-guards.test.js

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const encrypted = require('../server/encryptedWorkspaces');
const { createRoomWriter } = require('../server/roomWriter');
const { YjsPersistenceAdapter } = require('../server/YjsPersistenceAdapter');
const { createTrashCleanup } = require('../server/trashCleanup');
const { createApiRouter } = require('../server/apiRouter');
const { createImportRouter } = require('../server/importRouter');

const USER = randomUUID();
const WS_ENCRYPTED = randomUUID();
const WS_PLAIN = randomUUID();

function makePrisma() {
	const calls = [];
	const workspaces = new Map([
		[WS_ENCRYPTED, { id: WS_ENCRYPTED, encrypted: true, systemKind: null, deletedAt: null }],
		[WS_PLAIN, { id: WS_PLAIN, encrypted: false, systemKind: null, deletedAt: null }],
	]);
	const refuse = (name) => async () => {
		calls.push(`document.${name}`);
		throw new Error(`document.${name} must not be reached for an encrypted workspace`);
	};
	return {
		calls,
		workspace: {
			findUnique: async ({ where }) => {
				calls.push('workspace.findUnique');
				const row = workspaces.get(where.id);
				return row ? { encrypted: row.encrypted } : null;
			},
			findFirst: async ({ where }) => workspaces.get(where.id) ?? null,
		},
		workspaceMember: {
			findFirst: async ({ where }) => (where.userId === USER && workspaces.has(where.workspaceId) ? { role: 'OWNER' } : null),
		},
		document: {
			// The move route reads the source row before it knows the workspaces; that read is harmless.
			findUnique: async () => {
				calls.push('document.findUnique');
				return { id: randomUUID(), state: Buffer.alloc(0), stateVector: Buffer.alloc(0) };
			},
			findFirst: refuse('findFirst'),
			findMany: refuse('findMany'),
			create: refuse('create'),
			update: refuse('update'),
			updateMany: refuse('updateMany'),
			upsert: refuse('upsert'),
			delete: refuse('delete'),
			deleteMany: refuse('deleteMany'),
		},
	};
}

/** Runs one request through a router and resolves with what it answered. */
function request(handle, { method = 'GET', url, body, auth = { userId: USER, workspaceId: WS_ENCRYPTED } }) {
	return new Promise((resolve, reject) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
		Object.assign(req, { method, url, headers: { host: 'localhost' }, auth });
		const res = {
			headersSent: false,
			statusCode: 200,
			setHeader() {},
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(data) {
				resolve({ status: this.statusCode, body: data ? JSON.parse(String(data)) : null });
			},
		};
		if (!handle(req, res)) reject(new Error(`no route for ${method} ${url}`));
	});
}

function assertRefused(answer) {
	assert.equal(answer.status, 409);
	assert.equal(answer.body.code, 'WORKSPACE_ENCRYPTED');
	assert.match(answer.body.error, /^This workspace is end-to-end encrypted, so the server can't /);
}

beforeEach(() => encrypted.forgetEncryptedWorkspaces());

describe('which workspaces are encrypted', () => {
	it('reads a room\'s workspace from its name, and nothing from anything else', () => {
		assert.equal(encrypted.roomWorkspaceId(`${WS_ENCRYPTED}:note-1`), WS_ENCRYPTED);
		assert.equal(encrypted.roomWorkspaceId(`${WS_ENCRYPTED}:__notes_registry__`), WS_ENCRYPTED);
		assert.equal(encrypted.roomWorkspaceId('markup:abc'), null);
		assert.equal(encrypted.roomWorkspaceId('note-1'), null);
		assert.equal(encrypted.roomWorkspaceId(''), null);
	});

	it('asks the database once per workspace, and never for a workspace that doesn\'t exist yet', async () => {
		const prisma = makePrisma();
		assert.equal(await encrypted.isWorkspaceEncrypted(prisma, WS_ENCRYPTED), true);
		assert.equal(await encrypted.isWorkspaceEncrypted(prisma, WS_ENCRYPTED), true);
		assert.equal(await encrypted.isWorkspaceEncrypted(prisma, WS_PLAIN), false);
		assert.equal(prisma.calls.filter((call) => call === 'workspace.findUnique').length, 2);
		const unknown = randomUUID();
		await encrypted.isWorkspaceEncrypted(prisma, unknown);
		await encrypted.isWorkspaceEncrypted(prisma, unknown);
		assert.equal(prisma.calls.filter((call) => call === 'workspace.findUnique').length, 4);
		assert.equal(await encrypted.isWorkspaceEncrypted(prisma, 'not-a-uuid'), false);
		assert.equal(prisma.calls.length, 4);
	});

	it('recognises a workspace however its id is spelled, so no spelling slips past (security review)', async () => {
		const { canonicalUuid } = require('../server/canonicalUuid');
		const upper = WS_ENCRYPTED.toUpperCase();
		const bare = WS_ENCRYPTED.replace(/-/g, '');
		for (const spelling of [WS_ENCRYPTED, upper, bare, `{${WS_ENCRYPTED}}`, `urn:uuid:${WS_ENCRYPTED}`, ` ${upper} `]) {
			assert.equal(canonicalUuid(spelling), WS_ENCRYPTED, spelling);
		}
		for (const notOne of ['', 'note-1', 'markup', `${bare}0`, 'g'.repeat(32)]) assert.equal(canonicalUuid(notOne), null, notOne);

		// The guards, given a spelling Prisma would happily match, refuse just the same.
		const prisma = makePrisma();
		assert.equal(await encrypted.isWorkspaceEncrypted(prisma, upper), true);
		assert.equal(await encrypted.isWorkspaceEncrypted(prisma, bare), true);
		assert.equal(encrypted.roomWorkspaceId(`${upper}:note-1`), WS_ENCRYPTED);
		await assert.rejects(encrypted.assertRoomNotEncrypted(prisma, `${bare}:note-1`, 'x'), encrypted.EncryptedWorkspaceError);
		// One database question for all the spellings: they're one workspace.
		assert.equal(prisma.calls.filter((call) => call === 'workspace.findUnique').length, 1);
	});

	it('refuses with a sentence the app can show as it is', async () => {
		await assert.rejects(encrypted.assertWorkspaceNotEncrypted(makePrisma(), WS_ENCRYPTED, 'do the thing'), (error) => {
			assert.ok(error instanceof encrypted.EncryptedWorkspaceError);
			assert.equal(error.status, 409);
			assert.equal(error.message, "This workspace is end-to-end encrypted, so the server can't do the thing.");
			return true;
		});
		await encrypted.assertWorkspaceNotEncrypted(makePrisma(), WS_PLAIN, 'do the thing');
	});
});

describe('server paths that would treat an encrypted note as plaintext', () => {
	it('the room writer (access keys, the importer) won\'t write into one', async () => {
		const prisma = makePrisma();
		const writer = createRoomWriter({ prisma, persistence: null });
		let ran = false;
		const change = () => { ran = true; };
		await assert.rejects(writer.changeRoom(`${WS_ENCRYPTED}:note-1`, WS_ENCRYPTED, change), encrypted.EncryptedWorkspaceError);
		// A plain-looking room id doesn't get round it when the workspace named is encrypted.
		await assert.rejects(writer.changeRoom(`${WS_PLAIN}:note-1`, WS_ENCRYPTED, change), encrypted.EncryptedWorkspaceError);
		assert.equal(ran, false);
		assert.ok(!prisma.calls.some((call) => call.startsWith('document.')));
	});

	it('the persistence adapter won\'t open one as a Yjs document, or save one', async () => {
		const prisma = makePrisma();
		const adapter = new YjsPersistenceAdapter(prisma, { debounceMs: 5 });
		const doc = new Y.Doc();
		doc.getText('title').insert(0, 'plaintext that must never be stored');
		await assert.rejects(adapter.bindState(`${WS_ENCRYPTED}:note-1`, doc), encrypted.EncryptedWorkspaceError);
		await adapter._persistDoc(`${WS_ENCRYPTED}:note-1`, doc);
		assert.ok(!prisma.calls.some((call) => call.startsWith('document.')));
	});

	it('the trash cleanup skips an encrypted workspace without reading its notes', async () => {
		const prisma = makePrisma();
		// It goes through every workspace now; this one is encrypted.
		prisma.workspace.findMany = async () => [{ id: WS_ENCRYPTED, systemKind: null }];
		const cleanup = createTrashCleanup({ prisma });
		try {
			assert.equal(await cleanup.runNow(), 0);
		} finally {
			cleanup.stop();
		}
		assert.ok(!prisma.calls.some((call) => call.startsWith('document.')));
	});

	it('the orphan audit refuses, both looking and deleting (it would call every note an orphan)', async () => {
		const prisma = makePrisma();
		const handle = createApiRouter({ prisma, adapter: {} });
		assertRefused(await request(handle, { url: `/api/maintenance/orphan-documents?workspaceId=${WS_ENCRYPTED}` }));
		assertRefused(await request(handle, {
			method: 'POST',
			url: '/api/maintenance/orphan-documents',
			body: { workspaceId: WS_ENCRYPTED, noteIds: ['note-1'] },
		}));
		assert.ok(!prisma.calls.some((call) => call.startsWith('document.')));
	});

	it('moving a note into or out of an encrypted workspace is refused', async () => {
		const handle = createApiRouter({ prisma: makePrisma(), adapter: {} });
		for (const [sourceWorkspaceId, targetWorkspaceId] of [[WS_PLAIN, WS_ENCRYPTED], [WS_ENCRYPTED, WS_PLAIN]]) {
			assertRefused(await request(handle, {
				method: 'POST',
				url: '/api/notes/note-1/move',
				body: { sourceWorkspaceId, targetWorkspaceId },
			}));
		}
	});

	it('emptying the trash, the note digest and the debug JSON refuse', async () => {
		const prisma = makePrisma();
		const handle = createApiRouter({ prisma, adapter: {} });
		assertRefused(await request(handle, { method: 'POST', url: '/api/trash/empty', body: {} }));
		assertRefused(await request(handle, { url: `/api/note-digest?workspaceId=${WS_ENCRYPTED}` }));
		assertRefused(await request(handle, { url: '/api/docs/note-1' }));
		assert.ok(!prisma.calls.some((call) => call.startsWith('document.')));
	});

	it('import and export refuse (the device exports its own copies)', async () => {
		const prisma = makePrisma();
		const handle = createImportRouter(prisma, null);
		assertRefused(await request(handle, {
			method: 'POST',
			url: '/api/import/prepare',
			body: { workspaceId: WS_ENCRYPTED, importId: randomUUID() },
		}));
		assertRefused(await request(handle, { url: `/api/workspaces/${WS_ENCRYPTED}/export/manifest` }));
		assert.ok(!prisma.calls.some((call) => call.startsWith('document.')));
	});

	it('photos, documents and link previews: every write to an encrypted note is refused (attack review)', async () => {
		const { ensureMediaAccess } = require('../server/noteMediaRouter');
		const prisma = makePrisma();
		const editor = async (_prisma, _session, docId) => ({ docId, accessRole: 'EDITOR', canManage: true });
		const session = { userId: USER };
		const inEncrypted = `${WS_ENCRYPTED}:${randomUUID()}`;
		const inPlain = `${WS_PLAIN}:${randomUUID()}`;
		const write = await ensureMediaAccess(prisma, session, inEncrypted, { requireEdit: true, resolve: editor });
		assert.equal(write.access, null);
		assert.equal(write.error.status, 409);
		assert.equal(write.error.body.code, 'WORKSPACE_ENCRYPTED');
		// However the workspace id is spelled.
		assert.equal((await ensureMediaAccess(prisma, session, inEncrypted.toUpperCase(), { requireEdit: true, resolve: editor })).error.status, 409);
		// An ordinary note, and reading (there is nothing to read), are untouched.
		assert.equal((await ensureMediaAccess(prisma, session, inPlain, { requireEdit: true, resolve: editor })).error, null);
		assert.equal((await ensureMediaAccess(prisma, session, inEncrypted, { resolve: editor })).error, null);
		// Someone who can't open the note learns nothing about it: 403, not 409.
		assert.equal((await ensureMediaAccess(prisma, session, inEncrypted, { requireEdit: true, resolve: async () => null })).error.status, 403);
	});

	it('exporting single notes refuses an encrypted one, but only after checking you may open it', async () => {
		const { buildExportNotes } = require('../server/workspaceExport');
		const session = { userId: USER, workspaceId: WS_ENCRYPTED };
		const room = `${WS_ENCRYPTED}:note-1`;
		const prisma = makePrisma();
		await assert.rejects(
			buildExportNotes({ prisma, persistence: null, session, docIds: [room], resolveAccess: async () => ({ docId: room }) }),
			encrypted.EncryptedWorkspaceError,
		);
		// A note you can't open tells you nothing, not even whether its workspace is encrypted.
		const stranger = makePrisma();
		assert.deepEqual(await buildExportNotes({ prisma: stranger, persistence: null, session, docIds: [room], resolveAccess: async () => null }), []);
		assert.ok(!stranger.calls.includes('workspace.findUnique'));
	});
});
