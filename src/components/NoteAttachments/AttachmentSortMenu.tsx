import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowDownWideShort, faCheck } from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../../core/i18n';
import { sortsForKind, type AttachmentKind, type AttachmentSort } from '../../core/attachmentOrder';
import styles from './AttachmentOrder.module.css';

const SORT_LABEL_KEYS: Record<AttachmentSort, string> = {
	newest: 'attachments.sortNewest',
	oldest: 'attachments.sortOldest',
	name: 'attachments.sortName',
	custom: 'attachments.sortCustom',
	note: 'attachments.sortInNote',
};

type Props = {
	kind: AttachmentKind;
	sort: AttachmentSort;
	onChange: (sort: AttachmentSort) => void;
	/** The panel's own icon-button class, so this sits in its toolbar like the view toggle. */
	buttonClassName: string;
	/** Card view can show a custom order but not change it; say where dragging works. */
	showListViewHint: boolean;
};

// Every control in here is a plain <button>. Inside the phone's media sheet the first tap never
// produces a click, and the sheet's delegated touchend clicks the nearest button for us (see
// CLAUDE.md, "Media Sheet: Controls Must Not Depend on click"), so these need nothing extra.
export function AttachmentSortMenu(props: Props): React.JSX.Element {
	const { t } = useI18n();
	const [open, setOpen] = React.useState(false);
	const wrapRef = React.useRef<HTMLDivElement | null>(null);

	React.useEffect(() => {
		if (!open) return;
		const handlePointerDown = (event: PointerEvent): void => {
			if (wrapRef.current && event.target instanceof Node && wrapRef.current.contains(event.target)) return;
			setOpen(false);
		};
		const handleKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') {
				event.stopPropagation();
				setOpen(false);
			}
		};
		document.addEventListener('pointerdown', handlePointerDown, true);
		document.addEventListener('keydown', handleKeyDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
			document.removeEventListener('keydown', handleKeyDown, true);
		};
	}, [open]);

	const currentLabel = t(SORT_LABEL_KEYS[props.sort]);
	return (
		<div className={styles.sortWrap} ref={wrapRef}>
			<button
				type="button"
				className={props.buttonClassName}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-label={`${t('attachments.sortLabel')}: ${currentLabel}`}
				title={`${t('attachments.sortLabel')}: ${currentLabel}`}
				onClick={(event) => {
					event.stopPropagation();
					setOpen((current) => !current);
				}}
			>
				<FontAwesomeIcon icon={faArrowDownWideShort} />
			</button>
			{open ? (
				<div className={styles.sortMenu} role="menu">
					{sortsForKind(props.kind).map((sort) => (
						<button
							key={sort}
							type="button"
							role="menuitemradio"
							aria-checked={sort === props.sort}
							className={`${styles.sortOption}${sort === props.sort ? ` ${styles.sortOptionActive}` : ''}`}
							onClick={(event) => {
								event.stopPropagation();
								props.onChange(sort);
								setOpen(false);
							}}
						>
							<span className={styles.sortCheck} aria-hidden="true">
								{sort === props.sort ? <FontAwesomeIcon icon={faCheck} /> : null}
							</span>
							<span>{t(SORT_LABEL_KEYS[sort])}</span>
						</button>
					))}
					{props.showListViewHint ? <p className={styles.sortHint}>{t('attachments.sortDragHint')}</p> : null}
				</div>
			) : null}
		</div>
	);
}
