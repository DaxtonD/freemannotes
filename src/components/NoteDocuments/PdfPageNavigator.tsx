import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlus, faTrashCan, faXmark } from '@fortawesome/free-solid-svg-icons';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { MAX_PAGE_NAME_LENGTH } from './markup/markupStore';
import type { BlankPaper, Sheet } from './markup/markupSheets';
import styles from './PdfPageNavigator.module.css';

type Translate = (key: string) => string;

/** PDF page number → object URL of its thumbnail. Owned by the viewer so closing the panel doesn't throw the thumbnails away. */
export type PdfThumbnailCache = Map<number, string>;

type PdfPageNavigatorProps = {
	/** Null in the drawing editor: every sheet is a blank page, so there are no pictures to draw. */
	pdf: PDFDocumentProxy | null;
	/** Every sheet in reading order, blank pages added in the markup included (markupSheets.ts). */
	sheets: readonly Sheet[];
	/** Where you are, as a place in reading order (1-based). */
	currentPage: number;
	/** Desktop: a panel beside the pages. Phone: a sheet over the bottom of the viewer. */
	variant: 'side' | 'sheet';
	cache: PdfThumbnailCache;
	t: Translate;
	/** Markup page number → its label. Synced with the markup, so everyone sees the same names. */
	pageNames: ReadonlyMap<number, string>;
	/** The PDF's own title for a page (its outline, pdfOutline.ts), shown when nobody has named it. */
	outlineTitles: ReadonlyMap<number, string>;
	/** Renaming is an edit to shared state, so it follows markup edit rights. */
	canRename: boolean;
	onRenamePage: (pageNumber: number, name: string) => void;
	/** Takes a markup page number (sheet.page). */
	onSelectPage: (pageNumber: number) => void;
	/** Adds a blank page after this sheet. Absent for people who can't mark the document up. */
	onAddBlankPage?: (sheetPage: number, paper: BlankPaper) => void;
	/** The papers + offers. Just one (the drawing editor's Simple mode): + adds it straight away. */
	addPapers?: readonly BlankPaper[];
	/** Removes a blank page and what's drawn on it. */
	onRemoveBlankPage?: (sheetPage: number) => void;
	/** Controls for the page you're on, above the thumbnails (a drawing's page size, in Advanced). */
	currentPageControls?: React.ReactNode;
	onClose: () => void;
};

const ALL_PAPERS: readonly BlankPaper[] = ['plain', 'graph'];
const THUMBNAIL_RENDER_WIDTH_PX = 160;
const THUMBNAIL_JPEG_QUALITY = 0.72;
// After you scroll the thumbnail list yourself, stop auto-following the page you're reading
// for a moment, so the list doesn't yank itself away from what you were looking at.
const USER_SCROLL_HOLD_MS = 1500;

// Thumbnails are drawn once, small, and kept as JPEG object URLs: a few KB each instead of a
// live canvas each, so flicking through a 300-page document's thumbnails doesn't eat memory.
async function renderThumbnailUrl(pdf: PDFDocumentProxy, pageNumber: number): Promise<string | null> {
	let page: PDFPageProxy | null = null;
	const canvas = document.createElement('canvas');
	try {
		page = await pdf.getPage(pageNumber);
		const base = page.getViewport({ scale: 1 });
		const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
		const viewport = page.getViewport({ scale: (THUMBNAIL_RENDER_WIDTH_PX * pixelRatio) / base.width });
		canvas.width = Math.max(1, Math.floor(viewport.width));
		canvas.height = Math.max(1, Math.floor(viewport.height));
		await page.render({ canvas, viewport }).promise;
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', THUMBNAIL_JPEG_QUALITY));
		return blob ? URL.createObjectURL(blob) : null;
	} finally {
		canvas.width = 0;
		canvas.height = 0;
		page?.cleanup();
	}
}

export function PdfPageNavigator(props: PdfPageNavigatorProps): React.JSX.Element {
	const { pdf, sheets, currentPage, cache, t, onSelectPage, pageNames, outlineTitles, canRename, onRenamePage, onAddBlankPage, onRemoveBlankPage } = props;
	const addPapers = props.addPapers ?? ALL_PAPERS;
	const [editingPage, setEditingPage] = React.useState<number | null>(null);
	const [draftName, setDraftName] = React.useState('');
	/** The sheet whose "add a page" choices are open. */
	const [addingAfter, setAddingAfter] = React.useState<number | null>(null);
	/** The blank page whose remove button has been pressed once: the second press removes it. */
	const [confirmingRemove, setConfirmingRemove] = React.useState<number | null>(null);
	const pageCount = sheets.length;
	const listRef = React.useRef<HTMLDivElement | null>(null);
	const [, setThumbnailVersion] = React.useState(0);
	const [pageInput, setPageInput] = React.useState('');
	const queueRef = React.useRef<number[]>([]);
	const runningRef = React.useRef(false);
	const mountedRef = React.useRef(true);
	const userScrolledAtRef = React.useRef(0);

	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			queueRef.current = [];
		};
	}, []);

	// One thumbnail at a time, so drawing them never competes much with the page you're reading.
	const pumpQueue = React.useCallback(async (): Promise<void> => {
		if (runningRef.current || !pdf) return;
		runningRef.current = true;
		try {
			while (mountedRef.current && queueRef.current.length > 0) {
				const pageNumber = queueRef.current.shift() as number;
				if (cache.has(pageNumber)) continue;
				const url = await renderThumbnailUrl(pdf, pageNumber).catch((error) => {
					console.warn(`[pdf-viewer] thumbnail for page ${pageNumber} failed`, error);
					return null;
				});
				if (!url) continue;
				cache.set(pageNumber, url);
				if (mountedRef.current) setThumbnailVersion((version) => version + 1);
			}
		} finally {
			runningRef.current = false;
		}
	}, [cache, pdf]);

	React.useEffect(() => {
		const list = listRef.current;
		if (!list || typeof IntersectionObserver === 'undefined') return;
		const observer = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				const pageNumber = Number((entry.target as HTMLElement).dataset.pdfThumb);
				if (!Number.isFinite(pageNumber) || cache.has(pageNumber)) continue;
				if (entry.isIntersecting) {
					if (!queueRef.current.includes(pageNumber)) queueRef.current.push(pageNumber);
				} else {
					// Scrolled past before its turn came: drop it so the queue stays on what's on screen.
					queueRef.current = queueRef.current.filter((queued) => queued !== pageNumber);
				}
			}
			void pumpQueue();
		}, { root: list, rootMargin: '300px 0px' });
		for (const item of Array.from(list.querySelectorAll<HTMLElement>('[data-pdf-thumb]'))) observer.observe(item);
		return () => observer.disconnect();
	}, [cache, sheets, pumpQueue]);

	const scrollItemIntoView = React.useCallback((pageNumber: number, behavior: ScrollBehavior): void => {
		const list = listRef.current;
		const item = list?.querySelector<HTMLElement>(`[data-position="${pageNumber}"]`);
		if (!list || !item) return;
		const itemTop = item.offsetTop;
		const itemBottom = itemTop + item.offsetHeight;
		if (itemTop >= list.scrollTop && itemBottom <= list.scrollTop + list.clientHeight) return;
		// Manual maths, not scrollIntoView: that would also try to scroll every ancestor.
		list.scrollTo({ top: Math.max(0, itemTop - (list.clientHeight - item.offsetHeight) / 2), behavior });
	}, []);

	// Open already showing the page you're on.
	React.useLayoutEffect(() => {
		scrollItemIntoView(currentPage, 'auto');
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Follow along as you read (the desktop panel stays open), unless you're browsing the list.
	React.useEffect(() => {
		if (performance.now() - userScrolledAtRef.current < USER_SCROLL_HOLD_MS) return;
		scrollItemIntoView(currentPage, 'smooth');
	}, [currentPage, scrollItemIntoView]);

	const markUserScroll = (): void => {
		userScrolledAtRef.current = performance.now();
	};

	/** The name a page shows: the one someone gave it, else the PDF's own title, else nothing. */
	const shownName = (pageNumber: number): string => pageNames.get(pageNumber) || outlineTitles.get(pageNumber) || '';

	// A rename starts from the name on show, the PDF's title included, so tweaking "E-101 Lighting
	// Plan" doesn't mean typing it all out again.
	const beginRename = (pageNumber: number): void => {
		if (!canRename) return;
		setEditingPage(pageNumber);
		setDraftName(shownName(pageNumber));
	};

	const commitRename = (pageNumber: number): void => {
		setEditingPage(null);
		const next = draftName.trim();
		if (next === shownName(pageNumber)) return;
		// Back to the PDF's own title (or emptied, which falls back to it) stores no name at all, so a
		// page only carries a markup name while it actually says something different.
		onRenamePage(pageNumber, next === (outlineTitles.get(pageNumber) ?? '') ? '' : next);
	};

	const handleGoToPage = (event: React.FormEvent): void => {
		event.preventDefault();
		const pageNumber = Number.parseInt(pageInput, 10);
		if (!Number.isFinite(pageNumber)) return;
		setPageInput('');
		// Typed as a place in reading order, the number shown on each thumbnail.
		const sheet = sheets[Math.min(pageCount, Math.max(1, pageNumber)) - 1];
		if (sheet) onSelectPage(sheet.page);
	};

	return (
		<div className={props.variant === 'side' ? styles.side : styles.sheet} role="region" aria-label={t('documents.pagesPanel')}>
			<div className={styles.header}>
				<span className={styles.title}>{t('documents.pagesPanel')}</span>
				<form className={styles.goTo} onSubmit={handleGoToPage}>
					<input
						className={styles.goToInput}
						type="text"
						inputMode="numeric"
						pattern="[0-9]*"
						enterKeyHint="go"
						value={pageInput}
						placeholder={String(currentPage)}
						aria-label={t('documents.goToPage')}
						onChange={(event) => setPageInput(event.target.value.replace(/[^0-9]/g, ''))}
					/>
					<span className={styles.goToTotal}>/ {pageCount}</span>
				</form>
				<button type="button" className={styles.closeButton} onClick={props.onClose} aria-label={t('documents.closePages')} title={t('documents.closePages')}>
					<FontAwesomeIcon icon={faXmark} />
				</button>
			</div>
			{props.currentPageControls ?? null}
			<div
				ref={listRef}
				className={styles.list}
				onWheel={markUserScroll}
				onTouchStart={markUserScroll}
				onPointerDown={markUserScroll}
			>
				{sheets.map((sheet, index) => {
					const position = index + 1;
					const pageNumber = sheet.page;
					const url = sheet.pdfPage === null ? undefined : cache.get(sheet.pdfPage);
					const isCurrent = position === currentPage;
					const paper = sheet.blank?.paper ?? null;
					// A wrapper rather than one big button: a text input can't live inside a
						// <button>, and a rename control nested in the select control would make
						// every rename click also jump the page.
						const name = shownName(pageNumber);
						const isEditing = editingPage === pageNumber;
						return (
						<div
							key={pageNumber}
							data-position={position}
							data-pdf-thumb={sheet.pdfPage ?? undefined}
							className={`${styles.item}${isCurrent ? ` ${styles.itemCurrent}` : ''}`}
						>
							<button
								type="button"
								className={styles.itemSelect}
								onClick={() => onSelectPage(pageNumber)}
								aria-label={[
									`${t('documents.pageLabel')} ${position}`,
									paper ? t(paper === 'graph' ? 'documents.blankPageGraph' : 'documents.blankPagePlain') : '',
									name,
								].filter(Boolean).join(': ')}
								aria-current={isCurrent ? 'page' : undefined}
							>
								<span
									className={`${styles.thumb}${paper === 'graph' ? ` ${styles.thumbGraph}` : ''}`}
									style={{ aspectRatio: `${sheet.width} / ${sheet.height}` }}
								>
									{url ? <img className={styles.thumbImage} src={url} alt="" draggable={false} /> : null}
								</span>
								<span className={styles.itemLabel}>{position}</span>
							</button>
							{onAddBlankPage || (paper && onRemoveBlankPage) ? (
								<div className={styles.itemActions}>
									{onAddBlankPage ? (
										<button
											type="button"
											className={`${styles.itemAction}${addingAfter === pageNumber ? ` ${styles.itemActionActive}` : ''}`}
											onClick={() => {
												setConfirmingRemove(null);
												if (addPapers.length === 1) {
													setAddingAfter(null);
													onAddBlankPage(pageNumber, addPapers[0]);
													return;
												}
												setAddingAfter((current) => (current === pageNumber ? null : pageNumber));
											}}
											aria-expanded={addingAfter === pageNumber}
											aria-label={t('documents.addBlankPage')}
											title={t('documents.addBlankPage')}
										>
											<FontAwesomeIcon icon={faPlus} />
										</button>
									) : null}
									{paper && onRemoveBlankPage ? (
										confirmingRemove === pageNumber ? (
											<button
												type="button"
												className={`${styles.itemAction} ${styles.itemActionDanger}`}
												onClick={() => {
													setConfirmingRemove(null);
													onRemoveBlankPage(pageNumber);
												}}
												title={t('documents.removeBlankPageConfirm')}
											>
												{t('documents.removeBlankPageConfirm')}
											</button>
										) : (
											<button
												type="button"
												className={styles.itemAction}
												onClick={() => {
													setAddingAfter(null);
													setConfirmingRemove(pageNumber);
												}}
												aria-label={t('documents.removeBlankPage')}
												title={t('documents.removeBlankPage')}
											>
												<FontAwesomeIcon icon={faTrashCan} />
											</button>
										)
									) : null}
								</div>
							) : null}
							{onAddBlankPage && addingAfter === pageNumber ? (
								<div className={styles.addMenu} role="group" aria-label={t('documents.addBlankPage')}>
									{addPapers.map((choice) => (
										<button
											key={choice}
											type="button"
											className={styles.addChoice}
											onClick={() => {
												setAddingAfter(null);
												onAddBlankPage(pageNumber, choice);
											}}
										>
											<span className={`${styles.addChoiceSwatch}${choice === 'graph' ? ` ${styles.thumbGraph}` : ''}`} aria-hidden="true" />
											{t(choice === 'graph' ? 'documents.blankPageGraph' : 'documents.blankPagePlain')}
										</button>
									))}
								</div>
							) : null}
							{isEditing ? (
								<input
									className={styles.itemNameInput}
									value={draftName}
									autoFocus
									maxLength={MAX_PAGE_NAME_LENGTH}
									placeholder={outlineTitles.get(pageNumber) || t('documents.pageNamePlaceholder')}
									aria-label={`${t('documents.renamePage')} ${position}`}
									onChange={(event) => setDraftName(event.target.value)}
									onBlur={() => commitRename(pageNumber)}
									onKeyDown={(event) => {
										if (event.key === 'Enter') { event.preventDefault(); commitRename(pageNumber); }
										else if (event.key === 'Escape') { event.preventDefault(); setEditingPage(null); }
									}}
								/>
							) : canRename ? (
								<button
									type="button"
									className={`${styles.itemName}${name ? '' : ` ${styles.itemNameEmpty}`}`}
									onClick={() => beginRename(pageNumber)}
									title={t('documents.renamePage')}
								>
									{name || t('documents.pageNamePlaceholder')}
								</button>
							) : name ? (
								<span className={styles.itemName}>{name}</span>
							) : null}
						</div>
						);
				})}
			</div>
		</div>
	);
}
