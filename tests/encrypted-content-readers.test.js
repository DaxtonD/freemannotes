'use strict';

// Every server file that reads or writes what's INSIDE a note.
//
// Encrypted workspaces are on the way: notes the server stores but can't read. Each file below does
// something with a note's content that can't work on a note like that, and a few of them would do
// damage rather than just stop. Decoding ciphertext as Yjs throws or hands back an empty document,
// and a caller that treats "couldn't read it" as "it's empty" can conclude, say, that every note in
// the workspace is an orphan nobody needs.
//
// Between September and December 2026 the number of these files doubled and nobody was counting.
// This test counts. A new file that starts touching note content fails the suite until somebody adds
// it to READS_NOTE_CONTENT, saying what it does and what it has to do in an encrypted workspace. A
// file that stops touching note content fails too, so the list can't quietly rot.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// What "touches note content" looks like in source. Deliberately blunt: a false alarm costs one line
// in the list below, a miss costs a note.
const RULES = [
	{ name: 'loads yjs', pattern: /require\(\s*['"]yjs['"]\s*\)/ },
	{ name: 'decodes stored notes (noteSnapshot)', pattern: /require\(\s*['"]\.\/(?:server\/)?noteSnapshot['"]\s*\)/ },
	{ name: 'writes into rooms (roomWriter)', pattern: /require\(\s*['"]\.\/(?:server\/)?roomWriter['"]\s*\)/ },
	{ name: "uses y-websocket's live documents", pattern: /y-websocket\/bin\/utils/ },
	// .getMap('metadata'), .getText('title')... A named Yjs type. pdf-parse's parser.getText() takes
	// no argument, so it doesn't count.
	{ name: 'reads a named Yjs type', pattern: /\.get(?:Map|Text|XmlFragment|Array)\(\s*['"A-Z_]/ },
	{ name: "selects a note's stored state", pattern: /\bstate:\s*true\b/ },
	{ name: "asks the persistence adapter for a room's state", pattern: /\b(?:readLiveDocState|applyExternalUpdate|writeDocToCache)\(/ },
];

// file -> [what it does with note content, what it must do in an encrypted workspace]
const READS_NOTE_CONTENT = {
	'server.js': ['the Yjs WebSocket rooms: loads, syncs and persists every room', 'encrypted rooms go to their own relay and never reach getYDoc or setupRoleAwareWSConnection'],
	'server/YjsPersistenceAdapter.js': ['stores rooms in PostgreSQL and Redis, pulls @mentions out of notes, credits each Yjs client to a person', 'never binds an encrypted room; mentions arrive from the device through an API'],
	'server/accessKeyNotes.js': ['reads and changes notes for access keys', 'refused: no access keys for encrypted workspaces'],
	'server/accessKeyRouter.js': ['writes notes made with an access key', 'refused: no access keys for encrypted workspaces'],
	'server/adminRouter.js': ["counts notes for the admin's usage table", 'row counts and bytes only'],
	'server/apiRouter.js': ['note digest, orphan audit, trash, cross-workspace move, drawing migration, debug JSON, access check', 'each one refused or replaced, the orphan audit first: it would list every note as an orphan'],
	'server/attachedDrawingAccess.js': ['checks a drawing is attached to a note the person can reach, by reading the note', 'reads a plain parent-to-drawing link table instead'],
	'server/auditAttachedDrawingGrants.js': ['admin script: checks drawing grants against the notes', 'the same link table'],
	'server/importRouter.js': ['writes imported notes', 'refused: no import into encrypted workspaces yet'],
	'server/noteChangeEvents.js': ['tells collaborators a note changed, ignoring housekeeping edits', 'a content-or-housekeeping bit set by the device that wrote it'],
	'server/noteMediaRouter.js': ['search, link-preview housekeeping, collection and label names', 'search runs on the device; the device says which previews to drop'],
	'server/noteShareRouter.js': ['note titles for invitations, emails and the inbox; creates empty drawing rooms', '"a note in <workspace>"; never writes a plaintext room'],
	'server/noteSnapshot.js': ['turns a stored note into title, text, checklist and metadata', 'never called on an encrypted note'],
	'server/noteStates.js': ['sends stored notes to a device in bulk', 'sends the encrypted checkpoint and log instead'],
	'server/noteTrashRecords.js': ["watches a live room's trashed flag to record when a note went into the trash, and who put it there", 'never sees an encrypted room (they never reach /yjs); the device reports trash and restore through an API'],
	'server/pushService.js': ['reminder titles and previews; skips reminders on trashed notes', 'an encrypted or content-free reminder; trash from the server-stamped date'],
	'server/crossedListRepair.js': ['at startup, takes out of a note list the entries that belong to another workspace, reading only note ids', 'skips a list it cannot read as plain Yjs; encrypted lists are never stored that way'],
	'server/registryCrossover.js': ["applies a device's update to a workspace list after checking, by Yjs client numbers only, that it holds no other list's entries", 'never sees an encrypted list (they never reach /yjs); the device keeps its encrypted lists apart itself'],
	'server/roomWriter.js': ['applies a change the server built to a room', 'refused'],
	'server/searchAttachmentMatches.js': ['matches attachment names and recognised text in search', 'off: search runs on the device'],
	'server/seedWelcomeNote.js': ['writes the welcome note', 'nothing: it only ever goes into Personal, which can never be encrypted'],
	'server/shareRouter.js': ['note titles for share links', 'refused: no share links into encrypted workspaces yet'],
	'server/trashCleanup.js': ['finds notes past their time in the trash and deletes them', 'uses the trashed date the server stamped'],
	'server/workspaceExport.js': ["sends notes and the workspace's order, labels and collections for export", "the device exports from its own copies"],
	'server/workspaceImport.js': ['writes imported notes, labels and collections', 'refused: no import into encrypted workspaces yet'],
};

function listServerFiles() {
	const found = ['server.js'];
	const walk = (dir) => {
		for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
			const rel = `${dir}/${entry.name}`;
			if (entry.isDirectory()) {
				if (entry.name !== 'node_modules') walk(rel);
			} else if (/\.(?:c|m)?js$/.test(entry.name)) {
				found.push(rel);
			}
		}
	};
	walk('server');
	return found;
}

function rulesHitBy(file) {
	const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
	return RULES.filter((rule) => rule.pattern.test(source)).map((rule) => rule.name);
}

test('every server file that touches note content is on the list', () => {
	const unlisted = listServerFiles()
		.filter((file) => !(file in READS_NOTE_CONTENT))
		.map((file) => ({ file, because: rulesHitBy(file) }))
		.filter((entry) => entry.because.length > 0);
	assert.deepEqual(
		unlisted,
		[],
		'A server file has started touching note content. Add it to READS_NOTE_CONTENT, saying what it '
			+ 'does and what it must do in an encrypted workspace, where the server cannot read notes.',
	);
});

test('every file on the list still touches note content', () => {
	const stale = Object.keys(READS_NOTE_CONTENT).filter((file) => {
		if (!fs.existsSync(path.join(ROOT, file))) return true;
		return rulesHitBy(file).length === 0;
	});
	assert.deepEqual(stale, [], 'These files no longer touch note content (or are gone): take them off the list.');
});

test('every entry says what the file does and what it must do when the server cannot read notes', () => {
	for (const [file, entry] of Object.entries(READS_NOTE_CONTENT)) {
		assert.ok(Array.isArray(entry) && entry.length === 2, file);
		assert.ok(entry.every((text) => typeof text === 'string' && text.trim().length > 0), file);
	}
});
