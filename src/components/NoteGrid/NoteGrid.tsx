import React from 'react';
import type * as Y from 'yjs';
import { createPortal } from 'react-dom';
import { motion, LayoutGroup, AnimatePresence, type Transition } from 'framer-motion';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faEllipsisVertical, faFileLines, faFolder, faListCheck, faPenNib, faTag, faThumbtack, faUsers } from '@fortawesome/free-solid-svg-icons';
import { NoteCard } from '../NoteCard/NoteCard';
import { NoteAttachmentCountChip, type NoteAttachmentBrowserKind } from '../NoteAttachments/NoteAttachmentCountChip';
import { NoteCardMoreMenu } from '../NoteCard/NoteCardMoreMenu';
import { NoteBannerPickerModal } from '../NoteCard/NoteBannerPickerModal';
import { addNotePreviewLinkToDoc, extractNoteLinksFromDoc } from '../../core/noteLinks';
import { loadImage } from '../../core/avatarProfileImage';
import { getNoteBannerAssetUrl } from '../../core/noteBannerApi';
import { readEffectiveNoteBannerFile } from '../../core/noteBanners';
import { areDefaultNoteBannersEnabled, hasExplicitNoteBanner } from '../../core/noteBannerDefaults';
import { getNoteBannerPresentationStyle, useThemedNoteBannerImageUrl } from '../../core/noteBannerTheme';
import type { NoteCardBannerTitlePosition } from '../../core/deviceAppearancePreferences';
import { readEffectiveNoteColorToken, resolveThemeNoteColorModel } from '../../core/noteColors';
import { getUserNoteColorPrefsSnapshot, getUserNoteColorToken, hasUserNoteColorPref, subscribeNoteColorPrefs } from '../../core/noteColorPreferences';
import { getUserNoteBannerPrefsSnapshot, saveUserNoteBannerFile, subscribeNoteBannerPrefs } from '../../core/noteBannerPreferences';
import { useDocumentManager } from '../../core/DocumentManagerContext';
import { runNoteGuards } from '../../core/devGuards';
import { useI18n } from '../../core/i18n';
import { getCachedRemoteNoteLinks, syncNoteLinksForDoc } from '../../core/noteLinkStore';
import { getCachedRemoteNoteImages, getQueuedNoteImageCount, hasCachedRemoteNoteImages } from '../../core/noteMediaStore';
import { getCachedNoteDocuments, getNoteDocumentsChangedEventName, knowsRemoteNoteDocuments } from '../../core/noteDocumentStore';
import { readInheritedNoteColorVars } from '../../core/noteChipOverlayColors';
import { getNotePinPrefsSnapshot, resolveUserNotePinned, setUserNotePinnedOnDoc, subscribeNotePinPrefs } from '../../core/notePinPreferences';
import { resolveNoteReminderAt } from '../../core/reminderLookup';
import { buildCollectionPathMap, formatCompactCollectionPath, type CollectionRecord } from '../../services/collectionService';
import type { LabelRecord } from '../../services/labelService';
import { getDeviceId } from '../../core/deviceId';
import { writeNoteBannerWarmCacheFile } from '../../core/noteBannerWarmCache';
import type { ViewMode } from '../../core/viewMode';
import type { ListScrollAnchor } from './listScrollAnchor';
import { NoteListView } from './NoteListView';
import {
	readCachedNoteShareCollaborators,
	syncNoteShareCollaborators,
	type NoteShareCollaboratorSnapshot,
	type SharedNotePlacement,
} from '../../core/noteShareApi';
import { readDrawingLinkState, readNoteFacts, readNoteFromDoc, removeCompletedChecklistItems } from '../../core/noteModel';
import type { ThemeId } from '../../core/theme';
import { useConnectionStatus } from '../../core/useConnectionStatus';
import { useIsCoarsePointer } from '../../core/useIsCoarsePointer';
import {
	getVisibleNotes,
	type NoteGroupingMode,
	type NoteSortMode,
	type ReminderFilterMode,
	type SortDirection,
	type VisibleNoteSnapshot,
} from '../../utilities/getVisibleNotes';
import { buildNoteGroupSections } from '../../utilities/noteGrouping';
import { measureDocumentRects } from './flip';
import {
	applyPinnedDisplaySort,
	applyTierReorderByInsertion,
	applyTierReorderToCanonicalVisible,
	arraysEqual,
	buildMasonryLayoutFromColumns,
	computeDisplayColumns,
	dealIntoColumns,
	findColumnNeighborAnchor,
	getGridLayoutForViewport,
	MOBILE_GRID_EDGE_MARGIN_PX,
	mergeVisibleIdsIntoLayoutOrder,
	reinsertIdsAtPreviousPositions,
	mergeVisibleOrderIntoFullOrder,
	pickRenderedDisplayOrder,
	readCssPxVariable,
	type StableMasonryPlacementDecision,
	resolveGridDropOrder,
} from './layout';
import { useNoteGridDragManager } from './useNoteGridDragManager';
import { VirtualizedNoteColumn } from './VirtualizedNoteColumn';
import { loadNoteHeightCache, saveNoteHeightCache } from '../../core/noteHeightCache';
import { isDebugLoggingEnabled, logClientEvent } from '../../core/debugLogger';
import { isViewTransitionDebugEnabled, recordViewTransitionTrace } from '../../core/viewTransitionDebug';
import {
	getLayoutDeviceType,
	getLayoutViewportBucket,
	readNoteGridLayoutSnapshot,
	writeNoteGridLayoutSnapshot,
} from '../../core/noteGridLayoutCache';
import { readNoteOrderSnapshot, writeNoteOrderSnapshot } from '../../core/noteOrderSnapshot';
import {
	buildWorkspaceRenderSnapshotNote,
	createSnapshotDocFromWorkspaceRenderSnapshot,
	readWorkspaceRenderSnapshot,
	toWorkspaceRenderSnapshotPreviewCards,
	type WorkspaceRenderSnapshotNote,
	writeWorkspaceRenderSnapshot,
} from '../../core/workspaceRenderSnapshot';
import { hasRenderableNoteContent } from '../../core/noteRenderable';
import { useHeldNotes, useLoadedInBursts } from './arrivingNotes';
import { digestShellCanRender } from '../../core/noteDigestProjection';
import { readNoteCreatedBy, readNoteTrashedBy, readTrashState } from '../../core/noteModel';
import { canArchiveNote, isArchivedHere } from '../../core/noteArchive';
import {
	buildNoteChangeChipRow,
	type NoteChangeChipIdentity,
	type NoteChangeChipRow,
} from '../../core/noteChangeChips';
import { NOTE_ORDER_RECONCILE_ORIGIN, type PendingNoteChange } from '../../core/pendingNoteChanges';
import type {
	NoteChangeOverlayDescriptor,
	NoteChangeOverlayKind,
} from '../NoteCard/NoteChangeOverlay';
import { resolveKnownUserById } from '../../core/userIdentityCache';
import { getCachedAvatarUrl } from '../../core/userAvatarCache';
import { readNoteDigestShellById, subscribeNoteDigestShells } from '../../core/noteDigestStore';
import styles from './NoteGrid.module.css';
import {
	debugColumnHeightsBefore,
	debugChecklistToggle,
	debugColumnAssignmentChanged,
	debugColumnSwap,
	debugDragCommit,
	debugGridRender,
	debugNotePlacementDecision,
	debugLayoutInvalidation,
	debugNoteHeightInvalidated,
	debugNoteMeasure,
	debugNotePositionAssigned,
	debugNoteRender,
	debugRebalanceDebounced,
	debugRebalanceSkipped,
	debugRebalanceSuppressed,
	debugRepackEnd,
	debugRepackReason,
	debugRepackStart,
	debugSiblingOrderChanged,
	debugStableOrderOverride,
	debugViewportStabilityOverride,
	debugWorkspaceSwitch,
	debugViewSwitch,
	debugHeightVersionBump,
	debugUpdateLiveState,
} from './gridDebug';
import { recordHeadingCollapseDebug } from '../../core/collapsibleHeadingCollapseDebug';
import { NoteGridDebugOverlay } from './NoteGridDebugOverlay';
import { NoteCardDiagnosticsOverlay } from './NoteCardDiagnosticsOverlay';
import { GridScrollDiagnosticsOverlay } from './GridScrollDiagnosticsOverlay';
import { SyncTimingDiagnosticsOverlay } from './SyncTimingDiagnosticsOverlay';
import { recordPendingChangeTrace, recordSyncDiagMark } from '../../core/syncTimingDiagnostics';
import { NotePickOverlay, type NotePickState } from '../NoteSelection/NotePickOverlay';
import type { NoteSelectionController } from '../../core/noteSelection';
import {
	SCROLL_DIAG_ENABLED,
	recordScrollDiagEstimate,
	recordScrollDiagLayout,
	recordScrollDiagMeasure,
	setScrollDiagNoteInfoLookup,
} from '../../core/gridScrollDiagnostics';

type Note = {
	id: string;
	isShared: boolean;
	isPinned: boolean;
};

export type NoteGridProps = {
	authUserId?: string | null;
	themeId: ThemeId;
	activeWorkspaceId?: string | null;
	selectedNoteId: string | null;
	onSelectNote: (noteId: string) => void;
	onTouchReorderEnd?: () => void;
	onAddCollaborator?: (noteId: string, title?: string) => void;
	onAddImage?: (noteId: string, docId: string, title?: string, noteType?: 'text' | 'checklist' | 'drawing') => void;
	onAddDrawing?: (noteId: string, docId: string, title?: string) => void;
	onMoveToWorkspace?: (noteId: string, title?: string) => void;
	onExportNote?: (noteId: string) => void;
	onSetNoteArchived?: (noteId: string, archived: boolean) => void;
	onOpenAttachmentBrowser?: (
		kind: NoteAttachmentBrowserKind,
		noteId: string,
		docId: string,
		title: string | undefined,
		canEdit: boolean
	) => void;
	onSelectCollaboratorFilter?: (filter: NoteGridCollaboratorFilter) => void;
	activeCollaboratorFilter?: NoteGridCollaboratorFilter | null;
	activeCollectionId?: string | null;
	activeLabelIds?: readonly string[];
	collections?: readonly CollectionRecord[];
	labels?: readonly LabelRecord[];
	reminderFilter?: ReminderFilterMode;
	noteReminderByDocId?: Record<string, string | null>;
	sortMode?: NoteSortMode;
	sortDirection?: SortDirection;
	sortGrouping?: NoteGroupingMode;
	refreshCollaboratorsToken?: number;
	canEditWorkspaceContent?: boolean;
	canReorder?: boolean;
	noteCardBannerTitlePosition?: NoteCardBannerTitlePosition;
	noteCardCheckboxInteractions?: boolean;
	noteCardLinkInteractions?: boolean;
	noteCardCompletedInteractions?: boolean;
	onAddReminder?: (noteId: string, docId: string, title?: string) => void;
	onAddToCollection?: (noteId: string, title?: string) => void;
	onAddLabels?: (noteId: string, title?: string) => void;
	/**
	 * Reports whether the banner picker is on screen, because App can't see it otherwise: the
	 * picker's open state lives down here, while the thing that needs to know is App's
	 * isFabBlockedByOverlay list. The mobile FAB stack sits at z-index 981 and this modal at
	 * 260, so without this the FAB floats cheerfully on top of the banner you're trying to pick.
	 */
	onBannerPickerOpenChange?: (open: boolean) => void;
	onTrashNote?: (noteId: string) => void;
	/** Select mode (core/noteSelection.ts). While it's on, a tap ticks a card instead of opening it. */
	selection?: NoteSelectionController | null;
	// A shared-with-me note has no owned "trash" of its own — revoking your own
	// access (the same mechanism as CollaboratorModal's "Leave Note") is the
	// closest equivalent, wired to the more-menu's "Move to trash" entry so a
	// recipient doesn't need to know that distinction to get rid of a note. See
	// App.tsx's leaveSharedNoteFromMenu.
	onLeaveSharedNote?: (noteAliasId: string, docId: string) => void;
	onSelectCollectionFilter?: (collectionId: string) => void;
	onToggleLabelFilter?: (labelId: string) => void;
	maxCardHeightPx: number;
	// Clamped note-card text-size preference (see App.tsx's clampFontScale). Threaded
	// through the same path as maxCardHeightPx so NoteCard's checklist line-height
	// budgeting can react to a *live* preference change — it used to read
	// --note-card-font-scale directly off the DOM in a mount-only memo, which meant a
	// live font-size change left the checklist item/height budget computed against the
	// stale scale until the card happened to remount, clipping the completed-toggle
	// and URL preview. See noteCardFontScale prop on NoteCard for the actual fix.
	noteCardFontScale?: number;
	showTrashed?: boolean;
	showArchived?: boolean;
	emptyStateLabel?: string;
	sharedNotes?: readonly SharedNotePlacement[];
	/**
	 * True once App.tsx's sharedPlacements has been through at least one real read
	 * (cache or network) since login — lets NoteGrid tell "this shared note isn't in
	 * the currently-selected folder" apart from "we haven't checked yet" on a cold
	 * mount. See the folderScopedVisibleIds comment below for why this matters.
	 */
	sharedPlacementsHydrated?: boolean;
	/** Fires once the initial docs are loaded and the first layout is settled. */
	onReady?: () => void;
	/**
	 * Fires earlier than onReady: once the viewport-visible cards are loaded, measured,
	 * and layout-stable. Used to dismiss the loading overlay without waiting for all
	 * out-of-viewport cards on large workspaces.
	 */
	onViewportReady?: () => void;
	/**
	 * False until this device has applied the user's preferences from the server (pins, card size,
	 * text size, banners). They decide where cards go and how tall they are, so the first screen is
	 * not known before they are: a pinned note drawn before them sits down in the grid and then
	 * jumps to the top. Undefined means "don't wait" (offline boots set it true straight away).
	 */
	preferencesReady?: boolean;
	/** Enable framer-motion layout animations. Keep false during initially cold loads. */
	enableLayoutAnimations?: boolean;
	/** Device ID for persisting measured card heights across page loads. */
	deviceId?: string;
	/** Device-aware density/version scope for the local layout snapshot cache. */
	layoutDensityKey?: string;
	/** Active view mode. 'list' and 'strip' replace the masonry grid with flat rows. */
	viewMode?: ViewMode;
	/** Parent App view mode, including 'bubble' while the grid stays mounted but hidden. */
	debugHostViewMode?: ViewMode;
	/** Correlation id for the current view-switch runtime trace. */
	debugTransitionTraceId?: string | null;
	/** True only when the grid is actually visible in layout, not kept mounted under display:none. */
	isVisible?: boolean;
	/** Note ID to suppress from the display — used while a new note is being drafted. */
	hiddenNoteId?: string | null;
	/** When switching list ↔ strip, restore this row's viewport Y after layout. */
	listScrollAnchor?: ListScrollAnchor | null;
	onListScrollAnchorApplied?: () => void;
	loadDrawingDoc?: (noteId: string, drawingId: string) => Promise<Y.Doc | null>;
	/**
	 * Notes that exist in the registry but must NOT be rendered yet, because they arrived from
	 * somebody else while the user was looking at the grid. Rendering them on arrival is the
	 * layout shift the pending-changes mechanism exists to prevent; they appear on flush.
	 *
	 * The selected note is never withheld, however this set is populated - a note the user has
	 * deliberately opened has to be on screen.
	 */
	withheldNoteIds?: ReadonlySet<string>;
	/**
	 * Notes a batch action (select mode's trash / archive / restore / delete) is taking out of this
	 * view. They leave together the moment the button is pressed, so the grid closes up once,
	 * while the actual writes run in the background.
	 */
	leavingNoteIds?: ReadonlySet<string>;
	/**
	 * Notes somebody else EDITED since the user last looked, keyed by note id. Unlike
	 * `withheldNoteIds` these cards keep rendering, live and fully interactive - the change is
	 * already applied. They just wear a scrim and a row of chips saying who did it, so a card that
	 * grew or shrank on its own is explained rather than mysterious.
	 */
	/**
	 * Cards that should wear a change overlay: edited ones, and removed ones being held on the
	 * grid as a dimmed tombstone. Keyed by note id; `kind` says which.
	 */
	pendingCardChanges?: ReadonlyMap<string, PendingNoteChange>;
	/**
	 * Ids that have LEFT the grid - trashed, deleted or revoked - but must keep rendering until the
	 * user applies the change. Letting them vanish is what closes the gap up and moves everything
	 * below them, which is the whole thing being prevented.
	 */
	heldRemovedNoteIds?: ReadonlySet<string>;
	/**
	 * A collaborator trashed a note. Reported from the metadata observer because a trashing never
	 * reaches the note-list diff - see the observer for why it cannot wait for the server event.
	 */
	onNoteTrashedRemotely?: (noteId: string, context: {
		isLocalTransaction: boolean;
		origin: unknown;
		/** `trashedByUserId` off the note, so the tombstone can name somebody immediately. */
		actorUserId: string | null;
	}) => void;
	/**
	 * What a held note's own document says about it, once that document is readable.
	 *
	 * Reported from here because the grid owns the loaded documents. The author is what lets a note
	 * you made on another device be released by DATA rather than by a timer (see
	 * `resolveOwnPendingAdd`), and `trashed` is what stops a held note that has since been deleted
	 * from sitting there as a promise the grid cannot keep.
	 */
	onWithheldNoteResolved?: (noteId: string, info: { authorUserId: string | null; trashed: boolean }) => void;
	/**
	 * A note came back OUT of the trash.
	 *
	 * Reported from here rather than from the restore buttons because there are five of those plus
	 * a direct `setNoteTrashed` call in the bubble-view modal. Keying off the note's own data means
	 * none of them has to remember.
	 */
	onNoteRestored?: (noteId: string) => void;
	/** Fires whenever pendingNoteWsSync changes value. */
	/**
	 * Fires whenever the number of note rooms still awaiting their first WS sync changes.
	 *
	 * `detail` exists so the splash can tell its two stages apart: before the registry has synced
	 * the note COUNT is unknown, so progress can only be a spinner; after it syncs we know the
	 * denominator and can show a real fraction.
	 */
	onSyncProgress?: (
		pendingCount: number,
		detail?: {
			totalOrdered: number;
			/** Notes whose real content has arrived. Monotonic - see loadedNoteCount. */
			loaded: number;
			unresolved: number;
			registrySynced: boolean;
			/**
			 * Server-described shells held for this workspace. The only thing that MOVES before
			 * the registry has synced, which makes it the one progress signal available during
			 * the first stage of a cold boot.
			 */
			digestShellCount: number;
			/** Another stage-one heartbeat: the socket moving connecting -> connected is progress. */
			connectionState: string;
		}
	) => void;
};

type YArrayWithDoc<T> = Y.Array<T> & { doc: Y.Doc };

type NoteCardCollaborator = {
	key: string;
	userId: string | null;
	name: string;
	email: string;
	avatar: string | null;
	accessSource: 'direct' | 'workspace';
};

type NoteCardCollaboratorSummary = {
	docId: string;
	collaborators: readonly NoteCardCollaborator[];
	count: number;
};

type NoteMetaOverlayEntry = {
	key: string;
	id: string;
	label: string;
	fullLabel?: string;
	kind: 'collection' | 'label';
	active: boolean;
	color: string | null;
};

function splitCollectionOverlayPath(path: string): string[] {
	return path
		.split(' / ')
		.map((segment) => segment.trim())
		.filter(Boolean);
}

type NoteGridSection = {
	key: string;
	label: string;
	noteIds: string[];
};

const MAX_VISIBLE_COLLABORATORS = 6;
const MAX_VISIBLE_METADATA_ENTRIES = 6;
const INITIAL_DATA_SETTLE_MS = 450;
const TOUCH_DRAG_LONG_PRESS_MS = 400;

type TouchSelectionLockSnapshot = {
	htmlUserSelect: string;
	bodyUserSelect: string;
	bodyWebkitUserSelect: string;
};


function ChipOverlayDismissSurface(props: { children: React.ReactNode }): React.JSX.Element {
	return (
		<div
			className={styles.collaboratorOverlayRoot}
			// The shell keeps backdrop taps off the underlying note card while the
			// menu panel itself continues to opt back into pointer interaction.
			style={{ pointerEvents: 'none' }}
		>
			{props.children}
		</div>
	);
}

function isBlockedNoteCardInteractionTarget(target: EventTarget | null): target is HTMLElement {
	if (!(target instanceof HTMLElement)) return false;
	if (target.closest('[data-note-chip-trigger="true"]')) return false;
	if (target.closest('[data-note-chip-panel="true"]')) return false;
	return Boolean(target.closest('[data-note-card="true"], [data-note-list-row="true"]'));
}

function computeColumnHeights(
	columns: readonly string[][],
	heightOf: (id: string) => number,
	gapPx: number
): number[] {
	return columns.map((col) => col.reduce((sum, id, index) => sum + heightOf(id) + (index > 0 ? gapPx : 0), 0));
}

function getHeightSpread(heights: readonly number[]): number {
	if (heights.length === 0) return 0;
	return Math.max(...heights) - Math.min(...heights);
}

function arraysEqualNumbers(a: readonly number[], b: readonly number[]): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) {
		if (a[index] !== b[index]) return false;
	}
	return true;
}

function collectViewportAnchorColumns(args: {
	columns: readonly string[][];
	grid: HTMLDivElement | null;
	overscanPx: number;
}): Map<string, number> {
	const next = new Map<string, number>();
	if (!args.grid || typeof window === 'undefined') return next;
	const columnById = new Map<string, number>();
	for (let columnIndex = 0; columnIndex < args.columns.length; columnIndex++) {
		for (const noteId of args.columns[columnIndex] ?? []) {
			columnById.set(noteId, columnIndex);
		}
	}
	const viewportTop = -Math.max(0, args.overscanPx);
	const viewportBottom = window.innerHeight + Math.max(0, args.overscanPx);
	const mountedNodes = args.grid.querySelectorAll<HTMLElement>('[data-note-id]');
	for (const node of mountedNodes) {
		const noteId = node.dataset.noteId;
		if (!noteId) continue;
		const columnIndex = columnById.get(noteId);
		if (columnIndex === undefined) continue;
		const rect = node.getBoundingClientRect();
		if (rect.bottom < viewportTop || rect.top > viewportBottom) continue;
		next.set(noteId, columnIndex);
	}
	return next;
}

// Layout-calculation-based alternative to collectViewportAnchorColumns.
// Uses a single getBoundingClientRect() on the grid container (which never
// animates) plus computed note heights to determine visibility.  This is
// accurate even when individual note DOM nodes are mid-animation — e.g. during
// the settle phase after a drag-drop or checklist expand/collapse — where
// querying each card's bounding rect would return transitioning values.
function collectViewportAnchorColumnsFromLayout(args: {
	columns: readonly string[][];
	heightById: ReadonlyMap<string, number>;
	fallbackHeightPx: number;
	gapPx: number;
	grid: HTMLDivElement | null;
	overscanPx: number;
}): Map<string, number> {
	const next = new Map<string, number>();
	if (!args.grid || typeof window === 'undefined') return next;
	const gridTop = args.grid.getBoundingClientRect().top;
	const viewportTop = -Math.max(0, args.overscanPx);
	const viewportBottom = window.innerHeight + Math.max(0, args.overscanPx);
	for (let columnIndex = 0; columnIndex < args.columns.length; columnIndex++) {
		let y = 0;
		for (const noteId of args.columns[columnIndex] ?? []) {
			const height = args.heightById.get(noteId) ?? args.fallbackHeightPx;
			const noteTop = gridTop + y;
			const noteBottom = noteTop + height;
			if (noteBottom >= viewportTop && noteTop <= viewportBottom) {
				next.set(noteId, columnIndex);
			}
			y += height + args.gapPx;
		}
	}
	return next;
}

function buildColumnById(columns: readonly string[][]): Map<string, number> {
	const next = new Map<string, number>();
	for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
		for (const noteId of columns[columnIndex] ?? []) {
			next.set(noteId, columnIndex);
		}
	}
	return next;
}

function buildSiblingIndexById(columns: readonly string[][]): Map<string, number> {
	const next = new Map<string, number>();
	for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
		for (let siblingIndex = 0; siblingIndex < (columns[columnIndex] ?? []).length; siblingIndex++) {
			next.set(columns[columnIndex][siblingIndex], siblingIndex);
		}
	}
	return next;
}

function getColumnVirtualOverscan(columnCount: number, isCoarsePointer: boolean): number {
	if (isCoarsePointer) {
		return columnCount <= 2 ? 6 : 5;
	}
	if (columnCount >= 5) return 3;
	if (columnCount >= 3) return 4;
	return 5;
}

function readColumnSlots(layoutMap: Y.Map<unknown> | null, columnCount: number, itemCount: number): number[] | null {
	if (!layoutMap) return null;
	// Slot lengths only matter when they fully describe the visible layout; partial
	// or mismatched slot data is ignored so stale sync metadata never corrupts packing.
	const raw = layoutMap.get('columnSlots');
	if (!Array.isArray(raw)) return null;
	const slots = raw
		.map((value) => Number(value))
		.filter((value) => Number.isFinite(value))
		.map((value) => Math.max(0, Math.floor(value)));
	if (slots.length !== columnCount) return null;
	if (slots.reduce((sum, value) => sum + value, 0) !== itemCount) return null;
	return slots;
}

/**
 * Simple, safe column rebalancer: on each pass, move only the bottom-most
 * unlocked note of the tallest column to the shortest column.  Never touches
 * mid-column notes, so mid-grid cards never jump unexpectedly.
 *
 * Used after drag-drop (unlocked tail notes migrate) and after checklist
 * expand/collapse (only the last note of the expanded column may move).
 * Transient height oscillations (framer-motion) bypass this entirely.
 */
function rebalanceBottomNote(args: {
	columns: readonly string[][];
	heightOf: (id: string) => number;
	gapPx: number;
	fallbackHeightPx: number;
	lockedPrefixCounts?: readonly number[];
	minSpreadPx?: number;
	maxMoves?: number;
}): string[][] {
	const maxMoves = Math.max(0, args.maxMoves ?? 3);
	const minSpreadPx = Math.max(0, Math.round(args.minSpreadPx ?? Math.max(48, args.fallbackHeightPx * 0.45)));
	const lockedPrefixCounts = (args.lockedPrefixCounts ?? []).map((count) => Math.max(0, Math.floor(count)));
	let current = args.columns.map((col) => col.slice());

	for (let moveCount = 0; moveCount < maxMoves; moveCount++) {
		const currentHeights = computeColumnHeights(current, args.heightOf, args.gapPx);
		const currentSpread = getHeightSpread(currentHeights);
		if (currentSpread <= minSpreadPx) break;

		// Identify the single tallest and single shortest column.
		let tallestIdx = 0;
		let shortestIdx = 0;
		for (let i = 1; i < current.length; i++) {
			if ((currentHeights[i] ?? 0) > (currentHeights[tallestIdx] ?? 0)) tallestIdx = i;
			if ((currentHeights[i] ?? 0) < (currentHeights[shortestIdx] ?? 0)) shortestIdx = i;
		}
		if (tallestIdx === shortestIdx) break;

		// Only the absolute bottom-most unlocked note may migrate.
		const tallestColumn = current[tallestIdx] ?? [];
		const lockedCount = lockedPrefixCounts[tallestIdx] ?? 0;
		const bottomIdx = tallestColumn.length - 1;
		if (bottomIdx < lockedCount) break;

		const nextColumns = current.map((col) => col.slice());
		const [movedId] = nextColumns[tallestIdx].splice(bottomIdx, 1);
		nextColumns[shortestIdx].push(movedId);

		const nextHeights = computeColumnHeights(nextColumns, args.heightOf, args.gapPx);
		const nextSpread = getHeightSpread(nextHeights);
		// Only accept moves that strictly reduce the overall spread.
		if (nextSpread >= currentSpread) break;

		current = nextColumns;
	}

	return current;
}

function findNotePosition(columns: readonly string[][], noteId: string): { columnIndex: number; itemIndex: number } | null {
	for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
		const itemIndex = (columns[columnIndex] ?? []).indexOf(noteId);
		if (itemIndex >= 0) return { columnIndex, itemIndex };
	}
	return null;
}

function measureTailCutIndices(args: {
	columns: readonly string[][];
	changedNoteId: string;
	getItemRect: (id: string) => DOMRect | null;
	overscanPx: number;
}): number[] {
	const changedPosition = findNotePosition(args.columns, args.changedNoteId);
	if (!changedPosition) return args.columns.map(() => 0);
	const changedRect = args.getItemRect(args.changedNoteId);
	const cutoffY = changedRect ? changedRect.bottom + Math.max(0, args.overscanPx) : null;
	const fallbackCut = changedPosition.itemIndex + 1;

	return args.columns.map((column) => {
		let cut = Math.min(column.length, fallbackCut);
		if (cutoffY === null) return cut;
		for (let index = 0; index < column.length; index++) {
			const rect = args.getItemRect(column[index]);
			if (!rect) continue;
			if (rect.top <= cutoffY) {
				cut = Math.max(cut, index + 1);
				continue;
			}
			break;
		}
		return Math.min(column.length, cut);
	});
}

function packColumnsByHeightSeeded(args: {
	ids: readonly string[];
	columnCount: number;
	initialHeights: readonly number[];
	initialItemCounts: readonly number[];
	heightOf: (id: string) => number;
	gapPx: number;
}): string[][] {
	const cols = Math.max(1, args.columnCount);
	const columns: string[][] = Array.from({ length: cols }, () => []);
	const heights = Array.from({ length: cols }, (_, index) => args.initialHeights[index] ?? 0);
	const seedCounts = Array.from({ length: cols }, (_, index) => args.initialItemCounts[index] ?? 0);

	for (const id of args.ids) {
		let bestColumn = 0;
		let bestHeight = heights[0] ?? 0;
		for (let index = 1; index < cols; index++) {
			const nextHeight = heights[index] ?? 0;
			if (nextHeight < bestHeight) {
				bestHeight = nextHeight;
				bestColumn = index;
			}
		}

		columns[bestColumn].push(id);
		const cardHeight = args.heightOf(id);
		const hasExistingStack = seedCounts[bestColumn] > 0 || columns[bestColumn].length > 1;
		heights[bestColumn] = bestHeight + cardHeight + (hasExistingStack ? args.gapPx : 0);
	}

	return columns;
}

export type NoteGridCollaboratorFilter = {
	key: string;
	userId: string | null;
	label: string;
	email: string;
	avatar: string | null;
};

function createFallbackNoteSnapshot(id: string): VisibleNoteSnapshot {
	return {
		id,
		title: '',
		createdAt: 0,
		updatedAt: 0,
		collectionId: null,
		labelIds: [],
		reminderAt: null,
		isPinned: false,
		lastAccessedAt: '',
		trashed: false,
		archived: false,
	};
}

function createVisibleNoteSnapshotFromRenderSnapshot(note: WorkspaceRenderSnapshotNote): VisibleNoteSnapshot {
	return {
		id: note.id,
		title: note.title,
		createdAt: note.createdAt,
		updatedAt: note.updatedAt,
		collectionId: note.collectionId,
		labelIds: [...note.labelIds],
		reminderAt: note.reminderAt,
		isPinned: note.isPinned,
		lastAccessedAt: note.lastAccessedAt,
		trashed: note.trashed,
		archived: isArchivedHere(note.id, note.archived),
	};
}

function estimateUnmeasuredNoteHeightPx(noteId: string, maxCardHeightPx: number): number {
	// Cold-start browsers do not have measured heights yet. Derive a deterministic
	// per-note estimate so skeleton cards and first-pass masonry packing stay in
	// sync until real DOM measurements replace the estimate.
	const idHash = noteId.slice(-8).split('').reduce((acc, character) => (acc * 31 + character.charCodeAt(0)) | 0, 0x9e3779b9);
	return Math.min(maxCardHeightPx, 160 + (Math.abs(idHash) % 220));
}

function normalizeId(value: unknown): string {
	return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function uniqueIds(values: readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const value of values) {
		const id = normalizeId(value);
		if (!id || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}

function readRegistryIds(notesList: Y.Array<Y.Map<unknown>>): string[] {
	return uniqueIds(
		notesList
			.toArray()
			.map((row) => normalizeId(row.get('id')))
			.filter(Boolean)
	);
}

function readOrderIds(noteOrder: Y.Array<string>): string[] {
	return uniqueIds(noteOrder.toArray().map((value) => normalizeId(value)).filter(Boolean));
}

// Called when a note is unpinned to commit its current visual position (top of grid)
// into the canonical noteOrder. Without this, the card would animate back to wherever
// it sat before being pinned — which looks like the note is disappearing.
function moveNoteToFrontOfOrder(noteOrder: Y.Array<string>, noteId: string): void {
	const normalized = normalizeId(noteId);
	if (!normalized) return;
	const arr = noteOrder.toArray();
	const idx = arr.findIndex((id) => normalizeId(id) === normalized);
	if (idx <= 0) return; // already at front or not found — nothing to do
	const ydoc = (noteOrder as YArrayWithDoc<string>).doc;
	ydoc.transact(() => {
		noteOrder.delete(idx, 1);
		noteOrder.insert(0, [normalized]);
	});
}

/**
 * Self-healing: anything in the registry but missing from the order gets appended.
 *
 * Tagged as a RECONCILE, and that matters. This repair runs on every device, so when somebody
 * else's new note arrives it can be THIS device that writes the id into noteOrder - a local write,
 * which the pending-change rules would otherwise read as "this user added a note" and apply
 * instantly. That was the cause of "Meshuga created a note and it appeared immediately for
 * Daxton". The atomic write in `DocumentManager.createNote` closes the window that let it happen;
 * this tag makes the repair honest about what it is regardless.
 */
function ensureOrderContainsAllRegistryIds(noteOrder: Y.Array<string>, registryIds: readonly string[]): void {
	const current = new Set(readOrderIds(noteOrder));
	const missing = registryIds.filter((id) => !current.has(id));
	if (missing.length === 0) return;
	const ydoc = (noteOrder as YArrayWithDoc<string>).doc;
	ydoc.transact(() => {
		noteOrder.insert(noteOrder.length, missing);
	}, NOTE_ORDER_RECONCILE_ORIGIN);
}

function startOfWeek(date: Date): Date {
	const next = new Date(date);
	const day = next.getDay();
	const delta = day === 0 ? -6 : 1 - day;
	next.setDate(next.getDate() + delta);
	next.setHours(0, 0, 0, 0);
	return next;
}

function startOfMonth(date: Date): Date {
	const next = new Date(date);
	next.setDate(1);
	next.setHours(0, 0, 0, 0);
	return next;
}

function addDays(date: Date, days: number): Date {
	const next = new Date(date);
	next.setDate(next.getDate() + days);
	return next;
}

function addMonths(date: Date, months: number): Date {
	const next = new Date(date);
	next.setMonth(next.getMonth() + months);
	return next;
}

type GridNoteCardProps = {
	note: Note;
	docId: string | null;
	authUserId?: string | null;
	themeId: ThemeId;
	doc: Y.Doc;
	metaChips?: React.ReactNode;
	forcedHeightPx?: number;
	hasPendingSync: boolean;
	selected: boolean;
	isMoreMenuOpen: boolean;
	onOpen?: () => void;
	onAddReminder?: () => void;
	reminderAt?: string | null;
	onRestoreNote?: () => void;
	onAddCollaborator?: () => void;
	onAddImage?: () => void;
	/** Omitted in trash view, which is what drops the touch-only ellipsis and the long-press menu. */
	onMoreMenu?: (anchorRect?: { top: number; left: number; width: number; height: number } | null) => void;
	canEdit: boolean;
	allowChecklistItemInteractions?: boolean;
	allowLinkInteractions?: boolean;
	allowCompletedItemInteractions?: boolean;
	suppressContentInteractions?: boolean;
	bannerTitlePosition?: NoteCardBannerTitlePosition;
	isTrashView?: boolean;
	maxCardHeightPx: number;
	// Threaded purely so NoteCard's checklist row-pitch recomputes on a live
	// text-size change (see NoteCardProps.noteCardFontScale). Not part of the
	// old card-width height-estimation plumbing.
	noteCardFontScale?: number;
	isPlaceholder: boolean;
	initialLinkRecords?: React.ComponentProps<typeof NoteCard>['initialLinkRecords'];
	preserveControlShell?: boolean;
	isOverlayActiveCard?: boolean;
	layoutReady: boolean;
	debugTransitionTraceId?: string | null;
	dropSettling?: boolean;
	hideDuringDropSettle?: boolean;
	disablePositionLayout?: boolean;
	loadDrawingDoc?: (drawingId: string) => Promise<Y.Doc | null>;
	changeChipRow?: NoteChangeChipRow | null;
	changeChipLabel?: string;
	changeChipOverflowLabel?: string;
	changeChipKind?: NoteChangeOverlayKind;
	changeChipRemovedLabel?: string;
	changeChipRemovedFallbackLabel?: string;
	setItemElement: (id: string, node: HTMLDivElement | null) => void;
	setHandleElement: (id: string, node: HTMLDivElement | null) => void;
	useWholeCardDragHandle?: boolean;
	/** Select mode: 'off' outside it; otherwise whether this card is ticked. */
	pickState?: NotePickState;
	onTogglePick?: (noteId: string) => void;
	pickLabel?: string;
};

const GRID_LAYOUT_TRANSITION = { type: 'spring', stiffness: 700, damping: 50, mass: 0.8 } as const;
const GRID_DROP_SETTLE_TRANSITION = { type: 'spring', stiffness: 430, damping: 36, mass: 1 } as const;

const DragPreviewMarkup = React.memo(function DragPreviewMarkup(props: { markup: string }): React.JSX.Element {
	return <div className={styles.dragPreviewMarkup} aria-hidden="true" dangerouslySetInnerHTML={{ __html: props.markup }} />;
});

/**
 * Resolves CSS custom-property overrides for a note's color scheme.
 *
 * Priority: user-scoped preference override → legacy shared-doc fallback.
 * Explicit per-user clears also suppress the old shared-doc token.
 */
function getNoteColorVars(noteId: string, doc: Y.Doc, themeId: ThemeId): React.CSSProperties | undefined {
	const token = readEffectiveNoteColorToken(
		doc.getMap<any>('metadata'),
		getUserNoteColorToken(noteId),
		hasUserNoteColorPref(noteId)
	);
	if (!token) return undefined;
	const resolved = resolveThemeNoteColorModel(themeId).tokens[token];
	return {
		'--note-color-card-bg': resolved.cardBackground,
		'--note-color-header-bg': resolved.headerBackground,
		'--note-color-border': resolved.borderColor,
		'--note-color-text': resolved.textColor,
		'--note-color-muted': resolved.mutedTextColor,
		'--note-color-accent': resolved.accentColor,
	} as React.CSSProperties;
}


function splitIntoListColumns<T>(ids: readonly T[], cols: number): T[][] {
	if (cols <= 1) return [ids as T[]];
	const chunkSize = Math.ceil(ids.length / cols);
	return Array.from({ length: cols }, (_, i) => ids.slice(i * chunkSize, (i + 1) * chunkSize));
}

function flattenListColumns<T>(columns: readonly (readonly T[])[]): T[] {
	return columns.flatMap((column) => column);
}

function readChipOverlayAnchorRect(element: HTMLElement | null): { top: number; left: number; width: number; height: number } | null {
	if (!element) return null;
	// Use the full note-card shell for horizontal geometry so every chip dropdown
	// has the same width/centering, but keep the trigger button's vertical rect so
	// the panel opens directly below the chip row (or flips above that row).
	const triggerRect = element.getBoundingClientRect();
	const cardShell = element.closest('[data-note-content="true"]');
	const target = cardShell instanceof HTMLElement ? cardShell : element;
	const cardRect = target.getBoundingClientRect();
	return { top: triggerRect.top, left: cardRect.left, width: cardRect.width, height: triggerRect.height };
}

function renderMetaChipShell(
	icon: typeof faFolder | typeof faTag | typeof faUsers,
	count: number,
	label: string,
	colorStyle?: React.CSSProperties
): React.ReactNode {
	return (
		<span
			className={styles.noteChipButton}
			style={colorStyle}
			aria-label={label}
			onPointerDown={(event) => event.stopPropagation()}
			onClick={(event) => event.stopPropagation()}
		>
			<FontAwesomeIcon icon={icon} />
			<span>{count}</span>
		</span>
	);
}

function renderNoteMetaChips(args: {
	noteId: string;
	docId: string | null;
	doc: Y.Doc;
	sharedPlacement?: SharedNotePlacement | null;
	themeId: ThemeId;
	collectionPathById: Map<string, string>;
	labelById: Map<string, LabelRecord>;
	activeCollectionId?: string | null;
	activeLabelIds?: readonly string[];
	authUserId?: string | null;
	canEditNote: boolean;
	suspendAttachmentRemoteRefresh?: boolean;
	disableAttachmentInitialRemoteRefresh?: boolean;
	forceCloseAttachmentChip?: boolean;
	collaboratorSummary?: NoteCardCollaboratorSummary | null;
	snapshotShell?: WorkspaceRenderSnapshotNote | null;
	onOpenAttachmentBrowser?: (
		kind: NoteAttachmentBrowserKind,
		noteId: string,
		docId: string,
		title: string | undefined,
		canEdit: boolean
	) => void;
	/** colorStyle: the card's real colors at open time (see readInheritedNoteColorVars). */
	onToggleCollaboratorChip?: (noteId: string, colorStyle: React.CSSProperties | undefined, anchorRect: { top: number; left: number; width: number; height: number }) => void;
	onOpenMetadataChip?: (args: {
		noteId: string;
		kind: 'collection' | 'label';
		anchorRect: { top: number; left: number; width: number; height: number };
		entries: NoteMetaOverlayEntry[];
		colorStyle?: React.CSSProperties;
	}) => void;
	onAttachmentChipOpenStateChange?: (noteId: string, isOpen: boolean) => void;
	t: (key: string) => string;
	title?: string;
}): React.ReactNode | undefined {
	const note = readNoteFromDoc(args.doc, args.noteId);
	// A shared note's collectionId/labelIds live on the server-side placement row,
	// not this note's own Yjs metadata. args.sharedPlacement only resolves once the async
	// placements fetch lands. Without a fallback here, a refresh or a WS reconnect
	// briefly has sharedPlacement=null, collectionId/labelIds silently read from
	// this note's own (unset, for a shared note) metadata instead, and the chips
	// disappear entirely until the fetch completes — visible as a flash. The
	// note-id prefix reliably distinguishes "shared note, placement not loaded
	// yet" from "owned note, no placement expected" regardless of that race, so
	// fall back to the same persisted render snapshot already used below for
	// collaboratorCount/attachment counts instead of the note's own metadata.
	const isSharedPlacementNote = args.noteId.startsWith('shared-placement:');
	const collectionId = args.sharedPlacement
		? args.sharedPlacement.collectionId
		: isSharedPlacementNote
			? (args.snapshotShell?.collectionId ?? null)
			: note.collectionId;
	const labelIds = args.sharedPlacement
		? args.sharedPlacement.labelIds
		: isSharedPlacementNote
			? (args.snapshotShell?.labelIds ?? [])
			: note.labelIds;
	const collectionPath = collectionId ? args.collectionPathById.get(collectionId) ?? null : null;
	const labelItems = labelIds
		.map((labelId) => args.labelById.get(labelId) ?? null)
		.filter((label): label is LabelRecord => Boolean(label));
	// `undefined` vs `null` is doing real work here, not just TypeScript pedantry.
	// `undefined` = haven't checked yet this session, so fall back to the persisted
	// skeleton count and let the chip render before sync finishes. `null` = checked,
	// genuinely zero collaborators — and that must win outright, never fall back to
	// a stale skeleton count, or a note that lost its last collaborator ends up
	// stuck showing a chip that looks real but can never be clicked again.
	const collaboratorSummaryResolved = args.collaboratorSummary !== undefined;
	const fallbackCollaboratorCount = Math.max(0, args.snapshotShell?.collaboratorCount ?? 0);
	const collaboratorCount = collaboratorSummaryResolved
		? (args.collaboratorSummary?.count ?? 0)
		: fallbackCollaboratorCount;
	const noteType = String(args.doc.getMap('metadata').get('type') ?? '');
	const attachmentAllowedKinds: readonly NoteAttachmentBrowserKind[] | undefined = noteType === 'drawing'
		? ['links']
		: undefined;
	const allowsImages = !attachmentAllowedKinds || attachmentAllowedKinds.includes('images');
	const allowsLinks = !attachmentAllowedKinds || attachmentAllowedKinds.includes('links');
	const allowsDrawings = !attachmentAllowedKinds || attachmentAllowedKinds.includes('drawings');
	const allowsDocuments = !attachmentAllowedKinds || attachmentAllowedKinds.includes('documents');
	const attachmentShellCounts = args.snapshotShell?.attachmentCounts;
	const attachmentShellTotal =
		(allowsImages ? (attachmentShellCounts?.images ?? 0) : 0) +
		(allowsLinks ? (attachmentShellCounts?.links ?? 0) : 0) +
		(allowsDrawings ? (attachmentShellCounts?.drawings ?? 0) : 0) +
		(allowsDocuments ? (attachmentShellCounts?.documents ?? 0) : 0);
	const liveAttachmentTotal = args.docId
		? Math.max(
			attachmentShellTotal,
			// Include queued (offline) uploads in the gate so the chip row mounts even
			// before images are uploaded to the server.
			(allowsImages ? getCachedRemoteNoteImages(args.docId).length + getQueuedNoteImageCount(args.docId) : 0) +
			(allowsLinks ? Math.max(getCachedRemoteNoteLinks(args.docId).length, extractNoteLinksFromDoc(args.doc).length) : 0) +
			(allowsDrawings ? readDrawingLinkState(args.doc).drawingIds.length : 0) +
			// Queued uploads are already in this merged count, same idea as images above.
			(allowsDocuments ? getCachedNoteDocuments(args.docId).length : 0)
		)
		: 0;
	const showCollectionShell = Boolean(collectionId && !collectionPath);
	const showLabelShell = labelIds.length > 0 && labelItems.length === 0;
	const showCollaboratorShell = !collaboratorSummaryResolved && collaboratorCount > 0;
	if (!collectionPath && !showCollectionShell && labelItems.length === 0 && !showLabelShell && collaboratorCount <= 0 && (!args.docId || liveAttachmentTotal <= 0)) {
		return undefined;
	}
	const chipColorStyle = getNoteColorVars(args.noteId, args.doc, args.themeId);
	const collectionChipCount = collectionId ? '1' : null;
	const labelChipCount = `${labelItems.length}`;

	return (
		<>
			{collectionPath && collectionId ? (
				<button
					type="button"
					className={styles.noteChipButton}
					data-note-chip-trigger="true"
					style={chipColorStyle}
					onPointerDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						event.stopPropagation();
						const rect = readChipOverlayAnchorRect(event.currentTarget);
						if (!rect) return;
						args.onOpenMetadataChip?.({
							noteId: args.noteId,
							kind: 'collection',
							anchorRect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
							colorStyle: readInheritedNoteColorVars(event.currentTarget),
							entries: [{
								key: `collection:${collectionId}`,
								id: collectionId,
								label: formatCompactCollectionPath(collectionPath),
								fullLabel: collectionPath,
								kind: 'collection',
								active: args.activeCollectionId === collectionId,
								color: null,
							}],
						});
					}}
					aria-label={`Collection: ${collectionPath}`}
				>
					<FontAwesomeIcon icon={faFolder} />
					<span>{collectionChipCount}</span>
				</button>
			) : showCollectionShell && collectionChipCount ? (
				renderMetaChipShell(faFolder, 1, args.t('note.collection'), chipColorStyle)
			) : null}
			{labelItems.length > 0 ? (
				<button
					type="button"
					className={styles.noteChipButton}
					data-note-chip-trigger="true"
					style={chipColorStyle}
					onPointerDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						event.stopPropagation();
						const rect = readChipOverlayAnchorRect(event.currentTarget);
						if (!rect) return;
						args.onOpenMetadataChip?.({
							noteId: args.noteId,
							kind: 'label',
							anchorRect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
							colorStyle: readInheritedNoteColorVars(event.currentTarget),
							entries: labelItems.map((label) => ({
								key: `label:${label.id}`,
								id: label.id,
								label: label.name,
								kind: 'label',
								active: Boolean(args.activeLabelIds?.includes(label.id)),
								color: label.color ?? null,
							})),
						});
					}}
					aria-label={`Labels: ${labelChipCount}`}
				>
					<FontAwesomeIcon icon={faTag} />
					<span>{labelChipCount}</span>
				</button>
			) : showLabelShell ? (
				renderMetaChipShell(faTag, labelIds.length, args.t('note.labels'), chipColorStyle)
			) : null}
			{args.collaboratorSummary && args.collaboratorSummary.count > 0 ? (
				<button
					type="button"
					className={styles.noteChipButton}
					data-note-chip-trigger="true"
					style={chipColorStyle}
					onPointerDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						event.stopPropagation();
						const rect = readChipOverlayAnchorRect(event.currentTarget);
						if (!rect) return;
						args.onToggleCollaboratorChip?.(args.noteId, readInheritedNoteColorVars(event.currentTarget), {
							top: rect.top,
							left: rect.left,
							width: rect.width,
							height: rect.height,
						});
					}}
					aria-label={`${args.t('share.activeCollaborators')}: ${args.collaboratorSummary.count}`}
				>
					<FontAwesomeIcon icon={faUsers} />
					<span>{args.collaboratorSummary.count}</span>
				</button>
			) : showCollaboratorShell ? (
				renderMetaChipShell(faUsers, collaboratorCount, args.t('share.activeCollaborators'), chipColorStyle)
			) : null}
			{args.docId ? (
				<NoteAttachmentCountChip
					docId={args.docId}
					doc={args.doc}
					authUserId={args.authUserId}
					className={styles.noteChipButton}
					colorStyle={chipColorStyle}
					allowedKinds={attachmentAllowedKinds}
					initialCounts={attachmentShellCounts}
					forceClosed={args.forceCloseAttachmentChip}
					suspendRemoteRefresh={args.suspendAttachmentRemoteRefresh}
					disableInitialRemoteRefresh={args.disableAttachmentInitialRemoteRefresh}
					onOpenStateChange={(isOpen) => args.onAttachmentChipOpenStateChange?.(args.noteId, isOpen)}
					onOpenBrowser={(kind) => args.onOpenAttachmentBrowser?.(kind, args.noteId, args.docId || '', args.title, args.canEditNote)}
				/>
			) : null}
		</>
	);
}

const GridNoteCard = React.memo(function GridNoteCard(props: GridNoteCardProps): React.JSX.Element {
	React.useEffect(() => {
		debugNoteRender(props.note.id, {
			selected: props.selected,
			layoutReady: props.layoutReady,
			dropSettling: Boolean(props.dropSettling),
			isPlaceholder: props.isPlaceholder,
		});
	});

	const handleItemRef = React.useCallback(
		(node: HTMLDivElement | null) => {
			props.setItemElement(props.note.id, node);
		},
		[props.note.id, props.setItemElement]
	);

	const handleDragHandleRef = React.useCallback(
		(node: HTMLDivElement | null) => {
			props.setHandleElement(props.note.id, node);
		},
		[props.note.id, props.setHandleElement]
	);

	const handleCardContentRef = React.useCallback(
		(node: HTMLDivElement | null) => {
			if (!props.useWholeCardDragHandle) return;
			props.setHandleElement(props.note.id, node);
		},
		[props.note.id, props.setHandleElement, props.useWholeCardDragHandle]
	);

	return (
		<motion.div
			ref={handleItemRef}
			layout={props.disablePositionLayout ? false : 'position'}
			layoutId={props.disablePositionLayout ? undefined : props.note.id}
			initial={false}
			transition={
				props.layoutReady && !props.disablePositionLayout
					? {
						layout: props.dropSettling ? GRID_DROP_SETTLE_TRANSITION : GRID_LAYOUT_TRANSITION,
					}
					: { layout: { duration: 0 } }
			}
			className={[
				styles.item,
				props.isOverlayActiveCard ? styles.itemOverlayActive : '',
				props.hideDuringDropSettle ? styles.itemDropSettlingHidden : '',
				props.isPlaceholder ? styles.itemPlaceholder : '',
			]
				.filter(Boolean)
				.join(' ')}
			data-note-id={props.note.id}
		>
			<div
				ref={props.useWholeCardDragHandle ? handleCardContentRef : undefined}
				data-note-content="true"
				className={[
					props.selected ? styles.itemSelected : '',
				]
					.filter(Boolean)
					.join(' ')}
			>
				<NoteCard
					noteId={props.note.id}
					docId={props.docId || undefined}
					authUserId={props.authUserId}
					themeId={props.themeId}
					doc={props.doc}
					metaChips={props.metaChips}
					canEdit={props.canEdit}
					isPinned={props.note.isPinned}
					reminderAt={props.reminderAt}
					forcedHeightPx={props.forcedHeightPx}
					hasPendingSync={props.hasPendingSync}
					isMoreMenuOpen={props.isMoreMenuOpen}
					maxCardHeightPx={props.maxCardHeightPx}
					noteCardFontScale={props.noteCardFontScale}
					onOpen={props.onOpen}
					onAddReminder={props.onAddReminder}
					onRestoreNote={props.onRestoreNote}
					onAddCollaborator={props.onAddCollaborator}
					onAddImage={props.onAddImage}
					onMoreMenu={props.onMoreMenu}
					allowChecklistItemInteractions={props.allowChecklistItemInteractions}
					allowLinkInteractions={props.allowLinkInteractions}
					allowCompletedItemInteractions={props.allowCompletedItemInteractions}
					suppressContentInteractions={props.suppressContentInteractions}
					bannerTitlePosition={props.bannerTitlePosition}
					isTrashView={props.isTrashView}
					initialLinkRecords={props.initialLinkRecords}
					preserveControlShell={props.preserveControlShell}
					debugTransitionTraceId={props.debugTransitionTraceId}
					loadDrawingDoc={props.loadDrawingDoc}
					changeChipRow={props.changeChipRow}
					changeChipLabel={props.changeChipLabel}
					changeChipOverflowLabel={props.changeChipOverflowLabel}
					changeChipKind={props.changeChipKind}
					changeChipRemovedLabel={props.changeChipRemovedLabel}
					changeChipRemovedFallbackLabel={props.changeChipRemovedFallbackLabel}
					dragHandleRef={props.useWholeCardDragHandle ? undefined : handleDragHandleRef}
					useWholeCardDragHandle={props.useWholeCardDragHandle}
				/>
				{props.pickState && props.pickState !== 'off' ? (
					<NotePickOverlay
						picked={props.pickState === 'picked'}
						label={props.pickLabel ?? ''}
						onToggle={() => props.onTogglePick?.(props.note.id)}
					/>
				) : null}
			</div>
		</motion.div>
	);
});

function normalizeEmail(value: unknown): string {
	return String(value ?? '').trim().toLowerCase();
}

function collaboratorFilterKey(collaborator: { userId?: string | null; email?: string | null }): string {
	const userId = typeof collaborator.userId === 'string' ? collaborator.userId.trim() : '';
	if (userId) return `user:${userId}`;
	return `email:${normalizeEmail(collaborator.email)}`;
}

function snapshotToCollaboratorSummary(docId: string, snapshot: NoteShareCollaboratorSnapshot | null): NoteCardCollaboratorSummary | null {
	if (!snapshot) {
		return null;
	}
	const collaboratorsByKey = new Map<string, NoteCardCollaborator>();
	const upsertCollaborator = (candidate: NoteCardCollaborator | null): void => {
		if (!candidate) return;
		collaboratorsByKey.set(candidate.key, candidate);
	};
	const mapUserLike = (
		user: { id?: string | null; name?: string | null; email?: string | null; profileImage?: string | null } | null | undefined,
		accessSource: 'direct' | 'workspace'
	): NoteCardCollaborator | null => {
		const label = String(user?.name || user?.email || user?.id || '').trim();
		const email = String(user?.email || '').trim();
		const userId = typeof user?.id === 'string' ? user.id : null;
		if (!label && !email) return null;
		return {
			key: collaboratorFilterKey({ userId, email }),
			userId,
			name: label || email,
			email,
			avatar: user?.profileImage ?? null,
			accessSource,
		};
	};

	upsertCollaborator(mapUserLike(snapshot.sharedBy, 'direct'));
	for (const collaborator of snapshot.collaborators ?? []) {
		upsertCollaborator(mapUserLike({
			id: collaborator.userId,
			name: collaborator.user?.name,
			email: collaborator.user?.email,
			profileImage: collaborator.user?.profileImage,
		}, collaborator.accessSource === 'workspace' ? 'workspace' : 'direct'));
	}
	const collaborators = Array.from(collaboratorsByKey.values()).sort((left, right) => left.name.localeCompare(right.name));
	if (collaborators.length === 0) return null;
	return { docId, collaborators, count: collaborators.length };
}

function collaboratorMatchesFilter(summary: NoteCardCollaboratorSummary | null | undefined, filter: NoteGridCollaboratorFilter | null | undefined): boolean {
	if (!summary || !filter) return false;
	return summary.collaborators.some((collaborator) => collaborator.key === filter.key);
}

function preventChipOverlayRowPressBubble(event: React.SyntheticEvent): void {
	// Overlay rows need to stop the press from reaching the card beneath them, but
	// must still complete their own click so filter actions continue to fire.
	event.stopPropagation();
}

function collaboratorAvatarFallback(name: string): string {
	const value = String(name || '').trim();
	if (!value) return '?';
	return value.slice(0, 1).toUpperCase();
}

function setChecklistCompletedState(doc: Y.Doc, completed: boolean): void {
	const checklist = doc.getArray<Y.Map<unknown>>('checklist');
	if (checklist.length === 0) return;
	doc.transact(() => {
		for (const item of checklist.toArray()) {
			item.set('completed', completed);
		}
	});
}

export function NoteGrid(props: NoteGridProps): React.JSX.Element {
	const { t } = useI18n();
	React.useSyncExternalStore(subscribeNoteColorPrefs, getUserNoteColorPrefsSnapshot, getUserNoteColorPrefsSnapshot);
	const noteBannerPrefsSnapshot = React.useSyncExternalStore(subscribeNoteBannerPrefs, getUserNoteBannerPrefsSnapshot, getUserNoteBannerPrefsSnapshot);
	const pinPrefsSnapshot = React.useSyncExternalStore(subscribeNotePinPrefs, getNotePinPrefsSnapshot, getNotePinPrefsSnapshot);
	const manager = useDocumentManager();
	const connection = useConnectionStatus();
	const isDevBuild =
		(typeof (import.meta as any).env !== 'undefined' && (import.meta as any).env.DEV) ||
		(typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production');
	const startupDebugEnabled = isDevBuild || isDebugLoggingEnabled();
	const transitionDebugEnabled = Boolean(props.debugTransitionTraceId) && isViewTransitionDebugEnabled();
	const resolveMediaDocId = React.useCallback((noteId: string): string => {
		// Guard first: manager.resolveRoomName() never throws for unregistered aliases
		// — it falls back to `${activeWorkspaceId}:${rawNoteId}`, producing an invalid
		// docId like `workspaceId:shared-placement:uuid`. Callers with a placement
		// should use placement.roomId directly; this fallback must not be called.
		if (noteId.startsWith('shared-placement:')) return '';
		try {
			return manager.resolveRoomName(noteId);
		} catch {
			return props.activeWorkspaceId ? `${props.activeWorkspaceId}:${noteId}` : '';
		}
	}, [manager, props.activeWorkspaceId]);
	// Shared notes are mounted into the grid by alias ID so the receiver can open
	// them like local notes while the DocumentManager still resolves them back to
	// the source room via the alias map maintained by App. Position now comes
	// from noteOrder itself (reconciled in App.tsx's refreshNoteShareState) —
	// this list is only used for lookups (sharedNoteIdSet / sharedPlacementByAlias
	// below), not for building orderedIds.
	const sharedNoteIds = React.useMemo(() => (props.sharedNotes ?? []).map((note) => note.aliasId), [props.sharedNotes]);
	const sharedNoteIdSet = React.useMemo(() => new Set(sharedNoteIds), [sharedNoteIds]);
	const sharedAliasSignature = React.useMemo(
		() => (props.sharedNotes ?? []).map((note) => `${note.aliasId}:${note.roomId}:${note.role}`).sort().join('|'),
		[props.sharedNotes]
	);

	// all docs are loaded → the startup splash can fade out and layout animations can start.
	const [allDocsLoaded, setAllDocsLoaded] = React.useState(false);
	// Prevents allDocsLoaded from reverting to false after the initial load completes
	// (e.g. creating a new note later should not restart the startup gate).
	const initialLoadCompleteRef = React.useRef(false);
	// On fresh login, IDB docs hydrate almost instantly (empty IDB), but content
	// arrives later over WebSocket. Keep the shimmer up until the registry room
	// has completed its first WS sync so cards render with real content heights.
	// Once true it stays true for the active workspace load and is rearmed on
	// workspace/view changes.

	// Suppress framer-motion layout animations until all docs are loaded and two
	// paint frames have passed (so cards settle before springs can fire).
	const [layoutReady, setLayoutReady] = React.useState(false);
	const [initialDataSettled, setInitialDataSettled] = React.useState(false);
	const [initialLayoutSettled, setInitialLayoutSettled] = React.useState(false);
	const [startupLayoutAnimationsReady, setStartupLayoutAnimationsReady] = React.useState(false);
	const readyNotifiedRef = React.useRef(false);
	/** True once the first viewportCapacity-worth of cards are measured and stable. Drives onViewportReady. */
	// Never initialise to true: an immediately-true state causes onViewportReady to
	// fire on mount before the App.tsx workspace-switch effect has shown the splash,
	// setting viewportReadyNotifiedRef=true and blocking any later fire when the data
	// is genuinely ready.  The viewportLayoutSettled effect drives this to true quickly
	// (within a couple of async ticks + 2 rAFs) once noteOrder and docs are available.
	const [viewportLayoutSettled, setViewportLayoutSettled] = React.useState(false);
	const viewportReadyNotifiedRef = React.useRef(false);
	const startupDebugSnapshotRef = React.useRef<string>('');
	/**
	 * How long the PREVIOUS startup blocker held, measured on the client.
	 *
	 * Not derivable from the log's own timestamps: client events are batched on a 400ms flush
	 * interval and stamped server-side on receipt, so any duration worked out from them is
	 * quantised to the flush and skewed by the round trip. This is measured where the transition
	 * actually happens.
	 *
	 * It answers the one question a startup report could not: not "what is it waiting for now"
	 * (the blocker string already said that) but "what did it wait on, and for how long". The
	 * splash releasing too early on a slow connection turned out to be the 5s stall timeout
	 * overriding `waiting-registry-ws-sync`, which is invisible in a snapshot that only ever
	 * shows the CURRENT state.
	 */
	const lastBlockerTransitionRef = React.useRef<{ from: string; heldMs: number } | null>(null);
	const blockerStartedAtRef = React.useRef<{ blocker: string; at: number }>({ blocker: '', at: 0 });

	// ── Shimmer guard: 200 ms grace period after registry WS sync ────────
	// When registryWsSynced first fires, Yjs note-order data may not have
	// propagated to React's orderedIds in the same render cycle. Hold the
	// shimmer for up to 200 ms so notes can arrive before we conclude the
	// workspace is genuinely empty. Without this, a fresh login can briefly
	// show an empty grid then flood with cards — the "chaotic grid" bug.
	const [wsSyncJustFired, setWsSyncJustFired] = React.useState(false);
	const prevRegistryWsSyncedRef = React.useRef(connection.registryWsSynced);
	React.useEffect(() => {
		const prev = prevRegistryWsSyncedRef.current;
		prevRegistryWsSyncedRef.current = connection.registryWsSynced;
		if (connection.registryWsSynced && !prev) {
			setWsSyncJustFired(true);
			const id = setTimeout(() => setWsSyncJustFired(false), 200);
			return () => clearTimeout(id);
		}
		if (!connection.registryWsSynced) {
			setWsSyncJustFired(false);
		}
	}, [connection.registryWsSynced]);

	// ── Shimmer guard: stall watchdog ────────────────────────────────────
	// How long NOTHING may arrive before the grid stops waiting for every note's document
	// (allDocsLoaded). Counted from the last progress, not from the start: see the effect below
	// loadedNoteCount.
	//
	// This was a fixed 5s from the start of the wait, with the note "5 s covers even very slow
	// connections". It did not cover localhost: measured on a real account on a fresh install, one
	// note takes 6.5s to arrive on average and up to 27s, so it fired on every cold boot and the
	// splash lifted onto skeletons. The screen no longer depends on it (viewportLayoutSettled waits
	// for the cards ON screen to be drawable, from a document or the digest), so all this decides
	// now is when "every note is here" may stop being waited for: layout animations, onReady.
	//
	// 20s of silence matches the splash's own watchdog in App.tsx (STARTUP_STALL_MS) and its
	// reasoning: a slow connection that is still delivering never trips it, a dead one releases in
	// 20s. Too short fails towards claiming everything has loaded while notes are still on their
	// way; too long only keeps card animations off for longer on a dead connection.
	const SHIMMER_STALL_TIMEOUT_MS = 20000;

// ── Deciding which notes get a live connection ───────────────────────────────
//
// How long scrolling has to STOP before we act on what is on screen.
//
// Without this, a fast flick down the grid sweeps the viewport across every note
// and asks for a connection for each one — the exact stampede this whole change
// exists to stop, just triggered by scrolling instead of by booting.
//
// The first attempt at this timed each CARD holding still instead, and it did not
// work: measured on a dev server, scrolling the grid rapidly without pausing still
// flooded the server with room loads. The reason is that `rootMargin` is a whole
// viewport tall, so a card entering that band stays intersecting for roughly two
// screen-heights of travel — comfortably longer than any per-element window, even
// at flick speed. The element was never the thing holding still. The SCROLL is.
//
// So: the visible set is tracked continuously and accurately, and acting on it is
// deferred until the scroll goes quiet. A flick now costs nothing no matter how
// long each card spends inside the margin.
const SCROLL_IDLE_PUBLISH_MS = 250;

// How far outside the viewport still counts as "on screen", as a fraction of
// viewport height. Connecting slightly ahead of arrival means a note is already
// synced by the time you can read it, instead of visibly updating once you get
// there.
//
// A full screen in both cases, and the phone value is a REVERSION — 1.21.7 cut it
// to 0.5 to shorten the connect queue, and that was the wrong trade.
//
// What the lookahead actually buys is not speed, it is that a card connects and
// settles to its final height BEFORE it scrolls into view. Halve it and the card
// arrives first and resizes while the user is looking at it, which is visible and
// reads as the grid twitching. Measured by the user on 1.21.7: "some note height
// shifting happening when scrolling the grid".
//
// It costs much less than it did a version ago, because `connectRoomNow` connects
// the note you open immediately and no longer depends on the rest of the batch
// being short — so queue position for off-screen cards stopped being the thing
// standing between the user and their data.
//
// This does NOT fix the first screenful on a cold boot, or a note that changes
// while you are already looking at it. Only freezing the card height does (the
// Google Keep treatment, step 4 in the plan).
const VIEWPORT_CONNECT_OVERSCAN_RATIO_COARSE = 1;
const VIEWPORT_CONNECT_OVERSCAN_RATIO_FINE = 1;

// How many of your most recently opened notes stay connected wherever they are.
//
// This is here because people put their most-used notes at the TOP and the BOTTOM
// of the grid — the two fastest places to reach — and a purely viewport-driven
// pool would leave the bottom ones cold until you scrolled to them. Seeding from
// lastAccessedAt costs no new tracking (it is already in every note's metadata,
// and documents are still loaded eagerly from IndexedDB, so it is known at ~390 ms
// before any socket decision is made) and makes the behaviour identical on every
// launch rather than depending on what you happened to scroll past.
//
// These sort BEHIND everything on screen (see connectionRank in DocumentManager),
// so they cost the visible notes nothing in queue position — only in total batch
// size, which is why this is 5 rather than 8.
const RECENT_CONNECTION_SEED_COUNT = 5;
	// Set by the stall watchdog further down (it counts progress, so it has to sit below
	// loadedNoteCount and unresolvedOrderedIds).
	const [shimmerStalled, setShimmerStalled] = React.useState(false);
	React.useEffect(() => {
		if (!props.enableLayoutAnimations) return;
		if (!allDocsLoaded) return; // wait for shimmer to finish before enabling springs
		if (layoutReady) return;
		// Two rAFs:
		// - rAF #1: wait for React commit + first paint
		// - rAF #2: wait one more frame so layout is stable, then enable springs
		let raf2 = 0;
		const raf1 = requestAnimationFrame(() => {
			raf2 = requestAnimationFrame(() => setLayoutReady(true));
		});
		return () => {
			cancelAnimationFrame(raf1);
			if (raf2) cancelAnimationFrame(raf2);
		};
	}, [props.enableLayoutAnimations, allDocsLoaded, layoutReady]);

	// Measured card heights, keyed by note id (seeded from the per-device height
	// cache on load). Declared here because getEstimatedNoteHeight below reads it.
	const noteHeightByIdRef = React.useRef<Map<string, number>>(new Map());

	// Prefer a height we have actually measured for this note over the generic
	// estimate. This feeds the virtualizer's estimateSize, which is what decides
	// each column's total height and every item's scroll offset.
	//
	// It used to return the generic estimate unconditionally, even for notes whose
	// real height was already sitting in noteHeightByIdRef (measured earlier this
	// session, or seeded from the per-device height cache on load). So the
	// virtualizer laid the column out from guesses, and then every card that
	// scrolled into view reported its real size through measureElement, shifting
	// the total size and every offset below it — cards visibly sliding up and down
	// as you scroll. The packer had this right all along (see packedHeightLookup
	// just below, same fallback chain); only the virtualizer was left guessing.
	//
	// Note what this is NOT: it does not withhold or delay a measurement. Gating
	// measureElement to stop oscillation is what broke virtualization and drag in
	// 1.11.1. This only improves the starting estimate; real measurements still
	// flow through untouched and still win.
	//
	// Reading the ref inside keeps this callback's identity stable, which matters:
	// a new estimateSize identity makes the virtualizer recompute.
	const getEstimatedNoteHeight = React.useCallback(
		(noteId: string): number => {
			const measured = noteHeightByIdRef.current.get(noteId);
			if (measured !== undefined) return measured;
			const estimate = estimateUnmeasuredNoteHeightPx(noteId, props.maxCardHeightPx);
			recordScrollDiagEstimate(noteId, estimate);
			return estimate;
		},
		[props.maxCardHeightPx]
	);
	const packedHeightLookup = React.useMemo<Pick<ReadonlyMap<string, number>, 'get'>>(
		() => ({
			get: (noteId: string) => noteHeightByIdRef.current.get(noteId) ?? getEstimatedNoteHeight(noteId),
		}),
		[getEstimatedNoteHeight]
	);

	const pendingSyncNoteIds = React.useMemo(() => new Set(connection.pendingSyncNoteIds), [connection.pendingSyncNoteIds]);
	// Stable primitive signature for use as effect dep.  The Set object above is a new
	// reference whenever `connectionSnapshot` is emitted (even if content is identical),
	// which would cause the collaborator sync effect to re-run spuriously every time the
	// Yjs WS connection state changes (e.g., offline → connecting → synced).
	// DocumentManager already sorts the IDs, so a plain join produces a deterministic key.
	const pendingSyncNoteIdsSignature = React.useMemo(
		() => connection.pendingSyncNoteIds.join('|'),
		[connection.pendingSyncNoteIds],
	);
	// `null` here means "resolved this session (cache or live sync) to zero
	// collaborators" — a real, confirmed answer. A key that's simply absent means
	// "haven't checked yet," and should still fall back to the persisted
	// render-snapshot skeleton. These used to be the same thing (a plain omission
	// collapsed both into "missing"), which is exactly how a note that genuinely
	// lost its last collaborator ended up rendering a chip that looked normal and
	// did nothing when clicked — forever, since the stale skeleton count never had
	// a reason to go away. Took a multi-day repro and a dedicated investigation to
	// actually pin down; don't collapse this distinction again.
	const [collaboratorSummariesByNoteId, setCollaboratorSummariesByNoteId] = React.useState<Record<string, NoteCardCollaboratorSummary | null>>({});
	const [openCollaboratorChip, setOpenCollaboratorChip] = React.useState<{
		noteId: string;
		anchorRect: { top: number; left: number; width: number; height: number };
		colorStyle?: React.CSSProperties;
	} | null>(null);
	const [openMetadataChip, setOpenMetadataChip] = React.useState<{
		noteId: string;
		kind: 'collection' | 'label';
		anchorRect: { top: number; left: number; width: number; height: number };
		entries: NoteMetaOverlayEntry[];
		colorStyle?: React.CSSProperties;
	} | null>(null);
	const [openAttachmentChipNoteId, setOpenAttachmentChipNoteId] = React.useState<string | null>(null);
	const [latchedOverlayNoteId, setLatchedOverlayNoteId] = React.useState<string | null>(null);
	const isCoarsePointer = useIsCoarsePointer();
	const collaboratorOverlayPanelRef = React.useRef<HTMLDivElement | null>(null);
	const collaboratorOverlayListRef = React.useRef<HTMLDivElement | null>(null);
	const metadataOverlayPanelRef = React.useRef<HTMLDivElement | null>(null);
	const collaboratorTouchYRef = React.useRef<number | null>(null);
	const collaboratorBackStatePushedRef = React.useRef(false);
	const chipInteractionGuardTimerRef = React.useRef<number>(0);
	const overlayReleaseTimerRef = React.useRef<number>(0);
	const suppressGridOpenUntilRef = React.useRef(0);
	const suppressNoteCardInteractionUntilRef = React.useRef(0);
	const [isChipInteractionGuardActive, setIsChipInteractionGuardActive] = React.useState(false);

	const [notesList, setNotesList] = React.useState<Y.Array<Y.Map<unknown>> | null>(null);
	const [noteOrder, setNoteOrder] = React.useState<Y.Array<string> | null>(null);
	const [noteLayout, setNoteLayout] = React.useState<Y.Map<unknown> | null>(null);

	// ── Height cache: load stored heights from localStorage on mount ───────
	// Seeding noteHeightByIdRef before the first render ensures masonry packing
	// uses correct heights immediately — no repack during hydration.
	const heightCacheLoadedRef = React.useRef(false);
	const heightSaveTimerRef = React.useRef<number>(0);

	// ── Yjs-backed note data ─────────────────────────────────────────────
	const [docsById, setDocsById] = React.useState<Record<string, Y.Doc>>({});
	const docsByIdRef = React.useRef<Record<string, Y.Doc>>({});
	const pendingDocLoadsRef = React.useRef<Set<string>>(new Set());
	const addLoadedDoc = useLoadedInBursts<Y.Doc>((loaded) => {
		setDocsById((previous) => ([...loaded].every(([id, doc]) => previous[id] === doc) ? previous : { ...previous, ...Object.fromEntries(loaded) }));
	});
	const versionRef = React.useRef(0);
	const [metadataVersion, setMetadataVersion] = React.useState(0);
	// Held in a ref on purpose: the metadata observer effect above re-subscribes EVERY loaded
	// note's map when its dependencies change, so taking the callback as a dependency would tear
	// down and rebuild ninety-odd observers on any render that produced a new function identity.
	const onNoteTrashedRemotelyRef = React.useRef(props.onNoteTrashedRemotely);
	onNoteTrashedRemotelyRef.current = props.onNoteTrashedRemotely;
	const onWithheldNoteResolvedRef = React.useRef(props.onWithheldNoteResolved);
	onWithheldNoteResolvedRef.current = props.onWithheldNoteResolved;
	const onNoteRestoredRef = React.useRef(props.onNoteRestored);
	onNoteRestoredRef.current = props.onNoteRestored;
	// Read at call time by publishViewportRooms, which runs from observer callbacks and must keep
	// a stable identity.
	const withheldNoteIdsRef = React.useRef(props.withheldNoteIds);
	withheldNoteIdsRef.current = props.withheldNoteIds;
	const [layoutOrderIds, setLayoutOrderIds] = React.useState<string[]>([]);
	// Lazy-initialize layout state from the current viewport so the very first render
	// already uses the correct column count and card widths — eliminating the jarring
	// 2-column → N-column reflash that previously occurred during the skeleton phase.
	const [columnCount, setColumnCount] = React.useState<number>(() => {
		if (typeof window === 'undefined') return 2;
		return getGridLayoutForViewport(window.innerWidth, window.innerWidth, window.innerHeight).columnCount;
	});
	const [mobileCardWidthPx, setMobileCardWidthPx] = React.useState<number | null>(() => {
		if (typeof window === 'undefined') return null;
		return getGridLayoutForViewport(window.innerWidth, window.innerWidth, window.innerHeight).mobileCardWidthPx;
	});
	const [mobileGridGapPx, setMobileGridGapPx] = React.useState<number | null>(() => {
		if (typeof window === 'undefined') return null;
		return getGridLayoutForViewport(window.innerWidth, window.innerWidth, window.innerHeight).mobileGapPx;
	});
	const [mobileSectionBleedPx, setMobileSectionBleedPx] = React.useState<number>(() => {
		if (typeof window === 'undefined') return 0;
		return getGridLayoutForViewport(window.innerWidth, window.innerWidth, window.innerHeight).mobileSectionBleedPx;
	});
	const [sectionWidthPx, setSectionWidthPx] = React.useState<number>(() => {
		if (typeof window === 'undefined') return 0;
		return window.innerWidth;
	});
	const [noteHeightsVersion, setNoteHeightsVersion] = React.useState(0);
	const latestNoteHeightsVersionRef = React.useRef(0);
	const pendingCommittedVisibleOrderRef = React.useRef<string[] | null>(null);
	const appliedLayoutCacheKeyRef = React.useRef<string | null>(null);
	const sectionRef = React.useRef<HTMLElement | null>(null);
	const gridRef = React.useRef<HTMLDivElement | null>(null);
	const viewportAnchorColumnsRef = React.useRef<Map<string, number>>(new Map());
	const viewportAnchorSourceColumnsRef = React.useRef<string[][]>([]);
	const settledColumnByIdRef = React.useRef<Map<string, number>>(new Map());
	const settledSiblingIndexByIdRef = React.useRef<Map<string, number>>(new Map());
	const settledColumnsRef = React.useRef<string[][]>([]);
	const invalidatedNoteReasonsRef = React.useRef<Map<string, string>>(new Map());
	const recentlyMovedNoteIdsRef = React.useRef<Set<string>>(new Set());
	const expansionAffectedNoteIdsRef = React.useRef<Set<string>>(new Set());
	const lastRebalanceSuppressionReasonRef = React.useRef<string | null>(null);
	const repackReasonRef = React.useRef('initial-mount');
	const noteHeightBumpRafRef = React.useRef<number>(0);
	const noteCardLayoutRefreshRafRef = React.useRef<number>(0);
	const layoutSnapshotHeightSeedKeyRef = React.useRef<string | null>(null);
	const seededHeightNoteIdsRef = React.useRef<Set<string>>(new Set());


	// Seed height cache on first render from localStorage (before first pack).
	// Computed inline rather than via the layoutViewportBucket/layoutDensityKey
	// consts below, since this runs before those are declared and this block
	// only ever executes once per mount anyway (heightCacheLoadedRef guard) —
	// no benefit to memoizing a one-shot read. Must match noteHeightCacheFingerprint
	// used by the debounced save effect below exactly, or every load is a miss.
	if (!heightCacheLoadedRef.current) {
		heightCacheLoadedRef.current = true;
		if (props.deviceId) {
			const fingerprint = typeof window !== 'undefined'
				? `${getLayoutViewportBucket(window.innerWidth, window.innerHeight)}:${getLayoutDeviceType(window.innerWidth)}:${props.layoutDensityKey || 'default'}`
				: '';
			const cached = loadNoteHeightCache(props.deviceId, fingerprint);
			for (const [k, v] of cached) {
				noteHeightByIdRef.current.set(k, v);
				seededHeightNoteIdsRef.current.add(k);
			}
		}
	}
	const layoutViewportBucket = React.useMemo(
		() => typeof window !== 'undefined' ? getLayoutViewportBucket(window.innerWidth, window.innerHeight) : '0x0',
		[]
	);
	const layoutDeviceType = React.useMemo(
		() => typeof window !== 'undefined' ? getLayoutDeviceType(window.innerWidth) : 'desktop',
		[]
	);
	const layoutDensityKey = props.layoutDensityKey || 'default';
	const cachedLayoutSnapshot = React.useMemo(() => {
		if (!props.activeWorkspaceId) return null;
		return readNoteGridLayoutSnapshot({
			workspaceId: props.activeWorkspaceId,
			viewMode: props.viewMode ?? 'card',
			deviceType: layoutDeviceType,
			density: layoutDensityKey,
			viewportBucket: layoutViewportBucket,
		});
	}, [layoutDensityKey, layoutDeviceType, layoutViewportBucket, props.activeWorkspaceId, props.viewMode]);
	const cachedLayoutSnapshotSeedKey = cachedLayoutSnapshot
		? `${props.activeWorkspaceId}:${props.viewMode ?? 'card'}:${layoutDeviceType}:${layoutDensityKey}:${layoutViewportBucket}:${cachedLayoutSnapshot.savedAt}`
		: null;

	// Seed warm-load masonry with the last settled per-note rect heights from the
	// layout snapshot. Order/column slots alone are not enough; without the cached
	// heights, the first pack falls back to generic estimates and notes visibly
	// shuffle once live measurements arrive.
	if (cachedLayoutSnapshotSeedKey && layoutSnapshotHeightSeedKeyRef.current !== cachedLayoutSnapshotSeedKey) {
		layoutSnapshotHeightSeedKeyRef.current = cachedLayoutSnapshotSeedKey;
		for (const rect of cachedLayoutSnapshot?.rects ?? []) {
			if (rect.height > 0) {
				noteHeightByIdRef.current.set(rect.noteId, Math.round(rect.height));
				seededHeightNoteIdsRef.current.add(rect.noteId);
			}
		}
	}
	const workspaceRenderSnapshot = React.useMemo(
		() => readWorkspaceRenderSnapshot(props.activeWorkspaceId),
		[props.activeWorkspaceId]
	);
	const workspaceRenderSnapshotNoteById = React.useMemo(
		() => new Map((workspaceRenderSnapshot?.notes ?? []).map((note) => [note.id, note] as const)),
		[workspaceRenderSnapshot]
	);
	// Notes this device last saw in the archive or the trash, when that's all it kept about them.
	const hiddenSince = React.useMemo(() => ({
		archived: new Set(workspaceRenderSnapshot?.archivedIds ?? []),
		trashed: new Set(workspaceRenderSnapshot?.trashedIds ?? []),
	}), [workspaceRenderSnapshot]);
	// Card shells the SERVER described, for notes this device has never downloaded.
	//
	// Without these, an ordered note with no live doc and no render snapshot renders as a skeleton
	// at estimateUnmeasuredNoteHeightPx() — a height derived by HASHING THE NOTE ID. That is the
	// "5 blank cards that then populate and resize" report: blank, and the wrong size, from a cache
	// that simply cannot contain a note it was never told about (the render snapshot is per-device
	// localStorage). See src/core/noteDigestStore.ts.
	const [noteDigestShellVersion, setNoteDigestShellVersion] = React.useState(0);
	React.useEffect(
		() => subscribeNoteDigestShells(() => setNoteDigestShellVersion((version) => version + 1)),
		[]
	);
	const digestShellById = React.useMemo(
		() => readNoteDigestShellById(props.activeWorkspaceId),
		// noteDigestShellVersion is the point: the digest usually lands a few hundred ms into a
		// boot, well after this grid first rendered, so without it the shells would sit in storage
		// unread until the next workspace switch.
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[props.activeWorkspaceId, noteDigestShellVersion]
	);
	const snapshotDocCacheRef = React.useRef<Map<string, { signature: string; doc: Y.Doc }>>(new Map());
	const snapshotDocById = React.useMemo(() => {
		const nextCache = new Map<string, { signature: string; doc: Y.Doc }>();
		const nextDocs = new Map<string, Y.Doc>();
		// Precedence is live doc > this device's measured snapshot > server digest shell, and it is
		// enforced HERE, by what this map contains, rather than by which cache was written last.
		// Write ordering was the first attempt and it failed: seeding shells into the render
		// snapshot got them wiped by the grid's own debounced write within a couple of hundred
		// milliseconds, because that snapshot is read once per workspace and rebuilt from live docs
		// plus the stale read. A read-time rule holds no matter who wrote when.
		const measuredNoteIds = new Set((workspaceRenderSnapshot?.notes ?? []).map((note) => note.id));
		const sources = [
			// Skipping ids the snapshot already covers avoids building a Y.Doc only to throw it away.
			// A shell that cannot draw anything is dropped, so the card keeps its shimmer instead
			// of rendering blank as "Untitled". Any entry in this map suppresses the skeleton
			// branch in renderGridCard, so an empty shell is strictly worse than no shell at all.
			// See digestShellCanRender for why metadata alone counts as "renderable" downstream.
			...Array.from(digestShellById.values()).filter(
				(shell) => !measuredNoteIds.has(shell.id) && digestShellCanRender(shell)
			),
			...(workspaceRenderSnapshot?.notes ?? []),
		];
		for (const note of sources) {
			const signature = JSON.stringify(note);
			const cached = snapshotDocCacheRef.current.get(note.id);
			const doc = cached && cached.signature === signature
				? cached.doc
				: createSnapshotDocFromWorkspaceRenderSnapshot(note);
			nextCache.set(note.id, { signature, doc });
			nextDocs.set(note.id, doc);
		}
		snapshotDocCacheRef.current = nextCache;
		return nextDocs;
	}, [digestShellById, workspaceRenderSnapshot]);
	React.useEffect(() => {
		if (!props.activeWorkspaceId) return;
		void logClientEvent(cachedLayoutSnapshot ? 'LAYOUT_CACHE_HIT' : 'LAYOUT_CACHE_MISS', {
			workspaceId: props.activeWorkspaceId,
			viewMode: props.viewMode ?? 'card',
			deviceType: layoutDeviceType,
			density: layoutDensityKey,
			viewportBucket: layoutViewportBucket,
		});
	}, [cachedLayoutSnapshot, layoutDensityKey, layoutDeviceType, layoutViewportBucket, props.activeWorkspaceId, props.viewMode]);

	// ── Viewport capacity estimate ────────────────────────────────────────
	// How many note cards can fit in the visible area? We only need this many
	// cards to be measured before calling onViewportReady (and hiding the splash).
	// noteHeightsVersion is intentionally a dep so the estimate improves as real
	// heights are measured — the first measurement is just the 180 px fallback.
	const viewportCapacity = React.useMemo(() => {
		const containerH = typeof window !== 'undefined' ? Math.max(window.innerHeight - 80, 400) : 600;
		if (props.viewMode === 'list' || props.viewMode === 'strip') {
			return Math.ceil(containerH / 56) + 5;
		}
		const heights = [...noteHeightByIdRef.current.values()];
		const avgH = heights.length > 0 ? heights.reduce((s, h) => s + h, 0) / heights.length : 180;
		const rows = Math.ceil(containerH / (avgH + 12)) + 1;
		return Math.max(rows * columnCount, columnCount * 3);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [columnCount, noteHeightsVersion, props.viewMode]);

	// ── Reset startup/readiness state on workspace / view-mode change ─────
	// NoteGrid stays mounted across workspace switches, so one-shot readiness refs
	// and settled flags must be explicitly rearmed for the next workspace.
	const prevVpWorkspaceRef = React.useRef(props.activeWorkspaceId);
	const prevVpViewModeRef = React.useRef(props.viewMode);
	React.useEffect(() => {
		const previousWorkspaceId = prevVpWorkspaceRef.current ?? undefined;
		const previousViewMode = prevVpViewModeRef.current;
		const wsChanged = previousWorkspaceId !== props.activeWorkspaceId;
		const vmChanged = previousViewMode !== props.viewMode;
		prevVpWorkspaceRef.current = props.activeWorkspaceId;
		prevVpViewModeRef.current = props.viewMode;
		if (!wsChanged && !vmChanged) {
			return;
		}
		if (wsChanged) {
			// NoteGrid stays mounted across workspace switches, so every startup gate
			// has to be rearmed here before App waits for the next viewport-ready paint.
			const snapIds = readNoteOrderSnapshot(props.activeWorkspaceId ?? '');
			readyNotifiedRef.current = false;
			viewportReadyNotifiedRef.current = false;
			initialLoadCompleteRef.current = false;
			setAllDocsLoaded(false);
			setInitialDataSettled(false);
			setInitialLayoutSettled(false);
			setStartupLayoutAnimationsReady(false);
			setViewportLayoutSettled(false);
			setLayoutReady(false);
			setShimmerStalled(false);
			// Clear stale column state from the previous workspace/view so
			// renderedIds starts empty rather than briefly showing old note IDs.
			setLayoutOrderIds([]);
			viewportAnchorColumnsRef.current = new Map();
			viewportAnchorSourceColumnsRef.current = [];
			settledColumnByIdRef.current = new Map();
			settledSiblingIndexByIdRef.current = new Map();
			settledColumnsRef.current = [];
		}
		// View changes should reuse the already-loaded docs and the last settled card
		// columns. Re-arming cold-start gates here brings back visible note movement.
		invalidatedNoteReasonsRef.current.clear();
		recentlyMovedNoteIdsRef.current.clear();
		expansionAffectedNoteIdsRef.current.clear();
		lastRebalanceSuppressionReasonRef.current = null;
		repackReasonRef.current = wsChanged ? 'workspace-change' : 'view-mode-change';
		if (wsChanged) debugWorkspaceSwitch(previousWorkspaceId, props.activeWorkspaceId ?? undefined);
		if (vmChanged) debugViewSwitch(String(previousViewMode), String(props.viewMode));
	}, [props.activeWorkspaceId, props.viewMode]);

	React.useEffect(() => {
		if (!initialLayoutSettled) return;
		setStartupLayoutAnimationsReady(true);
	}, [initialLayoutSettled]);

	const touchStartPointRef = React.useRef<{ x: number; y: number } | null>(null);
	const touchLastPointRef = React.useRef<{ x: number; y: number } | null>(null);
	const pendingTouchIntentRef = React.useRef(false);
	const touchScrollDetectedRef = React.useRef(false);
	const suppressTouchDragUntilRef = React.useRef(0);
	const touchLongPressTimerRef = React.useRef<number>(0);
	const coarseTouchDragGateRef = React.useRef(false);
	const touchSelectionLockRef = React.useRef<TouchSelectionLockSnapshot | null>(null);
	// ── More-menu state ──────────────────────────────────────────────────
	// Tracks which note's long-press more-menu is currently open (null = closed).
	const [moreMenuNoteId, setMoreMenuNoteId] = React.useState<string | null>(null);
	const [moreMenuAnchorRect, setMoreMenuAnchorRect] = React.useState<{ top: number; left: number; width: number; height: number } | null>(null);
	const [moreMenuOpenedByLongPress, setMoreMenuOpenedByLongPress] = React.useState(false);
	const [bannerPickerNoteId, setBannerPickerNoteId] = React.useState<string | null>(null);
	// Tell App when the banner picker opens or closes so it can hide the mobile FAB — see
	// onBannerPickerOpenChange in the props type. The cleanup reporting false matters as much as
	// the open case: if this grid unmounts while the picker is up (workspace switch, view change)
	// nothing else would ever send the closing signal, and the FAB would stay hidden for good.
	const reportBannerPickerOpen = props.onBannerPickerOpenChange;
	React.useEffect(() => {
		if (!reportBannerPickerOpen) return undefined;
		reportBannerPickerOpen(bannerPickerNoteId !== null);
		return () => reportBannerPickerOpen(false);
	}, [bannerPickerNoteId, reportBannerPickerOpen]);
	const isTrashView = Boolean(props.showTrashed);
	const isGridVisible = props.isVisible !== false;
	const previousGridVisibleRef = React.useRef(isGridVisible);
	const previousGridVisibilityDebugRef = React.useRef(isGridVisible);
	const transitionGridSnapshotRef = React.useRef('');

	React.useEffect(() => {
		const wasVisible = previousGridVisibleRef.current;
		previousGridVisibleRef.current = isGridVisible;
		if (!isGridVisible || wasVisible || !initialLayoutSettled || typeof window === 'undefined') return;
		if (transitionDebugEnabled && props.debugTransitionTraceId) {
			recordViewTransitionTrace(props.debugTransitionTraceId, 'NOTEGRID_RESTORE_GATE_START', {
				hostViewMode: props.debugHostViewMode ?? null,
				gridViewMode: props.viewMode ?? 'card',
				noteHeightsVersion,
			});
		}
		setStartupLayoutAnimationsReady(false);
		let raf2 = 0;
		const raf1 = window.requestAnimationFrame(() => {
			raf2 = window.requestAnimationFrame(() => {
				setStartupLayoutAnimationsReady(true);
				if (transitionDebugEnabled && props.debugTransitionTraceId) {
					recordViewTransitionTrace(props.debugTransitionTraceId, 'NOTEGRID_RESTORE_GATE_END', {
						hostViewMode: props.debugHostViewMode ?? null,
						gridViewMode: props.viewMode ?? 'card',
						noteHeightsVersion,
					});
				}
			});
		});
		return () => {
			window.cancelAnimationFrame(raf1);
			if (raf2) window.cancelAnimationFrame(raf2);
		};
	}, [initialLayoutSettled, isGridVisible, noteHeightsVersion, props.debugHostViewMode, props.debugTransitionTraceId, props.viewMode, transitionDebugEnabled]);

	React.useEffect(() => {
		if (!transitionDebugEnabled || !props.debugTransitionTraceId) return;
		const previousVisibility = previousGridVisibilityDebugRef.current;
		if (previousVisibility === isGridVisible) return;
		previousGridVisibilityDebugRef.current = isGridVisible;
		recordViewTransitionTrace(props.debugTransitionTraceId, 'NOTEGRID_VISIBILITY', {
			fromVisible: previousVisibility,
			toVisible: isGridVisible,
			hostViewMode: props.debugHostViewMode ?? null,
			gridViewMode: props.viewMode ?? 'card',
		});
	}, [isGridVisible, props.debugHostViewMode, props.debugTransitionTraceId, props.viewMode, transitionDebugEnabled]);

	React.useEffect(() => {
		if (moreMenuNoteId !== null) return;
		setMoreMenuOpenedByLongPress(false);
	}, [moreMenuNoteId]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		// ── Checklist collapse scroll compensation ─────────────────────────
		// Collapsing a completed-items dropdown shrinks the grid in a single
		// layout pass. If the user is scrolled deep enough that the new max
		// scroll falls above their current position, the browser clamps the
		// scroll offset and every visible card jumps. The buffer below must
		// already exist at the moment the DOM shrinks — it cannot be added
		// reactively — so it is reserved synchronously on the collapse event
		// (sized by the collapsing card, which always covers the shrink),
		// trimmed to the exact viewport overhang once the collapse has
		// painted, and ratcheted down to zero as the user scrolls away. The
		// buffer only ever shrinks and the scroll position is never written:
		// writing scrollTop to police a buffer fights platform momentum
		// scrolling and oscillates.
		let checklistScrollHost: HTMLElement | null = null;
		let checklistTrimTarget: EventTarget | null = null;
		let checklistTrimRaf = 0;
		let checklistSettleRaf = 0;
		const checklistSettleTimeouts: number[] = [];

		const readChecklistBufferPx = (section: HTMLElement): number => {
			const parsed = Number.parseFloat(section.style.paddingBottom || '');
			return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
		};

		// Mirrors findScrollableAncestor in NoteEditor.tsx. The grid usually
		// scrolls the page, but on the installed iOS PWA .test-harness-root is
		// its own overflow-y:auto container and window.scrollY never moves.
		const findChecklistScrollHost = (node: HTMLElement): HTMLElement | null => {
			let current = node.parentElement;
			while (current) {
				const overflowY = window.getComputedStyle(current).overflowY;
				const isScrollable = (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')
					&& current.scrollHeight > current.clientHeight + 1;
				if (isScrollable) return current;
				current = current.parentElement;
			}
			return null;
		};

		const readChecklistScrollMetrics = (): { scrollTop: number; clientHeight: number; scrollHeight: number } => {
			// checklistScrollHost is only resolved inside the collapse branch below;
			// fall back to the page scroller for any trim call that fires before a
			// collapse has ever set it (e.g. an expand-triggered trim on first use).
			const host = checklistScrollHost
				?? (document.scrollingElement as HTMLElement | null)
				?? document.documentElement;
			return { scrollTop: host.scrollTop, clientHeight: host.clientHeight, scrollHeight: host.scrollHeight };
		};

		const detachChecklistTrimListeners = (): void => {
			if (!checklistTrimTarget) return;
			checklistTrimTarget.removeEventListener('scroll', scheduleChecklistTrim);
			window.removeEventListener('resize', scheduleChecklistTrim);
			checklistTrimTarget = null;
		};

		const trimChecklistCollapseBuffer = (): void => {
			const section = sectionRef.current;
			if (!section) return;
			const currentBuffer = readChecklistBufferPx(section);
			if (currentBuffer <= 0) {
				detachChecklistTrimListeners();
				return;
			}
			const { scrollTop, clientHeight, scrollHeight } = readChecklistScrollMetrics();
			// How far the viewport bottom overhangs the real (buffer-excluded)
			// content — the exact buffer that keeps the current scroll position
			// valid without leaving any room to scroll further into it.
			const overhangPx = Math.max(0, Math.ceil(scrollTop + clientHeight - (scrollHeight - currentBuffer)));
			if (overhangPx >= currentBuffer) return; // only ever shrink the buffer
			section.style.paddingBottom = overhangPx > 0 ? `${overhangPx}px` : '';
			if (overhangPx <= 0) detachChecklistTrimListeners();
		};

		const scheduleChecklistTrim = (): void => {
			if (checklistTrimRaf) return;
			checklistTrimRaf = window.requestAnimationFrame(() => {
				checklistTrimRaf = 0;
				trimChecklistCollapseBuffer();
			});
		};

		const attachChecklistTrimListeners = (): void => {
			const target: EventTarget = checklistScrollHost ?? window;
			if (checklistTrimTarget === target) return;
			detachChecklistTrimListeners();
			checklistTrimTarget = target;
			target.addEventListener('scroll', scheduleChecklistTrim, { passive: true });
			window.addEventListener('resize', scheduleChecklistTrim);
		};

		const scheduleChecklistSettleTrims = (): void => {
			if (checklistSettleRaf) window.cancelAnimationFrame(checklistSettleRaf);
			// Double rAF so the collapse has committed and painted before the
			// first trim — trimming earlier would measure the pre-collapse height.
			checklistSettleRaf = window.requestAnimationFrame(() => {
				checklistSettleRaf = window.requestAnimationFrame(() => {
					checklistSettleRaf = 0;
					trimChecklistCollapseBuffer();
				});
			});
			for (const timeoutId of checklistSettleTimeouts) window.clearTimeout(timeoutId);
			checklistSettleTimeouts.length = 0;
			// Late passes: virtualized columns can adjust their trailing padding
			// a few frames after the collapse commit.
			for (const delayMs of [300, 1200]) {
				checklistSettleTimeouts.push(window.setTimeout(trimChecklistCollapseBuffer, delayMs));
			}
		};

		const handleNoteCardLayoutChange = (): void => {
			if (!repackReasonRef.current.startsWith('checklist-')) {
				repackReasonRef.current = 'note-card-layout-change';
			}
			if (noteCardLayoutRefreshRafRef.current) {
				window.cancelAnimationFrame(noteCardLayoutRefreshRafRef.current);
				debugRebalanceDebounced('note-card-layout-refresh-already-scheduled', {
					reason: repackReasonRef.current,
				});
			}
			noteCardLayoutRefreshRafRef.current = window.requestAnimationFrame(() => {
				noteCardLayoutRefreshRafRef.current = 0;
				// Card resizes change the grid's real height, so any active
				// collapse buffer may have become larger than needed.
				trimChecklistCollapseBuffer();
				setNoteHeightsVersion((version) => version + 1);
			});
		};
		const handleChecklistToggle = (event: Event): void => {
			const detail = (event as CustomEvent<{ noteId?: string; expanded?: boolean }>).detail;
			if (!detail?.noteId) return;
			repackReasonRef.current = detail.expanded ? 'checklist-expand' : 'checklist-collapse';
			expansionAffectedNoteIdsRef.current.add(detail.noteId);
			invalidatedNoteReasonsRef.current.set(detail.noteId, repackReasonRef.current);
			debugChecklistToggle(detail.noteId, Boolean(detail.expanded));
			const section = sectionRef.current;
			if (!section) return;
			if (detail.expanded) {
				// Expansion only grows the grid, and growth below the viewport
				// cannot move it — no buffer is needed. The added content also
				// shrinks the overhang of any buffer left from a prior collapse.
				scheduleChecklistTrim();
				return;
			}
			// Reserve the buffer before React commits the collapse: the space
			// must already exist when the DOM shrinks or the browser clamps the
			// scroll position first. The dropdown cannot be taller than its own
			// card, so the card's current height always covers the shrink.
			checklistScrollHost = findChecklistScrollHost(section);
			const card = section.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(detail.noteId)}"]`);
			const bufferPx = Math.max(
				readChecklistBufferPx(section),
				Math.ceil(card && card.offsetHeight > 0 ? card.offsetHeight : window.innerHeight / 2),
			);
			section.style.paddingBottom = `${bufferPx}px`;
			attachChecklistTrimListeners();
			scheduleChecklistSettleTrims();
		};
		const handleRichHeadingToggle = (event: Event): void => {
			const detail = (event as CustomEvent<{ noteId?: string; collapsed?: boolean }>).detail;
			if (!detail?.noteId) return;
			recordHeadingCollapseDebug('richHeadingToggleEvent', { noteId: detail.noteId, collapsed: detail.collapsed, surface: 'notegrid' });
		};
		const handleHeadingAnimationRefresh = (event: Event): void => {
			const detail = (event as CustomEvent<{ noteId?: string; collapsed?: boolean }>).detail;
			if (!detail?.noteId) return;
			const collapsed = detail.collapsed === true;
			recordHeadingCollapseDebug('animationRefreshEvent', { noteId: detail.noteId, collapsed: detail.collapsed, surface: 'notegrid' });
			repackReasonRef.current = collapsed ? 'heading-collapse' : 'heading-expand';
			expansionAffectedNoteIdsRef.current.add(detail.noteId);
			invalidatedNoteReasonsRef.current.set(detail.noteId, repackReasonRef.current);
		};
		window.addEventListener('freemannotes:note-card-layout-change', handleNoteCardLayoutChange as EventListener);
		window.addEventListener('freemannotes:checklist-toggle', handleChecklistToggle as EventListener);
		window.addEventListener('freemannotes:rich-heading-toggle', handleRichHeadingToggle as EventListener);
		window.addEventListener('freemannotes:rich-heading-animation-refresh', handleHeadingAnimationRefresh as EventListener);
		return () => {
			window.removeEventListener('freemannotes:note-card-layout-change', handleNoteCardLayoutChange as EventListener);
			window.removeEventListener('freemannotes:checklist-toggle', handleChecklistToggle as EventListener);
			window.removeEventListener('freemannotes:rich-heading-toggle', handleRichHeadingToggle as EventListener);
			window.removeEventListener('freemannotes:rich-heading-animation-refresh', handleHeadingAnimationRefresh as EventListener);
			if (noteCardLayoutRefreshRafRef.current) {
				window.cancelAnimationFrame(noteCardLayoutRefreshRafRef.current);
				noteCardLayoutRefreshRafRef.current = 0;
			}
			if (checklistTrimRaf) window.cancelAnimationFrame(checklistTrimRaf);
			if (checklistSettleRaf) window.cancelAnimationFrame(checklistSettleRaf);
			for (const timeoutId of checklistSettleTimeouts) window.clearTimeout(timeoutId);
			detachChecklistTrimListeners();
		};
	}, []);

	React.useEffect(() => {
		docsByIdRef.current = docsById;
	}, [docsById]);

	React.useEffect(() => {
		if (latestNoteHeightsVersionRef.current !== noteHeightsVersion) {
			recordHeadingCollapseDebug('heightVersionBump', { noteHeightsVersion });
			debugHeightVersionBump(repackReasonRef.current, { noteHeightsVersion });
		}
		latestNoteHeightsVersionRef.current = noteHeightsVersion;
	}, [noteHeightsVersion]);

	const scheduleMeasuredHeightRefresh = React.useCallback((): void => {
		if (typeof window === 'undefined') {
			setNoteHeightsVersion((version) => version + 1);
			return;
		}
		if (noteHeightBumpRafRef.current) {
			debugRebalanceDebounced('height-refresh-raf-already-scheduled', {
				reason: repackReasonRef.current,
			});
			window.cancelAnimationFrame(noteHeightBumpRafRef.current);
		}
		noteHeightBumpRafRef.current = window.requestAnimationFrame(() => {
			noteHeightBumpRafRef.current = 0;
			setNoteHeightsVersion((version) => version + 1);
		});
	}, []);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (!props.deviceId) return;
		if (!initialLayoutSettled) return;
		if (noteHeightByIdRef.current.size === 0) return;
		if (heightSaveTimerRef.current) {
			window.clearTimeout(heightSaveTimerRef.current);
		}
		// Must match the fingerprint formula in the mount-time load above exactly.
		const fingerprint = `${layoutViewportBucket}:${layoutDeviceType}:${layoutDensityKey}`;
		heightSaveTimerRef.current = window.setTimeout(() => {
			heightSaveTimerRef.current = 0;
			saveNoteHeightCache(props.deviceId!, fingerprint, noteHeightByIdRef.current);
		}, 250);
		return () => {
			if (heightSaveTimerRef.current) {
				window.clearTimeout(heightSaveTimerRef.current);
				heightSaveTimerRef.current = 0;
			}
		};
	}, [initialLayoutSettled, layoutDensityKey, layoutDeviceType, layoutViewportBucket, noteHeightsVersion, props.deviceId]);

	const handleMeasuredCardHeight = React.useCallback((noteId: string, height: number): void => {
		if (!isGridVisible) return;
		const normalizedHeight = Math.max(0, Math.round(height));
		if (!noteId || normalizedHeight <= 0) return;
		const previousMeasuredHeight = noteHeightByIdRef.current.get(noteId);
		if (previousMeasuredHeight === normalizedHeight) return;
		recordScrollDiagMeasure(noteId, previousMeasuredHeight, normalizedHeight);
		// Preserve higher-priority reasons set before the ResizeObserver fires.
		// A checklist toggle or a max-card-height preference change sets the reason
		// first; the ResizeObserver measurement arrives a tick later and must not
		// downgrade the reason to 'measured-card-height' (which suppresses rebalancing).
		const currentReason = repackReasonRef.current;
		const isHighPriorityReason =
			currentReason.startsWith('checklist-') ||
			currentReason === 'max-card-height-change';
		if (!isHighPriorityReason) {
			repackReasonRef.current = previousMeasuredHeight === undefined ? 'initial-measurement' : 'measured-card-height';
		}
		invalidatedNoteReasonsRef.current.set(noteId, repackReasonRef.current);
		recordHeadingCollapseDebug('noteMeasure', { noteId, height: normalizedHeight, previousHeight: previousMeasuredHeight ?? null, surface: 'notegrid' });
		debugNoteMeasure(noteId, normalizedHeight, previousMeasuredHeight);
		debugNoteHeightInvalidated(
			noteId,
			normalizedHeight,
			previousMeasuredHeight,
			previousMeasuredHeight === undefined ? 'initial-measurement' : 'measured-card-height'
		);
		if (transitionDebugEnabled && props.debugTransitionTraceId) {
			const measuredDoc = docsById[noteId] ?? manager.peekDoc(noteId) ?? snapshotDocById.get(noteId) ?? null;
			const noteType = String(measuredDoc?.getMap('metadata').get('type') ?? 'text') === 'checklist' ? 'checklist' : 'text';
			recordViewTransitionTrace(props.debugTransitionTraceId, 'NOTEGRID_CARD_HEIGHT_CHANGE', {
				noteId,
				noteType,
				previousHeight: previousMeasuredHeight ?? null,
				nextHeight: normalizedHeight,
				deltaHeight: previousMeasuredHeight == null ? null : normalizedHeight - previousMeasuredHeight,
				reason: previousMeasuredHeight === undefined ? 'initial-measurement' : 'measured-card-height',
				hostViewMode: props.debugHostViewMode ?? null,
				gridViewMode: props.viewMode ?? 'card',
			});
		}
		// ResizeObserver callbacks can land in bursts while images/fonts settle.
		// Coalesce those updates so masonry only repacks once per animation frame.
		noteHeightByIdRef.current.set(noteId, normalizedHeight);
		scheduleMeasuredHeightRefresh();
	}, [docsById, isGridVisible, manager, props.debugHostViewMode, props.debugTransitionTraceId, props.viewMode, scheduleMeasuredHeightRefresh, snapshotDocById, transitionDebugEnabled]);

	React.useEffect(() => {
		return () => {
			if (typeof window !== 'undefined') {
				if (noteHeightBumpRafRef.current) {
					window.cancelAnimationFrame(noteHeightBumpRafRef.current);
					noteHeightBumpRafRef.current = 0;
				}
				if (heightSaveTimerRef.current) {
					window.clearTimeout(heightSaveTimerRef.current);
					heightSaveTimerRef.current = 0;
				}
			}
		};
	}, []);

	const recalculateColumnCount = React.useCallback((): void => {
		if (typeof window === 'undefined') return;
		if (!isGridVisible) return;
		const containerWidth = sectionRef.current?.clientWidth ?? window.innerWidth;
		if (containerWidth <= 0) return;
		setSectionWidthPx((previous) => (previous === containerWidth ? previous : containerWidth));
		const next = getGridLayoutForViewport(containerWidth, window.innerWidth, window.innerHeight);
		if (
			columnCount !== next.columnCount ||
			mobileCardWidthPx !== next.mobileCardWidthPx ||
			mobileGridGapPx !== next.mobileGapPx ||
			mobileSectionBleedPx !== next.mobileSectionBleedPx
		) {
			repackReasonRef.current = 'viewport-width-change';
			debugLayoutInvalidation('VIEWPORT_WIDTH_CHANGE', {
				previousColumnCount: columnCount,
				nextColumnCount: next.columnCount,
			});
		}
		setColumnCount((previous) => (previous === next.columnCount ? previous : next.columnCount));
		setMobileCardWidthPx((previous) => (previous === next.mobileCardWidthPx ? previous : next.mobileCardWidthPx));
		setMobileGridGapPx((previous) => (previous === next.mobileGapPx ? previous : next.mobileGapPx));
		setMobileSectionBleedPx((previous) => (previous === next.mobileSectionBleedPx ? previous : next.mobileSectionBleedPx));
	}, [columnCount, isGridVisible, mobileCardWidthPx, mobileGridGapPx, mobileSectionBleedPx]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (!isGridVisible) return;
		recalculateColumnCount();
		const onResize = (): void => { recalculateColumnCount(); };
		window.addEventListener('resize', onResize);
		window.addEventListener('orientationchange', onResize);
		const section = sectionRef.current;
		const observer = section ? new ResizeObserver(() => recalculateColumnCount()) : null;
		if (section && observer) observer.observe(section);
		return () => {
			window.removeEventListener('resize', onResize);
			window.removeEventListener('orientationchange', onResize);
			observer?.disconnect();
		};
	}, [isGridVisible, recalculateColumnCount]);

	React.useEffect(() => {
		const onScroll = (): void => {
			if (dragManager.activeDragId) return;
			if (!pendingTouchIntentRef.current) return;
			touchScrollDetectedRef.current = true;
			pendingTouchIntentRef.current = false;
			coarseTouchDragGateRef.current = false;
			touchStartPointRef.current = null;
			touchLastPointRef.current = null;
			const selectionLock = touchSelectionLockRef.current;
			if (selectionLock && typeof document !== 'undefined') {
				document.documentElement.style.userSelect = selectionLock.htmlUserSelect;
				document.body.style.userSelect = selectionLock.bodyUserSelect;
				document.body.style.webkitUserSelect = selectionLock.bodyWebkitUserSelect;
				touchSelectionLockRef.current = null;
			}
			if (touchLongPressTimerRef.current && typeof window !== 'undefined') {
				window.clearTimeout(touchLongPressTimerRef.current);
				touchLongPressTimerRef.current = 0;
			}
			suppressTouchDragUntilRef.current = Date.now() + 200;
		};
		window.addEventListener('scroll', onScroll, { passive: true, capture: true });
		return () => {
			window.removeEventListener('scroll', onScroll, true);
		};
	}, []);

	const lockTouchSelection = React.useCallback((): void => {
		if (touchSelectionLockRef.current) return;
		if (typeof document === 'undefined') return;
		const html = document.documentElement;
		const body = document.body;
		touchSelectionLockRef.current = {
			htmlUserSelect: html.style.userSelect,
			bodyUserSelect: body.style.userSelect,
			bodyWebkitUserSelect: body.style.webkitUserSelect,
		};
		html.style.userSelect = 'none';
		body.style.userSelect = 'none';
		body.style.webkitUserSelect = 'none';
	}, []);

	const unlockTouchSelection = React.useCallback((): void => {
		const snapshot = touchSelectionLockRef.current;
		if (!snapshot || typeof document === 'undefined') return;
		const html = document.documentElement;
		const body = document.body;
		html.style.userSelect = snapshot.htmlUserSelect;
		body.style.userSelect = snapshot.bodyUserSelect;
		body.style.webkitUserSelect = snapshot.bodyWebkitUserSelect;
		touchSelectionLockRef.current = null;
	}, []);

	// ── Load Yjs data: notesList + noteOrder ─────────────────────────────
	React.useEffect(() => {
		let cancelled = false;
		(async () => {
			const [list, order, layout] = await Promise.all([manager.getNotesList(), manager.getNoteOrder(), manager.getNoteLayout()]);
			if (cancelled) return;
			setNotesList(list as unknown as Y.Array<Y.Map<unknown>>);
			setNoteOrder(order);
			setNoteLayout(layout);
		})();
		return () => { cancelled = true; };
	}, [manager]);

	// ── Subscribe to Yjs changes: notesList + noteOrder ──────────────────
	const subscribe = React.useCallback(
		(onStoreChange: () => void) => {
			if (!notesList || !noteOrder || !noteLayout) return () => {};
			const onChange = (): void => {
				versionRef.current += 1;
				onStoreChange();
			};
			notesList.observeDeep(onChange);
			noteOrder.observe(onChange);
			noteLayout.observe(onChange);
			return () => {
				notesList.unobserveDeep(onChange);
				noteOrder.unobserve(onChange);
				noteLayout.unobserve(onChange);
			};
		},
		[notesList, noteOrder, noteLayout]
	);

	const getSnapshot = React.useCallback(() => versionRef.current, []);
	const storeVersion = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

	// The attachment chip only mounts once renderNoteMetaChips decides a note has something
	// to show, and renderGridCard is memoised, so a note getting its first document (or losing
	// its last) sat there chipless until a reload. Re-render on those edges only: the documents
	// event fires for every refresh and upload tick, and nobody needs the grid redrawn for that.
	const [documentPresenceVersion, setDocumentPresenceVersion] = React.useState(0);
	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const hasDocumentsByDocId = new Map<string, boolean>();
		let pendingBump: number | null = null;
		const eventName = getNoteDocumentsChangedEventName();
		const onChanged = (event: Event): void => {
			const docId = (event as CustomEvent<{ docId?: string }>).detail?.docId;
			if (!docId) return;
			const hasDocuments = getCachedNoteDocuments(docId).length > 0;
			const previous = hasDocumentsByDocId.get(docId);
			hasDocumentsByDocId.set(docId, hasDocuments);
			// First sighting with nothing in it changes no chip, so don't redraw for it.
			if (previous === hasDocuments || (previous === undefined && !hasDocuments)) return;
			// Startup refreshes land in a burst; one redraw covers the lot.
			if (pendingBump != null) return;
			pendingBump = window.setTimeout(() => {
				pendingBump = null;
				setDocumentPresenceVersion((version) => version + 1);
			}, 100);
		};
		window.addEventListener(eventName, onChanged as EventListener);
		return () => {
			window.removeEventListener(eventName, onChanged as EventListener);
			if (pendingBump != null) window.clearTimeout(pendingBump);
		};
	}, []);

	React.useEffect(() => {
		const entries = Object.entries(docsById);
		if (entries.length === 0) return;
		const cleanups: Array<() => void> = [];
		for (const [noteId, doc] of entries) {
			const metadata = doc.getMap('metadata');
			const handler = (event: Y.YMapEvent<unknown>): void => {
				/**
				 * Somebody else trashing this note is a REMOVAL, and this is the only moment it can
				 * be caught.
				 *
				 * `trashNote` writes `metadata.trashed` and never touches `noteOrder`, so a
				 * trashing does not show up in the note-list diff at all - it arrives here, as an
				 * ordinary metadata change, and the card is then filtered out of `visibleIds`
				 * downstream. The `note-changed` metadata event would also tell us, but it is
				 * debounced 10s server-side: by then the card has already gone, and holding it
				 * afterwards would bring it BACK from the dead ten seconds later, which is a worse
				 * version of the jump this whole mechanism exists to prevent.
				 *
				 * So it has to be the instant the key flips, which means here, which means the
				 * grid has to hand it upward - attribution and the pending set both live in App.
				 */
				/**
				 * `action === 'update'` is the whole fix, and it is MEASURED rather than reasoned
				 * (scratchpad probe, reproduced in tests/yjs-metadata-change-semantics.test.js):
				 *
				 *     cold load of an already-trashed note -> action 'add',    oldValue undefined
				 *     a collaborator trashing it live      -> action 'update', oldValue false
				 *
				 * The old test was `keysChanged.has('trashed') && get('trashed') === true`, which
				 * is true in BOTH cases - so on any cold start every note that was already in the
				 * trash announced itself as a brand-new deletion. Seven of them came back as
				 * tombstones after a cache clear, with a sync chip demanding a flush for removals
				 * applied in an earlier session.
				 *
				 * Do not "simplify" this back to reading the current value. The key appearing and
				 * the key changing are different events and only one of them is news.
				 */
				const trashedChange = event.changes.keys.get('trashed');
				/**
				 * Coming back OUT of the trash. Same discriminator as going in, and for the same
				 * reason: on a cold load `trashed` arrives as action 'add' with value false, which
				 * is indistinguishable from a restore by value alone. Treating that as a restore
				 * would clear every legitimate edit chip on startup.
				 */
				if (
					trashedChange
					&& trashedChange.action === 'update'
					&& trashedChange.oldValue === true
					&& metadata.get('trashed') !== true
				) {
					onNoteRestoredRef.current?.(noteId);
				}
				if (
					trashedChange
					&& trashedChange.action === 'update'
					&& trashedChange.oldValue !== true
					&& metadata.get('trashed') === true
				) {
					// Trashing came out non-deterministic in testing: sometimes a tombstone,
					// sometimes the card simply disappearing with no chip at all. "No chip at all"
					// means no entry was created, and several places could swallow it, so this says
					// WHICH rather than inviting another guess from reading the source.
					recordPendingChangeTrace('trash-observed', {
						note: noteId.slice(0, 8),
						local: event.transaction.local,
						handler: Boolean(onNoteTrashedRemotelyRef.current),
					});
					onNoteTrashedRemotelyRef.current?.(noteId, {
						isLocalTransaction: event.transaction.local,
						origin: event.transaction.origin,
						// Written in the same transaction as the flag, so it is already here. No
						// waiting for the debounced event, and nothing to correlate by time.
						actorUserId: readNoteTrashedBy(doc),
					});
				}
				// Pin display is user-scoped via notePinPreferences; clearing legacy
				// metadata.isPinned on pin toggle must not rebuild every card snapshot.
				if (event.keysChanged.size === 1 && event.keysChanged.has('isPinned')) return;
				setMetadataVersion((version) => version + 1);
			};
			metadata.observe(handler);
			cleanups.push(() => metadata.unobserve(handler));
		}
		return () => {
			for (const cleanup of cleanups) cleanup();
		};
	}, [docsById]);

	const registryOrderedIds = React.useMemo<string[]>(() => {
		if (!noteOrder) {
			// IDB registry not yet hydrated — use the localStorage snapshot so skeleton
			// cards occupy the correct grid positions on the very first render.
			// Once the real Yjs data arrives (noteOrder becomes non-null) this branch
			// is never entered again and the actual registry order takes over.
			const snapshotIds = readNoteOrderSnapshot(props.activeWorkspaceId ?? '');
			const ids = uniqueIds([...snapshotIds, ...(workspaceRenderSnapshot?.orderedIds ?? [])]);
			return ids;
		}
		// If the live Y.Array is empty and the WS registry hasn't synced yet, the IDB
		// cache is empty (e.g. first visit to a freshly-imported workspace). Keep showing
		// the localStorage snapshot to avoid a blank flash while the WS sync catches up.
		if (noteOrder.length === 0 && !connection.registryWsSynced) {
			const snapshotIds = readNoteOrderSnapshot(props.activeWorkspaceId ?? '');
			const ids = uniqueIds([...snapshotIds, ...(workspaceRenderSnapshot?.orderedIds ?? [])]);
			if (ids.length > 0) {
				return ids;
			}
		}
		// noteOrder is the single source of truth for position — shared-note
		// references live in it too now (reconciled in App.tsx's
		// refreshNoteShareState), so an accepted share behaves identically to a
		// real note: same array, same drag-drop, same multi-device sync.
		const ids = uniqueIds(readOrderIds(noteOrder));
		return ids;
	}, [noteOrder, storeVersion, props.activeWorkspaceId, workspaceRenderSnapshot, connection.registryWsSynced]);

	/**
	 * The order the grid works from, with notes that arrived unseen from somebody else held back.
	 *
	 * `orderedIds` deliberately MEANS "the renderable order" from here down, and the raw registry
	 * order is `registryOrderedIds` above. Doing it this way round is what keeps packing,
	 * virtualization, measurement, snapshot persistence and the startup gates agreeing with each
	 * other - filtering at the render sites instead is how a note ends up counted by the layout but
	 * never drawn.
	 *
	 * **This cannot lose a note from the registry**, which was worth checking before doing it. The
	 * drag commit takes its base from the live Yjs array (`readOrderIds(noteOrder)`) and splices the
	 * visible subset's new order into it via `mergeVisibleOrderIntoFullOrder`, which passes
	 * everything outside that subset through untouched. It is the same mechanism that already makes
	 * dragging inside a search or collection filter safe.
	 */
	/**
	 * The last order this memo produced, used ONLY to recover the position of an id that has since
	 * left the registry. Assigned during render, which is safe here because it is a plain
	 * assignment of the value being returned - re-running the memo produces the same answer.
	 */
	const lastOrderedIdsRef = React.useRef<string[]>([]);
	const orderedIds = React.useMemo<string[]>(() => {
		const withheld = props.withheldNoteIds;
		const held = props.heldRemovedNoteIds;
		let result = registryOrderedIds;
		if (withheld && withheld.size > 0) {
			const selected = props.selectedNoteId;
			const filtered = registryOrderedIds.filter((id) => !withheld.has(id) || id === selected);
			// Same array identity when nothing was actually withheld, so the long memo chain below
			// does not churn for the common case.
			if (filtered.length !== registryOrderedIds.length) result = filtered;
		}
		const leaving = props.leavingNoteIds;
		if (leaving && leaving.size > 0) {
			const filtered = result.filter((id) => !leaving.has(id));
			if (filtered.length !== result.length) result = filtered;
		}
		/**
		 * A note that was DELETED or whose share was REVOKED is gone from the registry entirely, so
		 * it has to be put back or there is nothing to draw a tombstone from - and everything below
		 * it closes up, which is the move being prevented.
		 *
		 * Trashing does not need this: the id stays in the registry and is only filtered out
		 * downstream, handled by `keepNoteIds` on getVisibleNotes.
		 */
		if (held && held.size > 0) {
			result = reinsertIdsAtPreviousPositions(result, lastOrderedIdsRef.current, held);
		}
		lastOrderedIdsRef.current = result;
		return result;
	}, [registryOrderedIds, props.withheldNoteIds, props.leavingNoteIds, props.heldRemovedNoteIds, props.selectedNoteId]);

	const sharedPlacementByAlias = React.useMemo(
		() => new Map((props.sharedNotes ?? []).map((placement) => [placement.aliasId, placement] as const)),
		[props.sharedNotes]
	);

	const noteSnapshots = React.useMemo<VisibleNoteSnapshot[]>(() => {
		void pinPrefsSnapshot;
		return orderedIds.map((id) => {
			const liveDoc = docsById[id] ?? manager.peekDoc(id) ?? null;
			const doc = liveDoc && hasRenderableNoteContent(liveDoc) ? liveDoc : null;
			if (!doc) {
				// This device's own last render, else the server's digest shell. The shell matters
				// most on a fresh install, where there is no render of anything: without it every
				// note in the order counted as not trashed, not archived and dated 0 until its own
				// document arrived. Measured on a real account: 25 of its 27 shared notes were in
				// the trash, so the first screen opened full of them and then lost them one at a
				// time as each document landed, the whole grid closing up under each one.
				const snapshotNote = workspaceRenderSnapshotNoteById.get(id) ?? digestShellById.get(id);
				if (!snapshotNote) return { ...createFallbackNoteSnapshot(id), archived: hiddenSince.archived.has(id), trashed: hiddenSince.trashed.has(id) };
				const placement = sharedPlacementByAlias.get(id) ?? null;
				const docId = placement?.roomId || snapshotNote.docId || resolveMediaDocId(id);
				// Warm boot renders snapshot shells before live Yjs docs; pin tier must come
				// from user prefs, not legacy metadata.isPinned on the snapshot payload.
				return {
					...createVisibleNoteSnapshotFromRenderSnapshot(snapshotNote),
					isPinned: resolveUserNotePinned({
						docId: docId || id,
						noteId: id,
						userId: props.authUserId,
						legacyPinned: snapshotNote.isPinned,
					}),
				};
			}
			const note = readNoteFacts(doc, id);
			const placement = sharedPlacementByAlias.get(id) ?? null;
			const snapshotNoteForFallback = workspaceRenderSnapshotNoteById.get(id);
			const docId = placement?.roomId || snapshotNoteForFallback?.docId || resolveMediaDocId(id);
			// Same race renderNoteMetaChips already guards against (see its comment
			// above): a shared note's collectionId/labelIds/reminderAt live on the
			// server-side placement row, not this note's own Yjs metadata, and
			// args.sharedPlacement/placement only resolves once the async placements
			// fetch lands. Without this fallback, a refresh or WS reconnect briefly
			// has placement=null here too, and — since this memo feeds List View's
			// chips and pin-tier ordering, not just Card view — the exact same
			// disappearing-chip bug that was fixed for renderNoteMetaChips was still
			// reachable through this second, shared code path. Reminder is worse than
			// just "wrong for a beat": this value also feeds the persisted snapshot
			// write below, so the race could silently overwrite a previously-good
			// cached reminderAt with null, not just misdisplay it live.
			const isSharedPlacementNote = id.startsWith('shared-placement:');
			return {
				id,
				title: note.title,
				createdAt: note.createdAt,
				updatedAt: note.updatedAt,
				collectionId: placement
					? placement.collectionId
					: isSharedPlacementNote
						? (snapshotNoteForFallback?.collectionId ?? null)
						: note.collectionId,
				labelIds: placement
					? placement.labelIds
					: isSharedPlacementNote
						? (snapshotNoteForFallback?.labelIds ?? [])
						: note.labelIds,
				reminderAt: resolveNoteReminderAt(props.noteReminderByDocId, docId, id, snapshotNoteForFallback?.reminderAt ?? null),
				isPinned: resolveUserNotePinned({
					docId: docId || id,
					noteId: id,
					userId: props.authUserId,
					legacyPinned: note.isPinned,
				}),
				lastAccessedAt: note.lastAccessedAt,
				trashed: note.trashed,
				archived: isArchivedHere(id, note.archived),
			};
		});
	}, [digestShellById, docsById, hiddenSince, manager, metadataVersion, orderedIds, pinPrefsSnapshot, props.authUserId, props.noteReminderByDocId, resolveMediaDocId, sharedPlacementByAlias, workspaceRenderSnapshotNoteById]);
	const noteSnapshotById = React.useMemo(() => new Map(noteSnapshots.map((note) => [note.id, note] as const)), [noteSnapshots]);

	// Notes still on their way, which aren't drawn until we know what they are. See findHeldNotes.ts.
	const isNoteKnown = React.useCallback((id: string): boolean => {
		void metadataVersion;
		const liveDoc = docsById[id] ?? manager.peekDoc(id) ?? null;
		if (liveDoc && hasRenderableNoteContent(liveDoc)) return true;
		return workspaceRenderSnapshotNoteById.has(id) || digestShellById.has(id) || hiddenSince.archived.has(id) || hiddenSince.trashed.has(id);
	}, [digestShellById, docsById, hiddenSince, manager, metadataVersion, workspaceRenderSnapshotNoteById]);
	const isNoteArriving = React.useCallback(
		(id: string): boolean => manager.isNoteArriving(id),
		// These change whenever its answer might.
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[connection.bulkLoadRunning, connection.pendingNoteWsSync, docsById, manager]
	);
	const wasNoteHereBefore = React.useCallback((id: string): boolean => workspaceRenderSnapshotNoteById.has(id), [workspaceRenderSnapshotNoteById]);
	const heldNoteIds = useHeldNotes({
		workspaceId: props.activeWorkspaceId,
		orderedIds,
		isKnown: isNoteKnown,
		wasHereBefore: wasNoteHereBefore,
		isArriving: isNoteArriving,
		topDown: props.sortMode === 'manual' && props.sortGrouping === 'none',
	});
	// ── "We do not know what notes exist yet" ────────────────────────────────
	//
	// Distinct from "this workspace is empty", and conflating the two is a real bug rather than a
	// cosmetic one: rendering the empty state here tells the user they have NO NOTES when the
	// truth is that the registry has not synced. On a throttled connection that lie was on screen
	// for several seconds, because the splash is force-dismissed by a hard fallback timer in
	// App.tsx (APP_SPLASH_FALLBACK_DISMISS, 4.2s cold / 2.2s warm) that does not check whether the
	// grid has anything to show.
	//
	// Offline is deliberately excluded: no sync is coming, so "loading" would be a lie that never
	// resolves, and the empty/offline state is the honest answer there.
	const isAwaitingFirstNoteOrder = (
		orderedIds.length === 0
		&& !connection.registryWsSynced
		&& connection.state !== 'offline'
	) || (
		// Nothing to show yet, and notes are on their way.
		heldNoteIds.size > 0 && heldNoteIds.size === orderedIds.length
	);
	const unresolvedOrderedIds = React.useMemo(
		() => orderedIds.filter((id) => {
			const liveDoc = docsById[id] ?? manager.peekDoc(id) ?? null;
			if (liveDoc && hasRenderableNoteContent(liveDoc)) return false;
			return !snapshotDocById.has(id) && !hiddenSince.archived.has(id) && !hiddenSince.trashed.has(id);
		}),
		// metadataVersion: a note's content can arrive in a document that's already in docsById.
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[docsById, hiddenSince, manager, metadataVersion, orderedIds, snapshotDocById]
	);

	/**
	 * How many ordered notes have their REAL content, as opposed to something we can draw.
	 *
	 * This is what the splash counts off, and it has to be derived from the docs themselves rather
	 * than from `connection.pendingNoteWsSync`. That set (`noIdbContentRooms`) is populated LAZILY,
	 * one entry per `getDocWithSync` call, so a note nobody has asked for yet is not in it - and
	 * `totalOrdered - pending` therefore counted every un-requested note as already done. On a cold
	 * boot that read "52 of 54" before anything had loaded, collapsed to "12 of 54" when the
	 * background preload requested the rest, and bounced with every batch after that. Reported as
	 * "the constant recounting says something is wrong", and it did.
	 *
	 * Counting loaded docs instead only ever goes up, and it starts at zero on a fresh install,
	 * which is the truth.
	 *
	 * A snapshot or digest shell deliberately does NOT count: it is a drawable placeholder, not the
	 * note, and counting it would put the number at 54 of 54 while cards were still shimmering.
	 */
	const loadedNoteCount = React.useMemo(
		() => orderedIds.reduce((total, id) => {
			const liveDoc = docsById[id] ?? manager.peekDoc(id) ?? null;
			return liveDoc && hasRenderableNoteContent(liveDoc) ? total + 1 : total;
		}, 0),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[docsById, manager, metadataVersion, orderedIds]
	);

	// The stall watchdog (see SHIMMER_STALL_TIMEOUT_MS): every sign of progress starts the count
	// again, so it only fires after that long with nothing arriving at all.
	React.useEffect(() => {
		if (allDocsLoaded) {
			setShimmerStalled(false);
			return;
		}
		const id = setTimeout(() => {
			// The grid has stopped waiting for documents. Since the first screen stopped depending
			// on this, it means "stop waiting for every note", not "paint what you have".
			recordSyncDiagMark('shimmer-stall-timeout-fired', `${SHIMMER_STALL_TIMEOUT_MS}ms with nothing arriving`);
			setShimmerStalled(true);
		}, SHIMMER_STALL_TIMEOUT_MS);
		return () => clearTimeout(id);
	}, [allDocsLoaded, SHIMMER_STALL_TIMEOUT_MS, loadedNoteCount, unresolvedOrderedIds.length, connection.pendingNoteWsSync, connection.registryWsSynced]);

	// ── Display order pipeline ───────────────────────────────────────────────
	// Two orderings derived from the same filters:
	//   visibleIds (baseVisibleIds) — pin tier sort for rendering when manual/default.
	//   canonicalVisibleIds — manual order only; used for Yjs drag commit so pin
	//   state never rewrites shared noteOrder. See memory/pinning-architecture.md.
	const shouldPrioritizePinnedForDisplay = !props.showTrashed
		&& !props.showArchived
		&& !props.activeCollaboratorFilter
		&& !props.activeCollectionId
		&& (props.activeLabelIds?.length ?? 0) === 0
		&& props.reminderFilter === 'all'
		&& props.sortMode === 'manual'
		&& props.sortGrouping === 'none';

	/**
	 * `includeHeldRemoved` is false for the order that gets COMMITTED TO YJS.
	 *
	 * A tombstone is on screen but is not part of the note list any more (deleted, revoked) or is
	 * not supposed to be in the visible order (trashed). Letting it into the commit order would
	 * write it back into the shared registry - `mergeVisibleOrderIntoFullOrder` appends any visible
	 * id it cannot find a slot for, which for a deleted note means resurrecting it for everybody.
	 * Dragging ANY card while a tombstone was held would have done it, not just dragging the
	 * tombstone itself.
	 */
	const buildFilteredVisibleIds = React.useCallback((
		prioritizePinned: boolean,
		includeHeldRemoved: boolean
	): string[] => {
		const ids = getVisibleNotes(noteSnapshots, {
			// Held tombstones keep their sorted position by being exempted inside the filter,
			// rather than spliced back in afterwards at a guessed index.
			keepNoteIds: includeHeldRemoved ? props.heldRemovedNoteIds : undefined,
			showTrashed: props.showTrashed,
			showArchived: props.showArchived,
			selectedCollectionId: props.activeCollectionId,
			selectedLabelIds: props.activeLabelIds,
			reminderFilter: props.reminderFilter,
			sortMode: props.sortMode,
			sortDirection: props.sortDirection,
			prioritizePinned,
		}).map((note) => note.id);
		const unresolvedIds = !allDocsLoaded
			// Only notes nothing is known about. The filters above have already decided on the rest, and
			// adding those back is how archived notes ended up on the grid.
			? orderedIds.filter((id) => !(docsById[id] ?? manager.peekDoc(id)) && !isNoteKnown(id))
			: [];
		let mergedIds = unresolvedIds.length > 0 ? uniqueIds([...ids, ...unresolvedIds]) : ids;
		if (heldNoteIds.size > 0) mergedIds = mergedIds.filter((id) => !heldNoteIds.has(id));
		// getVisibleNotes has no concept of "Shared With Me" folders — that filtering
		// happens one level up, in App.tsx's visibleSharedPlacements, which is what
		// props.sharedNotes (and therefore sharedNoteIdSet) actually is. The underlying
		// Yjs noteOrder is NOT folder-scoped (refreshNoteShareState reconciles every
		// folder's aliases into the same array), so without this, switching to a
		// different folder left every OTHER folder's shared notes still sitting in
		// orderedIds — with no matching placement in sharedNoteIdSet, they fell back to
		// a permanently-blank skeleton card that never resolved, and (since sharedNoteIdSet
		// also drives isShared/role checks below) could misclassify a still-live doc from
		// a previously-visited folder as an ordinary editable note instead of a
		// permission-gated shared one. Gated on sharedPlacementsHydrated so a genuinely
		// in-folder note doesn't get excluded during the brief cold-start window before
		// props.sharedNotes has loaded at all — see that prop's own comment.
		if (props.sharedPlacementsHydrated) {
			/**
			 * `keepHeld` is why a REVOKED share can still be drawn as a tombstone.
			 *
			 * This filter sits downstream of getVisibleNotes, so exempting a held id inside that
			 * function was not enough: a revoked placement is precisely an id that has left
			 * `sharedNoteIdSet`, so it got dropped here a moment later and the card vanished
			 * instantly - no dimming, no chip. Found in testing, and it is the one place where
			 * the two filters disagreed about what "gone" means.
			 */
			const keepHeld = includeHeldRemoved ? props.heldRemovedNoteIds : undefined;
			mergedIds = mergedIds.filter((id) => (
				!id.startsWith('shared-placement:')
				|| sharedNoteIdSet.has(id)
				|| keepHeld?.has(id) === true
			));
		}
		if (props.hiddenNoteId) return mergedIds.filter((id) => id !== props.hiddenNoteId);
		// ^ Suppress the draft note ID from the visible list so it never renders as
		//   an empty card while the user is composing it in the editor overlay.
		return mergedIds;
	}, [allDocsLoaded, docsById, heldNoteIds, isNoteKnown, manager, noteSnapshots, orderedIds, props.activeCollectionId, props.activeLabelIds, props.heldRemovedNoteIds, props.hiddenNoteId, props.reminderFilter, props.sharedPlacementsHydrated, props.showArchived, props.showTrashed, props.sortDirection, props.sortMode, sharedNoteIdSet]);

	const baseVisibleIds = React.useMemo<string[]>(
		() => buildFilteredVisibleIds(shouldPrioritizePinnedForDisplay, true),
		[buildFilteredVisibleIds, shouldPrioritizePinnedForDisplay]
	);

	// Same visible set as baseVisibleIds but preserves manual/canonical sequence
	// (no pinnedFirst). Required for tier-local drag commits into Yjs noteOrder.
	// No held tombstones: this is what a drag commits to Yjs. See buildFilteredVisibleIds.
	const canonicalVisibleIds = React.useMemo<string[]>(
		() => buildFilteredVisibleIds(false, false),
		[buildFilteredVisibleIds]
	);

	const visibleNoteEntries = React.useMemo(() => {
		return baseVisibleIds
			.map((noteId) => {
				const placement = sharedPlacementByAlias.get(noteId) ?? null;
				// Same fallback as buildNotesForPersistence/renderGridCard below: on a
				// fresh mount sharedPlacementByAlias is still empty (props.sharedNotes only
				// populates after refreshNoteShareState's IDB read resolves), so a shared
				// note's docId would otherwise come back '' on this very first render and
				// get dropped from the collaborator-sync list entirely. That first render is
				// exactly when an offline session needs its cached collaborator chip to show
				// — falling back to the last-persisted docId from the render snapshot lets
				// the cache read below succeed immediately instead of waiting on a second
				// render pass that a since-gone-offline session will never get.
				const docId = placement?.roomId || workspaceRenderSnapshotNoteById.get(noteId)?.docId || resolveMediaDocId(noteId);
				return docId ? { noteId, docId, isSharedAlias: Boolean(placement) } : null;
			})
			.filter((entry): entry is { noteId: string; docId: string; isSharedAlias: boolean } => Boolean(entry));
	}, [baseVisibleIds, resolveMediaDocId, sharedPlacementByAlias, workspaceRenderSnapshotNoteById]);
	const visibleNoteEntriesForCollaboratorSync = React.useMemo(
		() => [...visibleNoteEntries].sort((left, right) => left.noteId.localeCompare(right.noteId)),
		[visibleNoteEntries]
	);
	const visibleNoteEntriesForCollaboratorSyncSignature = React.useMemo(
		() => visibleNoteEntriesForCollaboratorSync.map((entry) => `${entry.noteId}:${entry.docId}:${entry.isSharedAlias ? 'shared' : 'local'}`).join('|'),
		[visibleNoteEntriesForCollaboratorSync]
	);

	React.useEffect(() => {
		if (!props.authUserId) {
			setCollaboratorSummariesByNoteId({});
			return;
		}
		if (visibleNoteEntriesForCollaboratorSync.length === 0) {
			setCollaboratorSummariesByNoteId({});
			return;
		}
		let cancelled = false;

		const applySummaries = (rows: readonly { noteId: string; summary: NoteCardCollaboratorSummary | null }[]) => {
			if (cancelled) return;
			setCollaboratorSummariesByNoteId(() => {
				const next: Record<string, NoteCardCollaboratorSummary | null> = {};
				for (const row of rows) {
					// Record it even when it's `null`. This used to be `if (row.summary)
					// next[...] = row.summary` — silently dropping a legit "zero
					// collaborators" result was the actual bug; see the note on the state
					// declaration above for the full story.
					next[row.noteId] = row.summary;
				}
				return next;
			});
		};

		void (async () => {
			const cached = await Promise.all(
				visibleNoteEntriesForCollaboratorSync.map(async (entry) => ({
					noteId: entry.noteId,
					docId: entry.docId,
					snapshot: await readCachedNoteShareCollaborators(props.authUserId || '', entry.docId),
				}))
			);
			applySummaries(cached.map((entry) => ({
				noteId: entry.noteId,
				summary: snapshotToCollaboratorSummary(entry.docId, entry.snapshot),
			})));

			if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

			// Refresh all visible notes in small batches so collaborator chips converge
			// to server state consistently across devices. Rely on suppressError=true
			// to turn missing-access or not-yet-shared notes into a no-op instead of
			// requiring a device-local collaborator cache before the chip can appear.
			const entriesToRefresh = visibleNoteEntriesForCollaboratorSync;
			if (entriesToRefresh.length === 0) return;
			const refreshed: Array<{ noteId: string; summary: NoteCardCollaboratorSummary | null }> = [];
			for (let start = 0; start < entriesToRefresh.length; start += 6) {
				const batch = entriesToRefresh.slice(start, start + 6);
				const batchRows = await Promise.all(
					batch.map(async (entry) => ({
						noteId: entry.noteId,
						summary: snapshotToCollaboratorSummary(entry.docId, await syncNoteShareCollaborators(props.authUserId || '', entry.docId, { suppressError: true })),
					}))
				);
				if (cancelled) return;
				refreshed.push(...batchRows);
			}
			applySummaries(refreshed);
		})();

		return () => {
			cancelled = true;
		};
	}, [pendingSyncNoteIdsSignature, props.authUserId, props.refreshCollaboratorsToken, visibleNoteEntriesForCollaboratorSyncSignature]);

	const visibleIds = React.useMemo<string[]>(() => {
		if (!props.activeCollaboratorFilter) return baseVisibleIds;
		return baseVisibleIds.filter((noteId) => collaboratorMatchesFilter(collaboratorSummariesByNoteId[noteId], props.activeCollaboratorFilter));
	}, [baseVisibleIds, collaboratorSummariesByNoteId, props.activeCollaboratorFilter]);

	// Pulled apart so the card renderer's deps only change when the picks do.
	const selectionActive = Boolean(props.selection?.active);
	const selectionIds = props.selection?.ids;
	const selectionToggle = props.selection?.toggle;
	// "All" and "Invert" in select mode mean what's on screen after every filter.
	const reportVisibleIdsForSelection = props.selection?.reportVisibleIds;
	React.useEffect(() => {
		reportVisibleIdsForSelection?.(visibleIds);
	}, [reportVisibleIdsForSelection, visibleIds]);

	const canonicalVisibleIdsFiltered = React.useMemo<string[]>(() => {
		// Same collaborator filter as visibleIds; keep canonical order within the set.
		if (!props.activeCollaboratorFilter) return canonicalVisibleIds;
		const visibleSet = new Set(
			baseVisibleIds.filter((noteId) => collaboratorMatchesFilter(collaboratorSummariesByNoteId[noteId], props.activeCollaboratorFilter))
		);
		return canonicalVisibleIds.filter((noteId) => visibleSet.has(noteId));
	}, [baseVisibleIds, canonicalVisibleIds, collaboratorSummariesByNoteId, props.activeCollaboratorFilter]);
	const shouldTemporarilyOverrideGridPlacement = props.viewMode === 'card' && (
		Boolean(props.activeCollaboratorFilter)
		|| Boolean(props.activeCollectionId)
		|| (props.activeLabelIds?.length ?? 0) > 0
		|| (props.reminderFilter ?? 'all') !== 'all'
		|| (props.sortMode ?? 'manual') !== 'manual'
		|| (props.sortGrouping ?? 'none') !== 'none'
		|| props.showTrashed === true
		|| props.showArchived === true
	);
	// Pin/unpin only reorders the display layer (visibleIds); Yjs orderedIds is unchanged.
	// Including visibleIds here re-armed initialDataSettled for 450ms on every pin toggle,
	// causing pin-badge flicker and multi-pass masonry column shuffles.
	const initialDataSettleSignature = React.useMemo(
		() => orderedIds.join('\u001f'),
		[orderedIds]
	);

	// renderedIds is computed further down; the drop commit needs the order the
	// grid was actually dealt from at the moment of the drop.
	const renderedIdsRef = React.useRef<readonly string[]>([]);

	// ── Commit drag result to Yjs ─────────────────────────────────────────
	// Writes within-tier reordering into canonical noteOrder only. Pin tier sort
	// is display-layer (applyPinnedDisplaySort); Yjs never receives pinned-first.
	const commitVisibleOrder = React.useCallback(
		(finalColumns: string[][], draggedId: string, draggedHeight: number, originalColumns: string[][]) => {
			if (!noteOrder) return;
			const isListLikeCommit = props.viewMode === 'list' || props.viewMode === 'strip';
			const isPinnedNote = (id: string): boolean => noteSnapshotById.get(id)?.isPinned === true;
			const draggedIsPinned = isPinnedNote(draggedId);
			let nextCanonicalVisible: string[];
			if (isListLikeCommit) {
				// List/strip columns are a plain reading-order split, so flattening
				// them back still yields a valid canonical order.
				nextCanonicalVisible = applyTierReorderToCanonicalVisible(
					canonicalVisibleIdsFiltered,
					flattenListColumns(finalColumns),
					draggedIsPinned,
					isPinnedNote,
				);
			} else {
				// Grid view runs the two-layer masonry: these are DISPLAY columns, so
				// flattenColumns(finalColumns) is not the canonical reading order and
				// cannot be used to derive the commit.
				//
				// Commit what the drop preview SHOWED. The preview already slid the
				// neighbours into place in both columns; resolveGridDropOrder keeps
				// every one of those positions and only moves bottom-of-column notes to
				// even out the note counts round-robin needs. (We used to swap with
				// whoever sat in the drop slot, which dragged that note across to the
				// source column and slid the source column back down — the "cards I
				// didn't touch moved" bug.)
				const resolvedDropOrder = resolveGridDropOrder({
					renderedOrder: renderedIdsRef.current,
					finalColumns,
					draggedId,
					isPinned: isPinnedNote,
					heightById: { get: (id: string) => noteHeightByIdRef.current.get(id) ?? getEstimatedNoteHeight(id) },
					gapPx: readCssPxVariable('--grid-gap', 16),
					fallbackHeightPx: 220,
				});
				const canonicalTier = canonicalVisibleIdsFiltered.filter((id) => isPinnedNote(id) === draggedIsPinned);
				const resolvedTier = resolvedDropOrder?.filter((id) => isPinnedNote(id) === draggedIsPinned) ?? null;
				const resolvedMatchesCanonical = resolvedTier !== null
					&& resolvedTier.length === canonicalTier.length
					&& canonicalTier.every((id) => resolvedTier.includes(id));
				if (resolvedDropOrder && resolvedMatchesCanonical) {
					nextCanonicalVisible = applyTierReorderToCanonicalVisible(
						canonicalVisibleIdsFiltered,
						resolvedDropOrder,
						draggedIsPinned,
						isPinnedNote,
					);
				} else {
					// The dealt order and the canonical list disagree about which notes
					// exist (a sync landed mid-drag). Don't guess at a whole-tier rewrite
					// — just insert the dragged note next to its column neighbour.
					const anchor = findColumnNeighborAnchor(finalColumns, draggedId, isPinnedNote);
					nextCanonicalVisible = applyTierReorderByInsertion(
						canonicalVisibleIdsFiltered,
						draggedId,
						anchor?.id ?? null,
						anchor?.placeAfter ?? false,
						draggedIsPinned,
						isPinnedNote,
					);
				}
			}
			// Display layer may apply pin tier sort; Yjs merge uses nextCanonicalVisible only.
			const sortedAfterCommit = shouldPrioritizePinnedForDisplay
				? applyPinnedDisplaySort(nextCanonicalVisible, isPinnedNote)
				: nextCanonicalVisible;
			/**
			 * Here the commit order and the DISPLAY order have to part company.
			 *
			 * Held tombstones are excluded from `canonicalVisibleIdsFiltered` because that list is
			 * what gets written to Yjs, and letting a deleted id into it put the dead note back
			 * into the shared registry for everybody. But `renderedIds` reads the committed order
			 * straight after a drop - so the tombstone stopped being drawn the instant a
			 * neighbouring card shifted, which is exactly what it exists to prevent. Reported from
			 * testing: "when the darkened note neighbour-shifts, it's removed from the grid".
			 *
			 * So they go back into the order used for drawing, at the positions they held on
			 * screen, and stay out of the one used for writing.
			 */
			const heldForDisplay = props.heldRemovedNoteIds;
			const displayOrderAfterCommit = heldForDisplay && heldForDisplay.size > 0
				? reinsertIdsAtPreviousPositions(sortedAfterCommit, renderedIdsRef.current, heldForDisplay)
				: sortedAfterCommit;
			pendingCommittedVisibleOrderRef.current = displayOrderAfterCommit.slice();
			setLayoutOrderIds((previous) => (arraysEqual(previous, displayOrderAfterCommit) ? previous : displayOrderAfterCommit));
			repackReasonRef.current = 'drag-drop';
			recentlyMovedNoteIdsRef.current = new Set([draggedId]);
			invalidatedNoteReasonsRef.current.set(draggedId, 'drag-drop');
			// List/strip columns are a reading-order convenience, not a stable masonry
			// placement hint. Carrying them into the anchor maps prevents grid mode
			// from repacking naturally after the user switches views.
			viewportAnchorSourceColumnsRef.current = isListLikeCommit ? [] : finalColumns.map((column) => [...column]);
			// Use layout-calculated positions rather than per-node getBoundingClientRect.
			// At commit time the drag animation is still in flight; querying DOM nodes
			// returns transitioning values that misidentify which notes are in the
			// viewport, causing the post-drop repack to use wrong column anchors.
			const commitOverscanPx = Math.max(24, Math.round(Math.max(draggedHeight, getEstimatedNoteHeight(draggedId)) * 0.2));
			const committedViewportAnchors = isListLikeCommit
				? new Map<string, number>()
				: collectViewportAnchorColumnsFromLayout({
					columns: finalColumns,
					heightById: noteHeightByIdRef.current,
					fallbackHeightPx: 220,
					gapPx: readCssPxVariable('--grid-gap', 16),
					grid: gridRef.current,
					overscanPx: commitOverscanPx,
				});
			const draggedPrevColumn = settledColumnByIdRef.current.get(draggedId) ?? null;
			const draggedNewColumn = finalColumns.findIndex((col) => col.includes(draggedId));
			const isSameColumnSwap = draggedPrevColumn !== null && draggedPrevColumn === draggedNewColumn;
			// Lock ALL notes to their committed columns to prevent framer-motion's
			// transient height oscillations during the drop animation from triggering
			// greedy shortest-column moves.  finalColumns only covers the ~10 visible
			// notes; seed from settledColumnByIdRef to also cover offscreen notes.
			if (isListLikeCommit) {
				viewportAnchorColumnsRef.current = new Map();
			} else {
				const fullAnchorMap = new Map<string, number>(settledColumnByIdRef.current);
				for (let colIdx = 0; colIdx < finalColumns.length; colIdx++) {
					for (const noteId of finalColumns[colIdx]) {
						fullAnchorMap.set(noteId, colIdx);
					}
				}
				viewportAnchorColumnsRef.current = fullAnchorMap;
			}
			debugDragCommit(draggedId, finalColumns.length, Math.max(0, draggedNewColumn));
			debugLayoutInvalidation('DRAG_COMMIT_RESULT', {
				draggedId,
				isSameColumnSwap,
				draggedPrevColumn,
				draggedNewColumn: draggedNewColumn < 0 ? null : draggedNewColumn,
				committedAnchorCount: viewportAnchorColumnsRef.current.size,
			});

			const current = readOrderIds(noteOrder);
			// IMPORTANT: merge canonical order into Yjs — never applyPinnedDisplaySort here.
			const next = mergeVisibleOrderIntoFullOrder(current, canonicalVisibleIdsFiltered, nextCanonicalVisible);
			if (arraysEqual(current, next)) return;
			const ydoc = (noteOrder as YArrayWithDoc<string>).doc;
			ydoc.transact(() => {
				noteOrder.delete(0, noteOrder.length);
				noteOrder.insert(0, next);
			});
		},
		[getEstimatedNoteHeight, noteOrder, noteSnapshotById, props.heldRemovedNoteIds, props.viewMode, canonicalVisibleIdsFiltered, shouldPrioritizePinnedForDisplay]
	);

	React.useLayoutEffect(() => {
		setLayoutOrderIds((previous) => {
			const pendingCommitted = pendingCommittedVisibleOrderRef.current;
			if (pendingCommitted) {
				if (arraysEqual(visibleIds, pendingCommitted)) {
					pendingCommittedVisibleOrderRef.current = null;
					return arraysEqual(previous, visibleIds) ? previous : visibleIds;
				}
				const nextDuringPending = mergeVisibleIdsIntoLayoutOrder(previous, visibleIds);
				return arraysEqual(previous, nextDuringPending) ? previous : nextDuringPending;
			}
			return arraysEqual(previous, visibleIds) ? previous : visibleIds;
		});
	}, [visibleIds]);

	// Apply the warm-start layout snapshot before paint so the reopened PWA does
	// not first render in fallback order and then visibly jump once effects run.
	React.useLayoutEffect(() => {
		if (shouldTemporarilyOverrideGridPlacement) return;
		if (!cachedLayoutSnapshot || !props.activeWorkspaceId) return;
		const cacheKey = `${props.activeWorkspaceId}:${props.viewMode ?? 'card'}:${layoutDeviceType}:${layoutDensityKey}:${layoutViewportBucket}`;
		if (appliedLayoutCacheKeyRef.current === cacheKey) return;
		appliedLayoutCacheKeyRef.current = cacheKey;
		const nextLayoutOrder = mergeVisibleIdsIntoLayoutOrder(cachedLayoutSnapshot.orderedIds, visibleIds);
		if (nextLayoutOrder.length > 0) {
			setLayoutOrderIds((previous) => (arraysEqual(previous, nextLayoutOrder) ? previous : nextLayoutOrder));
		}
	}, [cachedLayoutSnapshot, layoutDensityKey, layoutDeviceType, layoutViewportBucket, props.activeWorkspaceId, props.viewMode, shouldTemporarilyOverrideGridPlacement, visibleIds]);

	React.useEffect(() => {
		if (!notesList || !noteOrder) return;
		const registryIds = readRegistryIds(notesList);
		const current = readOrderIds(noteOrder);
		if (current.length === 0 && registryIds.length > 0) {
			const ydoc = (noteOrder as YArrayWithDoc<string>).doc;
			// Same reasoning as ensureOrderContainsAllRegistryIds: mirroring the registry, not a
			// user action.
			ydoc.transact(() => { noteOrder.insert(0, registryIds); }, NOTE_ORDER_RECONCILE_ORIGIN);
			return;
		}
		ensureOrderContainsAllRegistryIds(noteOrder, registryIds);
		const registrySet = new Set(registryIds);
		const rawOrder = noteOrder.toArray();
		const orphanIndices: number[] = [];
		for (let i = rawOrder.length - 1; i >= 0; i--) {
			const id = normalizeId(rawOrder[i]);
			// Shared note references are intentionally absent from the user's own
			// notesList — never treat them as orphans here. Pruning genuinely stale
			// references (access revoked/left) is refreshNoteShareState's job via
			// removeNoteReferences, not this effect's. Checking sharedNoteIdSet
			// instead of the id format used to cause a real bug: on a cold reload
			// noteOrder hydrates from IndexedDB (fast, local-only) well before
			// sharedNoteIdSet populates (gated behind an auth-dependent network
			// fetch in refreshNoteShareState), so this effect would run with an
			// empty sharedNoteIdSet and delete a just-dragged shared reference as
			// a false-positive orphan — which reconciliation would then "fix" by
			// re-inserting it at the front, permanently losing the dragged position.
			if (id && !registrySet.has(id) && !id.startsWith('shared-placement:')) orphanIndices.push(i);
		}
		if (orphanIndices.length > 0) {
			const ydoc = (noteOrder as YArrayWithDoc<string>).doc;
			ydoc.transact(() => {
				for (const index of orphanIndices) noteOrder.delete(index, 1);
			}, NOTE_ORDER_RECONCILE_ORIGIN);
		}
		const seen = new Set<string>();
		const dupeIndices: number[] = [];
		const dedupeOrder = noteOrder.toArray();
		for (let i = 0; i < dedupeOrder.length; i++) {
			const id = normalizeId(dedupeOrder[i]);
			if (seen.has(id)) dupeIndices.push(i);
			else seen.add(id);
		}
		if (dupeIndices.length > 0) {
			const ydoc = (noteOrder as YArrayWithDoc<string>).doc;
			ydoc.transact(() => {
				for (let i = dupeIndices.length - 1; i >= 0; i--) {
					noteOrder.delete(dupeIndices[i], 1);
				}
			}, NOTE_ORDER_RECONCILE_ORIGIN);
		}
	}, [notesList, noteOrder, storeVersion]);

	// Persist the current note order to localStorage so the next startup can use it
	// as a snapshot, enabling skeleton cards to appear on the very first render
	// before the async IDB registry hydration completes.
	React.useEffect(() => {
		if (!noteOrder || !props.activeWorkspaceId) return;
		const ids = readOrderIds(noteOrder);
		if (ids.length === 0) return;
		writeNoteOrderSnapshot(props.activeWorkspaceId, ids);
	}, [noteOrder, storeVersion, props.activeWorkspaceId]);
	const workspaceRenderSnapshotWriteTimerRef = React.useRef<number>(0);
	// Built when it's written, not whenever something changes: reading every note in a big workspace takes
	// tens of milliseconds, and the write below waits for things to go quiet.
	const buildNotesForPersistence = React.useCallback((): WorkspaceRenderSnapshotNote[] => {
		return orderedIds
			.map((id) => {
				const liveDoc = docsById[id] ?? manager.peekDoc(id) ?? null;
				if (liveDoc && hasRenderableNoteContent(liveDoc)) {
					// On a fresh install there is no earlier snapshot, and every "fall back to what we had"
					// below fell back to nothing: a card whose attachment list never loaded this session
					// (scrolled past, never mounted) was saved with zero attachments, and since this
					// snapshot outranks the digest shell, the next boot drew it without its chip row. The
					// digest shell is what we had.
					const previousSnapshot = workspaceRenderSnapshotNoteById.get(id) ?? digestShellById.get(id) ?? null;
					const placement = (props.sharedNotes ?? []).find((entry) => entry.aliasId === id);
					// Same reasoning as the render-side fallback below: resolveMediaDocId()
					// returns '' for a shared-placement id when the live placement hasn't
					// loaded, and without this fallback a write at that exact moment would
					// persist docId: '', overwriting a previously-good cached value with an
					// empty one instead of just leaving it alone.
					const docId = placement?.roomId || previousSnapshot?.docId || resolveMediaDocId(id);
					// Same reasoning as docId/sharedCollectionId/sharedLabelIds in this same
					// function: without the snapshot fallback, a write racing ahead of the
					// reminders fetch would persist reminderAt: null, silently clobbering a
					// previously-good cached reminder instead of just leaving it alone.
					const reminderAt = resolveNoteReminderAt(props.noteReminderByDocId, docId, id, previousSnapshot?.reminderAt ?? null);
					const previewLinks = extractNoteLinksFromDoc(liveDoc);
					const cachedPreviewCards = toWorkspaceRenderSnapshotPreviewCards(getCachedRemoteNoteLinks(docId));
					return buildWorkspaceRenderSnapshotNote({
						noteId: id,
						doc: liveDoc,
						docId,
						userId: props.authUserId,
						reminderAt,
						// A live resolution wins, even when it's a drop to zero — only fall back
						// to the old persisted count when this note hasn't resolved at all yet.
						// This used to be an unconditional Math.max(live, persisted), a ratchet
						// that only ever went up: once a note had shown ≥1 collaborator on a
						// device, it could never again persist a lower number, even long after
						// that collaborator actually left. Numbers that only increase are great
						// for a high score, terrible for "how many people can currently see this
						// note."
						collaboratorCount: (id in collaboratorSummariesByNoteId)
							? (collaboratorSummariesByNoteId[id]?.count ?? 0)
							: (previousSnapshot?.collaboratorCount ?? 0),
						// Images and documents: the list itself when this device has it (a deleted
						// attachment has to be able to bring the number DOWN), the earlier number only
						// while it hasn't been told yet. A plain max() never forgot an attachment.
						attachmentCounts: {
							images: hasCachedRemoteNoteImages(docId)
								? getCachedRemoteNoteImages(docId).length
								: Math.max(getCachedRemoteNoteImages(docId).length, previousSnapshot?.attachmentCounts.images ?? 0),
							links: Math.max(getCachedRemoteNoteLinks(docId).length, previewLinks.length, previousSnapshot?.attachmentCounts.links ?? 0),
							drawings: Math.max(readDrawingLinkState(liveDoc).drawingIds.length, previousSnapshot?.attachmentCounts.drawings ?? 0),
							documents: knowsRemoteNoteDocuments(docId)
								? getCachedNoteDocuments(docId).length
								: Math.max(getCachedNoteDocuments(docId).length, previousSnapshot?.attachmentCounts.documents ?? 0),
						},
						previewCards: cachedPreviewCards.length > 0 ? cachedPreviewCards : (previousSnapshot?.previewCards ?? []),
						// Same reasoning as collaboratorCount/attachmentCounts above: a live
						// placement resolution wins outright, but while it hasn't loaded yet,
						// fall back to whatever this shared note's snapshot already had rather
						// than letting the write overwrite it with permanently-empty values —
						// note.collectionId/labelIds (buildWorkspaceRenderSnapshotNote's default)
						// read this note's own Yjs metadata, which is never populated for a note
						// shared with you. Undefined for an owned note (no placement possible)
						// so it keeps using its own metadata as before.
						sharedCollectionId: id.startsWith('shared-placement:')
							? (placement ? placement.collectionId : (previousSnapshot?.collectionId ?? null))
							: undefined,
						sharedLabelIds: id.startsWith('shared-placement:')
							? (placement ? placement.labelIds : (previousSnapshot?.labelIds ?? []))
							: undefined,
					});
				}
				return workspaceRenderSnapshotNoteById.get(id) ?? null;
			})
			.filter((note): note is WorkspaceRenderSnapshotNote => Boolean(note));
	}, [collaboratorSummariesByNoteId, digestShellById, docsById, manager, orderedIds, props.noteReminderByDocId, props.sharedNotes, resolveMediaDocId, workspaceRenderSnapshotNoteById]);
	React.useEffect(() => {
		return () => {
			if (typeof window !== 'undefined' && workspaceRenderSnapshotWriteTimerRef.current) {
				window.clearTimeout(workspaceRenderSnapshotWriteTimerRef.current);
				workspaceRenderSnapshotWriteTimerRef.current = 0;
			}
		};
	}, []);
	React.useEffect(() => {
		if (typeof window === 'undefined' || !props.activeWorkspaceId) return;
		window.clearTimeout(workspaceRenderSnapshotWriteTimerRef.current);
		workspaceRenderSnapshotWriteTimerRef.current = window.setTimeout(() => {
			workspaceRenderSnapshotWriteTimerRef.current = 0;
			writeWorkspaceRenderSnapshot({
				workspaceId: props.activeWorkspaceId || '',
				orderedIds,
				notes: buildNotesForPersistence(),
				// Documents that haven't loaded yet can't say where they belong, so keep what we had.
				archivedIds: orderedIds.filter((id) => hiddenSince.archived.has(id) && !manager.peekDoc(id)?.getMap('metadata').has('archived')),
				trashedIds: orderedIds.filter((id) => hiddenSince.trashed.has(id) && !manager.peekDoc(id)?.getMap('metadata').has('trashed')),
			});
		}, 180);
		return () => {
			if (workspaceRenderSnapshotWriteTimerRef.current) {
				window.clearTimeout(workspaceRenderSnapshotWriteTimerRef.current);
				workspaceRenderSnapshotWriteTimerRef.current = 0;
			}
		};
	}, [buildNotesForPersistence, hiddenSince, manager, orderedIds, props.activeWorkspaceId]);

	React.useEffect(() => {
		if (!notesList || !noteOrder) return;
		runNoteGuards(
			readRegistryIds(notesList),
			readOrderIds(noteOrder),
			docsById,
			props.showTrashed ? [] : visibleIds,
		);
	}, [notesList, noteOrder, storeVersion, docsById, props.showTrashed, visibleIds]);

	React.useEffect(() => {
		if (!noteOrder) return;
		/**
		 * WITHHELD ids are loaded too, and that is load-bearing rather than tidy-minded.
		 *
		 * `orderedIds` has them filtered out (that is what withholding means), and this loop is
		 * what opens a note's document - so a held note's own `createdByUserId` was unreadable,
		 * and the whole point of recording the author was unreachable on exactly the path it
		 * exists for: a note you made on another device.
		 *
		 * Loading is not rendering. `noteSnapshots`, `visibleIds` and `allDocsLoaded` are all
		 * derived from `orderedIds`, so a held note still draws nothing and still does not count
		 * towards the startup gates. It just becomes possible to ask who made it.
		 */
		const withheldIds = props.withheldNoteIds;
		const idsToLoad = withheldIds && withheldIds.size > 0
			? uniqueIds([...orderedIds, ...withheldIds])
			: orderedIds;
		for (const id of idsToLoad) {
			// Shared-note ids only resolve to the right room once DocumentManager's
			// alias map is populated (set by refreshNoteShareState in App.tsx, after
			// an async placements fetch). Attempting getDocWithSync before that is
			// ready doesn't fail — roomNameFor silently falls back to a wrong,
			// workspace-local room name for an unregistered alias, so this would
			// "succeed" against an empty stub doc that briefly renders as a
			// wrong-height/wrong-position skeleton until the alias arrives, the
			// stub gets destroyed, and the real doc loads — visible as the card
			// popping into place a beat later. sharedNoteIdSet updates from the
			// same props.sharedNotes change that lands right after the alias map
			// is set, so waiting for the id to appear there avoids the wrong
			// attempt entirely instead of racing it.
			if (id.startsWith('shared-placement:') && !sharedNoteIdSet.has(id)) continue;
			const currentDoc = docsByIdRef.current[id] ?? null;
			const canonicalDoc = manager.peekDoc(id);
			if (currentDoc && canonicalDoc === currentDoc) continue;
			if (pendingDocLoadsRef.current.has(id)) continue;
			pendingDocLoadsRef.current.add(id);
			void manager
				// Documents stay eager, sockets do not. Cards render correctly from
				// IndexedDB at ~390 ms and every measured report shows every room cached
				// locally, so the grid wants the CONTENTS of each note, not a live session
				// with the server for all ninety-odd of them. Which notes get a socket is
				// decided by what is actually on screen (see the viewport effect below) plus
				// the rooms DocumentManager connects regardless — anything with unsent local
				// edits, anything with no local content at all, and the registries.
				.getDocWithSync(id, { connect: false })
				.then((doc) => addLoadedDoc(id, doc))
				.catch((error) => {
					console.error('[CRDT] Failed to load note doc:', id, error);
				})
				.finally(() => {
					pendingDocLoadsRef.current.delete(id);
				});
		}
	}, [addLoadedDoc, manager, noteOrder, orderedIds, props.withheldNoteIds, sharedAliasSignature, sharedNoteIdSet]);

	/**
	 * Tell App who made each held note, as soon as the note itself can say.
	 *
	 * `metadataVersion` is in the dependencies on purpose: a document can load from IndexedDB
	 * before the server's copy arrives, so the author may be unreadable on the first pass and
	 * readable a moment later. That bump is what re-asks. It is a data arrival, not a retry timer.
	 */
	React.useEffect(() => {
		const withheld = props.withheldNoteIds;
		if (!withheld || withheld.size === 0) return;
		const report = onWithheldNoteResolvedRef.current;
		if (!report) return;
		for (const id of withheld) {
			const doc = docsById[id] ?? manager.peekDoc(id);
			if (!doc) continue;
			const author = readNoteCreatedBy(doc);
			const { trashed } = readTrashState(doc);
			// `trashed` matters as much as the author here. A device meeting the note for the first
			// time finds the flag ALREADY true - there is no transition for the metadata observer
			// to notice - so nothing else in the system will ever work out that the held note has
			// since been thrown away. Reported from a real test: a shared note was accepted on one
			// device and trashed by its owner, and the other device kept offering it.
			if (!author && !trashed) continue;
			report(id, { authorUserId: author, trashed });
		}
	}, [props.withheldNoteIds, docsById, manager, metadataVersion]);

	// ── Report which notes are on screen, so they are the ones that connect ──
	//
	// The loading effect above asks for documents without sockets; this is what
	// decides where the sockets go. Three inputs, in priority order: notes on
	// screen, notes you use most, and (inside DocumentManager, not here) the
	// rooms that connect regardless — anything holding unsent local edits,
	// anything with no local content to draw, and the registries.
	//
	// An IntersectionObserver rather than arithmetic over the packed columns,
	// because "mounted" is not "visible" here and neither is a position estimate.
	// A column is only windowed once it holds ~18 cards, so on a 6-column desktop
	// with 96 notes nothing is virtualized and EVERY card is mounted — deriving
	// visibility from what is rendered would have intended all 96 and quietly
	// changed nothing on the one device where it is easiest to notice. The
	// observer reports what the browser can actually see, in grid and list view
	// alike, with no parallel height math to drift out of step with the layout.
	//
	// The MutationObserver is the awkward but necessary half: the virtualizer
	// mounts and unmounts cards as you scroll, and a node that appears has to be
	// handed to the observer before it can report anything.
	const visibleNoteIdsRef = React.useRef<Set<string>>(new Set());
	const scrollIdleTimerRef = React.useRef<number>(0);
	const isScrollingRef = React.useRef(false);
	const publishedViewportSignatureRef = React.useRef<string>('');
	const recentNoteIdsRef = React.useRef<readonly string[]>([]);
	const recentNoteIds = React.useMemo(() => {
		return noteSnapshots
			.filter((note) => !note.trashed && !note.archived && Boolean(note.lastAccessedAt))
			.slice()
			.sort((left, right) => (left.lastAccessedAt < right.lastAccessedAt ? 1 : left.lastAccessedAt > right.lastAccessedAt ? -1 : 0))
			.slice(0, RECENT_CONNECTION_SEED_COUNT)
			.map((note) => note.id);
	}, [noteSnapshots]);
	const recentNoteIdsSignature = React.useMemo(() => recentNoteIds.join('\u001f'), [recentNoteIds]);
	recentNoteIdsRef.current = recentNoteIds;

	const publishViewportRooms = React.useCallback(() => {
		// Deliberately does nothing while the grid is not the visible view. An
		// editor open over the top of the grid makes every card report itself
		// off-screen, and acting on that would close the socket for the note the
		// user is reading. The note they opened holds its own connection; the
		// rest keep theirs until their grace window runs out on its own.
		if (!isGridVisible) return;
		// Mid-scroll, note that a publish is owed and do nothing else. Opening sockets
		// for everything the viewport sweeps across on the way to where the user is
		// actually going is the whole failure this guards.
		if (isScrollingRef.current) return;
		// ORDER MATTERS, and it is the fix for the thing that did not improve. This used to
		// `.sort()` alphabetically — stable for the signature comparison below, and meaningless
		// as a priority. DocumentManager now connects this list front to back, and the first
		// entry pays a single handshake while everything behind it queues at ~4.3 a second. So
		// hand it the reading order of the grid, top first, which is the order the user's
		// attention is in. renderedIdsRef is read at call time (this runs from an observer
		// callback, never during render) because renderedIds is computed further down.
		const displayOrder = renderedIdsRef.current;
		const positionById = new Map<string, number>();
		for (let index = 0; index < displayOrder.length; index++) positionById.set(displayOrder[index], index);
		const visible = Array.from(visibleNoteIdsRef.current).sort((left, right) => {
			const leftPosition = positionById.get(left);
			const rightPosition = positionById.get(right);
			// Anything the display order does not know about goes last, alphabetically, so the
			// signature stays stable instead of depending on Set iteration order.
			if (leftPosition === undefined && rightPosition === undefined) return left < right ? -1 : left > right ? 1 : 0;
			if (leftPosition === undefined) return 1;
			if (rightPosition === undefined) return -1;
			return leftPosition - rightPosition;
		});
		/**
		 * HELD notes get a socket too, although nothing draws them.
		 *
		 * A held note is one we have an open question about - is it mine, and does it still
		 * exist - and the user is about to be asked whether to put it on the grid. Without a
		 * socket the answer can never arrive: reported from testing, a note held on a phone while
		 * its owner trashed it kept being offered forever, because the phone was not listening to
		 * the room it was offering.
		 *
		 * Nothing else covers it. The viewport list comes from an IntersectionObserver over
		 * RENDERED cards, which a held note is not, and the "no local content yet" force-connect
		 * drains itself as soon as the room syncs.
		 *
		 * Appended AFTER the visible cards deliberately. Rooms are connected front to back at
		 * roughly 4.3 handshakes a second, so position decides who waits - and the cards somebody
		 * is actually looking at keep the front of the queue.
		 */
		const held = withheldNoteIdsRef.current;
		const withSockets = held && held.size > 0
			? uniqueIds([...visible, ...held])
			: visible;
		const signature = `${withSockets.join('\u001f')}||${recentNoteIdsRef.current.join('\u001f')}`;
		if (signature === publishedViewportSignatureRef.current) return;
		publishedViewportSignatureRef.current = signature;
		manager.setViewportRooms(withSockets, recentNoteIdsRef.current);
	}, [isGridVisible, manager]);

	// Held ids are part of the published set now, so a change to them has to republish - without
	// this a newly held note waits for an unrelated viewport event before anyone connects it.
	const withheldRoomsSignature = React.useMemo(
		() => (props.withheldNoteIds ? [...props.withheldNoteIds].sort().join('\u001f') : ''),
		[props.withheldNoteIds]
	);
	React.useEffect(() => {
		publishViewportRooms();
	}, [publishViewportRooms, recentNoteIdsSignature, withheldRoomsSignature]);

	React.useEffect(() => {
		if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return;
		// sectionRef, NOT gridRef. The grid container is only rendered when
		// `visibleIds.length > 0`, so on a cold boot it does not exist yet when this
		// effect first runs — and nothing in the dependency list changes when the notes
		// finally arrive, so the observer would never attach and the viewport would
		// never be reported. The result would have been a grid where only the eight
		// recently-opened notes ever connected: no error, no warning, the feature
		// silently doing almost nothing. The <section> is always rendered, and
		// everything we care about is inside it, so observing it has no such window.
		const root = sectionRef.current;
		if (!root) return;

		// The visible set is maintained continuously and accurately. Whether we ACT on
		// it is a separate question, answered by the scroll-idle gate in
		// publishViewportRooms — which is why there are no per-element timers here any
		// more. Keeping the set honest and deferring the decision is simpler than
		// trying to guess, per card, whether the user meant to stop.
		const observer = new IntersectionObserver(
			(entries) => {
				let changed = false;
				for (const entry of entries) {
					const noteId = (entry.target as HTMLElement).dataset.noteId;
					if (!noteId) continue;
					if (entry.isIntersecting) {
						if (!visibleNoteIdsRef.current.has(noteId)) changed = true;
						visibleNoteIdsRef.current.add(noteId);
						continue;
					}
					if (visibleNoteIdsRef.current.delete(noteId)) changed = true;
				}
				if (changed) publishViewportRooms();
			},
			{
				rootMargin: `${Math.round(window.innerHeight * (isCoarsePointer
					? VIEWPORT_CONNECT_OVERSCAN_RATIO_COARSE
					: VIEWPORT_CONNECT_OVERSCAN_RATIO_FINE))}px 0px`,
			}
		);

		const onScroll = (): void => {
			isScrollingRef.current = true;
			window.clearTimeout(scrollIdleTimerRef.current);
			scrollIdleTimerRef.current = window.setTimeout(() => {
				scrollIdleTimerRef.current = 0;
				isScrollingRef.current = false;
				// Publish on the way out of a scroll whether or not a change was
				// recorded during it: the set that matters is the one we have now.
				publishViewportRooms();
			}, SCROLL_IDLE_PUBLISH_MS);
		};
		window.addEventListener('scroll', onScroll, { passive: true });

		const observed = new Set<Element>();
		const syncObservedNodes = (): void => {
			// Array.from, not the NodeList directly: it is ArrayLike but not typed as
			// Iterable under this tsconfig's lib set.
			const nodes = new Set<Element>(Array.from(root.querySelectorAll('[data-note-id]')));
			for (const node of nodes) {
				if (observed.has(node)) continue;
				observed.add(node);
				observer.observe(node);
			}
			for (const node of observed) {
				if (nodes.has(node)) continue;
				observed.delete(node);
				observer.unobserve(node);
				const noteId = (node as HTMLElement).dataset.noteId;
				if (!noteId) continue;
				// An unmounted card is off screen by definition; the virtualizer only
				// unmounts what has left the window. Waiting for an observer callback
				// that will never come would pin it in the set forever.
				visibleNoteIdsRef.current.delete(noteId);
			}
		};

		syncObservedNodes();
		publishViewportRooms();
		const mutations = new MutationObserver(() => syncObservedNodes());
		mutations.observe(root, { childList: true, subtree: true });

		return () => {
			window.removeEventListener('scroll', onScroll);
			window.clearTimeout(scrollIdleTimerRef.current);
			scrollIdleTimerRef.current = 0;
			isScrollingRef.current = false;
			mutations.disconnect();
			observer.disconnect();
			observed.clear();
		};
	}, [isCoarsePointer, isGridVisible, props.activeWorkspaceId, props.viewMode, publishViewportRooms]);


	// ── Track when all docs are loaded (drives shimmer + layout animations) ─
	//
	// On a page refresh, IndexedDB caches the note list so orderedIds is
	// non-empty immediately — the shimmer shows while Yjs syncs.
	//
	// On first login (cleared cache) IndexedDB is empty, so orderedIds starts
	// as [] and the old code immediately set allDocsLoaded=true.  When notes
	// arrived from the server shortly after, the `if (allDocsLoaded) return`
	// guard blocked the reset, so no shimmer ever appeared.
	//
	// Fix: allow allDocsLoaded to reset to false while the initial load is
	// still in progress (initialLoadCompleteRef not yet set).  Once a full
	// set of notes has been loaded we freeze it at true so that creating a
	// new note doesn't re-shimmer every existing card.
	React.useEffect(() => {
		const canResolveWithoutRegistryOrder = !noteOrder && orderedIds.length > 0;
		if (!noteOrder && !canResolveWithoutRegistryOrder) return;
		// Stall timeout FIRST, before the unresolved check below.
		//
		// This used to sit after it, which made the escape hatch unreachable in precisely the
		// situation it exists for: unresolved notes returned early, so a stalled shimmer could
		// never be forced open. Proven with `?syncDiag=1`: the capture showed
		// `shimmer-stall-timeout-fired` with no `grid-revealed-GAVE-UP` mark after it, because the
		// code that writes it was never reached. After the reorder the mark appears.
		if (shimmerStalled) {
			initialLoadCompleteRef.current = true;
			if (!allDocsLoaded) {
				// This used to report ONLY the unresolved count, which is how the real cause hid
				// for so long: on a slow connection that count is 0 (every note renders fine from
				// its snapshot) and the line read as though nothing was wrong, while what had
				// actually held the gate for the full 5s was the registry WS sync below. Name the
				// condition, not just the symptom.
				recordSyncDiagMark(
					'grid-revealed-GAVE-UP',
					`${unresolvedOrderedIds.length} of ${orderedIds.length} notes unresolved`
					+ `, registryWsSynced=${connection.registryWsSynced}`
					+ `, pendingNoteWsSync=${connection.pendingNoteWsSync}`
					+ `, connection=${connection.state}`
				);
				setAllDocsLoaded(true);
			}
			return;
		}
		if (orderedIds.length > 0 && unresolvedOrderedIds.length > 0) {
			// Keep the startup gate aligned with the real render path: an ordered
			// note is not ready until it can render as either a live doc or a
			// snapshot-backed shell. Otherwise the splash can fade into skeletons.
			if (!initialLoadCompleteRef.current) {
				setAllDocsLoaded(false);
			}
			return;
		}
		// All present notes have loaded docs (or the workspace is genuinely empty).
		// On fresh login with an empty IDB, also wait for the
		// registry WS sync so cards have real content before the shimmer lifts.
		// Without this, cards inflate from near-empty to full height after shimmer
		// clears, causing layout shifts. This must also hold when `orderedIds` is
		// still empty on a cold boot: an empty pre-sync registry snapshot is not yet
		// evidence that the workspace is genuinely empty, and lifting the splash at
		// that point exposes the note grid while cards stream in and repack. When the
		// app is offline, no registry WS sync will ever arrive, so locally-created
		// workspaces/notes must be allowed to finish hydrating from their in-memory
		// docs alone.
		if (
			!initialLoadCompleteRef.current &&
			noteOrder != null &&
			connection.state !== 'offline' &&
			!connection.registryWsSynced
		) {
			// Registry WS sync hasn't completed yet — hold the shimmer even if the
			// current Yjs order is empty, because fresh installs start with an empty
			// IDB snapshot before the server sends the real registry contents.
			setAllDocsLoaded(false);
			return;
		}
		// Post-WS-sync grace period: if registryWsSynced JUST fired and orderedIds is
		// still empty, hold the shimmer for up to 200 ms so Yjs note data can propagate
		// through React's render pipeline. Without this, fresh login can briefly show
		// an empty grid then flood with cards — the "chaotic grid" bug.
		if (
			!initialLoadCompleteRef.current &&
			noteOrder != null &&
			connection.registryWsSynced &&
			orderedIds.length === 0 &&
			wsSyncJustFired
		) {
			setAllDocsLoaded(false);
			return;
		}
		// Fresh-login guard: hold the shimmer while note rooms that had empty IDB are
		// still waiting for their first WS sync. On a fresh install every note doc is
		// a stub Y.Doc (no IDB data); getDocWithSync resolves immediately and adds the
		// stub to docsById, making docsById look "complete" before any real content has
		// arrived from the server. Without this guard the shimmer clears to reveal a
		// grid of empty "Untitled" cards that slowly populate over 30–60 seconds.
		// DocumentManager tracks these rooms in noIdbContentRooms and surfaces the
		// count via connection.pendingNoteWsSync, decrementing as each WS sync fires.
		// The stall watchdog (SHIMMER_STALL_TIMEOUT_MS, 20s with nothing arriving) is the fallback
		// for offline/stall cases. The first screen no longer waits on this (viewportLayoutSettled).
		if (
			!initialLoadCompleteRef.current &&
			noteOrder != null &&
			connection.registryWsSynced &&
			orderedIds.length > 0 &&
			connection.pendingNoteWsSync > 0
		) {
			setAllDocsLoaded(false);
			return;
		}
		// All present notes have loaded docs (or the workspace is genuinely empty).
		if (orderedIds.length > 0) {
			// Freeze: from now on don't allow going back to false.
			initialLoadCompleteRef.current = true;
		}
		if (!allDocsLoaded) {
			recordSyncDiagMark('grid-revealed-ALL-LOADED', `${orderedIds.length} notes`);
			setAllDocsLoaded(true);
		}
	}, [noteOrder, orderedIds, unresolvedOrderedIds.length, allDocsLoaded, connection.registryWsSynced, connection.state, wsSyncJustFired, shimmerStalled, connection.pendingNoteWsSync]);

	React.useEffect(() => {
		props.onSyncProgress?.(connection.pendingNoteWsSync, {
			totalOrdered: orderedIds.length,
			loaded: loadedNoteCount,
			unresolved: unresolvedOrderedIds.length,
			registrySynced: connection.registryWsSynced,
			digestShellCount: digestShellById.size,
			connectionState: String(connection.state),
		});
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [connection.pendingNoteWsSync, connection.registryWsSynced, connection.state, digestShellById.size, loadedNoteCount, orderedIds.length, unresolvedOrderedIds.length]);

	React.useEffect(() => {
		if (!allDocsLoaded) {
			setInitialDataSettled(false);
			return;
		}
		setInitialDataSettled(false);
		const timeoutId = setTimeout(() => {
			setInitialDataSettled(true);
		}, INITIAL_DATA_SETTLE_MS);
		return () => {
			clearTimeout(timeoutId);
		};
	}, [allDocsLoaded, initialDataSettleSignature]);

	// The note order has stopped changing: the part of initialDataSettled that the first screen
	// needs, without the "every note has arrived" part it is built on (see viewportLayoutSettled).
	const [orderSettled, setOrderSettled] = React.useState(false);
	React.useEffect(() => {
		setOrderSettled(false);
		const timeoutId = setTimeout(() => setOrderSettled(true), INITIAL_DATA_SETTLE_MS);
		return () => clearTimeout(timeoutId);
	}, [initialDataSettleSignature]);

	const renderedIds = React.useMemo(() => {
		const pendingCommitted = pendingCommittedVisibleOrderRef.current;
		if (pendingCommitted) return pendingCommitted;
		// Warm layout cache stores pin-sorted order in layoutOrderIds; visibleIds can lag
		// on snapshot shells until user pin prefs hydrate. pickRenderedDisplayOrder bridges
		// that gap without reintroducing pin-toggle flicker (see memory/pinning-architecture.md).
		return pickRenderedDisplayOrder({
			layoutOrderIds,
			visibleIds,
			shouldPrioritizePinned: shouldPrioritizePinnedForDisplay,
			isPinned: (id) => noteSnapshotById.get(id)?.isPinned === true,
		});
	}, [layoutOrderIds, noteSnapshotById, shouldPrioritizePinnedForDisplay, visibleIds]);
	renderedIdsRef.current = renderedIds;
	const renderedIdsSignature = React.useMemo(() => renderedIds.join('\u001f'), [renderedIds]);
	const layoutMeasurementTargetIds = React.useMemo(
		() => (isGridVisible && props.viewMode === 'card' ? renderedIds.slice(0, viewportCapacity) : renderedIds),
		[isGridVisible, props.viewMode, renderedIds, viewportCapacity]
	);
	const shouldGateViewportBannerAssets = isGridVisible && props.viewMode === 'card' && Boolean(cachedLayoutSnapshotSeedKey);
	const viewportBannerUrls = React.useMemo(() => {
		if (!shouldGateViewportBannerAssets) return [] as string[];
		const urls: string[] = [];
		const seen = new Set<string>();
		for (const noteId of layoutMeasurementTargetIds) {
			const doc = docsById[noteId];
			const fileName = doc
				? readEffectiveNoteBannerFile(doc.getMap<any>('metadata'), noteBannerPrefsSnapshot[noteId] ?? null, noteId in noteBannerPrefsSnapshot)
				: (noteBannerPrefsSnapshot[noteId] ?? null);
			if (!fileName) continue;
			const url = getNoteBannerAssetUrl(fileName, props.themeId, 'card');
			if (seen.has(url)) continue;
			seen.add(url);
			urls.push(url);
		}
		return urls;
	}, [docsById, layoutMeasurementTargetIds, noteBannerPrefsSnapshot, props.themeId, shouldGateViewportBannerAssets]);
	const [viewportBannerAssetsReady, setViewportBannerAssetsReady] = React.useState(false);
	React.useEffect(() => {
		if (!shouldGateViewportBannerAssets || viewportBannerUrls.length === 0) {
			setViewportBannerAssetsReady(true);
			return;
		}

		let cancelled = false;
		setViewportBannerAssetsReady(false);
		const timeoutId = window.setTimeout(() => {
			if (!cancelled) setViewportBannerAssetsReady(true);
		}, 1200);
		void Promise.allSettled(viewportBannerUrls.map((url) => loadImage(url))).then(() => {
			if (!cancelled) setViewportBannerAssetsReady(true);
		});

		return () => {
			cancelled = true;
			window.clearTimeout(timeoutId);
		};
	}, [shouldGateViewportBannerAssets, viewportBannerUrls]);
	/**
	 * How every card on screen actually resolved, and how many resolved to NOTHING.
	 *
	 * Added because "a lot of note cards with no data, no shimmer, just a title of Untitled" could
	 * not be explained by reading the source, and measuring the digest on a different account
	 * found zero empty shells — so the cause is still open. Reading this codebase's timing bugs
	 * from the source has a documented five-for-five failure rate; the two that have been solved
	 * recently were both solved by a capture.
	 *
	 * `blankLive` is the number that matters: a live doc that passed hasRenderableNoteContent()
	 * (so it rendered as a card, with no shimmer) while having no title, no content, no checklist
	 * and no drawings. That is exactly the reported symptom, and the predicate allows it, because
	 * canonical METADATA alone is enough to count as renderable.
	 *
	 * Dev/debug only, and capped, so it cannot cost anything in a normal session.
	 */
	const cardResolutionCounts = React.useMemo(() => {
		if (!startupDebugEnabled) return null;
		let fromLive = 0;
		let fromShell = 0;
		let skeleton = 0;
		let blankLive = 0;
		let blankShell = 0;
		for (const noteId of renderedIds.slice(0, 200)) {
			const liveDoc = docsById[noteId] ?? manager.peekDoc(noteId) ?? null;
			const liveRenderable = Boolean(liveDoc && hasRenderableNoteContent(liveDoc));
			if (liveRenderable && liveDoc) {
				fromLive += 1;
				const empty = liveDoc.getText('title').length === 0
					&& liveDoc.getText('content').length === 0
					&& liveDoc.getXmlFragment('contentRich').length === 0
					&& liveDoc.getArray('checklist').length === 0
					&& liveDoc.getArray('drawingIds').length === 0;
				if (empty) blankLive += 1;
				continue;
			}
			const shellDoc = snapshotDocById.get(noteId) ?? null;
			if (shellDoc) {
				fromShell += 1;
				const empty = shellDoc.getText('title').length === 0
					&& shellDoc.getText('content').length === 0
					&& shellDoc.getXmlFragment('contentRich').length === 0
					&& shellDoc.getArray('checklist').length === 0
					&& shellDoc.getArray('drawingIds').length === 0;
				if (empty) blankShell += 1;
				continue;
			}
			skeleton += 1;
		}
		return { fromLive, fromShell, skeleton, blankLive, blankShell };
	}, [docsById, manager, renderedIds, snapshotDocById, startupDebugEnabled]);
	const measuredRenderedCardCount = React.useMemo(
		() => renderedIds.reduce((count, id) => count + (noteHeightByIdRef.current.has(id) ? 1 : 0), 0),
		[noteHeightsVersion, renderedIds]
	);
	const measuredLayoutTargetCount = React.useMemo(
		() => layoutMeasurementTargetIds.reduce((count, id) => count + (noteHeightByIdRef.current.has(id) ? 1 : 0), 0),
		[layoutMeasurementTargetIds, noteHeightsVersion]
	);
	React.useEffect(() => {
		if (!startupDebugEnabled) return;
		const blocker = !noteOrder
			? 'waiting-note-order'
			: !allDocsLoaded
				? orderedIds.length > 0 && unresolvedOrderedIds.length > 0
					? 'waiting-note-docs'
					: connection.state !== 'offline' && !connection.registryWsSynced
						? 'waiting-registry-ws-sync'
						: 'waiting-doc-load-gate'
				: !initialDataSettled
					? 'waiting-data-quiescence'
				: props.enableLayoutAnimations && !layoutReady
					? 'waiting-layout-ready'
					: !initialLayoutSettled
						? renderedIds.length === 0 || !isGridVisible || props.viewMode !== 'card'
							? 'waiting-initial-layout-bypass'
							: measuredLayoutTargetCount < layoutMeasurementTargetIds.length
								? 'waiting-card-measurements'
								: 'waiting-layout-quiescence'
						: 'ready';
		// Only updated when the blocker actually changes, so it stays stable between
		// transitions and cannot churn the dedupe below.
		const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
		if (blockerStartedAtRef.current.blocker !== blocker) {
			if (blockerStartedAtRef.current.blocker) {
				lastBlockerTransitionRef.current = {
					from: blockerStartedAtRef.current.blocker,
					heldMs: Math.round(nowMs - blockerStartedAtRef.current.at),
				};
			}
			blockerStartedAtRef.current = { blocker, at: nowMs };
		}
		const snapshot = JSON.stringify({
			workspaceId: props.activeWorkspaceId ?? null,
			blocker,
			previousBlocker: lastBlockerTransitionRef.current?.from ?? null,
			previousBlockerHeldMs: lastBlockerTransitionRef.current?.heldMs ?? null,
			noteOrderReady: Boolean(noteOrder),
			orderedCount: orderedIds.length,
			visibleCount: visibleIds.length,
			renderedCount: renderedIds.length,
			layoutMeasurementTargetCount: layoutMeasurementTargetIds.length,
			unresolvedOrderedCount: unresolvedOrderedIds.length,
			docCount: Object.keys(docsById).length,
			allDocsLoaded,
			initialDataSettled,
			layoutReady,
			initialLayoutSettled,
			registryWsSynced: connection.registryWsSynced,
			pendingNoteWsSync: connection.pendingNoteWsSync,
			wsSyncJustFired,
			shimmerStalled,
			connectionState: connection.state,
			measuredRenderedCardCount,
			measuredLayoutTargetCount,
			// How the cards on screen resolved. blankLive > 0 means a card rendered from a live
			// doc that had canonical metadata but nothing to show - the "Untitled, no shimmer"
			// symptom.
			cardsFromLive: cardResolutionCounts?.fromLive ?? null,
			cardsFromShell: cardResolutionCounts?.fromShell ?? null,
			cardsAsSkeleton: cardResolutionCounts?.skeleton ?? null,
			cardsBlankFromLive: cardResolutionCounts?.blankLive ?? null,
			cardsBlankFromShell: cardResolutionCounts?.blankShell ?? null,
			digestShellCount: digestShellById.size,
			noteHeightsVersion,
			viewMode: props.viewMode,
			isGridVisible,
		});
		if (startupDebugSnapshotRef.current === snapshot) return;
		startupDebugSnapshotRef.current = snapshot;
		const parsedSnapshot = JSON.parse(snapshot);
		void logClientEvent('NOTE_GRID_STARTUP', parsedSnapshot);
	}, [cardResolutionCounts, digestShellById, allDocsLoaded, connection.pendingNoteWsSync, connection.registryWsSynced, connection.state, docsById, initialDataSettled, initialLayoutSettled, isGridVisible, layoutMeasurementTargetIds.length, layoutReady, manager, measuredLayoutTargetCount, measuredRenderedCardCount, noteHeightsVersion, noteOrder, orderedIds, props.activeWorkspaceId, props.enableLayoutAnimations, props.viewMode, renderedIds, shimmerStalled, startupDebugEnabled, visibleIds, wsSyncJustFired]);
	React.useEffect(() => {
		return () => {
			if (touchLongPressTimerRef.current && typeof window !== 'undefined') {
				window.clearTimeout(touchLongPressTimerRef.current);
				touchLongPressTimerRef.current = 0;
			}
		};
	}, []);

	React.useEffect(() => {
		if (!allDocsLoaded) {
			setInitialLayoutSettled(false);
			return;
		}
		if (!initialDataSettled) {
			setInitialLayoutSettled(false);
			return;
		}
		if (props.enableLayoutAnimations && !layoutReady) {
			setInitialLayoutSettled(false);
			return;
		}
		if (!viewportBannerAssetsReady) {
			setInitialLayoutSettled(false);
			return;
		}
		if (!isGridVisible || props.viewMode !== 'card' || renderedIds.length === 0) {
			setInitialLayoutSettled(true);
			return;
		}
		const allLayoutTargetsMeasured = layoutMeasurementTargetIds.every((id) => noteHeightByIdRef.current.has(id));
		if (!allLayoutTargetsMeasured) {
			setInitialLayoutSettled(false);
			return;
		}

		let cancelled = false;
		// Do NOT clear viewportAnchorColumnsRef here. This effect re-fires on every
		// noteHeightsVersion bump (e.g. after every drag-drop card remeasure), and
		// clearing the anchor map at that point destroys the anchors set by
		// commitVisibleOrder, leaving the post-drag repack with viewportAnchorCount=0
		// and causing unrelated notes to change columns.  Anchors are cleared on
		// workspace/view-mode change (line ~1419) which is the correct reset point.
		const rafIds: number[] = [];
		const baselineHeightVersion = latestNoteHeightsVersionRef.current;
		const waitForStableFrames = (remainingFrames: number): void => {
			const rafId = requestAnimationFrame(() => {
				if (cancelled) return;
				if (latestNoteHeightsVersionRef.current !== baselineHeightVersion) {
					setInitialLayoutSettled(false);
					return;
				}
				if (remainingFrames <= 1) {
					setInitialLayoutSettled(true);
					return;
				}
				waitForStableFrames(remainingFrames - 1);
			});
			rafIds.push(rafId);
		};

		setInitialLayoutSettled(false);
		// Quiescence gate: after the docs load, wait until every visible card has
		// been measured and no card-height changes occur for a few paint frames.
		// This ties splash dismissal to actual grid stability rather than elapsed time.
		waitForStableFrames(4);
		return () => {
			cancelled = true;
			for (const rafId of rafIds) {
				cancelAnimationFrame(rafId);
			}
		};
	}, [allDocsLoaded, initialDataSettled, isGridVisible, layoutMeasurementTargetIds, layoutReady, noteHeightsVersion, props.enableLayoutAnimations, props.viewMode, renderedIds.length, viewportBannerAssetsReady]);

	// ── Viewport-first layout settled ─────────────────────────────────────
	// Mirrors initialLayoutSettled but only waits for the first viewportCapacity
	// cards. On a 1000-note workspace this fires after ~20 cards are ready rather
	// than all 1000, making the splash feel instant while the rest load silently.
	//
	// "Holding still" is judged on THOSE cards' heights only. It used to be any card's: every
	// measurement anywhere restarted the wait, and on a fresh login the notes below the fold are
	// streaming in and being measured the whole time, so the first screen, drawn and still, could be
	// held behind the splash for another 8s (measured). Cards below the screen cannot move the ones
	// on it: a column's cards are stacked from the top, and the balancer only moves bottom cards.
	// Keyed by content: renderedIds is a new array whenever any note arrives, and a new identity here
	// restarted the wait just the same as a real change did.
	const viewportGateKey = renderedIds.slice(0, viewportCapacity).join('\u001f');
	const viewportGateIds = React.useMemo(() => (viewportGateKey ? viewportGateKey.split('\u001f') : []), [viewportGateKey]);
	const readViewportHeightSignature = React.useCallback(
		() => viewportGateIds.map((id) => noteHeightByIdRef.current.get(id) ?? -1).join(','),
		[viewportGateIds]
	);
	const viewportHeightSignature = React.useMemo(
		() => {
			void noteHeightsVersion;
			return readViewportHeightSignature();
		},
		[noteHeightsVersion, readViewportHeightSignature]
	);
	// For each card on screen: drawn from its document (L), from a shell (S), or not drawable (-).
	const viewportDrawableSignature = React.useMemo(
		() => viewportGateIds.map((id) => {
			const liveDoc = docsById[id] ?? manager.peekDoc(id) ?? null;
			if (liveDoc && hasRenderableNoteContent(liveDoc)) return 'L';
			return snapshotDocById.has(id) ? 'S' : '-';
		}).join(''),
		[docsById, manager, snapshotDocById, viewportGateIds]
	);
	React.useEffect(() => {
		// List/strip views need no card measurement — settle immediately.
		if (!isGridVisible || props.viewMode !== 'card') {
			setViewportLayoutSettled(true);
			return;
		}
		if (!noteOrder && orderedIds.length === 0) { setViewportLayoutSettled(false); return; }
		// The screen is ready when the cards ON it can be drawn for real, not when every note in
		// the workspace has arrived.
		//
		// This used to wait for every note's own document (allDocsLoaded, pendingNoteWsSync) and
		// lean on a fixed 5s timer to stop waiting. Measured on a real account on a fresh install:
		// one note takes 6.5s to arrive on average and up to 27s, even on localhost, so the timer
		// fired every time, and after it the check below accepted a skeleton as ready (an empty
		// Y.Doc and its own invented height). So the splash either lifted onto skeletons, which then
		// reflowed the grid hundreds of times as notes landed (7 runs of 9), or, when notes happened
		// to keep arriving without a lull, waited about 30s for all of them (the other 2).
		//
		// A card the server's digest describes is drawn from that, at its real size, so the screen
		// no longer needs the documents behind it. What still has to hold: the note order is known
		// and has stopped changing, and every card on screen is drawn from a document or a shell
		// and has been measured as drawn (skeletons don't report heights any more, see
		// isShowingSkeleton in VirtualizedNoteColumn.tsx).
		if (!orderSettled) { setViewportLayoutSettled(false); return; }
		if (props.preferencesReady === false) { setViewportLayoutSettled(false); return; }
		if (!viewportBannerAssetsReady) { setViewportLayoutSettled(false); return; }
		// The order itself must come from the server's registry, not a stale or empty local copy.
		if (noteOrder != null && connection.state !== 'offline' && !connection.registryWsSynced && !shimmerStalled) {
			setViewportLayoutSettled(false); return;
		}
		if (noteOrder != null && connection.registryWsSynced && orderedIds.length === 0 && wsSyncJustFired) {
			setViewportLayoutSettled(false); return;
		}
		// Only check the first viewportCapacity cards.
		const viewportIds = viewportGateIds;
		if (viewportIds.length === 0) { setViewportLayoutSettled(false); return; }
		// Notes are still arriving and there's room on the screen for them.
		if (heldNoteIds.size > 0 && viewportIds.length < viewportCapacity) { setViewportLayoutSettled(false); return; }
		const viewportDrawable = !viewportDrawableSignature.includes('-');
		if (!viewportDrawable) { setViewportLayoutSettled(false); return; }
		// All viewport card heights must be measured.
		const viewportMeasured = viewportIds.every((id) => noteHeightByIdRef.current.has(id));
		if (!viewportMeasured) { setViewportLayoutSettled(false); return; }
		// Wait for 2 frames in which the cards on screen keep their heights.
		let cancelled = false;
		const rafIds: number[] = [];
		let baselineSignature = readViewportHeightSignature();
		const waitForStableFrames = (remaining: number): void => {
			const rafId = requestAnimationFrame(() => {
				if (cancelled) return;
				const current = readViewportHeightSignature();
				if (current !== baselineSignature) {
					// Moved: start counting again from here rather than giving up and relying on some
					// other change to run this effect again (which could be a long time coming).
					baselineSignature = current;
					setViewportLayoutSettled(false);
					waitForStableFrames(2);
					return;
				}
				if (remaining <= 1) { setViewportLayoutSettled(true); return; }
				waitForStableFrames(remaining - 1);
			});
			rafIds.push(rafId);
		};
		setViewportLayoutSettled(false);
		waitForStableFrames(2);
		return () => {
			cancelled = true;
			for (const rafId of rafIds) cancelAnimationFrame(rafId);
		};
	// Deliberately not docsById / snapshotDocById / noteHeightsVersion themselves: they change every
	// time ANY note arrives, which restarted this wait over and over for notes nowhere near the
	// screen. The two signatures change only when a card on screen does.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [connection.registryWsSynced, connection.state, isGridVisible, noteOrder, orderedIds.length, orderSettled,
		props.preferencesReady, props.viewMode, readViewportHeightSignature, shimmerStalled, viewportBannerAssetsReady,
		heldNoteIds.size > 0, viewportCapacity, viewportDrawableSignature, viewportGateIds, viewportHeightSignature, wsSyncJustFired]);

	React.useEffect(() => {
		if (!allDocsLoaded) {
			readyNotifiedRef.current = false;
			return;
		}
		if (!initialDataSettled) return;
		if (!initialLayoutSettled) return;
		// Never report "ready" while we do not yet know what notes exist.
		//
		// Both ready callbacks dismiss the splash, and both are driven by LAYOUT settling — which
		// settles perfectly happily when there is nothing to lay out. So a cold boot whose registry
		// has not synced reported ready with zero notes, the splash went away, and the user landed
		// on an empty grid reading "Loading notes…" with no progress and no spinner. This is the
		// same condition that renders that message, deliberately: if the grid would say it is
		// loading, the splash must not have gone.
		//
		// It has to gate the FIRING rather than the handler, because both are one-shot via refs —
		// refusing inside the handler would mean they never fire at all. isAwaitingFirstNoteOrder
		// is therefore a dependency, so the effect re-runs and fires the moment it clears.
		if (isAwaitingFirstNoteOrder) return;

		if (readyNotifiedRef.current) return;
		if (startupDebugEnabled) {
			const readySnapshot = {
				workspaceId: props.activeWorkspaceId ?? null,
				orderedCount: orderedIds.length,
				visibleCount: visibleIds.length,
				renderedCount: renderedIds.length,
				measuredRenderedCardCount,
				noteHeightsVersion,
				registryWsSynced: connection.registryWsSynced,
				connectionState: connection.state,
				allDocsLoaded,
				initialDataSettled,
				layoutReady,
				initialLayoutSettled,
			};
				void logClientEvent('NOTE_GRID_STARTUP_READY', readySnapshot);
		}
		readyNotifiedRef.current = true;
		props.onReady?.();
	}, [allDocsLoaded, connection.registryWsSynced, connection.state, initialDataSettled, initialLayoutSettled, isAwaitingFirstNoteOrder, layoutReady, measuredRenderedCardCount, noteHeightsVersion, orderedIds.length, props.activeWorkspaceId, props.onReady, renderedIds.length, startupDebugEnabled, visibleIds.length]);

	// ── onViewportReady — fires as soon as viewport-visible layout is stable ──
	// Fires before onReady on large workspaces. Drives splash dismissal so the
	// overlay is never on screen longer than needed.
	React.useEffect(() => {
		if (!viewportLayoutSettled) return;
		// Same guard as onReady above, and for the same reason — see that comment. This path is
		// the one that actually bit: viewportLayoutSettled short-circuits to TRUE for list and
		// strip views, and whenever the grid is not visible, so it can settle with no notes at all.
		if (isAwaitingFirstNoteOrder) return;
		if (viewportReadyNotifiedRef.current) return;
		viewportReadyNotifiedRef.current = true;
		props.onViewportReady?.();
	}, [viewportLayoutSettled, isAwaitingFirstNoteOrder, props.onViewportReady]);

	const groupedSections = React.useMemo<NoteGridSection[]>(() => {
		return buildNoteGroupSections({
			renderedIds,
			noteSnapshotById,
			sortGrouping: props.sortGrouping,
			sortMode: props.sortMode,
		});
	}, [noteSnapshotById, props.sortGrouping, props.sortMode, renderedIds]);
	const noteById = React.useMemo(() => {
		const map = new Map<string, Note>();
		// Persist whether a card is a shared alias so downstream menu and drag logic
		// can disable local-only actions like trashing or reordering that shared notes
		// should not perform inside the receiver workspace.
		for (const id of renderedIds) {
			map.set(id, {
				id,
				isShared: sharedNoteIdSet.has(id),
				isPinned: noteSnapshotById.get(id)?.isPinned === true,
			});
		}
		return map;
	}, [noteSnapshotById, renderedIds, sharedNoteIdSet]);

	// ── Column computation: packedColumns ─────────────────────────────────
	// Two-layer masonry. The canonical layer is a round-robin deal that preserves
	// reading order; the display layer then migrates individual bottom notes from
	// the tallest column to the shortest to even the columns out. Cards above the
	// bottom of the shortest column never move.
	//
	// These are DISPLAY columns: flattenColumns(columns) === renderedIds does NOT
	// hold, by design — that is the whole point of migrating a note between
	// columns. The canonical note order lives in Yjs and is never derived from
	// these columns by flattening. A drag commit maps them back through
	// resolveGridDropOrder (see commitVisibleOrder), NOT flattenColumns.
	//
	// The previous slot-based balancer preserved that invariant but could only
	// move the boundary between columns, re-dealing the entire tail; with tall
	// cards it was too coarse to balance at all and gave up leaving large gaps.
	const packedLayout = React.useMemo(() => {
		const fallbackH = Math.min(props.maxCardHeightPx, 220);
		const gapPx = mobileGridGapPx ?? 16;
		// Two-layer masonry (see layout.ts "Option B"):
		//
		//  1. Canonical layer — deal the notes round-robin. Card i goes to column
		//     i % columnCount, so reading order is preserved and the same notes
		//     appear in the same order whether you're on a 2-column phone or a
		//     6-column desktop.
		//  2. Display layer — rebalance ONLY the bottom of the grid, by migrating
		//     the bottom note of the tallest column to the shortest column, one
		//     note per pass.
		//
		// The slot-based balancer this replaces could only shift the BOUNDARY
		// between columns, which re-deals the whole tail; with tall cards that is
		// too coarse to actually even the columns out. Migrating individual bottom
		// notes leaves everything above untouched (your grocery list stays exactly
		// where it was) and only rearranges the notes at the very bottom, which are
		// the ones least likely to be hunted for by position.
		//
		// These display columns deliberately do NOT satisfy
		// flattenColumns(columns) === renderedIds, so they must never be written to
		// Yjs or used to derive a commit order — see commitVisibleOrder, which
		// resolves drag intent from the dragged note's column neighbour instead.
		//
		// maxPasses scales with column count: a 6-10 column desktop can need far
		// more than the default 8 migrations before it settles.
		const canonicalColumns = dealIntoColumns(renderedIds, columnCount);
		const columns = computeDisplayColumns({
			canonicalColumns,
			heightById: packedHeightLookup,
			gapPx,
			fallbackHeightPx: fallbackH,
			thresholdPx: 150,
			maxPasses: Math.max(8, columnCount * 4),
		});
		// Placement decisions feed debug logging only; packing is tail-balanced deal.
		const placementDecisions = new Map<string, StableMasonryPlacementDecision>();
		const columnHeightsAtDecision = new Array<number>(columns.length).fill(0);
		for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
			const columnIds = columns[columnIndex] ?? [];
			for (let siblingIndex = 0; siblingIndex < columnIds.length; siblingIndex++) {
				const noteId = columnIds[siblingIndex];
				placementDecisions.set(noteId, {
					noteId,
					assignedColumn: columnIndex,
					assignedSiblingIndex: siblingIndex,
					previousColumn: settledColumnByIdRef.current.get(noteId) ?? null,
					previousSiblingIndex: settledSiblingIndexByIdRef.current.get(noteId) ?? null,
					shortestColumn: columnIndex,
					shortestColumnHeight: 0,
					preferredColumn: settledColumnByIdRef.current.get(noteId) ?? null,
					preferredColumnHeight: null,
					anchoredColumn: null,
					stabilitySlackPx: 0,
					measuredHeight: packedHeightLookup.get(noteId) ?? fallbackH,
					columnHeightsAtDecision,
					viewportStabilityOverridden: false,
					stableOrderOverridden: false,
					tieBreakerOccurred: false,
					reason: 'reading-order-deal',
				});
			}
		}
		return { columns, placementDecisions };
		// noteHeightsVersion is load-bearing: the display layer balances BY measured
		// height, but those heights live in a ref the memo can't otherwise see
		// change. Without it the columns only re-balanced when the note list or
		// column count changed — so expanding a checklist's completed items, or
		// changing the text size, left the grid packed for the old heights.
	}, [columnCount, mobileGridGapPx, noteHeightsVersion, packedHeightLookup, props.maxCardHeightPx, renderedIds]);
	const packedColumns = packedLayout.columns;
	const resolvedBaseColumns = packedColumns;
	React.useEffect(() => {
		recordScrollDiagLayout(packedColumns, noteHeightsVersion, renderedIds);
	}, [noteHeightsVersion, packedColumns, renderedIds]);
	React.useEffect(() => {
		if (!SCROLL_DIAG_ENABLED) return;
		setScrollDiagNoteInfoLookup((noteId) => {
			const liveType = String(docsById[noteId]?.getMap('metadata').get('type') ?? '');
			const snapshotNote = workspaceRenderSnapshotNoteById.get(noteId);
			return {
				type: liveType || snapshotNote?.type || '',
				title: noteSnapshotById.get(noteId)?.title ?? snapshotNote?.title ?? '',
			};
		});
	}, [docsById, noteSnapshotById, workspaceRenderSnapshotNoteById]);
	const isListLikeView = props.viewMode === 'list' || props.viewMode === 'strip';
	const listColumnCount = React.useMemo(() => {
		if (isCoarsePointer) return 1;
		// List-like rows do not share the masonry card aspect ratio, so using the
		// masonry column count made them wait too long to grow and shrink. Drive
		// desktop list breakpoints from the measured section width instead.
		const listColumnGapPx = 8;
		const minListColumnWidthPx = props.viewMode === 'strip' ? 420 : 380;
		if (sectionWidthPx >= minListColumnWidthPx * 3 + listColumnGapPx * 2) return 3;
		if (sectionWidthPx >= minListColumnWidthPx * 2 + listColumnGapPx) return 2;
		return 1;
	}, [isCoarsePointer, props.viewMode, sectionWidthPx]);
	const dragColumns = React.useMemo(() => {
		if (!isListLikeView) return resolvedBaseColumns;
		if (groupedSections.length > 0) return [renderedIds];
		// Use renderedIds (includes pendingCommittedVisibleOrderRef after drop) — not
		// visibleIds. When previewColumns clears at drop, stale visibleIds briefly
		// reverts row order and remounts list rows (scroll jumps to top). Pair with
		// NoteListView keeping virtualization enabled during drag — do not disable
		// virtualization there to "fix" scroll; that remounts the full list instead.
		return splitIntoListColumns(renderedIds, listColumnCount);
	}, [groupedSections.length, isListLikeView, listColumnCount, renderedIds, resolvedBaseColumns]);

	// ── Wire up the drag manager ──────────────────────────────────────────
	// Passes baseColumns as the starting column layout.  During drag, the
	// manager computes previewColumns with the card at the live insertion
	// point; the grid renders whichever is available.
	// Read at drag time: ticking cards must never pick one up and move it.
	const selectionActiveRef = React.useRef(false);
	selectionActiveRef.current = Boolean(props.selection?.active);
	const dragManager = useNoteGridDragManager({
		sectionRef,
		gridRef,
		columns: dragColumns,
		visibleIds,
		canStartDrag: () => !isTrashView
			&& props.canReorder !== false
			&& !selectionActiveRef.current
			&& (!isCoarsePointer || (pendingTouchIntentRef.current && coarseTouchDragGateRef.current))
			&& !touchScrollDetectedRef.current
			&& Date.now() >= suppressTouchDragUntilRef.current,
		isTouchDragCandidate: () => pendingTouchIntentRef.current,
		onCommitOrder: (finalColumns, draggedId, draggedHeight, originalColumns) => commitVisibleOrder(finalColumns, draggedId, draggedHeight, originalColumns),
		onTouchDropCommit: props.onTouchReorderEnd,
		insertionSettleMs: isListLikeView ? 96 : 280,
		// Pin-tier drag preview/commit guards (user-scoped via notePinPreferences).
		isPinnedNote: (id) => noteSnapshotById.get(id)?.isPinned === true,
	});



	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (isListLikeView) return;
		if (shouldTemporarilyOverrideGridPlacement) return;
		let rafId = 0;
		const captureAnchors = (): void => {
			if (dragManager.activeDragId) return;
			// Don't overwrite anchors established at drag-commit (or by a prior scroll
			// capture) while a repack triggered by that change is still settling.
			// A RAF can fire between the drag-commit state update and the rebalance
			// effect settling, and if the user has scrolled past all notes by then,
			// the anchor map gets cleared — causing notes near the viewport to
			// unexpectedly swap columns during the still-pending repack.
			if (repackReasonRef.current !== 'settled') return;
			viewportAnchorSourceColumnsRef.current = resolvedBaseColumns.map((column) => [...column]);
			// Use the layout-calculated approach so the anchor map reflects computed
			// final positions rather than DOM positions that may still be animating
			// on the first RAF after a settle.
			const fallbackH = Math.min(props.maxCardHeightPx, 220);
			viewportAnchorColumnsRef.current = collectViewportAnchorColumnsFromLayout({
				columns: resolvedBaseColumns,
				heightById: noteHeightByIdRef.current,
				fallbackHeightPx: fallbackH,
				gapPx: readCssPxVariable('--grid-gap', 16),
				grid: gridRef.current,
				overscanPx: Math.max(24, Math.round(fallbackH * 0.2)),
			});
		};
		const scheduleCapture = (): void => {
			if (rafId) return;
			rafId = window.requestAnimationFrame(() => {
				rafId = 0;
				captureAnchors();
			});
		};
		scheduleCapture();
		window.addEventListener('scroll', scheduleCapture, { passive: true });
		window.addEventListener('resize', scheduleCapture);
		return () => {
			if (rafId) window.cancelAnimationFrame(rafId);
			window.removeEventListener('scroll', scheduleCapture);
			window.removeEventListener('resize', scheduleCapture);
		};
	}, [dragManager.activeDragId, isListLikeView, props.maxCardHeightPx, resolvedBaseColumns, shouldTemporarilyOverrideGridPlacement]);

	React.useEffect(() => {
		if (isListLikeView) {
			if (lastRebalanceSuppressionReasonRef.current !== 'list-like-view') {
				lastRebalanceSuppressionReasonRef.current = 'list-like-view';
				debugRebalanceSuppressed('list-like-view', { viewMode: props.viewMode });
			}
			return;
		}
		if (dragManager.activeDragId) {
			if (lastRebalanceSuppressionReasonRef.current !== 'active-drag') {
				lastRebalanceSuppressionReasonRef.current = 'active-drag';
				debugRebalanceSuppressed('active-drag', { draggedId: dragManager.activeDragId });
			}
			return;
		}
		lastRebalanceSuppressionReasonRef.current = null;
		const reason = repackReasonRef.current;
		const gapPx = mobileGridGapPx ?? readCssPxVariable('--grid-gap', 16);
		const fallbackH = Math.min(props.maxCardHeightPx, 220);
		const columnWidth = mobileCardWidthPx ?? readCssPxVariable('--note-card-width', 280);
		const previousColumns = settledColumnsRef.current;
		const previousLayout = previousColumns.length > 0
			? buildMasonryLayoutFromColumns({
				columns: previousColumns,
				columnWidth,
				gapPx,
				heightById: noteHeightByIdRef.current,
				fallbackHeightPx: fallbackH,
			})
			: null;
		const previousColumnSignature = previousColumns.map((column) => column.join('|')).join('||');
		const nextColumnSignature = resolvedBaseColumns.map((column) => column.join('|')).join('||');
		debugRepackReason(reason, {
			viewportAnchorCount: viewportAnchorColumnsRef.current.size,
			invalidatedCount: invalidatedNoteReasonsRef.current.size,
			recentlyMovedCount: recentlyMovedNoteIdsRef.current.size,
		});
		debugColumnHeightsBefore(previousLayout?.columnHeights ?? [], { reason });
		recordHeadingCollapseDebug('repackStart', { reason, renderedCount: renderedIds.length, columnCount });
		debugRepackStart(renderedIds.length, columnCount, reason);
		const masonryLayout = buildMasonryLayoutFromColumns({
			columns: resolvedBaseColumns,
			columnWidth,
			gapPx,
			heightById: noteHeightByIdRef.current,
			fallbackHeightPx: fallbackH,
		});
		if (previousColumnSignature === nextColumnSignature) {
			debugRebalanceSkipped('layout-unchanged', {
				reason,
				columnCount,
				viewportAnchorCount: viewportAnchorColumnsRef.current.size,
			});
		}
		recordHeadingCollapseDebug('repackEnd', { reason, renderedCount: renderedIds.length, columnCount });
		debugRepackEnd({
			renderedCount: renderedIds.length,
			columnCount,
			columns: resolvedBaseColumns,
			columnHeights: masonryLayout.columnHeights,
			reason,
			notePositions: masonryLayout.items.map((item) => ({
				noteId: item.id,
				measuredHeight: noteHeightByIdRef.current.get(item.id) ?? fallbackH,
				assignedColumn: item.columnIndex,
				assignedYPosition: item.y,
			})),
		});
		const previousItemById = new Map((previousLayout?.items ?? []).map((item) => [item.id, item]));
		const nextItemById = new Map(masonryLayout.items.map((item) => [item.id, item]));
		const nextColumnById = buildColumnById(resolvedBaseColumns);
		const nextSiblingIndexById = buildSiblingIndexById(resolvedBaseColumns);
		const visibleIdSet = new Set(visibleIds);
		for (const [noteId, decision] of packedLayout.placementDecisions) {
			const previousColumn = settledColumnByIdRef.current.get(noteId) ?? null;
			const previousSiblingIndex = settledSiblingIndexByIdRef.current.get(noteId) ?? null;
			const newColumn = nextColumnById.get(noteId) ?? decision.assignedColumn;
			const newSiblingIndex = nextSiblingIndexById.get(noteId) ?? decision.assignedSiblingIndex;
			const previousItem = previousItemById.get(noteId) ?? null;
			const nextItem = nextItemById.get(noteId) ?? null;
			const lastInvalidationReason = invalidatedNoteReasonsRef.current.get(noteId) ?? null;
			const isViewportAnchor = viewportAnchorColumnsRef.current.has(noteId);
			const isRecentlyMoved = recentlyMovedNoteIdsRef.current.has(noteId);
			const isAffectedByExpansion = expansionAffectedNoteIdsRef.current.has(noteId);
			const isHeightChanged = lastInvalidationReason !== null && lastInvalidationReason !== 'drag-drop';
			const isAllowedToReposition = !isViewportAnchor || isRecentlyMoved || isAffectedByExpansion || isHeightChanged;
			const stabilityPriority = isViewportAnchor && !isAllowedToReposition
				? 'anchor-locked'
				: isRecentlyMoved
					? 'dragged-note'
					: isAffectedByExpansion
						? 'expansion-affected'
						: isHeightChanged
							? 'height-affected'
							: isViewportAnchor
								? 'viewport-anchor'
								: 'offscreen-free';
			const placementPayload = {
				noteId,
				previousColumn,
				newColumn,
				previousSiblingIndex,
				newSiblingIndex,
				previousY: previousItem?.y ?? null,
				nextY: nextItem?.y ?? null,
				isVisible: visibleIdSet.has(noteId),
				isViewportAnchor,
				isRecentlyMoved,
				isHeightChanged,
				isAffectedByExpansion,
				isAllowedToReposition,
				stabilityPriority,
				lastInvalidationReason,
				columnHeightsAtDecision: [...decision.columnHeightsAtDecision],
				assignedColumn: decision.assignedColumn,
				assignedSiblingIndex: decision.assignedSiblingIndex,
				previousColumnPreference: decision.preferredColumn,
				previousSiblingPreference: decision.previousSiblingIndex,
				anchoredColumn: decision.anchoredColumn,
				shortestColumn: decision.shortestColumn,
				shortestColumnHeight: decision.shortestColumnHeight,
				preferredColumn: decision.preferredColumn,
				preferredColumnHeight: decision.preferredColumnHeight,
				stabilitySlackPx: decision.stabilitySlackPx,
				measuredHeight: decision.measuredHeight,
				reason: decision.reason,
				viewportStabilityOverridden: decision.viewportStabilityOverridden,
				stableOrderOverridden: decision.stableOrderOverridden,
				tieBreakerOccurred: decision.tieBreakerOccurred,
			};
			debugNotePlacementDecision(placementPayload);
			if (nextItem) {
				debugNotePositionAssigned({
					noteId,
					columnIndex: newColumn,
					siblingIndex: newSiblingIndex,
					y: nextItem.y,
					height: decision.measuredHeight,
					previousY: previousItem?.y ?? null,
					previousColumn,
					previousSiblingIndex,
				});
			}
			if (decision.viewportStabilityOverridden) {
				debugViewportStabilityOverride(placementPayload);
			}
			if (decision.stableOrderOverridden) {
				debugStableOrderOverride(placementPayload);
			}
			const logPayload = {
				noteId,
				previousColumn,
				newColumn,
				previousSiblingIndex,
				newSiblingIndex,
				measuredHeight: decision.measuredHeight,
				reason: decision.reason,
				preferredColumnHeight: decision.preferredColumnHeight,
				shortestColumnHeight: decision.shortestColumnHeight,
				stabilitySlackPx: decision.stabilitySlackPx,
			};
			if (previousColumn !== null && previousColumn !== newColumn) {
				debugColumnAssignmentChanged(logPayload);
				debugColumnSwap(placementPayload);
			}
			if (previousSiblingIndex !== null && previousSiblingIndex !== newSiblingIndex) {
				debugSiblingOrderChanged(logPayload);
			}
		}
		if (!shouldTemporarilyOverrideGridPlacement) {
			settledColumnsRef.current = resolvedBaseColumns.map((column) => [...column]);
			settledColumnByIdRef.current = nextColumnById;
			settledSiblingIndexByIdRef.current = nextSiblingIndexById;
		}
		invalidatedNoteReasonsRef.current.clear();
		expansionAffectedNoteIdsRef.current.clear();
		recentlyMovedNoteIdsRef.current.clear();
		repackReasonRef.current = 'settled';
	}, [columnCount, dragManager.activeDragId, isListLikeView, mobileCardWidthPx, mobileGridGapPx, packedLayout.placementDecisions, props.maxCardHeightPx, props.viewMode, renderedIds.length, resolvedBaseColumns, shouldTemporarilyOverrideGridPlacement, visibleIds]);

	// ── Active columns for rendering ──────────────────────────────────────
	// During drag, use previewColumns (with the card at the insertion point
	// and the placeholder holding the original space); otherwise use the
	// stable baseColumns.  framer-motion's `layout` prop on each card
	// automatically animates position changes when columns swap.
	const columns = dragManager.previewColumns ?? dragColumns;
	const listRenderColumns = React.useMemo(() => (isListLikeView ? columns : []), [columns, isListLikeView]);

	React.useEffect(() => {
		if (!props.listScrollAnchor || !isListLikeView) return;
		const anchorNoteId = props.listScrollAnchor.noteId;
		const inAnyColumn = listRenderColumns.some((column) => column.includes(anchorNoteId));
		if (!inAnyColumn) {
			props.onListScrollAnchorApplied?.();
		}
	}, [isListLikeView, listRenderColumns, props.listScrollAnchor, props.onListScrollAnchorApplied]);

	// Freeze touch actions during touch drag to prevent browser scroll interference.
	// Do NOT set overflow:hidden on html/body — it breaks position:sticky on
	// .app-main-sticky (scope chip) when the page is scrolled, making the chip
	// vanish. Scroll is suppressed via touch-action/overscroll-behavior plus
	// touchmove preventDefault while activeDragId is set on the grid section.
	React.useEffect(() => {
		if (!dragManager.isTouchDragging) return;
		if (typeof document === 'undefined') return;
		const html = document.documentElement;
		const body = document.body;
		const previous = {
			htmlTouchAction: html.style.touchAction,
			htmlOverscrollBehavior: html.style.overscrollBehavior,
			htmlUserSelect: html.style.userSelect,
			bodyTouchAction: body.style.touchAction,
			bodyOverscrollBehavior: body.style.overscrollBehavior,
			bodyUserSelect: body.style.userSelect,
			bodyWebkitUserSelect: body.style.webkitUserSelect,
		};
		html.style.touchAction = 'none';
		html.style.overscrollBehavior = 'none';
		html.style.userSelect = 'none';
		body.style.touchAction = 'none';
		body.style.overscrollBehavior = 'none';
		body.style.userSelect = 'none';
		body.style.webkitUserSelect = 'none';
		try {
			window.getSelection?.()?.removeAllRanges();
		} catch {
			// Ignore selection-clear failures on restricted browsers.
		}
		return () => {
			html.style.touchAction = previous.htmlTouchAction;
			html.style.overscrollBehavior = previous.htmlOverscrollBehavior;
			html.style.userSelect = previous.htmlUserSelect;
			body.style.touchAction = previous.bodyTouchAction;
			body.style.overscrollBehavior = previous.bodyOverscrollBehavior;
			body.style.userSelect = previous.bodyUserSelect;
			body.style.webkitUserSelect = previous.bodyWebkitUserSelect;
			// If a body-surface long-press drag was in progress, lockTouchSelection()
			// ran before isTouchDragging became true, so its snapshot captured the
			// true original userSelect (while the isTouchDragging snapshot captured
			// the already-locked 'none').  Calling unlockTouchSelection() here
			// overwrites the just-restored 'none' with the true original value.
			// unlockTouchSelection is a no-op when touchSelectionLockRef is null
			// (header/banner drags that never called lockTouchSelection).
			unlockTouchSelection();
		};
	}, [dragManager.isTouchDragging, unlockTouchSelection]);

	// When the max-card-height preference changes, previously measured heights can
	// go stale in TWO different directions, and they need different handling:
	//   - Cap went DOWN: any cached height taller than the new cap is definitely
	//     wrong now (it can't render that tall anymore) — clamp it immediately so
	//     packing doesn't reserve space for a size the card can no longer be.
	//   - Cap went UP: a cached height sitting exactly at the OLD cap was most
	//     likely clamped there, not genuinely that height — but nothing about
	//     raising a ceiling causes an already-mounted card to resize, so its
	//     ResizeObserver never fires and that stale-short value would otherwise
	//     sit there forever. Drop just those entries so the next layout pass
	//     re-measures them against the new, taller cap.
	// Skip the initial mount so we don't wipe heights seeded from localStorage.
	// Deliberately NOT clearing the whole cache either direction: that would force
	// an immediate fallback-estimate pack that can re-freeze the old layout before
	// live ResizeObserver measurements arrive — only entries that are actually
	// suspect (per the two rules above) get touched.
	const maxCardHeightPxInitializedRef = React.useRef(false);
	const prevMaxCardHeightPxRef = React.useRef(props.maxCardHeightPx);
	React.useEffect(() => {
		if (!maxCardHeightPxInitializedRef.current) {
			maxCardHeightPxInitializedRef.current = true;
			prevMaxCardHeightPxRef.current = props.maxCardHeightPx;
			return;
		}
		const previousMaxCardHeightPx = prevMaxCardHeightPxRef.current;
		prevMaxCardHeightPxRef.current = props.maxCardHeightPx;
		const capIncreased = props.maxCardHeightPx > previousMaxCardHeightPx;
		for (const [noteId, measuredHeight] of noteHeightByIdRef.current) {
			if (capIncreased && measuredHeight >= previousMaxCardHeightPx) {
				noteHeightByIdRef.current.delete(noteId);
				continue;
			}
			noteHeightByIdRef.current.set(noteId, Math.min(measuredHeight, props.maxCardHeightPx));
		}
		repackReasonRef.current = 'max-card-height-change';
		setNoteHeightsVersion((v) => v + 1);
	}, [props.maxCardHeightPx]);

	// Persist a DOM snapshot of currently mounted cards for warm starts and
	// local rect/height hydration. Height updates themselves now come from
	// per-card ResizeObservers so virtualized columns can keep offscreen estimates.
	React.useLayoutEffect(() => {
		if (!isGridVisible) return;
		if (isListLikeView) return;
		if (shouldTemporarilyOverrideGridPlacement) return;
		if (!initialLayoutSettled) return;
		const grid = gridRef.current;
		if (!grid) return;
		const documentRects = measureDocumentRects(grid);
		if (documentRects.size === 0) return;
		if (!dragManager.activeDragId && props.activeWorkspaceId && renderedIds.length > 0) {
			const gridRect = grid.getBoundingClientRect();
			writeNoteGridLayoutSnapshot(
				{
					workspaceId: props.activeWorkspaceId,
					viewMode: props.viewMode ?? 'card',
					deviceType: layoutDeviceType,
					density: layoutDensityKey,
					viewportBucket: layoutViewportBucket,
				},
				{
					orderedIds: renderedIds.slice(),
					columnCount,
					columnSlots: null,
					rects: renderedIds.flatMap((id) => {
						const rect = documentRects.get(id);
						if (!rect) return [];
						return [{
							noteId: id,
							x: Math.round(rect.left - gridRect.left),
							y: Math.round(rect.top - gridRect.top),
							width: Math.round(rect.width),
							height: Math.round(rect.height),
						}];
					}),
				}
			);
		}
		}, [columnCount, columns, dragManager.activeDragId, initialLayoutSettled, isGridVisible, isListLikeView, layoutDensityKey, layoutDeviceType, layoutViewportBucket, noteHeightsVersion, props.activeWorkspaceId, props.viewMode, renderedIds, shouldTemporarilyOverrideGridPlacement]);

	const activeOverlayId = dragManager.activeDragId ?? dragManager.dropOverlay?.id ?? null;
	const activeDoc = activeOverlayId ? docsById[activeOverlayId] : undefined;
	const activeNote = activeOverlayId ? noteById.get(activeOverlayId) : undefined;
	const activeHasPendingSync = activeNote ? pendingSyncNoteIds.has(activeNote.id) : false;
	const activePlacement = activeNote ? (props.sharedNotes ?? []).find((entry) => entry.aliasId === activeNote.id) : undefined;
	const activeDocId = activeNote ? activePlacement?.roomId || resolveMediaDocId(activeNote.id) : undefined;
	const activeCanEdit = Boolean(
		activeNote && !isTrashView && (activeNote.isShared ? activePlacement?.role === 'EDITOR' : props.canEditWorkspaceContent !== false)
	);
	const activeSnapshot = activeNote ? noteSnapshotById.get(activeNote.id) : undefined;
	const activeTitle = activeDoc?.getText('title').toString().trim() || t('note.untitled');
	const activeRawNoteType = activeDoc ? String(activeDoc.getMap<any>('metadata').get('type') ?? '') : '';
	const activeIsChecklist = activeRawNoteType === 'checklist';
	const activeIsDrawing = activeRawNoteType === 'drawing';
	const activeNoteBannerFile = activeNote
		? (activeDoc
			? readEffectiveNoteBannerFile(activeDoc.getMap<any>('metadata'), noteBannerPrefsSnapshot[activeNote.id] ?? null, activeNote.id in noteBannerPrefsSnapshot)
			: (noteBannerPrefsSnapshot[activeNote.id] ?? null))
		: null;
	const activeBaseGhostStyle = React.useMemo(() => {
		if (!activeNote || !activeDoc) return undefined;
		return getNoteColorVars(activeNote.id, activeDoc, props.themeId);
	}, [activeDoc, activeNote, props.themeId]);
	const activeBaseGhostVarMap = activeBaseGhostStyle as Record<string, string> | undefined;
	const activeNoteBannerUrl = useThemedNoteBannerImageUrl(activeNoteBannerFile, props.themeId, {
		surface: activeBaseGhostVarMap?.['--note-color-card-bg'],
		surfaceAlt: activeBaseGhostVarMap?.['--note-color-header-bg'],
		text: activeBaseGhostVarMap?.['--note-color-text'],
		accent: activeBaseGhostVarMap?.['--note-color-accent'],
	}, 'list');
	const activeNoteBannerPresentationStyle = React.useMemo<React.CSSProperties>(
		() => getNoteBannerPresentationStyle(props.themeId, {
			surface: activeBaseGhostVarMap?.['--note-color-card-bg'],
			surfaceAlt: activeBaseGhostVarMap?.['--note-color-header-bg'],
			text: activeBaseGhostVarMap?.['--note-color-text'],
			accent: activeBaseGhostVarMap?.['--note-color-accent'],
		}),
		[props.themeId, activeBaseGhostVarMap?.['--note-color-accent'], activeBaseGhostVarMap?.['--note-color-card-bg'], activeBaseGhostVarMap?.['--note-color-header-bg'], activeBaseGhostVarMap?.['--note-color-text']]
	);
	const activeListGhostStyle = React.useMemo(() => {
		if (!activeNote || !activeDoc) return undefined;
		if (!activeNoteBannerUrl) return activeBaseGhostStyle;
		return {
			...activeBaseGhostStyle,
			...activeNoteBannerPresentationStyle,
			'--list-drag-ghost-banner-image': `url("${activeNoteBannerUrl}")`,
		} as React.CSSProperties;
	}, [activeBaseGhostStyle, activeDoc, activeNote, activeNoteBannerPresentationStyle, activeNoteBannerUrl]);
	const activeStripPreview = React.useMemo(() => {
		if (props.viewMode !== 'strip' || !activeDoc || !activeNote) return '';
		try {
			const note = readNoteFromDoc(activeDoc, activeNote.id);
			if (note.type === 'checklist') {
				const items = note.items ?? [];
				const total = items.length;
				if (total === 0) return '';
				const done = items.filter((entry) => entry.completed).length;
				return `${done} / ${total}`;
			}
			const content = (note.content ?? '').trim();
			if (!content) return '';
			return content.length > 100 ? `${content.slice(0, 99)}…` : content;
		} catch {
			return '';
		}
	}, [activeDoc, activeNote, props.viewMode]);
	const dragPreviewMarkup = dragManager.dragPreviewMarkupSnapshot || dragManager.dragPreviewMarkupRef.current;
	const activeCollaboratorSummary = activeNote ? collaboratorSummariesByNoteId[activeNote.id] ?? null : null;
	const moreMenuDoc = moreMenuNoteId ? docsById[moreMenuNoteId] : undefined;
	const moreMenuPlacement = moreMenuNoteId ? (props.sharedNotes ?? []).find((entry) => entry.aliasId === moreMenuNoteId) : undefined;
	const moreMenuDocId = moreMenuNoteId
		? moreMenuPlacement?.roomId || workspaceRenderSnapshotNoteById.get(moreMenuNoteId)?.docId || resolveMediaDocId(moreMenuNoteId)
		: undefined;
	const moreMenuCanEdit = Boolean(
		moreMenuNoteId && !isTrashView && (sharedNoteIdSet.has(moreMenuNoteId) ? moreMenuPlacement?.role === 'EDITOR' : props.canEditWorkspaceContent !== false)
	);
	const collaboratorOverlaySummary = openCollaboratorChip ? collaboratorSummariesByNoteId[openCollaboratorChip.noteId] ?? null : null;
	const collectionPathById = React.useMemo(() => buildCollectionPathMap(props.collections ?? []), [props.collections]);
	const labelById = React.useMemo(() => new Map((props.labels ?? []).map((label) => [label.id, label] as const)), [props.labels]);
	const hasOpenChipOverlay = Boolean(openCollaboratorChip || openMetadataChip || openAttachmentChipNoteId);
	const collaboratorCountByNoteId = React.useMemo<Record<string, number>>(() => {
		const result: Record<string, number> = {};
		for (const [noteId, summary] of Object.entries(collaboratorSummariesByNoteId)) {
			result[noteId] = summary?.count ?? 0;
		}
		return result;
	}, [collaboratorSummariesByNoteId]);
	const openOverlayNoteId = openCollaboratorChip?.noteId ?? openMetadataChip?.noteId ?? openAttachmentChipNoteId;
	const overlayActiveNoteId = openOverlayNoteId ?? latchedOverlayNoteId;
	const collaboratorOverlayColorStyle = React.useMemo(() => {
		if (!openCollaboratorChip) return undefined;
		const doc = docsById[openCollaboratorChip.noteId];
		if (!doc) return undefined;
		return getNoteColorVars(openCollaboratorChip.noteId, doc, props.themeId);
	}, [docsById, openCollaboratorChip, props.themeId]);
	const metadataOverlayColorStyle = React.useMemo(() => {
		if (!openMetadataChip) return undefined;
		const doc = docsById[openMetadataChip.noteId];
		if (!doc) return undefined;
		return getNoteColorVars(openMetadataChip.noteId, doc, props.themeId);
	}, [docsById, openMetadataChip, props.themeId]);
	const closeChipOverlays = React.useCallback((): void => {
		setOpenCollaboratorChip(null);
		setOpenMetadataChip(null);
		setOpenAttachmentChipNoteId(null);
		setLatchedOverlayNoteId(null);
	}, []);

	React.useEffect(() => {
		if (typeof window === 'undefined') {
			setIsChipInteractionGuardActive(hasOpenChipOverlay);
			return;
		}
		if (chipInteractionGuardTimerRef.current) {
			window.clearTimeout(chipInteractionGuardTimerRef.current);
			chipInteractionGuardTimerRef.current = 0;
		}
		if (hasOpenChipOverlay) {
			setIsChipInteractionGuardActive(true);
			return;
		}
		chipInteractionGuardTimerRef.current = window.setTimeout(() => {
			chipInteractionGuardTimerRef.current = 0;
			setIsChipInteractionGuardActive(false);
		}, 420);
		return () => {
			if (chipInteractionGuardTimerRef.current) {
				window.clearTimeout(chipInteractionGuardTimerRef.current);
				chipInteractionGuardTimerRef.current = 0;
			}
		};
	}, [hasOpenChipOverlay]);

	React.useEffect(() => {
		if (overlayReleaseTimerRef.current) {
			window.clearTimeout(overlayReleaseTimerRef.current);
			overlayReleaseTimerRef.current = 0;
		}
		if (openOverlayNoteId) {
			setLatchedOverlayNoteId(openOverlayNoteId);
			return;
		}
		if (!latchedOverlayNoteId) return;
		// Keep the originating note visually "active" through dropdown exit motion
		// so it doesn't momentarily drop back into the blurred background.
		overlayReleaseTimerRef.current = window.setTimeout(() => {
			overlayReleaseTimerRef.current = 0;
			setLatchedOverlayNoteId(null);
		}, 220);
		return () => {
			if (overlayReleaseTimerRef.current) {
				window.clearTimeout(overlayReleaseTimerRef.current);
				overlayReleaseTimerRef.current = 0;
			}
		};
	}, [latchedOverlayNoteId, openOverlayNoteId]);

	React.useEffect(() => {
		if (!props.selectedNoteId && !moreMenuNoteId && !dragManager.activeDragId) return;
		closeChipOverlays();
	}, [closeChipOverlays, dragManager.activeDragId, moreMenuNoteId, props.selectedNoteId]);

	React.useEffect(() => {
		if (typeof window === 'undefined' || typeof document === 'undefined') return;
		const handleVisibilityChange = (): void => {
			if (document.visibilityState === 'hidden') {
				closeChipOverlays();
			}
		};
		window.addEventListener('blur', closeChipOverlays);
		window.addEventListener('pagehide', closeChipOverlays);
		document.addEventListener('visibilitychange', handleVisibilityChange);
		return () => {
			window.removeEventListener('blur', closeChipOverlays);
			window.removeEventListener('pagehide', closeChipOverlays);
			document.removeEventListener('visibilitychange', handleVisibilityChange);
		};
	}, [closeChipOverlays]);
	const suspendAttachmentRemoteRefresh = Boolean(dragManager.activeDragId);
	// Allow attachment chips to refresh once the grid has finished hydrating so
	// cold loads show correct counts without firing per-note requests during the
	// skeleton/loading phase.
	const disableAttachmentInitialRemoteRefresh = !allDocsLoaded;
	const collaboratorOverlayPosition = React.useMemo(() => {
		if (!openCollaboratorChip || typeof window === 'undefined') return null;
		// Match the masonry grid edge clamp on coarse pointers so left-column cards
		// open centered chip overlays instead of drifting to the right.
		const horizontalViewportInset = isCoarsePointer ? MOBILE_GRID_EDGE_MARGIN_PX : 12;
		const overlayWidth = Math.min(
			Math.round(openCollaboratorChip.anchorRect.width),
			window.innerWidth - horizontalViewportInset * 2
		);
		const viewportWidth = window.innerWidth;
		const viewportHeight = window.innerHeight;
		const centeredLeft = openCollaboratorChip.anchorRect.left + (openCollaboratorChip.anchorRect.width - overlayWidth) / 2;
		const left = Math.min(
			Math.max(horizontalViewportInset, centeredLeft),
			Math.max(horizontalViewportInset, viewportWidth - overlayWidth - horizontalViewportInset)
		);
		const visibleRows = Math.min(MAX_VISIBLE_COLLABORATORS, collaboratorOverlaySummary?.count ?? 1);
		const estimatedHeight = Math.min(240, Math.max(84, visibleRows * 44 + 16));
		const preferredTop = openCollaboratorChip.anchorRect.top + openCollaboratorChip.anchorRect.height + 8;
		const top = preferredTop + estimatedHeight <= viewportHeight - 12
			? preferredTop
			: Math.max(12, openCollaboratorChip.anchorRect.top - estimatedHeight - 8);
		return { top, left, width: overlayWidth };
	}, [collaboratorOverlaySummary?.count, isCoarsePointer, openCollaboratorChip]);
	const metadataOverlayPosition = React.useMemo(() => {
		if (!openMetadataChip || typeof window === 'undefined') return null;
		// Align metadata overlays to the same card-width anchor as other note chips.
		// Reuse the mobile grid inset here as well so every chip overlay clamps the
		// same way on narrow screens.
		const horizontalViewportInset = isCoarsePointer ? MOBILE_GRID_EDGE_MARGIN_PX : 12;
		const overlayWidth = Math.min(
			Math.round(openMetadataChip.anchorRect.width),
			window.innerWidth - horizontalViewportInset * 2
		);
		const viewportWidth = window.innerWidth;
		const viewportHeight = window.innerHeight;
		const centeredLeft = openMetadataChip.anchorRect.left + (openMetadataChip.anchorRect.width - overlayWidth) / 2;
		const left = Math.min(
			Math.max(horizontalViewportInset, centeredLeft),
			Math.max(horizontalViewportInset, viewportWidth - overlayWidth - horizontalViewportInset)
		);
		const estimatedHeight = Math.min(260, Math.max(84, openMetadataChip.entries.length * 38 + 18));
		const preferredTop = openMetadataChip.anchorRect.top + openMetadataChip.anchorRect.height + 8;
		const top = preferredTop + estimatedHeight <= viewportHeight - 12
			? preferredTop
			: Math.max(12, openMetadataChip.anchorRect.top - estimatedHeight - 8);
		return { top, left, width: overlayWidth };
	}, [isCoarsePointer, openMetadataChip]);
	// On cold start, both layoutReady and startupLayoutAnimationsReady can be false
	// during the WS-cycling delay (allDocsLoaded briefly goes false, cancelling the
	// 2-rAF timer and the 4-frame height-stability window). If the user drags a card
	// before both gates fire, neighbor shifts snap. An active drag is explicit user
	// intent — bypass both startup gates entirely when activeDragId is set so that
	// neighbor animations always work on the first drag. The drop triggers a repack
	// that stabilises heights, letting startupLayoutAnimationsReady fire normally
	// for all subsequent drags.
	const cardPositionAnimationsReady = Boolean(dragManager.activeDragId) || (layoutReady && startupLayoutAnimationsReady);

	React.useEffect(() => {
		if (!transitionDebugEnabled || !props.debugTransitionTraceId) return;
		const snapshot = [
			props.debugTransitionTraceId,
			props.debugHostViewMode ?? 'unknown',
			props.viewMode ?? 'card',
			isGridVisible ? '1' : '0',
			allDocsLoaded ? '1' : '0',
			initialDataSettled ? '1' : '0',
			initialLayoutSettled ? '1' : '0',
			layoutReady ? '1' : '0',
			startupLayoutAnimationsReady ? '1' : '0',
			cardPositionAnimationsReady ? '1' : '0',
			renderedIds.length,
			visibleIds.length,
			measuredRenderedCardCount,
			noteHeightsVersion,
			repackReasonRef.current,
		].join('|');
		if (transitionGridSnapshotRef.current === snapshot) return;
		transitionGridSnapshotRef.current = snapshot;
		recordViewTransitionTrace(props.debugTransitionTraceId, 'NOTEGRID_STATE', {
			hostViewMode: props.debugHostViewMode ?? null,
			gridViewMode: props.viewMode ?? 'card',
			isGridVisible,
			allDocsLoaded,
			initialDataSettled,
			initialLayoutSettled,
			layoutReady,
			startupLayoutAnimationsReady,
			cardPositionAnimationsReady,
			renderedCount: renderedIds.length,
			visibleCount: visibleIds.length,
			measuredRenderedCardCount,
			noteHeightsVersion,
			repackReason: repackReasonRef.current,
			workspaceId: props.activeWorkspaceId ?? null,
		});
	}, [allDocsLoaded, cardPositionAnimationsReady, initialDataSettled, initialLayoutSettled, isGridVisible, layoutReady, measuredRenderedCardCount, noteHeightsVersion, props.activeWorkspaceId, props.debugHostViewMode, props.debugTransitionTraceId, props.viewMode, renderedIds.length, startupLayoutAnimationsReady, transitionDebugEnabled, visibleIds.length]);
	const isDropSettling = Boolean(dragManager.dropOverlay) && !dragManager.activeDragId;
	const dropSettlingOverlayTarget = isDropSettling ? dragManager.dropOverlay?.settleTo ?? null : null;
	const dropSettlingNoteId = isDropSettling ? dragManager.dropOverlay?.id ?? null : null;
	const debugCurrentColumnHeights = React.useMemo(() => {
		const gapPx = mobileGridGapPx ?? readCssPxVariable('--grid-gap', 16);
		const fallbackH = Math.min(props.maxCardHeightPx, 220);
		return resolvedBaseColumns.map((column) => column.reduce((total, id, index) => (
			total + (noteHeightByIdRef.current.get(id) ?? fallbackH) + (index > 0 ? gapPx : 0)
		), 0));
	}, [mobileGridGapPx, props.maxCardHeightPx, resolvedBaseColumns, noteHeightsVersion]);

	React.useEffect(() => {
		debugGridRender({
			renderedCount: renderedIds.length,
			columnCount,
			activeDragId: dragManager.activeDragId,
			isDropSettling,
		});
		debugUpdateLiveState({
			scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
			activeDragId: dragManager.activeDragId,
			stickyColumnSizes: null,
			resolvedBaseColumnSizes: resolvedBaseColumns.map((column) => column.length),
			columnHeights: debugCurrentColumnHeights,
			renderedCount: renderedIds.length,
			columnCount,
			initialLayoutSettled,
			noteHeightsVersion,
			isGridVisible,
			workspaceId: props.activeWorkspaceId ?? null,
			isDropSettling,
			dropSettlingNoteId,
			cardPositionAnimationsReady,
			activeViewportAnchorIds: Array.from(viewportAnchorColumnsRef.current.keys()),
			activeInvalidations: Array.from(invalidatedNoteReasonsRef.current.entries()).map(([noteId, reason]) => ({
				noteId,
				reason,
				updatedAt: Date.now(),
				height: noteHeightByIdRef.current.get(noteId) ?? null,
			})),
			activeAnimations: [
				cardPositionAnimationsReady ? 'card-position' : '',
				isDropSettling ? 'drop-settle' : '',
				dragManager.activeDragId ? 'drag-active' : '',
			].filter(Boolean),
			lastRepackReason: repackReasonRef.current,
		});
	});
	// ── Changed-card chips ────────────────────────────────────────────────────────────────────
	//
	// Who changed each card the user has not looked at yet, resolved to names and avatars. The
	// visible count is a fixed three plus an overflow chip (see noteChangeChips.ts), so nothing
	// here depends on card geometry. Built as ONE memo rather than per card inside renderGridCard
	// because GridNoteCard is memoised on prop identity: a fresh row object per card per render
	// would defeat that for every card in the grid, changed or not. Cards with nothing pending get
	// `undefined`, which is stable.
	const pendingCardChanges = props.pendingCardChanges;
	const hasPendingCardChanges = Boolean(pendingCardChanges && pendingCardChanges.size > 0);

	// Elapsed labels age ("now" becomes "2m"), so they need a clock - but a clock that ticks on
	// every render would churn the memo identity and undo the paragraph above. One coarse tick a
	// minute, and only while there is actually something on screen wearing a chip.
	const [changeChipNow, setChangeChipNow] = React.useState(() => Date.now());
	React.useEffect(() => {
		if (!hasPendingCardChanges) return;
		setChangeChipNow(Date.now());
		const interval = window.setInterval(() => setChangeChipNow(Date.now()), 60_000);
		return () => window.clearInterval(interval);
	}, [hasPendingCardChanges]);

	const changeChipRowsByNoteId = React.useMemo(() => {
		const rows = new Map<string, NoteChangeOverlayDescriptor>();
		if (!pendingCardChanges || pendingCardChanges.size === 0) return rows;

		const fallbackName = t('note.changedBySomeone') || 'Someone';
		// Three causes, three sentences. A revocation is not a deletion: the note still exists and
		// somebody else still has it, which is a different thing to be told.
		const removedCopy = {
			deleted: {
				verb: t('note.removedVerb') || 'deleted this note',
				short: t('note.removedVerbShort') || 'deleted',
				fallback: t('note.removedUnattributed') || 'This note was deleted',
				by: t('note.removedBy') || '{name} deleted this note',
			},
			revoked: {
				verb: t('note.removedRevokedVerb') || 'revoked your access',
				short: t('note.removedRevokedVerbShort') || 'access revoked',
				fallback: t('note.removedRevokedUnattributed') || 'Your access was revoked',
				by: t('note.removedRevokedBy') || '{name} revoked your access',
			},
		};

		for (const [noteId, change] of pendingCardChanges) {
			if (change.kind === 'added') continue;
			const isRemoved = change.kind === 'removed';
			// A removal must be drawn even with nobody to credit - unattributed is the normal case
			// when this tab was disconnected while it happened, and a card that dimmed with no
			// explanation at all would be worse than leaving it alone.
			if (change.contributors.length === 0 && !isRemoved) continue;
			// Prefer the note's OWN collaborator snapshot: it is server-confirmed for this note and
			// already loaded for every visible shared card, so it is both more accurate and more
			// likely to be populated than the device-wide identity cache. Fall back to that cache,
			// then to the avatar cache for a picture alone.
			const collaborators = collaboratorSummariesByNoteId[noteId]?.collaborators ?? [];
			const resolve = (userId: string): NoteChangeChipIdentity | null => {
				const collaborator = collaborators.find((entry) => entry.userId === userId);
				if (collaborator) {
					return {
						userId,
						name: collaborator.name,
						avatarUrl: collaborator.avatar ?? getCachedAvatarUrl(userId),
					};
				}
				const known = resolveKnownUserById(userId);
				if (known) {
					return {
						userId,
						name: known.name || known.email,
						avatarUrl: known.profileImage ?? getCachedAvatarUrl(userId),
					};
				}
				const avatarUrl = getCachedAvatarUrl(userId);
				return avatarUrl ? { userId, name: null, avatarUrl } : null;
			};
			const row = buildNoteChangeChipRow(change.contributors, {
				resolve,
				now: changeChipNow,
				fallbackName,
				// One chip for a removal: the person who removed it. The pending set already
				// collapses the contributor list for a removal, so this is a belt-and-braces cap
				// rather than the mechanism - but a stale entry from an older build must not be
				// able to draw a stack of people next to the word "deleted".
				maxChips: isRemoved ? 1 : undefined,
			});
			if (row.chips.length === 0 && !isRemoved) continue;
			const names = row.chips.map((chip) => chip.name).join(', ');
			const overflowLabel = !isRemoved && row.overflowCount > 0
				? (t('note.changedByOverflow') || '+{count} more').replace('{count}', String(row.overflowCount))
				: '';
			// `trashed` and `deleted` read the same to the person looking at the card - the note is
			// gone either way, and whether it is recoverable is the owner's business, not a
			// difference worth two sentences.
			const copy = change.removalReason === 'revoked' ? removedCopy.revoked : removedCopy.deleted;
			const label = isRemoved
				? (names ? copy.by.replace('{name}', names) : copy.fallback)
				: [
					(t('note.changedBy') || 'Changed by {names}').replace('{names}', names),
					overflowLabel,
				].filter(Boolean).join(', ');
			rows.set(noteId, {
				row,
				label,
				overflowLabel,
				kind: isRemoved ? 'removed' : 'edited',
				removedVerb: copy.verb,
				removedVerbShort: copy.short,
				removedFallbackLabel: copy.fallback,
			});
		}
		return rows;
	}, [changeChipNow, collaboratorSummariesByNoteId, pendingCardChanges, t]);

	const renderGridCard = React.useCallback((noteId: string): React.ReactNode => {
		const note = noteById.get(noteId);
		if (!note) return null;
		const liveDoc = docsById[note.id] ?? manager.peekDoc(note.id) ?? null;
		const hasRenderableLiveDoc = Boolean(liveDoc && hasRenderableNoteContent(liveDoc));
		const snapshotDoc = !hasRenderableLiveDoc ? (snapshotDocById.get(note.id) ?? null) : null;
		const doc = hasRenderableLiveDoc ? liveDoc : snapshotDoc;
		if (!doc) {
			// Render a skeleton card at the cached height so masonry packing is stable
			// and no layout repack occurs when the doc loads.
			const skeletonH = noteHeightByIdRef.current.get(note.id) ?? getEstimatedNoteHeight(note.id);
			return (
				// data-note-skeleton: the column must not record this height as a measurement (it is
				// the estimate, echoed back). See isShowingSkeleton in VirtualizedNoteColumn.tsx.
				<div key={note.id} className={styles.item} data-note-id={note.id} data-note-skeleton="true" style={{ height: skeletonH }}>
					<div className={styles.skeletonCard} style={{ height: skeletonH }} />
				</div>
			);
		}
		const isSnapshotCard = !hasRenderableLiveDoc && Boolean(snapshotDoc);
		const isPlaceholder = dragManager.activeDragId === note.id;
		const changeChips = changeChipRowsByNoteId.get(note.id) ?? null;
		const cachedMeasuredHeightPx = noteHeightByIdRef.current.get(note.id) ?? null;
		const collaboratorSummary = collaboratorSummariesByNoteId[note.id];
		// This device's own last render first; failing that, the server's digest shell. The digest
		// knows the chip row too (attachment and collaborator counts) and, for a note shared with
		// you, its room, so a card this device has never drawn gets its chips from the first frame
		// instead of growing a row when the counts arrive by themselves.
		const snapshotShell = workspaceRenderSnapshotNoteById.get(note.id) ?? digestShellById.get(note.id) ?? null;
		const noteType = String(doc.getMap('metadata').get('type') ?? 'text') === 'checklist' ? 'checklist' : 'text';
		const placement = (props.sharedNotes ?? []).find((entry) => entry.aliasId === note.id);
		// resolveMediaDocId() deliberately returns '' for a shared-placement id — it
		// can only be resolved via the live placement (async, see CLAUDE.md's Shared
		// Note Placement Reconciliation section). Before that fetch lands, fall back
		// to the last-known docId cached in the render snapshot, or the attachment
		// chip below (gated entirely on docId being truthy) doesn't render at all
		// until the fetch completes — visible as it popping in late on every refresh.
		const docId = placement?.roomId || snapshotShell?.docId || resolveMediaDocId(note.id);
		const reminderAt = resolveNoteReminderAt(props.noteReminderByDocId, docId, note.id, snapshotShell?.reminderAt ?? null);
		const canEditNote = !isSnapshotCard && !isTrashView && (note.isShared ? placement?.role === 'EDITOR' : props.canEditWorkspaceContent !== false);
		const title = doc.getText('title').toString();
		const initialLinkRecords = docId && snapshotShell?.previewCards?.length
			? snapshotShell.previewCards.map((card, index) => ({
				id: `snapshot:${note.id}:${card.normalizedUrl || index}`,
				docId,
				sourceWorkspaceId: '',
				sourceNoteId: note.id,
				normalizedUrl: card.normalizedUrl,
				originalUrl: card.originalUrl,
				hostname: card.hostname,
				rootDomain: card.rootDomain,
				siteName: card.siteName,
				title: card.title,
				description: card.description,
				mainContent: card.mainContent,
				imageUrl: card.imageUrl,
				metadataJson: null,
				imageUrls: card.imageUrls,
				sortOrder: card.sortOrder,
				status: card.status,
				errorMessage: null,
				createdAt: '',
				updatedAt: '',
			}))
			: undefined;
		return (
			<GridNoteCard
				key={note.id}
				note={note}
				docId={docId}
				authUserId={props.authUserId}
				themeId={props.themeId}
				doc={doc}
				reminderAt={reminderAt}
				metaChips={renderNoteMetaChips({
					noteId: note.id,
					docId,
					doc,
					sharedPlacement: sharedPlacementByAlias.get(note.id) ?? null,
					collectionPathById,
					labelById,
					activeCollectionId: props.activeCollectionId,
					activeLabelIds: props.activeLabelIds,
					authUserId: props.authUserId,
					canEditNote,
					suspendAttachmentRemoteRefresh,
					disableAttachmentInitialRemoteRefresh: disableAttachmentInitialRemoteRefresh && !note.isShared,
					forceCloseAttachmentChip: Boolean(openCollaboratorChip || openMetadataChip || (openAttachmentChipNoteId !== null && openAttachmentChipNoteId !== note.id)),
					collaboratorSummary,
					snapshotShell,
					onOpenAttachmentBrowser: props.onOpenAttachmentBrowser,
					onToggleCollaboratorChip: (chipNoteId, colorStyle, anchorRect) => {
						setOpenAttachmentChipNoteId(null);
						setOpenMetadataChip(null);
						setOpenCollaboratorChip((current) => current?.noteId === chipNoteId ? null : { noteId: chipNoteId, anchorRect, colorStyle });
					},
					onOpenMetadataChip: ({ noteId: chipNoteId, kind, anchorRect, entries, colorStyle }) => {
						setOpenAttachmentChipNoteId(null);
						setOpenCollaboratorChip(null);
						setOpenMetadataChip((current) => current && current.noteId === chipNoteId && current.kind === kind ? null : { noteId: chipNoteId, kind, anchorRect, entries, colorStyle });
					},
					onAttachmentChipOpenStateChange: (chipNoteId, isOpen) => {
						if (isOpen) {
							setOpenCollaboratorChip(null);
							setOpenMetadataChip(null);
						}
						setOpenAttachmentChipNoteId((current) => {
							if (isOpen) return chipNoteId;
							return current === chipNoteId ? null : current;
						});
					},
					t,
					themeId: props.themeId,
					title,
				})}
				forcedHeightPx={isSnapshotCard && cachedMeasuredHeightPx && cachedMeasuredHeightPx > 0 ? cachedMeasuredHeightPx : undefined}
				canEdit={canEditNote}
				hasPendingSync={pendingSyncNoteIds.has(note.id)}
				selected={props.selectedNoteId === note.id}
				isMoreMenuOpen={moreMenuNoteId === note.id}
				isTrashView={isTrashView}
				initialLinkRecords={initialLinkRecords}
				preserveControlShell={isSnapshotCard}
				changeChipRow={changeChips?.row}
				changeChipLabel={changeChips?.label}
				changeChipOverflowLabel={changeChips?.overflowLabel}
				changeChipKind={changeChips?.kind}
				changeChipRemovedLabel={changeChips?.removedVerb}
				changeChipRemovedFallbackLabel={changeChips?.removedFallbackLabel}
				dropSettling={isDropSettling}
				// In trash view, opening is suppressed and restore is wired instead.
				onOpen={!isTrashView ? () => {
					if (moreMenuNoteId) return;
					if (dragManager.shouldSuppressOpen()) return;
					if (isChipInteractionGuardActive) return;
					if (openCollaboratorChip || openMetadataChip || openAttachmentChipNoteId) return;
					if (Date.now() < suppressGridOpenUntilRef.current) return;
					props.onSelectNote(note.id);
				} : undefined}
				// Nothing on a trashed card is live except Restore. The desktop footer dock was
				// already hidden for trash in CSS, which is why this only ever looked broken on
				// a phone: the touch-only corner ellipsis, the completed-items chevron, the
				// checklist checkboxes and the URL previews all stayed tappable, so you could
				// quietly edit — and write to the Yjs doc of — a note sitting in the bin.
				allowChecklistItemInteractions={!isTrashView && props.noteCardCheckboxInteractions !== false}
				allowLinkInteractions={!isTrashView && props.noteCardLinkInteractions !== false}
				allowCompletedItemInteractions={!isTrashView && !isSnapshotCard && props.noteCardCompletedInteractions !== false}
				bannerTitlePosition={props.noteCardBannerTitlePosition}
				// The three flags above remove the affordances they own; this covers whatever
				// else lives in the content region (media previews, link rail, long-press) with
				// the guard overlay that already exists for the chip-interaction case. The
				// restore row is rendered OUTSIDE contentRegion, so it stays reachable.
				suppressContentInteractions={isChipInteractionGuardActive || isTrashView}
				onAddReminder={props.onAddReminder ? () => props.onAddReminder?.(note.id, docId, doc.getText('title').toString()) : undefined}
				// Caught this one because the user asked "did we consider the restore
				// case?" while we were mid-implementation of shared-note trash below —
				// good catch, we hadn't. A shared note's trashed flag lives on the
				// OWNER's own Yjs doc (shared CRDT state, not per-user), so if the owner
				// trashes it, it can sync straight into a recipient's OWN trash view too.
				// Without this guard, a recipient could sit there and hit Restore on a
				// note they don't own, un-trashing it out from under the owner without
				// the owner doing anything. Restoring is deliberately excluded here — it
				// was never this recipient's note to restore in the first place. Trashing
				// a shared note goes through the "leave" flow instead (see onTrash in the
				// more-menu below), never this.
				onRestoreNote={isTrashView && !note.isShared ? () => { void manager.restoreNote(note.id); } : undefined}
				onAddCollaborator={props.onAddCollaborator ? () => props.onAddCollaborator?.(note.id, doc.getText('title').toString()) : undefined}
				onAddImage={props.onAddImage ? () => {
					if (!docId) return;
					const rawNoteType = String(doc.getMap<any>('metadata').get('type') ?? '');
					const noteType = rawNoteType === 'checklist' ? 'checklist' : rawNoteType === 'drawing' ? 'drawing' : 'text' as const;
					props.onAddImage?.(note.id, docId, doc.getText('title').toString(), noteType);
				} : undefined}
				// Withheld in trash, which drops both the touch-only corner ellipsis
				// (hasMenuButton is gated on this prop) and the long-press gesture. Every entry
				// in that menu was already disabled for a trashed note apart from Restore —
				// which the card's own button does better — so the menu was a dead end anyway.
				onMoreMenu={isTrashView ? undefined : (anchorRect) => {
					const cardEl = gridRef.current?.querySelector(`[data-note-id="${note.id}"]`);
					setMoreMenuOpenedByLongPress(typeof anchorRect === 'undefined');
					setMoreMenuAnchorRect(anchorRect ?? (cardEl ? cardEl.getBoundingClientRect().toJSON() : null));
					setMoreMenuNoteId(note.id);
				}}
				maxCardHeightPx={props.maxCardHeightPx}
				noteCardFontScale={props.noteCardFontScale}
				isPlaceholder={isPlaceholder}
				isOverlayActiveCard={overlayActiveNoteId === note.id}
				layoutReady={cardPositionAnimationsReady}
				debugTransitionTraceId={props.debugTransitionTraceId}
				hideDuringDropSettle={dropSettlingNoteId === note.id}
				setItemElement={dragManager.setItemElement}
				setHandleElement={!isTrashView ? dragManager.setHandleElement : () => {}}
				useWholeCardDragHandle={isCoarsePointer}
				loadDrawingDoc={props.loadDrawingDoc ? (drawingId) => props.loadDrawingDoc!(note.id, drawingId) : undefined}
				pickState={selectionActive ? (selectionIds?.has(note.id) ? 'picked' : 'unpicked') : 'off'}
				onTogglePick={selectionToggle}
				pickLabel={title || t('selection.pickNote')}
			/>
		);
	}, [selectionActive, selectionIds, selectionToggle, allDocsLoaded, cardPositionAnimationsReady, digestShellById, changeChipRowsByNoteId, collaboratorSummariesByNoteId, collectionPathById, disableAttachmentInitialRemoteRefresh, docsById, documentPresenceVersion, dragManager.activeDragId, dragManager.dropOverlay, dragManager.setHandleElement, dragManager.setItemElement, dropSettlingNoteId, getEstimatedNoteHeight, gridRef, isChipInteractionGuardActive, isCoarsePointer, isDropSettling, isTrashView, labelById, manager, moreMenuNoteId, noteById, noteHeightByIdRef, openAttachmentChipNoteId, openCollaboratorChip, openMetadataChip, overlayActiveNoteId, pendingSyncNoteIds, props.activeCollectionId, props.activeLabelIds, props.authUserId, props.canEditWorkspaceContent, props.debugTransitionTraceId, props.loadDrawingDoc, props.maxCardHeightPx, props.noteCardBannerTitlePosition, props.noteCardCheckboxInteractions, props.noteCardCompletedInteractions, props.noteCardFontScale, props.noteCardLinkInteractions, props.noteReminderByDocId, props.onAddCollaborator, props.onAddImage, props.onAddReminder, props.onOpenAttachmentBrowser, props.onSelectNote, props.selectedNoteId, props.sharedNotes, props.themeId, resolveMediaDocId, snapshotDocById, suspendAttachmentRemoteRefresh, t]);
	const isGroupedView = groupedSections.length > 0;
	const groupedGapPx = mobileGridGapPx ?? readCssPxVariable('--grid-gap', 16);
	const groupedFallbackHeightPx = Math.min(props.maxCardHeightPx, 220);
	const columnVirtualOverscan = React.useMemo(
		() => getColumnVirtualOverscan(columnCount, isCoarsePointer),
		[columnCount, isCoarsePointer]
	);

	React.useEffect(() => {
		if ((!openCollaboratorChip && !openMetadataChip) || typeof window === 'undefined') return;
		if (isCoarsePointer) return;
		const closeOverlay = (): void => closeChipOverlays();
		window.addEventListener('wheel', closeOverlay, { passive: true });
		window.addEventListener('scroll', closeOverlay, true);
		return () => {
			window.removeEventListener('wheel', closeOverlay);
			window.removeEventListener('scroll', closeOverlay, true);
		};
	}, [closeChipOverlays, isCoarsePointer, openCollaboratorChip, openMetadataChip]);

	React.useEffect(() => {
		if ((!openCollaboratorChip && !openMetadataChip && !openAttachmentChipNoteId) || typeof document === 'undefined') return;
		const handlePointerDown = (event: PointerEvent): void => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			if (target.closest('[data-note-chip-trigger="true"]')) return;
			if (target.closest('[data-note-chip-panel="true"]')) return;
			if (collaboratorOverlayPanelRef.current?.contains(target)) return;
			if (metadataOverlayPanelRef.current?.contains(target)) return;
			if (event.cancelable) event.preventDefault();
			event.stopPropagation();
			// Delay card-opening gestures long enough for the overlay close to win,
			// otherwise touch devices can treat the dismiss tap as a note open.
			suppressGridOpenUntilRef.current = Date.now() + 320;
			suppressNoteCardInteractionUntilRef.current = Date.now() + 520;
			closeChipOverlays();
		};
		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
		};
	}, [closeChipOverlays, openAttachmentChipNoteId, openCollaboratorChip, openMetadataChip]);

	React.useEffect(() => {
		if (!moreMenuNoteId || typeof document === 'undefined') return;
		const handlePointerDown = (event: PointerEvent): void => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			if (target.closest('[data-note-more-menu-panel="true"]')) return;
			if (target.closest('[data-note-more-menu-overlay="true"]')) return;
			if (target.closest('[data-more-btn="true"]')) return;
			if (!target.closest('[data-note-card="true"], [data-note-list-row="true"]')) return;
			if (event.cancelable) event.preventDefault();
			event.stopPropagation();
			suppressGridOpenUntilRef.current = Date.now() + 320;
			suppressNoteCardInteractionUntilRef.current = Date.now() + 520;
			setMoreMenuNoteId(null);
			setMoreMenuAnchorRect(null);
		};
		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
		};
	}, [moreMenuNoteId]);

	React.useEffect(() => {
		if (typeof document === 'undefined') return;
		const blockSuppressedInteraction = (event: Event): void => {
			if (Date.now() >= suppressNoteCardInteractionUntilRef.current) return;
			if (!isBlockedNoteCardInteractionTarget(event.target)) return;
			if (event.cancelable) event.preventDefault();
			event.stopPropagation();
			const nativeEvent = event as Event & { stopImmediatePropagation?: () => void };
			nativeEvent.stopImmediatePropagation?.();
		};
		document.addEventListener('click', blockSuppressedInteraction, true);
		document.addEventListener('pointerup', blockSuppressedInteraction, true);
		document.addEventListener('mouseup', blockSuppressedInteraction, true);
		document.addEventListener('touchend', blockSuppressedInteraction, true);
		return () => {
			document.removeEventListener('click', blockSuppressedInteraction, true);
			document.removeEventListener('pointerup', blockSuppressedInteraction, true);
			document.removeEventListener('mouseup', blockSuppressedInteraction, true);
			document.removeEventListener('touchend', blockSuppressedInteraction, true);
		};
	}, []);

	React.useEffect(() => {
		if (!openCollaboratorChip || !isCoarsePointer) return;
		const panel = collaboratorOverlayPanelRef.current;
		if (!panel) return;

		const onTouchMove = (event: TouchEvent): void => {
			if (!event.cancelable) return;
			const list = collaboratorOverlayListRef.current;
			const touch = event.touches[0];
			if (!list || !touch) {
				event.preventDefault();
				return;
			}
			const isScrollable = list.scrollHeight > list.clientHeight + 1;
			if (!isScrollable) {
				event.preventDefault();
				return;
			}
			const previousY = collaboratorTouchYRef.current;
			collaboratorTouchYRef.current = touch.clientY;
			if (previousY === null) return;
			const deltaY = touch.clientY - previousY;
			const atTop = list.scrollTop <= 0;
			const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
			if ((atTop && deltaY > 0) || (atBottom && deltaY < 0)) {
				event.preventDefault();
			}
		};

		panel.addEventListener('touchmove', onTouchMove, { passive: false });
		return () => {
			panel.removeEventListener('touchmove', onTouchMove);
			collaboratorTouchYRef.current = null;
		};
	}, [isCoarsePointer, openCollaboratorChip]);

	React.useEffect(() => {
		if (!openCollaboratorChip || !isCoarsePointer || typeof window === 'undefined') return;
		try {
			const currentState = window.history.state as Record<string, unknown> | null;
			window.history.pushState({ ...(currentState ?? {}), __chipOverlay: 'collaborator' }, '', window.location.href);
			collaboratorBackStatePushedRef.current = true;
		} catch {
			collaboratorBackStatePushedRef.current = false;
		}

		const onPopState = (): void => {
			setOpenCollaboratorChip(null);
		};
		window.addEventListener('popstate', onPopState);
		return () => {
			window.removeEventListener('popstate', onPopState);
			if (collaboratorBackStatePushedRef.current) {
				collaboratorBackStatePushedRef.current = false;
				try {
					const state = window.history.state as Record<string, unknown> | null;
					if (state && state.__chipOverlay === 'collaborator') {
						window.history.back();
					}
				} catch {
					// No-op if history APIs are unavailable.
				}
			}
		};
	}, [isCoarsePointer, openCollaboratorChip]);

	return (
		<section
			ref={sectionRef}
			aria-label={t('grid.notes')}
			className={styles.section}
			style={
				mobileSectionBleedPx > 0
					? { ['--mobile-section-bleed' as any]: `${mobileSectionBleedPx}px` }
					: undefined
			}
			onTouchStartCapture={(event) => {
				const target = event.target as HTMLElement | null;
				if (!target?.closest('[data-note-card="true"], [data-note-list-row="true"]')) return;
				if (target.closest('input, button, textarea, select, a, [role="textbox"]')) return;
				const isBodySurface = Boolean(target.closest('[data-note-drag-manual="true"], [data-note-list-row="true"]'));
				const touch = event.touches[0];
				pendingTouchIntentRef.current = true;
				touchScrollDetectedRef.current = false;
				touchStartPointRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
				touchLastPointRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
				if (touchLongPressTimerRef.current && typeof window !== 'undefined') {
					window.clearTimeout(touchLongPressTimerRef.current);
					touchLongPressTimerRef.current = 0;
				}
				if (!isBodySurface) {
					// Header / banner: allow drag immediately on movement.
					coarseTouchDragGateRef.current = true;
					return;
				}
				// Body surface: require long-press before drag is allowed.
				coarseTouchDragGateRef.current = false;
				lockTouchSelection();
				if (!touch || !isCoarsePointer || isTrashView || props.canReorder === false || typeof window === 'undefined') return;
				touchLongPressTimerRef.current = window.setTimeout(() => {
					touchLongPressTimerRef.current = 0;
					if (!pendingTouchIntentRef.current || touchScrollDetectedRef.current) return;
					// Long-press confirmed: open the gate so pragmatic DnD can start the drag
					// on the next pointer movement. Pragmatic's event-driven transport (rather
					// than our manual window-touchmove path) is what prevents the cross-column
					// freeze that the app-owned transport had.
					coarseTouchDragGateRef.current = true;
					try {
						window.getSelection?.()?.removeAllRanges();
					} catch {
						// Ignore selection-clear failures on restricted browsers.
					}
				}, TOUCH_DRAG_LONG_PRESS_MS);
			}}
			onTouchMoveCapture={(event) => {
				const touch = event.touches[0];
				if (touch) {
					touchLastPointRef.current = { x: touch.clientX, y: touch.clientY };
				}
				if (dragManager.activeDragId) {
					// Pragmatic DnD is managing the drag — prevent scroll bleed.
					if (event.cancelable) event.preventDefault();
					return;
				}
				if (!pendingTouchIntentRef.current) return;
				const start = touchStartPointRef.current;
				if (!start || !touch) return;
				const dx = touch.clientX - start.x;
				const dy = touch.clientY - start.y;
				if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) >= 8) {
					touchScrollDetectedRef.current = true;
					pendingTouchIntentRef.current = false;
					coarseTouchDragGateRef.current = false;
					touchStartPointRef.current = null;
					touchLastPointRef.current = null;
					unlockTouchSelection();
					if (touchLongPressTimerRef.current && typeof window !== 'undefined') {
						window.clearTimeout(touchLongPressTimerRef.current);
						touchLongPressTimerRef.current = 0;
					}
					suppressTouchDragUntilRef.current = Date.now() + 200;
				}
			}}
			onTouchEndCapture={() => {
				if (touchLongPressTimerRef.current && typeof window !== 'undefined') {
					window.clearTimeout(touchLongPressTimerRef.current);
					touchLongPressTimerRef.current = 0;
				}
				// Pragmatic DnD handles its own pointer-up during an active drag.
				if (!dragManager.activeDragId) {
					unlockTouchSelection();
				}
				pendingTouchIntentRef.current = false;
				coarseTouchDragGateRef.current = false;
				touchScrollDetectedRef.current = false;
				touchStartPointRef.current = null;
				touchLastPointRef.current = null;
			}}
			onTouchCancelCapture={() => {
				if (touchLongPressTimerRef.current && typeof window !== 'undefined') {
					window.clearTimeout(touchLongPressTimerRef.current);
					touchLongPressTimerRef.current = 0;
				}
				if (!dragManager.activeDragId) {
					unlockTouchSelection();
				}
				pendingTouchIntentRef.current = false;
				coarseTouchDragGateRef.current = false;
				touchScrollDetectedRef.current = false;
				touchStartPointRef.current = null;
				touchLastPointRef.current = null;
			}}
		>
			{visibleIds.length === 0 ? (
				// "Loading" and "you have no notes" are different facts and must not share a
				// message. Placeholder CARDS used to go here; they were removed deliberately,
				// because the splash now holds until the grid has something real to show, so a
				// visible-but-empty grid is only reachable if the splash's hard cap fired on a
				// genuinely broken connection. A one-line status is the honest thing for that
				// case — a gridful of fake cards that never resolve would be worse.
				<div className={styles.emptyState} role="status" aria-busy={isAwaitingFirstNoteOrder || undefined}>
					{isAwaitingFirstNoteOrder
						? t('grid.loadingNotes')
						: (props.emptyStateLabel || t('search.noResults'))}
				</div>
			) : null}
			{(props.viewMode === 'list' || props.viewMode === 'strip') && visibleIds.length > 0 ? (
			<div ref={gridRef} className={isGroupedView ? styles.groupedSections : styles.listGrid} aria-label={t('grid.notesGrid')} style={!isGroupedView ? { ['--list-columns' as string]: String(listColumnCount) } as React.CSSProperties : undefined}>
					{isGroupedView ? groupedSections.map((section) => (
						<div key={section.key} className={styles.groupSection}>
							<div className={styles.groupHeader}>
								<h3 className={styles.groupTitle}>{section.label}</h3>
								<span className={styles.groupHeaderRule} aria-hidden="true" />
							</div>
							<div className={styles.listGrid} style={{ ['--list-columns' as string]: String(listColumnCount) } as React.CSSProperties}>
								{splitIntoListColumns(section.noteIds, listColumnCount).map((colIds, colIdx) => (
								<div key={colIdx} className={styles.listColumn}>
									<NoteListView
										variant={props.viewMode === 'strip' ? 'strip' : 'list'}
										orderedIds={colIds}
										docsById={docsById}
										snapshotDocById={snapshotDocById}
										noteSnapshotById={noteSnapshotById}
										collectionPathById={collectionPathById}
										labelById={labelById}
										collaboratorCountByNoteId={collaboratorCountByNoteId}
						changeChipRowsByNoteId={changeChipRowsByNoteId}
										selectedNoteId={props.selectedNoteId}
										moreMenuNoteId={moreMenuNoteId}
										themeId={props.themeId}
										bannerTitlePosition={props.noteCardBannerTitlePosition}
										scrollAnchor={props.listScrollAnchor}
										onScrollAnchorApplied={props.onListScrollAnchorApplied}
										activeDragId={dragManager.activeDragId}
										isDropSettling={isDropSettling}
										setItemElement={dragManager.setItemElement}
										setHandleElement={dragManager.setHandleElement}
										shouldSuppressOpen={() => dragManager.shouldSuppressOpen() || moreMenuNoteId !== null}
										canOpenNotes={!isTrashView}
										isTrashView={isTrashView}
										restoreLabel={t('noteMenu.restoreNote')}
										canDrag={(noteId) => {
											const note = noteById.get(noteId);
											if (!note) return false;
											return !isTrashView && props.canReorder !== false && !selectionActive;
										}}
										onSelectNote={props.onSelectNote}
										pickedIds={selectionActive ? selectionIds : undefined}
										onTogglePick={selectionToggle}
										onMoreMenu={(noteId, rect) => {
											setMoreMenuOpenedByLongPress(false);
											setMoreMenuAnchorRect(rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null);
											setMoreMenuNoteId(noteId);
										}}
										// See the grid-card render's own onRestoreNote comment: a shared
										// note's trashed flag is the owner's, not this recipient's to restore.
										onRestoreNote={isTrashView ? (noteId) => {
											if (noteById.get(noteId)?.isShared) return;
											void manager.restoreNote(noteId);
										} : undefined}
									/>
								</div>
								))}
							</div>
						</div>
					)) : (
						<>
						{listRenderColumns.map((colIds, colIdx) => (
						<div key={colIdx} className={styles.listColumn}>
							<NoteListView
								variant={props.viewMode === 'strip' ? 'strip' : 'list'}
								orderedIds={colIds}
								docsById={docsById}
								snapshotDocById={snapshotDocById}
								noteSnapshotById={noteSnapshotById}
								collectionPathById={collectionPathById}
								labelById={labelById}
								collaboratorCountByNoteId={collaboratorCountByNoteId}
						changeChipRowsByNoteId={changeChipRowsByNoteId}
								selectedNoteId={props.selectedNoteId}
								moreMenuNoteId={moreMenuNoteId}
								themeId={props.themeId}
								bannerTitlePosition={props.noteCardBannerTitlePosition}
								scrollAnchor={props.listScrollAnchor}
								onScrollAnchorApplied={props.onListScrollAnchorApplied}
								activeDragId={dragManager.activeDragId}
								isDropSettling={isDropSettling}
								setItemElement={dragManager.setItemElement}
								setHandleElement={dragManager.setHandleElement}
								shouldSuppressOpen={() => dragManager.shouldSuppressOpen() || moreMenuNoteId !== null}
								canOpenNotes={!isTrashView}
								isTrashView={isTrashView}
								restoreLabel={t('noteMenu.restoreNote')}
								canDrag={(noteId) => {
									const note = noteById.get(noteId);
									if (!note) return false;
									return !isTrashView && props.canReorder !== false && !selectionActive;
								}}
								onSelectNote={props.onSelectNote}
								pickedIds={selectionActive ? selectionIds : undefined}
								onTogglePick={selectionToggle}
								onMoreMenu={(noteId, rect) => {
									setMoreMenuOpenedByLongPress(false);
									setMoreMenuAnchorRect(rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null);
									setMoreMenuNoteId(noteId);
								}}
								// See the grid-card render's own onRestoreNote comment: a shared
								// note's trashed flag is the owner's, not this recipient's to restore.
								onRestoreNote={isTrashView ? (noteId) => {
									if (noteById.get(noteId)?.isShared) return;
									void manager.restoreNote(noteId);
								} : undefined}
							/>
						</div>
						))}
						</>
					)}
				</div>
			) : null}
			{props.viewMode !== 'list' && props.viewMode !== 'strip' ? (
			<LayoutGroup>
				<div ref={gridRef} className={isGroupedView ? styles.groupedSections : styles.grid} aria-label={t('grid.notesGrid')} style={{
					['--grid-columns' as any]: String(columnCount),
					...(mobileCardWidthPx !== null ? { ['--note-card-width' as any]: `${mobileCardWidthPx}px` } : {}),
					...(mobileGridGapPx !== null ? { ['--grid-gap' as any]: `${mobileGridGapPx}px` } : {}),
				}}>
					{isGroupedView
						? groupedSections.map((section) => {
							// Preserve section reading order across columns (same invariant as main grid).
							const sectionColumns = dealIntoColumns(section.noteIds, columnCount);
							return (
								<div key={section.key} className={styles.groupSection}>
									<div className={styles.groupHeader}>
										<h3 className={styles.groupTitle}>{section.label}</h3>
										<span className={styles.groupHeaderRule} aria-hidden="true" />
									</div>
									<div className={styles.grid}>
										{sectionColumns.map((columnIds, columnIndex) => (
											<div key={`${section.key}:col-${columnIndex}`} className={styles.column} data-scroll-diag-column={SCROLL_DIAG_ENABLED ? `${section.key}:${columnIndex}` : undefined}>
												<VirtualizedNoteColumn
													key={`${props.activeWorkspaceId ?? 'workspace'}:${props.viewMode}:${section.key}:col-${columnIndex}`}
													noteIds={columnIds}
													estimateSize={getEstimatedNoteHeight}
													renderItem={renderGridCard}
													onItemHeightChange={handleMeasuredCardHeight}
													gapPx={groupedGapPx}
													overscan={columnVirtualOverscan}
													enabled={true}
												/>
											</div>
										))}
									</div>
								</div>
							);
						})
						: columns.map((columnIds, columnIndex) => (
							<div key={`col-${columnIndex}`} className={styles.column} data-scroll-diag-column={SCROLL_DIAG_ENABLED ? String(columnIndex) : undefined}>
								<VirtualizedNoteColumn
									key={`${props.activeWorkspaceId ?? 'workspace'}:${props.viewMode}:col-${columnIndex}`}
									noteIds={columnIds}
									estimateSize={getEstimatedNoteHeight}
									renderItem={renderGridCard}
									onItemHeightChange={handleMeasuredCardHeight}
									gapPx={groupedGapPx}
									overscan={columnVirtualOverscan}
									enabled={true}
								/>
							</div>
						))}
				</div>
			</LayoutGroup>
			) : null}
			{(dragManager.dragOverlay || dragManager.dropOverlay) && activeNote && activeDoc ? (
				(() => {
					const overlayRect = dragManager.dragOverlay ?? dragManager.dropOverlay;
					if (!overlayRect) return null;
					// Grid, list, and strip all share this overlay path, so keep the ghost at
					// full size here or every drag preview will visibly shrink.
					const dragPreviewAnimate = { opacity: 0.92, scale: 1, y: -2 } as const;
					const dropOverlayAnimate = isDropSettling
						? (dropSettlingOverlayTarget
							? {
								left: dropSettlingOverlayTarget.left,
								top: dropSettlingOverlayTarget.top,
								width: dropSettlingOverlayTarget.width,
								height: dropSettlingOverlayTarget.height,
								opacity: 1,
								scale: 1,
								y: 0,
							}
							: { opacity: 0, scale: 1, y: 0 })
						: dragPreviewAnimate;
					const dropOverlayTransition: Transition | undefined = isDropSettling
						? (dropSettlingOverlayTarget
							? {
								type: 'spring' as const,
								stiffness: 430,
								damping: 36,
								mass: 1,
							}
							: { duration: 0.28, ease: [0.22, 1, 0.36, 1] })
						: undefined;
					return (
				<motion.div
					className={`${styles.item} ${styles.dragPreview}`}
					style={{
						left: overlayRect.left,
						top: overlayRect.top,
						width: overlayRect.width,
						minWidth: overlayRect.width,
						maxWidth: overlayRect.width,
						height: overlayRect.height,
					}}
					initial={false}
					animate={dropOverlayAnimate}
					transition={dropOverlayTransition}
				>
					{props.viewMode === 'list' || props.viewMode === 'strip' ? (
						<div className={`${styles.listDragGhost}${activeNoteBannerFile ? ` ${styles.listDragGhostBanner}` : ''}`} style={activeListGhostStyle}>
							<div className={styles.listDragGhostMain}>
								<span className={styles.listDragGhostType}>
									<FontAwesomeIcon icon={activeIsChecklist ? faListCheck : activeIsDrawing ? faPenNib : faFileLines} />
								</span>
								<div className={styles.listDragGhostTextColumn}>
									<span className={styles.listDragGhostTitle}>{activeTitle}</span>
									{props.viewMode === 'strip' && activeStripPreview ? (
										<div className={styles.listDragGhostPreview}>{activeStripPreview}</div>
									) : null}
								</div>
								<span className={styles.listDragGhostMore} aria-hidden="true">
									<FontAwesomeIcon icon={faEllipsisVertical} />
								</span>
							</div>
						</div>
					) : (
						<DragPreviewMarkup markup={dragPreviewMarkup} />
					)}
				</motion.div>
					);
				})()
			) : null}
			{typeof document !== 'undefined'
				? createPortal(
					<AnimatePresence>
						{openCollaboratorChip && collaboratorOverlaySummary && collaboratorOverlayPosition ? (
							(() => {
								const shouldCapCollaboratorList = collaboratorOverlaySummary.collaborators.length > MAX_VISIBLE_COLLABORATORS;
								return (
									<>
										<motion.div
											className={styles.overlayBackdrop}
											aria-hidden="true"
											initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
											animate={{ opacity: 1, backdropFilter: 'blur(2px)' }}
											exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
											transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
										/>
										<ChipOverlayDismissSurface>
								<motion.div
									ref={collaboratorOverlayPanelRef}
									className={styles.collaboratorOverlayPanel}
										data-note-chip-panel="true"
									style={{
										...(collaboratorOverlayColorStyle ?? {}),
										// The card's real colors win (banner-only cards paint with sampled colors).
										...(openCollaboratorChip?.colorStyle ?? {}),
										...collaboratorOverlayPosition,
									}}
									onPointerDown={(event) => event.stopPropagation()}
									onClick={(event) => event.stopPropagation()}
									onTouchStartCapture={(event) => {
										const touch = event.touches[0];
										collaboratorTouchYRef.current = touch ? touch.clientY : null;
									}}
									initial={{ opacity: 0 }}
									animate={{ opacity: 1 }}
									exit={{ opacity: 0 }}
									transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
								>
									<div
										ref={collaboratorOverlayListRef}
										className={`${styles.collaboratorOverlayList}${shouldCapCollaboratorList ? ` ${styles.collaboratorOverlayListScrollable}` : ''}`}
									>
										{collaboratorOverlaySummary.collaborators.map((collaborator, index) => {
											const isActive = props.activeCollaboratorFilter?.key === collaborator.key;
											const rowDelay = 0.016 + index * 0.024;
											return (
												<div
													key={collaborator.key}
													className={styles.collaboratorOverlayItemShell}
												>
													<motion.button
														type="button"
														className={`${styles.collaboratorOverlayItem}${isActive ? ` ${styles.collaboratorOverlayItemActive}` : ''}`}
															initial={{ opacity: 0, y: '-100%' }}
															animate={{ opacity: 1, y: '0%' }}
															exit={{ opacity: 0, transition: { duration: 0.08, delay: 0 } }}
														transition={{
																duration: 0.12,
																ease: [0.22, 1, 0.36, 1],
																delay: rowDelay,
														}}
														onMouseDown={preventChipOverlayRowPressBubble}
														onPointerDown={preventChipOverlayRowPressBubble}
														onClick={() => {
															props.onSelectCollaboratorFilter?.({
																key: collaborator.key,
																userId: collaborator.userId,
																label: collaborator.name,
																email: collaborator.email,
																avatar: collaborator.avatar,
															});
															setOpenCollaboratorChip(null);
														}}
													>
														{collaborator.avatar ? (
															<img className={styles.collaboratorOverlayAvatar} src={collaborator.avatar} alt="" />
														) : (
															<span className={styles.collaboratorOverlayAvatarFallback} aria-hidden="true">
																{collaboratorAvatarFallback(collaborator.name)}
															</span>
														)}
														<span className={styles.collaboratorOverlayName}>{collaborator.name}</span>
													</motion.button>
												</div>
											);
										})}
									</div>
									</motion.div>
								</ChipOverlayDismissSurface>
									</>
								);
							})()
						) : null}
						{openMetadataChip && metadataOverlayPosition ? (
							<>
								<motion.div
									className={styles.overlayBackdrop}
									aria-hidden="true"
									initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
									animate={{ opacity: 1, backdropFilter: 'blur(2px)' }}
									exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
									transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
								/>
								<ChipOverlayDismissSurface>
									{(() => {
										const shouldCapMetadataList = openMetadataChip.entries.length > MAX_VISIBLE_METADATA_ENTRIES;
										return (
									<motion.div
										ref={metadataOverlayPanelRef}
										className={styles.collaboratorOverlayPanel}
										data-note-chip-panel="true"
										style={{ ...(metadataOverlayColorStyle ?? {}), ...(openMetadataChip?.colorStyle ?? {}), ...metadataOverlayPosition }}
										onPointerDown={(event) => event.stopPropagation()}
										onClick={(event) => event.stopPropagation()}
										initial={{ opacity: 0 }}
										animate={{ opacity: 1 }}
										exit={{ opacity: 0 }}
										transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
									>
										<div className={`${styles.collaboratorOverlayList} ${styles.metadataOverlayList}${shouldCapMetadataList ? ` ${styles.metadataOverlayListScrollable}` : ''}`}>
											{openMetadataChip.entries.map((entry, index) => (
												<div key={entry.key} className={styles.collaboratorOverlayItemShell}>
												<motion.button
													type="button"
													title={entry.fullLabel ?? entry.label}
													aria-label={entry.fullLabel ?? entry.label}
													initial={{ opacity: 0, y: '-100%' }}
													animate={{ opacity: 1, y: '0%' }}
													exit={{ opacity: 0, transition: { duration: 0.08, delay: 0 } }}
													transition={{
														duration: 0.12,
														ease: [0.22, 1, 0.36, 1],
														delay: 0.016 + index * 0.024,
													}}
													onMouseDown={preventChipOverlayRowPressBubble}
													onPointerDown={preventChipOverlayRowPressBubble}
															onClick={() => {
														if (entry.kind === 'collection') {
															props.onSelectCollectionFilter?.(entry.id);
														} else {
															props.onToggleLabelFilter?.(entry.id);
														}
														setOpenMetadataChip(null);
															}}
															className={`${styles.collaboratorOverlayItem}${entry.active ? ` ${styles.collaboratorOverlayItemActive}` : ''}${entry.kind === 'collection' ? ` ${styles.metadataOverlayCollectionItem}` : ''}`}
												>
														{entry.kind === 'collection' ? <FontAwesomeIcon icon={faFolder} className={styles.metadataOverlayKindIcon} /> : null}
													{entry.color ? <span className={styles.metadataOverlaySwatch} style={{ backgroundColor: entry.color }} aria-hidden="true" /> : null}
															{entry.kind === 'collection' && entry.fullLabel ? (
																<span className={styles.metadataOverlayPath}>
																	{splitCollectionOverlayPath(entry.fullLabel).map((segment, segmentIndex, segments) => (
																		<span key={`${entry.key}:segment:${segmentIndex}`} className={styles.metadataOverlayPathSegment}>
																			<span className={styles.metadataOverlayPathSegmentText}>{segment}</span>
																			{segmentIndex < segments.length - 1 ? <span className={styles.metadataOverlayPathSegmentSlash}>/</span> : null}
																		</span>
																	))}
																</span>
															) : (
																<span className={styles.collaboratorOverlayName}>{entry.label}</span>
															)}
												</motion.button>
												</div>
											))}
										</div>
									</motion.div>
										);
									})()}
								</ChipOverlayDismissSurface>
							</>
						) : null}
					</AnimatePresence>,
					document.body
				)
				: null}
			{moreMenuNoteId && moreMenuDoc ? (
				<NoteCardMoreMenu
					openedByLongPress={moreMenuOpenedByLongPress}
					noteType={
						String(moreMenuDoc.getMap('metadata').get('type') ?? '') === 'checklist'
							? 'checklist'
							: 'text'
					}
					showAddImage={String(moreMenuDoc.getMap('metadata').get('type') ?? '') !== 'drawing'}
					showAddDrawing={String(moreMenuDoc.getMap('metadata').get('type') ?? '') !== 'drawing'}
					showAddDocument={String(moreMenuDoc.getMap('metadata').get('type') ?? '') !== 'drawing'}
					isPinned={noteSnapshotById.get(moreMenuNoteId)?.isPinned === true}
					anchorRect={moreMenuAnchorRect}
					isTrashView={isTrashView}
					onClose={() => { setMoreMenuNoteId(null); setMoreMenuAnchorRect(null); }}
					onTogglePin={(moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						if (!moreMenuDocId) return;
						const currentlyPinned = noteSnapshotById.get(moreMenuNoteId)?.isPinned === true;
						setUserNotePinnedOnDoc({
							doc: moreMenuDoc,
							docId: moreMenuDocId,
							noteId: moreMenuNoteId,
							userId: props.authUserId,
							deviceId: props.deviceId,
							pinned: !currentlyPinned,
						});
						// When unpinning, commit the visual position (top of grid) into the
						// canonical noteOrder so the card stays put rather than flying back.
						if (currentlyPinned && noteOrder) {
							moveNoteToFrontOfOrder(noteOrder, moreMenuNoteId);
						}
					} : undefined}
					onCheckAll={(moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						setChecklistCompletedState(moreMenuDoc, true);
					} : undefined}
					onUncheckAll={(moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						setChecklistCompletedState(moreMenuDoc, false);
					} : undefined}
					onRemoveCompleted={(moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						if (!moreMenuDoc) return;
						removeCompletedChecklistItems(moreMenuDoc);
					} : undefined}
					onAddCollaborator={props.onAddCollaborator && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						// The more-menu now routes share/collaboration actions through the
						// dedicated collaborator modal instead of creating ad-hoc share links.
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.onAddCollaborator?.(noteId);
					} : undefined}
					onAddImage={props.onAddImage && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						if (!moreMenuDocId || !moreMenuDoc) return;
						props.onAddImage?.(noteId, moreMenuDocId, moreMenuDoc.getText('title').toString());
					} : undefined}
					onSelectBannerImage={moreMenuCanEdit ? () => {
						setBannerPickerNoteId(moreMenuNoteId);
					} : undefined}
					onAddDrawing={props.onAddDrawing && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						if (!moreMenuDocId || !moreMenuDoc) return;
						props.onAddDrawing?.(noteId, moreMenuDocId, moreMenuDoc.getText('title').toString());
					} : undefined}
					onAddDocument={props.onOpenAttachmentBrowser && moreMenuCanEdit ? () => {
						// Opens the note's documents (same browser as the attachment chip), where
						// the Add button and file picker live.
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						if (!noteId || !moreMenuDocId || !moreMenuDoc) return;
						props.onOpenAttachmentBrowser?.('documents', noteId, moreMenuDocId, moreMenuDoc.getText('title').toString(), true);
					} : undefined}
					onAddReminder={props.onAddReminder && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						const noteId = moreMenuNoteId;
						if (!moreMenuDocId) return;
						const title = moreMenuDoc.getText('title').toString();
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.onAddReminder?.(noteId, moreMenuDocId, title);
					} : undefined}
					onAddToCollection={props.onAddToCollection && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						const noteId = moreMenuNoteId;
						const title = moreMenuDoc.getText('title').toString();
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.onAddToCollection?.(noteId, title);
					} : undefined}
					onAddLabels={props.onAddLabels && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						const noteId = moreMenuNoteId;
						const title = moreMenuDoc.getText('title').toString();
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.onAddLabels?.(noteId, title);
					} : undefined}
					onMoveToWorkspace={props.onMoveToWorkspace && !sharedNoteIdSet.has(moreMenuNoteId) && (moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						const noteId = moreMenuNoteId;
						const title = moreMenuDoc.getText('title').toString();
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.onMoveToWorkspace?.(noteId, title);
					} : undefined}
					onAddUrlPreview={(moreMenuCanEdit || isTrashView) ? () => {
						if (!moreMenuCanEdit) return;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						if (!moreMenuDoc) return;
						const next = window.prompt(t('links.prompt'), 'https://');
						if (!next) return;
						const added = addNotePreviewLinkToDoc(moreMenuDoc, next);
						if (!added || !moreMenuDocId) return;
						void syncNoteLinksForDoc({
							userId: props.authUserId,
							docId: moreMenuDocId,
							links: extractNoteLinksFromDoc(moreMenuDoc),
						});
					} : undefined}
					onExportNote={props.onExportNote ? () => {
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.onExportNote?.(noteId);
					} : undefined}
					onSelectMany={props.selection ? () => {
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						props.selection?.start(noteId);
					} : undefined}
					isArchived={noteSnapshotById.get(moreMenuNoteId)?.archived === true}
					onToggleArchived={props.onSetNoteArchived && moreMenuCanEdit && canArchiveNote(moreMenuNoteId) ? () => {
						props.onSetNoteArchived?.(moreMenuNoteId, noteSnapshotById.get(moreMenuNoteId)?.archived !== true);
					} : undefined}
					isSharedWithMe={sharedNoteIdSet.has(moreMenuNoteId)}
					onTrash={sharedNoteIdSet.has(moreMenuNoteId) ? (
						// Shared aliases are projections of another workspace's document — a
						// recipient can't locally trash the source note, only leave it (see
						// onLeaveSharedNote). If this alias is showing up in trash view at all,
						// that's the OWNER's own trashed flag synced through the shared doc, not
						// this recipient's to restore — hide the entry entirely rather than
						// offering a "Restore" that isn't really this user's to make.
						isTrashView || !props.onLeaveSharedNote ? undefined : () => {
							const noteId = moreMenuNoteId;
							setMoreMenuNoteId(null);
							setMoreMenuAnchorRect(null);
							if (moreMenuDocId) props.onLeaveSharedNote?.(noteId, moreMenuDocId);
						}
					) : () => {
						const noteId = moreMenuNoteId;
						setMoreMenuNoteId(null);
						setMoreMenuAnchorRect(null);
						if (isTrashView) {
							void manager.restoreNote(noteId);
							return;
						}
						if (props.onTrashNote) {
							props.onTrashNote(noteId);
							return;
						}
						void manager.trashNote(noteId);
					}}
				/>
			) : null}
			{bannerPickerNoteId ? (
				<NoteBannerPickerModal
					isOpen={true}
					themeId={props.themeId}
					selectedFileName={(() => {
						const pickerDoc = docsById[bannerPickerNoteId];
						const userPreference = noteBannerPrefsSnapshot[bannerPickerNoteId] ?? null;
						const hasUserPreference = bannerPickerNoteId in noteBannerPrefsSnapshot;
						return pickerDoc
							? readEffectiveNoteBannerFile(pickerDoc.getMap<any>('metadata'), userPreference, hasUserPreference)
							: userPreference;
					})()}
					// Nobody chose this note's banner, so the card is showing a default one (core/noteBannerDefaults.ts).
					showingDefault={(() => {
						const pickerDoc = docsById[bannerPickerNoteId];
						const chosen = bannerPickerNoteId in noteBannerPrefsSnapshot
							|| Boolean(pickerDoc && hasExplicitNoteBanner(bannerPickerNoteId, pickerDoc.getMap<any>('metadata')));
						return areDefaultNoteBannersEnabled() && !chosen;
					})()}
					onClose={() => setBannerPickerNoteId(null)}
				onSelect={(fileName) => {
					// Per-user, never into the note's shared metadata — see
					// readEffectiveNoteBannerFile. Unlike the old shared write this doesn't
					// need the note's doc to be loaded at all, so the card menu now works on
					// a card that's still rendering from its snapshot.
					saveUserNoteBannerFile(getDeviceId(), bannerPickerNoteId, fileName);
					// Persist immediately so warm-start reads the correct banner
					// even if the render snapshot hasn't been flushed yet.
					writeNoteBannerWarmCacheFile(bannerPickerNoteId, fileName);
					setBannerPickerNoteId(null);
				}}
				/>
			) : null}
			{process.env.NODE_ENV !== 'production' ? (
				<NoteGridDebugOverlay columns={columns} noteHeightByIdRef={noteHeightByIdRef} />
			) : null}
			<NoteCardDiagnosticsOverlay />
			<GridScrollDiagnosticsOverlay />
			<SyncTimingDiagnosticsOverlay />
		</section>
	);
}
