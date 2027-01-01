import React from 'react';
import type { DocumentManager } from '../../core/DocumentManager';
import { requestNoteScrollToEnd } from '../../core/noteScrollRequest';
import { forgetShareDestination, rememberShareDestination } from '../../core/shareDestinations';
import { queueShareDraftFiles } from '../../core/shareDraftFiles';
import { pageOpenedByShare, useShareTarget, type ShareDraft } from '../../core/sharedInbox';
import { recordSyncDiagEvent } from '../../core/syncTimingDiagnostics';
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
	/** Signed in: the grid is about to show, so the cover goes up now if a share opened the page. */
	authed: boolean;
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
	/**
	 * A share opened the app and hasn't been read yet: show the screen's cover (top bar, a "getting
	 * what you shared" line) so the grid doesn't show first. Only while signed in; signing in comes
	 * first and the share waits for it.
	 */
	covering: boolean;
	status: ShareRowStatus | null;
	pick: (target: ShareTarget) => void;
	newNote: () => void;
	cancel: () => void;
};

const HISTORY_KEY = '__shareDestination';
const isOurEntry = (state: unknown): boolean => Boolean(state && typeof state === 'object' && (state as Record<string, unknown>)[HISTORY_KEY] === true);

/** What the launch's history entry was, for the diagnostics: an overlay App restored, or nothing. */
function describeHistoryState(): string {
	if (typeof window === 'undefined') return '';
	const state = window.history.state as { snapshot?: { selectedNoteId?: unknown; editorMode?: unknown } } | null;
	const snapshot = state && typeof state === 'object' ? state.snapshot : undefined;
	const restored = snapshot ? ` overlay(selected=${String(snapshot.selectedNoteId ?? 'none')} editor=${String(snapshot.editorMode ?? '?')})` : '';
	return `history.length=${window.history.length} state=${state ? Object.keys(state).join('+') : 'null'}${restored}`;
}

export function useShareIntoNote(args: Args): ShareIntoNote {
	const [draft, setDraft] = React.useState<ShareDraft | null>(null);
	const [status, setStatus] = React.useState<ShareRowStatus | null>(null);
	// True from the first render of a page a share opened, until the share is read (or turns out to
	// be gone, or failed). App puts the screen's cover up for it as soon as you're signed in, so the
	// grid never shows first and then has the screen land on top of it a moment later. Read from the
	// address once: useShareTarget strips it straight after.
	const [arriving, setArriving] = React.useState<boolean>(() => pageOpenedByShare());
	// Closed with its X while still arriving: the share, when it lands, is dropped.
	const droppedWhileArrivingRef = React.useRef(false);
	const argsRef = React.useRef(args);
	argsRef.current = args;
	const pickAbortRef = React.useRef<AbortController | null>(null);

	React.useEffect(() => {
		if (arriving) recordSyncDiagEvent(`share: page opened by a share; ${describeHistoryState()}`);
		// Only the first render's value matters here.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useShareTarget(args.ready, (arrival) => {
		const { showBriefDialog, t } = argsRef.current;
		setArriving(false);
		const dropped = droppedWhileArrivingRef.current;
		droppedWhileArrivingRef.current = false;
		// The cover had a Back entry of its own; with nothing to show after all, take it off again.
		const takeDownCover = (): void => leaveThenRef.current(() => undefined);
		if (arrival.kind === 'gone') {
			recordSyncDiagEvent('share: already taken (reload or another tab)');
			takeDownCover();
			return;
		}
		if (arrival.kind === 'failed') {
			recordSyncDiagEvent('share: could not be read');
			takeDownCover();
			showBriefDialog(t('shareTarget.failed'));
			return;
		}
		const shared = arrival.draft;
		recordSyncDiagEvent(`share: read; text=${shared.body.trim() ? 'yes' : 'no'} links=${shared.links.length} photos=${shared.images.length} documents=${shared.documents.length}${dropped ? ' (closed while arriving: dropped)' : ''}; ${describeHistoryState()}`);
		if (dropped) return;
		pickAbortRef.current?.abort();
		setStatus(null);
		setDraft(shared);
		if (shared.leftOut.length > 0) showBriefDialog(t('shareTarget.leftOut').replace('{names}', shared.leftOut.join(', ')));
		if (shared.filesSkipped > 0) showBriefDialog(t('shareTarget.filesNeedUpdate').replace('{count}', String(shared.filesSkipped)));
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
	const covering = arriving && args.authed && draft === null;
	const isOpen = draft !== null || covering;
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
			recordSyncDiagEvent('share: closed with Back');
			pickAbortRef.current?.abort();
			setStatus(null);
			setDraft(null);
			// Back during the cover: the share, when it lands, is dropped.
			setArriving((stillArriving) => {
				if (stillArriving) droppedWhileArrivingRef.current = true;
				return false;
			});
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
	// For the arrival callback, which is declared above this.
	const leaveThenRef = React.useRef(leaveThen);
	leaveThenRef.current = leaveThen;

	const close = React.useCallback((next: () => void): void => {
		pickAbortRef.current?.abort();
		pickAbortRef.current = null;
		setStatus(null);
		setDraft(null);
		leaveThen(next);
	}, [leaveThen]);

	const cancel = React.useCallback(() => {
		recordSyncDiagEvent('share: closed');
		// Closed while still arriving (the cover's X): drop the share when it lands.
		if (arriving && draft === null) {
			droppedWhileArrivingRef.current = true;
			setArriving(false);
		}
		close(() => undefined);
	}, [arriving, close, draft]);

	const newNote = React.useCallback(() => {
		const current = draft;
		if (!current) return;
		recordSyncDiagEvent('share: New note');
		close(() => argsRef.current.openNewNote(current));
	}, [close, draft]);

	const pick = React.useCallback((target: ShareTarget) => {
		const current = draft;
		if (!current || !target.canEdit || !canShareIntoType(current, target.type)) return;
		pickAbortRef.current?.abort();
		const abort = new AbortController();
		pickAbortRef.current = abort;
		const { signal } = abort;
		const room = target.docId;
		const fail = (message: string, why: string): void => {
			recordSyncDiagEvent(`share pick ${room}: FAILED ${why}`);
			if (!signal.aborted) setStatus({ docId: target.docId, state: 'error', message });
		};
		setStatus({ docId: target.docId, state: 'working' });
		recordSyncDiagEvent(`share pick ${room}: start; type=${target.type} group=${target.groupKind} in=${target.openWorkspaceId === argsRef.current.authWorkspaceId ? 'this workspace' : `other ${target.openWorkspaceId}`}`);

		void (async () => {
			const { manager, activateWorkspace, refreshSharedNotes, t } = argsRef.current;
			try {
				if (target.openWorkspaceId !== argsRef.current.authWorkspaceId) {
					recordSyncDiagEvent(`share pick ${room}: switching workspace`);
					await activateWorkspace(target.openWorkspaceId, {
						activeSharedFolder: target.groupKind === 'shared' ? target.folderName : null,
					});
					if (!(await waitForWorkspace(target.openWorkspaceId, signal))) return;
					recordSyncDiagEvent(`share pick ${room}: workspace switched`);
				}
				// The note's room, as this device would open it, has to be the room the row named.
				// A shared note's alias only resolves once the workspace's shares are read.
				if (manager.resolveRoomName(target.openNoteId) !== target.docId) {
					recordSyncDiagEvent(`share pick ${room}: room resolves to ${manager.resolveRoomName(target.openNoteId)}; re-reading shares`);
					await refreshSharedNotes();
					if (signal.aborted) return;
					if (manager.resolveRoomName(target.openNoteId) !== target.docId) {
						fail(t('shareTo.cannotOpen'), `room still resolves to ${manager.resolveRoomName(target.openNoteId)}`);
						return;
					}
				}

				let addedText = false;
				if (shareHasText(current)) {
					recordSyncDiagEvent(`share pick ${room}: loading the note from this device`);
					const doc = await manager.getDocWithSync(target.openNoteId);
					if (signal.aborted) return;
					recordSyncDiagEvent(`share pick ${room}: loaded; real=${isRealNote(doc)} type=${String(doc.getMap('metadata').get('type') ?? 'none')}`);
					if (!isRealNote(doc)) {
						setStatus({ docId: target.docId, state: 'waiting' });
						const isOffline = (): boolean => argsRef.current.offlineMode || (typeof navigator !== 'undefined' && navigator.onLine === false);
						const arrived = await waitForRealNote(doc, { signal, isOffline });
						if (signal.aborted) return;
						if (!arrived) {
							fail(t('shareTo.notOnDevice'), 'not on this device, and offline');
							return;
						}
						recordSyncDiagEvent(`share pick ${room}: the server's copy arrived`);
						setStatus({ docId: target.docId, state: 'working' });
					}
					const metadata = doc.getMap<unknown>('metadata');
					if (metadata.get('trashed') === true) {
						forgetShareDestination(argsRef.current.authUserId, target.docId);
						fail(t('shareTo.noteTrashed'), 'note is in the trash');
						return;
					}
					// The row's type came from a snapshot or a search; the note has the last word.
					if (!canShareIntoType(current, String(metadata.get('type') ?? ''))) {
						fail(t('shareTo.drawingNoText'), 'a drawing, and the share has text');
						return;
					}
					const result = shareIntoNote(doc, current);
					addedText = result.added > 0;
					recordSyncDiagEvent(`share pick ${room}: added ${result.added} lines, ${result.links} links, cleared ${result.cleared}`);
				}

				const userId = argsRef.current.authUserId;
				if (userId) {
					const files = await queueShareDraftFiles({ userId, docId: target.docId, draft: current }).catch((error) => {
						console.warn('[share] could not keep the shared files', error);
						return null;
					});
					// An encrypted workspace's note: the text went in, the photos and documents didn't.
					if (files?.filesRefused) argsRef.current.showBriefDialog(t('encrypt.noFilesFromShare'));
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
				recordSyncDiagEvent(`share pick ${room}: files queued (${current.images.length} photos, ${current.documents.length} documents); closing`);
				pickAbortRef.current = null;
				close(() => {
					recordSyncDiagEvent(`share pick ${room}: opening the note; ${describeHistoryState()}`);
					argsRef.current.openNote(target);
				});
			} catch (error) {
				console.warn('[share] could not add the share to the note', error);
				fail(t('shareTo.failed'), error instanceof Error ? `${error.name}: ${error.message}` : String(error));
			}
		})();
	}, [close, draft, waitForWorkspace]);

	React.useEffect(() => () => pickAbortRef.current?.abort(), []);

	return { draft, covering, status, pick, newNote, cancel };
}
