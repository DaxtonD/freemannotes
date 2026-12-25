import React from 'react';
import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faBell,
	faEllipsisVertical,
	faImage,
	faPalette,
	faRotateLeft,
	faThumbtack,
	faUserPlus,
	faNoteSticky,
	faListCheck,
	faPencil,
	faLock,
} from '@fortawesome/free-solid-svg-icons';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import type { ChecklistItem } from '../../core/bindings';
import { getChecklistCountPrefix, normalizeChecklistCountValue } from '../../core/checklistCounts';
import { highlightReactStyle } from '../../core/highlightColors';
import { normalizeChecklistHierarchy, sortCompletedChecklistItemsByRecency, toggleChecklistItemCompleted } from '../../core/checklistHierarchy';
import { buildCollapsibleHeadingLayout } from '../../core/collapsibleRichHeadings';
import { getCollapsedRichHeadingPrefsForNoteVersion, getSavedRichHeadingCollapsed, subscribeCollapsedRichHeadingPrefsForNote } from '../../core/collapsibleHeadingPreferences';
import { recordHeadingCollapseDebug } from '../../core/collapsibleHeadingCollapseDebug';
import { getDeviceId } from '../../core/deviceId';
import {
	isNoteCardDragMediaRetentionActive,
	retainNoteCardDragMediaBlobUrls,
} from '../../core/noteCardDragMediaRetention';
import {
	buildDrawingPlaceholderDataUrl,
	getDrawingThumbnailCacheKey,
	getDrawingThumbnailVersion,
	peekLatestDrawingThumbnail,
	peekDrawingThumbnail,
	readCachedDrawingThumbnail,
	readLatestCachedDrawingThumbnail,
	renderDrawingThumbnail,
	type DrawingPlaceholderOptions,
} from '../../core/drawingThumbnails';
import { subscribeAttachedDrawingAccessRecovered } from '../../core/attachedDrawingAccessRecovery';
import {
	filterRemoteNoteImagesByPendingDeletes,
	getCachedRemoteNoteImages,
	hasCachedRemoteNoteImages,
	getNoteMediaChangedEventName,
	readQueuedNoteImageDeletions,
	readQueuedNoteImages,
	readStoredNoteImagePreviewRows,
	readStoredRemoteNoteImages,
	refreshRemoteNoteImages,
} from '../../core/noteMediaStore';
import { getExternalLinkRel, getExternalLinkTarget } from '../../core/externalLinks';
import type { NoteChangeChipRow } from '../../core/noteChangeChips';
import { NoteChangeOverlay, type NoteChangeOverlayKind } from './NoteChangeOverlay';
import { useI18n } from '../../core/i18n';
import { extractNoteLinksFromDoc, removeNotePreviewLinkFromDoc } from '../../core/noteLinks';
import { syncNoteLinksForDoc } from '../../core/noteLinkStore';
import { getReminderCardTier } from '../../core/reminderUrgency';
import {
	createRichTextDocFromPlainText,
	getChecklistItemPlainText,
	getChecklistItemRichPreviewJson,
	getTextNoteRichPreviewJson,
	replaceRichFragmentFromJson,
	TEXT_NOTE_RICH_FIELD,
} from '../../core/richText';
import {
	getNoteCardCompletedExpanded,
	setNoteCardCompletedExpanded,
} from '../../core/noteCardCompletedExpansion';
import { readEffectiveNoteColorToken, resolveThemeNoteColorModel } from '../../core/noteColors';
import { useLiveAvatarUrlLookup } from '../../core/liveUserAvatarCache';
import { useBannerColorsCard } from '../../core/noteBannerCardColors';
import { useDisplayedNoteBannerFile } from '../../core/noteBannerDefaults';
import { resolveNoteBannerReadableColors, useNoteBannerReadableColors } from '../../core/noteBannerReadability';
import { getNoteBannerPresentationStyle, transformNoteBannerSampleColor, useThemedNoteBannerImageUrl } from '../../core/noteBannerTheme';
import type { NoteLinkRecord } from '../../core/noteLinkApi';
import { getUserNoteColorToken, hasUserNoteColorPref, saveUserNoteColorToken, subscribeNoteColorPrefs } from '../../core/noteColorPreferences';
import { readDrawingLinkState, type NoteType } from '../../core/noteModel';
import type { ThemeId } from '../../core/theme';
import type { NoteCardBannerTitlePosition } from '../../core/deviceAppearancePreferences';
import { updateUserPreferences } from '../../core/userDevicePreferencesApi';
import { useDeniedNoteIds } from '../../core/references/noteAccessCache';
import { formatRelativeReminderDate } from '../../core/relativeDate';
import { NoteLinkPanel } from '../NoteLinks/NoteLinkPanel';
import { NoteColorPickerModal } from './NoteColorPickerModal';
import {
	NOTE_CARD_DIAG_REGISTRY_ENABLED,
	nextNoteCardMountId,
	recordNoteCardMountTrace,
	registerNoteCardDiag,
	unregisterNoteCardDiag,
} from '../../core/noteCardDiagnostics';
import styles from './NoteCard.module.css';
import { CardMentionChip, MentionDocContext } from '../References/CardMentionChip';

export type NoteCardProps = {
	noteId: string;
	docId?: string;
	authUserId?: string | null;
	themeId: ThemeId;
	doc: Y.Doc;
	metaChips?: React.ReactNode;
	canEdit?: boolean;
	hasPendingSync?: boolean;
	isPinned?: boolean;
	reminderAt?: string | null;
	isMoreMenuOpen?: boolean;
	onOpen?: () => void;
	onMoreMenu?: (anchorRect?: { top: number; left: number; width: number; height: number } | null) => void;
	onAddReminder?: () => void;
	/** Called when the user taps the restore button overlay on a trashed card. */
	onRestoreNote?: () => void;
	/** When true, renders the card with trash-view treatment: dimmed, blurred content, chips disabled, and a centered restore overlay. */
	isTrashView?: boolean;
	onAddCollaborator?: () => void;
	onAddImage?: () => void;
	shouldSuppressOpen?: () => boolean;
	dragHandleRef?: (node: HTMLDivElement | null) => void;
	dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
	useWholeCardDragHandle?: boolean;
	maxCardHeightPx?: number;
	// Clamped note-card text-size preference (App.tsx's clampFontScale), the same
	// value driving the --note-card-font-scale CSS var. Passed as a real prop
	// rather than read back off the DOM because collapsedChecklistLineHeightPx
	// needs to RECOMPUTE when the preference changes: a mount-only DOM read
	// freezes the row pitch at whatever scale happened to be active when the card
	// mounted, which then under-counts every checklist budget after a text-size
	// change and clips the completed row / URL preview off the bottom of the card.
	noteCardFontScale?: number;
	forcedHeightPx?: number;
	allowChecklistItemInteractions?: boolean;
	allowLinkInteractions?: boolean;
	allowCompletedItemInteractions?: boolean;
	suppressContentInteractions?: boolean;
	initialLinkRecords?: readonly NoteLinkRecord[];
	preserveControlShell?: boolean;
	debugTransitionTraceId?: string | null;
	bannerTitlePosition?: NoteCardBannerTitlePosition;
	loadDrawingDoc?: (drawingId: string) => Promise<Y.Doc | null>;
	/**
	 * Who changed this note since the user last looked, already resolved to names and avatars by
	 * `buildNoteChangeChipRow`. Absent (the overwhelmingly common case) means no treatment at all.
	 *
	 * Built upstream rather than here so the grid can produce one stable object per changed card:
	 * GridNoteCard is memoised on prop identity, and a fresh row object per render would defeat
	 * that for every card in the grid.
	 */
	changeChipRow?: NoteChangeChipRow | null;
	/** 'removed' turns the annotation into a tombstone - see NoteChangeOverlay. */
	changeChipKind?: NoteChangeOverlayKind;
	changeChipRemovedLabel?: string;
	changeChipRemovedFallbackLabel?: string;
	/** Reads "Changed by Alice, Bob" - appended to the card's aria-label. */
	changeChipLabel?: string;
	/** Title text for the "+2" chip, e.g. "2 more people". */
	changeChipOverflowLabel?: string;
};

type NoteCardImagePreview = {
	id: string;
	url: string;
};

type NoteCardChecklistItem = ChecklistItem & { richContent: JSONContent | null; completedAt: number | null };

type NoteCardStyle = React.CSSProperties & {
	'--note-color-card-bg'?: string;
	'--note-color-header-bg'?: string;
	'--note-color-border'?: string;
	'--note-color-text'?: string;
	'--note-color-muted'?: string;
	'--note-color-accent'?: string;
	'--note-card-banner-highlight'?: string;
	'--note-card-collapsed-checklist-height'?: string;
	'--note-card-expanded-checklist-max-height'?: string;
};

/**
 * offsetHeight PLUS vertical margins.
 *
 * offsetHeight excludes margins, which quietly broke every checklist height
 * calculation: `.header` carries `margin: -1px -1px 6px -1px`, so it occupies 5
 * more vertical pixels than it measures. The card reserved 5px less than its own
 * chrome actually needs, and whatever rendered last — the completed-items row, or
 * a URL preview — had that much shaved off the bottom by contentRegion's
 * overflow:hidden. Always measure flex children this way when the number is going
 * to be summed into a height budget.
 */
function outerHeightWithMarginsPx(el: HTMLElement | null): number {
	if (!el || typeof window === 'undefined') return el?.offsetHeight ?? 0;
	const style = window.getComputedStyle(el);
	return el.offsetHeight
		+ (Number.parseFloat(style.marginTop || '0') || 0)
		+ (Number.parseFloat(style.marginBottom || '0') || 0);
}

function estimateInitialChecklistRailHeight(linkCount: number): number {
	if (linkCount <= 0) return 0;
	const visibleCount = Math.max(1, Math.min(3, Math.floor(linkCount)));
	return visibleCount * 56;
}

function renderChecklistCardContent(item: ChecklistItem, content: React.ReactNode): React.ReactNode {
	const prefix = getChecklistCountPrefix(item);
	if (!prefix) return content;
	const prefixNode = <span className={styles.checklistCountPrefix}>{prefix}</span>;
	if (Array.isArray(content) && content.length > 0) {
		const [firstNode, ...rest] = content;
		if (React.isValidElement(firstNode)) {
			const firstElement = firstNode as React.ReactElement<{ children?: React.ReactNode }>;
			return [
				React.cloneElement(firstElement, {
					children: <>{prefixNode}{firstElement.props.children}</>,
				}),
				...rest,
			];
		}
	}
	if (React.isValidElement(content)) {
		const element = content as React.ReactElement<{ children?: React.ReactNode }>;
		return React.cloneElement(element, {
			children: <>{prefixNode}{element.props.children}</>,
		});
	}
	return <>{prefixNode}{content}</>;
}

// Note cards are opened from pointer-up, so claim the active touch gesture at module
// scope and suppress competing touches until the first gesture resolves.
let activeTouchOpenGesturePointerId: number | null = null;
let activeTouchOpenGestureStartedAt = 0;

function isInteractiveTarget(target: EventTarget | null): boolean {
	if (!target || !(target instanceof HTMLElement)) return false;
	return Boolean(target.closest('input, button, textarea, select, a, [role="textbox"]'));
}

function isCoarsePointerDevice(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	return window.matchMedia('(pointer: coarse)').matches;
}

function isElementLayoutMeasurable(element: HTMLElement | null): element is HTMLElement {
	if (!element) return false;
	if (element.getClientRects().length === 0) return false;
	const rect = element.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

function suppressNextDocumentCompatibilityMouseEvents(): void {
	// Mobile browsers often dispatch compatibility mouse events after touch:
	// `mousedown` -> `mouseup` -> `click`.
	// If we open the editor overlay on pointer-up, those can land on the newly
	// mounted editor ("click-through"), selecting text/focusing controls.
	//
	// Suppress these events briefly, in capture phase.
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
	// Cleanup shortly after the synthetic sequence would fire.
	timeoutId = window.setTimeout(() => cleanup(), 500);
}

function triggerLongPressHaptic(): void {
	if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
	try {
		navigator.vibrate(12);
	} catch {
		// Ignore environments that reject haptic requests.
	}
}

// Subscribe to an optional Y.Text and always return a string snapshot.
function useOptionalYTextValue(getYText: () => Y.Text | null): string {
	return React.useSyncExternalStore(
		(onStoreChange) => {
			const ytext = getYText();
			if (!ytext) return () => {};
			const observer = (): void => onStoreChange();
			ytext.observe(observer);
			return () => ytext.unobserve(observer);
		},
		() => getYText()?.toString() ?? '',
		() => getYText()?.toString() ?? ''
	);
}

// Read a metadata field from Y.Map with live updates.
function useMetadataString(metadata: Y.Map<any>, key: string): string {
	return React.useSyncExternalStore(
		(onStoreChange) => {
			const observer = (): void => onStoreChange();
			metadata.observe(observer);
			return () => metadata.unobserve(observer);
		},
		() => String(metadata.get(key) ?? ''),
		() => String(metadata.get(key) ?? '')
	);
}

// Subscribe to checklist binding updates from Y.Array.
function materializeChecklistItems(yarray: Y.Array<Y.Map<any>>): readonly NoteCardChecklistItem[] {
	return yarray
		.toArray()
		.map((m) => ({
			id: String(m.get('id') ?? ''),
			text: getChecklistItemPlainText(m),
			richContent: getChecklistItemRichPreviewJson(m),
			completed: Boolean(m.get('completed')),
			completedAt: Number.isFinite(Number(m.get('completedAt'))) ? Number(m.get('completedAt')) : null,
			parentId:
				typeof m.get('parentId') === 'string' && String(m.get('parentId')).trim().length > 0
					? String(m.get('parentId')).trim()
					: null,
			countValue: normalizeChecklistCountValue(m.get('countValue')),
		}))
		.filter((item) => item.id.length > 0 && item.text.trim().length > 0);
}

function useTextNoteRichPreview(doc: Y.Doc, plainText: string): JSONContent {
	const cacheRef = React.useRef<{
		signature: string;
		value: JSONContent;
	} | null>(null);

	return React.useSyncExternalStore(
		(onStoreChange) => {
			// RAF-throttle: coalesce rapid Yjs transactions (e.g. held backspace) into
			// at most one React re-render per frame, preventing "Maximum update depth
			// exceeded" from N×onStoreChange calls within a single synchronous flush.
			let rafId = 0;
			const observer = (): void => {
				cancelAnimationFrame(rafId);
				rafId = requestAnimationFrame(() => onStoreChange());
			};
			doc.on('afterTransaction', observer);
			return () => {
				doc.off('afterTransaction', observer);
				cancelAnimationFrame(rafId);
			};
		},
		() => {
			const nextValue = getTextNoteRichPreviewJson(doc) ?? createRichTextDocFromPlainText(plainText, 'full');
			const signature = JSON.stringify(nextValue);
			// useSyncExternalStore must return the same snapshot object when content has
			// not changed, otherwise React treats every render as a fresh update cycle.
			if (cacheRef.current && cacheRef.current.signature === signature) {
				return cacheRef.current.value;
			}
			cacheRef.current = { signature, value: nextValue };
			return nextValue;
		},
		() => {
			const nextValue = getTextNoteRichPreviewJson(doc) ?? createRichTextDocFromPlainText(plainText, 'full');
			const signature = JSON.stringify(nextValue);
			if (cacheRef.current && cacheRef.current.signature === signature) {
				return cacheRef.current.value;
			}
			cacheRef.current = { signature, value: nextValue };
			return nextValue;
		}
	);
}

function getSafeHref(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const href = value.trim();
	if (!href || /^javascript:/i.test(href) || href.startsWith('#')) return undefined;
	return href;
}

function getTextAlignStyle(node: JSONContent): React.CSSProperties | undefined {
	const textAlign = typeof (node.attrs as { textAlign?: unknown } | undefined)?.textAlign === 'string'
		? (String((node.attrs as { textAlign?: string }).textAlign) as React.CSSProperties['textAlign'])
		: undefined;
	return textAlign ? { textAlign } : undefined;
}

function getHeadingLevel(node: JSONContent): 3 | 4 | 5 | 6 {
	const level = Number((node.attrs as { level?: unknown } | undefined)?.level ?? 3);
	if (level <= 3) return 3;
	if (level === 4) return 4;
	if (level === 5) return 5;
	return 6;
}


function getTaskItemChecked(node: JSONContent): boolean {
	const attrs = (node.attrs as { checked?: unknown; ['data-checked']?: unknown } | undefined) ?? {};
	if (typeof attrs.checked === 'boolean') return attrs.checked;
	if (typeof attrs['data-checked'] === 'string') return attrs['data-checked'] === 'true';
	return false;
}

function extractPlainTextFromNode(node: JSONContent | null | undefined): string {
	if (!node) return '';
	if (node.type === 'text') return node.text ?? '';
	if (node.type === 'hardBreak') return '\n';
	if (!Array.isArray(node.content) || node.content.length === 0) return '';
	return node.content.map((child) => extractPlainTextFromNode(child)).join('');
}

function extractPlainTextFromNodes(nodes: readonly JSONContent[] | null | undefined): string {
	if (!Array.isArray(nodes) || nodes.length === 0) return '';
	return nodes.map((node) => extractPlainTextFromNode(node)).join('').replace(/\s+/g, ' ').trim();
}

function isTextNoteContentEmpty(content: string, richContent: JSONContent, _noteId: string): boolean {
	if (content.trim().length > 0) return false;
	// Empty TipTap docs still render a placeholder paragraph (<br />), so inspect
	// plain text instead of React preview nodes when deciding media-only cards.
	return extractPlainTextFromNode(richContent).length === 0;
}

function isChecklistContentEmpty(items: readonly NoteCardChecklistItem[], _noteId: string): boolean {
	if (items.length === 0) return true;
	return items.every((item) => {
		if (item.text.trim().length > 0) return false;
		return extractPlainTextFromNode(item.richContent ?? createRichTextDocFromPlainText(item.text)).length === 0;
	});
}

type NoteCardImagePreviewSource = {
	id: string;
	url: string | null;
	blob: Blob | null;
};

function buildNoteCardImagePreviewSources(args: {
	remoteImages: readonly { id: string; thumbnailUrl?: string | null; originalUrl?: string | null }[];
	queuedRows: readonly { id: string; operationType?: string; blob?: Blob | null; sourceUrl?: string | null }[];
	previewRows: readonly { id: string; kind: 'remote' | 'queued'; remoteImageId?: string | null; thumbnailBlob?: Blob | null }[];
}): readonly NoteCardImagePreviewSource[] {
	const previewByRemoteId = new Map(
		args.previewRows
			.filter((row) => row.kind === 'remote' && row.remoteImageId)
			.map((row) => [String(row.remoteImageId), row] as const)
	);
	const previewByQueuedId = new Map(
		args.previewRows
			.filter((row) => row.kind === 'queued')
			.map((row) => [row.id, row] as const)
	);
	const results: NoteCardImagePreviewSource[] = [];
	for (const image of args.remoteImages) {
		const previewRow = previewByRemoteId.get(image.id);
		results.push({
			id: image.id,
			url: String(image.thumbnailUrl || image.originalUrl || '').trim() || null,
			blob: previewRow?.thumbnailBlob instanceof Blob ? previewRow.thumbnailBlob : null,
		});
	}
	for (const row of args.queuedRows) {
		if (row.operationType === 'delete') continue;
		if (results.some((entry) => entry.id === row.id)) continue;
		const previewRow = previewByQueuedId.get(row.id);
		results.push({
			id: row.id,
			url: typeof row.sourceUrl === 'string' && row.sourceUrl.trim().length > 0 ? row.sourceUrl.trim() : null,
			blob: row.blob instanceof Blob
				? row.blob
				: previewRow?.thumbnailBlob instanceof Blob
					? previewRow.thumbnailBlob
					: null,
		});
	}
	return results.slice(0, 4);
}

function mapNoteCardImagePreviews(sources: readonly NoteCardImagePreviewSource[], objectUrls: string[]): readonly NoteCardImagePreview[] {
	const nextObjectUrls: string[] = [];
	const previews: NoteCardImagePreview[] = [];
	for (const source of sources) {
		let url = source.url?.trim() ?? '';
		if (!url && source.blob instanceof Blob) {
			url = URL.createObjectURL(source.blob);
			nextObjectUrls.push(url);
		}
		if (url.length > 0) {
			previews.push({ id: source.id, url });
		}
	}
	objectUrls.splice(0, objectUrls.length, ...nextObjectUrls);
	return previews;
}

function applyMarks(node: JSONContent, content: React.ReactNode, key: string, allowLinkInteraction: boolean): React.ReactNode {
	let result = content;
	for (const [index, mark] of (node.marks ?? []).entries()) {
		if (mark.type === 'bold') result = <strong key={`${key}:bold:${index}`}>{result}</strong>;
		if (mark.type === 'italic') result = <em key={`${key}:italic:${index}`}>{result}</em>;
		if (mark.type === 'underline') result = <u key={`${key}:underline:${index}`}>{result}</u>;
		if (mark.type === 'strike') result = <s key={`${key}:strike:${index}`}>{result}</s>;
		if (mark.type === 'code') result = <code key={`${key}:code:${index}`} className={styles.richInlineCode}>{result}</code>;
		if (mark.type === 'highlight') {
			const color = (mark.attrs as { color?: string } | undefined)?.color;
			result = <mark key={`${key}:highlight:${index}`} className={styles.richHighlight} style={highlightReactStyle(color)}>{result}</mark>;
		}
		if (mark.type === 'link') {
			const href = getSafeHref((mark.attrs as { href?: unknown } | undefined)?.href);
			result = href && allowLinkInteraction ? (
				<a key={`${key}:link:${index}`} className={styles.richLink} href={href} target={getExternalLinkTarget()} rel={getExternalLinkRel()}>
					{result}
				</a>
			) : <span key={`${key}:link:${index}`} className={styles.richLink}>{result}</span>;
		}
	}
	return result;
}

function cardNoteTypeIcon(noteType?: string | null): IconDefinition {
	switch (noteType) {
		case 'checklist': return faListCheck;
		case 'drawing':   return faPencil;
		case 'reminder':  return faBell;
		default:          return faNoteSticky;
	}
}

const CARD_MENTION_CLASSES = {
	chip: styles.richReferenceChip,
	avatar: styles.richReferenceChipAvatar,
	status: styles.richReferenceChipStatus,
	invited: styles.richReferenceChipInvited,
	noAccess: styles.richReferenceChipNoAccess,
};

function renderInlineNodes(nodes: readonly JSONContent[], keyPrefix: string, allowLinkInteraction: boolean, deniedNoteIds?: Set<string>, liveAvatarLookup?: ReadonlyMap<string, string | null>): React.ReactNode[] {
	return nodes.flatMap((node, index) => {
		const key = `${keyPrefix}:${index}`;
		if (node.type === 'hardBreak') return [<br key={key} />];
		if (node.type === 'reference') {
			const label     = String(node.attrs?.label ?? '').trim();
			if (!label) return [];
			const refType   = node.attrs?.type;
			const noteType  = node.attrs?.noteType ?? null;
			const userId    = node.attrs?.id ?? null;
			const storedUrl = node.attrs?.avatarUrl ?? null;
			const avatarUrl = (liveAvatarLookup && userId ? (liveAvatarLookup.get(userId) ?? storedUrl) : storedUrl);
			const isNote    = refType === 'note';
			const isUser    = refType === 'user';
			const noteId    = node.attrs?.id ?? null;
			const isDenied  = isNote && !!noteId && !!deniedNoteIds?.has(noteId);
			if (isUser && userId) {
				return [<CardMentionChip key={key} userId={userId} label={label} avatarUrl={avatarUrl} classNames={CARD_MENTION_CLASSES} />];
			}
			return [(
				<span
					key={key}
					className={`${styles.richReferenceChip}${isDenied ? ` ${styles.richReferenceChipDenied}` : ''}`}
					title={isDenied ? "You don't have access to this note" : undefined}
				>
					{isNote && (
						<FontAwesomeIcon
							icon={isDenied ? faLock : cardNoteTypeIcon(noteType)}
							className={styles.richReferenceChipIcon}
						/>
					)}
					{isUser && avatarUrl && (
						<img src={avatarUrl} className={styles.richReferenceChipAvatar} alt="" aria-hidden />
					)}
					{label}
				</span>
			)];
		}
		if (node.type !== 'text' || !node.text) return [];
		return [<React.Fragment key={key}>{applyMarks(node, node.text, key, allowLinkInteraction)}</React.Fragment>];
	});
}

function renderTableCellContent(nodes: readonly JSONContent[], keyPrefix: string, allowLinkInteraction: boolean, deniedNoteIds?: Set<string>, liveAvatarLookup?: ReadonlyMap<string, string | null>): React.ReactNode {
	const children = nodes
		.map((child, index) => renderBlockNode(child, `${keyPrefix}:${index}`, { inTableCell: true, allowLinkInteraction, deniedNoteIds, liveAvatarLookup }))
		.filter(Boolean);
	return children.length > 0 ? children : <span className={styles.richTableEmpty}>&nbsp;</span>;
}

function renderTableNode(block: JSONContent, key: string, allowLinkInteraction: boolean, deniedNoteIds?: Set<string>, liveAvatarLookup?: ReadonlyMap<string, string | null>): React.ReactNode {
	const rows = (block.content ?? [])
		.filter((row): row is JSONContent => row?.type === 'tableRow')
		.map((row) => ({
			cells: (row.content ?? [])
				.filter((cell): cell is JSONContent => cell?.type === 'tableCell' || cell?.type === 'tableHeader')
				.map((cell) => ({
					isHeader: cell.type === 'tableHeader',
					content: cell.content ?? [],
				})),
		}))
		.filter((row) => row.cells.length > 0);

	if (rows.length === 0) return null;

	const hasHeaderRow = rows[0]?.cells.every((cell) => cell.isHeader) ?? false;
	const headerLabels = hasHeaderRow
		? rows[0].cells.map((cell) => extractPlainTextFromNodes(cell.content))
		: [];
	const bodyRows = hasHeaderRow && rows.length > 1 ? rows.slice(1) : rows;
	const displayRows = bodyRows.length > 0 ? bodyRows : rows;
	if (displayRows.length === 0) return null;

	return (
		<div key={key} className={styles.richTablePreview}>
			<section className={styles.richTableCard}>
				{hasHeaderRow && headerLabels.length > 0 && (
					<div className={styles.richTableHeaderBar}>{headerLabels.join(' · ')}</div>
				)}
				{displayRows.map((row, rowIndex) => (
					<div key={`${key}:row:${rowIndex}`} className={styles.richTableField}>
						<div className={styles.richTableValue}>
							{row.cells.map((cell, cellIndex) => (
								<div key={`${key}:row:${rowIndex}:cell:${cellIndex}`} className={styles.richTableValueRow}>
									{renderTableCellContent(cell.content, `${key}:row:${rowIndex}:cell:${cellIndex}`, allowLinkInteraction, deniedNoteIds, liveAvatarLookup)}
								</div>
							))}
						</div>
					</div>
				))}
			</section>
		</div>
	);
}

type RichPreviewRenderOptions = {
	inListItem?: boolean;
	inTableCell?: boolean;
	allowLinkInteraction?: boolean;
	onToggleTaskItem?: (indexPath: number[]) => void;
	noteId?: string;
	deniedNoteIds?: Set<string>;
	liveAvatarLookup?: ReadonlyMap<string, string | null>;
};

function renderBlockNode(block: JSONContent, key: string, options: RichPreviewRenderOptions = {}): React.ReactNode {
	const {
		inListItem = false,
		inTableCell = false,
		allowLinkInteraction = true,
		onToggleTaskItem,
		noteId,
		deniedNoteIds,
		liveAvatarLookup,
	} = options;
	const style = getTextAlignStyle(block);

	if (block.type === 'paragraph' || block.type === 'heading') {
		const children = renderInlineNodes(block.content ?? [], key, allowLinkInteraction, deniedNoteIds, liveAvatarLookup);
		if (block.type === 'heading') {
			const level = getHeadingLevel(block);
			const headingClassName = [styles.richHeading, styles[`richHeading${level}` as keyof typeof styles]].filter(Boolean).join(' ');
			return React.createElement(
				`h${level}`,
				{ key, className: headingClassName, style },
				children.length > 0 ? children : <br />
			);
		}
		return React.createElement(
			inListItem || inTableCell ? 'div' : 'p',
			{ key, className: inListItem ? styles.richListParagraph : styles.richBlock, style },
			children.length > 0 ? children : <br />
		);
	}

	if (block.type === 'bulletList' || block.type === 'orderedList') {
		const items = (block.content ?? []).map((item, index) => renderBlockNode(item, `${key}:${index}`, { inTableCell, allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup })).filter(Boolean);
		if (items.length === 0) return null;
		if (block.type === 'bulletList') {
			return <ul key={key} className={styles.richList}>{items}</ul>;
		}
		// Splitting a numbered list with a blank line doesn't give you one list with a gap in
		// it — it gives you several orderedList nodes, and every one after the first carries a
		// `start` saying which number to resume from. The editor honours that attribute. The
		// card dropped it, so each fragment began again at 1 and the card cheerfully disagreed
		// with the note you had just finished writing.
		const rawStart = block.attrs?.start;
		const start = typeof rawStart === 'number' && Number.isFinite(rawStart) ? Math.trunc(rawStart) : 1;
		return <ol key={key} className={styles.richOrderedList} start={start === 1 ? undefined : start}>{items}</ol>;
	}

	if (block.type === 'taskList') {
		const items = (block.content ?? []).map((item, index) => renderBlockNode(item, `${key}:${index}`, { inTableCell, allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup })).filter(Boolean);
		if (items.length === 0) return null;
		return <ul key={key} className={styles.richTaskList}>{items}</ul>;
	}

	if (block.type === 'listItem') {
		const children = (block.content ?? []).map((child, index) => renderBlockNode(child, `${key}:${index}`, { inListItem: true, inTableCell, allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup })).filter(Boolean);
		if (children.length === 0) return null;
		return <li key={key} className={styles.richListItem}>{children}</li>;
	}

	if (block.type === 'taskItem') {
		const checked = getTaskItemChecked(block);
		const children = (block.content ?? []).map((child, index) => renderBlockNode(child, `${key}:${index}`, { inListItem: true, inTableCell, allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup })).filter(Boolean);
		if (children.length === 0) return null;
		const indexPath = onToggleTaskItem ? key.split(':').slice(1).map(Number) : null;
		return (
			<li
				key={key}
				className={styles.richTaskItem}
				data-checked={checked ? 'true' : 'false'}
			>
				<span
					className={styles.richTaskCheckbox}
					aria-hidden="true"
					onPointerDown={indexPath ? (e) => e.stopPropagation() : undefined}
					onPointerUp={indexPath ? (e) => e.stopPropagation() : undefined}
					onClick={indexPath ? (e) => e.stopPropagation() : undefined}
				>
					<input
						type="checkbox"
						checked={checked}
						readOnly={!indexPath}
						tabIndex={-1}
						style={{ pointerEvents: indexPath ? 'auto' : 'none' }}
						onChange={indexPath ? () => onToggleTaskItem!(indexPath) : undefined}
					/>
				</span>
				<div className={styles.richTaskContent}>{children}</div>
			</li>
		);
	}

	if (block.type === 'blockquote') {
		const children = (block.content ?? []).map((child, index) => renderBlockNode(child, `${key}:${index}`, { inTableCell, allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup })).filter(Boolean);
		if (children.length === 0) return null;
		return <blockquote key={key} className={styles.richBlockquote}>{children}</blockquote>;
	}

	if (block.type === 'codeBlock') {
		const codeText = extractPlainTextFromNodes(block.content ?? []);
		return (
			<pre key={key} className={styles.richCodeBlock}>
				<code>{codeText}</code>
			</pre>
		);
	}

	if (block.type === 'horizontalRule') {
		return <hr key={key} className={styles.richRule} />;
	}

	if (block.type === 'table') {
		return renderTableNode(block, key, allowLinkInteraction, deniedNoteIds, liveAvatarLookup);
	}

	if (Array.isArray(block.content) && block.content.length > 0) {
		const children = block.content.map((child, index) => renderBlockNode(child, `${key}:${index}`, { inListItem, inTableCell, allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup })).filter(Boolean);
		if (children.length === 0) return null;
		return <React.Fragment key={key}>{children}</React.Fragment>;
	}

	return null;
}

/**
 * Upper bound on how many rich-text blocks a note CARD preview will render.
 * See renderRichPreview below for why this exists. Not used by the editors —
 * they render the real document.
 */
const MAX_PREVIEW_BLOCKS = 120;

function renderRichPreview(
	json: JSONContent | null | undefined,
	allowLinkInteraction = true,
	onToggleTaskItem?: (indexPath: number[]) => void,
	noteId?: string,
	deniedNoteIds?: Set<string>,
	liveAvatarLookup?: ReadonlyMap<string, string | null>,
): React.ReactNode {
	if (!json?.content) return null;
	const visibleBlocks = noteId
		// Saved state only: a section the editor opened for one visit (search found something in it)
		// must not change this card's height behind the open editor.
		? buildCollapsibleHeadingLayout(json.content, (collapseId) => getSavedRichHeadingCollapsed(noteId, collapseId))
			.filter((item) => !item.hidden)
			.map((item) => item.block)
		: json.content;
	// Only render enough blocks to fill the tallest card the preview could ever be.
	// This is a PREVIEW clipped by max-height + overflow:hidden, so everything past
	// the visible area is built and then thrown away by the browser. A note with a
	// few thousand lines was materialising a few thousand block nodes per card —
	// and because virtualization remounts cards as you scroll, it paid that cost
	// again every single time the card re-entered the render window. One such note
	// was enough to make the whole grid lurch whenever it scrolled into view.
	//
	// The cap is deliberately generous: the largest card-height preference against
	// the smallest text scale fits roughly 50 lines, so 120 blocks still overfills
	// the tallest possible card by ~2x. It only ever truncates content that could
	// not have been visible anyway, and the "is this overflowing" check still
	// reports correctly because 120 blocks overflow any card that a longer note
	// would have overflowed too.
	const blocks = visibleBlocks
		.slice(0, MAX_PREVIEW_BLOCKS)
		.map((block, index) => renderBlockNode(block, `block:${index}`, { allowLinkInteraction, onToggleTaskItem, noteId, deniedNoteIds, liveAvatarLookup }))
		.filter(Boolean);
	return blocks.length > 0 ? blocks : null;
}

function updateChecklistItemById(
	yarray: Y.Array<Y.Map<any>>,
	id: string,
	patch: Partial<Omit<ChecklistItem, 'id'>> & { completedAt?: number | null }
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
		if (patch.completedAt !== undefined) {
			if (Number.isFinite(Number(patch.completedAt))) m.set('completedAt', Number(patch.completedAt));
			else m.delete('completedAt');
		}
		if (patch.parentId !== undefined) {
			const parentId = typeof patch.parentId === 'string' ? patch.parentId.trim() : null;
			m.set('parentId', parentId && parentId.length > 0 ? parentId : null);
		}
	};
	if (doc) doc.transact(apply);
	else apply();
}

function useChecklistItems(yarray: Y.Array<Y.Map<any>>): readonly NoteCardChecklistItem[] {
	const cacheRef = React.useRef<{
		yarray: Y.Array<Y.Map<any>>;
		items: readonly NoteCardChecklistItem[];
	} | null>(null);

	return React.useSyncExternalStore(
		(onStoreChange) => {
			if (!cacheRef.current || cacheRef.current.yarray !== yarray) {
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
			}
			let rafId = 0;
			const observer = (): void => {
				// Eagerly materialize so the snapshot is always fresh, but defer the
				// React re-render to avoid cascading updates on rapid keystrokes.
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
				cancelAnimationFrame(rafId);
				rafId = requestAnimationFrame(() => onStoreChange());
			};
			yarray.observeDeep(observer);
			return () => {
				yarray.unobserveDeep(observer);
				cancelAnimationFrame(rafId);
			};
		},
		() => {
			if (!cacheRef.current || cacheRef.current.yarray !== yarray) {
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
			}
			return cacheRef.current.items;
		},
		() => {
			if (!cacheRef.current || cacheRef.current.yarray !== yarray) {
				cacheRef.current = { yarray, items: materializeChecklistItems(yarray) };
			}
			return cacheRef.current.items;
		}
	);
}

function useLinkedDrawingIds(doc: Y.Doc): readonly string[] {
	const drawingIds = React.useMemo(() => doc.getArray<string>('drawingIds'), [doc]);
	const snapshot = React.useSyncExternalStore(
		(onStoreChange) => {
			const observer = (): void => onStoreChange();
			drawingIds.observe(observer);
			return () => drawingIds.unobserve(observer);
		},
		() => JSON.stringify(readDrawingLinkState(doc).drawingIds),
		() => JSON.stringify(readDrawingLinkState(doc).drawingIds)
	);
	return React.useMemo(() => {
		try {
			const parsed = JSON.parse(snapshot);
			return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
		} catch {
			return [];
		}
	}, [snapshot]);
}

const MEDIA_PREVIEW_MAX = 4;
/** Max linked-drawing doc slots loaded per card (2 keeps startup costs bounded). */
const DRAWING_PREVIEW_MAX = 2;

/**
 * How many drawing and image cells to show in the unified preview grid.
 * Rules:
 *   - Total ≤ MEDIA_PREVIEW_MAX (4)
 *   - Drawings capped at DRAWING_PREVIEW_MAX (2)
 *   - Remaining slots filled with images
 * This gives a balanced mix when both types exist.
 */
function computeMediaPreviewSlots(drawingCount: number, imageCount: number): { drawingSlots: number; imageSlots: number } {
	const drawingSlots = Math.min(drawingCount, DRAWING_PREVIEW_MAX);
	const imageSlots = Math.min(imageCount, MEDIA_PREVIEW_MAX - drawingSlots);
	return { drawingSlots, imageSlots };
}

function useLinkedDrawingThumbnail(
	drawingIds: readonly string[],
	/** Which slot in the array to load (0 or 1). No-op if index ≥ drawingIds.length. */
	index: number,
	loadDrawingDoc: ((drawingId: string) => Promise<Y.Doc | null>) | undefined,
	placeholderOptions: DrawingPlaceholderOptions | undefined,
	fallbackTitle: string,
): string | null {
	const firstDrawingId = drawingIds[index] ?? '';
	const placeholderThemeKey = React.useMemo(
		() => placeholderOptions?.colors
			? `${placeholderOptions.colors.background || ''}|${placeholderOptions.colors.surface || ''}|${placeholderOptions.colors.border || ''}|${placeholderOptions.colors.text || ''}|${placeholderOptions.colors.muted || ''}|${placeholderOptions.colors.accent || ''}`
			: '',
		[placeholderOptions]
	);
	// Synchronously seed the thumbnail from the persistent cache (same source used by
	// native drawing cards) so view-switch and warm-start cards don't start blank.
	const [thumbnailUrl, setThumbnailUrl] = React.useState<string | null>(
		() => (firstDrawingId ? peekLatestDrawingThumbnail(firstDrawingId) : null)
	);
	// Bumped when App reconciles access to a drawing room we were previously refused. The
	// drawing's own websocket comes back 1008 when nobody ever wrote its collaborator rows
	// (attached offline, or we joined the note afterwards), and DocumentManager retires the
	// room on a 1008 rather than retrying — so without this the card keeps the placeholder
	// for the whole session even once the grant lands. It's a dep of the render effect below,
	// which is the entire job: re-run it and the doc gets loaded again, for real this time.
	const [accessRecoveryNonce, setAccessRecoveryNonce] = React.useState(0);
	React.useEffect(() => {
		if (!firstDrawingId) return;
		return subscribeAttachedDrawingAccessRecovered(firstDrawingId, () => {
			setAccessRecoveryNonce((current) => current + 1);
		});
	}, [firstDrawingId]);
	// Stable-ref for the debounce timer so we can cancel it in cleanup.
	const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
	// The effect below needs both of these, but neither can be a dependency: NoteGrid builds a
	// fresh `loadDrawingDoc` closure per note every time its card-render memo recomputes, and
	// placeholderOptions is an object literal, so both get a new identity on essentially every
	// render. placeholderThemeKey already exists as the stable string that says whether the
	// placeholder would actually LOOK different — that's the real dependency, and leaving the
	// object in the array alongside it defeated the whole point of having it.
	const loadDrawingDocRef = React.useRef(loadDrawingDoc);
	loadDrawingDocRef.current = loadDrawingDoc;
	const placeholderOptionsRef = React.useRef(placeholderOptions);
	placeholderOptionsRef.current = placeholderOptions;
	// Lets the effect skip a setState that wouldn't change anything. React normally bails on a
	// same-value update, but only while the fiber has no other work pending — during a burst
	// (a share being accepted, a workspace refresh) it can't, so an effect re-running on every
	// render turns "set it to the value it already has" into scheduled render after scheduled
	// render. One card shrugs that off; a grid full of them hits React's nested-update ceiling
	// and the whole tree unmounts to a blank screen.
	const thumbnailUrlRef = React.useRef<string | null>(thumbnailUrl);
	thumbnailUrlRef.current = thumbnailUrl;
	const applyThumbnailUrl = React.useCallback((next: string | null): void => {
		if (thumbnailUrlRef.current === next) return;
		thumbnailUrlRef.current = next;
		setThumbnailUrl(next);
	}, []);

	React.useEffect(() => {
		let cancelled = false;
		if (debounceTimerRef.current) {
			clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}

		if (!firstDrawingId || !loadDrawingDocRef.current) {
			applyThumbnailUrl(null);
			return () => { cancelled = true; };
		}
		// Pinned for the life of this effect run, so the async work below uses the loader that
		// was current when it started rather than whatever the latest render swapped in.
		const loadDrawingDocNow = loadDrawingDocRef.current;

		const doRender = async (doc: Y.Doc | null): Promise<void> => {
			try {
				const title = doc?.getText('title').toString().trim() || fallbackTitle;
				const nextUrl = doc
					? await renderDrawingThumbnail(firstDrawingId, doc, title, getDrawingThumbnailVersion(doc), placeholderOptionsRef.current)
					: await buildDrawingPlaceholderDataUrl(title, { ...placeholderOptionsRef.current, seed: firstDrawingId });
				if (!cancelled) applyThumbnailUrl(nextUrl);
			} catch {
				if (cancelled) return;
				const nextUrl = await buildDrawingPlaceholderDataUrl(fallbackTitle, { ...placeholderOptionsRef.current, seed: firstDrawingId });
				if (!cancelled) applyThumbnailUrl(nextUrl);
			}
		};

		// Track the drawing doc so we can subscribe to live changes.
		let drawingDoc: Y.Doc | null = null;
		let lastVersionKey = '';
		let unsubscribeDoc: (() => void) | null = null;

		void (async () => {
			try {
				drawingDoc = await loadDrawingDocNow(firstDrawingId);
				if (cancelled) return;

				if (drawingDoc) {
					lastVersionKey = getDrawingThumbnailVersion(drawingDoc);

					// Subscribe to drawing doc changes (propagated via Yjs across all clients).
					// Guard with a version key so animation frames / metadata-only transactions
					// that don't change the visual content don't trigger spurious re-renders.
					// Debounce 500 ms: prevents render-per-stroke jitter during active editing.
					const observer = (): void => {
						if (!drawingDoc) return;
						const newVersion = getDrawingThumbnailVersion(drawingDoc);
						if (newVersion === lastVersionKey) return;
						lastVersionKey = newVersion;
						if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
						debounceTimerRef.current = setTimeout(() => {
							debounceTimerRef.current = null;
							if (!cancelled) void doRender(drawingDoc);
						}, 500);
					};
					drawingDoc.on('afterTransaction', observer);
					unsubscribeDoc = () => drawingDoc!.off('afterTransaction', observer);
				}

				await doRender(drawingDoc);
			} catch {
				if (cancelled) return;
				const nextUrl = await buildDrawingPlaceholderDataUrl(fallbackTitle, { ...placeholderOptionsRef.current, seed: firstDrawingId });
				if (!cancelled) applyThumbnailUrl(nextUrl);
			}
		})();

		return () => {
			cancelled = true;
			if (debounceTimerRef.current) {
				clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}
			if (unsubscribeDoc) unsubscribeDoc();
		};
	}, [accessRecoveryNonce, applyThumbnailUrl, fallbackTitle, firstDrawingId, placeholderThemeKey]);

	return thumbnailUrl;
}

function useNoteCardImages(
	docId: string | undefined,
	noteId: string,
	authUserId?: string | null,
): readonly NoteCardImagePreview[] {
	const resolvedDocId = docId?.trim() ?? '';
	const objectUrlsRef = React.useRef<string[]>([]);
	// Synchronously seed from the in-memory remote cache populated by
	// warmWorkspaceImageMetadata so view-switch and workspace-switch cards
	// don't start blank. Remote images have CDN URLs — no blob creation needed.
	const [images, setImages] = React.useState<readonly NoteCardImagePreview[]>(() => {
		if (!resolvedDocId) return [];
		const cached = getCachedRemoteNoteImages(resolvedDocId);
		if (cached.length === 0) return [];
		const sources = buildNoteCardImagePreviewSources({ remoteImages: cached, queuedRows: [], previewRows: [] });
		return mapNoteCardImagePreviews(sources, objectUrlsRef.current);
	});

	React.useEffect(() => {
		const revokeObjectUrls = (): void => {
			for (const url of objectUrlsRef.current) {
				URL.revokeObjectURL(url);
			}
			objectUrlsRef.current = [];
		};

		if (!resolvedDocId) {
			revokeObjectUrls();
			setImages([]);
			return revokeObjectUrls;
		}

		let cancelled = false;
		const hydrateFromLocal = async (): Promise<void> => {
			const [storedRemote, queuedRows, queuedDeletes, previewRows] = await Promise.all([
				readStoredRemoteNoteImages(resolvedDocId),
				authUserId ? readQueuedNoteImages(authUserId, resolvedDocId) : Promise.resolve([]),
				authUserId ? readQueuedNoteImageDeletions(authUserId, resolvedDocId) : Promise.resolve([]),
				readStoredNoteImagePreviewRows(resolvedDocId),
			]);
			const remoteImages = filterRemoteNoteImagesByPendingDeletes(
				// What was fetched this session is newer than what's stored; the store catches up behind it.
				hasCachedRemoteNoteImages(resolvedDocId) ? getCachedRemoteNoteImages(resolvedDocId) : storedRemote,
				queuedDeletes
			);
			const sources = buildNoteCardImagePreviewSources({ remoteImages, queuedRows, previewRows });
			if (cancelled) return;
			revokeObjectUrls();
			setImages(mapNoteCardImagePreviews(sources, objectUrlsRef.current));
		};

		void hydrateFromLocal();
		void refreshRemoteNoteImages(resolvedDocId).catch(() => []).then((refreshed) => {
			if (cancelled || refreshed.length === 0) return;
			void hydrateFromLocal();
		});

		const eventName = getNoteMediaChangedEventName();
		const onChanged = (event: Event): void => {
			const detail = (event as CustomEvent<{ docId?: string }>).detail;
			if (!detail?.docId || detail.docId === resolvedDocId) {
				void hydrateFromLocal();
			}
		};
		window.addEventListener(eventName, onChanged as EventListener);
		return () => {
			cancelled = true;
			window.removeEventListener(eventName, onChanged as EventListener);
			if (isNoteCardDragMediaRetentionActive(noteId)) {
				retainNoteCardDragMediaBlobUrls(noteId, objectUrlsRef.current);
				objectUrlsRef.current = [];
				return;
			}
			revokeObjectUrls();
		};
	}, [authUserId, noteId, resolvedDocId]);

	return images;
}

function useDrawingThumbnail(
	doc: Y.Doc,
	noteId: string,
	noteType: NoteType,
	title: string,
	placeholderOptions?: DrawingPlaceholderOptions
): string | null {
	const snapshotKey = React.useSyncExternalStore(
		(onStoreChange) => {
			let rafId = 0;
			const observer = (): void => {
				cancelAnimationFrame(rafId);
				rafId = requestAnimationFrame(() => onStoreChange());
			};
			doc.on('afterTransaction', observer);
			return () => {
				doc.off('afterTransaction', observer);
				cancelAnimationFrame(rafId);
			};
		},
		() => noteType === 'drawing' ? getDrawingThumbnailVersion(doc) : '',
		() => noteType === 'drawing' ? getDrawingThumbnailVersion(doc) : ''
	);
	const placeholderThemeKey = React.useMemo(
		() => placeholderOptions?.colors
			? `${placeholderOptions.colors.background || ''}|${placeholderOptions.colors.surface || ''}|${placeholderOptions.colors.border || ''}|${placeholderOptions.colors.text || ''}|${placeholderOptions.colors.muted || ''}|${placeholderOptions.colors.accent || ''}`
			: '',
		[placeholderOptions]
	);
	const thumbnailCacheKey = React.useMemo(
		() => noteType === 'drawing' ? getDrawingThumbnailCacheKey(noteId, snapshotKey, placeholderOptions) : '',
		[noteId, noteType, placeholderOptions, snapshotKey]
	);
	const [thumbnailUrl, setThumbnailUrl] = React.useState<string | null>(() => (
		noteType === 'drawing'
			? (thumbnailCacheKey ? peekDrawingThumbnail(thumbnailCacheKey) : null) || peekLatestDrawingThumbnail(noteId)
			: null
	));

	React.useEffect(() => {
		let cancelled = false;
		if (noteType !== 'drawing') {
			setThumbnailUrl(null);
			return () => {
				cancelled = true;
			};
		}
		const cached = thumbnailCacheKey ? peekDrawingThumbnail(thumbnailCacheKey) : null;
		if (cached) {
			setThumbnailUrl((current) => (current === cached ? current : cached));
		} else {
			const latestCached = peekLatestDrawingThumbnail(noteId);
			if (latestCached) {
				setThumbnailUrl((current) => (current === latestCached ? current : latestCached));
			}
		}
		void (async () => {
			const persisted = thumbnailCacheKey
				? await readCachedDrawingThumbnail(thumbnailCacheKey, noteId, snapshotKey)
				: null;
			if (cancelled) return;
			if (persisted) {
				setThumbnailUrl((current) => (current === persisted ? current : persisted));
				return;
			}
			const latestPersisted = await readLatestCachedDrawingThumbnail(noteId);
			if (cancelled) return;
			if (latestPersisted) {
				setThumbnailUrl((current) => (current === latestPersisted ? current : latestPersisted));
			}
			const nextUrl = await renderDrawingThumbnail(noteId, doc, title || 'Drawing', snapshotKey, placeholderOptions);
			if (cancelled) return;
			setThumbnailUrl(nextUrl);
		})();
		return () => {
			cancelled = true;
		};
	}, [doc, noteId, noteType, placeholderOptions, placeholderThemeKey, snapshotKey, thumbnailCacheKey, title]);

	return thumbnailUrl;
}

export function NoteCard(props: NoteCardProps): React.JSX.Element {
	recordHeadingCollapseDebug('reactRenderNoteCard', { noteId: props.noteId });
	const { t } = useI18n();
	const maxCardHeightPx = Math.max(220, props.maxCardHeightPx ?? 300);
	const noteCardLinkPreviewMaxItems = maxCardHeightPx >= 420 ? 3 : 2;
	const hasFinePointer = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
		? window.matchMedia('(pointer: fine)').matches
		: true;
	const initialChecklistCardPaddingBottomPx = hasFinePointer ? 50 : 0;
	const initialChecklistBodyPaddingVerticalPx = hasFinePointer ? 14 : 18;
	// Budget checklist preview rows using the rendered row pitch (text line box
	// + 4 px gap between items).  The pitch scales with --note-card-font-scale,
	// so read the live CSS value to avoid overestimating at sub-1 scales (which
	// causes a visible tall→shrink snap when cards first mount after a view switch).
	// Prefer the prop (a real, reactive preference value) and only fall back to the
	// DOM read for callers that don't thread it. The DOM read alone used to be
	// memoised with an empty dep array, so it never re-ran after mount: change the
	// text size and every row physically grew while this pitch stayed frozen at the
	// old scale, so the budget below thought more rows fit than really did AND
	// under-reserved the card height — which is what pushed the completed-items row
	// and URL preview off the bottom of the card.
	const collapsedChecklistLineHeightPx = React.useMemo(() => {
		const domScale = typeof document !== 'undefined'
			? Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--note-card-font-scale') || '1') || 1
			: 1;
		const scale = Number.isFinite(Number(props.noteCardFontScale)) && Number(props.noteCardFontScale) > 0
			? Number(props.noteCardFontScale)
			: domScale;
		// A row can never be shorter than the checkbox, and --note-card-checkbox-size
		// does NOT scale with the font — it's 18px on touch and 20px on fine-pointer
		// (see the `@media (pointer: fine)` override in NoteCard.module.css). Rows
		// are then separated by .checklist's 4px gap.
		//
		// Two things were wrong here before. The original floored the whole pitch
		// *including* the gap at 18, so at small text sizes it predicted 18px rows
		// that really render 22-24px; on a 9-item card that under-reserved ~40-50px,
		// enough to push the entire completed-items row outside the clipped region.
		// Flooring at a flat 18 then fixed touch but still under-reserved by 2px per
		// row on desktop, because the fine-pointer checkbox is 20px — which measured
		// as exactly the 24px real pitch the diagnostics reported at 60%/85% text.
		const checkboxSizePx = hasFinePointer ? 20 : 18;
		const textLineHeightPx = Math.max(checkboxSizePx, scale * 16 * 1.35);
		return Math.round(textLineHeightPx + 4);
	}, [hasFinePointer, props.noteCardFontScale]);
	// Let the completed summary move with the visible active rows. The coarse-
	// pointer path previously reused a stale measured body height, which created
	// a collapsing gap on mobile as checklist items crossed the preview threshold.
	const keepCompletedToggleStable = false;
	const minimumExpandedCompletedItems = 3;
	const canEdit = props.canEdit !== false;
	const preserveControlShell = props.preserveControlShell === true;
	const allowChecklistItemInteractions = props.allowChecklistItemInteractions !== false;
	const allowLinkInteractions = props.allowLinkInteractions !== false;
	const deniedNoteIds = useDeniedNoteIds();
	const allowCompletedItemInteractions = props.allowCompletedItemInteractions !== false;
	const suppressContentInteractions = props.suppressContentInteractions === true;
	// metadata.type controls note rendering mode.
	const metadata = React.useMemo(() => props.doc.getMap<any>('metadata'), [props.doc]);
	const colorToken = React.useSyncExternalStore(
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
	const typeValue = useMetadataString(metadata, 'type');
	const type: NoteType = typeValue === 'checklist' ? 'checklist' : typeValue === 'drawing' ? 'drawing' : 'text';
	const title = useOptionalYTextValue(React.useCallback(() => props.doc.getText('title'), [props.doc]));
	const content = useOptionalYTextValue(
		React.useCallback(() => (type === 'text' ? props.doc.getText('content') : null), [props.doc, type])
	);
	// The chosen banner, or a default one when nobody chose (core/noteBannerDefaults.ts). The start
	// of a text note's text is read only when its title says nothing.
	const { file: noteBannerFile } = useDisplayedNoteBannerFile(props.noteId, metadata, {
		title,
		body: type === 'text' ? content.slice(0, 160) : null,
		type,
	});
	const resolvedColor = React.useMemo(
		() => (colorToken ? resolveThemeNoteColorModel(props.themeId).tokens[colorToken] : null),
		[colorToken, props.themeId]
	);
	const headerBannerUrl = useThemedNoteBannerImageUrl(noteBannerFile, props.themeId, {
		surface: resolvedColor?.cardBackground,
		surfaceAlt: resolvedColor?.headerBackground,
		text: resolvedColor?.textColor,
		accent: resolvedColor?.accentColor,
	});
	const headerBannerPresentationStyle = React.useMemo<React.CSSProperties>(
		() => getNoteBannerPresentationStyle(props.themeId, {
			surface: resolvedColor?.cardBackground,
			surfaceAlt: resolvedColor?.headerBackground,
			text: resolvedColor?.textColor,
			accent: resolvedColor?.accentColor,
		}),
		[props.themeId, resolvedColor?.accentColor, resolvedColor?.cardBackground, resolvedColor?.headerBackground, resolvedColor?.textColor]
	);
	const bannerTitlePosition = props.bannerTitlePosition === 'below' ? 'below' : 'above';
	// Off (the default), the banner is a picture on an ordinary card: nothing below samples it, and
	// the title row, body and border keep the theme's colours or the note's own.
	const bannerColorsCard = useBannerColorsCard();
	const rawHeaderBannerTitleColors = useNoteBannerReadableColors(bannerColorsCard ? headerBannerUrl : null, { startY: 0.62, endY: 1 });
	const headerBannerTitleColors = React.useMemo(() => {
		if (!rawHeaderBannerTitleColors) return null;
		if (!resolvedColor) return rawHeaderBannerTitleColors;
		// Keep the title-row background in lockstep with the recolored banner media.
		// Sampling the raw asset alone drifts as soon as an explicit note color tints
		// the banner away from its shipped SVG average.
		return resolveNoteBannerReadableColors(transformNoteBannerSampleColor(props.themeId, rawHeaderBannerTitleColors.backgroundColor, {
			surface: resolvedColor.cardBackground,
			surfaceAlt: resolvedColor.headerBackground,
			text: resolvedColor.textColor,
			accent: resolvedColor.accentColor,
		}));
	}, [props.themeId, rawHeaderBannerTitleColors, resolvedColor]);
	const headerBannerTitleStyle = React.useMemo<React.CSSProperties | undefined>(
		() => (
			headerBannerTitleColors
				? {
					backgroundColor: headerBannerTitleColors.backgroundColor,
					color: headerBannerTitleColors.textColor,
					order: bannerTitlePosition === 'above' ? 0 : 1,
				}
				: { order: bannerTitlePosition === 'above' ? 0 : 1 }
		),
		[bannerTitlePosition, headerBannerTitleColors]
	);
	const derivedBannerCardColors = React.useMemo(() => {
		if (!headerBannerTitleColors) return null;
		const cardBackground = headerBannerTitleColors.backgroundColor;
		const textColor = headerBannerTitleColors.textColor;
		const accentColor = `color-mix(in srgb, ${cardBackground} 44%, ${textColor} 56%)`;
		return {
			cardBackground,
			headerBackground: cardBackground,
			borderColor: `color-mix(in srgb, ${cardBackground} 76%, ${textColor} 24%)`,
			textColor,
			mutedTextColor: `color-mix(in srgb, ${textColor} 68%, ${cardBackground} 32%)`,
			accentColor,
		};
	}, [headerBannerTitleColors]);
	// Only banner-only notes promote the sampled banner palette across the full
	// card. When a note already has an explicit color, that note color remains the
	// card surface and is used to tint the banner image instead.
	const displayedCardColors = React.useMemo(
		() => (resolvedColor ? resolvedColor : (headerBannerUrl && derivedBannerCardColors ? derivedBannerCardColors : null)),
		[derivedBannerCardColors, headerBannerUrl, resolvedColor]
	);
	const drawingPlaceholderOptions = React.useMemo<DrawingPlaceholderOptions | undefined>(() => {
		if (!displayedCardColors) return undefined;
		return {
			seed: props.noteId,
			colors: {
				background: displayedCardColors.cardBackground,
				surface: displayedCardColors.headerBackground,
				border: displayedCardColors.borderColor,
				text: displayedCardColors.textColor,
				muted: displayedCardColors.mutedTextColor,
				accent: displayedCardColors.accentColor,
			},
		};
	}, [displayedCardColors, props.noteId]);

	const drawingThumbnailUrl = useDrawingThumbnail(props.doc, props.noteId, type, title, drawingPlaceholderOptions);
	const linkedDrawingIds = useLinkedDrawingIds(props.doc);
	// Two hook calls cover the max DRAWING_PREVIEW_MAX (2) drawing slots.
	// Each is a no-op when its index exceeds linkedDrawingIds.length.
	const linkedDrawingThumbnailFallbackTitle = title.trim() || t('note.untitled');
	const linkedDrawingThumbnail0 = useLinkedDrawingThumbnail(
		linkedDrawingIds,
		0,
		props.loadDrawingDoc,
		drawingPlaceholderOptions,
		linkedDrawingThumbnailFallbackTitle,
	);
	const linkedDrawingThumbnail1 = useLinkedDrawingThumbnail(
		linkedDrawingIds,
		1,
		props.loadDrawingDoc,
		drawingPlaceholderOptions,
		linkedDrawingThumbnailFallbackTitle,
	);
	const noteImages = useNoteCardImages(props.docId, props.noteId, props.authUserId);
	const reminderAt = props.reminderAt ?? '';
	const richContent = useTextNoteRichPreview(props.doc, content);
	const liveAvatarLookup = useLiveAvatarUrlLookup();
	const checklistArray = React.useMemo(() => props.doc.getArray<Y.Map<any>>('checklist'), [props.doc]);

	const handleToggleRichTaskItem = React.useCallback((indexPath: number[]) => {
		if (!canEdit) return;
		const updated = JSON.parse(JSON.stringify(richContent)) as JSONContent;
		let node: JSONContent = updated;
		for (let i = 0; i < indexPath.length - 1; i++) {
			const child = node.content?.[indexPath[i]];
			if (!child) return;
			node = child;
		}
		const lastIdx = indexPath[indexPath.length - 1];
		const target = node.content?.[lastIdx];
		if (!target || target.type !== 'taskItem') return;
		target.attrs = { ...((target.attrs as object) ?? {}), checked: !getTaskItemChecked(target) };
		const fragment = props.doc.getXmlFragment(TEXT_NOTE_RICH_FIELD);
		props.doc.transact(() => { replaceRichFragmentFromJson(fragment, updated, 'full'); });
	}, [canEdit, props.doc, richContent]);
	const checklistItems = useChecklistItems(checklistArray);
	const normalizedItems = React.useMemo<NoteCardChecklistItem[]>(
		() => normalizeChecklistHierarchy(checklistItems) as NoteCardChecklistItem[],
		[checklistItems]
	);
	// Show media previews whenever the note body is empty, regardless of title.
	// Title-only notes (title + no content) still show image/drawing thumbnails.
	const isMediaOnlyEmpty = (
		type === 'text'
			? isTextNoteContentEmpty(content, richContent, props.noteId)
			: type === 'checklist'
				? isChecklistContentEmpty(normalizedItems, props.noteId)
				: false
	);
	const { drawingSlots, imageSlots } = React.useMemo(
		() => isMediaOnlyEmpty
			? computeMediaPreviewSlots(linkedDrawingIds.length, noteImages.length)
			: { drawingSlots: 0, imageSlots: 0 },
		[isMediaOnlyEmpty, linkedDrawingIds.length, noteImages.length],
	);
	const showMediaPreview = drawingSlots + imageSlots > 0;
	// Legacy aliases: kept so existing height-effect conditions don't need rewriting.
	const showLinkedDrawingPreview = showMediaPreview;
	const showImageGridPreview = showMediaPreview;
	const extractedLinks = React.useSyncExternalStore(
		(onStoreChange) => {
			let rafId = 0;
			const observer = (): void => {
				cancelAnimationFrame(rafId);
				rafId = requestAnimationFrame(() => onStoreChange());
			};
			props.doc.on('afterTransaction', observer);
			return () => {
				props.doc.off('afterTransaction', observer);
				cancelAnimationFrame(rafId);
			};
		},
		() => extractNoteLinksFromDoc(props.doc),
		() => extractNoteLinksFromDoc(props.doc)
	);
	const handleDeletePreview = React.useCallback((normalizedUrl: string): void => {
		if (!canEdit) return;
		removeNotePreviewLinkFromDoc(props.doc, normalizedUrl);
		// Sync the deletion to the server so the DB record is soft-deleted and
		// future loads don't resurrect the orphaned preview from the server cache.
		void syncNoteLinksForDoc({
			userId: props.authUserId,
			docId: props.docId ?? '',
			links: extractNoteLinksFromDoc(props.doc),
		});
	}, [canEdit, props.authUserId, props.doc, props.docId]);
	const [showCompleted, setShowCompleted] = React.useState<boolean>(() => getNoteCardCompletedExpanded(props.noteId));
	React.useSyncExternalStore(
		(onStoreChange) => subscribeCollapsedRichHeadingPrefsForNote(props.noteId, onStoreChange),
		() => getCollapsedRichHeadingPrefsForNoteVersion(props.noteId),
		() => 0,
	);
	const [multilineById, setMultilineById] = React.useState<Record<string, boolean>>({});
	const [clampedById, setClampedById] = React.useState<Record<string, boolean>>({});
	// Actual rendered line count per row (1..3). The two booleans above drive CSS
	// classes and can't express "renders exactly three lines" — see
	// checklistItemLineCost for why that gap under-reserved the height budget.
	const [lineCountById, setLineCountById] = React.useState<Record<string, number>>({});
	const [textPreviewLayout, setTextPreviewLayout] = React.useState<{ maxHeightPx: number | null; isOverflowing: boolean }>({
		maxHeightPx: null,
		isOverflowing: false,
	});
	const [checklistLayoutMetrics, setChecklistLayoutMetrics] = React.useState(() => {
		const initialPreviewLinkCount = Math.max(
			0,
			Math.min(
				noteCardLinkPreviewMaxItems,
				Math.max(props.initialLinkRecords?.length ?? 0, extractNoteLinksFromDoc(props.doc).length)
			)
		);
		// Conservative initial estimates: keep these close to real measured values
		// so the first render has minimal gap before the layout effect measures.
		// Checklist cards that already have a chip row or preview rail on the warm
		// snapshot need those shells budgeted immediately; otherwise the preview rail
		// is briefly clipped and cards below shift down after the first measurement.
		return {
		headerHeightPx: 39,
		metaHeightPx: props.metaChips ? 40 : 0,
		linkPreviewHeightPx: estimateInitialChecklistRailHeight(initialPreviewLinkCount),
		// Match the CSS min-height for the completed toggle rail so checklist cards
		// reserve that band before the first DOM measurement runs.
		completedBaseHeightPx: 38,
		cardPaddingBottomPx: initialChecklistCardPaddingBottomPx,
		bodyPaddingVerticalPx: initialChecklistBodyPaddingVerticalPx,
		bodyScrollHeightPx: 0,
		renderedCardScrollHeightPx: 0,
		contentRegionScrollHeightPx: 0,
		};
	});
	const [isColorPickerOpen, setIsColorPickerOpen] = React.useState(false);
	const cardRef = React.useRef<HTMLElement | null>(null);
	const headerRef = React.useRef<HTMLDivElement | null>(null);
	const metaChipRowRef = React.useRef<HTMLDivElement | null>(null);
	const contentRegionRef = React.useRef<HTMLDivElement | null>(null);
	const bodyRef = React.useRef<HTMLDivElement | null>(null);
	const contentPreviewRef = React.useRef<HTMLDivElement | null>(null);
	const checklistRef = React.useRef<HTMLUListElement | null>(null);
	const completedSectionRef = React.useRef<HTMLDivElement | null>(null);
	const completedToggleRef = React.useRef<HTMLButtonElement | HTMLDivElement | null>(null);
	const linkPreviewRailRef = React.useRef<HTMLDivElement | null>(null);
	const footerRef = React.useRef<HTMLDivElement | null>(null);
	const requestChecklistLayoutRefresh = React.useCallback((): void => {
		// Checklist card height changes are already observed by the outer
		// virtualized note-column shell. Dispatching extra grid refresh events from
		// inside the card creates duplicate repack passes around one logical toggle.
	}, []);
	const handleHeaderRef = React.useCallback((node: HTMLDivElement | null): void => {
		headerRef.current = node;
		props.dragHandleRef?.(node);
	}, [props.dragHandleRef]);
	const reminderLabel = React.useMemo(() => {
		if (!reminderAt) return null;
		const parsed = new Date(reminderAt);
		if (!Number.isFinite(parsed.getTime())) return t('note.addReminder');
		return formatRelativeReminderDate(parsed, t);
	}, [reminderAt, t]);
	const reminderTier = React.useMemo(() => {
		if (!reminderAt) return null;
		const parsed = new Date(reminderAt);
		if (!Number.isFinite(parsed.getTime())) return null;
		return getReminderCardTier(reminderAt);
	}, [reminderAt]);
	const reminderBadgeClassName = reminderTier === 'overdue'
		? `${styles.reminderBadge} ${styles.reminderBadgeOverdue}`
		: reminderTier === 'dueToday'
			? `${styles.reminderBadge} ${styles.reminderBadgeDueToday}`
			: styles.reminderBadge;

	const measureChecklistTextLayout = React.useCallback((): void => {
		if (type !== 'checklist') return;
		const card = cardRef.current;
		if (!isElementLayoutMeasurable(card)) return;
		const next: Record<string, boolean> = {};
		const nextClamped: Record<string, boolean> = {};
		const nextLineCount: Record<string, number> = {};
		const mergeMeasuredState = (previous: Record<string, boolean>, measured: Record<string, boolean>): Record<string, boolean> => {
			const merged: Record<string, boolean> = {};
			for (const item of normalizedItems) {
				// Preserve the last measured wrap state for rows that are temporarily
				// hidden by the preview line budget. Large completed sections can
				// otherwise forget those rows are multiline, re-render them, and loop.
				merged[item.id] = Object.prototype.hasOwnProperty.call(measured, item.id) ? measured[item.id] : (previous[item.id] ?? false);
			}
			return merged;
		};
		const textNodes = card.querySelectorAll<HTMLElement>('[data-checklist-text-id]');
		for (const node of Array.from(textNodes)) {
			const id = String(node.dataset.checklistTextId ?? '').trim();
			if (!id) continue;
			const style = window.getComputedStyle(node);
			const fontSize = Number.parseFloat(style.fontSize || '0') || 14;
			const parsedLineHeight = Number.parseFloat(style.lineHeight || '0') || 0;
			const lineHeight = parsedLineHeight > 0 ? parsedLineHeight : fontSize * 1.35;
			const expectedSingleLine = Math.ceil(lineHeight + 2);
			const expectedClampHeight = Math.ceil(lineHeight * 3 + 4);
			next[id] = node.scrollHeight > expectedSingleLine + 4;
			nextClamped[id] = node.scrollHeight > expectedClampHeight;
			// The real rendered line count, capped at the CSS clamp
			// (.checklistText is max-height: calc(1.35em * 3), so 3 is the most a
			// row can ever occupy). scrollHeight reports the full unclipped content,
			// so an over-long row correctly saturates at 3 rather than reporting 10.
			nextLineCount[id] = Math.max(1, Math.min(3, Math.round(node.scrollHeight / lineHeight)));
		}
		setMultilineById((prev) => {
			const merged = mergeMeasuredState(prev, next);
			const prevKeys = Object.keys(prev);
			const nextKeys = Object.keys(merged);
			if (prevKeys.length === nextKeys.length && nextKeys.every((key) => prev[key] === merged[key])) {
				return prev;
			}
			return merged;
		});
		setClampedById((prev) => {
			const merged = mergeMeasuredState(prev, nextClamped);
			const prevKeys = Object.keys(prev);
			const nextKeys = Object.keys(merged);
			if (prevKeys.length === nextKeys.length && nextKeys.every((key) => prev[key] === merged[key])) {
				return prev;
			}
			return merged;
		});
		setLineCountById((prev) => {
			// Same "keep the last measured value for rows the budget is currently
			// hiding" rule as the booleans above, so a hidden row doesn't forget it
			// was three lines tall and start a re-render loop when it comes back.
			const merged: Record<string, number> = {};
			for (const item of normalizedItems) {
				merged[item.id] = Object.prototype.hasOwnProperty.call(nextLineCount, item.id)
					? nextLineCount[item.id]
					: (prev[item.id] ?? 1);
			}
			const prevKeys = Object.keys(prev);
			const nextKeys = Object.keys(merged);
			if (prevKeys.length === nextKeys.length && nextKeys.every((key) => prev[key] === merged[key])) {
				return prev;
			}
			return merged;
		});
	}, [normalizedItems, type]);

	React.useEffect(() => {
		setShowCompleted(getNoteCardCompletedExpanded(props.noteId));
	}, [props.noteId]);
	const activeChecklistItems = React.useMemo(() => normalizedItems.filter((item) => !item.completed), [normalizedItems]);
	const completedChecklistItems = React.useMemo(() => normalizedItems.filter((item) => item.completed), [normalizedItems]);
	const checklistItemLineCost = React.useCallback((itemId: string): number => {
		// Prefer the measured line count. The boolean fallback below is what this
		// used to rely on entirely, and it systematically under-counted: "clamped"
		// means the row is being TRUNCATED (content exceeds three lines), so a row
		// that renders exactly three lines was multiline-but-not-clamped and cost 2
		// instead of 3. At large text sizes that lost a whole line of reserved
		// height per wrapping row, which is what pushed the completed-items row and
		// URL previews off the bottom of the card.
		const measured = lineCountById[itemId];
		if (Number.isFinite(measured) && measured > 0) return Math.min(3, measured);
		if (clampedById[itemId]) return 3;
		if (multilineById[itemId]) return 2;
		return 1;
	}, [clampedById, lineCountById, multilineById]);
	const checklistItemById = React.useMemo(() => new Map(normalizedItems.map((item) => [item.id, item])), [normalizedItems]);
	// Shared with the full editors (src/core/checklistHierarchy.ts) so recency
	// ordering behaves identically everywhere a checklist's completed section
	// renders, not just here.
	const recentCompletedItems = React.useMemo(
		() => sortCompletedChecklistItemsByRecency(completedChecklistItems, normalizedItems),
		[completedChecklistItems, normalizedItems]
	);
	const fitChecklistItemsToLineBudget = React.useCallback((items: readonly NoteCardChecklistItem[], lineBudget: number) => {
		if (type !== 'checklist' || items.length === 0) {
			return { visible: [] as NoteCardChecklistItem[], hiddenCount: items.length, usedLineCount: 0 };
		}
		if (lineBudget <= 0) {
			return { visible: [] as NoteCardChecklistItem[], hiddenCount: items.length, usedLineCount: 1 };
		}
		let totalLineCost = 0;
		for (const item of items) totalLineCost += checklistItemLineCost(item.id);
		if (totalLineCost <= lineBudget) {
			return { visible: items.slice(), hiddenCount: 0, usedLineCount: totalLineCost };
		}
		const visible: NoteCardChecklistItem[] = [];
		let remainingBudget = Math.max(0, lineBudget - 1);
		for (const item of items) {
			const lineCost = checklistItemLineCost(item.id);
			if (remainingBudget < lineCost) break;
			visible.push(item);
			remainingBudget -= lineCost;
		}
		return {
			visible,
			hiddenCount: Math.max(0, items.length - visible.length),
			usedLineCount: visible.reduce((total, item) => total + checklistItemLineCost(item.id), 0) + 1,
		};
	}, [checklistItemLineCost, type]);
	const selectVisibleCompletedRows = React.useCallback((lineBudget: number) => {
		if (type !== 'checklist' || recentCompletedItems.length === 0) return [] as Array<{ kind: 'item' | 'ghost'; item: NoteCardChecklistItem }>;
		const visible: Array<{ kind: 'item' | 'ghost'; item: NoteCardChecklistItem }> = [];
		const insertedGhosts = new Set<string>();
		let remainingBudget = Math.max(0, lineBudget);
		let shownCompletedItems = 0;
		for (const item of recentCompletedItems) {
			const ghostParent = item.parentId ? checklistItemById.get(item.parentId) ?? null : null;
			const shouldInsertGhost = Boolean(ghostParent && !ghostParent.completed && !insertedGhosts.has(ghostParent.id));
			const rowCost = checklistItemLineCost(item.id) + (shouldInsertGhost ? 1 : 0);
			if (shownCompletedItems >= minimumExpandedCompletedItems && remainingBudget < rowCost) break;
			if (shouldInsertGhost && ghostParent) {
				visible.push({ kind: 'ghost', item: ghostParent });
				insertedGhosts.add(ghostParent.id);
				remainingBudget = Math.max(0, remainingBudget - 1);
			}
			visible.push({ kind: 'item', item });
			shownCompletedItems += 1;
			remainingBudget = Math.max(0, remainingBudget - checklistItemLineCost(item.id));
		}
		return visible;
	}, [checklistItemById, checklistItemLineCost, minimumExpandedCompletedItems, recentCompletedItems, type]);
	const checklistFixedChromePx = React.useMemo(
		() => checklistLayoutMetrics.headerHeightPx + checklistLayoutMetrics.metaHeightPx + checklistLayoutMetrics.linkPreviewHeightPx + checklistLayoutMetrics.cardPaddingBottomPx + checklistLayoutMetrics.bodyPaddingVerticalPx,
		[checklistLayoutMetrics]
	);
	const collapsedAvailableLineBudget = React.useMemo(
		() => Math.max(0, Math.floor((maxCardHeightPx - checklistFixedChromePx - checklistLayoutMetrics.completedBaseHeightPx) / collapsedChecklistLineHeightPx)),
		[collapsedChecklistLineHeightPx, checklistFixedChromePx, checklistLayoutMetrics.completedBaseHeightPx, maxCardHeightPx]
	);
	const collapsedActiveFit = React.useMemo(
		() => fitChecklistItemsToLineBudget(activeChecklistItems, collapsedAvailableLineBudget),
		[activeChecklistItems, collapsedAvailableLineBudget, fitChecklistItemsToLineBudget]
	);
	const collapsedActiveBodyContentHeightPx = React.useMemo(() => {
		const estimatedBodyContentHeightPx = collapsedActiveFit.usedLineCount * collapsedChecklistLineHeightPx;
		const measuredBodyContentHeightPx = Math.max(
			0,
			checklistLayoutMetrics.bodyScrollHeightPx - checklistLayoutMetrics.bodyPaddingVerticalPx
		);
		if (!keepCompletedToggleStable) {
			// Prefer the live rendered body height when it is smaller than the coarse
			// line-cost estimate. Multiline rows can otherwise reserve extra card
			// height that shows up as empty space beneath the completed-items rail.
			//
			// Do NOT "simplify" this to just trusting the measurement. The body is
			// `flex: 1 1 auto`, so once the card has a height it STRETCHES to fill
			// it, and scrollHeight then reports the stretched box rather than the
			// content. Feeding that straight back into the height that caused it is
			// a runaway loop — the card grows every pass. Taking the min pins it to
			// the estimate, which is why the estimate has to be right: an estimate
			// that is too LOW is never corrected upward by the measurement, and the
			// shortfall gets clipped off the bottom of the card instead. That is
			// exactly how the row-pitch floor and the line-cost bugs below showed up
			// as missing completed-items rows rather than as a wrong number.
			if (measuredBodyContentHeightPx > 0) {
				return Math.min(estimatedBodyContentHeightPx, measuredBodyContentHeightPx);
			}
			return estimatedBodyContentHeightPx;
		}
		if (measuredBodyContentHeightPx > 0) return measuredBodyContentHeightPx;
		return estimatedBodyContentHeightPx;
	}, [
		checklistLayoutMetrics.bodyPaddingVerticalPx,
		checklistLayoutMetrics.bodyScrollHeightPx,
		collapsedActiveFit.usedLineCount,
		collapsedChecklistLineHeightPx,
		keepCompletedToggleStable,
	]);
	// Soft cap, hard floor: maxCardHeightPx is a *target*, not a promise —
	// collapsedAvailableLineBudget above already reduces active items (down to
	// zero) to try to hit it, and in the overwhelming majority of real checklists
	// that's enough. But chrome (header/banner, meta chips, the URL preview) and
	// the completed-items row are never allowed to flex, and clamping the total
	// back down to maxCardHeightPx here — after the item count was already
	// decided against that same budget — doesn't shrink them, it just clips them
	// via contentRegion's own overflow:hidden (whatever renders last, e.g. the URL
	// preview, eats it). Once the item count is decided, whatever real height it
	// needs is honored in full; the cap already did its job at the item-count
	// budget and doesn't get a second bite here.
	const collapsedChecklistMinHeightPx = React.useMemo(
		() => checklistFixedChromePx + checklistLayoutMetrics.completedBaseHeightPx + collapsedActiveBodyContentHeightPx,
		[checklistFixedChromePx, checklistLayoutMetrics.completedBaseHeightPx, collapsedActiveBodyContentHeightPx]
	);
	const expandedAvailableLineBudget = React.useMemo(
		() => Math.max(0, Math.floor((maxCardHeightPx - checklistFixedChromePx - checklistLayoutMetrics.completedBaseHeightPx) / collapsedChecklistLineHeightPx)),
		[collapsedChecklistLineHeightPx, checklistFixedChromePx, checklistLayoutMetrics.completedBaseHeightPx, maxCardHeightPx]
	);
	const totalActiveChecklistLineCost = React.useMemo(() => {
		if (type !== 'checklist') return 0;
		let total = 0;
		for (const item of activeChecklistItems) total += checklistItemLineCost(item.id);
		return total;
	}, [activeChecklistItems, checklistItemLineCost, type]);
	const expandedActiveFit = React.useMemo(
		() => totalActiveChecklistLineCost <= expandedAvailableLineBudget
			? { visible: activeChecklistItems.slice(), hiddenCount: 0, usedLineCount: totalActiveChecklistLineCost }
			: fitChecklistItemsToLineBudget(activeChecklistItems, expandedAvailableLineBudget),
		[activeChecklistItems, expandedAvailableLineBudget, fitChecklistItemsToLineBudget, totalActiveChecklistLineCost]
	);
	const expandedActiveContentFit = React.useMemo(
		() => keepCompletedToggleStable ? collapsedActiveFit : expandedActiveFit,
		[collapsedActiveFit, expandedActiveFit, keepCompletedToggleStable]
	);
	const activeChecklistItemsToRender = showCompleted ? expandedActiveContentFit.visible : collapsedActiveFit.visible;
	const hiddenActiveChecklistCountToRender = showCompleted ? expandedActiveContentFit.hiddenCount : collapsedActiveFit.hiddenCount;
	const expandedActiveLineCost = React.useMemo(() => {
		if (type !== 'checklist') return 0;
		return expandedActiveContentFit.usedLineCount;
	}, [expandedActiveContentFit.usedLineCount, type]);
	const expandedActiveBodyContentHeightPx = React.useMemo(() => {
		if (keepCompletedToggleStable) return collapsedActiveBodyContentHeightPx;
		return expandedActiveLineCost * collapsedChecklistLineHeightPx;
	}, [
		collapsedActiveBodyContentHeightPx,
		collapsedChecklistLineHeightPx,
		expandedActiveLineCost,
		keepCompletedToggleStable,
	]);
	const visibleCompletedRows = React.useMemo(() => {
		return selectVisibleCompletedRows(Math.max(0, expandedAvailableLineBudget - expandedActiveLineCost));
	}, [expandedActiveLineCost, expandedAvailableLineBudget, selectVisibleCompletedRows]);
	const hiddenCompletedChecklistCount = Math.max(
		0,
		completedChecklistItems.length - visibleCompletedRows.filter((row) => row.kind === 'item').length
	);
	const checklistLayoutSignature = React.useMemo(() => {
		if (type !== 'checklist') return '';
		const itemsSignature = normalizedItems
			.map((item) => `${item.id}:${item.completed ? 1 : 0}:${item.parentId ?? ''}:${item.text.length}:${item.countValue ?? ''}`)
			.join('|');
		const completedSignature = visibleCompletedRows.map((row) => `${row.kind}:${row.item.id}`).join('|');
		return [
			itemsSignature,
			showCompleted ? '1' : '0',
			hiddenActiveChecklistCountToRender,
			hiddenCompletedChecklistCount,
			completedSignature,
		].join('::');
	}, [hiddenActiveChecklistCountToRender, hiddenCompletedChecklistCount, normalizedItems, showCompleted, type, visibleCompletedRows]);
	const expandedChecklistMinHeightPx = React.useMemo(() => {
		if (type !== 'checklist') return maxCardHeightPx;
		let completedLineCost = 0;
		for (const row of visibleCompletedRows) {
			completedLineCost += row.kind === 'ghost' ? 1 : checklistItemLineCost(row.item.id);
		}
		if (hiddenCompletedChecklistCount > 0) completedLineCost += 1;
		return checklistFixedChromePx + checklistLayoutMetrics.completedBaseHeightPx + expandedActiveBodyContentHeightPx + completedLineCost * collapsedChecklistLineHeightPx;
	}, [checklistFixedChromePx, checklistItemLineCost, checklistLayoutMetrics.completedBaseHeightPx, collapsedChecklistLineHeightPx, expandedActiveBodyContentHeightPx, hiddenCompletedChecklistCount, maxCardHeightPx, type, visibleCompletedRows]);
	const expandedChecklistRenderedHeightPx = React.useMemo(() => {
		if (!showCompleted) return 0;
		return Math.max(
			checklistLayoutMetrics.renderedCardScrollHeightPx,
			checklistLayoutMetrics.headerHeightPx + checklistLayoutMetrics.metaHeightPx + checklistLayoutMetrics.contentRegionScrollHeightPx + checklistLayoutMetrics.cardPaddingBottomPx
		);
	}, [checklistLayoutMetrics, showCompleted]);
	React.useEffect(() => {
		if (type !== 'checklist') return;
		requestChecklistLayoutRefresh();
	}, [checklistLayoutSignature, requestChecklistLayoutRefresh, type]);
	const expandedChecklistMaxHeightPx = Math.max(maxCardHeightPx, expandedChecklistMinHeightPx, expandedChecklistRenderedHeightPx);

	// Dev-only (`?cardDiag=1`) — publish every term that decided this card's height
	// so the diagnostics overlay can diff computed-vs-rendered and report exactly
	// how many pixels are being clipped. Inert (and retains nothing) when the flag
	// is off; deliberately read-only so it can never perturb the layout it measures.
	React.useEffect(() => {
		if (!NOTE_CARD_DIAG_REGISTRY_ENABLED) return;
		registerNoteCardDiag(
			{
				noteId: props.noteId,
				title: title || '(untitled)',
				type,
				hasBanner: Boolean(headerBannerUrl),
				completedExpanded: showCompleted,
				completedTotal: completedChecklistItems.length,
				fontScale: Number(props.noteCardFontScale ?? 1),
				maxCardHeightPx,
				forcedHeightPx: Number.isFinite(Number(props.forcedHeightPx)) && Number(props.forcedHeightPx) > 0
					? Math.round(Number(props.forcedHeightPx))
					: null,
				headerHeightPx: checklistLayoutMetrics.headerHeightPx,
				metaHeightPx: checklistLayoutMetrics.metaHeightPx,
				linkPreviewHeightPx: checklistLayoutMetrics.linkPreviewHeightPx,
				cardPaddingBottomPx: checklistLayoutMetrics.cardPaddingBottomPx,
				bodyPaddingVerticalPx: checklistLayoutMetrics.bodyPaddingVerticalPx,
				completedBaseHeightPx: checklistLayoutMetrics.completedBaseHeightPx,
				lineHeightPx: collapsedChecklistLineHeightPx,
				availableLineBudget: collapsedAvailableLineBudget,
				usedLineCount: collapsedActiveFit.usedLineCount,
				itemsShown: activeChecklistItemsToRender.length,
				itemsTotal: activeChecklistItems.length,
				computedCollapsedMinHeightPx: Math.round(collapsedChecklistMinHeightPx),
				computedExpandedMaxHeightPx: Math.round(expandedChecklistMaxHeightPx),
				bodyKind: type === 'drawing' ? 'drawing' : showMediaPreview ? 'media-grid' : type,
				mediaCells: showMediaPreview ? drawingSlots + imageSlots : 0,
			},
			{
				card: cardRef.current,
				header: headerRef.current,
				metaChipRow: metaChipRowRef.current,
				contentRegion: contentRegionRef.current,
				body: bodyRef.current,
				completedSection: completedSectionRef.current,
				linkPreviewRail: linkPreviewRailRef.current,
				footer: footerRef.current,
			}
		);
	});
	React.useEffect(() => {
		if (!NOTE_CARD_DIAG_REGISTRY_ENABLED) return;
		const id = props.noteId;
		return () => unregisterNoteCardDiag(id);
	}, [props.noteId]);

	// When either checklist CSS height variable changes, the card's rendered height
	// changes without necessarily changing card.scrollHeight. Fire the grid refresh in
	// a layout effect so NoteGrid re-measures after the new CSS vars are committed,
	// not against the stale pre-commit height.
	React.useLayoutEffect(() => {
		if (type !== 'checklist') return;
		requestChecklistLayoutRefresh();
	}, [collapsedChecklistMinHeightPx, expandedChecklistMaxHeightPx, requestChecklistLayoutRefresh, type]);
	const cardStyle = React.useMemo(() => {
		const nextStyle: NoteCardStyle = {};
		if (displayedCardColors) {
			nextStyle['--note-color-card-bg'] = displayedCardColors.cardBackground;
			nextStyle['--note-color-header-bg'] = displayedCardColors.headerBackground;
			nextStyle['--note-color-border'] = displayedCardColors.borderColor;
			nextStyle['--note-color-text'] = displayedCardColors.textColor;
			nextStyle['--note-color-muted'] = displayedCardColors.mutedTextColor;
			nextStyle['--note-color-accent'] = displayedCardColors.accentColor;
		}
		if (headerBannerTitleColors?.backgroundColor) {
			nextStyle['--note-card-banner-highlight'] = headerBannerTitleColors.backgroundColor;
		} else if (resolvedColor?.accentColor) {
			nextStyle['--note-card-banner-highlight'] = resolvedColor.accentColor;
		}
		if (type === 'checklist' && !showLinkedDrawingPreview && !showImageGridPreview) {
			nextStyle['--note-card-collapsed-checklist-height'] = `${collapsedChecklistMinHeightPx}px`;
			nextStyle['--note-card-expanded-checklist-max-height'] = `${expandedChecklistMaxHeightPx}px`;
		}
		if (Number.isFinite(Number(props.forcedHeightPx)) && Number(props.forcedHeightPx) > 0) {
			const forcedHeightPx = `${Math.round(Number(props.forcedHeightPx))}px`;
			nextStyle.height = forcedHeightPx;
			nextStyle.maxHeight = forcedHeightPx;
			nextStyle.minHeight = forcedHeightPx;
		}
		return Object.keys(nextStyle).length > 0 ? nextStyle : undefined;
	}, [collapsedChecklistMinHeightPx, displayedCardColors, expandedChecklistMaxHeightPx, headerBannerTitleColors?.backgroundColor, props.forcedHeightPx, resolvedColor?.accentColor, showImageGridPreview, showLinkedDrawingPreview, type]);
	const textPreviewStyle = React.useMemo(() => {
		if (type !== 'text') return undefined;
		if (!Number.isFinite(Number(textPreviewLayout.maxHeightPx)) || !textPreviewLayout.maxHeightPx || textPreviewLayout.maxHeightPx <= 0) return undefined;
		return { maxHeight: `${Math.floor(textPreviewLayout.maxHeightPx)}px` } as React.CSSProperties;
	}, [textPreviewLayout.maxHeightPx, type]);
	React.useEffect(() => {
		if (completedChecklistItems.length > 0 || !showCompleted) return;
		setShowCompleted(false);
		setNoteCardCompletedExpanded(props.noteId, false);
		requestChecklistLayoutRefresh();
	}, [completedChecklistItems.length, props.noteId, requestChecklistLayoutRefresh, showCompleted]);

	const toggleNoteCardChecklistItem = React.useCallback((id: string, checked: boolean): void => {
		if (!canEdit) return;
		// Apply the shared parent/child completion rules (which also stamps
		// completedAt for anything becoming completed — see
		// toggleChecklistItemCompleted in checklistHierarchy.ts), then only
		// write the rows whose completion state actually changed back into Yjs.
		const nextItems = toggleChecklistItemCompleted(normalizedItems, id, checked);
		for (const item of nextItems) {
			const previous = normalizedItems.find((entry) => entry.id === item.id);
			if (!previous || previous.completed === item.completed) continue;
			updateChecklistItemById(checklistArray, item.id, {
				completed: item.completed,
				completedAt: item.completed ? (item.completedAt ?? Date.now()) : null,
			});
		}
	}, [canEdit, checklistArray, normalizedItems]);

	React.useLayoutEffect(() => {
		if (type !== 'checklist') return;
		// Checklist line wrapping changes when the card width, viewport, or
		// completed-section height changes, so remeasure on those layout signals.
		measureChecklistTextLayout();
		if (typeof ResizeObserver === 'undefined' || typeof window === 'undefined') return;

		let frameId = 0;
		const scheduleMeasure = (): void => {
			if (frameId) window.cancelAnimationFrame(frameId);
			frameId = window.requestAnimationFrame(() => {
				frameId = 0;
				measureChecklistTextLayout();
			});
		};

		const observer = new ResizeObserver(() => scheduleMeasure());
		if (cardRef.current) observer.observe(cardRef.current);
		if (contentRegionRef.current) observer.observe(contentRegionRef.current);
		if (bodyRef.current) observer.observe(bodyRef.current);
		if (checklistRef.current) observer.observe(checklistRef.current);
		if (completedSectionRef.current) observer.observe(completedSectionRef.current);

		const viewport = window.visualViewport;
		window.addEventListener('resize', scheduleMeasure);
		viewport?.addEventListener('resize', scheduleMeasure);

		return () => {
			if (frameId) window.cancelAnimationFrame(frameId);
			observer.disconnect();
			window.removeEventListener('resize', scheduleMeasure);
			viewport?.removeEventListener('resize', scheduleMeasure);
		};
	}, [measureChecklistTextLayout, normalizedItems, showCompleted, type]);

	React.useLayoutEffect(() => {
		if (type !== 'text' || showLinkedDrawingPreview || showImageGridPreview) {
			setTextPreviewLayout((previous) => previous.maxHeightPx === null && !previous.isOverflowing
				? previous
				: { maxHeightPx: null, isOverflowing: false });
			return;
		}
		if (typeof ResizeObserver === 'undefined' || typeof window === 'undefined') return;

		let frameId = 0;
		const measure = (): void => {
			const card = cardRef.current;
			const body = bodyRef.current;
			const preview = contentPreviewRef.current;
			if (!card || !body || !preview) return;
			if (!isElementLayoutMeasurable(card)) return;

			// Measure with the preview's current clamp temporarily removed so content
			// height is always based on the natural rich-text flow.
			const previousInlineMaxHeight = preview.style.maxHeight;
			if (previousInlineMaxHeight) {
				preview.style.maxHeight = '';
			}
			const fullContentHeightPx = Math.ceil(preview.scrollHeight);
			if (previousInlineMaxHeight) {
				preview.style.maxHeight = previousInlineMaxHeight;
			}

			const cardStyle = window.getComputedStyle(card);
			const bodyStyle = window.getComputedStyle(body);
			const headerHeightPx = outerHeightWithMarginsPx(headerRef.current);
			const metaHeightPx = outerHeightWithMarginsPx(metaChipRowRef.current);
			const linkPreviewHeightPx = linkPreviewRailRef.current && linkPreviewRailRef.current.childElementCount > 0
				? linkPreviewRailRef.current.offsetHeight
				: 0;
			const cardPaddingBottomPx = Number.parseFloat(cardStyle.paddingBottom || '0') || 0;
			const bodyPaddingVerticalPx =
				(Number.parseFloat(bodyStyle.paddingTop || '0') || 0) +
				(Number.parseFloat(bodyStyle.paddingBottom || '0') || 0);
			const availableHeightPx = Math.floor(
				maxCardHeightPx - headerHeightPx - metaHeightPx - linkPreviewHeightPx - cardPaddingBottomPx - bodyPaddingVerticalPx
			);

			if (availableHeightPx <= 0 || fullContentHeightPx <= availableHeightPx + 1) {
				setTextPreviewLayout((previous) => previous.maxHeightPx === null && !previous.isOverflowing
					? previous
					: { maxHeightPx: null, isOverflowing: false });
				return;
			}

			const fontSizePx = Number.parseFloat(bodyStyle.fontSize || '0') || 16;
			const parsedLineHeightPx = Number.parseFloat(bodyStyle.lineHeight || '0') || 0;
			const lineHeightPx = parsedLineHeightPx > 0 ? parsedLineHeightPx : fontSizePx * 1.35;
			const blockElements = Array.from(preview.children).filter((child): child is HTMLElement => child instanceof HTMLElement);
			let lastFullyVisibleBlockBottomPx = 0;
			for (const block of blockElements) {
				const blockBottomPx = Math.ceil(block.offsetTop + block.offsetHeight);
				if (blockBottomPx <= availableHeightPx + 0.5) {
					lastFullyVisibleBlockBottomPx = blockBottomPx;
					continue;
				}
				break;
			}

			const lineAlignedHeightPx = lineHeightPx > 0
				? Math.floor(availableHeightPx / lineHeightPx) * lineHeightPx
				: availableHeightPx;
			const fallbackHeightPx = Math.max(
				1,
				lineAlignedHeightPx > 0 ? Math.min(availableHeightPx, Math.floor(lineAlignedHeightPx)) : availableHeightPx
			);
			const resolvedMaxHeightPx = blockElements.length > 1 && lastFullyVisibleBlockBottomPx > 0
				// Rich clipboard HTML often becomes multiple top-level blocks. If the
				// next block is tall, clamping to the previous block boundary alone can
				// squash the card down to a single short paragraph. Keep the safer
				// line-aligned fallback whenever it uses more of the available height.
				? Math.min(availableHeightPx, Math.max(lastFullyVisibleBlockBottomPx, fallbackHeightPx))
				: fallbackHeightPx;

			setTextPreviewLayout((previous) => {
				if (previous.isOverflowing && previous.maxHeightPx !== null && Math.abs(previous.maxHeightPx - resolvedMaxHeightPx) < 0.5) {
					return previous;
				}
				return { maxHeightPx: resolvedMaxHeightPx, isOverflowing: true };
			});
		};

		const scheduleMeasure = (): void => {
			if (frameId) window.cancelAnimationFrame(frameId);
			frameId = window.requestAnimationFrame(() => {
				frameId = 0;
				recordHeadingCollapseDebug('resizeObserver', { noteId: props.noteId, surface: 'text-preview' });
				measure();
			});
		};

		// Run the first overflow measurement before paint so the bottom fade does
		// not visibly appear a frame after a warm snapshot card mounts.
		measure();
		const observer = new ResizeObserver(() => scheduleMeasure());
		if (cardRef.current) observer.observe(cardRef.current);
		if (contentRegionRef.current) observer.observe(contentRegionRef.current);
		if (bodyRef.current) observer.observe(bodyRef.current);
		if (contentPreviewRef.current) observer.observe(contentPreviewRef.current);
		window.addEventListener('resize', scheduleMeasure);
		const viewport = window.visualViewport;
		viewport?.addEventListener('resize', scheduleMeasure);

		return () => {
			if (frameId) window.cancelAnimationFrame(frameId);
			observer.disconnect();
			window.removeEventListener('resize', scheduleMeasure);
			viewport?.removeEventListener('resize', scheduleMeasure);
		};
	}, [content, maxCardHeightPx, richContent, showImageGridPreview, showLinkedDrawingPreview, type]);

	// Which active rows are actually on the card right now. The measure effect below
	// re-runs (synchronously, before paint) whenever this changes.
	//
	// Why: on mount the card doesn't know yet which rows wrap, so its first render
	// assumes one line each and renders EVERY item — "Beta Test Bugs" put all 9 rows
	// in a 516px body, clipped out of sight. The synchronous measure read that 516.
	// The very next render knew the real line counts and dropped to 3 rows (a 205px
	// body), but nothing measured again until the ResizeObserver's next frame, ~100ms
	// later. So the first frame you actually SAW took min(estimate 220, stale 498) =
	// 220 and painted the card 33px too tall, then snapped to 332 — shoving all 15
	// cards below it, every time the card scrolled back into view. Only collapsed
	// cards, because only the collapsed formula takes that min(). Re-measuring when
	// the row set changes means the first painted frame is already the real height.
	//
	// Loop-safe: the row set is decided by the line budget, which depends on chrome
	// and the completed-row height, never on the body measurement this refreshes.
	const renderedActiveChecklistRowsSignature = React.useMemo(
		() => activeChecklistItemsToRender.map((item) => item.id).join('|'),
		[activeChecklistItemsToRender]
	);

	React.useLayoutEffect(() => {
		if (type !== 'checklist') return;
		if (typeof ResizeObserver === 'undefined' || typeof window === 'undefined') return;

		let frameId = 0;
		const measure = (): void => {
			const card = cardRef.current;
			const contentRegion = contentRegionRef.current;
			const body = bodyRef.current;
			const toggle = completedToggleRef.current;
			const completed = completedSectionRef.current;
			if (!card || !contentRegion || !body || !toggle || !completed) return;
			if (!isElementLayoutMeasurable(card)) return;
			const cardStyle = window.getComputedStyle(card);
			const bodyStyle = window.getComputedStyle(body);
			const completedStyle = window.getComputedStyle(completed);
			const nextMetrics = {
				headerHeightPx: outerHeightWithMarginsPx(headerRef.current),
				metaHeightPx: outerHeightWithMarginsPx(metaChipRowRef.current),
				linkPreviewHeightPx: linkPreviewRailRef.current && linkPreviewRailRef.current.childElementCount > 0 ? linkPreviewRailRef.current.offsetHeight : 0,
				completedBaseHeightPx:
					toggle.offsetHeight +
						(Number.parseFloat(completedStyle.paddingTop || '0') || 0) +
						(Number.parseFloat(completedStyle.paddingBottom || '0') || 0) +
						(Number.parseFloat(completedStyle.borderTopWidth || '0') || 0),
				cardPaddingBottomPx: Number.parseFloat(cardStyle.paddingBottom || '0') || 0,
				bodyPaddingVerticalPx:
					(Number.parseFloat(bodyStyle.paddingTop || '0') || 0) +
					(Number.parseFloat(bodyStyle.paddingBottom || '0') || 0),
				bodyScrollHeightPx: Math.ceil(body.scrollHeight),
				renderedCardScrollHeightPx: Math.ceil(card.scrollHeight),
				contentRegionScrollHeightPx: Math.ceil(contentRegion.scrollHeight),
			};
			setChecklistLayoutMetrics((previous) => {
				const changed = Object.entries(nextMetrics).some(([key, value]) => Math.abs((previous as Record<string, number>)[key] - value) > 0.5);
				if (!changed) return previous;
				requestChecklistLayoutRefresh();
				return nextMetrics;
			});
		};

		const scheduleMeasure = (): void => {
			if (frameId) window.cancelAnimationFrame(frameId);
			frameId = window.requestAnimationFrame(() => {
				frameId = 0;
				measure();
			});
		};

		// Run synchronously on first commit so CSS vars are set before the browser
		// paints - avoids a visible gap when the initial estimate is slightly off.
		measure();
		const observer = new ResizeObserver(() => scheduleMeasure());
		if (cardRef.current) observer.observe(cardRef.current);
		if (headerRef.current) observer.observe(headerRef.current);
		if (metaChipRowRef.current) observer.observe(metaChipRowRef.current);
		if (bodyRef.current) observer.observe(bodyRef.current);
		if (completedSectionRef.current) observer.observe(completedSectionRef.current);
		if (completedToggleRef.current) observer.observe(completedToggleRef.current);
		if (linkPreviewRailRef.current) observer.observe(linkPreviewRailRef.current);
		if (footerRef.current) observer.observe(footerRef.current);
		window.addEventListener('resize', scheduleMeasure);
		const viewport = window.visualViewport;
		viewport?.addEventListener('resize', scheduleMeasure);

		return () => {
			if (frameId) window.cancelAnimationFrame(frameId);
			observer.disconnect();
			window.removeEventListener('resize', scheduleMeasure);
			viewport?.removeEventListener('resize', scheduleMeasure);
		};
	}, [renderedActiveChecklistRowsSignature, requestChecklistLayoutRefresh, showCompleted, type, !!props.metaChips]);

	// Diagnostics only (`?scrollDiag=1` / `?cardDiag=1`): one row per React commit in
	// a checklist card's first moments after mounting — every term the height formula
	// used, next to what the DOM actually laid out. Declared AFTER the measuring
	// layout effect above so each row sees the DOM that measurement just read.
	// Strictly read-only; does nothing at all unless a diag flag is on.
	const diagMountIdRef = React.useRef(0);
	const diagMountAtRef = React.useRef(0);
	const diagRenderIndexRef = React.useRef(0);
	React.useLayoutEffect(() => {
		if (!NOTE_CARD_DIAG_REGISTRY_ENABLED || type !== 'checklist') return;
		const card = cardRef.current;
		if (!card || typeof window === 'undefined') return;
		if (!diagMountIdRef.current) {
			diagMountIdRef.current = nextNoteCardMountId();
			diagMountAtRef.current = performance.now();
		}
		diagRenderIndexRef.current += 1;
		const px = (element: HTMLElement | null): number => (element ? element.offsetHeight : 0);
		let lineCostSum = 0;
		for (const item of activeChecklistItemsToRender) lineCostSum += checklistItemLineCost(item.id);
		const cardStyle = window.getComputedStyle(card);
		recordNoteCardMountTrace(props.noteId, diagMountIdRef.current, {
			ms: Math.round(performance.now() - diagMountAtRef.current),
			render: diagRenderIndexRef.current,
			measurable: isElementLayoutMeasurable(card),
			showCompleted,
			usedHeaderPx: checklistLayoutMetrics.headerHeightPx,
			usedMetaPx: checklistLayoutMetrics.metaHeightPx,
			usedPreviewPx: checklistLayoutMetrics.linkPreviewHeightPx,
			usedCardPadBottomPx: checklistLayoutMetrics.cardPaddingBottomPx,
			usedBodyPadVPx: checklistLayoutMetrics.bodyPaddingVerticalPx,
			usedCompletedBasePx: checklistLayoutMetrics.completedBaseHeightPx,
			usedBodyScrollPx: checklistLayoutMetrics.bodyScrollHeightPx,
			lineHeightPx: collapsedChecklistLineHeightPx,
			lineBudget: collapsedAvailableLineBudget,
			usedLines: collapsedActiveFit.usedLineCount,
			itemsShown: activeChecklistItemsToRender.length,
			itemsTotal: activeChecklistItems.length,
			measuredLineCounts: Object.keys(lineCountById).length,
			lineCostSum,
			estimatedBodyPx: collapsedActiveFit.usedLineCount * collapsedChecklistLineHeightPx,
			measuredBodyPx: Math.max(0, checklistLayoutMetrics.bodyScrollHeightPx - checklistLayoutMetrics.bodyPaddingVerticalPx),
			bodyTermPx: collapsedActiveBodyContentHeightPx,
			collapsedMinPx: Math.round(collapsedChecklistMinHeightPx),
			domCardPx: card.offsetHeight,
			domCardMinHeight: cardStyle.minHeight,
			domCardMaxHeight: cardStyle.maxHeight,
			domHeaderPx: outerHeightWithMarginsPx(headerRef.current),
			domChipsPx: outerHeightWithMarginsPx(metaChipRowRef.current),
			domRegionPx: px(contentRegionRef.current),
			domBodyPx: px(bodyRef.current),
			domBodyScrollPx: bodyRef.current ? Math.ceil(bodyRef.current.scrollHeight) : 0,
			domCompletedPx: px(completedSectionRef.current),
			domPreviewPx: px(linkPreviewRailRef.current),
		});
	});

	// Pointer tracking distinguishes tap-to-open from drag/move gestures.
	const pointerDownRef = React.useRef<{ x: number; y: number; moved: boolean; pointerId: number } | null>(null);
	const suppressGestureOpenRef = React.useRef(false);
	// Long-press timer: fires the more-menu after 400ms without movement on touch devices.
	const longPressTimerRef = React.useRef<number>(0);
	const longPressFiredRef = React.useRef(false);

	const clearLongPressTimer = React.useCallback((): void => {
		if (longPressTimerRef.current) {
			window.clearTimeout(longPressTimerRef.current);
			longPressTimerRef.current = 0;
		}
	}, []);

	const tryOpen = React.useCallback((): void => {
		if (!props.onOpen) return;
		/**
		 * A tombstone does not open. For a permanently deleted note there is nothing behind the
		 * card at all; for a trashed one, opening would walk the user into a loss they have not
		 * agreed to yet.
		 *
		 * The guard belongs HERE rather than in CSS. The overlay swallows pointer events, which
		 * covers the mouse and the finger and nothing else - Enter and Space arrive through
		 * onKeyDown, and both paths funnel through this one callback.
		 */
		if (props.changeChipKind === 'removed' && !props.isTrashView) return;
		if (props.shouldSuppressOpen?.()) return;
		props.onOpen();
	}, [props]);

	const toggleCompletedSection = React.useCallback((): void => {
		setShowCompleted((prev) => {
			const next = !prev;
			setNoteCardCompletedExpanded(props.noteId, next);
			void updateUserPreferences(getDeviceId(), {
				noteCardCompletedExpandedPatch: { noteId: props.noteId, expanded: next },
			});
			if (typeof window !== 'undefined') {
				window.dispatchEvent(new CustomEvent('freemannotes:checklist-toggle', {
					detail: {
						noteId: props.noteId,
						expanded: next,
					},
				}));
			}
			requestChecklistLayoutRefresh();
			return next;
		});
	}, [props.noteId, requestChecklistLayoutRefresh]);

	const handleReminderAction = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		if (!canEdit) return;
		props.onAddReminder?.();
	}, [canEdit, props]);

	const handleDockAction = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		// Placeholder — stops propagation so the card doesn't open underneath.
		event.stopPropagation();
	}, []);

	const handlePaletteAction = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		if (!canEdit) return;
		setIsColorPickerOpen(true);
	}, [canEdit]);

	const handleColorSelect = React.useCallback((token: Parameters<typeof saveUserNoteColorToken>[2]): void => {
		saveUserNoteColorToken(getDeviceId(), props.noteId, token);
		setIsColorPickerOpen(false);
	}, [props.noteId]);

	const handleAddCollaborator = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		if (!canEdit) return;
		props.onAddCollaborator?.();
	}, [canEdit, props]);

	const handleAddImage = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		if (!canEdit) return;
		props.onAddImage?.();
	}, [canEdit, props]);

	const handleMoreMenuAction = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		const cardRect = cardRef.current?.getBoundingClientRect();
		const footerRect = footerRef.current?.getBoundingClientRect();
		const triggerRect = event.currentTarget.getBoundingClientRect();
		// Card-triggered menus anchor to the card's left edge while using the
		// trigger/footer band for vertical placement so the desktop popover lines up
		// with the card instead of snapping tightly to the ellipsis button.
		props.onMoreMenu?.(
			cardRect
				? {
					top: footerRect?.top ?? triggerRect.top,
					left: cardRect.left,
					width: cardRect.width,
					height: footerRect?.height ?? triggerRect.height,
				}
				: null
		);
		event.currentTarget.blur();
	}, [props]);

	const handleRestoreAction = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		props.onRestoreNote?.();
	}, [props]);
	const renderInteractiveShell = preserveControlShell && !canEdit;
	const disablePaletteAction = !renderInteractiveShell && !canEdit;
	const disableReminderAction = !props.onAddReminder || (!renderInteractiveShell && !canEdit);
	const disableCollaboratorAction = !props.onAddCollaborator || (!renderInteractiveShell && !canEdit);
	const disableImageAction = !props.onAddImage || (!renderInteractiveShell && !canEdit);
	// The floating corner ellipsis is touch-only; fine-pointer desktops reopen the
	// same menu from the footer dock so the card body stays visually cleaner.
	const hasMenuButton = Boolean(props.onMoreMenu) && isCoarsePointerDevice();
	const disableChecklistCheckbox = !allowChecklistItemInteractions;
	const disableCompletedChecklistCheckbox = !allowCompletedItemInteractions;
	const headerTitleValue = title.trim().length > 0 ? title : t('note.untitled');
	const headerTitleRow = headerBannerUrl ? (
		<div className={`${styles.headerBannerTitleRow}${bannerColorsCard ? '' : ` ${styles.headerBannerTitleRowPlain}`}`} style={headerBannerTitleStyle}>
			<span className={styles.headerTitle} title={headerTitleValue}>
				{headerTitleValue}
			</span>
			<div className={styles.headerBadges}>
				{props.isPinned ? (
					<span aria-label={t('noteMenu.pinNote')} title={t('noteMenu.pinNote')} className={styles.pinBadge}>
						<FontAwesomeIcon icon={faThumbtack} />
					</span>
				) : null}
				{reminderAt ? (
					<span aria-label={reminderLabel || t('note.addReminder')} title={reminderLabel || t('note.addReminder')} className={reminderBadgeClassName}>
						<FontAwesomeIcon icon={faBell} />
					</span>
				) : null}
				{props.hasPendingSync ? (
					<span aria-label={t('note.pendingSync')} title={t('note.pendingSync')} className={styles.pendingSync}>
						↻
					</span>
				) : null}
			</div>
		</div>
	) : null;

	// One source of truth for "does this card wear the treatment", so the border signal, the
	// overlay and the aria-label can never disagree about it.
	// A removal earns the treatment even with no chips in it: an unattributed deletion still has
	// to explain itself, and "this note was deleted" is the message either way.
	const hasChangeTreatment = Boolean(
		props.changeChipRow
		&& (props.changeChipRow.chips.length > 0 || props.changeChipKind === 'removed')
	);
	// Held on the grid, but the note behind it is gone. It is not a control, so it does not claim
	// to be one: no button role, nothing to tab to. The aria-label still carries what happened.
	const isRemovedTombstone = props.changeChipKind === 'removed' && !props.isTrashView;

	return (
		<MentionDocContext.Provider value={props.docId ?? null}>
		<article
			ref={cardRef}
			className={`${styles.card}${showLinkedDrawingPreview || showImageGridPreview ? ` ${styles.mediaPreviewCard}` : ''}${type === 'checklist' && !showLinkedDrawingPreview && !showImageGridPreview ? ` ${styles.checklistCard}` : ''}${type === 'checklist' && !showLinkedDrawingPreview && !showImageGridPreview && (!showCompleted || completedChecklistItems.length === 0) ? ` ${styles.checklistCardCollapsed}` : ''}${type === 'checklist' && !showLinkedDrawingPreview && !showImageGridPreview && showCompleted && completedChecklistItems.length > 0 ? ` ${styles.checklistCardCompletedExpanded}` : ''}${props.isMoreMenuOpen ? ` ${styles.moreMenuOpen}` : ''}${props.isTrashView ? ` ${styles.trashCard}` : ''}${headerBannerUrl && bannerColorsCard ? ` ${styles.cardWithBannerHighlight}` : ''}${hasChangeTreatment ? ` ${styles.cardChanged}` : ''}`}
			style={cardStyle}
			data-note-card="true"
			data-drag-handle={props.useWholeCardDragHandle ? 'true' : undefined}
			aria-label={hasChangeTreatment && props.changeChipLabel ? `Note ${props.noteId}. ${props.changeChipLabel}` : `Note ${props.noteId}`}
			role={props.onOpen && !isRemovedTombstone ? 'button' : undefined}
			tabIndex={props.onOpen && !isRemovedTombstone ? 0 : undefined}
			onPointerDown={(e) => {
				// Track initial point; open action is decided on pointer up if movement stayed small.
				if (!props.onOpen && !props.onMoreMenu) return;
				if (isInteractiveTarget(e.target)) return;
				suppressGestureOpenRef.current = false;
				if (e.pointerType === 'touch' || isCoarsePointerDevice()) {
					const now = Date.now();
					const gestureRecentlyClaimed = activeTouchOpenGesturePointerId !== null && (now - activeTouchOpenGestureStartedAt) < 700;
					if (gestureRecentlyClaimed && activeTouchOpenGesturePointerId !== e.pointerId) {
						suppressGestureOpenRef.current = true;
						pointerDownRef.current = null;
						clearLongPressTimer();
						return;
					}
					activeTouchOpenGesturePointerId = e.pointerId;
					activeTouchOpenGestureStartedAt = now;
				}
				// If the touch started on the drag handle, let pragmatic-drag-and-drop
				// own the gesture instead of capturing it at the card root.
				const target = e.target as HTMLElement | null;
				const isDragHandle = Boolean(target?.closest('[data-drag-handle="true"]'));
				// Touch/coarse branch: capture the pointer so this interaction stays
				// bound to the card element even if the editor overlay mounts before
				// compatibility events are delivered.
				if (!isDragHandle && (e.pointerType === 'touch' || isCoarsePointerDevice()) && typeof e.currentTarget.setPointerCapture === 'function') {
					try {
						e.currentTarget.setPointerCapture(e.pointerId);
					} catch {
						// Ignore browsers/devices that reject capture for this pointer.
					}
				}
				pointerDownRef.current = {
					x: e.clientX,
					y: e.clientY,
					moved: false,
					pointerId: e.pointerId,
				};
				longPressFiredRef.current = false;
				clearLongPressTimer();
			}}
			onPointerMove={(e) => {
				// Mark as moved beyond threshold to suppress accidental open during drag/scroll.
				if (suppressGestureOpenRef.current) return;
				const state = pointerDownRef.current;
				if (!state) return;
				if (state.pointerId !== e.pointerId) return;
				const dx = e.clientX - state.x;
				const dy = e.clientY - state.y;
				// Allow a bit of natural finger drift during long-press so mobile
				// users don't have to hold perfectly still to open the menu.
				if (dx * dx + dy * dy > 144) {
					state.moved = true;
					clearLongPressTimer();
				}
			}}
			onPointerUp={(e) => {
				// Treat as click/tap only if the pointer did not move significantly.
				clearLongPressTimer();
				if (activeTouchOpenGesturePointerId === e.pointerId) {
					activeTouchOpenGesturePointerId = null;
				}
				if (typeof e.currentTarget.releasePointerCapture === 'function' && e.currentTarget.hasPointerCapture(e.pointerId)) {
					try {
						e.currentTarget.releasePointerCapture(e.pointerId);
					} catch {
						// Ignore if the pointer wasn't captured.
					}
				}
				const state = pointerDownRef.current;
				pointerDownRef.current = null;
				if (suppressGestureOpenRef.current) {
					suppressGestureOpenRef.current = false;
					return;
				}
				if (!state) return;
				if (state.pointerId !== e.pointerId) return;
				if (state.moved) return;
				if (longPressFiredRef.current) return;
				if (isInteractiveTarget(e.target)) return;
				// Touch/coarse branch: the same physical tap can generate delayed
				// compatibility mouse events. We suppress them before opening so they
				// cannot retarget into the newly mounted editor controls.
				if (e.pointerType === 'touch' || isCoarsePointerDevice()) {
					if (e.cancelable) e.preventDefault();
					e.stopPropagation();
					suppressNextDocumentCompatibilityMouseEvents();
				}
				tryOpen();
			}}
			onPointerCancel={(e) => {
				// Cancellation branch: always release any capture to avoid pointer
				// lifecycle leaks that can affect subsequent gestures.
				clearLongPressTimer();
				if (activeTouchOpenGesturePointerId === e.pointerId) {
					activeTouchOpenGesturePointerId = null;
				}
				if (typeof e.currentTarget.releasePointerCapture === 'function' && e.currentTarget.hasPointerCapture(e.pointerId)) {
					try {
						e.currentTarget.releasePointerCapture(e.pointerId);
					} catch {
						// Ignore if the pointer wasn't captured.
					}
				}
				pointerDownRef.current = null;
				suppressGestureOpenRef.current = false;
			}}
			onTouchEnd={(e) => {
				// Guard kept for any future long-press gesture owner on this card path.
				if (longPressFiredRef.current) {
					e.preventDefault();
					// Consume this guard once so later taps (for example metadata chips)
					// are not blocked if they stop pointer-down propagation at the card root.
					longPressFiredRef.current = false;
				}
			}}
			onContextMenu={(e) => {
				// On coarse (touch) devices suppress the browser/OS context-menu
				// long-press gesture. We already handle long-press ourselves and
				// the OS fires its own haptic feedback when it detects the gesture,
				// which appears to the user as an unwanted second vibration.
				if (isCoarsePointerDevice()) {
					e.preventDefault();
				}
			}}
			onKeyDown={(e) => {
				if (!props.onOpen) return;
				if (e.currentTarget !== e.target) return;
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					tryOpen();
				}
			}}
		>
			<div
				className={`${styles.header}${noteBannerFile ? ` ${styles.headerWithBanner}` : ` ${styles.headerPlain}`}`}
				data-banner-title={headerBannerUrl ? bannerTitlePosition : undefined}
				ref={handleHeaderRef}
				data-drag-handle="true"
				{...props.dragHandleProps}
				onClick={(e) => {
					// Drag-handle clicks should not bubble and open the note.
					e.stopPropagation();
				}}
			>
				{headerBannerUrl ? (
					headerTitleRow
				) : null}
				{headerBannerUrl ? (
					<div
						className={styles.headerBannerMedia}
						style={{
							...headerBannerPresentationStyle,
							order: bannerTitlePosition === 'above' ? 1 : 0,
						}}
					>
						<img className={styles.headerBannerImage} src={headerBannerUrl} alt="" aria-hidden="true" />
					</div>
				) : null}
				{headerBannerUrl ? null : (
					<>
						<span className={styles.headerTitle} title={headerTitleValue}>
							{headerTitleValue}
						</span>
						<div className={styles.headerBadges}>
							{props.isPinned ? (
								<span aria-label={t('noteMenu.pinNote')} title={t('noteMenu.pinNote')} className={styles.pinBadge}>
									<FontAwesomeIcon icon={faThumbtack} />
								</span>
							) : null}
							{reminderAt ? (
								<span aria-label={reminderLabel || t('note.addReminder')} title={reminderLabel || t('note.addReminder')} className={reminderBadgeClassName}>
									<FontAwesomeIcon icon={faBell} />
								</span>
							) : null}
							{props.hasPendingSync ? (
								<span aria-label={t('note.pendingSync')} title={t('note.pendingSync')} className={styles.pendingSync}>
									↻
								</span>
							) : null}
						</div>
					</>
				)}
			</div>

			{props.metaChips ? (
				<div
					ref={metaChipRowRef}
					className={styles.metaChipRow}
				>
					{props.metaChips}
				</div>
			) : null}

			{props.isTrashView && props.onRestoreNote ? (
				<div className={styles.trashRestoreRow}>
					<button
						type="button"
						className={styles.trashRestoreButton}
						onPointerDown={(e) => e.stopPropagation()}
						onClick={handleRestoreAction}
						aria-label={t('noteMenu.restoreNote')}
					>
						<span className={styles.trashRestoreIcon} aria-hidden="true">
							<FontAwesomeIcon icon={faRotateLeft} />
						</span>
						<span>{t('noteMenu.restoreNote')}</span>
					</button>
				</div>
			) : null}

			<div ref={contentRegionRef} className={`${styles.contentRegion}${type === 'checklist' && !showLinkedDrawingPreview && !showImageGridPreview && showCompleted && completedChecklistItems.length > 0 ? ` ${styles.contentRegionCompletedExpanded}` : ''}`}>
				{suppressContentInteractions ? (
					<div
						className={styles.contentInteractionGuard}
						aria-hidden="true"
						onPointerDown={(event) => {
							if (event.cancelable) event.preventDefault();
							event.stopPropagation();
						}}
						onPointerUp={(event) => {
							if (event.cancelable) event.preventDefault();
							event.stopPropagation();
						}}
						onClick={(event) => {
							event.preventDefault();
							event.stopPropagation();
						}}
					/>
				) : null}
				{type === 'drawing' ? (
					/* Native drawing note: variable-height thumbnail showing the full drawing */
					<div ref={bodyRef} className={`${styles.body} ${styles.drawingBody}`} data-note-drag-manual="true">
						{drawingThumbnailUrl ? (
							<img
								className={styles.drawingThumbnail}
								src={drawingThumbnailUrl}
								alt=""
								draggable={false}
								onDragStart={(e) => e.preventDefault()}
							/>
						) : (
							<div className={styles.drawingThumbnailSkeleton} aria-hidden="true" />
						)}
					</div>
				) : showMediaPreview ? (
					/* Mixed media grid: drawing thumbnails (slot 0, 1) + image thumbnails, up to 4 total.
					   Cell count is fixed at render time so card height never oscillates on async loads. */
					<div ref={bodyRef} className={`${styles.body} ${styles.mediaImageBody}`} data-note-drag-manual="true">
						<div className={styles.mediaImageGrid}>
							{drawingSlots > 0 && linkedDrawingIds[0] ? (
								<div key={`d0-${linkedDrawingIds[0]}`} className={styles.mediaImageGridCell}>
									{linkedDrawingThumbnail0 ? (
										<img className={styles.mediaImageThumb} src={linkedDrawingThumbnail0} alt="" draggable={false} onDragStart={(e) => e.preventDefault()} />
									) : null}
								</div>
							) : null}
							{drawingSlots > 1 && linkedDrawingIds[1] ? (
								<div key={`d1-${linkedDrawingIds[1]}`} className={styles.mediaImageGridCell}>
									{linkedDrawingThumbnail1 ? (
										<img className={styles.mediaImageThumb} src={linkedDrawingThumbnail1} alt="" draggable={false} onDragStart={(e) => e.preventDefault()} />
									) : null}
								</div>
							) : null}
							{noteImages.slice(0, imageSlots).map((image) => (
								<div key={image.id} className={styles.mediaImageGridCell}>
									<img className={styles.mediaImageThumb} src={image.url} alt="" draggable={false} onDragStart={(e) => e.preventDefault()} />
								</div>
							))}
						</div>
					</div>
				) : type === 'text' ? (
					<div ref={bodyRef} className={`${styles.body}`} data-note-drag-manual="true">
						<div ref={contentPreviewRef} className={`${styles.contentPreview}${textPreviewLayout.isOverflowing ? ` ${styles.contentPreviewOverflowing}` : ''}`} style={textPreviewStyle}>{renderRichPreview(richContent, allowLinkInteractions, allowChecklistItemInteractions && canEdit ? handleToggleRichTaskItem : undefined, props.noteId, deniedNoteIds, liveAvatarLookup) ?? content}</div>
					</div>
				) : (
					<>
						<div ref={bodyRef} className={`${styles.body}`} data-note-drag-manual="true">
							<ul ref={checklistRef} className={styles.checklist}>
								{activeChecklistItemsToRender.map((item) => (
									<li key={item.id} className={`${styles.checklistItem}${multilineById[item.id] ? ` ${styles.checklistItemMultiline}` : ''}${item.parentId ? ` ${styles.childItem}` : ''}`}>
										<span
											className={styles.checklistCheckboxHitArea}
											onPointerDown={allowChecklistItemInteractions ? (e) => e.stopPropagation() : undefined}
											onPointerUp={allowChecklistItemInteractions ? (e) => e.stopPropagation() : undefined}
											onClick={allowChecklistItemInteractions ? (e) => {
												e.stopPropagation();
												toggleNoteCardChecklistItem(item.id, !item.completed);
											} : undefined}
											aria-label={item.completed ? 'Completed' : 'Not completed'}
										>
											<input
												type="checkbox"
												className={styles.checklistCheckbox}
												checked={item.completed}
												disabled={disableChecklistCheckbox}
												readOnly
											/>
										</span>
										<div className={`${styles.checklistText}${clampedById[item.id] ? ` ${styles.checklistTextClamped}` : ''}`} data-checklist-text-id={item.id}>
											{renderChecklistCardContent(item, renderRichPreview(item.richContent ?? createRichTextDocFromPlainText(item.text), allowLinkInteractions, undefined, undefined, deniedNoteIds, liveAvatarLookup) ?? item.text)}
										</div>
									</li>
								))}
							</ul>
							{hiddenActiveChecklistCountToRender > 0 ? (
								<div className={`${styles.checklistMore} ${styles.activeChecklistMore}`}>+{hiddenActiveChecklistCountToRender} more</div>
							) : null}
						</div>

						<div ref={completedSectionRef} className={styles.completedSection}>
							<div ref={completedToggleRef as React.RefObject<HTMLDivElement>} className={styles.completedToggleRow}>
							{allowCompletedItemInteractions ? (
								<button
									type="button"
									className={styles.completedToggle}
									onPointerDown={(e) => e.stopPropagation()}
									onClick={(e) => {
										e.stopPropagation();
										if (completedChecklistItems.length <= 0) return;
										toggleCompletedSection();
									}}
									disabled={completedChecklistItems.length <= 0}
								>
										<span className={styles.completedToggleArrow} aria-hidden="true">
											<span className={`${styles.completedToggleArrowIcon}${showCompleted ? ` ${styles.completedToggleArrowIconOpen}` : ''}`} />
										</span>
									<span>{completedChecklistItems.length} {t('editors.completedItems')}</span>
								</button>
							) : (
								<div className={styles.completedToggle}>
										<span className={styles.completedToggleArrow} aria-hidden="true">
											<span className={`${styles.completedToggleArrowIcon}${showCompleted ? ` ${styles.completedToggleArrowIconOpen}` : ''}`} />
										</span>
									<span>{completedChecklistItems.length} {t('editors.completedItems')}</span>
								</div>
							)}
							{hasMenuButton ? (
								<button
									type="button"
									className={styles.cardMenuButton}
									onPointerDown={(e) => e.stopPropagation()}
									onClick={handleMoreMenuAction}
									aria-label={t('editors.dockAction')}
								>
									<FontAwesomeIcon icon={faEllipsisVertical} />
								</button>
							) : null}
							</div>
							{showCompleted && completedChecklistItems.length > 0 ? (
								<div className={styles.completedDropdown}>
									<ul className={styles.checklist}>
										{visibleCompletedRows.map(({ kind, item }) => kind === 'ghost' ? (
											<li key={`ghost-${item.id}`} className={`${styles.checklistItem}${multilineById[item.id] ? ` ${styles.checklistItemMultiline}` : ''} ${styles.checklistGhostItem}`} aria-hidden="true">
												<span className={styles.checklistCheckboxHitArea}>
													<input type="checkbox" className={styles.checklistCheckbox} checked={false} disabled readOnly tabIndex={-1} />
												</span>
												<div className={styles.checklistText}>
													{renderChecklistCardContent(item, renderRichPreview(item.richContent ?? createRichTextDocFromPlainText(item.text), false, undefined, undefined, deniedNoteIds, liveAvatarLookup) ?? item.text)}
												</div>
											</li>
										) : (
											<li key={item.id} className={`${styles.checklistItem}${multilineById[item.id] ? ` ${styles.checklistItemMultiline}` : ''}${item.parentId ? ` ${styles.childItem}` : ''}`}>
												<span
													className={styles.checklistCheckboxHitArea}
													onPointerDown={allowCompletedItemInteractions ? (e) => e.stopPropagation() : undefined}
													onPointerUp={allowCompletedItemInteractions ? (e) => e.stopPropagation() : undefined}
													onClick={allowCompletedItemInteractions ? (e) => {
														e.stopPropagation();
														toggleNoteCardChecklistItem(item.id, !item.completed);
													} : undefined}
													aria-label={item.completed ? 'Completed' : 'Not completed'}
												>
													<input
														type="checkbox"
														className={styles.checklistCheckbox}
														checked={item.completed}
														disabled={disableCompletedChecklistCheckbox}
														readOnly
													/>
												</span>
												<div className={`${styles.checklistText} ${styles.checklistTextCompleted}${clampedById[item.id] ? ` ${styles.checklistTextClamped}` : ''}`} data-checklist-text-id={item.id}>
													{renderChecklistCardContent(item, renderRichPreview(item.richContent ?? createRichTextDocFromPlainText(item.text), allowLinkInteractions, undefined, undefined, deniedNoteIds, liveAvatarLookup) ?? item.text)}
												</div>
											</li>
										))}
									</ul>
									{hiddenCompletedChecklistCount > 0 ? (
										<div className={`${styles.checklistMore} ${styles.completedChecklistMore}`}>+{hiddenCompletedChecklistCount} completed items</div>
									) : null}
								</div>
							) : null}
						</div>
					</>
				)}

				{props.docId ? (
					<div ref={linkPreviewRailRef} className={`${styles.linkPreviewRail}`}>
						<NoteLinkPanel docId={props.docId} authUserId={props.authUserId} fallbackLinks={extractedLinks} initialLinks={props.initialLinkRecords} canEdit={canEdit} onDeleteLink={handleDeletePreview} variant="rail" maxItems={noteCardLinkPreviewMaxItems} disableInitialRemoteRefresh disableOpenLinks={!allowLinkInteractions} />
					</div>
				) : null}
			</div>
				{hasMenuButton && !(type === 'checklist' && !showLinkedDrawingPreview && !showImageGridPreview) ? (
					<div className={styles.cardMenuRow}>
					<button
						type="button"
						className={styles.cardMenuButton}
						onPointerDown={(e) => e.stopPropagation()}
						onClick={handleMoreMenuAction}
						aria-label={t('editors.dockAction')}
					>
						<FontAwesomeIcon icon={faEllipsisVertical} />
					</button>
					</div>
				) : null}
			{/* A trashed card gets no dock — see .trashCard in the stylesheet, which hides this and
			    reclaims the space it reserved. Hidden in CSS rather than with the `hidden`
			    attribute or by not rendering: .cardFooter sets `display: block`, which beats the
			    UA rule for [hidden], and the element is left in place so the measurement refs
			    hanging off it behave exactly as they always have. */}
			<div ref={footerRef} className={`${styles.cardFooter}${suppressContentInteractions ? ` ${styles.cardFooterGuarded}` : ''}`}>
				{/* Desktop-only footer dock mirrors the editor action strip so note
				    cards and editors share the same action vocabulary. */}
				<nav className={styles.cardDock} aria-label={t('editors.bottomDock')}>
					<div className={styles.cardDockLeft}>
						{props.onMoreMenu ? (
							<button
								type="button"
								className={styles.cardDockButton}
								onPointerDown={(e) => e.stopPropagation()}
								onClick={handleMoreMenuAction}
								aria-label={t('editors.dockAction')}
							>
								<FontAwesomeIcon icon={faEllipsisVertical} />
							</button>
						) : null}
						<button
							type="button"
							className={styles.cardDockButton}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={handlePaletteAction}
							aria-label={t('noteColors.dialogTitle')}
							aria-disabled={!canEdit || undefined}
							disabled={disablePaletteAction}
						>
							<FontAwesomeIcon icon={faPalette} />
						</button>
						<button
							type="button"
							className={styles.cardDockButton}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={handleReminderAction}
							aria-label={t('note.addReminder')}
							aria-disabled={!canEdit || undefined}
							disabled={disableReminderAction}
						>
							<FontAwesomeIcon icon={faBell} />
						</button>
						<button
							type="button"
							className={styles.cardDockButton}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={handleAddCollaborator}
							aria-label={t('editors.dockAction')}
							aria-disabled={!canEdit || undefined}
							disabled={disableCollaboratorAction}
						>
							<FontAwesomeIcon icon={faUserPlus} />
						</button>
						<button
							type="button"
							className={styles.cardDockButton}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={props.onAddImage ? handleAddImage : handleDockAction}
							aria-label={t('editors.dockAction')}
							aria-disabled={!canEdit || undefined}
							disabled={disableImageAction}
						>
							<FontAwesomeIcon icon={faImage} />
						</button>
					</div>
				</nav>
			</div>
			<NoteColorPickerModal
				isOpen={isColorPickerOpen}
				themeId={props.themeId}
				selectedToken={colorToken}
				onClose={() => setIsColorPickerOpen(false)}
				onSelect={handleColorSelect}
			/>
			{/* Last child so it paints over the content it is shading, and absolutely positioned so
			    it never joins the flex flow the packer measures. Not rendered in trash view: that
			    card already has its own dim-and-blur treatment and a restore button to keep clear. */}
			{hasChangeTreatment && !props.isTrashView && props.changeChipRow ? (
				<NoteChangeOverlay
					row={props.changeChipRow}
					overflowLabel={props.changeChipOverflowLabel ?? ''}
					kind={props.changeChipKind}
					removedLabel={props.changeChipRemovedLabel}
					removedFallbackLabel={props.changeChipRemovedFallbackLabel}
				/>
			) : null}
		</article>
		</MentionDocContext.Provider>
	);
}
