import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowDown, faArrowUp, faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../../../core/i18n';
import styles from './NoteFindBar.module.css';

// The strip under a note's buttons when it was opened from a search result: what was searched for,
// which match you're on, up and down to step through them, and an X that clears the marks. It's
// rendered from the note's first frame (not slid in later), so the note never jumps to make room.

type NoteFindBarProps = {
	query: string;
	/** 0-based. */
	current: number;
	total: number;
	onPrevious: () => void;
	onNext: () => void;
	onClose: () => void;
};

export function NoteFindBar(props: NoteFindBarProps): React.JSX.Element {
	const { t } = useI18n();
	const count = t('editors.findCount').replace('{current}', String(props.current + 1)).replace('{total}', String(props.total));
	return (
		<div className={styles.bar} role="search" aria-label={t('editors.findLabel')}>
			<FontAwesomeIcon icon={faMagnifyingGlass} className={styles.icon} aria-hidden="true" />
			<span className={styles.query} title={props.query}>{props.query}</span>
			<span className={styles.count} aria-live="polite">{count}</span>
			<button type="button" className={styles.button} onClick={props.onPrevious} disabled={props.total < 2} aria-label={t('editors.findPrevious')} title={t('editors.findPrevious')}>
				<FontAwesomeIcon icon={faArrowUp} />
			</button>
			<button type="button" className={styles.button} onClick={props.onNext} disabled={props.total < 2} aria-label={t('editors.findNext')} title={t('editors.findNext')}>
				<FontAwesomeIcon icon={faArrowDown} />
			</button>
			<button type="button" className={styles.button} onClick={props.onClose} aria-label={t('editors.findClose')} title={t('editors.findClose')}>
				<FontAwesomeIcon icon={faXmark} />
			</button>
		</div>
	);
}
