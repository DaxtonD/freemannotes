import type { NoteAttachmentBrowserKind } from '../components/NoteAttachments/NoteAttachmentCountChip';

// What the back button walks through. App pushes an OverlaySnapshot into history for every layer
// it opens (editor, sidebar, modals), and the predicates below recognise the lighter markers that
// individual modals push on top of those. Moved out of App.tsx unchanged. The restore-on-load
// IIFE that reads these deliberately stayed behind in App.tsx, so it still runs at exactly the
// moment it always did: after every other module has loaded, before the first render.

export type EditorMode = 'none' | 'text' | 'checklist';

export type SidebarView = 'notes' | 'images' | 'documents' | 'archive' | 'trash';

export type CollaboratorModalState = {
	noteId: string;
	docId: string;
	title: string;
};

export type NoteAttachmentBrowserState = {
	kind: NoteAttachmentBrowserKind;
	noteId: string;
	docId: string;
	title: string;
	canEdit: boolean;
};

export type OverlaySnapshot = {
	sidebarView: SidebarView;
	editorMode: EditorMode;
	selectedNoteId: string | null;
	isMobileSearchOpen: boolean;
	isPreferencesOpen: boolean;
	isAppearanceOpen: boolean;
	isUserOpen: boolean;
	isUserManagementOpen: boolean;
	isSendInviteOpen: boolean;
	isWorkspaceSwitcherOpen: boolean;
	collaboratorModalState: CollaboratorModalState | null;
	noteAttachmentBrowserState: NoteAttachmentBrowserState | null;
	/** Cross-workspace note viewer opened from bubble view. */
	crossWorkspaceNote: { noteId: string; workspaceId: string; workspaceName: string } | null;
	isMobileSidebarOpen: boolean;
	isFabOpen: boolean;
	/** Note-link navigation chain: [rootNoteId, ...linkedNoteIds]. Last entry === selectedNoteId when non-empty. */
	noteNavHistory: string[];
};

export const OVERLAY_HISTORY_KEY = 'freemannotes.overlay.history.v1' as const;

export type OverlayHistoryState = {
	[OVERLAY_HISTORY_KEY]: true;
	snapshot: OverlaySnapshot;
	kind?: 'overlay' | 'root';
};

export const EMPTY_OVERLAY_SNAPSHOT: OverlaySnapshot = {
	sidebarView: 'notes',
	editorMode: 'none',
	selectedNoteId: null,
	isMobileSearchOpen: false,
	isPreferencesOpen: false,
	isAppearanceOpen: false,
	isUserOpen: false,
	isUserManagementOpen: false,
	isSendInviteOpen: false,
	isWorkspaceSwitcherOpen: false,
	collaboratorModalState: null,
	noteAttachmentBrowserState: null,
	crossWorkspaceNote: null,
	isMobileSidebarOpen: false,
	isFabOpen: false,
	noteNavHistory: [],
};

export function stripRestoredOverlayToCurrentView(snapshot: OverlaySnapshot): OverlaySnapshot {
	// A hard refresh should reopen the underlying workspace view, not whichever
	// transient modal/editor happened to be open when the page was reloaded.
	return {
		...EMPTY_OVERLAY_SNAPSHOT,
		sidebarView: snapshot.sidebarView,
	};
}

export function isOverlayHistoryState(value: unknown): value is OverlayHistoryState {
	if (!value || typeof value !== 'object') return false;
	return (value as Partial<OverlayHistoryState>)[OVERLAY_HISTORY_KEY] === true;
}

export const SS_OVERLAY_KEY = '__freemannotes_overlay_snapshot';

export function isMoreMenuHistoryState(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	return (value as { __moreMenu?: boolean }).__moreMenu === true;
}

export function isNoteImageUploadHistoryState(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	return typeof (value as { __noteImageUpload?: unknown }).__noteImageUpload === 'string';
}

export function isNoteImageViewerHistoryState(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	return typeof (value as { __noteImageViewer?: unknown }).__noteImageViewer === 'string';
}

// The PDF viewer sits inside the media sheet or the attachment browser. Landing on its
// entry is still "in the editor", not "back to the grid".
export function isNotePdfViewerHistoryState(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	return typeof (value as { __notePdfViewer?: unknown }).__notePdfViewer === 'string';
}

export function isNoteEditorMediaDockHistoryState(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	return typeof (value as { __noteEditorMediaDock?: unknown }).__noteEditorMediaDock === 'string';
}

/** The Workspaces window's New workspace screen (WorkspaceSwitcherModal.tsx). */
export const WORKSPACE_CREATE_HISTORY_KEY = '__workspaceCreate';
/** Setting up a device for encrypted workspaces, or answering one (Encryption/useDeviceChecks.tsx). */
export const DEVICE_CHECK_HISTORY_KEY = '__deviceCheck';
/** Making a new recovery phrase, inside Preferences > Encryption (Encryption/NewRecoveryPhraseSteps.tsx). */
export const NEW_RECOVERY_PHRASE_HISTORY_KEY = '__newRecoveryPhrase';
/** Signing out with encrypted workspaces on this device (Encryption/useEncryptedSignOut.tsx). */
export const ENCRYPTED_SIGN_OUT_HISTORY_KEY = '__encryptedSignOut';
/** Start over, inside Preferences > Encryption (Encryption/StartOverSteps.tsx). */
export const START_OVER_HISTORY_KEY = '__e2eeStartOver';

/**
 * Returns true for history markers pushed by coarse-pointer card-action modals
 * (⋮ menu, reminder, collection, labels, color picker, chip overlays).
 *
 * These entries are NOT App overlay snapshots — they are lightweight dismiss-layer
 * markers managed by individual modal components. Landing on one after history.back()
 * means we are still inside the app grid; we must NOT collapse the UI or fire the
 * exit guard. See memory/mobile-back-history.md for the full root-cause explanation.
 */
export function isMobileDismissLayerHistoryState(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	const state = value as Record<string, unknown>;
	if (state.__moreMenu === true) return true;
	if (state.__reminderModal === true) return true;
	if (state.__quickReminderModal === true) return true;
	if (state.__noteCollectionModal === true) return true;
	if (state.__noteLabelsModal === true) return true;
	if (state.__collectionManagementModal === true) return true;
	if (state.__noteColorPicker === true) return true;
	if (state.__noteBannerPicker === true) return true;
	if (state.__confirmModal === true) return true;
	// Select mode (noteSelection.ts). Its own popstate listener does the leaving.
	if (state.__noteSelection === true) return true;
	// The "Save to" screen for something shared from another app (useShareIntoNote.ts).
	if (state.__shareDestination === true) return true;
	// Screens inside a window, through core/backButtonLayer.ts.
	if (state[WORKSPACE_CREATE_HISTORY_KEY] === true) return true;
	if (state[DEVICE_CHECK_HISTORY_KEY] === true) return true;
	if (state[NEW_RECOVERY_PHRASE_HISTORY_KEY] === true) return true;
	if (state[ENCRYPTED_SIGN_OUT_HISTORY_KEY] === true) return true;
	if (state[START_OVER_HISTORY_KEY] === true) return true;
	const chipOverlay = state.__chipOverlay;
	return chipOverlay === 'collaborator' || chipOverlay === 'attachments';
}

export function hasOverlaySnapshotContent(snapshot: OverlaySnapshot): boolean {
	return snapshot.sidebarView !== 'notes'
		|| snapshot.editorMode !== 'none'
		|| snapshot.selectedNoteId !== null
		|| snapshot.isMobileSearchOpen
		|| snapshot.isPreferencesOpen
		|| snapshot.isAppearanceOpen
		|| snapshot.isUserOpen
		|| snapshot.isUserManagementOpen
		|| snapshot.isSendInviteOpen
		|| snapshot.isWorkspaceSwitcherOpen
		|| snapshot.collaboratorModalState !== null
		|| snapshot.noteAttachmentBrowserState !== null
		|| snapshot.crossWorkspaceNote !== null
		|| snapshot.isMobileSidebarOpen
		|| snapshot.isFabOpen;
}

export function shouldUseMobileOverlayHistory(isMobileViewport: boolean): boolean {
	if (isMobileViewport) return true;
	if (typeof window === 'undefined') return false;
	return window.matchMedia('(pointer: coarse)').matches;
}
