import type * as Y from 'yjs';
import type { NoteSearchResult } from '../../core/noteMediaApi';
import type { SharedNotePlacement } from '../../core/noteShareApi';
import type { ShareDestination, ShareDestinationType } from '../../core/shareDestinations';
import type { WorkspaceRenderSnapshot } from '../../core/workspaceRenderSnapshot';

// One shape for every row the "Save to" screen can show, wherever it came from: a search result, a
// recent destination, or a note in the current workspace. Picking any of them goes down the same
// path (useShareIntoNote), so they all carry what that path needs: the room, how to open it, and
// whether the user may write to it.

export type ShareTarget = {
	/** The note's Yjs room. Identity: rows are keyed by it, uploads are queued against it. */
	docId: string;
	/** What the grid opens it by (a shared note's alias, or its own id). */
	openNoteId: string;
	/** The workspace to be in to open it. */
	openWorkspaceId: string;
	title: string;
	/** Shown under an untitled note's empty title, so two of them can be told apart. */
	preview: string;
	type: ShareDestinationType;
	groupKind: 'workspace' | 'shared' | 'shared-workspace';
	folderName: string | null;
	archived: boolean;
	canEdit: boolean;
};

const asType = (value: unknown): ShareDestinationType => (value === 'checklist' || value === 'drawing' ? value : 'text');

const firstLine = (value: string): string => {
	for (const line of String(value || '').split('\n')) {
		const trimmed = line.trim();
		if (trimmed) return trimmed.slice(0, 120);
	}
	return '';
};

export function targetFromSearchResult(result: NoteSearchResult): ShareTarget | null {
	const openWorkspaceId = result.openWorkspaceId || result.group.workspaceId;
	const openNoteId = result.openNoteId || result.noteId;
	if (!result.docId || !openWorkspaceId || !openNoteId) return null;
	// The search fills an untitled note's title in with a word of its own; the snippet is better.
	return {
		docId: result.docId,
		openNoteId,
		openWorkspaceId,
		title: result.title === '(untitled)' || result.title === 'Untitled' ? '' : result.title,
		preview: firstLine(result.snippet),
		type: asType(result.type),
		groupKind: result.group.kind,
		folderName: result.folderName ?? null,
		archived: Boolean(result.archived),
		canEdit: result.canEdit !== false,
	};
}

/**
 * A recent destination as a row. Its write access is re-judged from what this device knows now (a
 * share's role in this workspace, or the user's role here), since it may have changed since.
 */
export function targetFromDestination(
	entry: ShareDestination,
	context: { workspaceId: string | null; workspaceCanEdit: boolean; sharedPlacements: readonly SharedNotePlacement[] },
): ShareTarget {
	let canEdit = true;
	if (entry.openWorkspaceId === context.workspaceId) {
		const placement = context.sharedPlacements.find((candidate) => candidate.aliasId === entry.openNoteId) ?? null;
		canEdit = placement ? placement.role !== 'VIEWER' : context.workspaceCanEdit;
	}
	return {
		docId: entry.docId,
		openNoteId: entry.openNoteId,
		openWorkspaceId: entry.openWorkspaceId,
		title: entry.title,
		preview: '',
		type: entry.type,
		groupKind: entry.groupKind,
		folderName: entry.folderName,
		archived: false,
		canEdit,
	};
}

type LiveDocReader = {
	hasDoc: (noteId: string) => boolean;
	getDoc: (noteId: string) => Y.Doc;
};

/**
 * The current workspace's notes, in the order the grid draws them, for the list under the search
 * field. Read once when the screen opens and never again while it's up, so nothing in it can move.
 *
 * From the grid's own render snapshot (titles and order for every note it last drew, without
 * loading a single document), with a loaded document's title preferred because it's newer. Notes
 * the grid hides (archived, trashed) are left out. The snapshot holds a few hundred notes at most;
 * anything older is a search away, and the screen says so.
 */
export function workspaceTargets(args: {
	snapshot: WorkspaceRenderSnapshot | null;
	workspaceId: string;
	workspaceCanEdit: boolean;
	sharedPlacements: readonly SharedNotePlacement[];
	docs: LiveDocReader;
}): ShareTarget[] {
	const { snapshot, workspaceId, workspaceCanEdit, sharedPlacements, docs } = args;
	if (!snapshot || snapshot.workspaceId !== workspaceId) return [];
	const placementByAlias = new Map(sharedPlacements.map((placement) => [placement.aliasId, placement] as const));
	const hidden = new Set([...snapshot.archivedIds, ...snapshot.trashedIds]);
	const out: ShareTarget[] = [];
	for (const note of snapshot.notes) {
		if (!note.id || hidden.has(note.id) || note.trashed || note.archived) continue;
		const placement = placementByAlias.get(note.id) ?? null;
		const isShared = note.id.startsWith('shared-placement:');
		// A shared note whose share hasn't been read yet has no room to write to. Leaving it out is
		// fine: the list is read once, and search will find it.
		const docId = isShared ? placement?.roomId || note.docId || '' : `${workspaceId}:${note.id}`;
		if (!docId) continue;
		let title = note.title;
		let type = asType(note.type);
		let preview = firstLine(note.content) || firstLine(note.checklistItems.map((item) => item.text).join('\n'));
		if (docs.hasDoc(note.id)) {
			try {
				const doc = docs.getDoc(note.id);
				const metadata = doc.getMap<unknown>('metadata');
				if (metadata.get('trashed') === true || metadata.get('archived') === true) continue;
				const liveTitle = doc.getText('title').toString();
				if (liveTitle || metadata.has('type')) title = liveTitle;
				if (metadata.has('type')) type = asType(metadata.get('type'));
				const liveContent = doc.getText('content').toString();
				if (liveContent) preview = firstLine(liveContent);
			} catch {
				// The snapshot's copy will do.
			}
		}
		out.push({
			docId,
			openNoteId: note.id,
			openWorkspaceId: workspaceId,
			title: title.trim(),
			preview,
			type,
			groupKind: isShared ? 'shared' : 'workspace',
			folderName: placement?.folderName ?? null,
			archived: false,
			canEdit: placement ? placement.role !== 'VIEWER' : workspaceCanEdit,
		});
	}
	return out;
}
