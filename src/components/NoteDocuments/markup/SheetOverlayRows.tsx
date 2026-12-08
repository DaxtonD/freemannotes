import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCrosshairs, faEllipsisVertical, faEye, faEyeSlash, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { MAX_OVERLAYS_PER_SHEET, OVERLAY_TINTS, overlayOpacity, type OverlayView, type SheetOverlay } from './markupOverlays';
import styles from './MarkupLayers.module.css';

// The sheet's overlays as rows at the bottom of the Layers list, under Base, because that's where
// they're drawn: beneath all the markup, as part of the sheet. They read like the layer rows above
// them (eye, fade, a menu for the rest), and the menu's "Line up and adjust" opens the same setup
// they were added with (OverlaySetupPanel). Under them, the picker that starts a new one.
//
// Unlike markup layers, overlays belong to one sheet, so this group follows the page on screen.

type Translate = (key: string) => string;

export type OverlaySource = { pdfPage: number; position: number; name: string };

/** An overlay's name as people know its page: "Page 3", or "Page 3: M-101 Mechanical" with a title. */
export function overlaySourceLabel(t: Translate, sources: ReadonlyArray<OverlaySource>, pdfPage: number): string {
	const entry = sources.find((candidate) => candidate.pdfPage === pdfPage);
	const label = `${t('documents.pageLabel')} ${entry?.position ?? pdfPage}`;
	return entry?.name ? `${label}: ${entry.name}` : label;
}

/** The swatch for "as printed": half white, half linework. */
export const NO_TINT_SWATCH = 'linear-gradient(135deg, #fff 45%, #111827 45%, #111827 55%, #fff 55%)';

type SheetOverlayRowsProps = {
	t: Translate;
	canEdit: boolean;
	/** The PDF page on screen, which can't be laid over itself; null for an added blank page. */
	sheetPdfPage: number | null;
	sources: ReadonlyArray<OverlaySource>;
	/** This sheet's overlays, as shared. */
	overlays: readonly SheetOverlay[];
	view: OverlayView;
	onSetHidden: (id: string, hidden: boolean) => void;
	onSetOpacity: (id: string, opacity: number) => void;
	/** A page was picked: set a new overlay of it up. */
	onPick: (sourcePage: number) => void;
	onEdit: (id: string) => void;
	onChange: (overlay: SheetOverlay) => void;
	onRemove: (id: string) => void;
};

export function SheetOverlayRows(props: SheetOverlayRowsProps): React.JSX.Element | null {
	const { t, overlays, canEdit } = props;
	const [openId, setOpenId] = React.useState<string | null>(null);
	const choices = props.sources.filter((candidate) => candidate.pdfPage !== props.sheetPdfPage);
	if (!canEdit && overlays.length === 0) return null;
	const full = overlays.length >= MAX_OVERLAYS_PER_SHEET;

	return (
		<section className={styles.group} aria-label={t('documents.overlaysTitle')}>
			<div className={styles.groupHead}>{t('documents.overlaysTitle')}</div>
			{overlays.length === 0 ? <p className={styles.groupHint}>{t('documents.overlaysHint')}</p> : null}
			{overlays.map((overlay) => {
				const name = overlaySourceLabel(t, props.sources, overlay.sourcePage);
				const hidden = props.view.hidden.has(overlay.id);
				const percent = Math.round(overlayOpacity(props.view, overlay.id) * 100);
				const open = openId === overlay.id && canEdit;
				return (
					<div key={overlay.id} className={`${styles.row}${hidden ? ` ${styles.rowHidden}` : ''}`} data-overlay-row={overlay.id}>
						<div className={styles.rowMain}>
							<span className={styles.dot} style={{ background: overlay.tint ?? NO_TINT_SWATCH }} aria-hidden="true" />
							<span className={styles.name}>
								<span className={styles.nameText}>{name}</span>
							</span>
							<button
								type="button"
								className={`${styles.iconButton}${hidden ? ` ${styles.iconButtonOff}` : ''}`}
								onClick={() => props.onSetHidden(overlay.id, !hidden)}
								aria-pressed={hidden}
								aria-label={t(hidden ? 'documents.overlayShow' : 'documents.overlayHide')}
								title={t(hidden ? 'documents.overlayShow' : 'documents.overlayHide')}
							>
								<FontAwesomeIcon icon={hidden ? faEyeSlash : faEye} />
							</button>
							{canEdit ? (
								<button
									type="button"
									className={`${styles.iconButton}${open ? ` ${styles.iconButtonOn}` : ''}`}
									onClick={() => setOpenId((current) => (current === overlay.id ? null : overlay.id))}
									aria-expanded={open}
									aria-label={`${t('documents.overlayOptions')}: ${name}`}
									title={t('documents.overlayOptions')}
								>
									<FontAwesomeIcon icon={faEllipsisVertical} />
								</button>
							) : null}
						</div>
						<div className={styles.opacityRow}>
							<input
								className={styles.slider}
								type="range"
								min={10}
								max={100}
								value={percent}
								aria-label={`${t('documents.overlayOpacity')}: ${name}`}
								onChange={(event) => props.onSetOpacity(overlay.id, Number(event.target.value) / 100)}
							/>
							<span className={styles.percent}>{percent}%</span>
						</div>
						{open ? (
							<div className={styles.options}>
								<TintSwatches t={t} tint={overlay.tint} onChange={(tint) => props.onChange({ ...overlay, tint })} />
								<div className={styles.optionButtons}>
									<button type="button" className={styles.optionButton} onClick={() => props.onEdit(overlay.id)}>
										<FontAwesomeIcon icon={faCrosshairs} />
										<span>{t('documents.overlayEdit')}</span>
									</button>
									<button type="button" className={`${styles.optionButton} ${styles.danger}`} onClick={() => props.onRemove(overlay.id)}>
										<FontAwesomeIcon icon={faTrashCan} />
										<span>{t('documents.overlayRemove')}</span>
									</button>
								</div>
							</div>
						) : null}
					</div>
				);
			})}
			{canEdit && choices.length > 0 ? (
				<div className={styles.pickRow}>
					{/* Picking a page is the whole ask: it goes straight to setup, no second button. */}
					<select
						className={`${styles.action} ${styles.sourcePick}`}
						value=""
						aria-label={t('documents.overlayPagePick')}
						disabled={full}
						onChange={(event) => {
							const page = Number(event.target.value);
							if (page) props.onPick(page);
						}}
					>
						<option value="">{full ? t('documents.overlayLimit') : t('documents.overlayPagePick')}</option>
						{choices.map((candidate) => (
							<option key={candidate.pdfPage} value={candidate.pdfPage}>{overlaySourceLabel(t, props.sources, candidate.pdfPage)}</option>
						))}
					</select>
				</div>
			) : null}
		</section>
	);
}

/** None, then the five tints. Shared with the setup panel. */
export function TintSwatches(props: { t: Translate; tint: string | null; onChange: (tint: string | null) => void }): React.JSX.Element {
	const { t } = props;
	return (
		<div className={styles.swatches} role="radiogroup" aria-label={t('documents.overlayTint')}>
			{[null, ...OVERLAY_TINTS].map((tint) => (
				<button
					key={tint ?? 'none'}
					type="button"
					role="radio"
					aria-checked={props.tint === tint}
					className={`${styles.swatch}${props.tint === tint ? ` ${styles.swatchActive}` : ''}`}
					style={{ background: tint ?? NO_TINT_SWATCH }}
					aria-label={tint ?? t('documents.overlayNoTint')}
					title={tint ?? t('documents.overlayNoTint')}
					onClick={() => props.onChange(tint)}
				/>
			))}
		</div>
	);
}
