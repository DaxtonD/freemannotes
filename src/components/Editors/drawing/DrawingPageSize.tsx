import React from 'react';
import type { Sheet } from '../../NoteDocuments/markup/markupSheets';
import type { Markup } from '../../NoteDocuments/markup/markupTypes';
import {
	drawingFallsOffPage,
	matchPageSize,
	PAGE_SIZES,
	pageOrientation,
	pageSizeDimensions,
	type PageOrientation,
	type PageSizeId,
} from '../../NoteDocuments/markup/pageSizes';
import styles from './DrawingPageSize.module.css';

// The page you're on: its paper size and which way round it is. Sits at the top of the Pages panel
// in Advanced mode. A new page copies the one it's added after, so setting page 1 to Tabloid
// landscape makes that the size of every page added from it.
//
// The drawing stays put from the top-left corner when the page changes size. Going smaller (or
// turning a landscape page portrait) can leave part of it off the page, so that asks first rather
// than quietly hiding someone's work. Undo puts the old size back either way.

type DrawingPageSizeProps = {
	t: (key: string) => string;
	/** The page you're on. */
	sheet: Sheet;
	/** Its place in reading order (1-based), the number on its thumbnail. */
	position: number;
	/** What's drawn on it, to warn before a size would cut some of it off. */
	markups: readonly Markup[];
	onResize: (width: number, height: number) => void;
};

const CUSTOM = 'custom';

/** A size off the list, in inches, the way the listed ones read. */
function customDimensions(width: number, height: number): string {
	const inches = (points: number): string => String(Math.round((points / 72) * 10) / 10);
	return `${inches(width)} × ${inches(height)} in`;
}

export function DrawingPageSize(props: DrawingPageSizeProps): React.JSX.Element {
	const { t, sheet, position, markups, onResize } = props;
	const match = matchPageSize(sheet.width, sheet.height);
	const orientation = pageOrientation(sheet.width, sheet.height);
	/** A size that would leave part of the drawing off the page, waiting for a yes. */
	const [pending, setPending] = React.useState<{ width: number; height: number } | null>(null);

	// The question belongs to the page it was asked about.
	React.useEffect(() => {
		setPending(null);
	}, [sheet.page, sheet.width, sheet.height]);

	const request = (width: number, height: number): void => {
		if (width === sheet.width && height === sheet.height) {
			setPending(null);
			return;
		}
		if (drawingFallsOffPage(markups, width, height)) {
			setPending({ width, height });
			return;
		}
		setPending(null);
		onResize(width, height);
	};

	const chooseSize = (id: PageSizeId): void => {
		const next = pageSizeDimensions(id, orientation);
		if (next) request(next.width, next.height);
	};

	// Turning swaps the sides, which works the same for a size that isn't on the list.
	const chooseOrientation = (next: PageOrientation): void => {
		if (next === orientation) return;
		request(sheet.height, sheet.width);
	};

	const sizeName = (id: PageSizeId): string => {
		const size = PAGE_SIZES.find((entry) => entry.id === id);
		if (!size) return '';
		return size.nameKey ? t(size.nameKey) : size.name;
	};

	return (
		<div className={styles.root} role="group" aria-label={`${t('documents.pageSize')}: ${t('documents.pageLabel')} ${position}`}>
			<div className={styles.heading}>
				<span className={styles.title}>{t('documents.pageSize')}</span>
				<span className={styles.page}>{t('documents.pageLabel')} {position}</span>
			</div>
			<select
				className={styles.select}
				value={match?.id ?? CUSTOM}
				aria-label={t('documents.pageSize')}
				onChange={(event) => {
					if (event.target.value !== CUSTOM) chooseSize(event.target.value as PageSizeId);
				}}
			>
				{match ? null : (
					<option value={CUSTOM} disabled>
						{t('documents.pageSizeCustom')} · {customDimensions(sheet.width, sheet.height)}
					</option>
				)}
				{PAGE_SIZES.map((size) => (
					<option key={size.id} value={size.id}>
						{sizeName(size.id)} · {size.dimensions}
					</option>
				))}
			</select>
			<div className={styles.orientation}>
				{(['landscape', 'portrait'] as const).map((choice) => (
					<button
						key={choice}
						type="button"
						className={styles.orientationButton}
						aria-pressed={orientation === choice}
						onClick={() => chooseOrientation(choice)}
					>
						<span className={`${styles.orientationIcon} ${choice === 'landscape' ? styles.iconLandscape : styles.iconPortrait}`} aria-hidden="true" />
						{t(choice === 'landscape' ? 'documents.pageLandscape' : 'documents.pagePortrait')}
					</button>
				))}
			</div>
			{pending ? (
				<div className={styles.warning} role="alert">
					<span>{t('documents.pageSizeFallsOff')}</span>
					<div className={styles.warningActions}>
						<button
							type="button"
							className={`${styles.warningButton} ${styles.warningConfirm}`}
							onClick={() => {
								const { width, height } = pending;
								setPending(null);
								onResize(width, height);
							}}
						>
							{t('documents.pageSizeResizeAnyway')}
						</button>
						<button type="button" className={styles.warningButton} onClick={() => setPending(null)}>
							{t('documents.pageSizeKeep')}
						</button>
					</div>
				</div>
			) : null}
		</div>
	);
}
