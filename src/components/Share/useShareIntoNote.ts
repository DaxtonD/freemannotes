import React from 'react';
import type { DocumentManager } from '../../core/DocumentManager';
import { requestNoteScrollToEnd } from '../../core/noteScrollRequest';
import { forgetShareDestination, rememberShareDestination } from '../../core/shareDestinations';
import { queueShareDraftFiles } from '../../core/shareDraftFiles';
import { useShareTarget, type ShareDraft } from '../../core/sharedInbox';
import { canShareIntoType, isRealNote, shareHasText, shareIntoNote, waitForRealNote } from '../../core/shareIntoNote';
import type { ShareTarget } from './shareTargets';

// Something shared from another app, from the moment it arrives to the moment it's in a note.
//
// Android gives an app one share target, so the choice of where it goes happens here: the share
// arrives, the "Save to" screen (ShareDestinationScreen) comes up, and the user picks New note (what
// sharing always did) or a note that already exists, in any workspace. Picking one:
//
//   1. switches to the note's workspace if it's in another one (the same switch a search result
//      does), and waits for App to have actually made it, by the workspace id changing, not a timer;
//   2. for text or links, loads the note and waits for its real content to be on this device before
//      writing a word (an empty stub would put "the end" at the top; see shareIntoNote.ts);
//   3. adds the text and links (shareIntoNote), queues the photos and documents against the note's
//      room (the same upload queues a new note uses, offline included);
//   4. closes the screen and opens the note at the bottom, on what was just added.
//
// The screen stays up while that happens, with the tapped row saying what it's doing, so a pick that
// can't go through (offline and the note isn't on this phone) says why where the user is looking and
// leaves them free to pick something else. The share is never lost to a failed pick.
//
// Kept out of App on purpose (App is being carved down): App supplies the few things only it can do
// (switch workspace, open a note, open the new-note editor) and renders the screen.

export type ShareRowStatus =
	| { docId: string; state: 'working' }
	| { docId: string; state: 'waiting' }
	| { docId: string; state: 'error'; message: string };

type Args = {
	/** Signed in, with the active workspace and its role known (when a share can be acted on). */
	ready: boolean;
	manager: DocumentManager;
	authUserId: string | null;
	authWorkspaceId: string | null;
	offlineMode: boolean;
	activateWorkspace: (workspaceId: string, options: { activeSharedFolder: string | null }) => Promise<void>;
	/** Re-reads the notes shared into the active workspace, so a shared note's alias has its room. */
	refreshSharedNotes: () => Promise<void>;
	/** Opens an existing note (App sets the right sidebar view and opens the editor). */
	openNote: (target: ShareTarget) => void;
	/** Opens the new-note editor already holding the share (what sharing did before this screen). */
	openNewNote: (draft: ShareDraft) => void;
	showBriefDialog: (message: string) => void;
	t: (key: string) => string;
};

export type ShareIntoNote = {
	/** The share waiting for a destination; the screen is up while this is set. */
	draft: ShareDraft | null;
	status: ShareRowStatus | null;
	pick: (target: ShareTarget) => void;
	newNote: () => void;
	cancel: () => void;
};

const HISTORY_KEY = '__shareDestination';
const isOurEntry = (state: unknown): boolean => Boolean(state && typeof state === 'object' && (state as Record<string, unknown>)[HISTORY_KEY] === true);

export function useShareIntoNote(args: Args): ShareIntoNote {
	const [draft, setDraft] = React.useState<ShareDraft | null>(null);
	const [status, setStatus] = React.useState<ShareRowStatus | null>(null);
	const argsRef = React.useRef(args);
	argsRef.current = args;
	const pickAbortRef = React.useRef<AbortController | null>(null);

	useShareTarget(args.ready, (arrival) => {
		const { showBriefDialog, t } = argsRef.current;
		if (arrival.kind === 'failed') {
			showBriefDialog(t('shareTarget.failed'));
			return;
		}
		pickAbortRef.current?.abort();
		setStatus(null);
		setDraft(arrival.draft);
		if (arrival.draft.leftOut.length > 0) showBriefDialog(t('shareTarget.leftOut').replace('{names}', arrival.draft.leftOut.join(', ')));
		if (arrival.draft.filesSkipped > 0) showBriefDialog(t('shareTarget.filesNeedUpdate').replace('{count}', String(arrival.draft.filesSkipped)));
	});

	// ── Workspace switches: wait for App to have made it ─────────────────────────
	const workspaceWaitersRef = React.useRef(new Set<{ workspaceId: string; resolve: () => void }>());
	React.useEffect(() => {
		for (const waiter of workspaceWaitersRef.current) {
			if (waiter.workspaceId !== args.authWorkspaceId) continue;
			workspaceWaitersRef.current.delete(waiter);
			waiter.resolve();
		}
	}, [args.authWorkspaceId]);
	const waitForWorkspace = React.useCallback((workspaceId: string, signal: AbortSignal): Promise<boolean> => {
		if (argsRef.current.authWorkspaceId === workspaceId) return Promise.resolve(true);
		return new Promise((resolve) => {
			const waiter = {
				workspaceId,
				resolve: () => {
					signal.removeEventListener('abort', onAbort);
					resolve(true);
				},
			};
			const onAbort = (): void => {
				workspaceWaitersRef.current.delete(waiter);
				resolve(false);
			};
			workspaceWaitersRef.current.add(waiter);
			signal.addEventListener('abort', onAbort);
		});
	}, []);

	// ── Phone Back closes the screen ─────────────────────────────────────────────
	// Same arrangement as the quick reminder (also opened from outside the app): an entry of its own
	// while it's up, on touch screens. Leaving for a note or the new-note editor takes the entry off
	// FIRST and opens the editor once that Back has landed (waiting on the popstate, not a timer), or
	// the late Back would close the editor it had just opened.
	const handedOffRef = React.useRef(false);
	const isOpen = draft !== null;
	React.useEffect(() => {
		if (!isOpen || typeof window === 'undefined') return;
		if (!window.matchMedia('(pointer: coarse)').matches) return;
		handedOffRef.current = false;
		let active = true;
		if (!isOurEntry(window.history.state)) window.history.pushState({ [HISTORY_KEY]: true }, '');
		const onPopState = (event: PopStateEvent): void => {
			if (!active || handedOffRef.current) return;
			// Landed back on our own entry (something above it closed): still open.
			if (isOurEntry(event.state)) return;
			active = false;
			pickAbortRef.current?.abort();
			setStatus(null);
			setDraft(null);
		};
		window.addEventListener('popstate', onPopState);
		return () => {
			active = false;
			window.removeEventListener('popstate', onPopState);
		};
	}, [isOpen]);

	const leaveThen = React.useCallback((next: () => void): void => {
		if (typeof window === 'undefined' || !isOurEntry(window.history.state)) {
			next();
			return;
		}
		handedOffRef.current = true;
		const onLanded = (): void => {
			window.removeEventListener('popstate', onLanded);
			next();
		};
		window.addEventListener('popstate', onLanded);
		window.history.back();
	}, []);

	const close = React.useCallback((next: () => void): void => {
		pickAbortRef.current?.abort();
		pickAbortRef.current = null;
		setStatus(null);
		setDraft(null);
		leaveThen(next);
	}, [leaveThen]);

	const cancel = React.useCallback(() => close(() => undefined), [close]);

	const newNote = React.useCallback(() => {
		const current = draft;
		if (!current) return;
		close(() => argsRef.current.openNewNote(current));
	}, [close, draft]);

	const pick = React.useCallback((target: ShareTarget) => {
		const current = draft;
		if (!current || !target.canEdit || !canShareIntoType(current, target.type)) return;
		pickAbortRef.current?.abort();
		const abort = new AbortController();
		pickAbortRef.current = abort;
		const { signal } = abort;
		const fail = (message: string): void => {
			if (!signal.aborted) setStatus({ docId: target.docId, state: 'error', message });
		};
		setStatus({ docId: target.docId, state: 'working' });

		void (async () => {
			const { manager, activateWorkspace, refreshSharedNotes, t } = argsRef.current;
			try {
				if (target.openWorkspaceId !== argsRef.current.authWorkspaceId) {
					await activateWorkspace(target.openWorkspaceId, {
						activeSharedFolder: target.groupKind === 'shared' ? target.folderName : null,
					});
					if (!(await waitForWorkspace(target.openWorkspaceId, signal))) return;
				}
				// The note's room, as this device would open it, has to be the room the row named.
				// A shared note's alias only resolves once the workspace's shares are read.
				if (manager.resolveRoomName(target.openNoteId) !== target.docId) {
					await refreshSharedNotes();
					if (signal.aborted) return;
					if (manager.resolveRoomName(target.openNoteId) !== target.docId) {
						fail(t('shareTo.cannotOpen'));
						return;
					}
				}

				let addedText = false;
				if (shareHasText(current)) {
					const doc = await manager.getDocWithSync(target.openNoteId);
					if (signal.aborted) return;
					if (!isRealNote(doc)) {
						setStatus({ docId: target.docId, state: 'waiting' });
						const isOffline = (): boolean => argsRef.current.offlineMode || (typeof navigator !== 'undefined' && navigator.onLine === false);
						const arrived = await waitForRealNote(doc, { signal, isOffline });
						if (signal.aborted) return;
						if (!arrived) {
							fail(t('shareTo.notOnDevice'));
							return;
						}
						setStatus({ docId: target.docId, state: 'working' });
					}
					const metadata = doc.getMap<unknown>('metadata');
					if (metadata.get('trashed') === true) {
						forgetShareDestination(argsRef.current.authUserId, target.docId);
						fail(t('shareTo.noteTrashed'));
						return;
					}
					// The row's type came from a snapshot or a search; the note has the last word.
					if (!canShareIntoType(current, String(metadata.get('type') ?? ''))) {
						fail(t('shareTo.drawingNoText'));
						return;
					}
					addedText = shareIntoNote(doc, current).added > 0;
				}

				const userId = argsRef.current.authUserId;
				if (userId) {
					await queueShareDraftFiles({ userId, docId: target.docId, draft: current }).catch((error) => {
						console.warn('[share] could not keep the shared files', error);
					});
				}
				if (signal.aborted) return;
				rememberShareDestination(userId, {
					docId: target.docId,
					openNoteId: target.openNoteId,
					openWorkspaceId: target.openWorkspaceId,
					// An untitled note is remembered by its first line, which is how the row showed it.
					title: target.title || target.preview,
					type: target.type,
					groupKind: target.groupKind,
					folderName: target.folderName,
				});
				// Text went on the end, so open the note there. Photos and documents land in the
				// attachments, not at the bottom of the note, so they don't ask for it.
				if (addedText) requestNoteScrollToEnd(target.docId);
				pickAbortRef.current = null;
				close(() => argsRef.current.openNote(target));
			} catch (error) {
				console.warn('[share] could not add the share to the note', error);
				fail(t('shareTo.failed'));
			}
		})();
	}, [close, draft, waitForWorkspace]);

	React.useEffect(() => () => pickAbortRef.current?.abort(), []);

	return { draft, status, pick, newNote, cancel };
}
