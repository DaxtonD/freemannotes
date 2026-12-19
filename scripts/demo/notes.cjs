'use strict';

// Plans every demo note up front (ids, authors, where each one lives), then writes it into its room.

const crypto = require('node:crypto');
const Y = require('yjs');
const { richDoc, checklistRows } = require('./writing.cjs');
const { daysAgo, reminderTime } = require('./dates.cjs');

/** Gives every note an id and a room. Notes link to each other by key, so ids have to come first. */
function planNotes(groups, workspaceIds, clients) {
	const plan = new Map();
	for (const group of groups) {
		const workspaceId = group.personal ? clients[group.personal].personalWorkspaceId : workspaceIds[group.workspace];
		for (const spec of group.notes) {
			if (plan.has(spec.key)) throw new Error(`Two demo notes are both called "${spec.key}"`);
			const noteId = crypto.randomUUID();
			plan.set(spec.key, {
				...spec,
				noteId,
				workspaceId,
				docId: `${workspaceId}:${noteId}`,
				author: clients[group.personal ?? spec.by],
				type: spec.items ? 'checklist' : 'text',
				share: spec.share ?? {},
				/** person key -> the alias a shared note has on that person's own grid */
				aliases: {},
			});
		}
	}
	return plan;
}

function referencesFor(plan, clients) {
	return {
		person(key) {
			const client = clients[key];
			if (!client) throw new Error(`Nobody in the demo is called "${key}"`);
			return { type: 'user', id: client.id, label: client.name, avatarUrl: client.avatarUrl, noteType: null };
		},
		note(key) {
			const note = plan.get(key);
			if (!note) throw new Error(`There is no demo note called "${key}"`);
			return { type: 'note', id: note.noteId, label: note.title, noteType: note.type, avatarUrl: null };
		},
	};
}

/** Labels and collections of one workspace. Answers with name -> id for both. */
async function writeOrganizers(app, group, workspaceId, owner) {
	const labels = {};
	const collections = {};
	if (group.labels) {
		await owner.visitRoom(`${workspaceId}:__labels_registry__`, new Y.Doc(), (doc) => {
			for (const [name, color] of Object.entries(group.labels)) labels[name] = app.createLabel(doc, { name, color }).id;
		});
	}
	if (group.collections) {
		await owner.visitRoom(`${workspaceId}:__collections_registry__`, new Y.Doc(), (doc) => {
			for (const path of group.collections) {
				const cut = path.lastIndexOf('/');
				const parentId = cut < 0 ? null : collections[path.slice(0, cut)];
				if (parentId === undefined) throw new Error(`Collection "${path}" is listed before its parent`);
				collections[path] = app.createCollection(doc, { name: path.slice(cut + 1), parentId }).id;
			}
		});
	}
	return { labels, collections };
}

/** Builds the note the way the app does, then gives it its history: dates, labels, trash and so on. */
function buildNote(app, doc, note, { refs, organizers, empty }) {
	const updated = daysAgo(note.updated);
	if (note.type === 'checklist') {
		const rows = empty ? [] : checklistRows(note.items, refs, (json) => app.getPlainTextFromRichJson(json, 'minimal'), updated);
		app.initChecklistNoteDoc(doc, note.title, rows);
	} else {
		const json = richDoc(empty ? '' : note.body, refs);
		const content = json.content.length > 0 ? json : { type: 'doc', content: [{ type: 'paragraph' }] };
		app.initTextNoteDoc(doc, note.title, app.getPlainTextFromRichJson(content, 'full'), content);
	}
	app.setNoteCreatedBy(doc, note.author.id);
	if (note.archived) app.setNoteArchived(doc, true);
	if (note.trashed) app.setNoteTrashed(doc, true, undefined, note.author.id);
	doc.transact(() => {
		const metadata = doc.getMap('metadata');
		const find = (kind, name) => {
			const id = organizers[kind][name];
			if (!id) throw new Error(`"${note.title}" uses ${kind} "${name}", which its workspace doesn't have`);
			return id;
		};
		metadata.set('createdAt', daysAgo(note.created));
		metadata.set('updatedAt', updated);
		metadata.set('lastAccessedAt', new Date(daysAgo(note.opened ?? note.updated)).toISOString());
		metadata.set('labelIds', (note.labels ?? []).map((name) => find('labels', name)));
		if (note.collection) metadata.set('collectionId', find('collections', note.collection));
		if (note.banner) metadata.set('bannerFile', note.banner);
		if (note.reminder) metadata.set('reminderAt', reminderTime(note.reminder));
		if (note.archived) metadata.set('archivedAt', new Date(daysAgo(note.archived)).toISOString());
		if (note.trashed) metadata.set('trashedAt', new Date(daysAgo(note.trashed)).toISOString());
	});
}

async function invite(note, client, role) {
	const { invitation } = await note.author.request('POST', '/api/note-shares/invitations', {
		docId: note.docId,
		identifier: client.email,
		role: role ?? 'EDITOR',
	});
	return invitation.id;
}

/**
 * Writes one note and shares it.
 *
 * A note that gets shared goes in empty first, is accepted, and is only then written. Mentioning
 * somebody who can't see the note yet makes the app invent a second invitation for them, which is
 * right in real life and would be noise here.
 */
async function writeNote(app, note, context) {
	const { clients } = context;
	const doc = new Y.Doc();
	const shares = Object.entries(note.share);
	const answered = shares.filter(([, share]) => !share.pending);
	const unanswered = shares.filter(([, share]) => share.pending);

	if (answered.length > 0) {
		buildNote(app, doc, note, { ...context, empty: true });
		await note.author.visitRoom(note.docId, doc);
		await context.waitForSaved(note.docId);
		for (const [key, share] of answered) {
			const id = await invite(note, clients[key], share.role);
			if (share.declined) {
				await clients[key].request('POST', `/api/note-shares/invitations/${id}/decline`);
				continue;
			}
			const { placement } = await clients[key].request('POST', `/api/note-shares/invitations/${id}/accept`, {
				target: share.folder === undefined ? 'personal' : 'shared',
				folderName: share.folder ?? '',
			});
			note.aliases[key] = placement.aliasId;
		}
	}

	buildNote(app, doc, note, { ...context, empty: false });
	await note.author.visitRoom(note.docId, doc);
	if (unanswered.length > 0) {
		await context.waitForSaved(note.docId);
		for (const [key, share] of unanswered) await invite(note, clients[key], share.role);
	}
	doc.destroy();
}

/** Puts the workspace's notes on its grid, first in the file at the top left. */
async function writeRegistry(workspaceId, owner, notes) {
	const listed = notes.filter((note) => note.workspaceId === workspaceId);
	await owner.visitRoom(`${workspaceId}:__notes_registry__`, new Y.Doc(), (doc) => {
		const list = doc.getArray('notesList');
		const order = doc.getArray('noteOrder');
		doc.transact(() => {
			// What's already there is the welcome note every new account gets.
			list.delete(0, list.length);
			order.delete(0, order.length);
			list.push(listed.map((note) => {
				const entry = new Y.Map();
				entry.set('id', note.noteId);
				entry.set('title', note.title);
				return entry;
			}));
			order.push(listed.map((note) => note.noteId));
		});
	});
}

module.exports = { planNotes, referencesFor, writeOrganizers, buildNote, writeNote, writeRegistry };
