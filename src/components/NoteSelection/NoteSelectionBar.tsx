import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowRotateLeft,
	faBoxArchive,
	faBoxOpen,
	faTrash,
	faTrashCan,
	faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../../core/i18n';
import type { BatchProgress } from '../../core/noteBatchActions';
import styles from './NoteSelectionBar.module.css';

/** Which buttons the bar offers. Each view has its own: Trash can't archive, the grid can't restore. */
export type NoteSelectionScope = 'notes' | 'archive' | 'trash';

type Props = {
	scope: NoteSelectionScope;
	count: number;
	progress: BatchProgress | null;
	onClose: () => void;
	onSelectAll: () => void;
	onSelectNone: () => void;
	onInvert: () => void;
	onTrash: () => void;
	onArchive: () => void;
	onUnarchive: () => void;
	onRestore: () => void;
	onDeleteForever: () => void;
};

/**
 * The strip along the bottom while you're picking notes: how many, quick picks, and what to do
 * with them. Floats over the grid rather than pushing it, so starting select mode never moves a
 * card out from under the finger that's about to tick it.
 */
export function NoteSelectionBar(props: Props): React.JSX.Element {
	const { t } = useI18n();
	const busy = props.progress !== null;
	const nothing = props.count === 0 || busy;
	const countLabel = busy
		? t('selection.working').replace('{done}', String(props.progress?.done ?? 0)).replace('{total}', String(props.progress?.total ?? 0))
		: t('selection.count').replace('{count}', String(props.count));

	const action = (key: string, label: string, icon: typeof faTrash, run: () => void, danger = false) => (
		<button
			key={key}
			type="button"
			className={`${styles.action}${danger ? ` ${styles.danger}` : ''}`}
			onClick={run}
			disabled={nothing}
		>
			<FontAwesomeIcon icon={icon} aria-hidden="true" />
			<span>{label}</span>
		</button>
	);

	return (
		<div className={styles.bar} role="toolbar" aria-label={t('selection.toolbar')}>
			<div className={styles.row}>
				<button type="button" className={styles.close} onClick={props.onClose} aria-label={t('selection.done')} disabled={busy}>
					<FontAwesomeIcon icon={faXmark} aria-hidden="true" />
				</button>
				<span className={styles.count} aria-live="polite">{countLabel}</span>
				<div className={styles.picks}>
					<button type="button" className={styles.pick} onClick={props.onSelectAll} disabled={busy}>{t('selection.all')}</button>
					<button type="button" className={styles.pick} onClick={props.onSelectNone} disabled={busy}>{t('selection.none')}</button>
					<button type="button" className={styles.pick} onClick={props.onInvert} disabled={busy}>{t('selection.invert')}</button>
				</div>
			</div>
			<div className={styles.actions}>
				{props.scope === 'trash' ? [
					action('restore', t('selection.restore'), faArrowRotateLeft, props.onRestore),
					action('delete', t('selection.deleteForever'), faTrashCan, props.onDeleteForever, true),
				] : [
					props.scope === 'archive'
						? action('unarchive', t('selection.unarchive'), faBoxOpen, props.onUnarchive)
						: action('archive', t('selection.archive'), faBoxArchive, props.onArchive),
					action('trash', t('selection.trash'), faTrash, props.onTrash, true),
				]}
			</div>
		</div>
	);
}
