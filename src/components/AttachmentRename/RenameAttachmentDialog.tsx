import React from 'react';
import { createPortal } from 'react-dom';
import { cleanAttachmentBaseName } from '../../core/attachmentNames';
import { useI18n } from '../../core/i18n';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import styles from './RenameAttachmentDialog.module.css';

/**
 * "Rename" for an attached image or document: one field, with the file's extension shown after
 * it but not editable, since a rename never changes what kind of file it is.
 *
 * A portal on document.body, so it sits above the media sheet and the attachments browser alike.
 * Its events stop at its own edge: React bubbles portal events up the component tree, and the
 * editor overlay behind it treats a click that reaches it as "close the note".
 */

type RenameAttachmentDialogProps = {
	title: string;
	/** The current name, without its extension. */
	initialName: string;
	/** ".pdf", shown after the field. '' for none. */
	extension: string;
	/**
	 * Whether an empty name is allowed. Documents: empty goes back to the file's own name. Images
	 * always have a name.
	 */
	allowEmpty: boolean;
	/** Shown under the field when an empty name is allowed, to say what empty does. */
	emptyHint?: string;
	/** A reason the name can't be used (a duplicate, say), or null if it can. Gets the cleaned name. */
	validate?: (name: string) => string | null;
	/** Gets the cleaned name. */
	onSave: (name: string) => void;
	onClose: () => void;
};

export function RenameAttachmentDialog(props: RenameAttachmentDialogProps) {
	const { t } = useI18n();
	const { allowEmpty, extension, onClose, onSave, validate } = props;
	const [value, setValue] = React.useState(props.initialName);
	const [error, setError] = React.useState<string | null>(null);
	const inputRef = React.useRef<HTMLInputElement | null>(null);
	// Whether the press that ends in a click began on the backdrop itself. A browser sends a click
	// to whatever holds both ends of the press, so a drag-select that starts in the field and lets
	// go over the backdrop arrives as a click ON the backdrop. Only a press that started there too
	// means "close".
	const pressStartedOnBackdropRef = React.useRef(false);
	useBodyScrollLock(true);

	React.useEffect(() => {
		const input = inputRef.current;
		if (!input) return;
		input.focus();
		input.select();
	}, []);

	React.useEffect(() => {
		const handleKey = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') {
				event.stopPropagation();
				onClose();
			}
		};
		// Capture, so Escape closes this and not the note or sheet underneath it.
		window.addEventListener('keydown', handleKey, true);
		return () => window.removeEventListener('keydown', handleKey, true);
	}, [onClose]);

	const submit = (): void => {
		const name = cleanAttachmentBaseName(value, extension);
		if (!name && !allowEmpty) {
			setError(t('attachments.renameRequired'));
			return;
		}
		const problem = name ? validate?.(name) ?? null : null;
		if (problem) {
			setError(problem);
			return;
		}
		onSave(name);
	};

	const stop = (event: React.SyntheticEvent): void => event.stopPropagation();

	return createPortal(
		<div
			className={styles.backdrop}
			// The editor's desktop attachments flyout closes on any press outside itself except in
			// things marked as belonging to it, which this dialog does.
			data-note-editor-overlay="true"
			onClick={(event) => {
				event.stopPropagation();
				if (event.target === event.currentTarget && pressStartedOnBackdropRef.current) onClose();
				pressStartedOnBackdropRef.current = false;
			}}
			onPointerDown={(event) => {
				pressStartedOnBackdropRef.current = event.target === event.currentTarget;
				event.stopPropagation();
			}}
			onMouseDown={stop}
			onTouchStart={stop}
			onTouchEnd={stop}
		>
			<form
				className={styles.dialog}
				role="dialog"
				aria-modal="true"
				aria-label={props.title}
				onSubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<h2 className={styles.title}>{props.title}</h2>
				<div className={styles.field}>
					<input
						ref={inputRef}
						className={styles.input}
						type="text"
						value={value}
						maxLength={160}
						autoComplete="off"
						spellCheck={false}
						aria-label={t('attachments.renameLabel')}
						aria-invalid={error ? true : undefined}
						onChange={(event) => {
							setValue(event.target.value);
							if (error) setError(null);
						}}
					/>
					{extension ? <span className={styles.extension}>{extension}</span> : null}
				</div>
				{error ? (
					<p className={styles.error} role="alert">{error}</p>
				) : allowEmpty && props.emptyHint ? (
					<p className={styles.hint}>{props.emptyHint}</p>
				) : null}
				<div className={styles.actions}>
					<button type="button" className={styles.secondary} onClick={onClose}>{t('common.cancel')}</button>
					<button type="submit" className={styles.primary}>{t('common.save')}</button>
				</div>
			</form>
		</div>,
		document.body,
	);
}
