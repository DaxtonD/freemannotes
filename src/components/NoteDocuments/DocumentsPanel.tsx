import React from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faCamera, faClockRotateLeft, faFileArrowUp, faImage, faListUl, faPen, faPlus, faRotateRight, faTableCellsLarge, faTrash } from '@fortawesome/free-solid-svg-icons';
import { attachmentBaseName, attachmentNameExtension } from '../../core/attachmentNames';
import { renameAttachment } from '../../core/attachmentRenameQueue';
import { RenameAttachmentDialog } from '../AttachmentRename/RenameAttachmentDialog';
import type { NoteDocumentRecord } from '../../core/noteDocumentApi';
import { useDocumentManager } from '../../core/DocumentManagerContext';
import { useConnectionStatus } from '../../core/useConnectionStatus';
import { useI18n } from '../../core/i18n';
import { useIsInsideAttachmentBrowser } from '../NoteAttachments/attachmentBrowserContext';
import { getDocumentConversionEnabled, getDocumentUploadMaxBytes } from '../../core/instanceConfig';
import { PANEL_VIEW_MODE_STORAGE_KEYS, usePanelViewMode } from '../../core/panelViewMode';
import { orderAttachments, useAttachmentOrder } from '../../core/attachmentOrder';
import { AttachmentSortMenu } from '../NoteAttachments/AttachmentSortMenu';
import { ReorderableAttachmentList, type AttachmentDragBindings } from '../NoteAttachments/ReorderableAttachmentList';
import type * as Y from 'yjs';
import { DocumentShareMenu } from './DocumentShareMenu';
import { DocumentTextViewer } from './DocumentTextViewer';
import { DocumentVersionsModal } from './DocumentVersionsModal';
import { anyDocumentIsReading, formatDocumentOcrStatus, readDocumentOcrProgress } from './documentOcrStatus';

// The scanner brings its own image processing along, so it only loads when someone scans something.
const ScanModal = React.lazy(() => import('./scan/ScanModal').then((module) => ({ default: module.ScanModal })));

/** How long a session-restore request waits for its document to show up before giving up on it. */
const RESTORE_DOCUMENT_GIVE_UP_MS = 8000;
import {
	NOTE_DOCUMENT_ACCEPT,
	getCachedNoteDocuments,
	getNoteDocumentExtension,
	getNoteDocumentsChangedEventName,
	isSupportedNoteDocumentFile,
	queueNoteDocumentDeletion,
	queueNoteDocumentsForUpload,
	readQueuedNoteDocumentDeletions,
	readQueuedNoteDocuments,
	readStoredRemoteNoteDocuments,
	refreshRemoteNoteDocuments,
	resolveNoteDocumentBlob,
	retryQueuedNoteDocument,
	scheduleQueuedNoteDocumentFlush,
} from '../../core/noteDocumentStore';
import { useIsEncryptedDoc } from '../../core/e2ee/useEncryptedDoc';
import styles from './DocumentsPanel.module.css';
import viewerStyles from './PdfViewer.module.css';
import { saveBlobToDevice } from './saveBlobToDevice';

// Lazy: pdf.js is big, and most visits to the Documents tab never open a PDF.
const loadPdfViewer = () => import('./PdfViewer');
const PdfViewer = React.lazy(() => loadPdfViewer().then((module) => ({ default: module.PdfViewer })));

// Shown while the viewer chunk downloads. With no fallback the first tap on a PDF did
// nothing visible for a second or two, so it looked ignored and got tapped again.
function PdfViewerLoading(props: { fileName: string; onClose: () => void; t: (key: string) => string }): React.JSX.Element {
	const stop = (event: React.SyntheticEvent): void => event.stopPropagation();
	const content = (
		<div className={viewerStyles.backdrop} role="presentation" onClick={stop} onPointerDown={stop} onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop}>
			<section className={viewerStyles.viewer} role="dialog" aria-modal="true" aria-label={props.fileName}>
				<header className={viewerStyles.header}>
					<button type="button" className={viewerStyles.button} onClick={props.onClose}>
						<FontAwesomeIcon icon={faArrowLeft} />
						<span className={viewerStyles.buttonLabel}>{props.t('common.back')}</span>
					</button>
					<div className={viewerStyles.titleWrap}>
						<h2 className={viewerStyles.title} title={props.fileName}>{props.fileName}</h2>
					</div>
				</header>
				<div className={viewerStyles.body}>
					<p className={viewerStyles.status}>{props.t('documents.viewerLoading')}</p>
				</div>
			</section>
		</div>
	);
	return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

type Translate = (key: string) => string;

function isPdfDocument(document: NoteDocumentRecord): boolean {
	return (document.fileExtension || getNoteDocumentExtension(document.fileName, document.mimeType)) === 'pdf';
}

/** A PDF, or an office file Gotenberg has made a PDF copy of: both open in the PDF viewer. */
function hasPdfView(document: NoteDocumentRecord): boolean {
	if (isPdfDocument(document)) return true;
	return !document.isLocal && document.conversionStatus === 'COMPLETE' && Boolean(document.viewPdfUrl);
}

type DocumentsPanelProps = {
	docId: string;
	authUserId?: string | null;
	canEdit?: boolean;
	/** A note that hasn't been saved yet has nowhere on the server to put a file. */
	isPendingNew?: boolean;
	onShowBriefDialog?: ((message: string) => void) | undefined;
	/**
	 * A document to reopen after the OS killed the PWA with this viewer open. Acted on once, as
	 * soon as the list contains it; call onRestoreDocumentHandled either way so a later reopen
	 * of the same note doesn't spring the viewer on someone who just wanted the note.
	 */
	restoreDocumentId?: string | null;
	onRestoreDocumentHandled?: (() => void) | undefined;
	/** The note itself, which keeps the sort and any hand-made order. Without it: newest first, no sorting. */
	noteDoc?: Y.Doc | null;
};

type DocumentKind = 'pdf' | 'text' | 'sheet' | 'slides' | 'plain';

function documentKind(extension: string): DocumentKind {
	switch (extension) {
		case 'pdf':
			return 'pdf';
		case 'xls':
		case 'xlsx':
		case 'ods':
		case 'csv':
			return 'sheet';
		case 'ppt':
		case 'pptx':
		case 'odp':
			return 'slides';
		case 'txt':
		case 'md':
			return 'plain';
		default:
			return 'text';
	}
}

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


function readIsOnline(): boolean {
	return typeof navigator === 'undefined' || navigator.onLine !== false;
}

type DocumentDisplay = {
	kind: DocumentKind;
	badgeLabel: string;
	meta: string;
	statusLabel: string | null;
	statusState: 'waiting' | 'uploading' | 'failed' | 'reading' | null;
};

function describeDocument(document: NoteDocumentRecord, isOnline: boolean, t: Translate): DocumentDisplay {
	const extension = document.fileExtension || getNoteDocumentExtension(document.fileName, document.mimeType) || 'doc';
	const pages = Number(document.pageCount || 0);
	const versionNumber = Number(document.latestVersionNumber || 0);
	const meta = [
		extension.toUpperCase(),
		// Only worth saying once there's more than one revision.
		(document.versionCount ?? 1) > 1 && versionNumber > 0 ? `v${versionNumber}` : null,
		formatBytes(document.byteSize),
		pages > 0 ? `${pages} ${t(pages === 1 ? 'documents.pageSingular' : 'documents.pagePlural')}` : null,
	].filter(Boolean).join(' · ');

	let statusLabel: string | null = null;
	let statusState: DocumentDisplay['statusState'] = null;
	if (document.isLocal) {
		if (document.syncPermanentFailure) {
			statusLabel = document.lastSyncError ? `${t('documents.failedBadge')}: ${document.lastSyncError}` : t('documents.failedBadge');
			statusState = 'failed';
		} else if (isOnline) {
			statusLabel = t('documents.uploadingBadge');
			statusState = 'uploading';
		} else {
			statusLabel = t('documents.waitingBadge');
			statusState = 'waiting';
		}
	} else if (document.conversionStatus === 'PENDING' && getDocumentConversionEnabled()) {
		// Uploaded fine; Gotenberg is still making the PDF copy. It opens as text until then.
		statusLabel = t('documents.preparingPdf');
		statusState = 'waiting';
	} else {
		// A scan has no text layer, so the server is reading its pages with OCR. That can take
		// minutes on a long document, so say which page it's on rather than nothing at all.
		const progress = readDocumentOcrProgress(document);
		const ocrLabel = formatDocumentOcrStatus(progress, t);
		if (ocrLabel) {
			statusLabel = ocrLabel;
			statusState = progress.state === 'failed'
				? 'failed'
				: progress.state === 'reading'
					? 'reading'
					: progress.state === 'queued'
						? 'waiting'
						: null;
		}
	}
	return {
		kind: documentKind(extension),
		badgeLabel: extension.slice(0, 4).toUpperCase(),
		meta,
		statusLabel,
		statusState,
	};
}

/** Shown on the new-note screens, where there's no saved note to attach anything to yet. */
export function DocumentsUnsavedNotePanel(): React.JSX.Element {
	const { t } = useI18n();
	return (
		<section className={styles.panel} aria-label={t('editors.mediaTabDocuments')}>
			<div className={styles.header}>
				<div>
					<p className={styles.eyebrow}>{t('editors.mediaTabDocuments')}</p>
				</div>
			</div>
			<div className={styles.empty}>
				<p className={styles.emptyTitle}>{t('documents.unsavedTitle')}</p>
				<p className={styles.emptyBody}>{t('documents.unsavedBody')}</p>
			</div>
		</section>
	);
}

type DocumentItemProps = {
	document: NoteDocumentRecord;
	canEdit: boolean;
	isOnline: boolean;
	busy: boolean;
	/** For the download menu's markup lookup, so markup drawn on another device counts. */
	websocketUrl: string | null;
	t: Translate;
	onOpen: (document: NoteDocumentRecord) => void;
	onVersions: (document: NoteDocumentRecord) => void;
	onDownload: (document: NoteDocumentRecord) => void;
	onDelete: (document: NoteDocumentRecord) => void;
	onRetry: (document: NoteDocumentRecord) => void;
	/** Absent where renaming isn't possible (signed out, an unsaved note). */
	onRename?: (document: NoteDocumentRecord) => void;
	/** List rows only, and only while they can be dragged into order. */
	drag?: AttachmentDragBindings;
};

function openLabel(_document: NoteDocumentRecord, t: Translate): string {
	// Everything opens in the app now: PDFs and converted office files in the PDF viewer, the rest as text.
	return t('documents.open');
}

function DocumentActions(props: DocumentItemProps): React.JSX.Element {
	const { document, t } = props;
	return (
		<>
			{document.isLocal && document.syncPermanentFailure && props.canEdit ? (
				<button
					type="button"
					className={styles.iconButton}
					onClick={() => props.onRetry(document)}
					aria-label={t('documents.retry')}
					title={t('documents.retry')}
				>
					<FontAwesomeIcon icon={faRotateRight} />
				</button>
			) : null}
			{/* Versions: the history, and "replace with a new revision" for editors. An upload that
			    hasn't reached the server yet has no history to show. */}
			{!document.isLocal && (props.canEdit || (document.versionCount ?? 1) > 1) ? (
				<button
					type="button"
					className={styles.iconButton}
					onClick={() => props.onVersions(document)}
					aria-label={t('documents.versionHistory')}
					title={t('documents.versionHistory')}
				>
					<FontAwesomeIcon icon={faClockRotateLeft} />
				</button>
			) : null}
			{/* Same menu as the PDF viewer's: share or download, with or without markup. */}
			<DocumentShareMenu
				document={document}
				t={t}
				floating
				markupVersionId={!document.isLocal && hasPdfView(document) ? document.latestVersionId ?? null : null}
				websocketUrl={props.websocketUrl}
				onDownloadOriginal={props.onDownload}
				buttonClassName={styles.iconButton}
				buttonActiveClassName={styles.iconButtonActive}
				disabled={props.busy}
			/>
			{/* An upload still waiting to send can't be renamed yet: the server has no record to name. */}
			{props.canEdit && props.onRename && !document.isLocal ? (
				<button
					type="button"
					className={styles.iconButton}
					onClick={() => props.onRename?.(document)}
					aria-label={t('attachments.renameDocument')}
					title={t('attachments.renameDocument')}
				>
					<FontAwesomeIcon icon={faPen} />
				</button>
			) : null}
			{props.canEdit ? (
				<button
					type="button"
					className={`${styles.iconButton} ${styles.iconButtonDanger}`}
					onClick={() => props.onDelete(document)}
					aria-label={t('documents.delete')}
					title={t('documents.delete')}
				>
					<FontAwesomeIcon icon={faTrash} />
				</button>
			) : null}
		</>
	);
}

function DocumentRow(props: DocumentItemProps): React.JSX.Element {
	const { document } = props;
	const display = describeDocument(document, props.isOnline, props.t);
	const drag = props.drag;
	return (
		<li ref={drag?.ref} {...drag?.rootProps} className={drag?.rowClassName ? `${styles.row} ${drag.rowClassName}` : styles.row}>
			{drag?.handle}
			<button
				type="button"
				className={styles.openArea}
				onClick={() => props.onOpen(document)}
				aria-label={`${openLabel(document, props.t)}: ${document.fileName}`}
			>
				<span className={styles.typeBadge} data-kind={display.kind} aria-hidden="true">
					{display.badgeLabel}
				</span>
				<span className={styles.copy}>
					<span className={styles.name} title={document.fileName}>{document.fileName}</span>
					<span className={styles.meta}>{display.meta}</span>
					{display.statusLabel ? <span className={styles.status} data-state={display.statusState ?? undefined}>{display.statusLabel}</span> : null}
				</span>
			</button>
			<div className={styles.actions}>
				<DocumentActions {...props} />
			</div>
		</li>
	);
}

function DocumentCard(props: DocumentItemProps): React.JSX.Element {
	const { document } = props;
	const display = describeDocument(document, props.isOnline, props.t);
	const previewUrl = document.thumbnailUrl || '';
	// Offline and not cached, the preview image just fails; show the file-type badge
	// instead of a broken-image icon. Keyed by URL so a new version gets a fresh try.
	const [failedPreviewUrl, setFailedPreviewUrl] = React.useState<string | null>(null);
	const showPreview = Boolean(previewUrl) && failedPreviewUrl !== previewUrl;
	return (
		<li className={styles.card}>
			<button
				type="button"
				className={styles.cardOpenArea}
				onClick={() => props.onOpen(document)}
				aria-label={`${openLabel(document, props.t)}: ${document.fileName}`}
			>
				<span className={styles.cardPreview}>
					{showPreview ? (
						<img
							className={styles.cardPreviewImage}
							src={previewUrl}
							alt=""
							loading="lazy"
							onError={() => setFailedPreviewUrl(previewUrl)}
						/>
					) : (
						<span className={`${styles.typeBadge} ${styles.typeBadgeLarge}`} data-kind={display.kind} aria-hidden="true">
							{display.badgeLabel}
						</span>
					)}
				</span>
				<span className={styles.cardBody}>
					<span className={styles.name} title={document.fileName}>{document.fileName}</span>
					<span className={styles.meta}>{display.meta}</span>
					{display.statusLabel ? <span className={styles.status} data-state={display.statusState ?? undefined}>{display.statusLabel}</span> : null}
				</span>
			</button>
			<div className={styles.cardActions}>
				<DocumentActions {...props} />
			</div>
		</li>
	);
}

export function DocumentsPanel(props: DocumentsPanelProps): React.JSX.Element {
	const insideAttachmentBrowser = useIsInsideAttachmentBrowser();
	const { t } = useI18n();
	const { docId, authUserId, isPendingNew, onShowBriefDialog } = props;
	const canEdit = props.canEdit === true;
	// An encrypted workspace's note can't have documents yet: no Add, and the empty panel says why
	// (e2ee/encryptedWorkspaceSet.ts).
	const encryptedNote = useIsEncryptedDoc(docId);
	const websocketUrl = useDocumentManager().getWebsocketUrl();
	const [documents, setDocuments] = React.useState<readonly NoteDocumentRecord[]>(() => getCachedNoteDocuments(docId));
	const [browserOnline, setIsOnline] = React.useState(readIsOnline);
	// The browser saying it's online only means some network is up, not that our server can be
	// reached: wifi with no internet, a server that's down, a phone between towers. A row says
	// Uploading only while the app's own connection to the server is up, Waiting to upload otherwise.
	const connection = useConnectionStatus();
	const isOnline = browserOnline && connection.state === 'connected';
	const isOnlineRef = React.useRef(isOnline);
	isOnlineRef.current = isOnline;
	const [busyId, setBusyId] = React.useState<string | null>(null);
	const [viewerDocument, setViewerDocument] = React.useState<NoteDocumentRecord | null>(null);
	const [versionsDocument, setVersionsDocument] = React.useState<NoteDocumentRecord | null>(null);
	const [renamingDocument, setRenamingDocument] = React.useState<NoteDocumentRecord | null>(null);
	// The scanner, opened from the camera or with a photo already picked from the gallery.
	const [scanOpen, setScanOpen] = React.useState<{ source: 'camera' | 'library'; initialFile: File | null } | null>(null);
	// The three ways to add a document (upload a file, take a photo, choose a photo), shown under
	// the header.
	const [addChooserOpen, setAddChooserOpen] = React.useState(false);
	const photoInputRef = React.useRef<HTMLInputElement | null>(null);
	const [textViewerDocument, setTextViewerDocument] = React.useState<NoteDocumentRecord | null>(null);
	// Documents open as a list by default: for files, name/type/size reads better than a preview.
	const [viewMode, toggleViewMode] = usePanelViewMode(PANEL_VIEW_MODE_STORAGE_KEYS.documents, 'list');
	const inputRef = React.useRef<HTMLInputElement | null>(null);
	const docIdRef = React.useRef(docId);
	docIdRef.current = docId;

	const refresh = React.useCallback(async (): Promise<void> => {
		if (!docId) return;
		const requestedDocId = docId;
		// Offline-first: whatever is already cached shows immediately (seeded in state
		// above); this just reconciles with IndexedDB and, when possible, the server.
		if (authUserId) {
			await Promise.all([
				readQueuedNoteDocuments(authUserId, requestedDocId).catch(() => []),
				readQueuedNoteDocumentDeletions(authUserId, requestedDocId).catch(() => []),
			]);
		}
		if (isPendingNew) {
			await readStoredRemoteNoteDocuments(requestedDocId).catch(() => []);
		} else {
			try {
				await refreshRemoteNoteDocuments(requestedDocId, { userId: authUserId });
			} catch {
				// Bad connection or a hiccup: keep showing the stored list rather than nothing.
				await readStoredRemoteNoteDocuments(requestedDocId).catch(() => []);
			}
		}
		if (docIdRef.current !== requestedDocId) return;
		setDocuments(getCachedNoteDocuments(requestedDocId));
	}, [authUserId, docId, isPendingNew]);

	React.useEffect(() => {
		setDocuments(getCachedNoteDocuments(docId));
		void refresh();
	}, [docId, refresh]);

	React.useEffect(() => {
		const eventName = getNoteDocumentsChangedEventName();
		const onChanged = (event: Event): void => {
			const detail = (event as CustomEvent<{ docId?: string }>).detail;
			if (!detail?.docId || detail.docId === docId) void refresh();
		};
		const onOnline = (): void => {
			setIsOnline(true);
			if (authUserId) void scheduleQueuedNoteDocumentFlush(authUserId);
			void refresh();
		};
		const onOffline = (): void => setIsOnline(false);
		window.addEventListener(eventName, onChanged as EventListener);
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);
		return () => {
			window.removeEventListener(eventName, onChanged as EventListener);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
		};
	}, [authUserId, docId, refresh]);

	const handleFilesChosen = React.useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
		const picked = Array.from(event.target.files || []);
		// Reset so choosing the same file again still fires a change event.
		event.target.value = '';
		if (picked.length === 0 || !authUserId || !docId) return;
		const supported = picked.filter((file) => isSupportedNoteDocumentFile(file));
		const maxBytes = getDocumentUploadMaxBytes();
		const sized = supported.filter((file) => file.size <= maxBytes);
		// Picking the same file again would leave two identical documents on the note that then drift
		// apart as people mark them up. The server refuses these too (409), for other devices.
		const existing = getCachedNoteDocuments(docId);
		// By the name it was uploaded with, not the one it may have been renamed to since.
		const accepted = sized.filter((file) => !existing.some((document) => (document.originalFileName ?? document.fileName) === file.name && document.byteSize === file.size));
		if (supported.length < picked.length) {
			onShowBriefDialog?.(t('documents.skippedUnsupported'));
		} else if (sized.length < supported.length) {
			onShowBriefDialog?.(t('documents.skippedTooLarge').replace('{size}', `${Math.round(maxBytes / (1024 * 1024))} MB`));
		} else if (accepted.length < sized.length) {
			onShowBriefDialog?.(t(accepted.length === 0 && sized.length === 1 ? 'documents.duplicateSkipped' : 'documents.duplicatesSkipped'));
		}
		if (accepted.length === 0) return;
		// Confirm first, then queue: the queue write is fast, but the toast shouldn't wait on IndexedDB.
		if (supported.length === picked.length && accepted.length === sized.length) {
			onShowBriefDialog?.(isOnlineRef.current ? t('documents.uploadingToast') : t('documents.queuedOfflineToast'));
		}
		void queueNoteDocumentsForUpload({ userId: authUserId, docId, files: accepted })
			.then(() => {
				if (docIdRef.current === docId) setDocuments(getCachedNoteDocuments(docId));
			})
			.catch(() => onShowBriefDialog?.(t('documents.uploadFailed')));
	}, [authUserId, docId, onShowBriefDialog, t]);

	const handleDownload = React.useCallback(async (document: NoteDocumentRecord): Promise<void> => {
		setBusyId(document.id);
		try {
			const blob = await resolveNoteDocumentBlob(document);
			if (!blob) {
				onShowBriefDialog?.(isOnlineRef.current ? t('documents.downloadFailed') : t('documents.downloadOffline'));
				return;
			}
			saveBlobToDevice(blob, document.fileName);
		} catch {
			onShowBriefDialog?.(t('documents.downloadFailed'));
		} finally {
			setBusyId((current) => (current === document.id ? null : current));
		}
	}, [onShowBriefDialog, t]);

	const handleDelete = React.useCallback(async (document: NoteDocumentRecord): Promise<void> => {
		if (!authUserId) return;
		if (typeof window !== 'undefined' && !window.confirm(t('documents.deleteConfirm'))) return;
		try {
			await queueNoteDocumentDeletion({ userId: authUserId, document });
			setDocuments(getCachedNoteDocuments(docId));
		} catch {
			onShowBriefDialog?.(t('documents.deleteFailed'));
		}
	}, [authUserId, docId, onShowBriefDialog, t]);

	const handleRetry = React.useCallback((document: NoteDocumentRecord): void => {
		if (!authUserId) return;
		void retryQueuedNoteDocument(authUserId, document.id);
	}, [authUserId]);

	// The "about 3 min left" on a scan being read is worked out from the clock, so it has to be
	// recomputed as time passes and not only when the server pushes a new page count (it batches
	// those, deliberately — one fan-out per page would be a refetch per page on every tab). Five
	// seconds is plenty given the estimate is rounded to the minute, and the interval only exists
	// while something is actually being read.
	const [, setOcrClockTick] = React.useState(0);
	const documentsAreReading = anyDocumentIsReading(documents);
	React.useEffect(() => {
		if (!documentsAreReading) return undefined;
		const timer = window.setInterval(() => setOcrClockTick((tick) => tick + 1), 5000);
		return () => window.clearInterval(timer);
	}, [documentsAreReading]);

	const handleOpen = React.useCallback((document: NoteDocumentRecord): void => {
		if (hasPdfView(document)) {
			setViewerDocument(document);
			return;
		}
		// No PDF to show (no Gotenberg, still converting, couldn't convert, or a text/CSV file).
		setTextViewerDocument(document);
	}, []);

	const closeViewer = React.useCallback((): void => setViewerDocument(null), []);
	const closeTextViewer = React.useCallback((): void => setTextViewerDocument(null), []);

	// Reopen the document that was on screen when the OS killed the app. The list arrives
	// asynchronously (and seeds from cache first), so this waits for the document to actually
	// show up rather than firing once on mount and missing it.
	const restoreDocumentId = props.restoreDocumentId ?? null;
	const onRestoreDocumentHandled = props.onRestoreDocumentHandled;
	const restoreHandledRef = React.useRef(false);
	React.useEffect(() => {
		if (!restoreDocumentId || restoreHandledRef.current) return;
		const match = documents.find((document) => document.id === restoreDocumentId);
		if (!match) {
			// Give the list a moment to arrive, then give up and SAY SO. Bailing silently here is
			// what let the request outlive its note: the caller only cleared on success, so a note
			// whose document had been deleted — or whose list never loaded — left the flag set, and
			// every editor opened afterwards saw it and came up with its media dock open.
			const timer = window.setTimeout(() => {
				if (restoreHandledRef.current) return;
				restoreHandledRef.current = true;
				onRestoreDocumentHandled?.();
			}, RESTORE_DOCUMENT_GIVE_UP_MS);
			return () => window.clearTimeout(timer);
		}
		restoreHandledRef.current = true;
		handleOpen(match);
		onRestoreDocumentHandled?.();
		return undefined;
	}, [restoreDocumentId, documents, handleOpen, onRestoreDocumentHandled]);

	// The text view shows the list's current copy of the document, so "preparing PDF" clears
	// when conversion finishes. The moment a PDF copy exists, swap to the real viewer.
	const liveTextDocument = textViewerDocument
		? documents.find((document) => document.id === textViewerDocument.id) ?? textViewerDocument
		: null;
	const liveTextDocumentHasPdf = liveTextDocument ? hasPdfView(liveTextDocument) : false;
	React.useEffect(() => {
		if (!liveTextDocument || !liveTextDocumentHasPdf) return;
		setTextViewerDocument(null);
		setViewerDocument(liveTextDocument);
	}, [liveTextDocument, liveTextDocumentHasPdf]);

	// A PDF (or converted office file) is on screen, so someone may well open it: start
	// fetching the viewer now rather than on the tap.
	const hasPdf = documents.some(hasPdfView);
	React.useEffect(() => {
		if (hasPdf) void loadPdfViewer().catch(() => undefined);
	}, [hasPdf]);

	if (isPendingNew) {
		return <DocumentsUnsavedNotePanel />;
	}

	const canAdd = canEdit && Boolean(authUserId) && !encryptedNote;
	const summary = documents.length === 0
		? t('documents.emptyTitle')
		: documents.length === 1
			? `1 ${t('documents.itemSingular')}`
			: `${documents.length} ${t('documents.itemPlural')}`;
	// The stores stay oldest-first on purpose — the upload queue is FIFO — so this is a display
	// ordering only, applied where the list is rendered rather than where it is kept. Newest first
	// unless the note says otherwise (core/attachmentOrder.ts).
	const order = useAttachmentOrder(props.noteDoc, 'documents');
	const orderedDocuments = React.useMemo(
		() => orderAttachments(documents, order.sort, order.positions, {
			keyOf: (document) => document.id,
			createdAtOf: (document) => document.createdAt,
			nameOf: (document) => document.fileName,
		}),
		[documents, order.sort, order.positions]
	);
	const orderedDocumentIds = React.useMemo(() => orderedDocuments.map((document) => document.id), [orderedDocuments]);
	const documentById = React.useMemo(() => new Map(orderedDocuments.map((document) => [document.id, document])), [orderedDocuments]);
	const handleMoveDocument = React.useCallback(
		(fromIndex: number, toIndex: number) => order.move(orderedDocumentIds, fromIndex, toIndex),
		[order, orderedDocumentIds]
	);

	const itemProps = (document: NoteDocumentRecord): DocumentItemProps => ({
		document,
		canEdit,
		isOnline,
		busy: busyId === document.id,
		websocketUrl,
		t,
		onOpen: handleOpen,
		onVersions: setVersionsDocument,
		onDownload: (target) => void handleDownload(target),
		onDelete: (target) => void handleDelete(target),
		onRetry: handleRetry,
		onRename: authUserId && !isPendingNew ? setRenamingDocument : undefined,
	});

	return (
		<section className={styles.panel} aria-label={t('editors.mediaTabDocuments')}>
			<div className={styles.header}>
				<div>
					{insideAttachmentBrowser ? null : <p className={styles.eyebrow}>{t('editors.mediaTabDocuments')}</p>}
					<p className={insideAttachmentBrowser ? `${styles.summary} ${styles.summaryWithoutEyebrow}` : styles.summary}>{summary}</p>
				</div>
				<div className={styles.headerActions}>
					{canEdit && order.available && documents.length > 1 ? (
						<AttachmentSortMenu
							kind="documents"
							sort={order.sort}
							onChange={order.setSort}
							buttonClassName={styles.iconButton}
							showListViewHint={viewMode === 'card'}
						/>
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
					{canAdd ? (
						<>
							{/* One Add button, three labelled choices under the header. The scanner and
							    the photo-to-PDF flow used to be two unlabelled icons beside Add, both
							    opening what looked like the same dialog, so nobody could tell which was
							    which. They really are different tools, so they stay; they just say what
							    they are now. */}
							<button
								type="button"
								className={styles.addButton}
								onClick={() => setAddChooserOpen((open) => !open)}
								aria-expanded={addChooserOpen}
								title={t('documents.addTitle')}
							>
								<FontAwesomeIcon icon={faPlus} />
								<span>{t('documents.addButton')}</span>
							</button>
							<input
								ref={inputRef}
								type="file"
								multiple
								accept={NOTE_DOCUMENT_ACCEPT}
								className={styles.hiddenInput}
								onChange={handleFilesChosen}
								tabIndex={-1}
								aria-hidden="true"
							/>
							<input
								ref={photoInputRef}
								type="file"
								accept="image/*"
								className={styles.hiddenInput}
								onChange={(event) => {
									const file = (event.target.files || [])[0] ?? null;
									event.target.value = '';
									if (file) setScanOpen({ source: 'library', initialFile: file });
								}}
								tabIndex={-1}
								aria-hidden="true"
							/>
						</>
					) : null}
				</div>
			</div>
			{canAdd && addChooserOpen ? (
				<div className={styles.addChooser} role="group" aria-label={t('documents.addChooserLabel')}>
					{/* Split by where the file comes from, not by what it is. A taken or chosen photo goes
					    through the same scanner either way, which straightens a page it can see and
					    keeps anything else whole. "Choose a photo" opens the gallery from this tap
					    directly, so the scanner opens with the photo already in it. */}
					{([
						{ key: 'upload', icon: faFileArrowUp, title: t('documents.addUpload'), body: t('documents.addUploadBody'), run: () => inputRef.current?.click() },
						{ key: 'take', icon: faCamera, title: t('documents.addTakePhoto'), body: t('documents.addTakePhotoBody'), run: () => setScanOpen({ source: 'camera', initialFile: null }) },
						{ key: 'choose', icon: faImage, title: t('documents.addChoosePhoto'), body: t('documents.addChoosePhotoBody'), run: () => photoInputRef.current?.click() },
					] as const).map((choice) => (
						<button
							key={choice.key}
							type="button"
							className={styles.addChoice}
							onClick={() => {
								setAddChooserOpen(false);
								choice.run();
							}}
						>
							<span className={styles.addChoiceIcon} aria-hidden="true">
								<FontAwesomeIcon icon={choice.icon} />
							</span>
							<span className={styles.addChoiceText}>
								<span className={styles.addChoiceTitle}>{choice.title}</span>
								<span className={styles.addChoiceBody}>{choice.body}</span>
							</span>
						</button>
					))}
				</div>
			) : null}
			{documents.length === 0 ? (
				<div className={styles.empty}>
					<p className={styles.emptyTitle}>{t('documents.emptyTitle')}</p>
					<p className={styles.emptyBody}>{encryptedNote ? t('encrypt.noDocumentsYet') : t('documents.emptyBody')}</p>
				</div>
			) : viewMode === 'card' ? (
				<ul className={styles.grid}>
					{orderedDocuments.map((document) => <DocumentCard key={document.id} {...itemProps(document)} />)}
				</ul>
			) : (
				<ReorderableAttachmentList
					enabled={canEdit && order.available && orderedDocuments.length > 1}
					droppableId="attachment-order-documents"
					keys={orderedDocumentIds}
					handleLabel={t('attachments.dragHandle')}
					onMove={handleMoveDocument}
					renderContainer={(container, children) => (
						<ul ref={container.ref} {...container.props} className={styles.list}>
							{children}
							{container.placeholder}
						</ul>
					)}
					renderItem={(documentId, _index, drag) => (
						<DocumentRow {...itemProps(documentById.get(documentId) as NoteDocumentRecord)} drag={drag} />
					)}
				/>
			)}
			{viewerDocument ? (
				<React.Suspense fallback={<PdfViewerLoading fileName={viewerDocument.fileName} onClose={closeViewer} t={t} />}>
					<PdfViewer
						document={viewerDocument}
						authUserId={authUserId}
						canEdit={canEdit}
						onClose={closeViewer}
						onDownload={(target) => void handleDownload(target)}
					/>
				</React.Suspense>
			) : null}
			{scanOpen ? (
				<React.Suspense fallback={null}>
					<ScanModal
						source={scanOpen.source}
						initialFile={scanOpen.initialFile}
						onClose={() => setScanOpen(null)}
						onSave={async (file) => {
							if (!authUserId || !docId) return;
							// Straight into the same upload queue as any other document, so a scan taken
							// with no signal waits its turn like everything else.
							onShowBriefDialog?.(isOnlineRef.current ? t('documents.uploadingToast') : t('documents.queuedOfflineToast'));
							await queueNoteDocumentsForUpload({ userId: authUserId, docId, files: [file] });
							if (docIdRef.current === docId) setDocuments(getCachedNoteDocuments(docId));
						}}
					/>
				</React.Suspense>
			) : null}
			{versionsDocument ? (
				<DocumentVersionsModal
					document={versionsDocument}
					canEdit={canEdit}
					onClose={() => setVersionsDocument(null)}
					onOpenVersion={(record) => {
						setVersionsDocument(null);
						handleOpen(record);
					}}
					onDownloadVersion={(record) => void handleDownload(record)}
					onChanged={() => void refresh()}
				/>
			) : null}
			{renamingDocument && authUserId ? (
				<RenameAttachmentDialog
					title={t('attachments.renameDocument')}
					initialName={renamingDocument.displayName ?? attachmentBaseName(renamingDocument.fileName)}
					extension={attachmentNameExtension(renamingDocument.originalFileName ?? renamingDocument.fileName)}
					allowEmpty
					emptyHint={t('attachments.renameDocumentEmptyHint')}
					onClose={() => setRenamingDocument(null)}
					onSave={(name) => {
						renameAttachment({ userId: authUserId, kind: 'document', id: renamingDocument.id, docId: renamingDocument.docId, name });
						setRenamingDocument(null);
						if (docIdRef.current === docId) setDocuments(getCachedNoteDocuments(docId));
					}}
				/>
			) : null}
			{liveTextDocument && !liveTextDocumentHasPdf ? (
				<DocumentTextViewer
					document={liveTextDocument}
					conversionEnabled={getDocumentConversionEnabled()}
					onClose={closeTextViewer}
					onDownload={(target) => void handleDownload(target)}
				/>
			) : null}
		</section>
	);
}
