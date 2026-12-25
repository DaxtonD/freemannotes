import React, { useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Editor, JSONContent } from '@tiptap/core';
import {
	DragDropContext,
	Draggable,
	Droppable,
	type BeforeCapture,
	type DragStart,
	type DropResult,
} from '@hello-pangea/dnd';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faBell,
	faImage,
	faEllipsisVertical,
	faGripVertical,
	faPalette,
	faUserPlus,
	faNoteSticky,
	faListCheck,
	faPencil,
	faArrowUp,
	faArrowDown,
} from '@fortawesome/free-solid-svg-icons';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import * as Y from 'yjs';
import { byPrefixAndName } from '../../core/byPrefixAndName';
import type { ChecklistItem } from '../../core/bindings';
import { highlightReactStyle } from '../../core/highlightColors';
import { getChecklistCountPrefix, getChecklistCountValue, isChecklistCountItem, normalizeChecklistCountValue } from '../../core/checklistCounts';
import { applyChecklistDragToItems, buildChecklistCompletedRows, moveChecklistItemToEdge, normalizeChecklistHierarchy, sortCompletedChecklistItemsByRecency, toggleChecklistItemCompleted } from '../../core/checklistHierarchy';
import { getChecklistDragAxis, getChecklistHorizontalDirection, registerHorizontalSnapHandler, resetChecklistDragAxis } from '../../core/checklistDragState';
import { debugLog, describeActiveElement, describeScroller, findScrollParent, isDebugLogEnabled, snapshotScrollState } from '../../core/debugLog';
import { installMediaSheetTapDiagnostic } from '../../core/mediaSheetTapDiagnostic';
import { getDeviceId } from '../../core/deviceId';
import { getExternalLinkRel, getExternalLinkTarget } from '../../core/externalLinks';
import { immediateChecklistSensors } from '../../core/dndSensors';
import { useChecklistFlip } from '../../core/useChecklistFlip';
import { useI18n } from '../../core/i18n';
import { getUserNoteAutoScrollEnabled, setUserNoteAutoScrollEnabled, subscribeNoteAutoScrollPrefs } from '../../core/noteAutoScrollPreferences';
import { addNotePreviewLinkToDoc, extractNoteLinksFromDoc, findCleanableOrphanedPreviews, forgetAutoLinkedUrls, getAutoLinkedUrlsFromDoc, markUrlsAsAutoLinked, removeNotePreviewLinkFromDoc } from '../../core/noteLinks';
import { autoLinkifyRichContentJson, collectLinkedUrlsFromRichContentJson } from '../../core/noteLinkAutoLink';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { readEffectiveNoteColorToken, resolveThemeNoteColorModel } from '../../core/noteColors';
import { getUserNoteColorToken, hasUserNoteColorPref, saveUserNoteColorToken, subscribeNoteColorPrefs } from '../../core/noteColorPreferences';
import { saveUserNoteBannerFile } from '../../core/noteBannerPreferences';
import { useChosenNoteBanner, useDefaultNoteBannersEnabled } from '../../core/noteBannerDefaults';
import { getNotePinPrefsSnapshot, resolveUserNotePinned, subscribeNotePinPrefs } from '../../core/notePinPreferences';
import { useLiveAvatarUrlLookup } from '../../core/liveUserAvatarCache';
import {
	createRichTextDocFromPlainText,
	ensureChecklistItemRichContent,
	ensureTextNoteRichContent,
	finalizeCollapsedHeadingWritingForNote,
	getChecklistItemPlainText,
	getChecklistItemRichPreviewJson,
	replaceRichFragmentFromJson,
	setYTextValue,
	splitMinimalRichTextAtSelection,
	snapshotChecklistRichContent,
	syncChecklistItemPlainText,
	TEXT_NOTE_RICH_FIELD,
	CHECKLIST_ITEM_RICH_FIELD,
	RICHTEXT_INTERNAL_ORIGIN,
	syncTextNotePlainText,
} from '../../core/richText';
import type { EditorToolbarMode } from '../../core/deviceAppearancePreferences';
import type { ThemeId } from '../../core/theme';
import { useIsCoarsePointer } from '../../core/useIsCoarsePointer';
import { useIsMobileLandscape } from '../../core/useIsMobileLandscape';
import { useKeyboardHeight } from '../../core/useKeyboardHeight';
import { useVisualViewportHeight } from '../../core/useVisualViewportHeight';
import { syncNoteLinksForDoc } from '../../core/noteLinkStore';
import {
	filterRemoteNoteImagesByPendingDeletes,
	getCachedRemoteNoteImages,
	getNoteMediaChangedEventName,
	readQueuedNoteImageDeletions,
	readQueuedNoteImages,
	readStoredRemoteNoteImages,
} from '../../core/noteMediaStore';
import { getNoteDocumentsChangedEventName, readQueuedNoteDocuments, readStoredRemoteNoteDocuments } from '../../core/noteDocumentStore';
import { DocumentsPanel } from '../NoteDocuments/DocumentsPanel';
import { MEDIA_DOCK_LAST_TAB, sanitizeMediaDockTab, isMediaDockTabTap, useMediaDockTabAutoScroll, type MediaDockTab } from './mediaDockTabs';
import { readArchiveState, readDrawingLinkState, removeCompletedChecklistItems } from '../../core/noteModel';
import { isReminderOverdue } from '../../core/reminderUrgency';
import { NoteMediaPanel } from '../NoteMedia/NoteMediaPanel';
import { NoteLinkPanel } from '../NoteLinks/NoteLinkPanel';
import { NoteColorPickerModal } from '../NoteCard/NoteColorPickerModal';
import { NoteBannerPickerModal } from '../NoteCard/NoteBannerPickerModal';
import { NoteCardMoreMenu } from '../NoteCard/NoteCardMoreMenu';
import { DrawingsPanel } from './DrawingsPanel';
import { RichTextEditor, RichTextToolbar, ensureEditorSelectionVisible, focusRichTextEditable } from './RichTextEditor';
import { ChecklistProgressBar } from './ChecklistProgressBar';
import styles from './Editors.module.css';
import { useNoteEditorMorph } from '../Motion/noteEditorMorph';
import { writeNoteBannerWarmCacheFile } from '../../core/noteBannerWarmCache';
import { closeReferenceSuggestion } from '../../core/extensions/ReferenceExtension';
import { CardMentionChip, MentionDocContext } from '../References/CardMentionChip';
import { syncNoteShareCollaborators } from '../../core/noteShareApi';
import { removeCompletedDuplicates } from '../../core/checklistDuplicates';
import { takeNoteScrollToEnd } from '../../core/noteScrollRequest';
import { recordSyncDiagEvent, SYNC_DIAG_ENABLED } from '../../core/syncTimingDiagnostics';
import { recordHistoryNote } from '../../core/historyDiagnostics';
import { collapsedHeadingsHidingMatches, findTextMatches, type FindSegment } from '../../core/noteFind';
import { collectDocFindMatches } from '../../core/noteFindMarks';
import { closeRichHeadingsOpenedForVisit, getSavedRichHeadingCollapsed, openRichHeadingsForVisit } from '../../core/collapsibleHeadingPreferences';
import { NoteFindBar } from './noteFind/NoteFindBar';
import { TitleFindOverlay } from './noteFind/TitleFindOverlay';
import { markFindMatches } from './noteFind/markFindMatches';
import { FIND_TITLE_KEY, useNoteFind } from './noteFind/useNoteFind';

export type NoteEditorProps = {
	noteId: string;
	docId: string;
	authUserId?: string | null;
	themeId: ThemeId;
	doc: Y.Doc;
	quickCreateCollectionOption?: {
		label: string;
		checked: boolean;
		onChange: (next: boolean) => void;
	};
	onClose: () => void;
	onSavePendingNew?: () => void | Promise<void>;
	onDelete: (noteId: string) => Promise<void>;
	onToggleArchived?: (() => void) | undefined;
	onTogglePin?: (() => void) | undefined;
	onAddCollaborator?: () => void;
	onAddImage?: () => void;
	onAddDrawing?: () => void;
	onOpenDrawing?: (drawingId: string) => void;
	onDeleteDrawing?: (drawingId: string) => Promise<void> | void;
	loadDrawingDoc?: (drawingId: string) => Promise<Y.Doc | null>;
	onAddReminder?: () => void;
	/** Current reminder value for this note, if any (ISO string). Used to show the overdue-reminder prompt. */
	reminderAt?: string | null;
	// reminderAt alone is unfiltered client-side date math — it can read as "overdue"
	// for up to ~60s before the server scheduler actually confirms it (see
	// server/pushRouter.js's poll interval), showing this chip prematurely with no
	// corresponding bell notification or inbox card yet. reminderFired is the
	// server-confirmed "the scheduler has actually flipped this due" signal, so the
	// chip only appears once that's true. It's deliberately NOT tied to whether the
	// bell notification has been acknowledged — dismissing a notification just clears
	// the badge, it doesn't mean the reminder itself was handled, so it must not also
	// hide this chip. Only an actual mark-complete/reschedule does that (both reset it
	// via onMarkReminderDone / the reminder modal).
	reminderFired?: boolean;
	onMarkReminderDone?: () => void;
	onAddToCollection?: () => void;
	onAddLabels?: () => void;
	onOpenNote?: (noteId: string) => void;
	onShowBriefDialog?: (message: string) => void;
	/** Session restore: a document to reopen once the documents panel has it. See DocumentsPanel. */
	restoreDocumentId?: string | null;
	onRestoreDocumentHandled?: (() => void) | undefined;
	/** Depth in the note-link navigation chain (0 = root note, >0 = linked note). */
	noteNavDepth?: number;
	/** Go back one step in the note chain. Available when noteNavDepth > 0. */
	onNavBack?: () => void;
	/** Go forward one step (desktop only). Available when canNavForward is true. */
	onNavForward?: () => void;
	/** True when desktop forward navigation is available. */
	canNavForward?: boolean;
	readOnly?: boolean;
	initialShowCompleted?: boolean;
	onShowCompletedChange?: (next: boolean) => void;
	/**
	 * Opened from a global search result: what was searched for. The note marks every match, opens
	 * scrolled to the first, and shows a find bar (noteFind/). Null: an ordinary open.
	 */
	findQuery?: string | null;
	/** The find bar's X: the marks go. */
	onFindClose?: () => void;
	allowQuickDelete?: boolean;
	toolbarMode?: EditorToolbarMode;
	/** Preferences → Editor → "Show Markdown toggle". Gates the toolbar button; off by default. */
	showMarkdownToggleEnabled?: boolean;
	/** When true, the close button always shows an X (discard) regardless of modification state. */
	isPendingNew?: boolean;
	/** When true, suppresses the floating keyboard toolbar (e.g. while the image upload modal is open). */
	hideFormattingToolbar?: boolean;
	scrollToMentionNodeId?: string | null;
	/** Called when the current user inserts an @mention to themselves so the
	 *  caller can create an optimistic inbox notification. */
	onSelfMentionInserted?: (noteId: string, workspaceId: string, nodeId: string, noteTitle: string | null) => void;
};

type NoteType = 'text' | 'checklist';

const EMPTY_ITEMS: readonly ChecklistItem[] = [];

function readStoredMediaDockTab(noteId: string): MediaDockTab {
	try {
		return sanitizeMediaDockTab(sessionStorage.getItem(`__freemannotes_mediaDockTab:${noteId}`));
	} catch {
		return 0;
	}
}

function isMediaDockHistoryEntry(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	return typeof (value as { __noteEditorMediaDock?: unknown }).__noteEditorMediaDock === 'string';
}

function suppressNextDocumentCompatibilityMouseEvents(): void {
	if (typeof window === 'undefined') return;
	let timeoutId = 0;
	const handler = (event: MouseEvent): void => {
		if (event.cancelable) event.preventDefault();
		event.stopPropagation();
	};
	const cleanup = (): void => {
		window.removeEventListener('mousedown', handler, true);
		window.removeEventListener('mouseup', handler, true);
		window.removeEventListener('click', handler, true);
		if (timeoutId) window.clearTimeout(timeoutId);
	};
	window.addEventListener('mousedown', handler, true);
	window.addEventListener('mouseup', handler, true);
	window.addEventListener('click', handler, true);
	timeoutId = window.setTimeout(() => cleanup(), 500);
}

function previewNoteTypeIcon(noteType?: string | null): IconDefinition {
	switch (noteType) {
		case 'checklist': return faListCheck;
		case 'drawing':   return faPencil;
		case 'reminder':  return faBell;
		default:          return faNoteSticky;
	}
}

// The editor's own mention looks (Editors.module.css), on the preview chip's shape.
const PREVIEW_MENTION_CLASSES = {
	chip: styles.referenceChipPreview,
	avatar: styles.referenceChipPreviewAvatar,
	status: 'fn-reference-chip__status',
	invited: 'fn-reference-chip--invited',
	noAccess: 'fn-reference-chip--no-access',
};

/**
 * Lightweight renderer for ProseMirror JSON content in non-active rows.
 * Handles bold, italic, underline, and hard breaks — no TipTap instance needed.
 */
function renderRichPreview(
	json: import('@tiptap/core').JSONContent | null | undefined,
	onNoteClick?: (noteId: string) => void,
	liveAvatarLookup?: ReadonlyMap<string, string | null>
): React.ReactNode {
	if (!json?.content) return null;
	const applyMarks = (node: import('@tiptap/core').JSONContent, content: React.ReactNode, key: React.Key): React.ReactNode => {
		let element = content;
		for (const mark of node.marks ?? []) {
			if (mark.type === 'bold') element = <strong key={`${key}-bold`}>{element}</strong>;
			if (mark.type === 'italic') element = <em key={`${key}-italic`}>{element}</em>;
			if (mark.type === 'underline') element = <u key={`${key}-underline`}>{element}</u>;
			if (mark.type === 'strike') element = <s key={`${key}-strike`}>{element}</s>;
			if (mark.type === 'highlight') {
				const color = typeof mark.attrs?.color === 'string' ? mark.attrs.color : undefined;
				element = <mark key={`${key}-highlight`} className={styles.richPreviewHighlight} style={highlightReactStyle(color)}>{element}</mark>;
			}
			if (mark.type === 'link') {
				const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
				element = href
					? (
						<a
							key={`${key}-link`}
							href={href}
							target={getExternalLinkTarget()}
							rel={getExternalLinkRel()}
							onClick={(event) => event.stopPropagation()}
						>
							{element}
						</a>
					)
					: element;
			}
		}
		return element;
	};
	let hasContent = false;
	const elements = json.content.map((block, bi) => {
		if (block.type !== 'paragraph') return null;
		if (!block.content || block.content.length === 0) return bi > 0 ? <br key={bi} /> : null;
		hasContent = true;
		return (
			<React.Fragment key={bi}>
				{bi > 0 ? <br /> : null}
				{block.content.map((node, ni) => {
					if (node.type === 'hardBreak') return <br key={ni} />;
					if (node.type === 'reference') {
						const label     = typeof node.attrs?.label     === 'string' ? node.attrs.label     : '';
						const id        = typeof node.attrs?.id        === 'string' ? node.attrs.id        : '';
						const refType   = node.attrs?.type;
						const noteType  = node.attrs?.noteType ?? null;
						// node.attrs.avatarUrl is captured once at mention-insertion time and
						// never updated — prefer the live cache (kept current by profile
						// changes elsewhere in the app) when available, same as NoteCard's
						// renderInlineNodes. Without this, non-active-row previews and the
						// drag-clone preview (which never mount the live ReferenceChip node
						// view) show whichever avatar was current when the mention was made.
						const storedAvatarUrl = typeof node.attrs?.avatarUrl === 'string' ? node.attrs.avatarUrl : null;
						const avatarUrl = liveAvatarLookup && refType === 'user' && id
							? (liveAvatarLookup.get(id) ?? storedAvatarUrl)
							: storedAvatarUrl;
						const isNote    = refType === 'note';
						const isUser    = refType === 'user';
						// A person says the same words here as everywhere else ("· no access").
						if (isUser && id) {
							return <CardMentionChip key={ni} userId={id} label={label} avatarUrl={avatarUrl} classNames={PREVIEW_MENTION_CLASSES} />;
						}
						const icon      = isNote ? previewNoteTypeIcon(noteType) : null;
						const chipContent = (
							<>
								{icon && <FontAwesomeIcon icon={icon} className={styles.referenceChipPreviewIcon} />}
								{isUser && avatarUrl && <img src={avatarUrl} className={styles.referenceChipPreviewAvatar} alt="" aria-hidden />}
								{label}
							</>
						);
						if (isNote && id && onNoteClick) {
							return (
								<span key={ni} className={styles.referenceChipPreview} role="button" onClick={(e) => { e.stopPropagation(); onNoteClick(id); }}>
									{chipContent}
								</span>
							);
						}
						return <span key={ni} className={styles.referenceChipPreview}>{chipContent}</span>;
					}
					if (node.type !== 'text' || !node.text) return null;
					return <React.Fragment key={ni}>{applyMarks(node, node.text, `${bi}-${ni}`)}</React.Fragment>;
				})}
			</React.Fragment>
		);
	});
	return hasContent ? elements : null;
}

function renderChecklistPreviewContent(item: ChecklistItem, content: React.ReactNode): React.ReactNode {
	const countPrefix = getChecklistCountPrefix(item);
	// The sweep span must wrap only the text, not the count prefix — the prefix
	// (e.g. a running tally like "3/5") shouldn't visually get struck through
	// sweeping across it along with the item text.
	const textNode = <span className={styles.checklistPreviewTextSweep}>{content}</span>;
	return countPrefix
		? <><span className={styles.checklistCountPrefix} aria-hidden="true">{countPrefix}</span>{textNode}</>
		: textNode;
}

function normalizeChecklistAutocompleteText(value: string): string {
	return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function matchesChecklistAutocompleteCandidate(normalizedCandidate: string, normalizedTyped: string): boolean {
	if (!normalizedTyped) return false;
	if (normalizedCandidate.startsWith(normalizedTyped)) return true;
	return normalizedCandidate.split(' ').some((part) => part.startsWith(normalizedTyped));
}

function getChecklistAutocompleteSuggestion(
	items: readonly ChecklistItem[],
	rowId: string | null,
	currentText: string
): string | null {
	if (!rowId) return null;
	const normalizedTyped = normalizeChecklistAutocompleteText(currentText);
	if (!normalizedTyped) return null;
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const candidate = items[index];
		if (candidate.id === rowId) continue;
		const candidateText = String(candidate.text ?? '').trim();
		if (!candidateText) continue;
		const normalizedCandidate = normalizeChecklistAutocompleteText(candidateText);
		if (!normalizedCandidate || normalizedCandidate === normalizedTyped) continue;
		if (matchesChecklistAutocompleteCandidate(normalizedCandidate, normalizedTyped)) {
			return candidateText;
		}
	}
	return null;
}

// REMOVED 2026-11-27: findMostRecentCompletedChecklistMatch.
//
// It reactivated an already-completed row when you typed its text again, instead of adding what
// would have looked like a duplicate, and it reused the completed row specifically to keep the
// children, count and formatting a freshly-typed row would not have. Reasonable on paper.
//
// In practice it was reported as a bug, twice. On a weekly shopping list, typing "milk" hauled
// last week's ticked-off "milk" back into the active list along with whatever it was carrying,
// and on a list shared with family the row that jumped was somebody else's. "Completed items
// from weeks ago somehow ended up merging into the list" was the report, and this was it
// working as designed.
//
// Decision (user, 2026-11-27): typing always makes a new row. The alternative on the table was
// to only merge into recently-completed items, which just moves the surprise behind a number
// nobody can see - and arbitrary time windows are a standing no in this codebase. Two rows with
// the same text is visible and fixable by hand; a row moving on its own is neither.
//
// tests/checklist-convergence.test.js covers the behaviour this replaced.
//
// 2026-12-21: typing an item that's already in the COMPLETED list now clears those completed copies
// (src/core/checklistDuplicates.ts). The opposite direction to this: the row you typed stays put and
// the history shrinks, so nothing in the active list ever moves.

function materializeChecklistItems(yarray: Y.Array<Y.Map<any>>): readonly ChecklistItem[] {
	return yarray
		.toArray()
		.map((m) => ({
			id: String(m.get('id') ?? ''),
			text: getChecklistItemPlainText(m),
			completed: Boolean(m.get('completed')),
			parentId:
				typeof m.get('parentId') === 'string' && String(m.get('parentId')).trim().length > 0
					? String(m.get('parentId')).trim()
					: null,
			countValue: normalizeChecklistCountValue(m.get('countValue')),
			completedAt: Number.isFinite(Number(m.get('completedAt'))) ? Number(m.get('completedAt')) : null,
		}))
		.filter((item) => item.id.length > 0);
}

function updateChecklistItemById(
	yarray: Y.Array<Y.Map<any>>,
	id: string,
	patch: Partial<Omit<ChecklistItem, 'id'>>
): void {
	const normalizedId = String(id ?? '').trim();
	if (!normalizedId) return;

	const arr = yarray.toArray();
	let idx = -1;
	for (let i = 0; i < arr.length; i++) {
		if (String(arr[i].get('id') ?? '').trim() === normalizedId) {
			idx = i;
			break;
		}
	}
	if (idx === -1) return;

	const doc = (yarray as any).doc as Y.Doc | null | undefined;
	const apply = (): void => {
		const m = yarray.get(idx);
		if (!m) return;
		if (patch.text !== undefined) m.set('text', String(patch.text));
		if (patch.completed !== undefined) m.set('completed', Boolean(patch.completed));
		if (patch.parentId !== undefined) {
			const parentId = typeof patch.parentId === 'string' ? patch.parentId.trim() : null;
			m.set('parentId', parentId && parentId.length > 0 ? parentId : null);
		}
		if (patch.countValue !== undefined) {
			m.set('countValue', normalizeChecklistCountValue(patch.countValue));
		}
	};
	if (doc) doc.transact(apply);
	else apply();
}


function findChecklistItemMapById(yarray: Y.Array<Y.Map<any>>, id: string): Y.Map<any> | null {
	for (const item of yarray.toArray()) {
		if (String(item.get('id') ?? '') === id) return item;
	}
	return null;
}

function yFragmentContainsNodeId(fragment: Y.XmlFragment | null | undefined, nodeId: string): boolean {
	if (!fragment || !(fragment instanceof Y.XmlFragment) || fragment.length === 0) return false;
	return fragment.toString().includes(nodeId);
}

function useYTextValue(ytext: Y.Text): string {
	return useSyncExternalStore(
		(onStoreChange) => {
			const observer = (): void => onStoreChange();
			ytext.observe(observer);
			return () => ytext.unobserve(observer);
		},
		() => ytext.toString(),
		() => ytext.toString()
	);
}

// Safe optional variant used when a note mode does not expose a given Y.Text.
function useOptionalYTextValue(ytext: Y.Text | null): string {
	return useSyncExternalStore(
		(onStoreChange) => {
			if (!ytext) return () => {};
			const observer = (): void => onStoreChange();
			ytext.observe(observer);
			return () => ytext.unobserve(observer);
		},
		() => ytext?.toString() ?? '',
		() => ytext?.toString() ?? ''
	);
}

// Subscribe to metadata keys for reactive note-type rendering.
function useMetadataString(metadata: Y.Map<any>, key: string): string {
	return useSyncExternalStore(
		(onStoreChange) => {
			const observer = (): void => onStoreChange();
			metadata.observe(observer);
			return () => metadata.unobserve(observer);
		},
		() => String(metadata.get(key) ?? ''),
		() => String(metadata.get(key) ?? '')
	);
}

// Checklist subscription helper for conditional checklist notes.
function useOptionalChecklistItems(yarray: Y.Array<Y.Map<any>> | null): readonly ChecklistItem[] {
	const cacheRef = React.useRef<{
		yarray: Y.Array<Y.Map<any>> | null;
		items: readonly ChecklistItem[];
	}>(
		// Initialize with a stable empty reference so React can compare snapshots.
		{ yarray: null, items: EMPTY_ITEMS }
	);

	return useSyncExternalStore(
		(onStoreChange) => {
			if (!yarray) return () => {};
			// Prime cache on first subscription (and whenever the yarray instance changes).
			if (cacheRef.current.yarray !== yarray) {
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
			}

			const observer = (): void => {
				// Update the cached snapshot BEFORE notifying React.
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
				onStoreChange();
			};
			yarray.observeDeep(observer);
			return () => yarray.unobserveDeep(observer);
		},
		() => {
			if (!yarray) return EMPTY_ITEMS;
			if (cacheRef.current.yarray !== yarray) {
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
			}
			return cacheRef.current.items;
		},
		() => {
			if (!yarray) return EMPTY_ITEMS;
			if (cacheRef.current.yarray !== yarray) {
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
			}
			return cacheRef.current.items;
		}
	);
}

function findScrollableAncestor(node: HTMLElement | null): HTMLElement | null {
	let current = node?.parentElement ?? null;
	while (current) {
		const style = window.getComputedStyle(current);
		const overflowY = style.overflowY;
		// Ignore overflow:visible wrappers so short editors do not scroll the first
		// merely taller ancestor instead of the element that actually owns scrolling.
		const isScrollable = (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')
			&& current.scrollHeight > current.clientHeight + 1;
		if (isScrollable) return current;
		current = current.parentElement;
	}
	return null;
}

function getChecklistAutoScrollTarget(container: HTMLElement, completedSection: HTMLElement | null): number {
	const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
	if (!completedSection) return maxScrollTop;
	const containerRect = container.getBoundingClientRect();
	const completedRect = completedSection.getBoundingClientRect();
	const completedTop = container.scrollTop + (completedRect.top - containerRect.top);
	return Math.max(0, Math.min(maxScrollTop, completedTop - container.clientHeight + 12));
}

function animateFastScrollToBottom(container: HTMLElement, targetScrollTop?: number): () => void {
	const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
	const boundedTarget = typeof targetScrollTop === 'number'
		? Math.max(0, Math.min(maxScrollTop, targetScrollTop))
		: maxScrollTop;
	const startTop = container.scrollTop;
	const distance = boundedTarget - startTop;
	if (Math.abs(distance) <= 1 || typeof window === 'undefined') {
		container.scrollTop = boundedTarget;
		return () => undefined;
	}
	const durationMs = 180;
	const startTime = window.performance.now();
	let frameId = 0;
	const step = (now: number): void => {
		const progress = Math.min(1, (now - startTime) / durationMs);
		const eased = 1 - Math.pow(1 - progress, 3);
		container.scrollTop = startTop + (distance * eased);
		if (progress < 1) {
			frameId = window.requestAnimationFrame(step);
		}
	};
	frameId = window.requestAnimationFrame(step);
	return () => window.cancelAnimationFrame(frameId);
}

type ChecklistRowContentProps = {
	item: ChecklistItem;
	itemMap: Y.Map<any> | null;
	checklistArray: Y.Array<Y.Map<any>>;
	contentRef: (node: HTMLDivElement | null) => void;
	isActive: boolean;
	autoFocus: boolean;
	isProtectedFromEmptyBackspace: boolean;
	placeholderText: string;
	removeLabel: string;
	caretVisibilityBottomInset?: number;
	activate: (id: string) => void;
	toggleCompleted: (id: string, checked: boolean) => void;
	remove: (id: string, options?: { clearSelection?: boolean }) => void;
	moveToEdge: (id: string, edge: 'top' | 'bottom') => void;
	moveToTopLabel: string;
	moveToBottomLabel: string;
	insertAfter: (id: string, editor?: Editor) => void;
	acceptSuggestion?: (id: string, suggestion: string) => void;
	onTextChange?: (id: string, text: string) => void;
	autocompleteText?: string;
	autocompleteSuffix?: string;
	autocompleteSuggestion?: string | null;
	acceptSuggestionLabel?: string;
	setActiveEditor: (editor: Editor | null) => void;
	onArrowUpAtBoundary?: () => void;
	onArrowDownAtBoundary?: () => void;
	onNoteClick?: (noteId: string) => void;
	authUserId?: string | null;
	scrollToMentionNodeId?: string | null;
	onScrollToMentionComplete?: (nodeId: string) => void;
	mentionRoleCache?: Map<string, 'VIEWER' | 'EDITOR'> | null;
	mentionContext?: { docId: string | null } | null;
	/** Checklist rows carry @mentions exactly like body text does, but this callback was
	 *  only ever wired into the note-body editor — so tagging yourself in a checklist item
	 *  produced no immediate inbox card, and nothing appeared until the server flushed the
	 *  mention (editor close / socket drop). Looked like checklists just didn't notify. */
	onSelfMentionInserted?: (nodeId: string) => void;
	/** What a global search found, to mark in this row; '' for none. */
	findQuery?: string;
	/** Which of this row's matches is the current one, or null. */
	findCurrentLocal?: number | null;
};

const ChecklistRowContent = React.memo(function ChecklistRowContent(props: ChecklistRowContentProps): React.JSX.Element {
	const {
		item,
		itemMap,
		checklistArray,
		contentRef,
		isActive,
		autoFocus,
		isProtectedFromEmptyBackspace,
		placeholderText,
		removeLabel,
		caretVisibilityBottomInset,
		activate,
		toggleCompleted,
		remove,
		moveToEdge,
		moveToTopLabel,
		moveToBottomLabel,
		insertAfter,
		acceptSuggestion,
		onTextChange,
		autocompleteText,
		autocompleteSuffix,
		autocompleteSuggestion,
		acceptSuggestionLabel,
		setActiveEditor,
		onArrowUpAtBoundary,
		onArrowDownAtBoundary,
	} = props;

	// Feeds renderRichPreview's non-active-row mention avatar so it reflects
	// profile changes without needing to reactivate the row (see the comment
	// on renderRichPreview's storedAvatarUrl/avatarUrl resolution above).
	const liveAvatarLookup = useLiveAvatarUrlLookup();

	const handleActivate = React.useCallback((): void => {
		activate(item.id);
	}, [activate, item.id]);

	const handleToggleCompleted = React.useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
		toggleCompleted(item.id, event.target.checked);
	}, [item.id, toggleCompleted]);
	const preventCheckboxFocusSteal = React.useCallback((event: React.SyntheticEvent): void => {
		event.preventDefault();
	}, []);

	const handleRemove = React.useCallback((): void => {
		remove(item.id);
	}, [item.id, remove]);

	const handleMoveToTop = React.useCallback((): void => {
		moveToEdge(item.id, 'top');
	}, [item.id, moveToEdge]);
	const handleMoveToBottom = React.useCallback((): void => {
		moveToEdge(item.id, 'bottom');
	}, [item.id, moveToEdge]);

	// Swipe-to-reorder (mobile only in practice — a mouse never dispatches
	// touch events, so no pointer-type check is needed here). Attached only to
	// the row's text-area wrapper (never the checkbox or drag handle) so it
	// can't be triggered by a mis-aimed tap-to-toggle or drag-start. A 56px
	// minimum distance (larger than the 28px used for the media-dock tab
	// swipe elsewhere in this file) plus requiring the gesture read as clearly
	// more horizontal than vertical keeps ordinary vertical list scrolling
	// from being misread as a swipe.
	const rowSwipeStartRef = React.useRef<{ x: number; y: number } | null>(null);
	const handleRowTouchStart = React.useCallback((event: React.TouchEvent): void => {
		const touch = event.touches[0];
		if (!touch) return;
		rowSwipeStartRef.current = { x: touch.clientX, y: touch.clientY };
	}, []);
	const handleRowTouchEnd = React.useCallback((event: React.TouchEvent): void => {
		const start = rowSwipeStartRef.current;
		rowSwipeStartRef.current = null;
		const touch = event.changedTouches[0];
		if (!start || !touch) return;
		const dx = touch.clientX - start.x;
		const dy = touch.clientY - start.y;
		if (Math.abs(dx) < 56 || Math.abs(dx) <= Math.abs(dy) * 1.1) return;
		moveToEdge(item.id, dx > 0 ? 'bottom' : 'top');
	}, [item.id, moveToEdge]);

	// Enter always creates the next item — it no longer doubles as an autocomplete
	// accept gesture. Overloading it meant Enter's behavior silently depended on
	// whether a suggestion happened to be showing, which wasn't predictable.
	const handleInsertAfter = React.useCallback((editor: Editor): void => {
		insertAfter(item.id, editor);
	}, [insertAfter, item.id]);
	// Accept gestures: Tab (desktop — takes priority over the existing indent
	// behavior only while a suggestion is showing) and tapping/clicking the ghost
	// suggestion text itself (both platforms; the primary path on mobile, where
	// there's no Tab key). A plain click/tap anywhere else in the row no longer
	// accepts anything — that used to mean just repositioning the caret could
	// silently rewrite the row's text.
	const handleAcceptActiveAutocomplete = React.useCallback((): boolean => {
		if (!autocompleteSuggestion || !acceptSuggestion) return false;
		acceptSuggestion(item.id, autocompleteSuggestion);
		return true;
	}, [acceptSuggestion, autocompleteSuggestion, item.id]);
	// Geometric hit-test instead of relying on CSS pointer-events to carve a
	// clickable hole out of the (pointer-events:none, -webkit-line-clamp'd) ghost
	// overlay — that didn't reliably receive clicks/taps in practice across
	// browsers. The row shell always receives the click normally; we just check
	// whether it landed at or past where the suggestion begins.
	// The target is deliberately generous — from the suggestion's left edge to the
	// end of the row, across the row's full height — rather than the suggestion
	// text's own tight glyph bounds. A one- or two-character suggestion is a
	// hopeless tap target otherwise; nothing meaningful sits in that trailing
	// space anyway, so widening the zone costs nothing.
	const autocompleteSuffixRef = React.useRef<HTMLSpanElement | null>(null);
	const isAutocompleteAcceptHit = React.useCallback((
		event: { clientX: number; clientY: number; currentTarget: EventTarget & HTMLDivElement }
	): boolean => {
		if (!autocompleteSuggestion) return false;
		const suffixEl = autocompleteSuffixRef.current;
		if (!suffixEl) return false;
		const suffixRect = suffixEl.getBoundingClientRect();
		const shellRect = event.currentTarget.getBoundingClientRect();
		return !(event.clientX < suffixRect.left || event.clientY < shellRect.top || event.clientY > shellRect.bottom);
	}, [autocompleteSuggestion]);
	const handleRowShellClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>): void => {
		if (!isAutocompleteAcceptHit(event)) return;
		event.preventDefault();
		handleAcceptActiveAutocomplete();
	}, [handleAcceptActiveAutocomplete, isAutocompleteAcceptHit]);
	// Mirrors handleRowShellClick's own hit-test on mousedown/pointerdown — a long
	// ghost suggestion can wrap across the -webkit-line-clamp:2 overlay (short
	// single-line suggestions never do), and the browser's default "focus
	// whatever you just pressed" behavior on that tap can blur the TipTap editor
	// and dismiss the keyboard before the click handler above ever runs its own
	// preventDefault() — by then it's too late. Gated on the same geometry check
	// instead of guarding the whole shell, since a blanket guard would also block
	// normal caret-placement clicks in the row.
	const preventSuggestionAcceptFocusSteal = React.useCallback((
		event: React.SyntheticEvent<HTMLDivElement> & { clientX: number; clientY: number }
	): void => {
		if (isAutocompleteAcceptHit(event)) {
			event.preventDefault();
		}
	}, [isAutocompleteAcceptHit]);

	if (!isActive) {
		const previewMap = itemMap ?? findChecklistItemMapById(checklistArray, item.id);
		const richPreview = renderRichPreview(previewMap ? getChecklistItemRichPreviewJson(previewMap) : null, props.onNoteClick, liveAvatarLookup);

		return (
			<>
				<label className={styles.checklistCheckboxHitArea} aria-label={item.completed ? 'Completed' : 'Not completed'}>
					<input
						type="checkbox"
						className={styles.checklistCheckbox}
						checked={item.completed}
						onChange={handleToggleCompleted}
					/>
				</label>
				<div
					ref={contentRef}
					className={styles.checklistRowPreview}
					onClick={handleActivate}
					onTouchStart={handleRowTouchStart}
					onTouchEnd={handleRowTouchEnd}
				>
					<MentionDocContext.Provider value={props.mentionContext?.docId ?? null}>
						{renderChecklistPreviewContent(item, markFindMatches(richPreview || item.text || '\u00A0', props.findQuery ?? '', props.findCurrentLocal ?? null))}
					</MentionDocContext.Provider>
				</div>
				<div className={styles.rowActions}>
				{!item.completed ? (
					<>
						<button
							type="button"
							className={styles.rowMoveButton}
							onMouseDown={preventCheckboxFocusSteal}
							onPointerDown={preventCheckboxFocusSteal}
							onClick={handleMoveToTop}
							aria-label={moveToTopLabel}
							title={moveToTopLabel}
						>
							<FontAwesomeIcon icon={faArrowUp} />
						</button>
						<button
							type="button"
							className={styles.rowMoveButton}
							onMouseDown={preventCheckboxFocusSteal}
							onPointerDown={preventCheckboxFocusSteal}
							onClick={handleMoveToBottom}
							aria-label={moveToBottomLabel}
							title={moveToBottomLabel}
						>
							<FontAwesomeIcon icon={faArrowDown} />
						</button>
					</>
				) : null}
				<button
					type="button"
					className={styles.rowRemoveButton}
					onMouseDown={preventCheckboxFocusSteal}
					onPointerDown={preventCheckboxFocusSteal}
					onClick={handleRemove}
					aria-label={removeLabel}
					title={removeLabel}
				>
					×
				</button>
				</div>
			</>
		);
	}

	const liveItemMap = itemMap ?? findChecklistItemMapById(checklistArray, item.id);
	const fragment = liveItemMap ? ensureChecklistItemRichContent(liveItemMap) : null;

	return (
		<>
			<label className={styles.checklistCheckboxHitArea} aria-label={item.completed ? 'Completed' : 'Not completed'}>
				<input
					type="checkbox"
					className={styles.checklistCheckbox}
					checked={item.completed}
					onMouseDown={preventCheckboxFocusSteal}
					onPointerDown={preventCheckboxFocusSteal}
					onChange={handleToggleCompleted}
				/>
			</label>
			{liveItemMap && fragment ? (
				<div
					ref={contentRef}
					className={styles.checklistRowRichShell}
					onMouseDown={preventSuggestionAcceptFocusSteal}
					onPointerDown={preventSuggestionAcceptFocusSteal}
					onClick={handleRowShellClick}
					onTouchStart={handleRowTouchStart}
					onTouchEnd={handleRowTouchEnd}
				>
					{getChecklistCountPrefix(item) ? <span className={styles.checklistCountPrefix} aria-hidden="true">{getChecklistCountPrefix(item)}</span> : null}
					<div className={styles.checklistRowRichStack}>
						<RichTextEditor
							variant="minimal"
							fragment={fragment}
							// Mount-emission branch:
							// This row editor mounts whenever active row focus changes. We skip the
							// initial change event so row activation itself does not trigger an
							// immediate parent update.
							emitInitialChange={false}
							// Serialization branch:
							// For Yjs-backed checklist rows we do not need JSON/text payloads from
							// TipTap on each keystroke. We can sync plain text from the shared
							// fragment directly, so signal-only updates are cheaper.
							serializeChangePayload={false}
							placeholder={placeholderText}
							hideToolbar
							autoFocus={autoFocus}
							caretVisibilityBottomInset={caretVisibilityBottomInset}
							viewportClassName={styles.checklistRowRichViewport}
							contentClassName={styles.checklistRowRichEditor}
							onEditorChange={setActiveEditor}
							onChange={() => {
								const nextText = syncChecklistItemPlainText(liveItemMap, fragment);
								onTextChange?.(item.id, nextText);
							}}
							onEnter={handleInsertAfter}
							onShiftEnter={() => undefined}
							onBackspaceWhenEmpty={() => {
								if (isProtectedFromEmptyBackspace) return;
								remove(item.id);
							}}
							onArrowUpAtBoundary={onArrowUpAtBoundary}
							onArrowDownAtBoundary={onArrowDownAtBoundary}
							onTabAcceptSuggestion={handleAcceptActiveAutocomplete}
							onNoteClick={props.onNoteClick}
							authUserId={props.authUserId}
							scrollToMentionNodeId={props.scrollToMentionNodeId}
							onScrollToMentionComplete={props.onScrollToMentionComplete}
							mentionRoleCache={props.mentionRoleCache}
							mentionContext={props.mentionContext}
							onSelfMentionInserted={props.onSelfMentionInserted}
							findQuery={props.findQuery || null}
							findCurrentIndex={props.findCurrentLocal ?? null}
						/>
						{autocompleteSuffix ? (
							<div className={styles.checklistAutocompleteOverlay}>
								<span className={styles.checklistAutocompletePrefix} aria-hidden="true">{autocompleteText}</span>
								<span
									ref={autocompleteSuffixRef}
									className={styles.checklistAutocompleteSuffix}
									title={acceptSuggestionLabel}
									aria-hidden="true"
								>
									{autocompleteSuffix}
								</span>
							</div>
						) : null}
					</div>
				</div>
			) : (
				<div
					ref={contentRef}
					className={styles.checklistRowPreview}
					onClick={handleActivate}
					onTouchStart={handleRowTouchStart}
					onTouchEnd={handleRowTouchEnd}
				>
					{renderChecklistPreviewContent(item, item.text || '\u00A0')}
				</div>
			)}
			<div className={styles.rowActions}>
			{!item.completed ? (
				<>
					<button
						type="button"
						className={styles.rowMoveButton}
						onMouseDown={preventCheckboxFocusSteal}
						onPointerDown={preventCheckboxFocusSteal}
						onClick={handleMoveToTop}
						aria-label={moveToTopLabel}
						title={moveToTopLabel}
					>
						<FontAwesomeIcon icon={faArrowUp} />
					</button>
					<button
						type="button"
						className={styles.rowMoveButton}
						onMouseDown={preventCheckboxFocusSteal}
						onPointerDown={preventCheckboxFocusSteal}
						onClick={handleMoveToBottom}
						aria-label={moveToBottomLabel}
						title={moveToBottomLabel}
					>
						<FontAwesomeIcon icon={faArrowDown} />
					</button>
				</>
			) : null}
			<button
				type="button"
				className={styles.rowRemoveButton}
				onMouseDown={preventCheckboxFocusSteal}
				onPointerDown={preventCheckboxFocusSteal}
				onClick={handleRemove}
				aria-label={removeLabel}
				title={removeLabel}
			>
				×
			</button>
			</div>
		</>
	);
}, (prev, next) => (
	prev.item === next.item &&
	prev.itemMap === next.itemMap &&
	prev.checklistArray === next.checklistArray &&
	// contentRef is a side-effect ref callback — skip comparison to avoid
	// defeating memoization when the parent creates a new closure per render.
	prev.isActive === next.isActive &&
	prev.autoFocus === next.autoFocus &&
	prev.isProtectedFromEmptyBackspace === next.isProtectedFromEmptyBackspace &&
	prev.placeholderText === next.placeholderText &&
	prev.removeLabel === next.removeLabel &&
	prev.activate === next.activate &&
	prev.toggleCompleted === next.toggleCompleted &&
	prev.remove === next.remove &&
	prev.moveToEdge === next.moveToEdge &&
	prev.moveToTopLabel === next.moveToTopLabel &&
	prev.moveToBottomLabel === next.moveToBottomLabel &&
	prev.insertAfter === next.insertAfter &&
	prev.acceptSuggestion === next.acceptSuggestion &&
	prev.onTextChange === next.onTextChange &&
	prev.autocompleteText === next.autocompleteText &&
	prev.autocompleteSuffix === next.autocompleteSuffix &&
	prev.autocompleteSuggestion === next.autocompleteSuggestion &&
	prev.acceptSuggestionLabel === next.acceptSuggestionLabel &&
	prev.setActiveEditor === next.setActiveEditor &&
	prev.onArrowUpAtBoundary === next.onArrowUpAtBoundary &&
	prev.onArrowDownAtBoundary === next.onArrowDownAtBoundary &&
	prev.scrollToMentionNodeId === next.scrollToMentionNodeId &&
	prev.onScrollToMentionComplete === next.onScrollToMentionComplete &&
	// The search marks: without these, the marks never moved on and never cleared (caught by the
	// end-to-end check). Any new prop that changes what a row shows has to be listed here too.
	prev.findQuery === next.findQuery &&
	prev.findCurrentLocal === next.findCurrentLocal
));

export function NoteEditor(props: NoteEditorProps): React.JSX.Element {
	const getInitialInteractionGuardState = (): boolean => {
		return false;
	};
	const { t } = useI18n();
	const readOnly = props.readOnly === true;
	const keyboardVisibilityPaddingPx = 88;
	// Feeds renderRichPreview's mention-chip avatar for the checklist drag clone
	// and collapsed/completed-section ghost rows — the same reasoning as
	// ChecklistRowContent's own subscription above (those render paths never
	// mount the live ReferenceChip node view, so they'd otherwise show
	// whichever avatar was current at mention-insertion time).
	const liveAvatarLookup = useLiveAvatarUrlLookup();
	const [isModified, setIsModified] = React.useState(false);
	const [mediaDockOpen, setMediaDockOpen] = React.useState(false);
	const [mediaSheetProgress, setMediaSheetProgress] = React.useState(0);
	const [isMediaSheetDragging, setIsMediaSheetDragging] = React.useState(false);
	const [isMediaSheetClosing, setIsMediaSheetClosing] = React.useState(false);
	const [mediaDockTab, setMediaDockTab] = React.useState<MediaDockTab>(() => readStoredMediaDockTab(props.noteId));
	useMediaDockTabAutoScroll(mediaDockTab, mediaDockOpen);
	// Session restore: the app died with a document open, so put the attachment sheet back on
	// the Documents tab. DocumentsPanel only exists while that tab is showing, and it's the one
	// that actually reopens the file — without this it would never get mounted to do it.
	const restoreDockOpenedRef = React.useRef(false);
	React.useEffect(() => {
		if (!props.restoreDocumentId || restoreDockOpenedRef.current) return;
		restoreDockOpenedRef.current = true;
		setMediaDockTab(MEDIA_DOCK_LAST_TAB);
		setMediaDockOpen(true);
		// All the way up, as every other way of opening it does. Right after a note opens, the effect
		// that moves the sheet stands down (so the tap that opened the note can't drag it), and with
		// only "open" set the note went blurry behind a sheet that never came up.
		setMediaSheetProgress(1);
	}, [props.restoreDocumentId]);
	// More-menu state (editor 3-dot button):
	// - Desktop: anchored popover positioned relative to the trigger button rect.
	// - Mobile: bottom sheet menu (anchor rect is ignored).
	const [isMoreMenuOpen, setIsMoreMenuOpen] = React.useState(false);
	const [moreMenuAnchorRect, setMoreMenuAnchorRect] = React.useState<{ top: number; left: number; width: number; height: number } | null>(null);
	const [isColorPickerOpen, setIsColorPickerOpen] = React.useState(false);
	const [isBannerPickerOpen, setIsBannerPickerOpen] = React.useState(false);
	const mediaFlyoutRef = React.useRef<HTMLElement | null>(null);
	const mediaSheetRef = React.useRef<HTMLElement | null>(null);
	const mediaSheetDragRef = React.useRef<{
		startX: number;
		startY: number;
		startTime: number;
		startProgress: number;
		sheetHeight: number;
		lastY: number;
		lastTime: number;
		verticalLocked: boolean;
	} | null>(null);
	// Timestamp (not a plain boolean) so this only swallows a click event the
	// browser generates as a genuine ghost-click shortly after a drag/flick's
	// touchend, not whatever click happens to arrive next regardless of when.
	// Used to be a boolean that stayed true indefinitely until the next click
	// consumed it — which meant a deliberate tap to reopen the sheet moments
	// after a drag/flick-close silently ate that first tap (requiring a second
	// one to actually register), since nothing had reset the flag in between.
	const ignoreMediaDockClickUntilRef = React.useRef(0);
	// Track the previous noteId so the dock-reset effect only fires on actual note
	// switches, not on the initial mount. Without this, the reset runs on first open
	// and the carried touch from the card tap can bump mediaSheetProgress and trigger
	// the close animation (media handle slides up then fades). See memory/editor-and-checklist.md.
	const prevEditorNoteIdRef = React.useRef<string | null>(null);
	// Suppress media-sheet drag gestures for a short window after any note open.
	// The touch that tapped the card to open the editor can carry into the handle
	// area and start an unintended drag if not blocked.
	const mediaSheetGestureSuppressUntilRef = React.useRef(0);
	const titleFieldRef = React.useRef<(HTMLTextAreaElement & HTMLInputElement) | null>(null);
	const textBodyFieldRef = React.useRef<HTMLDivElement | null>(null);
	const resizeTitleField = React.useCallback((): void => {
		const field = titleFieldRef.current;
		if (!field) return;
		field.style.height = '0px';
		field.style.height = `${Math.max(36, field.scrollHeight)}px`;
	}, []);
	const [interactionGuardActive, setInteractionGuardActive] = React.useState<boolean>(getInitialInteractionGuardState);
	const isCoarsePointer = useIsCoarsePointer();
	const quickDeleteVisible = Boolean(props.allowQuickDelete) && isCoarsePointer;

	const [mentionRoleCache] = React.useState(() => new Map<string, 'VIEWER' | 'EDITOR'>());
	// Which note the @ list belongs to. One object for the editor's life, kept pointing at the
	// current docId, because the TipTap extensions are built once and read it when @ is typed.
	const [mentionContext] = React.useState(() => ({ docId: (props.docId ?? null) as string | null }));
	React.useLayoutEffect(() => {
		mentionContext.docId = props.docId ?? null;
	}, [mentionContext, props.docId]);
	React.useEffect(() => {
		const { authUserId, docId } = props;
		if (!authUserId) return;
		const seedCache = (snapshot: import('../../core/noteShareApi').NoteShareCollaboratorSnapshot | null): void => {
			if (!snapshot) return;
			for (const c of snapshot.collaborators) {
				if (!c.revokedAt && c.userId !== authUserId) {
					mentionRoleCache.set(c.userId, c.role === 'VIEWER' ? 'VIEWER' : 'EDITOR');
				}
			}
			for (const inv of snapshot.pendingInvitations) {
				if (inv.inviteeId && inv.status === 'PENDING' && inv.inviteeId !== authUserId) {
					mentionRoleCache.set(inv.inviteeId, inv.role === 'VIEWER' ? 'VIEWER' : 'EDITOR');
				}
			}
		};
		syncNoteShareCollaborators(authUserId, docId, { suppressError: true }).then(seedCache).catch(() => {});
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [props.docId, props.authUserId]);

	const isMediaSheetGestureSuppressed = React.useCallback((): boolean => {
		return typeof performance !== 'undefined'
			? performance.now() < mediaSheetGestureSuppressUntilRef.current
			: false;
	}, []);

	React.useEffect(() => {
		if (isMediaSheetDragging) return;
		if (isMediaSheetGestureSuppressed()) {
			// Carried touch from the card tap is still active. Snap progress back to
			// zero immediately — do not play the close animation or it looks like the
			// panel auto-opens and then slides away on its own.
			if (!mediaDockOpen && mediaSheetProgress > 0.001) {
				setMediaSheetProgress(0);
				setIsMediaSheetClosing(false);
			}
			return;
		}
		if (!mediaDockOpen && mediaSheetProgress > 0.001) {
			setIsMediaSheetClosing(true);
		}
		if (mediaDockOpen && isMediaSheetClosing) {
			setIsMediaSheetClosing(false);
		}
		setMediaSheetProgress(mediaDockOpen ? 1 : 0);
	}, [isMediaSheetClosing, isMediaSheetDragging, isMediaSheetGestureSuppressed, mediaDockOpen, mediaSheetProgress]);

	React.useEffect(() => {
		// Only reset dock state when actually switching notes (prevEditorNoteIdRef is
		// non-null and differs). On first mount we intentionally skip the reset so the
		// noteId effect does not race with the carried touch from the card tap.
		const switchedNote = prevEditorNoteIdRef.current !== null && prevEditorNoteIdRef.current !== props.noteId;
		if (switchedNote) {
			setMediaDockOpen(false);
			setMediaSheetProgress(0);
			setIsMediaSheetClosing(false);
			setIsMediaSheetDragging(false);
		}
		prevEditorNoteIdRef.current = props.noteId;
		// Not over the Documents tab a restore has just asked for: nothing would be there to open it.
		if (!restoreDockOpenedRef.current || switchedNote) setMediaDockTab(readStoredMediaDockTab(props.noteId));
		// Suppress drag gestures for 450ms after every open/switch so the touch that
		// opened this note cannot accidentally trigger the media sheet drag.
		mediaSheetGestureSuppressUntilRef.current = (
			typeof performance !== 'undefined' ? performance.now() : Date.now()
		) + 450;
	}, [props.noteId]);
	React.useEffect(() => {
		try {
			sessionStorage.setItem(`__freemannotes_mediaDockTab:${props.noteId}`, String(mediaDockTab));
		} catch {
			/* */
		}
	}, [mediaDockTab, props.noteId]);
	// Keep the dock tabs driven by the live Yjs doc so link chips, link previews,
	// and browser modals stay in sync without forcing the editor to own extra copy state.
	const extractedLinks = useSyncExternalStore(
		(onStoreChange) => {
			const observer = (): void => onStoreChange();
			props.doc.on('afterTransaction', observer);
			return () => props.doc.off('afterTransaction', observer);
		},
		() => extractNoteLinksFromDoc(props.doc),
		() => extractNoteLinksFromDoc(props.doc)
	);
	const linkedDrawingIdsSnapshot = useSyncExternalStore(
		(onStoreChange) => {
			if (!props.isPendingNew) return () => {};
			const drawingIds = props.doc.getArray<string>('drawingIds');
			const observer = (): void => onStoreChange();
			drawingIds.observe(observer);
			props.doc.on('afterTransaction', observer);
			return () => {
				drawingIds.unobserve(observer);
				props.doc.off('afterTransaction', observer);
			};
		},
		() => (props.isPendingNew ? JSON.stringify(readDrawingLinkState(props.doc).drawingIds) : '[]'),
		() => (props.isPendingNew ? JSON.stringify(readDrawingLinkState(props.doc).drawingIds) : '[]'),
	);
	const linkedDrawingIds = React.useMemo(() => {
		if (!props.isPendingNew) return [];
		try {
			const parsed = JSON.parse(linkedDrawingIdsSnapshot);
			return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
		} catch {
			return [];
		}
	}, [linkedDrawingIdsSnapshot, props.isPendingNew]);
	const [pendingNewImageCount, setPendingNewImageCount] = React.useState(0);
	React.useEffect(() => {
		if (!props.isPendingNew) return;
		let cancelled = false;
		const refreshImageCount = async (): Promise<void> => {
			const [queuedImages, queuedDeletes, storedRemoteImages, queuedDocuments, storedDocuments] = await Promise.all([
				props.authUserId ? readQueuedNoteImages(props.authUserId, props.docId) : Promise.resolve([]),
				props.authUserId ? readQueuedNoteImageDeletions(props.authUserId, props.docId) : Promise.resolve([]),
				readStoredRemoteNoteImages(props.docId),
				// Documents count too: a new note holding only a PDF (shared in, or added by hand) is worth a Done.
				props.authUserId ? readQueuedNoteDocuments(props.authUserId, props.docId).catch(() => []) : Promise.resolve([]),
				readStoredRemoteNoteDocuments(props.docId).catch(() => []),
			]);
			const remoteImages = storedRemoteImages.length > 0
				? storedRemoteImages
				: getCachedRemoteNoteImages(props.docId);
			const nextCount = filterRemoteNoteImagesByPendingDeletes(remoteImages, queuedDeletes).length + queuedImages.length + queuedDocuments.length + storedDocuments.length;
			if (!cancelled) {
				setPendingNewImageCount((current) => (current === nextCount ? current : nextCount));
			}
		};
		void refreshImageCount();
		const eventName = getNoteMediaChangedEventName();
		const onMediaChanged = (event: Event): void => {
			const detail = (event as CustomEvent<{ docId?: string }>).detail;
			if (!detail?.docId || detail.docId === props.docId) {
				void refreshImageCount();
			}
		};
		window.addEventListener(eventName, onMediaChanged as EventListener);
		const documentsEventName = getNoteDocumentsChangedEventName();
		window.addEventListener(documentsEventName, onMediaChanged as EventListener);
		return () => {
			cancelled = true;
			window.removeEventListener(eventName, onMediaChanged as EventListener);
			window.removeEventListener(documentsEventName, onMediaChanged as EventListener);
		};
	}, [props.authUserId, props.docId, props.isPendingNew]);
	const handleCreateUrlPreview = React.useCallback((): void => {
		if (readOnly) return;
		const next = window.prompt(t('links.prompt'), 'https://');
		if (!next) return;
		const added = addNotePreviewLinkToDoc(props.doc, next);
		if (!added) return;
		void syncNoteLinksForDoc({
			userId: props.authUserId,
			docId: props.docId,
			links: extractNoteLinksFromDoc(props.doc),
		});
		props.onShowBriefDialog?.(t('links.addedToast'));
	}, [props.authUserId, props.doc, props.docId, props.onShowBriefDialog, readOnly, t]);
	const handleDeleteUrlPreview = React.useCallback((normalizedUrl: string): void => {
		if (readOnly) return;
		removeNotePreviewLinkFromDoc(props.doc, normalizedUrl);
		void syncNoteLinksForDoc({
			userId: props.authUserId,
			docId: props.docId,
			links: extractNoteLinksFromDoc(props.doc),
		});
	}, [props.authUserId, props.doc, props.docId, readOnly]);

	React.useEffect(() => {
		let timerId = 0;
		let lastSignature = (extractNoteLinksFromDoc(props.doc) || []).map((link) => `${link.normalizedUrl}:${link.sortOrder}`).join('|');
		// Debounce link sync so typing/editing does not spam the preview resolver.
		const scheduleSync = (tr?: Y.Transaction): void => {
			if (tr?.origin === RICHTEXT_INTERNAL_ORIGIN) return;
			const nextLinks = extractNoteLinksFromDoc(props.doc);
			const nextSignature = nextLinks.map((link) => `${link.normalizedUrl}:${link.sortOrder}`).join('|');
			if (nextSignature === lastSignature) return;
			lastSignature = nextSignature;
			if (timerId) window.clearTimeout(timerId);
			timerId = window.setTimeout(() => {
				void syncNoteLinksForDoc({
					userId: props.authUserId,
					docId: props.docId,
					links: nextLinks,
				});
			}, 320);
		};
		scheduleSync();
		props.doc.on('afterTransaction', scheduleSync as unknown as (tr: Y.Transaction) => void);
		return () => {
			props.doc.off('afterTransaction', scheduleSync as unknown as (tr: Y.Transaction) => void);
			if (timerId) window.clearTimeout(timerId);
		};
	}, [props.authUserId, props.doc, props.docId]);
	const keyboard = useKeyboardHeight();
	const visualViewport = useVisualViewportHeight();
	// Ref for the editor overlay DOM node.  Used to check whether the
	// keyboard-triggering element is inside the editor (vs. a higher-z-index
	// modal like NoteImageUploadModal).  Camera Activity transitions on Android
	// cause transient Visual Viewport shrinks that look like a keyboard to
	// useKeyboardHeight — this ref lets us ignore those false positives.
	const editorOverlayRefCb = React.useRef<HTMLDivElement | null>(null);
	// The card-to-editor grow on open and the shrink back on close. Nothing in this editor waits
	// on it or changes for it: see Motion/noteEditorMorph.ts.
	useNoteEditorMorph(props.noteId, editorOverlayRefCb);
	// Mobile-only keyboard branch:
	// - `useKeyboardHeight()` is driven by the Visual Viewport API, so `keyboard.isOpen`
	//   reflects whether the on-screen keyboard has reduced the visible viewport.
	// - We intentionally gate this branch by `isCoarsePointer` because desktop virtual
	//   keyboards and narrow windows should keep the normal dock/media layout.
	// - Only treat the keyboard as editor-hosted when focus lives inside the editor
	//   overlay and no higher-z image-upload modal is open; camera/file-picker viewport
	//   shrinks otherwise hide the media handle until the note is reopened.
	// - Downstream, this flag removes the mobile dock/media sheet from layout entirely
	//   so the editor body ends at the keyboard instead of allowing hidden footer UI to
	//   remain scrollable beneath the visible editing surface.
	const mobileKeyboardOpen = React.useMemo(() => {
		if (!isCoarsePointer || !keyboard.isOpen) return false;
		if (props.hideFormattingToolbar) return false;
		if (typeof document === 'undefined') return false;
		if (document.body.dataset.freemannotesNoteImageUploadOpen === 'true') return false;
		const active = document.activeElement;
		if (!(active instanceof HTMLElement)) return false;
		// The rich text toolbar's own popovers (link/table/highlight/emoji/heading
		// menus) render via createPortal(..., document.body), so they are never a
		// DOM descendant of the editor overlay even though they're conceptually
		// part of it. Without this check, focusing e.g. the link menu's URL input
		// looks identical to focus leaving the editor entirely, which incorrectly
		// flips this to false and — via the keyboard-close-blur effect below —
		// blurs the still-focused input and closes the keyboard out from under it.
		if (editorOverlayRefCb.current?.contains(active)) return true;
		if (active.closest('[data-freemannotes-editor-toolbar-overlay="true"]')) return true;
		return false;
	}, [isCoarsePointer, keyboard.isOpen, keyboard.visibleBottom, props.hideFormattingToolbar]);
	const dismissEditorOverlayFocus = React.useCallback((): void => {
		if (typeof document === 'undefined') return;
		const active = document.activeElement;
		if (!(active instanceof HTMLElement) || !editorOverlayRefCb.current?.contains(active)) return;
		active.blur();
		window.getSelection()?.removeAllRanges();
	}, []);
	const isMobileLandscape = useIsMobileLandscape();
	const isMobileLandscapeRef = React.useRef(isMobileLandscape);
	React.useEffect(() => {
		isMobileLandscapeRef.current = isMobileLandscape;
		// Landscape branch: force media dock closed to keep editing chrome stable.
		if (isMobileLandscape) setMediaDockOpen(false);
	}, [isMobileLandscape]);
	React.useEffect(() => {
		// Keyboard-open branch:
		// The mobile dock should never coexist with the software keyboard. If the dock
		// stayed open while the keyboard was visible, users could still scroll the hidden
		// footer region into view, which is exactly the bug we are preventing here.
		if (!mobileKeyboardOpen) return;
		// Only close the dock when the keyboard was triggered by an element inside
		// the editor overlay.  A keyboard opened by a higher-z-index modal (e.g.
		// the image upload rename field) should not affect the dock state, because
		// doing so fires history.back() during camera Activity transitions.
		if (!(document.activeElement instanceof HTMLElement) || !editorOverlayRefCb.current?.contains(document.activeElement)) return;
		setMediaDockOpen(false);
	}, [mobileKeyboardOpen]);
	React.useEffect(() => {
		if (!mediaDockOpen || !isCoarsePointer || typeof document === 'undefined') return;
		const active = document.activeElement;
		if (active instanceof HTMLElement) {
			// Hide the active caret immediately once the sheet overlays editor content.
			active.blur();
		}
	}, [isCoarsePointer, mediaDockOpen]);
	React.useEffect(() => {
		if (!mediaDockOpen || isCoarsePointer || typeof document === 'undefined') return;
		const handlePointerDown = (event: PointerEvent): void => {
			if (document.body.dataset.freemannotesNoteImageUploadOpen === 'true') return;
			// A document or photo viewer opened from in here draws at the page root, so every click
			// inside it counted as "outside the flyout" and closed the sheet behind it — including the
			// viewer's own close button, which then dropped the reader back into a bare editor.
			if (document.body.dataset.freemannotesNoteImageViewerOpen === 'true') return;
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (mediaFlyoutRef.current?.contains(target)) return;
			if (target.closest('[data-note-editor-media-dock-trigger="true"]')) return;
			// Menus and windows this sheet opens live at the page root too (the download menu, the
			// version history). They mark themselves so using them doesn't close the sheet underneath.
			if (target.closest('[data-note-editor-overlay="true"]')) return;
			setMediaDockOpen(false);
		};
		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => document.removeEventListener('pointerdown', handlePointerDown, true);
	}, [isCoarsePointer, mediaDockOpen]);
	// ── Keyboard-drag focusout guard ─────────────────────────────────────────────
	// Mounted once on component init.  Listens in the *capture* phase so it fires
	// before any library/framework handlers can react to the blur.
	//
	// Why capture phase?  The DnD library's own listeners run in the bubble phase.
	// If we also used bubble, the browser's keyboard-dismiss heuristic could act
	// between the library's blur dispatch and our handler.  Capture guarantees we
	// intervene first.
	//
	// The guard is only active while `isDraggingWithKeyboardRef` is true (set in
	// `onChecklistBeforeCapture`, cleared in `onDragEnd`).  Outside of that window
	// the handler is a fast no-op.
	React.useEffect(() => {
		const handleFocusOut = (e: FocusEvent): void => {
			// Not in a keyboard-drag session — let the event propagate normally.
			if (!isDraggingWithKeyboardRef.current) return;
			// Focus is already moving *to* the proxy (e.g. we just called .focus()
			// on it ourselves) — no re-assert needed, avoid infinite loop.
			if (e.relatedTarget === focusProxyRef.current) return;
			// Re-claim focus on the proxy so the keyboard stays up.
			focusProxyRef.current?.focus();
		};
		document.addEventListener('focusout', handleFocusOut, true);
		return () => document.removeEventListener('focusout', handleFocusOut, true);
	}, []);
	const dockTouchStartRef = React.useRef<{ x: number; y: number } | null>(null);
	const mediaSheetSwipeStartRef = React.useRef<{ x: number; y: number } | null>(null);
	const mediaDockHistoryTokenRef = React.useRef(`note-editor-media-dock:${Math.random().toString(36).slice(2, 10)}`);
	const pendingMediaDockCleanupRef = React.useRef<number | null>(null);
	// Set while leaveAfterMediaSheet is taking the sheet's history entry away itself, so the sheet's
	// own clean-up doesn't step back a second time.
	const mediaDockHandedOffRef = React.useRef(false);
	const clampMediaSheetProgress = React.useCallback((value: number): number => Math.max(0, Math.min(1, value)), []);
	const getMediaSheetHeight = React.useCallback((): number => {
		const currentHeight = mediaSheetRef.current?.getBoundingClientRect().height ?? 0;
		if (Number.isFinite(currentHeight) && currentHeight > 0) return currentHeight;
		if (typeof window === 'undefined') return 620;
		return Math.min(window.innerHeight * 0.72, 620);
	}, []);
	const handleInteractionGuardEvent = React.useCallback((event: React.SyntheticEvent): void => {
		if (!interactionGuardActive) return;
		event.preventDefault();
		event.stopPropagation();
	}, [interactionGuardActive]);
	const handleBottomDockTouchEnd = React.useCallback((event: React.TouchEvent<HTMLElement>): void => {
		if (!isCoarsePointer) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		const button = target.closest('button');
		if (!(button instanceof HTMLButtonElement)) return;
		if (!event.currentTarget.contains(button) || button.disabled) return;
		if (event.cancelable) event.preventDefault();
		event.stopPropagation();
		button.click();
	}, [isCoarsePointer]);
	const handleToggleMediaDock = React.useCallback((): void => {
		if (isMobileLandscapeRef.current) return;
		if ((typeof performance !== 'undefined' ? performance.now() : Date.now()) < ignoreMediaDockClickUntilRef.current) {
			return;
		}
		setIsMediaSheetClosing(false);
		setMediaDockOpen((prev) => !prev);
	}, []);
	const handleDockTabTouchStart = React.useCallback((event: React.TouchEvent): void => {
		const t0 = event.touches[0];
		if (!t0) return;
		event.stopPropagation();
		dockTouchStartRef.current = { x: t0.clientX, y: t0.clientY };
	}, []);
	const handleMediaDockDragStart = React.useCallback((event: React.TouchEvent): void => {
		if (isMobileLandscapeRef.current) return;
		if (isMediaSheetGestureSuppressed()) return;
		const t0 = event.touches[0];
		if (!t0) return;
		const gestureTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
		event.stopPropagation();
		setIsMediaSheetClosing(false);
		mediaSheetDragRef.current = {
			startX: t0.clientX,
			startY: t0.clientY,
			startTime: gestureTime,
			startProgress: mediaSheetProgress,
			sheetHeight: getMediaSheetHeight(),
			lastY: t0.clientY,
			lastTime: gestureTime,
			verticalLocked: false,
		};
	}, [getMediaSheetHeight, isMediaSheetGestureSuppressed, mediaSheetProgress]);
	const handleMediaDockDragMove = React.useCallback((event: React.TouchEvent): void => {
		if (isMediaSheetGestureSuppressed()) return;
		const gesture = mediaSheetDragRef.current;
		const t0 = event.touches[0];
		if (!gesture || !t0) return;
		event.stopPropagation();
		const dx = t0.clientX - gesture.startX;
		const dy = t0.clientY - gesture.startY;

		if (!gesture.verticalLocked) {
			if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.1) {
				mediaSheetDragRef.current = null;
				setIsMediaSheetDragging(false);
				setMediaSheetProgress(mediaDockOpen ? 1 : 0);
				return;
			}
			if (Math.abs(dy) <= 4 || Math.abs(dy) < Math.abs(dx) * 0.55) return;
			gesture.verticalLocked = true;
		}

		if (event.cancelable) event.preventDefault();
		gesture.lastY = t0.clientY;
		gesture.lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
		setIsMediaSheetDragging(true);
		setMediaSheetProgress(clampMediaSheetProgress(gesture.startProgress - (dy / Math.max(gesture.sheetHeight, 1))));
	}, [clampMediaSheetProgress, isMediaSheetGestureSuppressed, mediaDockOpen]);
	const handleMediaDockDragEnd = React.useCallback((event: React.TouchEvent): void => {
		if (isMediaSheetGestureSuppressed()) {
			// Discard the gesture completely — clean up any partial state so the sheet
			// is not left in a dragging/mid-progress limbo after the suppress window ends.
			mediaSheetDragRef.current = null;
			setIsMediaSheetDragging(false);
			return;
		}
		const gesture = mediaSheetDragRef.current;
		if (!gesture) return;
		event.stopPropagation();
		mediaSheetDragRef.current = null;
		if (!gesture.verticalLocked) {
			setIsMediaSheetDragging(false);
			setMediaSheetProgress(mediaDockOpen ? 1 : 0);
			return;
		}
		const touch = event.changedTouches[0];
		const endY = touch?.clientY ?? gesture.lastY;
		const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
		const totalDy = endY - gesture.startY;
		const totalDt = Math.max(endTime - gesture.startTime, 1);
		const recentDy = endY - gesture.lastY;
		const recentDt = Math.max(endTime - gesture.lastTime, 1);
		const recentVelocity = recentDy / recentDt;
		const isQuickOpenFlick = (totalDy < -18 && totalDt < 240) || recentVelocity < -0.35;
		const isQuickCloseFlick = (totalDy > 18 && totalDt < 240) || recentVelocity > 0.35;
		// 400ms is generous for a browser's own delayed ghost-click after touchend
		// (typically fires within ~300ms) without being long enough to plausibly
		// catch a genuine, deliberate next tap.
		ignoreMediaDockClickUntilRef.current = endTime + 400;
		const shouldOpen = isQuickOpenFlick
			? true
			: isQuickCloseFlick
				? false
				: gesture.startProgress >= 0.5
					? mediaSheetProgress > 0.66
					: mediaSheetProgress >= 0.24;
		setIsMediaSheetDragging(false);
		if (shouldOpen) setMediaSheetProgress(1);
		setMediaDockOpen(shouldOpen);
	}, [isMediaSheetGestureSuppressed, mediaDockOpen, mediaSheetProgress]);
	// Mirrors of the sheet's live state, read by the diagnostic below. Refs rather than deps so
	// the capture listeners are installed once per open instead of being torn down and re-added on
	// every progress tick — which would itself change the timing we're trying to measure.
	const mediaSheetProgressRef = React.useRef(mediaSheetProgress);
	const mediaDockOpenRef = React.useRef(mediaDockOpen);
	const isMediaSheetDraggingRef = React.useRef(isMediaSheetDragging);
	const mediaDockTabRef = React.useRef(mediaDockTab);
	mediaSheetProgressRef.current = mediaSheetProgress;
	mediaDockOpenRef.current = mediaDockOpen;
	isMediaSheetDraggingRef.current = isMediaSheetDragging;
	mediaDockTabRef.current = mediaDockTab;

	// Diagnostic for the "first tap in the open media sheet does nothing" bug. Inert unless the
	// service-worker debug toggle in Preferences is on; see mediaSheetTapDiagnostic.ts for how to
	// read what it writes. Kept after the fix as a regression detector — this bug has come back
	// every time the sheet gained new controls, and measuring it takes a minute where reasoning
	// about it has repeatedly taken days.
	React.useEffect(() => {
		if (!isCoarsePointer || !mediaDockOpen) return undefined;
		return installMediaSheetTapDiagnostic(
			() => mediaSheetRef.current,
			() => ({
				progress: Number(mediaSheetProgressRef.current.toFixed(3)),
				dockOpen: mediaDockOpenRef.current,
				dragging: isMediaSheetDraggingRef.current,
				tab: mediaDockTabRef.current,
			}),
		);
	}, [isCoarsePointer, mediaDockOpen]);
	const handleMediaSheetTransitionEnd = React.useCallback((event: React.TransitionEvent<HTMLElement>): void => {
		if (event.target !== event.currentTarget) return;
		if (event.propertyName !== 'transform') return;
		if (mediaDockOpen || mediaSheetProgress > 0.001) return;
		setIsMediaSheetClosing(false);
	}, [mediaDockOpen, mediaSheetProgress]);
	React.useEffect(() => {
		if (!isCoarsePointer || !mediaDockOpen) return;
		if (pendingMediaDockCleanupRef.current != null) {
			window.clearTimeout(pendingMediaDockCleanupRef.current);
			pendingMediaDockCleanupRef.current = null;
		}
		let active = true;
		let didPush = false;
		mediaDockHandedOffRef.current = false;
		const token = mediaDockHistoryTokenRef.current;
		const onPopState = (event: PopStateEvent): void => {
			if (!active) return;
			if (typeof document !== 'undefined' && document.body.dataset.freemannotesNoteImageUploadOpen === 'true') return;
			if (isMediaDockHistoryEntry(event.state)) return;
			// The PDF viewer opens inside this sheet; its entry isn't a reason to close it.
			if (typeof (event.state as { __notePdfViewer?: unknown } | null)?.__notePdfViewer === 'string') return;
			// A document or photo viewer is open on top of the sheet: this Back belongs to it, and it
			// closes itself. Don't work that out from which entry was popped — Chrome on Android skips
			// entries it decides weren't user-made, so Back can land below both the viewer's entry and
			// ours, which used to close the sheet as well and drop the reader back into the editor.
			if (typeof document !== 'undefined' && document.body.dataset.freemannotesNoteImageViewerOpen === 'true') return;
			setMediaDockOpen(false);
		};
		window.addEventListener('popstate', onPopState);
		const currentState = window.history.state as { __noteEditorMediaDock?: string; __moreMenu?: boolean } | null;
		// The media sheet gets its own history entry so mobile Back dismisses the
		// sheet first and leaves the surrounding editor mounted in place.
		if (currentState?.__moreMenu === true) {
			// Opened from the more-menu ("Add Document"). The menu leaves its history entry
			// behind for child overlays to take over; replace it instead of stacking on top,
			// same as the menu's other child modals, so one Back press still closes the sheet.
			window.history.replaceState({ __noteEditorMediaDock: token }, '');
			didPush = true;
		} else if (currentState?.__noteEditorMediaDock !== token) {
			window.history.pushState({ __noteEditorMediaDock: token }, '');
			didPush = true;
			(window as any).__debugLog?.('HISTORY', `mediaDock pushState token=${token} histLen=${window.history.length}`);
		}
		return () => {
			active = false;
			window.removeEventListener('popstate', onPopState);
			if (!didPush || mediaDockHandedOffRef.current) return;
			pendingMediaDockCleanupRef.current = window.setTimeout(() => {
				pendingMediaDockCleanupRef.current = null;
				const state = window.history.state as { __noteEditorMediaDock?: string } | null;
				if (state?.__noteEditorMediaDock === token) {
					window.history.back();
				}
			}, 0);
		};
	}, [isCoarsePointer, mediaDockOpen]);
	React.useEffect(() => () => {
		if (typeof window === 'undefined') return;
		if (pendingMediaDockCleanupRef.current != null) {
			window.clearTimeout(pendingMediaDockCleanupRef.current);
			pendingMediaDockCleanupRef.current = null;
		}
	}, []);
	const closeMediaDock = React.useCallback((): void => {
		setMediaDockOpen(false);
	}, []);
	const closeMediaDockFromPointerEvent = React.useCallback((event: React.PointerEvent<HTMLButtonElement>): void => {
		if (event.pointerType !== 'touch' && !isCoarsePointer) return;
		if (event.cancelable) event.preventDefault();
		event.stopPropagation();
		suppressNextDocumentCompatibilityMouseEvents();
		closeMediaDock();
	}, [closeMediaDock, isCoarsePointer]);
	const handleSelectMediaDockTabFromTouch = React.useCallback((tab: MediaDockTab, event: React.TouchEvent<HTMLButtonElement>): void => {
		const start = dockTouchStartRef.current;
		dockTouchStartRef.current = null;
		event.stopPropagation();
		// The tab strip scrolls sideways, so a finger that travelled was scrolling it, not
		// picking a tab. Let the browser finish the scroll and change nothing.
		if (!isMediaDockTabTap(start, event.changedTouches[0])) return;
		if (event.cancelable) event.preventDefault();
		setMediaDockTab(tab);
	}, []);
	// ── Media sheet: deliver taps that the browser refuses to turn into clicks ──────────────────
	//
	// Measured, not deduced (see mediaSheetTapDiagnostic.ts and the logs that came out of it): on
	// a coarse pointer the first tap on a control inside the open sheet produces touchstart and
	// touchend on the correct element, with the element unmoved, the sheet settled, and
	// `defaultPrevented: false` in the bubble phase — and then no click event is ever dispatched.
	// Nothing in this codebase suppresses it; the browser declines to synthesise it. The tap lands
	// in a horizontally scrollable region (the tab strip scrolls, the panel body scrolls), and
	// Chrome withholds the synthetic click from a touch it may still need to treat as the start of
	// a scroll. A second tap, or waiting for the scroller to settle, produces the click normally —
	// which is exactly the "press it twice" symptom.
	//
	// Two controls already worked around this individually: the tab buttons
	// (handleSelectMediaDockTabFromTouch) and the panel's Add-image button, both of which act on
	// touchend and treat onClick as the mouse fallback. That is why those two always worked while
	// everything else needed two taps. Rather than paste that onto every button in four panels,
	// this delegates once for the whole sheet.
	//
	// Bubble phase on purpose: every control that already handles its own touchend calls
	// stopPropagation (the tabs, Add-image, and the drag handle via handleMediaDockDragEnd), so
	// they never reach this and cannot double-fire. Only click-only controls get here.
	const sheetTapStartRef = React.useRef<{ x: number; y: number } | null>(null);
	const handleMediaSheetTapStart = React.useCallback((event: React.TouchEvent<HTMLElement>): void => {
		const touch = event.touches[0];
		sheetTapStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
	}, []);
	const handleMediaSheetTapEnd = React.useCallback((event: React.TouchEvent<HTMLElement>): void => {
		const start = sheetTapStartRef.current;
		sheetTapStartRef.current = null;
		if (!isCoarsePointer || !start) return;
		// A finger that travelled was scrolling, not pressing. Same threshold the tab strip
		// already uses, so the two surfaces can't disagree about what counts as a tap.
		if (!isMediaDockTabTap(start, event.changedTouches[0])) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		const button = target.closest('button');
		if (!(button instanceof HTMLButtonElement) || button.disabled) return;
		if (!event.currentTarget.contains(button)) return;
		// preventDefault stops the browser from later deciding to emit its own click after all,
		// which would run the handler a second time.
		if (event.cancelable) event.preventDefault();
		button.click();
	}, [isCoarsePointer]);
	const handleOpenImageFromMediaDock = React.useCallback((): void => {
		// Bottom-dock Add Image should match the in-panel flow: expand the media sheet
		// first so the upload modal stacks above it and the sheet stays open afterward.
		if (isCoarsePointer && !isMobileLandscapeRef.current) {
			setMediaDockTab(0);
			setIsMediaSheetClosing(false);
			setMediaDockOpen(true);
			setMediaSheetProgress(1);
		}
		props.onAddImage?.();
	}, [isCoarsePointer, props.onAddImage]);
	// More-menu "Add Document": documents live in the attachment sheet's Documents tab (with
	// its own Add button and file picker), so open straight to it rather than a separate modal.
	const handleOpenDocumentsFromMoreMenu = React.useCallback((): void => {
		setIsMoreMenuOpen(false);
		setMoreMenuAnchorRect(null);
		setMediaDockTab(3);
		// Landscape phones keep the sheet closed; there's nowhere to show it.
		if (isMobileLandscapeRef.current) return;
		setIsMediaSheetClosing(false);
		setMediaDockOpen(true);
		if (isCoarsePointer) setMediaSheetProgress(1);
	}, [isCoarsePointer]);
	const handleMediaSheetTouchStart = React.useCallback((event: React.TouchEvent<HTMLElement>): void => {
		if (typeof document !== 'undefined' && document.body.dataset.freemannotesNoteImageViewerOpen === 'true') {
			mediaSheetSwipeStartRef.current = null;
			return;
		}
		const touch = event.touches[0];
		if (!touch) return;
		// A press on an attachment's drag grip is a drag, not a swipe between tabs: one that drifted
		// sideways on its way down the list shouldn't flip the tab when it's let go.
		if (event.target instanceof Element && event.target.closest('[data-rfd-drag-handle-draggable-id]')) {
			mediaSheetSwipeStartRef.current = null;
			return;
		}
		mediaSheetSwipeStartRef.current = { x: touch.clientX, y: touch.clientY };
	}, []);
	const handleMediaSheetTouchEnd = React.useCallback((event: React.TouchEvent<HTMLElement>): void => {
		if (typeof document !== 'undefined' && document.body.dataset.freemannotesNoteImageViewerOpen === 'true') {
			mediaSheetSwipeStartRef.current = null;
			return;
		}
		const start = mediaSheetSwipeStartRef.current;
		const touch = event.changedTouches[0];
		mediaSheetSwipeStartRef.current = null;
		if (!start || !touch) return;
		const dx = touch.clientX - start.x;
		const dy = touch.clientY - start.y;
		const currentTarget = event.currentTarget;
		const scrolledToTop = currentTarget.scrollTop <= 0;
		if (!scrolledToTop) return;
		if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy)) {
			setMediaDockTab((prev) => {
				if (dx < 0) return Math.min(prev + 1, MEDIA_DOCK_LAST_TAB) as MediaDockTab;
				return Math.max(prev - 1, 0) as MediaDockTab;
			});
		}
	}, []);
	// handleCleanUpUrlPreviews itself isn't declared until further down (it needs
	// checklistArray/richContentFragment, which aren't in scope yet at this
	// point in the component), but renderMediaDockPanel is declared here and
	// needs to pass it through. A ref sidesteps the ordering problem: it's
	// assigned right after the real callback is defined below (see that
	// assignment), and by the time a user can actually click the button in the
	// rendered JSX, the ref already holds the latest version — no effect, no
	// re-render needed for this to stay current.
	const handleCleanUpUrlPreviewsRef = React.useRef<(() => void) | undefined>(undefined);
	const renderMediaDockPanel = React.useCallback((): React.JSX.Element => {
		// All dock variants funnel through one renderer so mobile sheets and desktop
		// flyouts cannot drift into subtly different attachment behavior.
		if (mediaDockTab === 0) {
			return (
				<NoteMediaPanel
					docId={props.docId}
					authUserId={props.authUserId}
					canEdit={!readOnly}
					onAddImage={props.onAddImage ? handleOpenImageFromMediaDock : undefined}
					isPendingNew={props.isPendingNew}
					noteDoc={props.doc}
				/>
			);
		}
		if (mediaDockTab === 1) {
			return (
				<NoteLinkPanel
					docId={props.docId}
					authUserId={props.authUserId}
					fallbackLinks={extractedLinks}
					canEdit={!readOnly}
					onDeleteLink={handleDeleteUrlPreview}
					onAddUrlPreview={handleCreateUrlPreview}
					onCleanUpUrlPreviews={!readOnly ? handleCleanUpUrlPreviewsRef.current : undefined}
					onShowBriefDialog={props.onShowBriefDialog}
					noteDoc={props.doc}
				/>
			);
		}
		if (mediaDockTab === 3) {
			return (
				<DocumentsPanel
					docId={props.docId}
					authUserId={props.authUserId}
					canEdit={!readOnly}
					isPendingNew={props.isPendingNew}
					onShowBriefDialog={props.onShowBriefDialog}
					restoreDocumentId={props.restoreDocumentId}
					onRestoreDocumentHandled={props.onRestoreDocumentHandled}
					noteDoc={props.doc}
				/>
			);
		}
		return (
			<DrawingsPanel
				doc={props.doc}
				canEdit={!readOnly}
				onAddDrawing={props.onAddDrawing}
				onOpenDrawing={props.onOpenDrawing}
				onDeleteDrawing={props.onDeleteDrawing}
				loadDrawingDoc={props.loadDrawingDoc}
			/>
		);
	}, [extractedLinks, handleCreateUrlPreview, handleDeleteUrlPreview, handleOpenImageFromMediaDock, mediaDockTab, props.authUserId, props.doc, props.docId, props.loadDrawingDoc, props.onAddDrawing, props.onAddImage, props.onDeleteDrawing, props.onOpenDrawing, props.onShowBriefDialog, props.isPendingNew, readOnly]);
	const [showCompleted, setShowCompleted] = React.useState(() => Boolean(props.initialShowCompleted));
	React.useEffect(() => {
		setShowCompleted(Boolean(props.initialShowCompleted));
	}, [props.initialShowCompleted]);
	const checklistArray = useMemo(() => props.doc.getArray<Y.Map<any>>('checklist'), [props.doc]);
	const rowInputsRef = React.useRef<Map<string, HTMLDivElement | null>>(new Map());
	const rowContainersRef = React.useRef<Map<string, HTMLLIElement | null>>(new Map());
	const dragGhostMetricsRef = React.useRef<{ rowWidth: number | null; rowHeight: number | null; textHeight: number | null; textWidth: number | null }>({
		rowWidth: null,
		rowHeight: null,
		textHeight: null,
		textWidth: null,
	});

	React.useEffect(() => {
		setIsModified(false);
		const onAfterTransaction = (tr: Y.Transaction): void => {
			if (!tr.local) return;
			if (tr.origin === RICHTEXT_INTERNAL_ORIGIN) return;
			setIsModified(true);
		};
		props.doc.on('afterTransaction', onAfterTransaction);
		return () => {
			props.doc.off('afterTransaction', onAfterTransaction);
		};
	}, [props.doc, props.noteId]);
	// A new note can open already holding something: a share from another app (sharedInbox.ts) fills
	// it in before the editor mounts, which isModified never sees. Read once per note.
	const pendingNewStartedWithText = React.useMemo(
		() => props.doc.getText('title').length > 0 || props.doc.getText('content').toString().trim().length > 0,
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[props.doc, props.noteId],
	);
	const canSavePendingNew = React.useMemo(
		() => isModified
			|| (props.isPendingNew && (
				pendingNewStartedWithText
				|| extractedLinks.length > 0
				|| linkedDrawingIds.length > 0
				|| pendingNewImageCount > 0
			)),
		[extractedLinks.length, isModified, linkedDrawingIds.length, pendingNewImageCount, pendingNewStartedWithText, props.isPendingNew],
	);
	const checklistScrollRef = React.useRef<HTMLDivElement | null>(null);
	const completedSectionRef = React.useRef<HTMLElement | null>(null);
	const [focusRowId, setFocusRowId] = React.useState<string | null>(null);
	const [activeChecklistRowId, setActiveChecklistRowId] = React.useState<string | null>(null);
	const [activeChecklistAutocompleteText, setActiveChecklistAutocompleteText] = React.useState('');
	const [activeChecklistRowEditor, setActiveChecklistRowEditor] = React.useState<Editor | null>(null);
	const [activeChecklistRowHistoryState, setActiveChecklistRowHistoryState] = React.useState({ canUndo: false, canRedo: false });
	const checkboxUndoStack = React.useRef<readonly ChecklistItem[][]>([]);
	const checkboxRedoStack = React.useRef<readonly ChecklistItem[][]>([]);
	const [checkboxUndoAvail, setCheckboxUndoAvail] = React.useState(false);
	const [checkboxRedoAvail, setCheckboxRedoAvail] = React.useState(false);
	// Text-note copy mode is lifted here so the coarse-pointer floating toolbar can
	// reflect and update the same selection-copy mode as the inline desktop toolbar.
	const [clipboardStatusMessage, setClipboardStatusMessage] = React.useState('');
	// ── Mobile keyboard focus proxy ──────────────────────────────────────────────
	// Problem: when the DnD library starts a drag it clones the grabbed element
	// into a portal, tears the original out of flow, and sometimes blurs the
	// contenteditable altogether.  On mobile, any frame without a focused
	// input-like element causes the browser to dismiss the virtual keyboard.
	//
	// Solution: keep a hidden <textarea> in the DOM (the "focus proxy").  Right
	// before the drag begins we transfer focus to the proxy.  Because a real
	// input element holds focus, the OS keeps the keyboard visible even while
	// the original TipTap editor is momentarily detached / blurred.
	//
	// `focusProxyRef`              – ref to the hidden <textarea> rendered below.
	// `isDraggingWithKeyboardRef`  – mutable flag that is `true` only while a
	//                                drag is in flight *and* the keyboard was open
	//                                when the drag started.  Guards the document-
	//                                level focusout listener so it only intervenes
	//                                during keyboard-sensitive drags.
	const focusProxyRef = React.useRef<HTMLTextAreaElement | null>(null);
	const isDraggingWithKeyboardRef = React.useRef(false);
	const allowAutomaticChecklistRowFocusRef = React.useRef(!props.isPendingNew);
	// Set true on title Enter-key press; cleared by the activeChecklistRowEditor
	// effect below so focus transfers via editor.commands.focus() once TipTap is ready.
	const needsFocusAfterTitleEnterRef = React.useRef(false);
	// Quick-delete mode clears checklist-row focus entirely, so skip the normal
	// "auto-activate the first remaining row" behavior on the next render.
	const suppressAutoActivateAfterDeleteRef = React.useRef(false);
	// Some mobile browsers briefly report `keyboard.isOpen=false` during focus
	// handoffs between rows. Suppress keyboard-close de-selection for a short
	// window after deliberate row activation so we don't blur/clear selection.
	const ignoreKeyboardCloseUntilRef = React.useRef<number>(0);
	const prepareChecklistRowFocusHandoff = React.useCallback((): void => {
		// Focus the proxy textarea before a row editor unmounts so the mobile keyboard
		// survives row activation/deletion without a visible close/reopen flicker.
		if (!isCoarsePointer || !keyboard.isOpen) return;
		ignoreKeyboardCloseUntilRef.current = Date.now() + 450;
		focusProxyRef.current?.focus();
	}, [isCoarsePointer, keyboard.isOpen]);
	const clearChecklistSelection = React.useCallback((options?: { keepKeyboard?: boolean }): void => {
		// Quick delete wants a true blur state, not a refocus onto the next surviving row.
		suppressAutoActivateAfterDeleteRef.current = true;
		setActiveChecklistRowId(null);
		setFocusRowId(null);
		setActiveChecklistRowEditor(null);
		// keepKeyboard leaves the focus proxy holding the mobile keyboard up. Deleting the row
		// you were in the middle of typing shouldn't dismiss the keyboard — you almost always
		// have more to type, and blurring here made it close and reopen.
		if (options?.keepKeyboard) return;
		if (document.activeElement instanceof HTMLElement) {
			document.activeElement.blur();
		}
	}, []);
	// Tracks keyboard open->closed transitions for de-selection.
	const lastMobileKeyboardOpenRef = React.useRef(mobileKeyboardOpen);
	const [textEditor, setTextEditor] = React.useState<Editor | null>(null);

	// Markdown-source view state. Ephemeral and per-note-open, not a preference — it's not
	// persisted, and it resets to the normal rendered view whenever the open note changes.
	// NoteEditor itself persists across notes (see the key={props.noteId} comment on
	// ChecklistProgressBar below for the same fact affecting a different piece of state), so
	// without this reset, switching from a note you'd toggled to source view straight into a
	// different note would silently carry that view over into a note you never toggled it on.
	const [isMarkdownSourceView, setIsMarkdownSourceView] = React.useState(false);
	React.useEffect(() => {
		setIsMarkdownSourceView(false);
	}, [props.noteId]);
	const handleToggleMarkdownSourceView = React.useCallback(() => {
		setIsMarkdownSourceView((current) => !current);
	}, []);

	// Close the @ mention dropdown when the media panel opens so it doesn't
	// float over the panel. Uses closeReferenceSuggestion (synchronous hide +
	// view.dom.blur) instead of editor.commands.blur (rAF-deferred, unreliable
	// on iOS Safari where the browser can undo the blur before it executes).
	React.useEffect(() => {
		if (!mediaDockOpen) return;
		if (textEditor && !textEditor.isDestroyed) closeReferenceSuggestion(textEditor);
		if (activeChecklistRowEditor && !activeChecklistRowEditor.isDestroyed) closeReferenceSuggestion(activeChecklistRowEditor);
	}, [mediaDockOpen, textEditor, activeChecklistRowEditor]);

	const focusTextEditorBody = React.useCallback((): void => {
		if (textEditor && !textEditor.isDestroyed) {
			textEditor.commands.focus('start');
			return;
		}
		const tryFocus = (remaining: number): void => {
			const editorElement = textBodyFieldRef.current?.querySelector('[contenteditable="true"]');
			if (editorElement instanceof HTMLElement) {
				editorElement.focus();
				return;
			}
			if (remaining <= 0 || typeof window === 'undefined') return;
			window.setTimeout(() => tryFocus(remaining - 1), 16);
		};
		tryFocus(5);
	}, [textEditor]);
	const [draggingParentId, setDraggingParentId] = React.useState<string | null>(null);
	// This one took three tries. An active (unchecked) row can NEVER be dropped into the
	// completed section — it's not even in the same Droppable — but @hello-pangea/dnd's
	// auto-scroll has no idea, so dragging near the bottom used to auto-scroll the
	// completed section into view for absolutely no reason, and dropping there just
	// snapped the item back and made the user lose their place. Fixing this correctly
	// took two failed attempts first: a reactive scrollTop clamp that fought the
	// library's own auto-scroll loop and oscillated like a broken metronome, then a
	// "smarter" sensor-level pointer-Y clamp that froze the drag ghost dead at the
	// boundary while your actual finger kept moving — which just feels like the app is
	// broken, not "blocked." Both got reverted. DO NOT go back and try either of those
	// again, they don't work, I already checked. The actual fix: stop trying to
	// constrain where a black-box drag library thinks the pointer is, and just remove
	// the hazard. The completed section's item list unrenders for the duration of any
	// active-item drag, so there's nothing there to scroll into or hover over. Can't
	// have a race condition with a library's internal state if the thing it would race
	// over doesn't exist.
	const [isChecklistDragActive, setIsChecklistDragActive] = React.useState(false);


	// metadata.type controls which editor body is rendered.
	const metadata = useMemo(() => props.doc.getMap<any>('metadata'), [props.doc]);
	const colorToken = useSyncExternalStore(
		(onStoreChange) => {
			// Subscribe to both stores while older local-only color selections are still
			// being migrated onto the canonical note metadata path.
			const unsubLocal = subscribeNoteColorPrefs(onStoreChange);
			const observer = (): void => onStoreChange();
			metadata.observe(observer);
			return () => { unsubLocal(); metadata.unobserve(observer); };
		},
		() => readEffectiveNoteColorToken(metadata, getUserNoteColorToken(props.noteId), hasUserNoteColorPref(props.noteId)),
		() => readEffectiveNoteColorToken(metadata, getUserNoteColorToken(props.noteId), hasUserNoteColorPref(props.noteId))
	);
	// For the banner picker: what was chosen, and whether the card is showing a default instead.
	const { file: noteBannerFile, explicit: hasChosenBanner } = useChosenNoteBanner(props.noteId, metadata);
	const bannerDefaultsOn = useDefaultNoteBannersEnabled();
	const typeValue = useMetadataString(metadata, 'type');
	const type: NoteType = typeValue === 'checklist' ? 'checklist' : 'text';
	const [textHistoryState, setTextHistoryState] = React.useState({ canUndo: false, canRedo: false });
	const updateTextHistoryState = React.useCallback((editor: Editor | null): void => {
		if (!editor) {
			setTextHistoryState((prev) => (prev.canUndo || prev.canRedo ? { canUndo: false, canRedo: false } : prev));
			return;
		}
		let canUndo = false;
		let canRedo = false;
		try {
			const canApi = editor.can() as { undo?: () => boolean; redo?: () => boolean };
			canUndo = typeof canApi.undo === 'function' ? Boolean(canApi.undo()) : false;
			canRedo = typeof canApi.redo === 'function' ? Boolean(canApi.redo()) : false;
		} catch {
			canUndo = false;
			canRedo = false;
		}
		setTextHistoryState((prev) => (prev.canUndo === canUndo && prev.canRedo === canRedo
			? prev
			: { canUndo, canRedo }));
	}, []);
	React.useEffect(() => {
		if (!textEditor) {
			updateTextHistoryState(null);
			return;
		}
		const handleHistoryChange = (): void => {
			updateTextHistoryState(textEditor);
		};
		handleHistoryChange();
		textEditor.on('transaction', handleHistoryChange);
		textEditor.on('selectionUpdate', handleHistoryChange);
		textEditor.on('focus', handleHistoryChange);
		textEditor.on('blur', handleHistoryChange);
		return () => {
			textEditor.off('transaction', handleHistoryChange);
			textEditor.off('selectionUpdate', handleHistoryChange);
			textEditor.off('focus', handleHistoryChange);
			textEditor.off('blur', handleHistoryChange);
		};
	}, [textEditor, updateTextHistoryState]);
	const updateActiveChecklistRowHistoryState = React.useCallback((editor: Editor | null): void => {
		if (!editor) {
			setActiveChecklistRowHistoryState((prev) => (prev.canUndo || prev.canRedo ? { canUndo: false, canRedo: false } : prev));
			return;
		}
		let canUndo = false;
		let canRedo = false;
		try {
			const canApi = editor.can() as { undo?: () => boolean; redo?: () => boolean };
			canUndo = typeof canApi.undo === 'function' ? Boolean(canApi.undo()) : false;
			canRedo = typeof canApi.redo === 'function' ? Boolean(canApi.redo()) : false;
		} catch {
			canUndo = false;
			canRedo = false;
		}
		setActiveChecklistRowHistoryState((prev) => (prev.canUndo === canUndo && prev.canRedo === canRedo
			? prev
			: { canUndo, canRedo }));
	}, []);
	React.useEffect(() => {
		if (!activeChecklistRowEditor) {
			updateActiveChecklistRowHistoryState(null);
			return;
		}
		const handleHistoryChange = (): void => {
			updateActiveChecklistRowHistoryState(activeChecklistRowEditor);
		};
		handleHistoryChange();
		activeChecklistRowEditor.on('transaction', handleHistoryChange);
		activeChecklistRowEditor.on('selectionUpdate', handleHistoryChange);
		activeChecklistRowEditor.on('focus', handleHistoryChange);
		activeChecklistRowEditor.on('blur', handleHistoryChange);
		return () => {
			activeChecklistRowEditor.off('transaction', handleHistoryChange);
			activeChecklistRowEditor.off('selectionUpdate', handleHistoryChange);
			activeChecklistRowEditor.off('focus', handleHistoryChange);
			activeChecklistRowEditor.off('blur', handleHistoryChange);
		};
	}, [activeChecklistRowEditor, updateActiveChecklistRowHistoryState]);
	const canRunChecklistPrimaryUndo = activeChecklistRowHistoryState.canUndo || checkboxUndoAvail;
	const canRunChecklistPrimaryRedo = activeChecklistRowHistoryState.canRedo || checkboxRedoAvail;
	const handleChecklistPrimaryUndo = (): void => {
		if (activeChecklistRowHistoryState.canUndo && activeChecklistRowEditor) {
			try {
				const chain = activeChecklistRowEditor.chain().focus() as { undo?: () => { run: () => boolean } };
				if (typeof chain.undo === 'function') {
					chain.undo().run();
				}
				return;
			} catch {
				// Ignore transient editor teardown while the dock is animating.
			}
		}
		undoCheckboxChange();
	};
	const handleChecklistPrimaryRedo = (): void => {
		if (activeChecklistRowHistoryState.canRedo && activeChecklistRowEditor) {
			try {
				const chain = activeChecklistRowEditor.chain().focus() as { redo?: () => { run: () => boolean } };
				if (typeof chain.redo === 'function') {
					chain.redo().run();
				}
				return;
			} catch {
				// Ignore transient editor teardown while the dock is animating.
			}
		}
		redoCheckboxChange();
	};
	// FAB variants for checklist — see handleTextUndoNoFocus for full rationale.
	const handleChecklistPrimaryUndoNoFocus = (): void => {
		if (activeChecklistRowHistoryState.canUndo && activeChecklistRowEditor) {
			try {
				const chain = activeChecklistRowEditor.chain() as { undo?: () => { run: () => boolean } };
				if (typeof chain.undo === 'function') { chain.undo().run(); return; }
			} catch {}
		}
		undoCheckboxChange();
	};
	const handleChecklistPrimaryRedoNoFocus = (): void => {
		if (activeChecklistRowHistoryState.canRedo && activeChecklistRowEditor) {
			try {
				const chain = activeChecklistRowEditor.chain() as { redo?: () => { run: () => boolean } };
				if (typeof chain.redo === 'function') { chain.redo().run(); return; }
			} catch {}
		}
		redoCheckboxChange();
	};
	// Mirror the draft checklist editor: only surface the mobile undo/redo affordance
	// when checklist history exists and no competing mobile overlay is open.
	// Unlike text notes, checklist row editing should keep the footer history buttons
	// available while the keyboard is open so they remain beside the media handle.
	const showMobileChecklistUndoFab = isCoarsePointer
		&& type === 'checklist'
		&& !readOnly
		&& !mediaDockOpen
		&& !isMoreMenuOpen
		&& (canRunChecklistPrimaryUndo || canRunChecklistPrimaryRedo);
	const showMobileTextUndoFab = isCoarsePointer
		&& type === 'text'
		&& !readOnly
		&& !mobileKeyboardOpen
		&& !mediaDockOpen
		&& !isMoreMenuOpen
		&& (textHistoryState.canUndo || textHistoryState.canRedo);
	const showMobileHistoryFab = showMobileChecklistUndoFab || showMobileTextUndoFab;
	// Android standalone PWAs can leave the fullscreen overlay scrolled after
	// nested modal flows (for example Add Image -> close -> reopen editor). Keep
	// the overlay pinned to the origin so the editor shell always reopens flush
	// to the top of the visible viewport.
	const resetEditorOverlayScroll = React.useCallback((): void => {
		const overlay = editorOverlayRefCb.current;
		if (!overlay) return;
		if (overlay.scrollTop === 0 && overlay.scrollLeft === 0) return;
		overlay.scrollTop = 0;
		overlay.scrollLeft = 0;
	}, []);
	React.useLayoutEffect(() => {
		if (!isCoarsePointer || typeof window === 'undefined') return;
		const overlay = editorOverlayRefCb.current;
		if (!overlay) return;
		const rafIds: number[] = [];
		// Re-assert the zero scroll position across the first few layout frames
		// because Android may restore the old offset after mount/viewport changes.
		const timeoutId = window.setTimeout(() => {
			resetEditorOverlayScroll();
		}, 120);
		const scheduleFrameReset = (): void => {
			rafIds.push(window.requestAnimationFrame(() => {
				resetEditorOverlayScroll();
			}));
		};
		const handleScroll = (): void => {
			scheduleFrameReset();
		};
		overlay.addEventListener('scroll', handleScroll, { passive: true });
		resetEditorOverlayScroll();
		scheduleFrameReset();
		scheduleFrameReset();
		return () => {
			overlay.removeEventListener('scroll', handleScroll);
			window.clearTimeout(timeoutId);
			for (const rafId of rafIds) {
				window.cancelAnimationFrame(rafId);
			}
		};
	}, [isCoarsePointer, props.hideFormattingToolbar, props.noteId, resetEditorOverlayScroll]);

	const isPinned = useSyncExternalStore(
		(onStoreChange) => subscribeNotePinPrefs(onStoreChange),
		() => resolveUserNotePinned({
			docId: props.docId,
			noteId: props.noteId,
			userId: props.authUserId,
			legacyPinned: Boolean(metadata.get('isPinned')),
		}),
		() => resolveUserNotePinned({
			docId: props.docId,
			noteId: props.noteId,
			userId: props.authUserId,
			legacyPinned: Boolean(metadata.get('isPinned')),
		})
	);
	const noteAutoScrollEnabled = useSyncExternalStore(
		(onStoreChange) => subscribeNoteAutoScrollPrefs(onStoreChange),
		() => getUserNoteAutoScrollEnabled(props.docId, props.authUserId),
		() => getUserNoteAutoScrollEnabled(props.docId, props.authUserId)
	);
	const autoScrollAppliedForRef = React.useRef<string | null>(null);
	const activeScrollCancelRef = React.useRef<(() => void) | null>(null);
	const resolvedColor = useMemo(
		() => (colorToken ? resolveThemeNoteColorModel(props.themeId).tokens[colorToken] : null),
		[colorToken, props.themeId]
	);

	const stopActiveScrollAnimation = React.useCallback((): void => {
		activeScrollCancelRef.current?.();
		activeScrollCancelRef.current = null;
	}, []);

	const scrollNoteBodyToBottom = React.useCallback((animated: boolean): boolean => {
		const container = type === 'checklist'
			? checklistScrollRef.current
			: findScrollableAncestor(textBodyFieldRef.current?.querySelector('[contenteditable="true"]') as HTMLElement | null);
		if (!container) return false;
		const targetScrollTop = type === 'checklist'
			? getChecklistAutoScrollTarget(container, completedSectionRef.current)
			: undefined;
		stopActiveScrollAnimation();
		if (animated) {
			activeScrollCancelRef.current = animateFastScrollToBottom(container, targetScrollTop);
		} else {
			container.scrollTop = typeof targetScrollTop === 'number' ? targetScrollTop : container.scrollHeight;
		}
		return true;
	}, [stopActiveScrollAnimation, type]);

	const handleToggleNoteAutoScroll = React.useCallback((): void => {
		if (noteAutoScrollEnabled) {
			setUserNoteAutoScrollEnabled(props.docId, props.authUserId, false);
			autoScrollAppliedForRef.current = null;
			stopActiveScrollAnimation();
			return;
		}
		setUserNoteAutoScrollEnabled(props.docId, props.authUserId, true);
		const scrollKey = `${props.docId}:${type}`;
		if (scrollNoteBodyToBottom(true)) {
			autoScrollAppliedForRef.current = scrollKey;
		}
	}, [noteAutoScrollEnabled, props.authUserId, props.docId, scrollNoteBodyToBottom, stopActiveScrollAnimation, type]);

	// Opened from a search result: the note opens on the first match instead of at the bottom. Counted
	// as done, so closing the find bar later doesn't suddenly send the note to the bottom either.
	const openedFromSearchRef = React.useRef(false);
	openedFromSearchRef.current = Boolean((props.findQuery ?? '').trim());
	React.useEffect(() => {
		if (!noteAutoScrollEnabled) {
			autoScrollAppliedForRef.current = null;
			stopActiveScrollAnimation();
			return;
		}
		const scrollKey = `${props.docId}:${type}`;
		if (autoScrollAppliedForRef.current === scrollKey) return;
		if (openedFromSearchRef.current) {
			autoScrollAppliedForRef.current = scrollKey;
			return;
		}
		let cancelled = false;
		const tryScroll = (remaining: number): void => {
			if (cancelled) return;
			if (scrollNoteBodyToBottom(true)) {
				autoScrollAppliedForRef.current = scrollKey;
				return;
			}
			if (remaining <= 0 || typeof window === 'undefined') return;
			window.setTimeout(() => tryScroll(remaining - 1), 24);
		};
		tryScroll(12);
		return () => {
			cancelled = true;
			stopActiveScrollAnimation();
		};
	}, [noteAutoScrollEnabled, props.docId, scrollNoteBodyToBottom, stopActiveScrollAnimation, type]);

	// ?syncDiag=1 only (it does nothing otherwise): what the editor looked like once it was up. For a
	// report of a note opened from a share with no attachments handle above the toolbar, where the
	// handle's only conditions are a touch screen and the keyboard being down.
	React.useEffect(() => {
		if (!SYNC_DIAG_ENABLED) return;
		const frame = window.requestAnimationFrame(() => {
			const sheet = mediaSheetRef.current;
			const rect = sheet?.getBoundingClientRect();
			recordSyncDiagEvent(
				`editor: shown ${props.docId} type=${type} touch=${isCoarsePointer} keyboardOpen=${mobileKeyboardOpen} attachmentsSheet=${sheet ? `top=${Math.round(rect?.top ?? 0)} h=${Math.round(rect?.height ?? 0)} of ${window.innerHeight}` : 'absent'}`
			);
		});
		// Round two of that report (2026-12-22): the sheet WAS laid out where it belongs (top 654 of
		// 744, the 28px handle peeking above the toolbar, identical to a run where it shows) and the
		// handle still wasn't on screen. So: what is actually on top at the handle's centre a little
		// later, and is anything about the sheet hiding it. Hit-testing finds the handle if it's just
		// not being painted; anything else names what's covering it.
		const describe = (element: Element | null): string => {
			if (!element) return 'nothing';
			const label = element.getAttribute('aria-label');
			const className = typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '';
			return `${element.tagName.toLowerCase()}${className ? `.${className}` : ''}${label ? `[${label}]` : ''}`;
		};
		const sample = (afterMs: number): void => {
			const sheet = mediaSheetRef.current;
			if (!sheet) {
				recordSyncDiagEvent(`editor: handle +${afterMs}ms: no attachments sheet`);
				return;
			}
			const rect = sheet.getBoundingClientRect();
			const x = Math.round(rect.left + rect.width / 2);
			const y = Math.round(rect.top + 14);
			const onTop = document.elementFromPoint(x, y);
			const style = window.getComputedStyle(sheet);
			const slot = sheet.parentElement;
			const slotRect = slot?.getBoundingClientRect();
			recordSyncDiagEvent(
				`editor: handle +${afterMs}ms at (${x},${y}) on top: ${describe(onTop)} < ${describe(onTop?.parentElement ?? null)}; sheet top=${Math.round(rect.top)} opacity=${style.opacity} visibility=${style.visibility} transform=${style.transform}; slot top=${Math.round(slotRect?.top ?? 0)} h=${Math.round(slotRect?.height ?? 0)}; visible=${document.visibilityState}`
			);
		};
		const timers = [500, 2000, 5000].map((afterMs) => window.setTimeout(() => sample(afterMs), afterMs));
		return () => {
			window.cancelAnimationFrame(frame);
			for (const timer of timers) window.clearTimeout(timer);
		};
		// Once per note, plus whenever the two flags that decide the handle change.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [props.docId, isCoarsePointer, mobileKeyboardOpen]);

	// Something was just added to the end of this note from outside the editor (a share into it,
	// useShareIntoNote) and asked for the note to open at the bottom, once, whatever the auto-scroll
	// preference says. Same scroll and same wait for the body to mount as the preference uses. The
	// request is held in a ref until it has actually scrolled, so React running this twice in a row
	// can't use it up on a body that wasn't there yet.
	const scrollToEndForDocRef = React.useRef<string | null>(null);
	React.useEffect(() => {
		if (takeNoteScrollToEnd(props.docId)) scrollToEndForDocRef.current = props.docId;
		if (scrollToEndForDocRef.current !== props.docId) return;
		let cancelled = false;
		const tryScroll = (remaining: number): void => {
			if (cancelled) return;
			if (scrollNoteBodyToBottom(true)) {
				scrollToEndForDocRef.current = null;
				return;
			}
			if (remaining <= 0 || typeof window === 'undefined') return;
			window.setTimeout(() => tryScroll(remaining - 1), 24);
		};
		tryScroll(12);
		return () => {
			cancelled = true;
		};
	}, [props.docId, scrollNoteBodyToBottom]);

	// iOS caret visibility fix: after keyboard animation settles, re-check caret visibility.
	React.useEffect(() => {
		// When the keyboard opens, `mobileKeyboardOpen` becomes true and the editor
		// shell height is clamped to `keyboard.visibleBottom`. However TipTap's
		// `selectionUpdate` / `focus` event fires BEFORE visualViewport finishes
		// animating, so the caret may still be hidden under the keyboard.
		// Schedule a second check after the iOS keyboard animation settles (~300 ms).
		if (!mobileKeyboardOpen || type !== 'text') return;
		const timer = window.setTimeout(() => {
			ensureEditorSelectionVisible(textEditor, keyboardVisibilityPaddingPx);
		}, 320);
		return () => window.clearTimeout(timer);
	}, [mobileKeyboardOpen, textEditor, type]);

	const editorColorStyle = useMemo(() => {
		if (!resolvedColor) return undefined;
		return {
			'--note-editor-surface': resolvedColor.cardBackground,
			'--note-editor-header': resolvedColor.headerBackground,
			'--note-editor-border': resolvedColor.borderColor,
			'--note-editor-text': resolvedColor.textColor,
			'--note-editor-muted': resolvedColor.mutedTextColor,
			'--note-editor-accent': resolvedColor.accentColor,
				'--note-editor-control': resolvedColor.token === 'white' ? '#000000' : resolvedColor.textColor,
				'--note-editor-control-accent': resolvedColor.token === 'white' ? '#000000' : resolvedColor.accentColor,
		} as React.CSSProperties & Record<string, string>;
	}, [resolvedColor]);
	const mediaDockThemeStyle = useMemo(() => {
		const style: React.CSSProperties & Record<string, string> = { ...(editorColorStyle ?? {}) };
		if (resolvedColor) {
			style['--color-surface'] = resolvedColor.cardBackground;
			style['--color-surface-2'] = resolvedColor.headerBackground;
			style['--color-border'] = resolvedColor.borderColor;
			style['--color-text'] = resolvedColor.textColor;
			style['--color-text-muted'] = resolvedColor.mutedTextColor;
			style['--color-accent'] = resolvedColor.token === 'white' ? '#000000' : resolvedColor.accentColor;
		}
		return Object.keys(style).length > 0 ? style : undefined;
	}, [editorColorStyle, resolvedColor]);
	const mediaSheetVisualProgress = clampMediaSheetProgress(mediaSheetProgress);
	const isMediaSheetActive = mediaSheetVisualProgress > 0.001 || isMediaSheetClosing;
	const mediaSheetStyle = useMemo(() => {
		return {
			...(mediaDockThemeStyle ?? {}),
			'--media-sheet-open-progress': mediaSheetVisualProgress.toFixed(4),
			pointerEvents: 'auto' as const,
		} as React.CSSProperties;
	}, [mediaDockThemeStyle, mediaSheetVisualProgress]);
	const editorShellStyle = useMemo(() => {
		const style: React.CSSProperties & Record<string, string> = { ...(editorColorStyle ?? {}) };
		// Mirrors mediaSheetStyle's own copy of this variable, but set here on the
		// editor shell (an ancestor of .editorBlockLayer, the background-blur layer)
		// rather than only on .mediaSheet itself — .editorBlockLayer needs to read it
		// too so the background blur tracks the sheet's drag position continuously
		// instead of snapping in once the sheet finishes opening.
		style['--media-sheet-open-progress'] = mediaSheetVisualProgress.toFixed(4);
		if (isCoarsePointer) {
			// Use the live Visual Viewport height on mobile so the fullscreen shell
			// tracks the actual visible window even when CSS dvh lags behind Android
			// standalone/PWA keyboard transitions.
			const visibleBottom = Math.max(
				0,
				Math.round((visualViewport?.height ?? window.innerHeight) + (visualViewport?.offsetTop ?? 0))
			);
			// Android standalone PWAs can leave CSS `100dvh` stuck at a keyboard-sized
			// value after nested modal flows. Drive the editor shell from the live
			// Visual Viewport instead so reopen and keyboard-dismiss both use the real
			// visible viewport height.
			if (visibleBottom > 0) {
				const visibleHeight = `calc(${visibleBottom}px - env(safe-area-inset-top, 0px))`;
				style.height = visibleHeight;
				style.maxHeight = visibleHeight;
			}
		}
		if (mobileKeyboardOpen) {
			// Only treat the editor as keyboard-driven when the focused element lives
			// inside the editor overlay. Higher-z-index modals like Add Image should not
			// toggle the editor into its keyboard-open branch.
			const active = document.activeElement;
			if (!(active instanceof HTMLElement) || !editorOverlayRefCb.current?.contains(active)) {
				return Object.keys(style).length > 0 ? style : undefined;
			}
		}
		return Object.keys(style).length > 0 ? style : undefined;
	}, [editorColorStyle, isCoarsePointer, mediaSheetVisualProgress, mobileKeyboardOpen, visualViewport]);
	const handleOpenColorPicker = React.useCallback((): void => {
		if (readOnly) return;
		dismissEditorOverlayFocus();
		setIsColorPickerOpen(true);
	}, [dismissEditorOverlayFocus, readOnly]);
	const handleSelectNoteColor = React.useCallback((token: Parameters<typeof saveUserNoteColorToken>[2]): void => {
		saveUserNoteColorToken(getDeviceId(), props.noteId, token);
		setIsColorPickerOpen(false);
	}, [props.noteId]);

	// Keyboard-close de-selection (checklist mode only):
	// If the user explicitly dismisses the mobile keyboard, clear any active
	// checklist row selection so dragging cannot bring the keyboard back.
	//
	// We scope this to:
	// - `isCoarsePointer` (mobile/tablet), because desktop has no soft keyboard
	// - `type === 'checklist'`, because text notes use a different editor surface
	React.useEffect(() => {
		const wasOpen = lastMobileKeyboardOpenRef.current;
		lastMobileKeyboardOpenRef.current = mobileKeyboardOpen;
		if (!isCoarsePointer) return;
		if (type !== 'checklist') return;
		if (!wasOpen || mobileKeyboardOpen) return;
		if (Date.now() < ignoreKeyboardCloseUntilRef.current) return;
		setFocusRowId(null);
		// Keep the active row/editor mounted so footer undo/redo can target the same
		// checklist text history after the keyboard is dismissed.
		// Only clear DOM focus so the keyboard stays closed.
		if (document.activeElement instanceof HTMLElement) {
			document.activeElement.blur();
		}
	}, [isCoarsePointer, mobileKeyboardOpen, type]);

	const titleYText = useMemo(() => props.doc.getText('title'), [props.doc]);
	const contentYText = useMemo(() => (type === 'text' ? props.doc.getText('content') : null), [props.doc, type]);
	const [richContentFragment, setRichContentFragment] = React.useState<Y.XmlFragment | null>(() => {
		if (type !== 'text') return null;
		const existing = props.doc.share.get(TEXT_NOTE_RICH_FIELD);
		return existing instanceof Y.XmlFragment ? existing : null;
	});
	const title = useYTextValue(titleYText);
	const content = useOptionalYTextValue(contentYText);
	const items = useOptionalChecklistItems(type === 'checklist' ? checklistArray : null);

	React.useEffect(() => {
		if (type !== 'text') {
			setRichContentFragment(null);
			return;
		}
		const existing = props.doc.share.get(TEXT_NOTE_RICH_FIELD);
		if (existing instanceof Y.XmlFragment) {
			setRichContentFragment((current) => (current === existing ? current : existing));
			return;
		}
		// Seed the rich fragment after mount instead of during render so Yjs writes
		// cannot cascade into NoteGrid subscriptions mid-render.
		const nextFragment = ensureTextNoteRichContent(props.doc);
		setRichContentFragment(nextFragment);
	}, [props.doc, type]);

	const checklistMapsById = useMemo(() => {
		const next = new Map<string, Y.Map<any>>();
		for (const itemMap of checklistArray.toArray()) {
			next.set(String(itemMap.get('id') ?? ''), itemMap);
		}
		return next;
	}, [checklistArray, items]);

	// URLs typed/pasted into the note are auto-detected and turned into both a
	// preview card and a real hyperlink — but only once, at close time (see
	// handleClose below), not live while typing. An earlier version of this ran
	// on every keystroke; per-keystroke was reverted in favor of a single
	// close-time pass so nothing rewrites the document's rich content — with its
	// own undo history and collaborative-editing exposure — while the note is
	// actively being edited, by this user or anyone else.
	//
	// `content` (the top-level 'text' type's rich fragment) and each checklist
	// item's own rich fragment are each converted through prosemirror-json,
	// linkified, and only written back with replaceRichFragmentFromJson when
	// something actually changed (autoLinkifyRichContentJson signals this by
	// returning the exact same object when there was nothing to do — see its
	// own comments). `autoLinkedUrls` is the persisted "never offer this URL
	// again" record shared with the preview-card side of this feature: once a
	// URL has been auto-handled, deleting the resulting preview or removing the
	// hyperlink (but leaving the bare text) stays that way, rather than
	// reappearing the next time the note is closed.
	const runCloseTimeUrlAutoLink = React.useCallback((): void => {
		if (readOnly) return;
		if (type !== 'text' && type !== 'checklist') return;
		const alreadyHandled = getAutoLinkedUrlsFromDoc(props.doc);
		const newlyHandledNormalizedUrls: string[] = [];
		let addedAnyPreview = false;

		const applyToFragment = (fragment: Y.XmlFragment, variant: 'full' | 'minimal', onChanged: () => void): void => {
			if (fragment.length === 0) return;
			let json: JSONContent;
			try {
				json = yXmlFragmentToProsemirrorJSON(fragment) as JSONContent;
			} catch {
				return; // Malformed/detached fragment — leave it alone rather than risk corrupting it.
			}
			const result = autoLinkifyRichContentJson(json, alreadyHandled);
			if (result.changed) {
				replaceRichFragmentFromJson(fragment, result.json, variant);
				onChanged();
			}
			for (const link of result.linksNeedingPreview) {
				addNotePreviewLinkToDoc(props.doc, link.url);
				newlyHandledNormalizedUrls.push(link.normalizedUrl);
				addedAnyPreview = true;
			}
		};

		if (type === 'text' && richContentFragment) {
			applyToFragment(richContentFragment, 'full', () => syncTextNotePlainText(props.doc, richContentFragment));
		} else if (type === 'checklist') {
			for (const itemMap of checklistArray.toArray()) {
				const fragment = itemMap.get(CHECKLIST_ITEM_RICH_FIELD);
				if (!(fragment instanceof Y.XmlFragment)) continue;
				applyToFragment(fragment, 'minimal', () => syncChecklistItemPlainText(itemMap, fragment));
			}
		}

		if (newlyHandledNormalizedUrls.length > 0) {
			markUrlsAsAutoLinked(props.doc, newlyHandledNormalizedUrls);
		}
		if (addedAnyPreview) {
			void syncNoteLinksForDoc({
				userId: props.authUserId,
				docId: props.docId,
				links: extractNoteLinksFromDoc(props.doc),
			});
		}
	}, [checklistArray, props.authUserId, props.doc, props.docId, readOnly, richContentFragment, type]);

	// "Clean up" in the Links tab: removing a hyperlink from a note's content —
	// deleting the linked text, or just stripping its link formatting — was
	// never taught to remove the resulting preview card. That's deliberate (see
	// runCloseTimeUrlAutoLink above): a user might want to keep a preview after
	// unlinking the inline reference, or vice versa, so nothing does this
	// automatically. This is the explicit, opt-in version — it removes exactly
	// the preview cards whose link no longer exists ANYWHERE in the note's
	// current content, and nothing else.
	const handleCleanUpUrlPreviews = React.useCallback((): void => {
		if (readOnly) return;
		const linkedUrls = new Set<string>();
		if (type === 'text' && richContentFragment && richContentFragment.length > 0) {
			try {
				const json = yXmlFragmentToProsemirrorJSON(richContentFragment) as JSONContent;
				for (const url of collectLinkedUrlsFromRichContentJson(json)) linkedUrls.add(url);
			} catch {
				// Malformed/detached fragment — treat as contributing no links rather
				// than throwing away every preview because of one broken item.
			}
		} else if (type === 'checklist') {
			for (const itemMap of checklistArray.toArray()) {
				const fragment = itemMap.get(CHECKLIST_ITEM_RICH_FIELD);
				if (!(fragment instanceof Y.XmlFragment) || fragment.length === 0) continue;
				try {
					const json = yXmlFragmentToProsemirrorJSON(fragment) as JSONContent;
					for (const url of collectLinkedUrlsFromRichContentJson(json)) linkedUrls.add(url);
				} catch {
					// Same reasoning as above.
				}
			}
		}

		// findCleanableOrphanedPreviews excludes previews added by hand via
		// "+ URL Preview" — see its own comment in noteLinks.ts for why that's
		// safe to rely on.
		const orphaned = findCleanableOrphanedPreviews(
			extractNoteLinksFromDoc(props.doc),
			linkedUrls,
			getAutoLinkedUrlsFromDoc(props.doc)
		);
		if (orphaned.length === 0) {
			props.onShowBriefDialog?.(t('links.cleanupNoneFound'));
			return;
		}
		for (const link of orphaned) removeNotePreviewLinkFromDoc(props.doc, link.normalizedUrl);
		forgetAutoLinkedUrls(props.doc, orphaned.map((link) => link.normalizedUrl));
		void syncNoteLinksForDoc({
			userId: props.authUserId,
			docId: props.docId,
			links: extractNoteLinksFromDoc(props.doc),
		});
		props.onShowBriefDialog?.(
			orphaned.length === 1 ? t('links.cleanupRemovedSingular') : t('links.cleanupRemovedPlural').replace('{count}', String(orphaned.length))
		);
	}, [checklistArray, props.authUserId, props.doc, props.docId, readOnly, richContentFragment, t, type]);
	handleCleanUpUrlPreviewsRef.current = handleCleanUpUrlPreviews;

	// ── Checkbox completion animation ──────────────────────────────────────────
	// Purely visual: toggleChecklistCompleted below still writes the real
	// completed flag into Yjs immediately, exactly as before, so sync/undo-redo
	// are unaffected. While an id is in this map, activeItems/completedItems/
	// completedRows below keep classifying it by its PREVIOUS section instead of
	// its new completed value, so it stays visually in place long enough to play
	// a strikethrough sweep + pulse (CSS, driven by the checklistItemCompleting/
	// Uncompleting classes below) before it actually relocates. A second
	// useChecklistFlip instance, keyed on this map instead of `normalizedItems`,
	// then animates that relocation smoothly once the hold is released — reusing
	// the same FLIP mechanism the indent/un-indent drag already relies on, just
	// triggered by a different signal.
	const [animatingCompletionById, setAnimatingCompletionById] = React.useState<Map<string, 'completing' | 'uncompleting'>>(new Map());
	const completionAnimationTimersRef = React.useRef<Map<string, number>>(new Map());
	// An unchecked item's completedAt is nulled out the instant it toggles
	// (toggleChecklistItemCompleted), same tick as it starts being held in its
	// old (completed) section for the animation window below. Without this,
	// the recency sort sees a hole where its timestamp used to be and treats
	// it as the OLDEST item in the section (missing completedAt sorts last),
	// so it visibly jumped to the bottom of the completed list for the
	// duration of the hold, then vanished into the active list once the hold
	// ended — reads as "drops to the bottom, then jumps up." This captures
	// the item's real completedAt right before the toggle clears it, keyed by
	// id, so the sort can keep using it — and therefore keep the item exactly
	// where it already was — for as long as it's being held in place.
	const heldCompletedAtByIdRef = React.useRef<Map<string, number | null>>(new Map());
	const { capturePositions: captureCompletionFlipPositions } = useChecklistFlip(rowContainersRef, animatingCompletionById);
	const prefersReducedMotionRef = React.useRef(
		typeof window !== 'undefined' && typeof window.matchMedia === 'function'
			? window.matchMedia('(prefers-reduced-motion: reduce)').matches
			: false
	);
	// Strikethrough sweep and the glow pulse play concurrently (see the matching
	// CSS in Editors.module.css) — total time an item is held in its old section
	// before relocating. Matches the strikethrough's own 300ms transition, the
	// longer of the two effects; used to be 560ms back when the pulse waited
	// for the sweep to finish before starting, which made the row feel slow to
	// actually move.
	const CHECKLIST_COMPLETION_ANIMATION_MS = prefersReducedMotionRef.current ? 0 : 300;

	React.useEffect(() => {
		// Clear any pending completion-animation timers on unmount so they don't
		// fire setState after the component is gone.
		const timers = completionAnimationTimersRef.current;
		return () => {
			for (const timer of timers.values()) window.clearTimeout(timer);
			timers.clear();
		};
	}, []);

	const normalizedItems = useMemo(() => normalizeChecklistHierarchy(items), [items]);
	// While an id is in animatingCompletionById, keep classifying it by its
	// PREVIOUS section instead of its new completed value, so it stays visually
	// in place long enough to play a strikethrough sweep + pulse before it
	// actually relocates. See the animatingCompletionById state declaration
	// below (near captureCompletionFlipPositions) for the full explanation.
	const activeItems = useMemo(() => normalizedItems.filter((row) => {
		const animating = animatingCompletionById.get(row.id);
		if (animating === 'completing') return true;
		if (animating === 'uncompleting') return false;
		return !row.completed;
	}), [normalizedItems, animatingCompletionById]);
	const completedItems = useMemo(() => {
		const filtered = normalizedItems
			.filter((row) => {
				const animating = animatingCompletionById.get(row.id);
				if (animating === 'completing') return false;
				if (animating === 'uncompleting') return true;
				return row.completed;
			})
			.map((row) => {
				// See heldCompletedAtByIdRef's declaration above — restore the
				// pre-toggle timestamp for sorting purposes while this row is being
				// held in place.
				if (animatingCompletionById.get(row.id) !== 'uncompleting') return row;
				const held = heldCompletedAtByIdRef.current.get(row.id);
				return held === undefined ? row : { ...row, completedAt: held };
			});
		return sortCompletedChecklistItemsByRecency(filtered, normalizedItems);
	}, [normalizedItems, animatingCompletionById]);

	// ── Find in note: opened from a global search result ─────────────────────────────────────────
	// Every match is marked (title, body or checklist rows), the note opens scrolled to the first, and
	// the find bar steps through them. The marks are drawn over the text, never saved into it.
	// See noteFind/ and core/noteFind.ts.
	const findQuery = (props.findQuery ?? '').trim();
	const [bodyFindCount, setBodyFindCount] = React.useState<number | null>(null);
	React.useEffect(() => {
		setBodyFindCount(null);
	}, [findQuery, props.noteId]);
	const findSegments = React.useMemo<FindSegment[]>(() => {
		if (!findQuery) return [];
		const segments: FindSegment[] = [{ key: FIND_TITLE_KEY, count: findTextMatches(title, findQuery).length }];
		if (type === 'checklist') {
			// Reading order: the open items, then the completed ones (opened below if they hold a match).
			for (const item of [...activeItems, ...completedItems]) {
				segments.push({ key: `item:${item.id}`, count: findTextMatches(item.text, findQuery).length });
			}
		} else {
			segments.push({ key: 'body', count: bodyFindCount ?? 0 });
		}
		return segments;
	}, [activeItems, bodyFindCount, completedItems, findQuery, title, type]);
	const editorSectionRef = React.useRef<HTMLElement | null>(null);
	const findFallbackElement = React.useCallback((key: string): HTMLElement | null => (
		key.startsWith('item:') ? rowContainersRef.current.get(key.slice('item:'.length)) ?? null : null
	), []);
	const noteFind = useNoteFind({
		query: findQuery,
		segments: findSegments,
		countsReady: type === 'checklist' || bodyFindCount !== null,
		containerRef: editorSectionRef,
		fallbackElement: findFallbackElement,
	});

	// A match among the completed items: open that list for this visit. Only the local state, not
	// onShowCompletedChange, so this device's saved choice is untouched.
	const completedHoldsFindMatch = type === 'checklist' && Boolean(findQuery)
		&& completedItems.some((item) => findTextMatches(item.text, findQuery).length > 0);
	React.useEffect(() => {
		if (completedHoldsFindMatch) setShowCompleted(true);
	}, [completedHoldsFindMatch]);

	// A match inside a collapsed section: open that section for this visit (never saved). Again once
	// the body has reported its count, which is when the shared copy of the note has loaded.
	React.useEffect(() => {
		if (!findQuery || type === 'checklist' || !textEditor || textEditor.isDestroyed) return;
		const doc = textEditor.state.doc;
		const matchedBlocks = new Set(collectDocFindMatches(doc, findQuery).map((match) => match.blockIndex));
		if (matchedBlocks.size === 0) return;
		const blocks: import('@tiptap/pm/model').Node[] = [];
		doc.forEach((block) => { blocks.push(block); });
		const toOpen = collapsedHeadingsHidingMatches(blocks, (index) => matchedBlocks.has(index), (collapseId) => getSavedRichHeadingCollapsed(props.noteId, collapseId));
		if (toOpen.length > 0) openRichHeadingsForVisit(props.noteId, toOpen);
	}, [bodyFindCount, findQuery, props.noteId, textEditor, type]);
	// The visit is over when the note closes (or another opens in its place).
	React.useEffect(() => {
		const noteId = props.noteId;
		return () => closeRichHeadingsOpenedForVisit(noteId);
	}, [props.noteId]);
	// buildChecklistCompletedRows decides inclusion (and ghost-parent rows) purely
	// off item.completed, so it needs the same section-membership override as
	// activeItems/completedItems above to avoid an item appearing in both
	// sections during its animation window. Feed it an override array for that
	// decision, then swap each resulting row's item back to the real (raw) item —
	// the actual strikethrough styling reads the real completed value directly,
	// so the CSS transition always animates toward the true end state regardless
	// of which section the item is being held in.
	const completedRows = useMemo(() => {
		if (animatingCompletionById.size === 0) return buildChecklistCompletedRows(normalizedItems);
		const sectionOverrideItems = normalizedItems.map((row) => {
			const animating = animatingCompletionById.get(row.id);
			if (animating === 'completing') return { ...row, completed: false };
			if (animating === 'uncompleting') {
				// Same completedAt restore as completedItems above — this array
				// feeds buildChecklistCompletedRows's own internal recency sort, so
				// it needs the same fix or the row still jumps around within the
				// held section even though its section membership is now correct.
				const held = heldCompletedAtByIdRef.current.get(row.id);
				return { ...row, completed: true, completedAt: held === undefined ? row.completedAt : held };
			}
			return row;
		});
		const rawById = new Map(normalizedItems.map((row) => [row.id, row] as const));
		return buildChecklistCompletedRows(sectionOverrideItems).map((row) => ({
			...row,
			item: rawById.get(row.item.id) ?? row.item,
		}));
	}, [normalizedItems, animatingCompletionById]);
	const visibleChecklistRowIds = useMemo(
		() => [
			...activeItems.map((item) => item.id),
			...(showCompleted ? completedRows.flatMap(({ kind, item }) => kind === 'ghost' ? [] : [item.id]) : []),
		],
		[activeItems, completedRows, showCompleted]
	);
	const firstActiveItemId = activeItems[0]?.id ?? null;
	const checklistAddItemLabel = t('editors.addItem');
	const checklistItemPlaceholder = t('editors.checklistItemPlaceholder');
	const checklistRemoveLabel = t('editors.remove');
	const checklistMoveToTopLabel = t('editors.moveToTop');
	const checklistMoveToBottomLabel = t('editors.moveToBottom');
	const checklistAcceptSuggestionLabel = t('editors.acceptAutocompleteSuggestion');
	const activeChecklistRowItem = useMemo(
		() => normalizedItems.find((item) => item.id === activeChecklistRowId) ?? null,
		[activeChecklistRowId, normalizedItems]
	);
	React.useEffect(() => {
		if (type !== 'checklist') {
			setActiveChecklistAutocompleteText('');
			return;
		}
		if (!activeChecklistRowId) {
			setActiveChecklistAutocompleteText('');
			return;
		}
		setActiveChecklistAutocompleteText(activeChecklistRowItem?.text ?? '');
	}, [activeChecklistRowId, activeChecklistRowItem?.text, type]);
	// Suggestions must only ever appear because the user typed something this focus
	// session — never merely from placing the caret in a row that already happens to
	// be a prefix of another item. Reset on its own effect keyed only on the row id
	// (not on item text, which gets a new value on every keystroke and would otherwise
	// immediately re-flip this back to false right after typing sets it true).
	const [hasTypedInActiveChecklistRow, setHasTypedInActiveChecklistRow] = React.useState(false);
	React.useEffect(() => {
		setHasTypedInActiveChecklistRow(false);
	}, [activeChecklistRowId]);

	// Typed "Milk" and moved on? Then the ticked-off "Milk"s in the history go (see
	// checklistDuplicates.ts, and why it isn't the auto-merge that was removed). "Moved on" covers
	// Enter (the new row below becomes active), tapping another row, Done and closing the note,
	// and deliberately not accepting a suggestion: "Milk" accepted and then typed on into "Milk
	// chocolate" shouldn't have cleared anything. Only rows somebody typed in count, so just
	// tapping through a list changes nothing.
	const typedChecklistRowIdsRef = React.useRef(new Set<string>());
	const settleTypedChecklistRow = React.useCallback((array: Y.Array<Y.Map<any>>, rowId: string): void => {
		const typed = typedChecklistRowIdsRef.current;
		if (!typed.has(rowId)) return;
		typed.delete(rowId);
		if (!readOnly) removeCompletedDuplicates(array, rowId);
	}, [readOnly]);
	const previousActiveChecklistRowIdRef = React.useRef<string | null>(null);
	React.useEffect(() => {
		const previous = previousActiveChecklistRowIdRef.current;
		previousActiveChecklistRowIdRef.current = activeChecklistRowId;
		if (previous && previous !== activeChecklistRowId) settleTypedChecklistRow(checklistArray, previous);
	}, [activeChecklistRowId, checklistArray, settleTypedChecklistRow]);
	// Closing the note, or switching to another one (this editor is reused), is moving on too.
	React.useEffect(() => {
		const typed = typedChecklistRowIdsRef.current;
		return () => {
			for (const rowId of [...typed]) settleTypedChecklistRow(checklistArray, rowId);
			typed.clear();
		};
	}, [checklistArray, settleTypedChecklistRow]);
	const activeChecklistAutocompleteSuggestion = useMemo(
		() => type === 'checklist' && hasTypedInActiveChecklistRow
			? getChecklistAutocompleteSuggestion(normalizedItems, activeChecklistRowId, activeChecklistAutocompleteText)
			: null,
		[activeChecklistAutocompleteText, activeChecklistRowId, hasTypedInActiveChecklistRow, normalizedItems, type]
	);
	const activeChecklistAutocompleteSuffix = useMemo(() => {
		if (!activeChecklistAutocompleteSuggestion) return '';
		const typed = String(activeChecklistAutocompleteText ?? '');
		if (!typed) return '';
		return activeChecklistAutocompleteSuggestion.toLowerCase().startsWith(typed.toLowerCase())
			? activeChecklistAutocompleteSuggestion.slice(typed.length)
			: '';
	}, [activeChecklistAutocompleteSuggestion, activeChecklistAutocompleteText]);
	const activeChecklistCountItem = useMemo(
		() => activeChecklistRowItem && isChecklistCountItem(activeChecklistRowItem) ? activeChecklistRowItem : null,
		[activeChecklistRowItem]
	);

	// FLIP animation helper for checklist indent/un-indent (horizontal snap):
	// When we indent/unindent we mutate the *flat* list (parentId changes + regrouping),
	// which can visually look like items “teleport” to a new place.
	//
	// The hook gives us a `capturePositions()` callback: call it immediately BEFORE we
	// apply the hierarchy mutation so the next render can animate items from their
	// previous rects to their new rects.
	const { capturePositions: captureFlipPositions } = useChecklistFlip(rowContainersRef, normalizedItems);
	const captureFlipPositionsRef = React.useRef(captureFlipPositions);
	captureFlipPositionsRef.current = captureFlipPositions;

	React.useEffect(() => {
		if (type !== 'checklist') return;
		// Mobile keyboard-hidden branch:
		// When the keyboard is closed, allow "no active row" as a stable state.
		// (See the keyboard-close de-selection effect above.)
		if (isCoarsePointer && !mobileKeyboardOpen) return;
		// When opened from an inbox mention, the mention-activation effect handles which
		// row becomes active. Suppress desktop auto-activation so we don't race against it
		// and land on the wrong row before the scroll can fire.
		if (props.scrollToMentionNodeId) return;
		if (!allowAutomaticChecklistRowFocusRef.current) return;
		if (activeChecklistRowId && normalizedItems.some((item) => item.id === activeChecklistRowId)) return;
		if (suppressAutoActivateAfterDeleteRef.current) return;
		setActiveChecklistRowId(normalizedItems[0]?.id ?? null);
	}, [activeChecklistRowId, isCoarsePointer, mobileKeyboardOpen, normalizedItems, props.scrollToMentionNodeId, type]);

	// Horizontal snap handler — bypass the drag library entirely for indent/unindent:
	// We detect a deliberate horizontal gesture (see `dndSensors.ts`) and then perform
	// the hierarchy mutation directly. This keeps the vertical drag library focused on
	// reorder only, and prevents the “drag started then got cancelled” flicker.
	//
	// We store current values in refs so the handler stays registered once, but still
	// reads fresh `normalizedItems` and `replaceChecklistItems` on every invocation.
	const normalizedItemsRef = React.useRef<readonly ChecklistItem[]>(normalizedItems);
	normalizedItemsRef.current = normalizedItems;
	const replaceChecklistItemsRef = React.useRef<((next: readonly ChecklistItem[]) => void) | null>(null);

	React.useEffect(() => {
		if (type !== 'checklist') return;
		return registerHorizontalSnapHandler((draggableId, direction) => {
			// Capture pre-mutation layout for FLIP before we change parentId/grouping.
			captureFlipPositionsRef.current();
			const currentItems = normalizedItemsRef.current;
			const currentActive = currentItems.filter((item) => !item.completed);
			const sourceIndex = currentActive.findIndex((item) => item.id === draggableId);
			if (sourceIndex === -1) return;
			const nextItems = applyChecklistDragToItems({
				items: currentItems,
				sourceIndex,
				destinationIndex: sourceIndex,
				axis: 'horizontal',
				horizontalDirection: direction,
			});
			replaceChecklistItemsRef.current?.(nextItems);
		});
	}, [type]);

	const addChecklistItem = React.useCallback(
		(index?: number, seed?: { text?: string; parentId?: string | null; countValue?: number | null; richContent?: ReturnType<typeof createRichTextDocFromPlainText> }): void => {
			if (type !== 'checklist') return;
			suppressAutoActivateAfterDeleteRef.current = false;
			prepareChecklistRowFocusHandoff();
			const nextId =
				typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
					? crypto.randomUUID()
					: String(Date.now());
			const insertIndex = typeof index === 'number' ? Math.max(0, Math.min(items.length, index + 1)) : items.length;

			const doc = (checklistArray as any).doc as Y.Doc | null | undefined;
			const apply = (): void => {
				const map = new Y.Map<any>();
				map.set('id', nextId);
				map.set('text', seed?.text ?? '');
				map.set('completed', false);
				map.set('parentId', seed?.parentId ?? null);
				map.set('countValue', normalizeChecklistCountValue(seed?.countValue));
				checklistArray.insert(insertIndex, [map]);
				if (seed?.richContent) {
					const fragment = ensureChecklistItemRichContent(map);
					replaceRichFragmentFromJson(fragment, seed.richContent, 'minimal');
				}
			};

			if (doc) doc.transact(apply);
			else apply();
			setActiveChecklistRowId(nextId);
			setFocusRowId(nextId);
		},
		[checklistArray, items.length, prepareChecklistRowFocusHandoff, type]
	);

	const replaceChecklistItems = React.useCallback(
		(nextItems: readonly ChecklistItem[]): void => {
			const doc = (checklistArray as any).doc as Y.Doc | null | undefined;
			const apply = (): void => {
				const currentMaps = checklistArray.toArray();
				const richSnapshots = snapshotChecklistRichContent(checklistArray);

				// Reorder in place by rewriting the existing slot maps instead of deleting and
				// recreating the full Y.Array. That keeps each slot attached to the document,
				// avoids detached-fragment warnings from y-prosemirror, and prevents the full
				// TipTap remount storm that was making checklist drag feel sluggish.
				if (currentMaps.length === nextItems.length) {
					for (let index = 0; index < nextItems.length; index += 1) {
						const entry = nextItems[index];
						const map = currentMaps[index];
						const nextParentId = typeof entry.parentId === 'string' && entry.parentId.trim().length > 0
							? entry.parentId.trim()
							: null;
						const currentParentId = typeof map.get('parentId') === 'string' && String(map.get('parentId')).trim().length > 0
							? String(map.get('parentId')).trim()
							: null;
						const currentId = String(map.get('id') ?? '');
						const currentText = String(map.get('text') ?? '');
						const currentCompleted = Boolean(map.get('completed'));
						const currentCountValue = normalizeChecklistCountValue(map.get('countValue'));
						const nextCountValue = normalizeChecklistCountValue(entry.countValue);
						const currentCompletedAt = Number.isFinite(Number(map.get('completedAt'))) ? Number(map.get('completedAt')) : null;
						const nextCompletedAt = Number.isFinite(Number(entry.completedAt)) ? Number(entry.completedAt) : null;

						if (
							currentId === entry.id &&
							currentText === entry.text &&
							currentCompleted === entry.completed &&
							currentParentId === nextParentId &&
							currentCountValue === nextCountValue &&
							currentCompletedAt === nextCompletedAt
						) {
							continue;
						}

						map.set('id', entry.id);
						map.set('text', entry.text);
						map.set('completed', entry.completed);
						map.set('parentId', nextParentId);
						map.set('countValue', nextCountValue);
						map.set('completedAt', nextCompletedAt);

						const fragment = ensureChecklistItemRichContent(map);
						replaceRichFragmentFromJson(
							fragment,
							richSnapshots.get(entry.id) ?? createRichTextDocFromPlainText(entry.text),
							'minimal'
						);
					}
					return;
				}

				// Fallback for any future call sites that genuinely change list length.
				checklistArray.delete(0, checklistArray.length);
				const maps = nextItems.map((entry) => {
					const map = new Y.Map<any>();
					map.set('id', entry.id);
					map.set('text', entry.text);
					map.set('completed', entry.completed);
					map.set('parentId', entry.parentId);
					map.set('countValue', normalizeChecklistCountValue(entry.countValue));
					map.set('completedAt', Number.isFinite(Number(entry.completedAt)) ? Number(entry.completedAt) : null);
					return map;
				});
				checklistArray.insert(0, maps);
				for (let index = 0; index < maps.length; index += 1) {
					const entry = nextItems[index];
					const fragment = ensureChecklistItemRichContent(maps[index]);
					replaceRichFragmentFromJson(
						fragment,
						richSnapshots.get(entry.id) ?? createRichTextDocFromPlainText(entry.text),
						'minimal'
					);
				}
			};

			if (doc) doc.transact(apply);
			else apply();
		},
		[checklistArray]
	);

	// Now that replaceChecklistItems is defined, keep the ref current.
	replaceChecklistItemsRef.current = replaceChecklistItems;

	const pushChecklistUndoSnapshot = React.useCallback((snapshot: readonly ChecklistItem[]): void => {
		checkboxUndoStack.current = [...checkboxUndoStack.current.slice(-39), snapshot as ChecklistItem[]];
		checkboxRedoStack.current = [];
		setCheckboxUndoAvail(true);
		setCheckboxRedoAvail(false);
	}, []);

	// Holds the ids the completion animation should apply to for its
	// CHECKLIST_COMPLETION_ANIMATION_MS window, then releases them so
	// activeItems/completedItems/completedRows reclassify and the second
	// useChecklistFlip instance animates the resulting move. Cancels/restarts
	// cleanly for an id that's re-toggled before its previous animation finished.
	const beginCompletionAnimation = React.useCallback((diff: readonly { id: string; direction: 'completing' | 'uncompleting'; previousCompletedAt?: number | null }[]): void => {
		if (diff.length === 0) return;
		setAnimatingCompletionById((prevMap) => {
			const nextMap = new Map(prevMap);
			for (const entry of diff) nextMap.set(entry.id, entry.direction);
			return nextMap;
		});
		for (const entry of diff) {
			if (entry.direction === 'uncompleting') heldCompletedAtByIdRef.current.set(entry.id, entry.previousCompletedAt ?? null);
		}
		const ids = diff.map((entry) => entry.id);
		for (const id of ids) {
			const existingTimer = completionAnimationTimersRef.current.get(id);
			if (existingTimer !== undefined) window.clearTimeout(existingTimer);
		}
		const timer = window.setTimeout(() => {
			captureCompletionFlipPositions();
			setAnimatingCompletionById((prevMap) => {
				const nextMap = new Map(prevMap);
				for (const id of ids) nextMap.delete(id);
				return nextMap;
			});
			for (const id of ids) {
				completionAnimationTimersRef.current.delete(id);
				heldCompletedAtByIdRef.current.delete(id);
			}
		}, CHECKLIST_COMPLETION_ANIMATION_MS);
		for (const id of ids) completionAnimationTimersRef.current.set(id, timer);
	}, [captureCompletionFlipPositions, CHECKLIST_COMPLETION_ANIMATION_MS]);

	const toggleChecklistCompleted = React.useCallback(
		(id: string, checked: boolean): void => {
			if (type !== 'checklist') return;
			prepareChecklistRowFocusHandoff();
			const snapshot = normalizedItems;
			pushChecklistUndoSnapshot(snapshot);
			const next = toggleChecklistItemCompleted(normalizedItems, id, checked);
			replaceChecklistItems(next);
			// Diff, not just the single toggled id: toggling a parent cascades to its
			// children (and unchecking a child can reopen a completed parent), so
			// every row whose completed flag actually changed should get the same
			// hold-and-animate treatment.
			const prevRowById = new Map(snapshot.map((row) => [row.id, row] as const));
			const completionDiff = next
				.filter((row) => prevRowById.get(row.id)?.completed !== row.completed)
				.map((row) => ({
					id: row.id,
					direction: (row.completed ? 'completing' : 'uncompleting') as 'completing' | 'uncompleting',
					previousCompletedAt: prevRowById.get(row.id)?.completedAt ?? null,
				}));
			if (completionDiff.length > 0) beginCompletionAnimation(completionDiff);
		},
		[beginCompletionAnimation, normalizedItems, prepareChecklistRowFocusHandoff, pushChecklistUndoSnapshot, replaceChecklistItems, type]
	);

	// "Skip this item" shortcut (swipe on mobile, hover arrows on desktop) —
	// instantly send an item to the very top or bottom of the active list
	// instead of dragging it there by hand. Reuses the same
	// captureFlipPositions instance already wired up for indent/unindent
	// (line ~2360) rather than a second hook instance, since both are just
	// "snapshot positions right before a hierarchy-array mutation, animate
	// the settle" — no reason to duplicate that plumbing. Unlike drag
	// reordering (which never pushes undo), this pushes one: a swipe is far
	// easier to fire by accident than a deliberate drag-and-drop.
	const handleMoveChecklistItemToEdge = React.useCallback(
		(id: string, edge: 'top' | 'bottom'): void => {
			if (type !== 'checklist') return;
			const snapshot = normalizedItems;
			const next = moveChecklistItemToEdge(snapshot, id, edge);
			// normalizeChecklistHierarchy (called inside moveChecklistItemToEdge)
			// always clones, so a reference check against `snapshot` would never
			// catch the "already at that edge" no-op — compare the actual id order
			// instead, so a no-op swipe/click doesn't push a pointless undo entry.
			const orderUnchanged = next.length === snapshot.length && next.every((item, index) => item.id === snapshot[index]?.id);
			if (orderUnchanged) return;
			pushChecklistUndoSnapshot(snapshot);
			captureFlipPositions();
			replaceChecklistItems(next);
		},
		[captureFlipPositions, normalizedItems, pushChecklistUndoSnapshot, replaceChecklistItems, type]
	);

	const undoCheckboxChange = React.useCallback((): void => {
		if (checkboxUndoStack.current.length === 0) return;
		prepareChecklistRowFocusHandoff();
		const snapshot = checkboxUndoStack.current[checkboxUndoStack.current.length - 1];
		checkboxUndoStack.current = checkboxUndoStack.current.slice(0, -1);
		checkboxRedoStack.current = [...checkboxRedoStack.current, normalizedItems];
		setCheckboxUndoAvail(checkboxUndoStack.current.length > 0);
		setCheckboxRedoAvail(true);
		replaceChecklistItems(snapshot);
	}, [normalizedItems, prepareChecklistRowFocusHandoff, replaceChecklistItems]);

	const redoCheckboxChange = React.useCallback((): void => {
		if (checkboxRedoStack.current.length === 0) return;
		prepareChecklistRowFocusHandoff();
		const snapshot = checkboxRedoStack.current[checkboxRedoStack.current.length - 1];
		checkboxRedoStack.current = checkboxRedoStack.current.slice(0, -1);
		checkboxUndoStack.current = [...checkboxUndoStack.current, normalizedItems];
		setCheckboxUndoAvail(true);
		setCheckboxRedoAvail(checkboxRedoStack.current.length > 0);
		replaceChecklistItems(snapshot);
	}, [normalizedItems, prepareChecklistRowFocusHandoff, replaceChecklistItems]);

	const handleTextUndo = React.useCallback((): void => {
		if (!textEditor) return;
		try {
			const chain = textEditor.chain().focus() as { undo?: () => { run: () => boolean } };
			if (typeof chain.undo === 'function') {
				chain.undo().run();
			}
		} catch {
			// Ignore transient editor teardown while the sheet animates.
		}
	}, [textEditor]);

	const handleTextRedo = React.useCallback((): void => {
		if (!textEditor) return;
		try {
			const chain = textEditor.chain().focus() as { redo?: () => { run: () => boolean } };
			if (typeof chain.redo === 'function') {
				chain.redo().run();
			}
		} catch {
			// Ignore transient editor teardown while the sheet animates.
		}
	}, [textEditor]);

	// FAB variants — identical to the handlers above but WITHOUT .focus().
	// The toolbar undo/redo (inside the keyboard) needs .focus() to keep the cursor
	// visible. The bottom-left FAB is only shown when mobileKeyboardOpen is false;
	// calling .focus() there would re-open the software keyboard, which is unwanted.
	// Do NOT merge these with the focus variants — they serve different contexts.
	const handleTextUndoNoFocus = React.useCallback((): void => {
		if (!textEditor) return;
		try {
			const chain = textEditor.chain() as { undo?: () => { run: () => boolean } };
			if (typeof chain.undo === 'function') chain.undo().run();
		} catch {}
	}, [textEditor]);

	const handleTextRedoNoFocus = React.useCallback((): void => {
		if (!textEditor) return;
		try {
			const chain = textEditor.chain() as { redo?: () => { run: () => boolean } };
			if (typeof chain.redo === 'function') chain.redo().run();
		} catch {}
	}, [textEditor]);

	const checkAllChecklistItems = React.useCallback((): void => {
		if (type !== 'checklist' || readOnly || normalizedItems.length === 0) return;
		replaceChecklistItems(normalizedItems.map((item) => (item.completed ? item : { ...item, completed: true })));
	}, [normalizedItems, readOnly, replaceChecklistItems, type]);

	const uncheckAllChecklistItems = React.useCallback((): void => {
		if (type !== 'checklist' || readOnly || normalizedItems.length === 0) return;
		replaceChecklistItems(normalizedItems.map((item) => (!item.completed ? item : { ...item, completed: false })));
	}, [normalizedItems, readOnly, replaceChecklistItems, type]);

	const removeCompletedItems = React.useCallback((): void => {
		if (type !== 'checklist' || readOnly) return;
		removeCompletedChecklistItems(props.doc);
	}, [props.doc, readOnly, type]);

	// Keyboard undo/redo for checkbox toggles (Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z)
	React.useEffect(() => {
		if (type !== 'checklist' || readOnly) return;
		const onKey = (e: KeyboardEvent): void => {
			const meta = e.ctrlKey || e.metaKey;
			if (!meta) return;
			if (e.key === 'z' || e.key === 'Z') {
				if (e.shiftKey) {
					if (checkboxRedoStack.current.length === 0) return;
					e.preventDefault();
					redoCheckboxChange();
				} else {
					if (checkboxUndoStack.current.length === 0) return;
					// Only intercept when focus is NOT inside a TipTap contenteditable
					// so the editor's own Ctrl+Z still works on typed text.
					const active = document.activeElement;
					const inEditor = active instanceof HTMLElement && active.isContentEditable;
					if (inEditor) return;
					e.preventDefault();
					undoCheckboxChange();
				}
			} else if (e.key === 'y' || e.key === 'Y') {
				if (!e.shiftKey && checkboxRedoStack.current.length > 0) {
					const active = document.activeElement;
					const inEditor = active instanceof HTMLElement && active.isContentEditable;
					if (inEditor) return;
					e.preventDefault();
					redoCheckboxChange();
				}
			}
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, [readOnly, redoCheckboxChange, type, undoCheckboxChange]);

	// One line on open, so "did my code load" never again costs a round of testing.
	React.useEffect(() => {
		if (type !== 'checklist') return;
		debugLog('note-checklist-opened', {
			buildTag: typeof __BUILD_TAG__ === 'string' ? __BUILD_TAG__ : 'unknown',
			devBuild: typeof __IS_DEV_BUILD__ === 'boolean' ? __IS_DEV_BUILD__ : null,
			activeCount: activeItems.length,
			completedCount: completedItems.length,
			coarsePointer: isCoarsePointer,
			quickDeleteVisible,
		});
	// Mount-only marker, not a state tracker.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [type]);

	const removeChecklistItem = React.useCallback(
		(id: string, options?: { clearSelection?: boolean }): void => {
			if (type !== 'checklist') return;
			const index = normalizedItems.findIndex((row) => row.id === id);
			if (index < 0) return;
			const wasActive = activeChecklistRowId === id;
			const previousId = index > 0 ? normalizedItems[index - 1]?.id ?? null : null;
			const nextId = normalizedItems[index + 1]?.id ?? null;
			// Where the cursor goes next has to come from the same SECTION the deleted row lived
			// in. It used to be whichever row sat next in the Y.Array, and storage order is not
			// display order: "add item" appends to the very END of the array while the new row
			// displays as the last ACTIVE row, so its stored neighbour is the last COMPLETED
			// item. Deleting it threw the cursor and the keyboard down into the completed
			// section. Measured on-device 2026-10-06 rather than reasoned about, after three
			// fixes that were aimed at the twin of this function in ChecklistEditor.tsx (which
			// only serves the new-note composer and was never running during any of the tests):
			// rawIndex 20, rawPrevText "20 [done]", activeIndex 15, focusTarget "20 [done]".
			const deletedIsCompleted = Boolean(normalizedItems[index]?.completed);
			const usableFocusTarget = (candidateId: string | null): string | null => {
				if (!candidateId) return null;
				const candidate = normalizedItems.find((row) => row.id === candidateId);
				if (!candidate) return null;
				// A child of the row being deleted goes with it, so it is not somewhere to land.
				if (candidate.parentId === id) return null;
				return Boolean(candidate.completed) === deletedIsCompleted ? candidateId : null;
			};
			// null is a legitimate answer. A section with nothing left in it should take no
			// cursor at all; handing it to the other section is the same bug in another costume.
			const focusTargetId = usableFocusTarget(previousId) ?? usableFocusTarget(nextId);
			// This is the delete that runs when you open an existing checklist note. The twin of
			// it in ChecklistEditor.tsx only serves the new-note composer, which is why three
			// fixes aimed at that file changed nothing here. Measure, don't infer, this time.
			if (isDebugLogEnabled()) {
				const label = (rowId: string | null): string | null => {
					if (!rowId) return null;
					const row = normalizedItems.find((candidate) => candidate.id === rowId);
					if (!row) return null;
					return `${(row.text || '').trim().slice(0, 24) || '(empty)'}${row.completed ? ' [done]' : ''}`;
				};
				const scroller = findScrollParent(rowInputsRef.current.get(id) ?? null);
				const scrollBefore = snapshotScrollState(scroller);
				debugLog('note-checklist-delete', {
					id,
					text: label(id),
					completed: Boolean(normalizedItems[index]?.completed),
					wasActive,
					activeRowTextBefore: label(activeChecklistRowId),
					clearSelection: options?.clearSelection === true,
					quickDeleteVisible,
					keyboardOpen: keyboard.isOpen,
					coarsePointer: isCoarsePointer,
					// Storage order — what this function indexes into to pick the next focus.
					rawIndex: index,
					rawPrevText: label(previousId),
					rawNextText: label(nextId),
					// Displayed order — what the reader actually sees.
					activeIndex: activeItems.findIndex((row) => row.id === id),
					completedIndex: completedItems.findIndex((row) => row.id === id),
					activeCount: activeItems.length,
					completedCount: completedItems.length,
					// Where the cursor is about to go, if anywhere.
					focusTargetText: wasActive && options?.clearSelection !== true ? label(focusTargetId) : null,
					// Measured on every candidate, because picking the wrong one makes a real jump
					// read as zero. scrollerName says which container the row actually sits in.
					scrollerName: describeScroller(scroller),
					scrollBefore,
					focusedBefore: describeActiveElement(),
				});
				if (typeof window !== 'undefined') {
					window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
						const scrollAfter = snapshotScrollState(scroller);
						debugLog('note-checklist-delete-after', {
							id,
							scrollAfter,
							scrollDelta: {
								scroller: typeof scrollAfter.scroller === 'number' && typeof scrollBefore.scroller === 'number' ? scrollAfter.scroller - scrollBefore.scroller : null,
								doc: typeof scrollAfter.doc === 'number' && typeof scrollBefore.doc === 'number' ? scrollAfter.doc - scrollBefore.doc : null,
								win: typeof scrollAfter.win === 'number' && typeof scrollBefore.win === 'number' ? scrollAfter.win - scrollBefore.win : null,
								vvTop: typeof scrollAfter.vvTop === 'number' && typeof scrollBefore.vvTop === 'number' ? scrollAfter.vvTop - scrollBefore.vvTop : null,
							},
							focusedAfter: describeActiveElement(),
						});
					}));
				}
			}
			// `clearSelection=true` is used by quick delete to close editing entirely.
			// Normal delete keeps the keyboard alive and hands focus to a neighbor.
			if (options?.clearSelection !== true && wasActive) {
				prepareChecklistRowFocusHandoff();
			}
			pushChecklistUndoSnapshot(normalizedItems);

			// Surgical delete: remove only the target item and its children
			// from the Y.Array, preserving all other items' Y.Map (and their
			// rich-content Y.XmlFragment) in place.
			const childIds = new Set(
				normalizedItems.filter((item) => item.parentId === id).map((item) => item.id),
			);
			const idsToRemove = new Set([id, ...childIds]);
			const doc = (checklistArray as any).doc as Y.Doc | null | undefined;
			const apply = (): void => {
				// Delete from end to start so indices remain stable.
				for (let i = checklistArray.length - 1; i >= 0; i--) {
					const m = checklistArray.get(i);
					if (!m) continue;
					const itemId = String(m.get('id') ?? '');
					if (idsToRemove.has(itemId)) {
						checklistArray.delete(i, 1);
					}
				}
			};
			if (doc) doc.transact(apply);
			else apply();

			if (options?.clearSelection === true && quickDeleteVisible) {
				clearChecklistSelection();
				return;
			}

			if (!wasActive) {
				return;
			}

			if (!focusTargetId) {
				// Nothing in this row's own section to land on, so clear the selection. Simply
				// leaving activeChecklistRowId null is NOT the same thing: the auto-activate
				// effect above ignores a null selection unless the suppression flag is set, so
				// it would helpfully select normalizedItems[0] — storage index 0, the first row
				// in the whole list — and scroll the checklist to the very top. Which is exactly
				// what the first version of this fix did.
				//
				// The handoff above has already moved focus to the proxy textarea, so when the
				// keyboard is up we deliberately do NOT blur: no selected row, keyboard intact.
				clearChecklistSelection({ keepKeyboard: isCoarsePointer && keyboard.isOpen });
				return;
			}
			suppressAutoActivateAfterDeleteRef.current = false;
			setActiveChecklistRowId(focusTargetId);
			setFocusRowId(focusTargetId);
		},
		[activeChecklistRowId, checklistArray, clearChecklistSelection, isCoarsePointer, keyboard.isOpen, normalizedItems, prepareChecklistRowFocusHandoff, pushChecklistUndoSnapshot, quickDeleteVisible, type]
	);

	const onChecklistDragEnd = React.useCallback(
		(event: DropResult): void => {
			if (!event.destination) return;
			const axis = getChecklistDragAxis() ?? 'vertical';
			const horizontalDirection = getChecklistHorizontalDirection();
			const nextItems = applyChecklistDragToItems({
				items: normalizedItems,
				sourceIndex: event.source.index,
				destinationIndex: event.destination.index,
				axis,
				horizontalDirection,
			});
			replaceChecklistItems(nextItems);
			setDraggingParentId(null);
			dragGhostMetricsRef.current = { rowWidth: null, rowHeight: null, textHeight: null, textWidth: null };
			resetChecklistDragAxis();
		},
		[normalizedItems, replaceChecklistItems]
	);

	// Drag-ghost measurement (desktop + mobile):
	// The drag “clone” should match what the user picked up pixel-perfectly.
	// Multi-line checklist items are especially sensitive because wrapping depends
	// on the *exact* text container width.
	//
	// We measure both the overall row width and the text element width:
	// - `rowWidth` sizes the outer <li> so padding/controls match.
	// - `textWidth` sizes the text block so wrapping matches, preventing the
	//   “ghost is wider/narrower and wraps differently” regressions.
	const captureDragGhostMetrics = React.useCallback((id: string): void => {
		const rowNode = rowContainersRef.current.get(id);
		const textNode = rowInputsRef.current.get(id);
		const rowRect = rowNode?.getBoundingClientRect();
		const textRect = textNode?.getBoundingClientRect();
		dragGhostMetricsRef.current = {
			rowWidth: rowRect ? Math.ceil(rowRect.width) : null,
			rowHeight: rowRect ? Math.ceil(rowRect.height) : null,
			textHeight: textNode ? Math.max(26, Math.ceil(textNode.scrollHeight) + 2) : null,
			textWidth: textRect ? Math.ceil(textRect.width) : null,
		};
	}, []);

	// ── Drag-handle focus-steal prevention ────────────────────────────────────────
	// Bound to onMouseDown / onPointerDown / onTouchStart on every drag-handle
	// button.  `preventDefault()` on these events stops the browser's default
	// "focus the element you just pressed" behaviour.  Without this, tapping the
	// drag handle would blur the TipTap editor and dismiss the keyboard *before*
	// the DnD gesture even begins — making the proxy guard irrelevant.
	const preventHandleFocusSteal = React.useCallback((event: React.SyntheticEvent): void => {
		event.preventDefault();
	}, []);

	const vibrateIfAvailable = React.useCallback((ms: number): void => {
		if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
		navigator.vibrate(ms);
	}, []);

	const onChecklistDragStart = React.useCallback(
		(event: DragStart): void => {
			// Keep drag-start lightweight: rely on metrics captured in onBeforeCapture.
			resetChecklistDragAxis();

			const dragged = activeItems.find((item) => item.id === event.draggableId) ?? null;
			// Hierarchy branch:
			// If the dragged row is a parent with visible children, we store its id so
			// child rows can render with drag-aware styling and avoid visual ambiguity.
			// Dragging a child row (or a parent without children) clears this state.
			if (dragged && !dragged.parentId) {
				const hasChildren = activeItems.some((item) => item.parentId === dragged.id);
				setDraggingParentId(hasChildren ? dragged.id : null);
			} else {
				setDraggingParentId(null);
			}
			setIsChecklistDragActive(true);
		},
		[activeItems]
	);

	// ── onChecklistBeforeCapture — earliest hook in the drag lifecycle ────────────
	// Called synchronously by @hello-pangea/dnd *before* any DOM mutations
	// (cloning, portal injection, dimension locking) happen.  This is the only
	// safe moment to move focus to the proxy because once cloning begins the
	// browser may fire a blur on the contenteditable, which on mobile triggers
	// the keyboard-dismiss heuristic within the same event-loop turn.
	const onChecklistBeforeCapture = React.useCallback(
		(before: BeforeCapture): void => {
			// Ghost-sizing branch: measure the row so the drag clone is pixel-perfect.
			captureDragGhostMetrics(before.draggableId);

			// Mobile keyboard preservation branch:
			// • Arm the focusout guard so any subsequent blur during the drag is
			//   immediately recovered.
			// • Move focus to the proxy textarea.  Because the proxy is a real
			//   input-like element, the OS considers the keyboard "still in use"
			//   and keeps it visible.
			// • We only do this when `mobileKeyboardOpen` is true to avoid
			//   interfering with desktop drag interactions where there is no
			//   virtual keyboard to preserve.
			if (mobileKeyboardOpen) {
				isDraggingWithKeyboardRef.current = true;
				focusProxyRef.current?.focus();
			}
		},
		[captureDragGhostMetrics, mobileKeyboardOpen]
	);

	const insertChecklistItemAfter = React.useCallback(
		(rowId: string, editor?: Editor): void => {
			if (editor) {
				const split = splitMinimalRichTextAtSelection(editor);
				const currentMap = findChecklistItemMapById(checklistArray, rowId);
				if (currentMap) {
					// Typing a word that matches an already-completed row used to REVIVE that row
					// and delete the one you were typing in, to avoid a visible duplicate. It read
					// as a bug and was reported as one: on a weekly shopping list, typing "milk"
					// dragged last week's ticked-off "milk" back into the active list, carrying its
					// old children and count with it. Worse on a shared list, where the row that
					// moved was somebody else's.
					//
					// So typing always makes a new row now. Simple, predictable, and nothing the
					// user did not ask for moves. The cost is that you can end up with an active
					// "milk" and a completed "milk" at once, which is visible and fixable by hand -
					// unlike the old behaviour, which was neither.
					currentMap.set('text', split.beforeText);
					const fragment = ensureChecklistItemRichContent(currentMap);
					replaceRichFragmentFromJson(fragment, split.before, 'minimal');
				}
				const currentItem = items.find((row) => row.id === rowId) ?? null;
				const currentIndex = items.findIndex((row) => row.id === rowId);
				addChecklistItem(currentIndex === -1 ? undefined : currentIndex, {
					text: split.afterText,
					parentId: currentItem?.parentId ?? null,
					countValue: currentItem?.countValue != null ? 1 : null,
					richContent: split.after,
				});
				return;
			}
			const currentIndex = items.findIndex((row) => row.id === rowId);
			addChecklistItem(currentIndex === -1 ? undefined : currentIndex);
		},
		[addChecklistItem, checklistArray, items]
	);
	const handleChecklistRowTextChange = React.useCallback((rowId: string, text: string): void => {
		typedChecklistRowIdsRef.current.add(rowId);
		if (rowId !== activeChecklistRowId) return;
		setActiveChecklistAutocompleteText(text);
		setHasTypedInActiveChecklistRow(true);
	}, [activeChecklistRowId]);
	const acceptChecklistAutocompleteSuggestion = React.useCallback((rowId: string, suggestion: string): void => {
		if (type !== 'checklist') return;
		const map = findChecklistItemMapById(checklistArray, rowId);
		if (!map) return;
		const doc = (checklistArray as any).doc as Y.Doc | null | undefined;
		// A suggestion can come from a completed item's text (see
		// getChecklistAutocompleteSuggestion's candidate pool), and accepting one used to revive
		// that completed row and delete the row you were typing in - the same merge
		// insertChecklistItemAfter did, and removed for the same reason: it dragged weeks-old
		// ticked-off items back into the active list.
		//
		// Suggestions still offer completed items, which is the useful half ("you bought this
		// before"). Accepting one now just fills in the row you are typing, and the completed row
		// stays where it is. That also deleted the whole focus-handoff dance this used to need:
		// the merge unmounted the row you were typing in, which dropped the keyboard on mobile and
		// read as "the checklist scrolled away on its own". A plain accept keeps its editor
		// mounted, so there is nothing to hand off.
		const apply = (): void => {
			map.set('text', suggestion);
			const fragment = ensureChecklistItemRichContent(map);
			replaceRichFragmentFromJson(fragment, createRichTextDocFromPlainText(suggestion), 'minimal');
		};
		if (doc) doc.transact(apply);
		else apply();
		setActiveChecklistAutocompleteText(suggestion);
		// Put the caret at the END of what was just accepted, so Enter goes on to the next item.
		// The text arrives through Yjs, and y-prosemirror puts the caret back wherever its relative
		// position lands in the new content: at the START when the whole text was replaced
		// ("| Eggs", then Enter pushed Eggs down under a new empty item), or between the typed
		// prefix and the completion when only the rest was appended ("Eg|gs", then Enter split it
		// into "Eg" and "gs"). The suggestion only ever shows on the active row, so that's the
		// editor to move; it's moved again after the frame in case the binding's own caret restore
		// runs after this.
		const editor = activeChecklistRowEditor;
		if (editor && !editor.isDestroyed && activeChecklistRowId === rowId) {
			editor.commands.focus('end');
			window.requestAnimationFrame(() => {
				if (!editor.isDestroyed) editor.commands.focus('end');
			});
		}
	}, [activeChecklistRowEditor, activeChecklistRowId, checklistArray, type]);

	const incrementActiveChecklistCount = React.useCallback((): void => {
		if (type !== 'checklist' || !activeChecklistCountItem || !isChecklistCountItem(activeChecklistCountItem)) return;
		updateChecklistItemById(checklistArray, activeChecklistCountItem.id, { countValue: (getChecklistCountValue(activeChecklistCountItem) ?? 1) + 1 });
	}, [activeChecklistCountItem, checklistArray, type]);

	const makeActiveChecklistCount = React.useCallback((): void => {
		if (type !== 'checklist' || !activeChecklistRowItem || isChecklistCountItem(activeChecklistRowItem)) return;
		updateChecklistItemById(checklistArray, activeChecklistRowItem.id, { countValue: 1 });
	}, [activeChecklistRowItem, checklistArray, type]);

	const decrementActiveChecklistCount = React.useCallback((): void => {
		if (type !== 'checklist' || !activeChecklistCountItem || !isChecklistCountItem(activeChecklistCountItem)) return;
		const currentCountValue = getChecklistCountValue(activeChecklistCountItem) ?? 1;
		updateChecklistItemById(checklistArray, activeChecklistCountItem.id, { countValue: currentCountValue > 1 ? currentCountValue - 1 : null });
	}, [activeChecklistCountItem, checklistArray, type]);

	const removeActiveChecklistCount = React.useCallback((): void => {
		if (type !== 'checklist' || !activeChecklistCountItem) return;
		updateChecklistItemById(checklistArray, activeChecklistCountItem.id, { countValue: null });
	}, [activeChecklistCountItem, checklistArray, type]);

	const activateChecklistRow = React.useCallback(
		(id: string): void => {
			if (activeChecklistRowId === id) return;
			allowAutomaticChecklistRowFocusRef.current = true;
			suppressAutoActivateAfterDeleteRef.current = false;
			// Row-switch focus handoff (mobile):
			// When moving between checklist rows while the keyboard is open, we
			// focus the proxy textarea first so there is never a frame where no
			// input-like element is focused (which would dismiss the keyboard).
			prepareChecklistRowFocusHandoff();
			setActiveChecklistRowId(id);
			setFocusRowId(id);
		},
		[activeChecklistRowId, prepareChecklistRowFocusHandoff]
	);

	const setChecklistRowInputRef = React.useCallback((id: string, node: HTMLDivElement | null): void => {
		rowInputsRef.current.set(id, node);
	}, []);
	const focusChecklistRowEditor = React.useCallback((rowId: string, placement: 'start' | 'end' = 'end'): void => {
		const tryFocus = (remaining: number): void => {
			const editorElement = rowInputsRef.current.get(rowId)?.querySelector('[contenteditable="true"]');
			if (editorElement instanceof HTMLElement) {
				focusRichTextEditable(editorElement, placement);
				return;
			}
			if (remaining <= 0 || typeof window === 'undefined') return;
			window.setTimeout(() => tryFocus(remaining - 1), 16);
		};
		tryFocus(6);
	}, []);
	const moveFocusToAdjacentChecklistRow = React.useCallback((rowId: string, direction: 'previous' | 'next'): void => {
		const currentIndex = visibleChecklistRowIds.indexOf(rowId);
		if (currentIndex === -1) return;
		const targetId = direction === 'previous'
			? visibleChecklistRowIds[currentIndex - 1] ?? null
			: visibleChecklistRowIds[currentIndex + 1] ?? null;
		if (!targetId) return;
		activateChecklistRow(targetId);
		focusChecklistRowEditor(targetId, direction === 'previous' ? 'end' : 'start');
	}, [activateChecklistRow, focusChecklistRowEditor, visibleChecklistRowIds]);

	const focusChecklistBody = React.useCallback((): void => {
		const targetId = activeItems[0]?.id ?? normalizedItems[0]?.id ?? null;
		if (!targetId) return;
		activateChecklistRow(targetId);
		focusChecklistRowEditor(targetId);
	}, [activateChecklistRow, activeItems, focusChecklistRowEditor, normalizedItems]);
	// When the title Enter key arms needsFocusAfterTitleEnterRef, focus via the
	// TipTap editor API as soon as the row editor instance becomes available —
	// the same reliable path used by TextEditor.focusBodyEditor.
	React.useEffect(() => {
		if (!needsFocusAfterTitleEnterRef.current) return;
		if (!activeChecklistRowEditor || activeChecklistRowEditor.isDestroyed) return;
		needsFocusAfterTitleEnterRef.current = false;
		activeChecklistRowEditor.commands.focus('end');
	}, [activeChecklistRowEditor]);

	// mentionScrollHandledRef: prevents the scan from re-activating a row it already targeted.
	// mentionScrollFiredRef: set when RichTextEditor actually fires the pulse; prevents re-pulse
	//   on subsequent manual activations of the same row.
	const mentionScrollHandledRef = React.useRef<string | null>(null);
	const mentionScrollFiredRef = React.useRef<string | null>(null);
	const handleMentionScrollComplete = React.useCallback((nodeId: string) => {
		mentionScrollFiredRef.current = nodeId;
	}, []);
	// Same optimistic-inbox-card hop the note body does, for checklist rows. Must be a
	// stable callback: ChecklistRowContent is React.memo, and an inline arrow here would
	// re-render every row on every keystroke.
	const selfMentionInsertedRef = React.useRef(props.onSelfMentionInserted);
	selfMentionInsertedRef.current = props.onSelfMentionInserted;
	const handleChecklistSelfMentionInserted = React.useCallback((nodeId: string) => {
		const workspaceId = props.docId.split(':')[0] ?? '';
		const noteTitle = props.doc.getText('title').toString() || null;
		selfMentionInsertedRef.current?.(props.noteId, workspaceId, nodeId, noteTitle);
	}, [props.doc, props.docId, props.noteId]);
	// Only forward the scroll prop to the active row when the pulse hasn't fired yet for this nodeId.
	const shouldForwardMentionScroll = props.scrollToMentionNodeId != null && mentionScrollFiredRef.current !== props.scrollToMentionNodeId;
	const activateChecklistRowRef = React.useRef(activateChecklistRow);
	activateChecklistRowRef.current = activateChecklistRow;
	React.useEffect(() => {
		if (type !== 'checklist' || !props.scrollToMentionNodeId) {
			mentionScrollHandledRef.current = null;
			mentionScrollFiredRef.current = null;
			return;
		}
		if (mentionScrollHandledRef.current === props.scrollToMentionNodeId) return;
		const nodeId = props.scrollToMentionNodeId;
		for (const [id, itemMap] of checklistMapsById) {
			const fragment = itemMap.get(CHECKLIST_ITEM_RICH_FIELD) as Y.XmlFragment | undefined;
			if (yFragmentContainsNodeId(fragment, nodeId)) {
				const isCompleted = completedItems.some((item) => item.id === id);
				if (isCompleted) setShowCompleted(true);
				// Activate the row without calling setFocusRowId so that autoFocus stays
				// false and the mobile keyboard does not open. The user can tap to focus.
				allowAutomaticChecklistRowFocusRef.current = true;
				suppressAutoActivateAfterDeleteRef.current = false;
				setActiveChecklistRowId(id);
				mentionScrollHandledRef.current = nodeId;
				return;
			}
		}
	}, [checklistMapsById, completedItems, props.scrollToMentionNodeId, setShowCompleted, type]);

	const pruneEmptyChecklistRows = React.useCallback((): void => {
		if (type !== 'checklist') return;
		if (!checklistArray) return;

		// Remove any rows whose text is blank/whitespace.
		// This runs on close so partially-created rows (e.g. user pressed Enter and
		// never typed into the new row) don't get persisted as empty items.
		const arr = checklistArray.toArray();
		const removedIds = new Set<string>();
		for (const m of arr) {
			const id = String(m.get('id') ?? '').trim();
			if (!id) continue;
			const text = getChecklistItemPlainText(m);
			if (text.trim().length === 0) removedIds.add(id);
		}
		if (removedIds.size === 0) return;

		const doc = (checklistArray as any).doc as Y.Doc | null | undefined;
		const apply = (): void => {
			// Delete from end to start so indices remain stable.
			for (let i = checklistArray.length - 1; i >= 0; i--) {
				const m = checklistArray.get(i);
				if (!m) continue;
				const id = String(m.get('id') ?? '').trim();
				if (id && removedIds.has(id)) {
					checklistArray.delete(i, 1);
				}
			}

			// If any remaining row referenced a deleted parent, clear parentId so the
			// hierarchy stays valid when re-opened.
			for (let i = 0; i < checklistArray.length; i++) {
				const m = checklistArray.get(i);
				if (!m) continue;
				const parentId = typeof m.get('parentId') === 'string' ? String(m.get('parentId')).trim() : '';
				if (parentId && removedIds.has(parentId)) {
					m.set('parentId', null);
				}
			}
		};
		if (doc) doc.transact(apply);
		else apply();
	}, [checklistArray, type]);

	const finalizeRichHeadingWritingState = React.useCallback((): void => {
		if (type !== 'text') return;
		// Collapsed-heading "Writing..." is session UI only; clear it on every close/save path.
		finalizeCollapsedHeadingWritingForNote(props.noteId, textEditor);
	}, [props.noteId, textEditor, type]);
	// Done (or Cancel) with the attachments sheet still up on a phone. The sheet's history entry sits
	// on top of the editor's, so App can't step back over the editor's own entry and closes it in
	// place instead, and the sheet's clean-up Back is cancelled when the editor unmounts (it would land
	// on the editor's entry and reopen the note). Both entries were left behind, and the next phone
	// Back reopened the note (Dax, 2026-12-22: open a note, swipe the sheet up, Done, Back). The
	// drawing editor's sheets had the same bug and got the same fix (useSheetBackEntry.beforeLeave):
	// close the sheet, step back off its entry, and leave once that Back has landed. Waiting on the
	// popstate itself, not a timer, so a slow phone can't get the order wrong.
	const leaveAfterMediaSheet = React.useCallback((leave: () => void): void => {
		const state = typeof window === 'undefined' ? null : window.history.state as { __noteEditorMediaDock?: unknown } | null;
		if (state?.__noteEditorMediaDock !== mediaDockHistoryTokenRef.current) {
			leave();
			return;
		}
		// A second tap while the first is still on its way out: one Back is plenty.
		if (mediaDockHandedOffRef.current) return;
		mediaDockHandedOffRef.current = true;
		if (pendingMediaDockCleanupRef.current != null) {
			window.clearTimeout(pendingMediaDockCleanupRef.current);
			pendingMediaDockCleanupRef.current = null;
		}
		recordHistoryNote('Done: attachments sheet still up, taking its entry off first');
		const onLanded = (): void => {
			window.removeEventListener('popstate', onLanded);
			leave();
		};
		window.addEventListener('popstate', onLanded);
		setMediaDockOpen(false);
		window.history.back();
	}, []);
	const handleClose = React.useCallback((): void => {
		pruneEmptyChecklistRows();
		finalizeRichHeadingWritingState();
		runCloseTimeUrlAutoLink();
		leaveAfterMediaSheet(() => void props.onClose());
	}, [finalizeRichHeadingWritingState, leaveAfterMediaSheet, pruneEmptyChecklistRows, props, runCloseTimeUrlAutoLink]);
	const handleSavePendingNew = React.useCallback((): void => {
		pruneEmptyChecklistRows();
		finalizeRichHeadingWritingState();
		runCloseTimeUrlAutoLink();
		leaveAfterMediaSheet(() => void props.onSavePendingNew?.());
	}, [finalizeRichHeadingWritingState, leaveAfterMediaSheet, pruneEmptyChecklistRows, props, runCloseTimeUrlAutoLink]);
	// Cancel and Done, in words, the same in every editor, drawings included (Dax, 2026-12-14: the
	// old X and floppy-disk icons go). A new note can be cancelled (App throws it away), and offers
	// Done once it has something worth keeping. An open note saves as you type, so it only needs
	// Done. Phones put them bottom right in the dock; desktops on the title row.
	const showDone = !props.isPendingNew || (canSavePendingNew && Boolean(props.onSavePendingNew));
	const renderEditorActions = (): React.JSX.Element => (
		<div className={styles.editorActions}>
			{props.isPendingNew ? (
				<button type="button" className={styles.editorActionButton} onClick={handleClose}>
					{t('common.cancel')}
				</button>
			) : null}
			{showDone ? (
				<button
					type="button"
					className={`${styles.editorActionButton} ${styles.editorActionButtonPrimary}`}
					onClick={props.isPendingNew ? handleSavePendingNew : handleClose}
				>
					{t('common.done')}
				</button>
			) : null}
		</div>
	);
	React.useLayoutEffect(() => {
		resizeTitleField();
	}, [resizeTitleField, title]);
	React.useEffect(() => {
		allowAutomaticChecklistRowFocusRef.current = !props.isPendingNew;
		if (!props.isPendingNew || typeof window === 'undefined') return;
		const rafId = window.requestAnimationFrame(() => {
			const field = titleFieldRef.current;
			if (!field) return;
			resizeTitleField();
			field.focus();
			const caret = field.value.length;
			field.setSelectionRange(caret, caret);
		});
		return () => window.cancelAnimationFrame(rafId);
	}, [props.isPendingNew, props.noteId, resizeTitleField]);
	const quickCreateCollectionOption = props.quickCreateCollectionOption;

	const backdropPressStartedRef = React.useRef(false);
	const handleOverlayBackdropPressStart = React.useCallback((event: React.PointerEvent | React.MouseEvent): void => {
		// Only close on clicks that both start and end on the backdrop. That prevents
		// text-selection drags from dismissing the editor when the mouse-up lands outside.
		backdropPressStartedRef.current = event.target === event.currentTarget;
	}, []);
	const handleOverlayBackdropClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>, close: () => void): void => {
		if (mediaDockOpen) return;
		const shouldClose = backdropPressStartedRef.current && event.target === event.currentTarget;
		backdropPressStartedRef.current = false;
		if (shouldClose) close();
	}, [mediaDockOpen]);

	const renderChecklistClone = React.useCallback(
		(
			dragProvided: import('@hello-pangea/dnd').DraggableProvided,
			snapshot: import('@hello-pangea/dnd').DraggableStateSnapshot,
			rubric: import('@hello-pangea/dnd').DraggableRubric
		): React.JSX.Element => {
			const dragged = activeItems.find((item) => item.id === rubric.draggableId) ?? null;
			const { rowWidth, rowHeight, textHeight, textWidth } = dragGhostMetricsRef.current;
			const draggedMap = dragged ? checklistMapsById.get(dragged.id) : undefined;
			const draggedRichJson = draggedMap ? getChecklistItemRichPreviewJson(draggedMap) : null;
			const richPreview = renderRichPreview(draggedRichJson, undefined, liveAvatarLookup);
			const isActiveClone = dragged !== null && activeChecklistRowId === dragged.id;
			const previewContent = richPreview || dragged?.text || '\u00A0';
			const dragStyle = dragProvided.draggableProps.style ?? {};

			return (
				<li
					ref={dragProvided.innerRef}
					{...dragProvided.draggableProps}
					className={`${styles.checklistItem} ${styles.rowDragging} ${styles.dragGhost}${isActiveClone ? ` ${styles.checklistItemActive}` : ''}${dragged?.parentId ? ` ${styles.childRow}` : ''}`}
					style={{
						...(editorColorStyle ?? {}),
						...dragStyle,
						...(snapshot.isDropAnimating ? {
							transitionDuration: '180ms',
							transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
						} : null),
						width: rowWidth ?? undefined,
						minHeight: rowHeight ?? undefined,
						boxSizing: 'border-box',
					}}
				>
					<button type="button" className={styles.dragHandle} aria-label={t('editors.dragHandle')} {...dragProvided.dragHandleProps}>
						<FontAwesomeIcon icon={faGripVertical} />
					</button>
					{/* Wrapped in the same .checklistCheckboxHitArea label as the live row —
					    the CSS positions the checkbox differently depending on whether that
					    wrapper is present, so a bare <input> here shifted position vs. the
					    live row and snapped back on drop. */}
					<label className={styles.checklistCheckboxHitArea} aria-hidden="true">
						<input type="checkbox" className={styles.checklistCheckbox} checked={Boolean(dragged?.completed)} readOnly />
					</label>
					{isActiveClone ? (
						<div className={styles.checklistRowRichShell}>
							{dragged ? <span className={styles.checklistCountPrefix} aria-hidden="true">{getChecklistCountPrefix(dragged)}</span> : null}
							<div className={styles.checklistRowRichStack} style={{ width: textWidth ?? undefined, flex: '0 0 auto' }}>
								<div className={styles.checklistRowRichViewport}>
									<div className={`${styles.checklistRowRichEditor} ${styles.dragPreviewText}`} style={{ height: textHeight ?? undefined }}>
										{previewContent}
									</div>
								</div>
								</div>
							</div>
					) : (
						<div className={styles.checklistRowPreview} style={{ height: textHeight ?? undefined, width: textWidth ?? undefined, flex: '0 0 auto' }}>
							{dragged ? renderChecklistPreviewContent(dragged, previewContent) : previewContent}
						</div>
					)}
					<button type="button" className={styles.rowRemoveButton} aria-hidden="true" tabIndex={-1} disabled>
						×
					</button>
				</li>
			);
		},
		[activeChecklistRowId, activeItems, checklistMapsById, editorColorStyle, isCoarsePointer, liveAvatarLookup, t]
	);

	if (readOnly) {
		return (
			<div
				ref={editorOverlayRefCb}
				className={styles.fullscreenOverlay}
				role="presentation"
				onPointerDownCapture={handleOverlayBackdropPressStart}
				onMouseDownCapture={handleOverlayBackdropPressStart}
				onClick={(event) => handleOverlayBackdropClick(event, handleClose)}
			>
				<section
					aria-label={`Editor ${props.noteId}`}
					className={`${styles.fullscreenEditor} ${styles.editorContainer} ${styles.editorBlurred}${mediaDockOpen ? ` ${styles.mediaOpen}` : ''}${isCoarsePointer ? ` ${styles.mobileHideToolbar}` : ''}`}
					style={editorShellStyle}
					onClick={(event) => event.stopPropagation()}
				>
					{type === 'checklist' ? (
						// key={props.noteId}: this component isn't remounted on note switch
						// (NoteEditor itself persists across notes) — forcing a fresh
						// instance per note resets its internal grace-period tracking so a
						// newly-opened note's initial data-hydration settle never fires the
						// check/uncheck shot animation (see ChecklistProgressBar's own
						// mountTimeRef comment).
						<ChecklistProgressBar key={props.noteId} completed={completedItems.length} total={activeItems.length + completedItems.length} />
					) : null}
					<div className={styles.titleRow}>
						<input
							type="text"
							className={styles.editorTitleInput}
							ref={titleFieldRef}
							value={title}
							placeholder={t('editors.titlePlaceholder')}
							readOnly
						/>
						{!isCoarsePointer ? renderEditorActions() : null}
					</div>
					{type === 'text' && richContentFragment ? (
						<div className={styles.fullBodyFieldContainer}>
							<RichTextEditor
								variant="full"
								fragment={richContentFragment}
								placeholder={t('editors.startTyping')}
								hideToolbar
								editable={false}
								collapsibleHeadingNoteId={props.noteId}
								viewportClassName={mobileKeyboardOpen ? styles.editorViewportKeyboardOpen : undefined}
								contentClassName={styles.fullBodyFieldRich}
							/>
						</div>
					) : null}
					{type === 'checklist' ? (
						<section aria-label="Checklist" className={`${styles.editorContainer} ${styles.checklistEditorSection}`}>
							<div ref={checklistScrollRef} className={styles.checklistScrollArea}>
								<ul className={styles.checklistList}>
									{activeItems.map((item) => (
										<li key={item.id} className={`${styles.checklistItem}${item.completed ? ` ${styles.checklistItemCompleted}` : ''}${item.parentId ? ` ${styles.childRow}` : ''}`}>
											<div className={`${styles.dragHandle} ${styles.dragHandleNonDraggable}`} aria-hidden="true">
												<FontAwesomeIcon icon={faGripVertical} />
											</div>
											<label className={styles.checklistCheckboxHitArea} aria-hidden="true">
												<input type="checkbox" className={styles.checklistCheckbox} checked={item.completed} readOnly tabIndex={-1} />
											</label>
											<div className={styles.checklistRowPreview}>{renderChecklistPreviewContent(item, item.text || '\u00A0')}</div>
										</li>
									))}
								</ul>
								{completedItems.length > 0 ? (
									<section ref={completedSectionRef} className={styles.completedSection}>
										<div className={styles.completedToggle}>{completedItems.length} {t('editors.completedItems')}</div>
										<ul className={styles.checklistList}>
											{completedItems.map((item) => (
												<li key={item.id} className={`${styles.checklistItem}${item.completed ? ` ${styles.checklistItemCompleted}` : ''}${item.parentId ? ` ${styles.childRow}` : ''}`}>
													<div className={`${styles.dragHandle} ${styles.dragHandleNonDraggable}`} aria-hidden="true">
														<FontAwesomeIcon icon={faGripVertical} />
													</div>
													<label className={styles.checklistCheckboxHitArea} aria-hidden="true">
														<input type="checkbox" className={styles.checklistCheckbox} checked={item.completed} readOnly tabIndex={-1} />
													</label>
													<div className={styles.checklistRowPreview}>{renderChecklistPreviewContent(item, item.text || '\u00A0')}</div>
												</li>
											))}
										</ul>
									</section>
								) : null}
							</div>
						</section>
					) : null}
					{mobileKeyboardOpen ? null : <div className={styles.editorBottomArea}>
						{isCoarsePointer ? (
							<div className={`${styles.mediaDockSlot}${isMediaSheetActive ? ` ${styles.mediaDockSlotActive}` : ''}`}>
								<section
									ref={mediaSheetRef}
									className={`${styles.mediaSheet}${mediaDockOpen ? ` ${styles.mediaSheetOpen}` : ''}${isMediaSheetDragging ? ` ${styles.mediaSheetDragging}` : ''}${!isMediaSheetActive ? ` ${styles.mediaSheetClosed}` : ''}`}
									aria-label={t('editors.mediaDock')}
									style={mediaSheetStyle}
									onTransitionEnd={handleMediaSheetTransitionEnd}
									onTouchStart={handleMediaSheetTapStart}
									onTouchEnd={handleMediaSheetTapEnd}
									onClick={(e) => e.stopPropagation()}
								>
									<button
										type="button"
										className={styles.mediaSheetHandle}
										onClick={handleToggleMediaDock}
										onTouchStart={handleMediaDockDragStart}
										onTouchMove={handleMediaDockDragMove}
										onTouchEnd={handleMediaDockDragEnd}
										onTouchCancel={handleMediaDockDragEnd}
										aria-label={t('editors.mediaDock')}
									>
										<span className={styles.mediaDockPill} aria-hidden="true" />
										<span className={styles.mediaDockLabel}>{t('editors.mediaDockLabel')}</span>
									</button>

									<header className={styles.mediaSheetHeader}>
										<div className={styles.mediaTabs} data-media-dock-tabs="true" role="tablist" aria-label={t('editors.mediaDockTabs')} onTouchStart={handleDockTabTouchStart}>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 0}
												className={`${styles.mediaTab}${mediaDockTab === 0 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(0, event)}
												onClick={() => setMediaDockTab(0)}
											>
												{t('editors.mediaTabMedia')}
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 1}
												className={`${styles.mediaTab}${mediaDockTab === 1 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(1, event)}
												onClick={() => setMediaDockTab(1)}
											>
												{t('editors.mediaTabLinks')}
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 2}
												className={`${styles.mediaTab}${mediaDockTab === 2 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(2, event)}
												onClick={() => setMediaDockTab(2)}
											>
												{t('editors.mediaTabDrawings')}
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 3}
												className={`${styles.mediaTab}${mediaDockTab === 3 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(3, event)}
												onClick={() => setMediaDockTab(3)}
											>
												{t('editors.mediaTabDocuments')}
											</button>
										</div>
										<button
											type="button"
											className={styles.mediaSheetClose}
											onPointerUp={closeMediaDockFromPointerEvent}
											onClick={closeMediaDock}
											aria-label={t('common.close')}
										>
											✕
										</button>
									</header>

									<div className={styles.mediaSheetBody} onTouchStart={handleMediaSheetTouchStart} onTouchEnd={handleMediaSheetTouchEnd}>
										<div key={`media-panel-${mediaDockTab}`} className={styles.mediaPanel} role="tabpanel">
											{renderMediaDockPanel()}
										</div>
									</div>
								</section>
							</div>
						) : null}

						<nav className={`${styles.bottomDock}${type === 'checklist' ? ` ${styles.bottomDockCompact}` : ''}`} aria-label={t('editors.bottomDock')} onTouchEndCapture={handleBottomDockTouchEnd}>
							<div className={styles.bottomDockLeft}>
								<button
									type="button"
									className={styles.mediaDockText}
									data-note-editor-media-dock-trigger="true"
									onClick={handleToggleMediaDock}
									aria-label={t('editors.mediaDock')}
								>
									{t('editors.mediaDockLabel')}
								</button>
							</div>
							{isCoarsePointer ? <div className={styles.bottomDockRightActions}>{renderEditorActions()}</div> : null}
						</nav>
					</div>}
				</section>

				{/* The ref matters: the desktop flyout closes on any press outside mediaFlyoutRef. The
				    read-only copy of this flyout never had it, so for viewers every click on a tab or an
				    item counted as "outside" and slammed the sheet shut. */}
				{!isCoarsePointer ? <aside
					ref={mediaFlyoutRef}
					className={`${styles.mediaFlyout}${mediaDockOpen ? ` ${styles.mediaFlyoutOpen}` : ''}`}
					onClick={(e) => e.stopPropagation()}
					aria-hidden={!mediaDockOpen}
					style={mediaDockThemeStyle}
				>
					<header className={styles.mediaFlyoutHeader}>
						<div className={styles.mediaTabs} data-media-dock-tabs="true" role="tablist" aria-label={t('editors.mediaDockTabs')}>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 0}
								className={`${styles.mediaTab}${mediaDockTab === 0 ? ` ${styles.mediaTabActive}` : ''}`}
								onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(0, event)}
								onClick={() => setMediaDockTab(0)}
							>
								{t('editors.mediaTabMedia')}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 1}
								className={`${styles.mediaTab}${mediaDockTab === 1 ? ` ${styles.mediaTabActive}` : ''}`}
								onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(1, event)}
								onClick={() => setMediaDockTab(1)}
							>
								{t('editors.mediaTabLinks')}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 2}
								className={`${styles.mediaTab}${mediaDockTab === 2 ? ` ${styles.mediaTabActive}` : ''}`}
								onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(2, event)}
								onClick={() => setMediaDockTab(2)}
							>
								{t('editors.mediaTabDrawings')}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 3}
								className={`${styles.mediaTab}${mediaDockTab === 3 ? ` ${styles.mediaTabActive}` : ''}`}
								onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(3, event)}
								onClick={() => setMediaDockTab(3)}
							>
								{t('editors.mediaTabDocuments')}
							</button>
						</div>
							<button
								type="button"
								className={styles.mediaFlyoutClose}
								onPointerUp={closeMediaDockFromPointerEvent}
								onClick={closeMediaDock}
								aria-label={t('common.close')}
							>
							✕
						</button>
					</header>
					<div className={styles.mediaFlyoutBody}>
						<div key={`media-panel-${mediaDockTab}`} className={styles.mediaPanel} role="tabpanel">
							{renderMediaDockPanel()}
						</div>
					</div>
				</aside> : null}
			</div>
		);
	}

	return (
		<div
			ref={editorOverlayRefCb}
			className={styles.fullscreenOverlay}
			role="presentation"
			onPointerDownCapture={handleOverlayBackdropPressStart}
			onMouseDownCapture={handleOverlayBackdropPressStart}
			onClick={(event) => handleOverlayBackdropClick(event, handleClose)}
		>
			<section
				ref={editorSectionRef}
				aria-label={`Editor ${props.noteId}`}
				className={`${styles.fullscreenEditor} ${styles.editorContainer} ${styles.editorBlurred}${mediaDockOpen ? ` ${styles.mediaOpen}` : ''}${interactionGuardActive ? ` ${styles.editorInteractionGuardActive}` : ''}${isCoarsePointer ? ` ${styles.mobileHideToolbar}` : ''}`}
				// Keyboard-open branch:
				// `keyboard.visibleBottom` is the bottom edge of the *visible* viewport from
				// the Visual Viewport API. By clamping the editor to that exact height, the
				// content area physically stops at the keyboard instead of continuing behind it.
				style={editorShellStyle}
				onClick={(event) => event.stopPropagation()}
			>
				{/* ── Hidden focus proxy <textarea> ────────────────────────────────
				    Purpose:
				      Keeps the mobile virtual keyboard visible while the DnD library
				      manipulates the DOM.  The proxy receives focus right before the
				      drag begins (in `onChecklistBeforeCapture`) and holds it until
				      the drag ends, at which point focus returns to the active TipTap
				      editor.

				    Why a <textarea> and not an <input>?
				      Both work on Android/Chrome, but Safari on iOS aggressively
				      collapses the keyboard for <input type="text"> when it detects
				      that the element has no visible frame.  <textarea> does not
				      trigger that heuristic.

				    Style choices:
				      • position:fixed / 1×1px / opacity:0 — invisible but focusable.
				        `display:none` and `visibility:hidden` both make the element
				        unfocusable, which would defeat the purpose.
				      • fontSize:16px — prevents iOS "auto-zoom on focus" which fires
				        when the focused input has a computed font-size < 16px.
				      • pointerEvents:none — the proxy must never accidentally
				        intercept taps or scroll gestures.
				      • tabIndex={-1} — keeps the element out of the normal tab order
				        so keyboard (hardware) navigation skips it.
				      • aria-hidden — prevents screen readers from announcing it.
				      • zIndex:-1 — pushes it behind all other content as a safety
				        net in case opacity/pointer-events ever fail to hide it. */}
				<textarea
					ref={focusProxyRef}
					aria-hidden="true"
					tabIndex={-1}
					autoComplete="off"
					data-bwignore="true"
					data-lpignore="true"
					data-1p-ignore="true"
					style={{
						position: 'fixed',
						top: 0,
						left: 0,
						width: '1px',
						height: '1px',
						opacity: 0,
						padding: 0,
						border: 'none',
						outline: 'none',
						pointerEvents: 'none',
						fontSize: '16px',
						zIndex: -1,
					}}
				/>
				{/* Note navigation bar: back (all devices) and forward (desktop) when in a link chain */}
				{((props.noteNavDepth ?? 0) > 0 || props.canNavForward) ? (
					<nav className={styles.noteNavBar}>
						<button
							type="button"
							className={styles.noteNavButton}
							onClick={props.onNavBack}
							disabled={!props.onNavBack}
							aria-label={t('common.back')}
						>
							← {t('common.back')}
						</button>
						{props.canNavForward ? (
							<button
								type="button"
								className={styles.noteNavButton}
								onClick={props.onNavForward}
								aria-label={t('common.forward')}
							>
								{t('common.forward')} →
							</button>
						) : null}
					</nav>
				) : null}
				{props.reminderAt && isReminderOverdue(props.reminderAt) && props.reminderFired ? (
					<div className={styles.reminderOverduePrompt} role="status">
						<span className={styles.reminderOverdueLabel}>
							<FontAwesomeIcon icon={faBell} />
							{t('editors.reminderOverdueMessage')}
						</span>
						<div className={styles.reminderOverdueActions}>
							<button
								type="button"
								className={styles.reminderOverdueButton}
								onClick={props.onMarkReminderDone}
								disabled={!props.onMarkReminderDone}
							>
								{t('editors.reminderMarkDone')}
							</button>
							<button
								type="button"
								className={styles.reminderOverdueButton}
								onClick={props.onAddReminder}
								disabled={!props.onAddReminder}
							>
								{t('editors.reminderReschedule')}
							</button>
						</div>
					</div>
				) : null}
				{type === 'checklist' ? (
					// See the other ChecklistProgressBar mount above for why key={props.noteId} is here.
					<ChecklistProgressBar key={props.noteId} completed={completedItems.length} total={activeItems.length + completedItems.length} />
				) : null}
				{noteFind.active ? (
					<NoteFindBar
						query={noteFind.query}
						current={noteFind.current}
						total={noteFind.total}
						onPrevious={noteFind.previous}
						onNext={noteFind.next}
						onClose={() => props.onFindClose?.()}
					/>
				) : null}
				<div className={styles.titleRow}>
				{type === 'checklist' ? (
					<textarea
						name="note-title"
						autoComplete="off"
						autoCorrect="off"
						autoCapitalize="sentences"
						spellCheck={false}
						data-bwignore="true"
						data-lpignore="true"
						data-1p-ignore="true"
						className={styles.editorTitleInput}
						ref={titleFieldRef}
						rows={1}
						value={title}
						onChange={(e) => setYTextValue(titleYText, e.target.value)}
						onInput={resizeTitleField}
						onKeyDown={(event) => {
							if (event.key !== 'Enter') return;
							event.preventDefault();
							needsFocusAfterTitleEnterRef.current = true;
							titleFieldRef.current?.blur();
							const hasItems = Boolean(activeItems[0]?.id ?? normalizedItems[0]?.id);
							if (hasItems) {
								focusChecklistBody();
							} else {
								addChecklistItem();
							}
						}}
						placeholder={t('editors.titlePlaceholder')}
					/>
				) : (
					<textarea
						name="text-note-title"
						autoComplete="off"
						autoCorrect="off"
						autoCapitalize="sentences"
						spellCheck={false}
						data-bwignore="true"
						data-lpignore="true"
						data-1p-ignore="true"
						className={styles.editorTitleInput}
						ref={titleFieldRef}
						rows={1}
						value={title}
						onChange={(e) => setYTextValue(titleYText, e.target.value)}
						onInput={resizeTitleField}
						onKeyDown={(event) => {
							if (event.key !== 'Enter') return;
							event.preventDefault();
							focusTextEditorBody();
						}}
						placeholder={t('editors.titlePlaceholder')}
					/>
				)}
				{findQuery ? <TitleFindOverlay fieldRef={titleFieldRef} text={title} query={findQuery} currentLocal={noteFind.localFor(FIND_TITLE_KEY)} /> : null}
				{!isCoarsePointer ? renderEditorActions() : null}
				</div>

					{quickCreateCollectionOption ? (
						<label className={styles.quickCreateCollectionOption}>
							<input
								type="checkbox"
								checked={quickCreateCollectionOption.checked}
								onChange={(event) => quickCreateCollectionOption.onChange(event.target.checked)}
							/>
							<span className={styles.quickCreateCollectionOptionCopy}>
								Create note in current collection: {quickCreateCollectionOption.label}
							</span>
						</label>
					) : null}

				{type === 'text' && richContentFragment ? (
						<div ref={textBodyFieldRef} className={styles.fullBodyFieldContainer}>
						<RichTextEditor
							variant="full"
							fragment={richContentFragment}
							onClipboardStatusChange={setClipboardStatusMessage}
							toolbarMode={props.toolbarMode}
							placeholder={t('editors.startTyping')}
							hideToolbar={isCoarsePointer}
							suppressMobileTaskCheckboxFocus={isCoarsePointer}
							collapsibleHeadingNoteId={props.noteId}
							noteAutoScrollEnabled={noteAutoScrollEnabled}
							onToggleNoteAutoScroll={handleToggleNoteAutoScroll}
							showMarkdownToggleEnabled={props.showMarkdownToggleEnabled}
							isMarkdownSourceView={isMarkdownSourceView}
							onToggleMarkdownSourceView={handleToggleMarkdownSourceView}
							caretVisibilityBottomInset={mobileKeyboardOpen ? keyboardVisibilityPaddingPx : 0}
							// Keyboard-open branch:
							// Reserve just enough space at the bottom of the scrolling viewport for the
							// floating formatting toolbar. This keeps the last editable lines reachable
							// without reintroducing the footer/dock into the scrollable area.
							viewportClassName={mobileKeyboardOpen ? styles.editorViewportKeyboardOpen : undefined}
							contentClassName={styles.fullBodyFieldRich}
							onEditorChange={setTextEditor}
							onCreateUrlPreview={handleCreateUrlPreview}
							onChange={() => {
								syncTextNotePlainText(props.doc, richContentFragment);
							}}
							onNoteClick={props.onOpenNote}
						scrollToMentionNodeId={props.scrollToMentionNodeId}
						authUserId={props.authUserId}
						onSelfMentionInserted={(nodeId) => {
							const workspaceId = props.docId.split(':')[0] ?? '';
							const noteTitle = props.doc.getText('title').toString() || null;
							props.onSelfMentionInserted?.(props.noteId, workspaceId, nodeId, noteTitle);
						}}
						mentionRoleCache={mentionRoleCache}
						mentionContext={mentionContext}
						findQuery={findQuery || null}
						findCurrentIndex={noteFind.localFor('body')}
						onFindMatchCount={setBodyFindCount}
						/>
					</div>
				) : null}

				{type === 'checklist' ? (
					<section aria-label="Checklist" className={`${styles.editorContainer} ${styles.checklistEditorSection}`}>
						<div className={styles.checklistToolbarSlot}>
												<RichTextToolbar editor={activeChecklistRowEditor} variant="minimal" compact toolbarMode={props.toolbarMode} hideStrikeButton applyInlineFormattingToWholeEditor preferEditorUndoRedo onCreateUrlPreview={handleCreateUrlPreview} noteAutoScrollEnabled={noteAutoScrollEnabled} onToggleNoteAutoScroll={handleToggleNoteAutoScroll} onUndoCheckbox={!readOnly ? undoCheckboxChange : undefined} onRedoCheckbox={!readOnly ? redoCheckboxChange : undefined} checkboxUndoAvail={checkboxUndoAvail} checkboxRedoAvail={checkboxRedoAvail} onMakeChecklistCount={!readOnly && activeChecklistRowItem && !isChecklistCountItem(activeChecklistRowItem) ? makeActiveChecklistCount : undefined} onIncrementChecklistCount={!readOnly && activeChecklistCountItem ? incrementActiveChecklistCount : undefined} onDecrementChecklistCount={!readOnly && activeChecklistCountItem ? decrementActiveChecklistCount : undefined} onRemoveChecklistCount={!readOnly && activeChecklistCountItem ? removeActiveChecklistCount : undefined} />
						</div>
						{/* Keyboard-open branch:
						    Checklist mode does not use the generic rich-text viewport above, so we add
						    the same bottom reserve here manually. The value matches the floating toolbar
						    footprint and keeps the final checklist rows scrollable above it. */}
						<div ref={checklistScrollRef} className={styles.checklistScrollArea} style={mobileKeyboardOpen ? { paddingBottom: `${keyboardVisibilityPaddingPx}px` } : undefined}>
							<DragDropContext
								enableDefaultSensors={false}
								sensors={immediateChecklistSensors}
								onBeforeCapture={onChecklistBeforeCapture}
								onDragStart={onChecklistDragStart}
								onDragEnd={(event) => {
									const scrollEl = checklistScrollRef.current;
									const savedScroll = scrollEl ? scrollEl.scrollTop : null;
									const scrollGuard = (): void => {
										if (scrollEl && savedScroll !== null) scrollEl.scrollTop = savedScroll;
									};
									if (isCoarsePointer && scrollEl) {
										scrollEl.addEventListener('scroll', scrollGuard);
									}
									onChecklistDragEnd(event);
									setDraggingParentId(null);
									setIsChecklistDragActive(false);
									resetChecklistDragAxis();
									const removeGuard = (): void => {
										if (!isCoarsePointer || !scrollEl) return;
										setTimeout(() => {
											scrollEl.removeEventListener('scroll', scrollGuard);
										}, 300);
									};
									if (isDraggingWithKeyboardRef.current) {
										requestAnimationFrame(() => {
											isDraggingWithKeyboardRef.current = false;
											if (isCoarsePointer && activeChecklistRowEditor?.view) {
												activeChecklistRowEditor.view.dom.focus({ preventScroll: true });
											} else {
												activeChecklistRowEditor?.commands.focus();
											}
											removeGuard();
										});
									} else {
										removeGuard();
									}
								}}
							>
								<Droppable droppableId={`note-editor-active-${props.noteId}`} renderClone={renderChecklistClone}>
									{(dropProvided) => (
										<ul className={styles.checklistList} ref={dropProvided.innerRef} {...dropProvided.droppableProps}>
												{activeItems.length === 0 ? (
													// Empty-state affordance:
													// If all checklist items have been checked, the active (unchecked)
													// list becomes empty. This ensures the editor still exposes a way to
													// add a new row without forcing the user to uncheck an item first.
													<li className={styles.checklistComposerRow}>
														<div className={styles.dragHandle} aria-hidden="true" />
														<div className={styles.checklistComposerActions}>
															<div className={styles.checklistComposerAction}>
																<input type="checkbox" className={styles.checklistCheckbox} checked={false} readOnly tabIndex={-1} aria-hidden="true" />
																<button
																	type="button"
																	className={styles.checklistAddItemButton}
																	onClick={() => addChecklistItem()}
																	aria-label={checklistAddItemLabel}
																>
																	{checklistAddItemLabel}
																</button>
															</div>
														</div>
													</li>
												) : null}
											{activeItems.map((item, index) => (
												<Draggable key={item.id} draggableId={item.id} index={index} disableInteractiveElementBlocking>
													{(dragProvided, snapshot) => {
														const dragStyle = dragProvided.draggableProps.style ?? {};
														return (
														<li
															ref={(node) => {
																dragProvided.innerRef(node);
																rowContainersRef.current.set(item.id, node);
															}}
															{...dragProvided.draggableProps}
														className={`${styles.checklistItem}${item.completed ? ` ${styles.checklistItemCompleted}` : ''}${activeChecklistRowId === item.id ? ` ${styles.checklistItemActive}` : ''}${quickDeleteVisible ? ` ${styles.checklistItemQuickDelete}` : ''}${item.parentId ? ` ${styles.childRow}` : ''}${snapshot.isDragging || (draggingParentId !== null && item.parentId === draggingParentId) ? ` ${styles.rowDragging}` : ''}${draggingParentId !== null && item.parentId === draggingParentId ? ` ${styles.childDraggingWithParent} ${styles.childHiddenDuringParentDrag}` : ''}${animatingCompletionById.get(item.id) === 'completing' ? ` ${styles.checklistItemCompleting}` : ''}${animatingCompletionById.get(item.id) === 'uncompleting' ? ` ${styles.checklistItemUncompleting}` : ''}`}
															aria-label={t('editors.dragHandle')}
															style={{
															...dragStyle,
															...(snapshot.isDropAnimating ? {
																transitionDuration: '180ms',
																transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
															} : null),
															}}
														>
															<button
																type="button"
																className={styles.dragHandle}
																aria-label={t('editors.dragHandle')}
																title={t('editors.dragHandle')}
																{...dragProvided.dragHandleProps}
																onMouseDown={preventHandleFocusSteal}
																onPointerDown={preventHandleFocusSteal}
															>
																<FontAwesomeIcon icon={faGripVertical} />
															</button>
															<ChecklistRowContent
																item={item}
																itemMap={checklistMapsById.get(item.id) ?? null}
																checklistArray={checklistArray}
																contentRef={(node) => setChecklistRowInputRef(item.id, node)}
																isActive={activeChecklistRowId === item.id}
																autoFocus={focusRowId === item.id}
																isProtectedFromEmptyBackspace={firstActiveItemId === item.id}
																placeholderText={checklistItemPlaceholder}
																removeLabel={checklistRemoveLabel}
																moveToEdge={handleMoveChecklistItemToEdge}
																moveToTopLabel={checklistMoveToTopLabel}
																moveToBottomLabel={checklistMoveToBottomLabel}
																caretVisibilityBottomInset={mobileKeyboardOpen ? keyboardVisibilityPaddingPx : 0}
																activate={activateChecklistRow}
																toggleCompleted={toggleChecklistCompleted}
																remove={removeChecklistItem}
																insertAfter={insertChecklistItemAfter}
																acceptSuggestion={acceptChecklistAutocompleteSuggestion}
																onTextChange={handleChecklistRowTextChange}
																autocompleteText={activeChecklistRowId === item.id ? activeChecklistAutocompleteText : ''}
																autocompleteSuffix={activeChecklistRowId === item.id ? activeChecklistAutocompleteSuffix : ''}
																autocompleteSuggestion={activeChecklistRowId === item.id ? activeChecklistAutocompleteSuggestion : null}
																acceptSuggestionLabel={checklistAcceptSuggestionLabel}
																setActiveEditor={setActiveChecklistRowEditor}
																onArrowUpAtBoundary={isCoarsePointer ? undefined : () => moveFocusToAdjacentChecklistRow(item.id, 'previous')}
																onArrowDownAtBoundary={isCoarsePointer ? undefined : () => moveFocusToAdjacentChecklistRow(item.id, 'next')}
																onNoteClick={props.onOpenNote}
																authUserId={props.authUserId}
																scrollToMentionNodeId={activeChecklistRowId === item.id && shouldForwardMentionScroll ? props.scrollToMentionNodeId : null}
																onScrollToMentionComplete={handleMentionScrollComplete}
																mentionRoleCache={mentionRoleCache}
																mentionContext={mentionContext}
																onSelfMentionInserted={handleChecklistSelfMentionInserted}
																findQuery={findQuery}
																findCurrentLocal={noteFind.localFor(`item:${item.id}`)}
															/>
														</li>
															);
														}}
												</Draggable>
											))}
											{dropProvided.placeholder}
										</ul>
									)}
								</Droppable>
							</DragDropContext>
							{activeItems.length > 0 ? (
								<ul className={styles.checklistComposer}>
									<li className={styles.checklistComposerRow}>
										<div className={styles.dragHandle} aria-hidden="true" />
										<div className={styles.checklistComposerActions}>
											<div className={styles.checklistComposerAction}>
												<input type="checkbox" className={styles.checklistCheckbox} checked={false} readOnly tabIndex={-1} aria-hidden="true" />
												<button
													type="button"
													className={styles.checklistAddItemButton}
													onClick={() => addChecklistItem()}
													aria-label={checklistAddItemLabel}
												>
													{checklistAddItemLabel}
												</button>
											</div>
										</div>
									</li>
								</ul>
							) : null}
							

						{completedItems.length > 0 ? (
							<section ref={completedSectionRef} className={styles.completedSection}>
								<button
									type="button"
									className={styles.completedToggle}
									onClick={() =>
										setShowCompleted((prev) => {
											const next = !prev;
											props.onShowCompletedChange?.(next);
											return next;
										})
								}
								>
									{showCompleted ? '▾' : '▸'} {completedItems.length} {t('editors.completedItems')}
								</button>
								{showCompleted ? (
									<ul className={`${styles.checklistList}${isChecklistDragActive ? ` ${styles.completedListHiddenDuringDrag}` : ''}`}>
											{completedRows.map(({ kind, item }) => kind === 'ghost' ? (
												<li key={`ghost-${item.id}`} className={`${styles.checklistItem} ${styles.checklistGhostItem}`} aria-hidden="true">
													<div className={`${styles.dragHandle} ${styles.dragHandleNonDraggable}`} aria-hidden="true" />
													<label className={styles.checklistCheckboxHitArea}>
														<input type="checkbox" className={styles.checklistCheckbox} checked={false} disabled readOnly tabIndex={-1} />
													</label>
													<div className={styles.checklistRowPreview}>
														{renderChecklistPreviewContent(item, renderRichPreview(getChecklistItemRichPreviewJson(checklistMapsById.get(item.id) ?? null), props.onOpenNote, liveAvatarLookup) || item.text || '\u00A0')}
													</div>
												</li>
											) : (
												<li
													key={item.id}
													ref={(node) => { rowContainersRef.current.set(item.id, node); }}
													className={`${styles.checklistItem}${item.completed ? ` ${styles.checklistItemCompleted}` : ''}${activeChecklistRowId === item.id ? ` ${styles.checklistItemActive}` : ''}${quickDeleteVisible ? ` ${styles.checklistItemQuickDelete}` : ''}${item.parentId ? ` ${styles.childRow}` : ''}${animatingCompletionById.get(item.id) === 'completing' ? ` ${styles.checklistItemCompleting}` : ''}${animatingCompletionById.get(item.id) === 'uncompleting' ? ` ${styles.checklistItemUncompleting}` : ''}`}
												>
													<div className={`${styles.dragHandle} ${styles.dragHandleNonDraggable}`} aria-hidden="true">
														<FontAwesomeIcon icon={faGripVertical} />
													</div>
													<ChecklistRowContent
														item={item}
														itemMap={checklistMapsById.get(item.id) ?? null}
														checklistArray={checklistArray}
														contentRef={(node) => setChecklistRowInputRef(item.id, node)}
														isActive={activeChecklistRowId === item.id}
														autoFocus={focusRowId === item.id}
														isProtectedFromEmptyBackspace={false}
														placeholderText={checklistItemPlaceholder}
														removeLabel={checklistRemoveLabel}
														moveToEdge={handleMoveChecklistItemToEdge}
														moveToTopLabel={checklistMoveToTopLabel}
														moveToBottomLabel={checklistMoveToBottomLabel}
														caretVisibilityBottomInset={mobileKeyboardOpen ? keyboardVisibilityPaddingPx : 0}
														activate={activateChecklistRow}
														toggleCompleted={toggleChecklistCompleted}
														remove={removeChecklistItem}
														insertAfter={insertChecklistItemAfter}
														acceptSuggestion={acceptChecklistAutocompleteSuggestion}
														onTextChange={handleChecklistRowTextChange}
														autocompleteText={activeChecklistRowId === item.id ? activeChecklistAutocompleteText : ''}
														autocompleteSuffix={activeChecklistRowId === item.id ? activeChecklistAutocompleteSuffix : ''}
														autocompleteSuggestion={activeChecklistRowId === item.id ? activeChecklistAutocompleteSuggestion : null}
														acceptSuggestionLabel={checklistAcceptSuggestionLabel}
														setActiveEditor={setActiveChecklistRowEditor}
															onArrowUpAtBoundary={isCoarsePointer ? undefined : () => moveFocusToAdjacentChecklistRow(item.id, 'previous')}
															onArrowDownAtBoundary={isCoarsePointer ? undefined : () => moveFocusToAdjacentChecklistRow(item.id, 'next')}
															onNoteClick={props.onOpenNote}
															authUserId={props.authUserId}
															scrollToMentionNodeId={activeChecklistRowId === item.id && shouldForwardMentionScroll ? props.scrollToMentionNodeId : null}
															onScrollToMentionComplete={handleMentionScrollComplete}
															mentionRoleCache={mentionRoleCache}
															mentionContext={mentionContext}
															onSelfMentionInserted={handleChecklistSelfMentionInserted}
															findQuery={findQuery}
															findCurrentLocal={noteFind.localFor(`item:${item.id}`)}
													/>
												</li>
											))}
									</ul>
								) : null}
							</section>
						) : null}
						</div>
					</section>
				) : null}

				{/* Keyboard-open branch:
				    When the keyboard is visible, the bottom dock/media handle must not exist in
				    layout at all. Rendering `null` here removes the footer from the document flow,
				    which prevents it from being scrolled into view behind the keyboard. */}
				{mobileKeyboardOpen ? null : <div className={styles.editorBottomArea}>
					<div className={isCoarsePointer ? styles.mobileChecklistMediaRow : undefined}>
						{showMobileHistoryFab ? (
							<div
								className={styles.mobileChecklistUndoFabCluster}
								onPointerDown={(event) => event.stopPropagation()}
								onClick={(event) => event.stopPropagation()}
							>
								<button
									type="button"
									className={styles.mobileChecklistUndoFabButton}
									onClick={type === 'checklist' ? handleChecklistPrimaryUndoNoFocus : handleTextUndoNoFocus}
									disabled={type === 'checklist' ? !canRunChecklistPrimaryUndo : !textHistoryState.canUndo}
									aria-label={type === 'checklist' ? (activeChecklistRowHistoryState.canUndo ? t('editors.undo') : t('editors.undoCheckbox')) : t('editors.undo')}
									title={type === 'checklist' ? (activeChecklistRowHistoryState.canUndo ? t('editors.undo') : t('editors.undoCheckbox')) : t('editors.undo')}
								>
									<FontAwesomeIcon icon={byPrefixAndName.fas.undo} />
								</button>
								<button
									type="button"
									className={styles.mobileChecklistUndoFabButton}
									onClick={type === 'checklist' ? handleChecklistPrimaryRedoNoFocus : handleTextRedoNoFocus}
									disabled={type === 'checklist' ? !canRunChecklistPrimaryRedo : !textHistoryState.canRedo}
									aria-label={type === 'checklist' ? (activeChecklistRowHistoryState.canRedo ? t('editors.redo') : t('editors.redoCheckbox')) : t('editors.redo')}
									title={type === 'checklist' ? (activeChecklistRowHistoryState.canRedo ? t('editors.redo') : t('editors.redoCheckbox')) : t('editors.redo')}
								>
									<FontAwesomeIcon icon={byPrefixAndName.fas.redo} />
								</button>
							</div>
						) : null}
						{isCoarsePointer ? (
							<div className={`${styles.mediaDockSlot}${isMediaSheetActive ? ` ${styles.mediaDockSlotActive}` : ''}`}>
								<section
									ref={mediaSheetRef}
									className={`${styles.mediaSheet}${mediaDockOpen ? ` ${styles.mediaSheetOpen}` : ''}${isMediaSheetDragging ? ` ${styles.mediaSheetDragging}` : ''}${!isMediaSheetActive ? ` ${styles.mediaSheetClosed}` : ''}`}
									aria-label={t('editors.mediaDock')}
									style={mediaSheetStyle}
									onTransitionEnd={handleMediaSheetTransitionEnd}
									onTouchStart={handleMediaSheetTapStart}
									onTouchEnd={handleMediaSheetTapEnd}
									onClick={(e) => e.stopPropagation()}
								>
									<button
										type="button"
										className={styles.mediaSheetHandle}
										onClick={handleToggleMediaDock}
										onTouchStart={handleMediaDockDragStart}
										onTouchMove={handleMediaDockDragMove}
										onTouchEnd={handleMediaDockDragEnd}
										onTouchCancel={handleMediaDockDragEnd}
										aria-label={t('editors.mediaDock')}
									>
										<span className={styles.mediaDockPill} aria-hidden="true" />
										<span className={styles.mediaDockLabel}>{t('editors.mediaDockLabel')}</span>
									</button>

									<header className={styles.mediaSheetHeader}>
										<div className={styles.mediaTabs} data-media-dock-tabs="true" role="tablist" aria-label={t('editors.mediaDockTabs')} onTouchStart={handleDockTabTouchStart}>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 0}
												className={`${styles.mediaTab}${mediaDockTab === 0 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(0, event)}
												onClick={() => setMediaDockTab(0)}
											>
												{t('editors.mediaTabMedia')}
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 1}
												className={`${styles.mediaTab}${mediaDockTab === 1 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(1, event)}
												onClick={() => setMediaDockTab(1)}
											>
												{t('editors.mediaTabLinks')}
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 2}
												className={`${styles.mediaTab}${mediaDockTab === 2 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(2, event)}
												onClick={() => setMediaDockTab(2)}
											>
												{t('editors.mediaTabDrawings')}
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={mediaDockTab === 3}
												className={`${styles.mediaTab}${mediaDockTab === 3 ? ` ${styles.mediaTabActive}` : ''}`}
												onTouchEnd={(event) => handleSelectMediaDockTabFromTouch(3, event)}
												onClick={() => setMediaDockTab(3)}
											>
												{t('editors.mediaTabDocuments')}
											</button>
										</div>
										<button
											type="button"
											className={styles.mediaSheetClose}
											onPointerUp={closeMediaDockFromPointerEvent}
											onClick={closeMediaDock}
											aria-label={t('common.close')}
										>
											✕
										</button>
									</header>

									<div className={styles.mediaSheetBody} onTouchStart={handleMediaSheetTouchStart} onTouchEnd={handleMediaSheetTouchEnd}>
										<div key={`media-panel-${mediaDockTab}`} className={styles.mediaPanel} role="tabpanel">
											{renderMediaDockPanel()}
										</div>
									</div>
								</section>
							</div>
						) : null}
					</div>

					<nav className={`${styles.bottomDock}${type === 'checklist' ? ` ${styles.bottomDockCompact}` : ''}`} aria-label={t('editors.bottomDock')} onTouchEndCapture={handleBottomDockTouchEnd}>
						<div className={styles.bottomDockLeft}>
							<button
								type="button"
								className={`${styles.bottomDockButton}${type === 'checklist' ? ` ${styles.bottomDockButtonCompact}` : ''}`}
								aria-label={t('editors.dockAction')}
								onClick={(e) => {
									dismissEditorOverlayFocus();
									// Capture the trigger button's rect so the desktop popover can anchor
									// to it. (On mobile this is ignored since the menu is a sheet.)
									setMoreMenuAnchorRect(e.currentTarget.getBoundingClientRect().toJSON());
									setIsMoreMenuOpen(true);
								}}
							>
								<FontAwesomeIcon icon={faEllipsisVertical} />
							</button>
							<button
								type="button"
								className={`${styles.bottomDockButton}${type === 'checklist' ? ` ${styles.bottomDockButtonCompact}` : ''}`}
								aria-label={t('noteColors.dialogTitle')}
								onClick={handleOpenColorPicker}
								disabled={readOnly}
							>
								<FontAwesomeIcon icon={faPalette} />
							</button>
							<button
								type="button"
								className={`${styles.bottomDockButton}${type === 'checklist' ? ` ${styles.bottomDockButtonCompact}` : ''}`}
								aria-label={t('noteMenu.addReminder')}
								onClick={() => props.onAddReminder?.()}
								disabled={!props.onAddReminder}
							>
								<FontAwesomeIcon icon={faBell} />
							</button>
							<button type="button" className={`${styles.bottomDockButton}${type === 'checklist' ? ` ${styles.bottomDockButtonCompact}` : ''}`} aria-label={t('noteMenu.addCollaborator')} onClick={() => props.onAddCollaborator?.()} disabled={!props.onAddCollaborator}>
								<FontAwesomeIcon icon={faUserPlus} />
							</button>
							<button type="button" className={`${styles.bottomDockButton}${type === 'checklist' ? ` ${styles.bottomDockButtonCompact}` : ''}`} aria-label={t('noteMenu.addImage')} onClick={handleOpenImageFromMediaDock} disabled={!props.onAddImage}>
								<FontAwesomeIcon icon={faImage} />
							</button>
							<button
								type="button"
								className={styles.mediaDockText}
								data-note-editor-media-dock-trigger="true"
								onClick={handleToggleMediaDock}
								aria-label={t('editors.mediaDock')}
							>
								{t('editors.mediaDockLabel')}
							</button>
						</div>
						{isCoarsePointer ? <div className={styles.bottomDockRightActions}>{renderEditorActions()}</div> : null}
					</nav>
				</div>}
				<div
					className={styles.editorBlockLayer}
					// Inline, not the .editorBlockLayerDragging class — an inline style always
					// wins regardless of any class-specificity/cascade question, which a
					// plain class toggle doesn't guarantee. Suspected root cause of the
					// "blur doesn't track a slow drag down after releasing at fully open"
					// bug: the class-based suppression wasn't reliably beating whatever
					// transition was still active in that specific case, so the blur eased
					// toward each rapidly-changing drag target via the normal 220ms
					// transition instead of tracking live — invisible on a fast flick (over
					// before it matters), visible on a slow drag (visibly lags, then
					// "catches up" once the finger settles, reading as a sudden fade).
					style={isMediaSheetDragging ? { transition: 'none' } : undefined}
					aria-hidden="true"
					onPointerDown={handleInteractionGuardEvent}
					onPointerUp={handleInteractionGuardEvent}
					onMouseDown={handleInteractionGuardEvent}
					onMouseUp={handleInteractionGuardEvent}
					onTouchStart={handleInteractionGuardEvent}
					onTouchEnd={handleInteractionGuardEvent}
					onClick={handleInteractionGuardEvent}
				/>
			</section>

			{/* Keyboard-open branch:
			    The mobile media sheet is also removed while typing. Even if it is visually off
			    screen, keeping it mounted would preserve extra mobile footer affordances that can
			    interfere with the simplified keyboard-open editing layout. */}
			{!isCoarsePointer ? <aside
				ref={mediaFlyoutRef}
				className={`${styles.mediaFlyout}${mediaDockOpen ? ` ${styles.mediaFlyoutOpen}` : ''}`}
				onClick={(e) => e.stopPropagation()}
				aria-hidden={!mediaDockOpen}
				style={mediaDockThemeStyle}
			>
					<header className={styles.mediaFlyoutHeader}>
						<div className={styles.mediaTabs} data-media-dock-tabs="true" role="tablist" aria-label={t('editors.mediaDockTabs')}>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 0}
								className={`${styles.mediaTab}${mediaDockTab === 0 ? ` ${styles.mediaTabActive}` : ''}`}
								onClick={() => setMediaDockTab(0)}
							>
								{t('editors.mediaTabMedia')}
							</button>
							<button
								type="button"
								data-note-editor-media-dock-trigger="true"
								role="tab"
								aria-selected={mediaDockTab === 1}
								className={`${styles.mediaTab}${mediaDockTab === 1 ? ` ${styles.mediaTabActive}` : ''}`}
								onClick={() => setMediaDockTab(1)}
							>
								{t('editors.mediaTabLinks')}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 2}
								className={`${styles.mediaTab}${mediaDockTab === 2 ? ` ${styles.mediaTabActive}` : ''}`}
								onClick={() => setMediaDockTab(2)}
							>
								{t('editors.mediaTabDrawings')}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={mediaDockTab === 3}
								className={`${styles.mediaTab}${mediaDockTab === 3 ? ` ${styles.mediaTabActive}` : ''}`}
								onClick={() => setMediaDockTab(3)}
							>
								{t('editors.mediaTabDocuments')}
							</button>
						</div>
						<button
							type="button"
							className={styles.mediaFlyoutClose}
							onPointerUp={closeMediaDockFromPointerEvent}
							onClick={closeMediaDock}
							aria-label={t('common.close')}
						>
							✕
						</button>
					</header>
					<div className={styles.mediaFlyoutBody}>
						<div key={`media-panel-${mediaDockTab}`} className={styles.mediaPanel} role="tabpanel">
							{renderMediaDockPanel()}
						</div>
					</div>
			</aside> : null}
		{/* Only mount the menu while open so its side-effects are scoped:
		    - mobile history/back-button handling
		    - mobile scroll locking + initial-touch suppression */}
		{isMoreMenuOpen ? (
			<NoteCardMoreMenu
				noteType={type}
				anchorRect={moreMenuAnchorRect}
				isPinned={isPinned}
				onClose={() => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
				}}
				onTogglePin={props.onTogglePin ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onTogglePin?.();
				} : undefined}
				onAddCollaborator={props.onAddCollaborator ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onAddCollaborator?.();
				} : undefined}
				onAddImage={props.onAddImage ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onAddImage?.();
				} : undefined}
				onSelectBannerImage={!readOnly ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					setIsBannerPickerOpen(true);
				} : undefined}
				onAddDocument={!readOnly ? handleOpenDocumentsFromMoreMenu : undefined}
				onAddDrawing={props.onAddDrawing ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onAddDrawing?.();
				} : undefined}
				onAddReminder={props.onAddReminder ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onAddReminder?.();
				} : undefined}
				onAddToCollection={props.onAddToCollection ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onAddToCollection?.();
				} : undefined}
				onAddLabels={props.onAddLabels ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					props.onAddLabels?.();
				} : undefined}
				onAddUrlPreview={!readOnly ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					handleCreateUrlPreview();
				} : undefined}
				onCheckAll={type === 'checklist' && !readOnly && normalizedItems.length > 0 ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					checkAllChecklistItems();
				} : undefined}
				onUncheckAll={type === 'checklist' && !readOnly && normalizedItems.length > 0 ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					uncheckAllChecklistItems();
				} : undefined}
				onRemoveCompleted={type === 'checklist' && !readOnly && completedItems.length > 0 ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					removeCompletedItems();
				} : undefined}
				isArchived={readArchiveState(props.doc).archived}
				onToggleArchived={readOnly ? undefined : props.onToggleArchived}
				isSharedWithMe={props.noteId.startsWith('shared-placement:')}
				onTrash={!readOnly ? () => {
					setIsMoreMenuOpen(false);
					setMoreMenuAnchorRect(null);
					void props.onDelete(props.noteId);
				} : undefined}
			/>
		) : null}

		<NoteColorPickerModal
			isOpen={isColorPickerOpen}
			themeId={props.themeId}
			selectedToken={colorToken}
			onClose={() => setIsColorPickerOpen(false)}
			onSelect={handleSelectNoteColor}
		/>
		<NoteBannerPickerModal
			isOpen={isBannerPickerOpen}
			themeId={props.themeId}
			selectedFileName={noteBannerFile}
			showingDefault={bannerDefaultsOn && !hasChosenBanner}
			onClose={() => setIsBannerPickerOpen(false)}
			onSelect={(fileName) => {
				// Per-user, never into the note's shared metadata — see readEffectiveNoteBannerFile.
				saveUserNoteBannerFile(getDeviceId(), props.noteId, fileName);
				writeNoteBannerWarmCacheFile(props.noteId, fileName);
				setIsBannerPickerOpen(false);
			}}
		/>

		{/* Floating keyboard toolbar + occlusion backdrop:
		    The editor shell stops at `keyboard.visibleBottom`, so the remaining layout
		    viewport below that edge must be explicitly covered while the mobile keyboard
		    animates in. Otherwise the underlying notes grid can flash through. */}
		{mobileKeyboardOpen ? createPortal(
			<>
				<div className={styles.keyboardOcclusion} style={{ top: `${keyboard.visibleBottom}px` }} />
				<div
					className={styles.floatingToolbar}
					style={{ top: `${keyboard.visibleBottom}px`, transform: 'translateY(-100%)' }}
				>
					{type === 'text' && clipboardStatusMessage ? <div className={styles.selectionCopyToast} role="status" aria-live="polite">{clipboardStatusMessage}</div> : null}
					<RichTextToolbar
						editor={type === 'text' ? textEditor : activeChecklistRowEditor}
						variant={type === 'text' ? 'full' : 'minimal'}
						compact
						toolbarMode={props.toolbarMode}
						hideStrikeButton={type === 'checklist'}
						applyInlineFormattingToWholeEditor={type === 'checklist'}
						preferEditorUndoRedo={type === 'checklist'}
						onCreateUrlPreview={handleCreateUrlPreview}
						noteAutoScrollEnabled={noteAutoScrollEnabled}
						onToggleNoteAutoScroll={handleToggleNoteAutoScroll}
						showMarkdownToggleEnabled={type === 'text' ? props.showMarkdownToggleEnabled : undefined}
						isMarkdownSourceView={isMarkdownSourceView}
						onToggleMarkdownSourceView={handleToggleMarkdownSourceView}
						onUndoCheckbox={type === 'checklist' && !readOnly ? undoCheckboxChange : undefined}
						onRedoCheckbox={type === 'checklist' && !readOnly ? redoCheckboxChange : undefined}
						checkboxUndoAvail={type === 'checklist' ? checkboxUndoAvail : undefined}
						checkboxRedoAvail={type === 'checklist' ? checkboxRedoAvail : undefined}
						onMakeChecklistCount={type === 'checklist' && activeChecklistRowItem && !isChecklistCountItem(activeChecklistRowItem) ? makeActiveChecklistCount : undefined}
						onIncrementChecklistCount={type === 'checklist' && activeChecklistCountItem ? incrementActiveChecklistCount : undefined}
						onDecrementChecklistCount={type === 'checklist' && activeChecklistCountItem ? decrementActiveChecklistCount : undefined}
						onRemoveChecklistCount={type === 'checklist' && activeChecklistCountItem ? removeActiveChecklistCount : undefined}
						collapsibleHeadingNoteId={type === 'text' ? props.noteId : undefined}
					/>
				</div>
			</>,
			document.body
		) : null}
		</div>
	);
}
