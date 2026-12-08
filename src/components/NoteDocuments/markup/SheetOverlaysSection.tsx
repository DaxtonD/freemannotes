import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowDown,
	faArrowLeft,
	faArrowRight,
	faArrowUp,
	faArrowRotateLeft,
	faArrowRotateRight,
	faCrosshairs,
	faEye,
	faEyeSlash,
	faMinus,
	faPlus,
	faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import {
	MAX_OVERLAYS_PER_SHEET,
	OVERLAY_TINTS,
	nudge,
	overlayOpacity,
	rotate,
	stretch,
	type OverlayView,
	type SheetOverlay,
} from './markupOverlays';
import styles from './MarkupLayers.module.css';

// The overlay controls, at the foot of the markup panel's Layers tab, for the sheet on screen. Lay
// another page of this PDF over it, then line it up: two points picked on the overlay and the two
// places they belong on the sheet, then nudge, stretch and turn by hand. Showing and fading are
// this device's; placement, tint and adding or removing one are shared, so they need edit rights.

type Translate = (key: string) => string;

/** Adjustment steps; Shift makes each ten times bigger. In page units, percent and degrees. */
const NUDGE_UNITS = 1;
const STRETCH_PERCENT = 0.25;
const TURN_DEGREES = 0.1;

type OverlaySource = { pdfPage: number; position: number; name: string };

/** An overlay's name as people know its page: "Page 3", or "Page 3: M-101 Mechanical" with a title. */
export function overlaySourceLabel(t: Translate, sources: ReadonlyArray<OverlaySource>, pdfPage: number): string {
	const entry = sources.find((candidate) => candidate.pdfPage === pdfPage);
	const label = `${t('documents.pageLabel')} ${entry?.position ?? pdfPage}`;
	return entry?.name ? `${label}: ${entry.name}` : label;
}

type SheetOverlaysSectionProps = {
	t: Translate;
	canEdit: boolean;
	/** The sheet on screen: its markup page number, place in reading order and size. */
	sheet: { page: number; position: number; width: number; height: number; pdfPage: number | null } | null;
	/** The PDF's pages that can be laid over it, with the place and name people know them by. */
	sources: ReadonlyArray<OverlaySource>;
	overlays: readonly SheetOverlay[];
	view: OverlayView;
	onSetHidden: (id: string, hidden: boolean) => void;
	onSetOpacity: (id: string, opacity: number) => void;
	onAdd: (sourcePage: number) => void;
	onChange: (overlay: SheetOverlay) => void;
	onRemove: (id: string) => void;
	/** The overlay being lined up, or null. The steps are on the page (OverlayAlignGuide). */
	aligningId: string | null;
	onAlign: (id: string | null) => void;
};

export function SheetOverlaysSection(props: SheetOverlaysSectionProps): React.JSX.Element | null {
	const { t, sheet, overlays } = props;
	const [source, setSource] = React.useState('');
	if (!sheet) return null;
	const sourceLabel = (pdfPage: number): string => overlaySourceLabel(t, props.sources, pdfPage);
	const centre = { x: sheet.width / 2, y: sheet.height / 2 };
	const step = (event: React.MouseEvent): number => (event.shiftKey ? 10 : 1);
	const full = overlays.length >= MAX_OVERLAYS_PER_SHEET;
	const choices = props.sources.filter((candidate) => candidate.pdfPage !== sheet.pdfPage);

	return (
		<section className={styles.controls} aria-label={t('documents.overlaysTitle')}>
			<div className={styles.hint}>
				<strong>{t('documents.overlaysTitle')}</strong> · {t('documents.overlaysHint')}
			</div>
			{props.canEdit && choices.length > 0 ? (
				<div className={styles.controlRow}>
					<select
						className={`${styles.action} ${styles.sourcePick}`}
						value={source}
						aria-label={t('documents.overlayPagePick')}
						disabled={full}
						onChange={(event) => setSource(event.target.value)}
					>
						<option value="">{full ? t('documents.overlayLimit') : t('documents.overlayPagePick')}</option>
						{choices.map((candidate) => (
							<option key={candidate.pdfPage} value={candidate.pdfPage}>{sourceLabel(candidate.pdfPage)}</option>
						))}
					</select>
					<button
						type="button"
						className={styles.action}
						disabled={!source || full}
						onClick={() => {
							props.onAdd(Number(source));
							setSource('');
						}}
					>
						<FontAwesomeIcon icon={faPlus} /> {t('documents.overlayAdd')}
					</button>
				</div>
			) : null}
			{overlays.map((overlay) => {
				const hidden = props.view.hidden.has(overlay.id);
				const opacity = overlayOpacity(props.view, overlay.id);
				const aligning = props.aligningId === overlay.id;
				const change = (patch: Partial<SheetOverlay>): void => props.onChange({ ...overlay, ...patch });
				return (
					<div key={overlay.id} className={`${styles.row}${hidden ? ` ${styles.rowHidden}` : ''}`} data-overlay-row={overlay.id}>
						<div className={styles.rowMain}>
							<span className={styles.dot} style={{ background: overlay.tint ?? '#111827' }} aria-hidden="true" />
							<span className={styles.nameText}>{sourceLabel(overlay.sourcePage)}</span>
							<button
								type="button"
								className={styles.iconButton}
								onClick={() => props.onSetHidden(overlay.id, !hidden)}
								aria-label={t(hidden ? 'documents.overlayShow' : 'documents.overlayHide')}
								title={t(hidden ? 'documents.overlayShow' : 'documents.overlayHide')}
							>
								<FontAwesomeIcon icon={hidden ? faEyeSlash : faEye} />
							</button>
							{props.canEdit ? (
								<button
									type="button"
									className={styles.iconButton}
									onClick={() => props.onRemove(overlay.id)}
									aria-label={t('documents.overlayRemove')}
									title={t('documents.overlayRemove')}
								>
									<FontAwesomeIcon icon={faTrashCan} />
								</button>
							) : null}
						</div>
						<div className={styles.opacityRow}>
							<input
								className={styles.slider}
								type="range"
								min={10}
								max={100}
								value={Math.round(opacity * 100)}
								aria-label={t('documents.overlayOpacity')}
								onChange={(event) => props.onSetOpacity(overlay.id, Number(event.target.value) / 100)}
							/>
							<span className={styles.percent}>{Math.round(opacity * 100)}%</span>
						</div>
						{props.canEdit ? (
							<>
								<div className={styles.swatches} role="radiogroup" aria-label={t('documents.overlayTint')}>
									{[null, ...OVERLAY_TINTS].map((tint) => (
										<button
											key={tint ?? 'none'}
											type="button"
											role="radio"
											aria-checked={overlay.tint === tint}
											className={`${styles.swatch}${overlay.tint === tint ? ` ${styles.swatchActive}` : ''}`}
											style={{ background: tint ?? 'linear-gradient(135deg, #fff 45%, #111827 45%, #111827 55%, #fff 55%)' }}
											aria-label={tint ?? t('documents.overlayNoTint')}
											title={tint ?? t('documents.overlayNoTint')}
											onClick={() => change({ tint })}
										/>
									))}
								</div>
								{aligning ? (
									<div className={styles.controlRow}>
										<span className={styles.hint}>{t('documents.overlayAlignInPanel')}</span>
										<button type="button" className={styles.action} onClick={() => props.onAlign(null)}>
											{t('documents.overlayAlignCancel')}
										</button>
									</div>
								) : (
									<div className={styles.optionButtons}>
										<button type="button" className={styles.optionButton} onClick={() => props.onAlign(overlay.id)}>
											<FontAwesomeIcon icon={faCrosshairs} /> {t('documents.overlayAlign')}
										</button>
									</div>
								)}
								<div className={styles.optionButtons} aria-label={t('documents.overlayNudge')} role="group">
									{([
										[faArrowLeft, -1, 0],
										[faArrowRight, 1, 0],
										[faArrowUp, 0, -1],
										[faArrowDown, 0, 1],
									] as const).map(([icon, dx, dy]) => (
										<button
											key={`${dx},${dy}`}
											type="button"
											className={styles.iconButton}
											title={t('documents.overlayNudge')}
											aria-label={`${t('documents.overlayNudge')} ${dx < 0 ? '←' : dx > 0 ? '→' : dy < 0 ? '↑' : '↓'}`}
											onClick={(event) => change({ matrix: nudge(overlay.matrix, dx * NUDGE_UNITS * step(event), dy * NUDGE_UNITS * step(event)) })}
										>
											<FontAwesomeIcon icon={icon} />
										</button>
									))}
									<button
										type="button"
										className={styles.iconButton}
										title={t('documents.overlayTurn')}
										aria-label={`${t('documents.overlayTurn')} ↺`}
										onClick={(event) => change({ matrix: rotate(overlay.matrix, -TURN_DEGREES * step(event), centre) })}
									>
										<FontAwesomeIcon icon={faArrowRotateLeft} />
									</button>
									<button
										type="button"
										className={styles.iconButton}
										title={t('documents.overlayTurn')}
										aria-label={`${t('documents.overlayTurn')} ↻`}
										onClick={(event) => change({ matrix: rotate(overlay.matrix, TURN_DEGREES * step(event), centre) })}
									>
										<FontAwesomeIcon icon={faArrowRotateRight} />
									</button>
								</div>
								{(['across', 'down'] as const).map((axis) => (
									<div key={axis} className={styles.controlRow}>
										<span className={styles.hint}>{t(axis === 'across' ? 'documents.overlayStretchAcross' : 'documents.overlayStretchDown')}</span>
										{[-1, 1].map((sign) => {
											const factor = 1 + (sign * STRETCH_PERCENT) / 100;
											return (
												<button
													key={sign}
													type="button"
													className={styles.iconButton}
													aria-label={`${t(axis === 'across' ? 'documents.overlayStretchAcross' : 'documents.overlayStretchDown')} ${sign < 0 ? '−' : '+'}`}
													onClick={(event) => {
														const amount = factor ** step(event);
														change({ matrix: stretch(overlay.matrix, axis === 'across' ? amount : 1, axis === 'down' ? amount : 1, centre) });
													}}
												>
													<FontAwesomeIcon icon={sign < 0 ? faMinus : faPlus} />
												</button>
											);
										})}
									</div>
								))}
							</>
						) : null}
					</div>
				);
			})}
		</section>
	);
}
