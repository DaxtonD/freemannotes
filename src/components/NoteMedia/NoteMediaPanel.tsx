import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faImage, faListUl, faPen, faPlus, faTableCellsLarge, faTrash } from '@fortawesome/free-solid-svg-icons';
import { formatAddedAt, isMadeUpImageName, realImageName } from '../../core/attachmentCardText';
import { attachmentBaseName, attachmentNameExtension, normalizeAttachmentName } from '../../core/attachmentNames';
import { renameAttachment } from '../../core/attachmentRenameQueue';
import { useI18n } from '../../core/i18n';
import { RenameAttachmentDialog } from '../AttachmentRename/RenameAttachmentDialog';
import { useIsInsideAttachmentBrowser } from '../NoteAttachments/attachmentBrowserContext';
import { PANEL_VIEW_MODE_STORAGE_KEYS, usePanelViewMode } from '../../core/panelViewMode';
import { orderAttachments, useAttachmentOrder } from '../../core/attachmentOrder';
import { AttachmentSortMenu } from '../NoteAttachments/AttachmentSortMenu';
import { ReorderableAttachmentList } from '../NoteAttachments/ReorderableAttachmentList';
import type * as Y from 'yjs';
import { getConnectionQuality, subscribeConnectionQualityChange } from '../../core/networkQuality';
import { deleteNoteImage, type NoteImageRecord } from '../../core/noteMediaApi';
import {
	deleteQueuedNoteImage,
	emitNoteMediaChanged,
	filterQueuedUploadsNotYetRemote,
	filterRemoteNoteImagesByPendingDeletes,
	getCachedRemoteNoteImages,
	getNoteMediaChangedEventName,
	readStoredNoteImagePreviewRows,
	readStoredRemoteNoteImages,
	readQueuedNoteImages,
	readQueuedNoteImageDeletions,
	refreshRemoteNoteImages,
	pruneDeletedRemoteNoteImage,
	queueRemoteNoteImageDeletion,
	scheduleQueuedNoteImageFlush,
	type StoredNoteImagePreviewRecord,
	type QueuedNoteImageRow,
} from '../../core/noteMediaStore';
import { useResolvedNoteImageSource } from './useResolvedNoteImageSource';
import { NoteImageViewer } from './NoteImageViewer';
import { useIsEncryptedDoc } from '../../core/e2ee/useEncryptedDoc';
import styles from './NoteMediaPanel.module.css';

type NoteMediaPanelProps = {
	docId: string;
	authUserId?: string | null;
	canEdit: boolean;
	onAddImage?: (() => void) | undefined;
	/** When true, skip server-side API calls — the note hasn't been persisted yet. */
	isPendingNew?: boolean;
	showEyebrow?: boolean;
	/** The note itself, which keeps the sort and any hand-made order. Without it: newest first, no sorting. */
	noteDoc?: Y.Doc | null;
};

type LocalPreviewItem = QueuedNoteImageRow & {
	previewUrl: string | null;
};

type ViewerState = {
	items: Array<{
		src: string;
		fallbackThumbnailBlob?: Blob | null;
		thumbnailUrl?: string | null;
		title: string;
		subtitle?: string | null;
	}>;
	index: number;
};

type RemoteImageThumbProps = {
	image: NoteImageRecord;
	preview: StoredNoteImagePreviewRecord | null;
	alt: string;
};

function RemoteImageThumb(props: RemoteImageThumbProps): React.JSX.Element {
	const resolvedImage = useResolvedNoteImageSource({
		fullUrl: props.image.originalUrl,
		thumbnailUrl: props.image.thumbnailUrl,
		offlineThumbnailBlob: props.preview?.thumbnailBlob || null,
		mode: 'thumbnail',
	});

	if (resolvedImage.showPlaceholder || !resolvedImage.src) {
		return (
			<div className={`${styles.thumb} ${styles.thumbPlaceholder}`} aria-hidden="true">
				<FontAwesomeIcon icon={faImage} />
			</div>
		);
	}

	return (
		<img className={styles.thumb} src={resolvedImage.src} alt={props.alt} onLoad={resolvedImage.onImageLoad} onError={resolvedImage.fallbackToOfflinePreview} />
	);
}

function isOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeDate(value: string, locale: string): string {
	const time = Date.parse(value);
	if (!Number.isFinite(time)) return '';
	const deltaMs = time - Date.now();
	const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
	const minuteDelta = Math.round(deltaMs / 60_000);
	if (Math.abs(minuteDelta) < 60) return rtf.format(minuteDelta, 'minute');
	const hourDelta = Math.round(deltaMs / 3_600_000);
	if (Math.abs(hourDelta) < 24) return rtf.format(hourDelta, 'hour');
	const dayDelta = Math.round(deltaMs / 86_400_000);
	return rtf.format(dayDelta, 'day');
}

/**
 * Scrolls the nearest scrolling list around `element` just enough to show it (like scrollIntoView
 * with 'nearest'), and touches nothing further out: not clipping containers (overflow hidden or
 * clip, which aren't lists), not the editor, not the page. See the effect that calls it.
 */
function revealInOwnScroller(element: HTMLElement): void {
	if (typeof window === 'undefined') return;
	for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
		const style = window.getComputedStyle(node);
		const listX = /(auto|scroll)/.test(style.overflowX);
		const listY = /(auto|scroll)/.test(style.overflowY);
		// The first container that is a list at all is the boundary, even when it has too little in
		// it to scroll right now: the walk must never carry on past it to the editor or the page.
		// (In the media sheet that's the sheet's own body, measured 2026-12-22.)
		if (!listX && !listY) continue;
		const scrollsX = listX && node.scrollWidth > node.clientWidth;
		const scrollsY = listY && node.scrollHeight > node.clientHeight;
		if (!scrollsX && !scrollsY) return;
		const target = element.getBoundingClientRect();
		const box = node.getBoundingClientRect();
		const nearest = (start: number, end: number, boxStart: number, boxEnd: number): number => {
			if (start < boxStart) return start - boxStart;
			if (end > boxEnd) return end - boxEnd;
			return 0;
		};
		const left = scrollsX ? nearest(target.left, target.right, box.left, box.right) : 0;
		const top = scrollsY ? nearest(target.top, target.bottom, box.top, box.bottom) : 0;
		if (left !== 0 || top !== 0) node.scrollBy({ left, top, behavior: 'smooth' });
		return;
	}
}

/**
 * Its own name, or when it was added if a camera or phone named it: the camera starts from
 * "photo-1" every time it opens, so one note could list five "photo-1"s (attachmentCardText.ts).
 */
function getDisplayImageTitle(fileName: string | null | undefined, createdAt: string | null | undefined, fallback: string): string {
	return realImageName(fileName) ?? (formatAddedAt(createdAt) || fallback);
}

export function NoteMediaPanel(props: NoteMediaPanelProps): React.JSX.Element {
	// An encrypted workspace's note can't have these yet: the panel keeps its place, says why, and
	// offers no Add (e2ee/encryptedWorkspaceSet.ts).
	const encryptedNote = useIsEncryptedDoc(props.docId);
	const insideAttachmentBrowser = useIsInsideAttachmentBrowser();
	const { t, locale } = useI18n();
	// The browser modal's subtitle already says "Images"; see attachmentBrowserContext.
	const showEyebrow = props.showEyebrow !== false && !insideAttachmentBrowser;
	const [remoteImages, setRemoteImages] = React.useState<readonly NoteImageRecord[]>(() => getCachedRemoteNoteImages(props.docId));
	const [queuedImages, setQueuedImages] = React.useState<readonly QueuedNoteImageRow[]>([]);
	const [queuedDeletions, setQueuedDeletions] = React.useState<readonly QueuedNoteImageRow[]>([]);
	const [loading, setLoading] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [deletingId, setDeletingId] = React.useState<string | null>(null);
	const [renamingImage, setRenamingImage] = React.useState<NoteImageRecord | null>(null);
	const [viewerState, setViewerState] = React.useState<ViewerState | null>(null);
	const [localPreviewItems, setLocalPreviewItems] = React.useState<readonly LocalPreviewItem[]>([]);
	const [storedPreviewRows, setStoredPreviewRows] = React.useState<readonly StoredNoteImagePreviewRecord[]>([]);
	const newestQueuedTileRef = React.useRef<HTMLDivElement | null>(null);
	const previousQueuedCountRef = React.useRef(0);
	const tileTouchStartRef = React.useRef<{ index: number; x: number; y: number } | null>(null);
	const lastTouchOpenRef = React.useRef<{ index: number; at: number } | null>(null);
	const deleteTouchHandledRef = React.useRef<{ id: string; at: number } | null>(null);
	const [viewMode, toggleViewMode] = usePanelViewMode(PANEL_VIEW_MODE_STORAGE_KEYS.images, 'card');

	const refresh = React.useCallback(async (options?: { silent?: boolean }) => {
		if (!options?.silent) setLoading(true);
		setError(null);
		try {
			const loadRemoteImages = async (): Promise<readonly NoteImageRecord[]> => {
				// Unsaved notes are not in registry yet, so `/api/note-media` can 403/404
				// even after a successful upload. Keep showing local cache + IDB previews
				// until the note is published on Save.
				if (props.isPendingNew) {
					const cached = getCachedRemoteNoteImages(props.docId);
					if (cached.length > 0) return cached;
					const stored = await readStoredRemoteNoteImages(props.docId);
					return stored.length > 0 ? stored : cached;
				}
				return refreshRemoteNoteImages(props.docId).catch(async () => {
					const stored = await readStoredRemoteNoteImages(props.docId);
					return stored.length > 0 ? stored : getCachedRemoteNoteImages(props.docId);
				});
			};
			const [remoteImages, queuedResponse, queuedDeleteResponse, previewRows] = await Promise.all([
				loadRemoteImages(),
				props.authUserId ? readQueuedNoteImages(props.authUserId, props.docId) : Promise.resolve([]),
				props.authUserId ? readQueuedNoteImageDeletions(props.authUserId, props.docId) : Promise.resolve([]),
				readStoredNoteImagePreviewRows(props.docId),
			]);
			setRemoteImages(remoteImages);
			setQueuedImages(queuedResponse);
			setQueuedDeletions(queuedDeleteResponse);
			setStoredPreviewRows(previewRows);
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : 'Unable to load note media');
			setRemoteImages(await readStoredRemoteNoteImages(props.docId));
			setQueuedImages(props.authUserId ? await readQueuedNoteImages(props.authUserId, props.docId) : []);
			setQueuedDeletions(props.authUserId ? await readQueuedNoteImageDeletions(props.authUserId, props.docId) : []);
			setStoredPreviewRows(await readStoredNoteImagePreviewRows(props.docId));
		} finally {
			setLoading(false);
		}
	}, [props.authUserId, props.docId, props.isPendingNew]);

	React.useEffect(() => {
		// Silent: remoteImages/etc. are already seeded synchronously from cache above,
		// so mounting (e.g. switching to this tab in the media dock) should never
		// flash a loading state — offline-first, it should just show what's there.
		void refresh({ silent: true });
	}, [refresh]);

	React.useEffect(() => {
		const objectUrls: string[] = [];
		// Index queued preview rows by queue row id so we can fall back to the IDB
		// thumbnail blob when the in-memory row.blob has been cleared (e.g. after
		// the app warm-loaded from IDB without re-reading the original file).
		const previewByQueuedId = new Map(
			storedPreviewRows
				.filter((r) => r.kind === 'queued')
				.map((r) => [r.id, r])
		);
		const nextItems = queuedImages.map((row) => {
			if (row.blob instanceof Blob) {
				const previewUrl = URL.createObjectURL(row.blob);
				objectUrls.push(previewUrl);
				return { ...row, previewUrl };
			}
			const previewRow = previewByQueuedId.get(row.id);
			if (previewRow?.thumbnailBlob instanceof Blob) {
				const previewUrl = URL.createObjectURL(previewRow.thumbnailBlob);
				objectUrls.push(previewUrl);
				return { ...row, previewUrl };
			}
			return {
				...row,
				previewUrl: typeof row.sourceUrl === 'string' && row.sourceUrl.trim().length > 0 ? row.sourceUrl.trim() : null,
			};
		});
		setLocalPreviewItems(nextItems);
		return () => {
			for (const previewUrl of objectUrls) {
				URL.revokeObjectURL(previewUrl);
			}
		};
	}, [queuedImages, storedPreviewRows]);

	// A photo just queued: bring its tile into view in the panel's OWN list, and nowhere else.
	//
	// This was scrollIntoView, which scrolls every scrollable ancestor it finds, and the panel sits
	// inside the editor's media sheet, inside a 28px slot that clips the closed sheet down to its
	// handle. The slot was `overflow: hidden`, which counts as scrollable, so a tile appearing while
	// the sheet was closed scrolled the slot ~300px and the handle slid out of sight: "a moment after
	// the note opened, the drag handle disappeared" (sharing a photo into a note, 2026-12-22,
	// measured with ?syncDiag=1 and reproduced at phone speed). It also nudged the editor's own
	// scroller, which is what the old guard was for: no scrolling for 500ms after the panel mounted.
	// That only ever worked when the photo loaded faster than 500ms, so it failed on a phone, where
	// a shared photo's preview takes longer. Scrolling just the list needs no window at all: when
	// the sheet is closed it's invisible, and when it opens the newest photo is already in view.
	React.useEffect(() => {
		if (localPreviewItems.length > previousQueuedCountRef.current) {
			const tile = newestQueuedTileRef.current;
			if (tile) revealInOwnScroller(tile);
		}
		previousQueuedCountRef.current = localPreviewItems.length;
	}, [localPreviewItems]);

	React.useEffect(() => {
		const eventName = getNoteMediaChangedEventName();
		const onChanged = (event: Event): void => {
			const detail = (event as CustomEvent<{ docId?: string }>).detail;
			if (!detail?.docId || detail.docId === props.docId) {
				// Silent refresh avoids the Loading flicker on every media sync event.
				void refresh({ silent: true });
			}
		};
		const onOnline = (): void => {
			if (props.authUserId) {
				// Use debounced scheduler so a burst of online events coalesces into one flush.
				void scheduleQueuedNoteImageFlush(props.authUserId);
			}
			void refresh();
		};
		window.addEventListener(eventName, onChanged as EventListener);
		window.addEventListener('online', onOnline);
		const unsubscribeConnection = subscribeConnectionQualityChange(() => {
			const quality = getConnectionQuality();
			if (quality !== 'offline' && props.authUserId) {
				void scheduleQueuedNoteImageFlush(props.authUserId);
			}
			void refresh({ silent: true });
		});
		return () => {
			window.removeEventListener(eventName, onChanged as EventListener);
			window.removeEventListener('online', onOnline);
			unsubscribeConnection();
		};
	}, [props.authUserId, props.docId, refresh]);

	// The stores and the upload queue stay oldest-first on purpose — the queue is FIFO, and the
	// server takes imageRows[0] as the note's thumbnail — so this is a display ordering only,
	// applied where the list is rendered rather than where it is kept. Newest first unless the
	// note says otherwise (core/attachmentOrder.ts).
	const order = useAttachmentOrder(props.noteDoc, 'images');
	const visibleRemoteImages = React.useMemo(
		() => orderAttachments(filterRemoteNoteImagesByPendingDeletes(remoteImages, queuedDeletions), order.sort, order.positions, {
			keyOf: (image) => image.id,
			createdAtOf: (image) => image.createdAt,
			// A made-up name counts as none, so "Name" doesn't file photo-1s and IMG_2041s among real names.
			nameOf: (image) => realImageName(image.fileName) || '',
		}),
		[order.positions, order.sort, queuedDeletions, remoteImages]
	);
	const visibleRemoteImageIds = React.useMemo(() => visibleRemoteImages.map((image) => image.id), [visibleRemoteImages]);
	const remoteImageById = React.useMemo(
		() => new Map(visibleRemoteImages.map((image) => [image.id, image])),
		[visibleRemoteImages]
	);
	const handleMoveImage = React.useCallback(
		(fromIndex: number, toIndex: number) => order.move(visibleRemoteImageIds, fromIndex, toIndex),
		[order, visibleRemoteImageIds]
	);
	const storedPreviewByRemoteId = React.useMemo(() => {
		const entries = storedPreviewRows
			.filter((row) => row.kind === 'remote' && row.remoteImageId)
			.map((row) => [row.remoteImageId as string, row] as const);
		return new Map(entries);
	}, [storedPreviewRows]);
	const storedPreviewByQueuedId = React.useMemo(() => {
		const entries = storedPreviewRows
			.filter((row) => row.kind === 'queued')
			.map((row) => [row.id, row] as const);
		return new Map(entries);
	}, [storedPreviewRows]);
	// Exclude queued rows already present in the remote list (deduplication for the
	// case where the upload completed but the queue entry hasn't been cleaned up yet).
	const activeQueuedImages = React.useMemo(
		() => filterQueuedUploadsNotYetRemote(queuedImages, visibleRemoteImages),
		[queuedImages, visibleRemoteImages]
	);
	const queuedCount = activeQueuedImages.length;
	const queuedDeleteCount = queuedDeletions.length;
	const totalCount = visibleRemoteImages.length + queuedCount;
	const failedCount = localPreviewItems.filter(
		(item) => item.syncStatus === 'failed' && activeQueuedImages.some((q) => q.id === item.id)
	).length;

	const handleDeleteRemote = React.useCallback(async (image: NoteImageRecord) => {
		if (!props.canEdit) return;
		if (typeof window !== 'undefined' && !window.confirm(t('media.deleteConfirm'))) return;
		if (isOffline()) {
			if (!props.authUserId) return;
			await queueRemoteNoteImageDeletion({ userId: props.authUserId, docId: props.docId, imageId: image.id });
			setViewerState((current) => {
				if (!current) return null;
				const remainingItems = current.items.filter((item) => item.src !== image.originalUrl);
				if (remainingItems.length === 0) return null;
				return {
					items: remainingItems,
					index: Math.max(0, Math.min(current.index, remainingItems.length - 1)),
				};
			});
			await refresh();
			return;
		}
		setDeletingId(image.id);
		setError(null);
		try {
			await deleteNoteImage(image.id);
			// The server confirms deleted, but a pending-new note's refresh() below
			// deliberately reads from this same local cache instead of the network
			// (see refresh()'s isPendingNew branch) — without pruning it here first,
			// the just-deleted image would keep rendering as if nothing happened,
			// and a second delete attempt on it would 404 with "Image not found".
			await pruneDeletedRemoteNoteImage(props.docId, image.id);
			emitNoteMediaChanged(props.docId);
			setViewerState((current) => {
				if (!current) return null;
				const remainingItems = current.items.filter((item) => item.src !== image.originalUrl);
				if (remainingItems.length === 0) return null;
				return {
					items: remainingItems,
					index: Math.max(0, Math.min(current.index, remainingItems.length - 1)),
				};
			});
			await refresh();
		} catch (nextError) {
			const message = nextError instanceof Error ? nextError.message : t('media.deleteFailed');
			if (props.authUserId && /fetch|network|failed/i.test(message)) {
				await queueRemoteNoteImageDeletion({ userId: props.authUserId, docId: props.docId, imageId: image.id });
				setViewerState((current) => (current?.items[current.index]?.src === image.originalUrl ? null : current));
				await refresh();
				return;
			}
			setError(message);
		} finally {
			setDeletingId(null);
		}
	}, [props.authUserId, props.canEdit, props.docId, refresh, t]);

	// Image names are unique within a note, as the upload dialog insists, or the next upload's
	// "Image 4" hunt trips over a renamed one. Checked against everything on the note, queued
	// uploads included, except the image being renamed.
	const findImageNameClash = React.useCallback((imageId: string, name: string): string | null => {
		const wanted = normalizeAttachmentName(name);
		const taken = [
			...remoteImages.filter((image) => image.id !== imageId).map((image) => image.fileName),
			...queuedImages.map((row) => row.fileName),
		].some((fileName) => normalizeAttachmentName(fileName) === wanted);
		return taken ? t('attachments.renameDuplicate') : null;
	}, [queuedImages, remoteImages, t]);

	const openRenameImage = React.useCallback((image: NoteImageRecord, event: React.SyntheticEvent): void => {
		event.stopPropagation();
		setRenamingImage(image);
	}, []);

	const handleDeleteQueued = React.useCallback(async (row: LocalPreviewItem) => {
		if (!props.canEdit) return;
		if (typeof window !== 'undefined' && !window.confirm(t('media.removeQueuedConfirm'))) return;
		await deleteQueuedNoteImage(row.id);
		setViewerState((current) => {
			if (!current) return null;
			const remainingItems = current.items.filter((item) => item.src !== row.previewUrl);
			if (remainingItems.length === 0) return null;
			return {
				items: remainingItems,
				index: Math.max(0, Math.min(current.index, remainingItems.length - 1)),
			};
		});
		await refresh();
	}, [props.canEdit, refresh, t]);

	const handleDeleteButtonTouch = React.useCallback((id: string, event: React.TouchEvent<HTMLButtonElement>, remove: () => void): void => {
		event.preventDefault();
		event.stopPropagation();
		deleteTouchHandledRef.current = { id, at: Date.now() };
		remove();
	}, []);

	const handleDeleteButtonClick = React.useCallback((id: string, event: React.MouseEvent<HTMLButtonElement>, remove: () => void): void => {
		const lastTouch = deleteTouchHandledRef.current;
		if (lastTouch && lastTouch.id === id && Date.now() - lastTouch.at < 800) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		event.stopPropagation();
		remove();
	}, []);

	const handleRetry = React.useCallback(async () => {
		if (!props.authUserId) return;
		setError(null);
		await scheduleQueuedNoteImageFlush(props.authUserId);
		await refresh();
	}, [props.authUserId, refresh]);

	const totalCountLabel = totalCount === 1 ? `${totalCount} ${t('media.imageSingular')} ${t('media.attachedSuffix')}` : `${totalCount} ${t('media.imagePlural')} ${t('media.attachedSuffix')}`;
	const statusLabel = loading
		? t('common.loading')
		: queuedDeleteCount > 0
			? `${queuedDeleteCount} ${queuedDeleteCount === 1 ? t('media.pendingDeletionSingular') : t('media.pendingDeletionPlural')}`
			: queuedCount > 0
				? `${queuedCount} ${queuedCount === 1 ? t('media.pendingUploadSingular') : t('media.pendingUploadPlural')}`
				: null;
	const viewerItems = React.useMemo(() => ([
		...visibleRemoteImages.map((image, index) => ({
			src: image.originalUrl,
			fallbackThumbnailBlob: storedPreviewByRemoteId.get(image.id)?.thumbnailBlob || null,
			thumbnailUrl: image.thumbnailUrl,
			title: getDisplayImageTitle(image.fileName, image.createdAt, `${t('media.imageLabel')} ${index + 1}`),
			subtitle: image.ocrStatus === 'COMPLETE' && image.ocrText ? t('media.ocrReady') : `${image.width || '?'} × ${image.height || '?'}`,
		})),
		...localPreviewItems.map((item, index) => ({
			src: item.previewUrl || item.sourceUrl || '',
			// Provide the raw blob as a fallback so the viewer can render the image
			// even when offline (useResolvedNoteImageSource will create an objectUrl).
			fallbackThumbnailBlob: item.blob instanceof Blob
				? item.blob
				: storedPreviewByQueuedId.get(item.id)?.thumbnailBlob || null,
			thumbnailUrl: null,
			title: item.fileName
				? getDisplayImageTitle(item.fileName, item.createdAt, `${t('media.queuedImageLabel')} ${index + 1}`)
				: item.sourceUrl
					? item.sourceUrl.replace(/^https?:\/\//i, '')
					: `${t('media.queuedImageLabel')} ${index + 1}`,
			subtitle: item.lastError || `${t('media.queuedState')} ${formatRelativeDate(item.createdAt, locale)}`,
		})),
	]), [locale, localPreviewItems, storedPreviewByQueuedId, storedPreviewByRemoteId, t, visibleRemoteImages]);
	React.useEffect(() => {
		setViewerState((current) => {
			if (!current) return null;
			if (viewerItems.length === 0) return null;
			const activeSrc = current.items[current.index]?.src;
			const nextIndex = Math.max(0, viewerItems.findIndex((item) => item.src === activeSrc));
			return {
				items: viewerItems,
				index: viewerItems.findIndex((item) => item.src === activeSrc) >= 0 ? nextIndex : Math.min(current.index, viewerItems.length - 1),
			};
		});
	}, [viewerItems]);
	const openViewerAtIndex = React.useCallback((index: number): void => {
		setViewerState({ items: viewerItems, index });
	}, [viewerItems]);
	const handleTileTouchStart = React.useCallback((index: number, event: React.TouchEvent<HTMLButtonElement>): void => {
		const touch = event.touches[0];
		if (!touch) return;
		tileTouchStartRef.current = { index, x: touch.clientX, y: touch.clientY };
	}, []);
	const handleTileTouchEnd = React.useCallback((index: number, event: React.TouchEvent<HTMLButtonElement>): void => {
		const start = tileTouchStartRef.current;
		tileTouchStartRef.current = null;
		const touch = event.changedTouches[0];
		if (!start || !touch || start.index !== index) return;
		const dx = touch.clientX - start.x;
		const dy = touch.clientY - start.y;
		if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
		// Mobile browsers often emit a synthetic click after touchend. Track the
		// touch-open so the follow-up click can be ignored instead of reopening or
		// collapsing the panel through competing handlers.
		event.preventDefault();
		event.stopPropagation();
		lastTouchOpenRef.current = { index, at: Date.now() };
		openViewerAtIndex(index);
	}, [openViewerAtIndex]);
	const handleTileClick = React.useCallback((index: number, event: React.MouseEvent<HTMLButtonElement>): void => {
		const lastTouch = lastTouchOpenRef.current;
		if (lastTouch && lastTouch.index === index && Date.now() - lastTouch.at < 800) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		event.stopPropagation();
		openViewerAtIndex(index);
	}, [openViewerAtIndex]);
	const closeViewer = React.useCallback(() => {
		setViewerState(null);
	}, []);
	const showPreviousViewerItem = React.useCallback(() => {
		setViewerState((current) => current ? { ...current, index: Math.max(0, current.index - 1) } : null);
	}, []);
	const showNextViewerItem = React.useCallback(() => {
		setViewerState((current) => current ? { ...current, index: Math.min(current.items.length - 1, current.index + 1) } : null);
	}, []);

	return (
		<>
			<div className={styles.panel}>
				<div className={styles.header}>
					<div>
						{showEyebrow ? <p className={styles.eyebrow}>{t('app.sidebarImages')}</p> : null}
						<p className={`${styles.summary}${showEyebrow ? '' : ` ${styles.summaryWithoutEyebrow}`}`}>
							{totalCount === 0 ? t('media.summaryEmpty') : totalCountLabel}
						</p>
					</div>
					<div className={styles.toolbar}>
						{props.canEdit && order.available && visibleRemoteImages.length > 1 ? (
							<AttachmentSortMenu
								kind="images"
								sort={order.sort}
								onChange={order.setSort}
								buttonClassName={styles.iconButton}
								showListViewHint={viewMode === 'card'}
							/>
						) : null}
						{failedCount > 0 && props.authUserId ? (
							<button type="button" className={styles.retryButton} onClick={() => void handleRetry()}>
								{t('media.retryUploads')}
							</button>
						) : null}
						<button
							type="button"
							className={styles.iconButton}
							onClick={toggleViewMode}
							aria-label={viewMode === 'card' ? t('common.viewAsList') : t('common.viewAsCards')}
							title={viewMode === 'card' ? t('common.viewAsList') : t('common.viewAsCards')}
						>
							<FontAwesomeIcon icon={viewMode === 'card' ? faListUl : faTableCellsLarge} />
						</button>
						{props.canEdit && props.onAddImage && !encryptedNote ? (
							<button
								type="button"
								className={styles.addButton}
								onPointerDown={(event) => event.stopPropagation()}
								onTouchStart={(event) => event.stopPropagation()}
								onTouchEnd={(event) => {
									event.preventDefault();
									event.stopPropagation();
									props.onAddImage?.();
								}}
								onClick={(event) => {
									event.stopPropagation();
									props.onAddImage?.();
								}}
							>
								<FontAwesomeIcon icon={faPlus} />
								<span>{t('noteMenu.addImage')}</span>
							</button>
						) : null}
					</div>
				</div>

				{encryptedNote ? <p className={styles.emptyBody}>{t('encrypt.noPhotosYet')}</p> : null}

				{statusLabel || error ? (
					<div className={styles.statusRow}>
						{statusLabel ? <span>{statusLabel}</span> : null}
						{error ? <p className={styles.error}>{error}</p> : null}
					</div>
				) : null}

				{totalCount === 0 ? null : (
					<ReorderableAttachmentList
						enabled={props.canEdit && order.available && viewMode === 'list' && visibleRemoteImages.length > 1}
						droppableId="attachment-order-images"
						keys={visibleRemoteImageIds}
						handleLabel={t('attachments.dragHandle')}
						onMove={handleMoveImage}
						renderContainer={(container, children) => (
							<div ref={container.ref} {...container.props} className={viewMode === 'list' ? styles.listView : styles.grid}>
								{children}
								{container.placeholder}
								{localPreviewItems.map((item, index) => (
									<div
										key={item.id}
										ref={index === localPreviewItems.length - 1 ? newestQueuedTileRef : null}
										className={`${styles.tile}${viewMode === 'list' ? ` ${styles.tileListRow}` : ''}`}
									>
										{props.canEdit ? (
											<button
												type="button"
												className={styles.deleteButton}
												onPointerDown={(event) => event.stopPropagation()}
												onTouchStart={(event) => event.stopPropagation()}
												onTouchEnd={(event) => handleDeleteButtonTouch(item.id, event, () => void handleDeleteQueued(item))}
												onClick={(event) => handleDeleteButtonClick(item.id, event, () => void handleDeleteQueued(item))}
												aria-label={t('editors.delete')}
											>
												<FontAwesomeIcon icon={faTrash} />
											</button>
										) : null}
										<button
											type="button"
											className={styles.tileActivator}
											onClick={(event) => handleTileClick(visibleRemoteImages.length + index, event)}
											onTouchStart={(event) => handleTileTouchStart(visibleRemoteImages.length + index, event)}
											onTouchEnd={(event) => handleTileTouchEnd(visibleRemoteImages.length + index, event)}
										>
											<div className={styles.thumbWrap}>
												<span className={styles.badge}>{item.syncStatus === 'failed' ? t('media.failedBadge') : t('media.queuedBadge')}</span>
												{item.previewUrl ? (
													<img className={styles.thumb} src={item.previewUrl} alt={item.fileName ?? item.sourceUrl ?? ''} />
												) : (
													<div className={`${styles.thumb} ${styles.thumbPlaceholder}`} aria-hidden="true">
														<FontAwesomeIcon icon={faImage} />
													</div>
												)}
											</div>
											<div className={styles.meta}>
												<span className={styles.title}>{item.fileName ? getDisplayImageTitle(item.fileName, item.createdAt, `${t('media.queuedImageLabel')} ${index + 1}`) : (item.sourceUrl ? item.sourceUrl.replace(/^https?:\/\//i, '') : `${t('media.queuedImageLabel')} ${index + 1}`)}</span>
												<span className={styles.caption}>{formatBytes(item.byteSize)}</span>
											</div>
										</button>
									</div>
								))}
							</div>
						)}
						renderItem={(imageId, index, drag) => {
							const image = remoteImageById.get(imageId) as NoteImageRecord;
							return (
								<div
									ref={drag.ref}
									{...drag.rootProps}
									className={`${styles.tile}${viewMode === 'list' ? ` ${styles.tileListRow}` : ''}${drag.rowClassName ? ` ${drag.rowClassName}` : ''}`}
								>
									{drag.handle}
									{props.canEdit ? (
										<button
											type="button"
											className={styles.deleteButton}
											onPointerDown={(event) => event.stopPropagation()}
											onTouchStart={(event) => event.stopPropagation()}
											onTouchEnd={(event) => handleDeleteButtonTouch(image.id, event, () => void handleDeleteRemote(image))}
											onClick={(event) => handleDeleteButtonClick(image.id, event, () => void handleDeleteRemote(image))}
											disabled={deletingId === image.id}
											aria-label={t('editors.delete')}
										>
											<FontAwesomeIcon icon={faTrash} />
										</button>
									) : null}
									{/* Outside the tile's own button, which can't hold another. On a phone the media
									    sheet's delegated touchend clicks it (see CLAUDE.md), so it needs no touch
									    handler of its own. */}
									{props.canEdit && props.authUserId && !props.isPendingNew ? (
										<button
											type="button"
											className={styles.renameButton}
											onPointerDown={(event) => event.stopPropagation()}
											onClick={(event) => openRenameImage(image, event)}
											aria-label={t('attachments.renameImage')}
											title={t('attachments.renameImage')}
										>
											<FontAwesomeIcon icon={faPen} />
										</button>
									) : null}
									<button
										type="button"
										className={styles.tileActivator}
										onClick={(event) => handleTileClick(index, event)}
										onTouchStart={(event) => handleTileTouchStart(index, event)}
										onTouchEnd={(event) => handleTileTouchEnd(index, event)}
									>
										<div className={styles.thumbWrap}>
											<RemoteImageThumb image={image} preview={storedPreviewByRemoteId.get(image.id) || null} alt={getDisplayImageTitle(image.fileName, image.createdAt, `${t('media.imageLabel')} ${index + 1}`)} />
										</div>
										<div className={styles.meta}>
											<span className={styles.title}>{getDisplayImageTitle(image.fileName, image.createdAt, `${t('media.imageLabel')} ${index + 1}`)}</span>
											{/* "4 days ago" under a title that already says "Dec 18, 4:12 PM" says it twice. */}
											<span className={styles.caption}>{isMadeUpImageName(image.fileName) ? '' : `${formatRelativeDate(image.createdAt, locale)} · `}{image.width || '?'} × {image.height || '?'}</span>
											{/* Images get the same "we are reading this" signal scanned documents got.
											    PENDING is genuinely in-flight: the server queues OCR on upload and the
											    row flips to COMPLETE when it finishes, so this clears itself. */}
											{image.ocrStatus === 'PENDING' ? (
												<span className={styles.ocrStatus}>{t('media.ocrReading')}</span>
											) : null}
										</div>
									</button>
								</div>
							);
						}}
					/>
				)}
			</div>

			{renamingImage && props.authUserId ? (
				<RenameAttachmentDialog
					title={t('attachments.renameImage')}
					// A made-up name ("photo-1") is no starting point for a real one: start empty.
					initialName={isMadeUpImageName(renamingImage.fileName) ? '' : attachmentBaseName(renamingImage.fileName)}
					extension={attachmentNameExtension(renamingImage.fileName)}
					allowEmpty={false}
					validate={(name) => findImageNameClash(renamingImage.id, name)}
					onClose={() => setRenamingImage(null)}
					onSave={(name) => {
						renameAttachment({ userId: props.authUserId!, kind: 'image', id: renamingImage.id, docId: props.docId, name });
						setRenamingImage(null);
						void refresh({ silent: true });
					}}
				/>
			) : null}

			{viewerState ? (
				<NoteImageViewer
					src={viewerState.items[viewerState.index]?.src || ''}
					thumbnailUrl={viewerState.items[viewerState.index]?.thumbnailUrl || null}
					fallbackThumbnailBlob={viewerState.items[viewerState.index]?.fallbackThumbnailBlob}
					title={viewerState.items[viewerState.index]?.title || ''}
					subtitle={viewerState.items[viewerState.index]?.subtitle}
					onClose={closeViewer}
					hasPrevious={viewerState.index > 0}
					hasNext={viewerState.index < viewerState.items.length - 1}
					onPrevious={showPreviousViewerItem}
					onNext={showNextViewerItem}
				/>
			) : null}
		</>
	);
}