import React from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowsRotate, faDownload, faEllipsis, faNoteSticky, faShareNodes } from '@fortawesome/free-solid-svg-icons';
import { imageDownloadName } from '../../core/attachmentCardText';
import type { NoteImageRecord } from '../../core/noteMediaApi';
import { floatingMenuStyle, stopMenuEventPropagation, useFloatingMenu } from '../NoteAttachments/useFloatingMenu';
import { saveBlobToDevice } from '../NoteDocuments/saveBlobToDevice';
import { canShareFileType, shareFile } from '../NoteDocuments/shareFile';
// The documents' menu styles, so the two galleries' menus are the same menu.
import styles from '../NoteDocuments/DocumentShareMenu.module.css';

// The "···" on a picture in the Images gallery: open the note it's in, share it, download it. The
// documents gallery has the same button (DocumentShareMenu with an Open note item on top).
//
// Share and Download need the full-size picture, which this device doesn't keep: only a small
// preview is stored for offline use, and handing that over as "the picture" would be quietly
// wrong. So offline they say so instead.

type Translate = (key: string) => string;
type Action = 'share' | 'download';

type ImageCardMenuProps = {
	image: NoteImageRecord;
	t: Translate;
	onOpenNote?: () => void;
	buttonClassName: string;
	buttonActiveClassName?: string;
};

export function ImageCardMenu(props: ImageCardMenuProps): React.JSX.Element {
	const { image, t } = props;
	const [open, setOpen] = React.useState(false);
	const [busy, setBusy] = React.useState<Action | null>(null);
	// A picture ready to share whose tap wore off while it downloaded: one more tap shares it.
	const [pendingShare, setPendingShare] = React.useState<{ blob: Blob; fileName: string } | null>(null);
	const [error, setError] = React.useState<string | null>(null);
	const closeMenu = React.useCallback(() => setOpen(false), []);
	const { wrapRef, buttonRef, menuRef, position } = useFloatingMenu({ open, close: closeMenu, floating: true });
	const mountedRef = React.useRef(true);

	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const fileName = React.useMemo(
		() => imageDownloadName(image.fileName, image.originalUrl, image.mimeType),
		[image.fileName, image.mimeType, image.originalUrl]
	);
	const canShare = React.useMemo(() => canShareFileType(fileName, image.mimeType || 'image/jpeg'), [fileName, image.mimeType]);

	const fetchOriginal = async (): Promise<Blob | null> => {
		try {
			const response = await fetch(image.originalUrl, { credentials: 'include' });
			if (!response.ok) return null;
			const blob = await response.blob();
			return blob.type ? blob : new Blob([blob], { type: image.mimeType || 'image/jpeg' });
		} catch {
			return null;
		}
	};

	const finishShare = async (blob: Blob, name: string): Promise<void> => {
		const outcome = await shareFile(blob, name);
		if (outcome === 'shared' || outcome === 'cancelled') {
			setOpen(false);
			return;
		}
		if (outcome === 'needs-tap') {
			// The download took longer than the browser lets a tap count for; the next tap shares it.
			setPendingShare({ blob, fileName: name });
			return;
		}
		setError(t('documents.shareFailed'));
	};

	const run = async (action: Action): Promise<void> => {
		if (busy) return;
		setBusy(action);
		setError(null);
		setPendingShare(null);
		try {
			const blob = await fetchOriginal();
			if (!blob) {
				// Asked rather than guessed from connection quality: the person pressed the button, so try.
				setError(t(typeof navigator !== 'undefined' && navigator.onLine === false ? 'media.downloadOffline' : 'documents.downloadFailed'));
				return;
			}
			if (action === 'download') {
				saveBlobToDevice(blob, fileName);
				setOpen(false);
				return;
			}
			await finishShare(blob, fileName);
		} finally {
			if (mountedRef.current) setBusy(null);
		}
	};

	const menu = open && position ? (
		<div
			ref={menuRef}
			className={`${styles.menu} ${styles.menuFloating}`}
			role="menu"
			data-note-editor-overlay="true"
			style={floatingMenuStyle(position)}
			onClick={stopMenuEventPropagation}
			onPointerDown={stopMenuEventPropagation}
			onTouchStart={stopMenuEventPropagation}
			onTouchMove={stopMenuEventPropagation}
			onTouchEnd={stopMenuEventPropagation}
		>
			{props.onOpenNote ? (
				<>
					<button
						type="button"
						role="menuitem"
						className={styles.menuItem}
						onClick={() => {
							setOpen(false);
							props.onOpenNote?.();
						}}
					>
						<FontAwesomeIcon icon={faNoteSticky} />
						<span>{t('attachments.openNote')}</span>
					</button>
					<span className={styles.menuDivider} aria-hidden="true" />
				</>
			) : null}
			{canShare ? (
				<button type="button" role="menuitem" className={styles.menuItem} onClick={() => void run('share')} disabled={busy !== null}>
					<FontAwesomeIcon icon={busy === 'share' ? faArrowsRotate : faShareNodes} spin={busy === 'share'} />
					<span>{t('attachments.share')}</span>
				</button>
			) : null}
			{pendingShare ? (
				<button
					type="button"
					role="menuitem"
					className={`${styles.menuItem} ${styles.menuReady}`}
					onClick={() => {
						// Straight from this tap, so the browser allows the share sheet.
						const ready = pendingShare;
						setPendingShare(null);
						void finishShare(ready.blob, ready.fileName);
					}}
				>
					<FontAwesomeIcon icon={faShareNodes} />
					<span>{t('documents.shareReadyTap')}</span>
				</button>
			) : null}
			<button type="button" role="menuitem" className={styles.menuItem} onClick={() => void run('download')} disabled={busy !== null}>
				<FontAwesomeIcon icon={busy === 'download' ? faArrowsRotate : faDownload} spin={busy === 'download'} />
				<span>{t('attachments.download')}</span>
			</button>
			{error ? <p className={styles.menuError} role="alert">{error}</p> : null}
		</div>
	) : null;

	return (
		<div className={styles.wrap} ref={wrapRef}>
			<button
				ref={buttonRef}
				type="button"
				className={`${props.buttonClassName}${open && props.buttonActiveClassName ? ` ${props.buttonActiveClassName}` : ''}`}
				onClick={() => {
					setError(null);
					setPendingShare(null);
					setOpen((current) => !current);
				}}
				aria-label={t('attachments.moreActions')}
				aria-haspopup="menu"
				aria-expanded={open}
				title={t('attachments.moreActions')}
			>
				<FontAwesomeIcon icon={faEllipsis} />
			</button>
			{menu && typeof document !== 'undefined' ? createPortal(menu, document.body) : null}
		</div>
	);
}
