import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBookmark, faPen, faPlus, faTrashCan, faXmark } from '@fortawesome/free-solid-svg-icons';
import { MAX_BOOKMARK_NAME_LENGTH, type PdfBookmark } from './markup/markupBookmarks';
import type { PdfOutlineEntry } from './pdfOutline';
import styles from './PdfBookmarksPanel.module.css';

type Translate = (key: string) => string;

/** Put on the button that opens the panel, so pressing it again counts as a toggle rather than a press outside. */
export const BOOKMARKS_TOGGLE_ATTRIBUTE = 'data-bookmarks-toggle';

type PdfBookmarksPanelProps = {
	/** Desktop: drops down under its header button. Phone: a sheet over the bottom of the viewer. */
	variant: 'popover' | 'sheet';
	t: Translate;
	bookmarks: readonly PdfBookmark[];
	pageNames: ReadonlyMap<number, string>;
	/** Where you are, as a place in reading order. */
	currentPage: number;
	/** Page number -> its place in reading order, which is what people see (blank pages shift it). */
	pageLabels: ReadonlyMap<number, number>;
	/** Bookmarks are shared, so adding, renaming and deleting follow markup edit rights. */
	canEdit: boolean;
	/** The PDF's own bookmarks. Null while they're still being read. */
	outline: readonly PdfOutlineEntry[] | null;
	/** Bookmarks the view on screen. Returns the new bookmark (it opens ready to name), or null. */
	onAdd: () => PdfBookmark | null;
	onOpen: (bookmark: PdfBookmark) => void;
	onRename: (bookmark: PdfBookmark, name: string) => void;
	onRemove: (bookmark: PdfBookmark) => void;
	onOpenPage: (page: number) => void;
	onClose: () => void;
};

export function PdfBookmarksPanel(props: PdfBookmarksPanelProps): React.JSX.Element {
	const { t, bookmarks, pageNames, currentPage, canEdit, outline, onClose, variant } = props;
	const label = (page: number): number => props.pageLabels.get(page) ?? page;
	const panelRef = React.useRef<HTMLDivElement | null>(null);
	const [editingId, setEditingId] = React.useState<string | null>(null);
	const [draft, setDraft] = React.useState('');
	// A bookmark just made is named straight away, but it only reaches `bookmarks` once the store has
	// published it. Until then this stands in for it, so the name box doesn't flicker in a render late.
	const [justAdded, setJustAdded] = React.useState<PdfBookmark | null>(null);
	// Delete asks first: a bookmark is shared and isn't on the undo stack, so a mis-tap on the bin
	// next to the pencil would take it away from everyone with no way back.
	const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
	const listed = justAdded && !bookmarks.some((bookmark) => bookmark.id === justAdded.id) ? [...bookmarks, justAdded] : bookmarks;

	// A rename ends exactly once, however it ends: Enter, Escape, tapping elsewhere (blur), or the
	// panel closing underneath it (Back on a phone unmounts it without any blur). Enter followed by
	// the blur of the box disappearing used to be two renames, and Back used to lose what was typed.
	const editingRef = React.useRef<PdfBookmark | null>(null);
	const draftRef = React.useRef('');
	const onRenameRef = React.useRef(props.onRename);
	onRenameRef.current = props.onRename;
	const finishRename = React.useCallback((keep: boolean): void => {
		const bookmark = editingRef.current;
		if (!bookmark) return;
		editingRef.current = null;
		setEditingId(null);
		setJustAdded(null);
		if (!keep) return;
		const next = draftRef.current.trim();
		// Emptying the box keeps the old name rather than leaving a bookmark called nothing.
		if (!next || next === bookmark.name) return;
		onRenameRef.current(bookmark, next);
	}, []);
	React.useEffect(() => () => finishRename(true), [finishRename]);

	// The dropdown closes on a press anywhere else, and Escape closes it before the viewer behind it.
	// Not while a name is being typed: there Escape means "never mind the rename", handled on the box.
	React.useEffect(() => {
		if (variant !== 'popover') return undefined;
		const onPointerDown = (event: PointerEvent): void => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (panelRef.current?.contains(target) || target.closest(`[${BOOKMARKS_TOGGLE_ATTRIBUTE}]`)) return;
			onClose();
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			if (event.target instanceof HTMLInputElement && panelRef.current?.contains(event.target)) return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		document.addEventListener('keydown', onKeyDown, true);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown, true);
			document.removeEventListener('keydown', onKeyDown, true);
		};
	}, [onClose, variant]);

	const beginRename = (bookmark: PdfBookmark): void => {
		finishRename(true);
		setConfirmingId(null);
		editingRef.current = bookmark;
		draftRef.current = bookmark.name;
		setEditingId(bookmark.id);
		setDraft(bookmark.name);
	};

	const add = (): void => {
		const created = props.onAdd();
		if (!created) return;
		setJustAdded(created);
		beginRename(created);
	};

	const pageLabel = t('documents.pageLabel');

	return (
		<div
			ref={panelRef}
			className={variant === 'popover' ? styles.popover : styles.sheet}
			role="dialog"
			aria-label={t('documents.bookmarks')}
		>
			<div className={styles.header}>
				<span className={styles.title}>{t('documents.bookmarks')}</span>
				<button type="button" className={styles.iconButton} onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>
					<FontAwesomeIcon icon={faXmark} />
				</button>
			</div>
			<div className={styles.body}>
				{canEdit ? (
					<button type="button" className={styles.addButton} onClick={add}>
						<FontAwesomeIcon icon={faPlus} />
						<span>{t('documents.bookmarkAdd')}</span>
					</button>
				) : null}
				{listed.length === 0 ? (
					<p className={styles.empty}>{canEdit ? t('documents.bookmarkEmpty') : t('documents.bookmarkEmptyReadOnly')}</p>
				) : (
					<ul className={styles.list}>
						{listed.map((bookmark) => {
							const pageName = pageNames.get(bookmark.page);
							const isCurrent = label(bookmark.page) === currentPage;
							if (editingId === bookmark.id) {
								return (
									<li key={bookmark.id} className={`${styles.row} ${styles.rowEditing}`}>
										<input
											className={styles.nameInput}
											value={draft}
											autoFocus
											maxLength={MAX_BOOKMARK_NAME_LENGTH}
											placeholder={t('documents.bookmarkNamePlaceholder')}
											aria-label={t('documents.bookmarkRename')}
											enterKeyHint="done"
											// The suggested name is selected, so typing replaces it and Enter keeps it.
											onFocus={(event) => event.currentTarget.select()}
											onChange={(event) => {
												draftRef.current = event.target.value;
												setDraft(event.target.value);
											}}
											onBlur={() => finishRename(true)}
											onKeyDown={(event) => {
												if (event.key === 'Enter') {
													event.preventDefault();
													finishRename(true);
												} else if (event.key === 'Escape') {
													// Only the rename: not the panel, not the viewer behind it.
													event.preventDefault();
													event.stopPropagation();
													finishRename(false);
												}
											}}
										/>
									</li>
								);
							}
							return (
								<li key={bookmark.id} className={`${styles.row}${isCurrent ? ` ${styles.rowCurrent}` : ''}`}>
									<button type="button" className={styles.rowOpen} onClick={() => props.onOpen(bookmark)} title={bookmark.name}>
										<FontAwesomeIcon icon={faBookmark} className={styles.rowIcon} />
										<span className={styles.rowText}>
											<span className={styles.rowName}>{bookmark.name}</span>
											<span className={styles.rowMeta}>
												{pageLabel} {label(bookmark.page)}
												{pageName && pageName !== bookmark.name ? ` · ${pageName}` : ''}
											</span>
										</span>
									</button>
									{canEdit && confirmingId === bookmark.id ? (
										<>
											<button
												type="button"
												className={styles.confirmDelete}
												onClick={() => {
													setConfirmingId(null);
													props.onRemove(bookmark);
												}}
												aria-label={`${t('documents.bookmarkDelete')}: ${bookmark.name}`}
											>
												{t('documents.bookmarkDeleteConfirm')}
											</button>
											<button type="button" className={styles.confirmCancel} onClick={() => setConfirmingId(null)}>
												{t('documents.bookmarkDeleteCancel')}
											</button>
										</>
									) : canEdit ? (
										<>
											<button
												type="button"
												className={styles.iconButton}
												onClick={() => beginRename(bookmark)}
												aria-label={`${t('documents.bookmarkRename')}: ${bookmark.name}`}
												title={t('documents.bookmarkRename')}
											>
												<FontAwesomeIcon icon={faPen} />
											</button>
											<button
												type="button"
												className={styles.iconButton}
												onClick={() => setConfirmingId(bookmark.id)}
												aria-label={`${t('documents.bookmarkDelete')}: ${bookmark.name}`}
												title={t('documents.bookmarkDelete')}
											>
												<FontAwesomeIcon icon={faTrashCan} />
											</button>
										</>
									) : null}
								</li>
							);
						})}
					</ul>
				)}
				{outline && outline.length > 0 ? (
					<section className={styles.outline} aria-label={t('documents.bookmarkOutline')}>
						<h3 className={styles.sectionTitle}>{t('documents.bookmarkOutline')}</h3>
						<ul className={styles.list}>
							{outline.map((entry, index) => (
								<li key={`${index}:${entry.page}`}>
									<button
										type="button"
										className={`${styles.outlineEntry}${label(entry.page) === currentPage ? ` ${styles.rowCurrent}` : ''}`}
										// Nesting shows as indent, capped so a deep outline doesn't squeeze titles to nothing.
										style={{ paddingLeft: 12 + Math.min(entry.depth, 4) * 14 }}
										onClick={() => props.onOpenPage(entry.page)}
										title={entry.title}
									>
										<span className={styles.rowName}>{entry.title}</span>
										<span className={styles.outlinePage}>{label(entry.page)}</span>
									</button>
								</li>
							))}
						</ul>
					</section>
				) : null}
				{canEdit ? <p className={styles.hint}>{t('documents.bookmarkSharedHint')}</p> : null}
			</div>
		</div>
	);
}
