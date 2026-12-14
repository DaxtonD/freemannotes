import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowDown,
	faArrowUp,
	faBullseye,
	faChevronDown,
	faChevronUp,
	faEllipsisVertical,
	faEye,
	faEyeSlash,
	faPen,
	faPlus,
	faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import { BASE_LAYER_ID, LAYER_TRADE_SETS, MAX_LAYER_NAME_LENGTH, MIN_LAYER_OPACITY, layerDisplayName, type MarkupLayerDef } from './markupLayers';
import { MARKUP_PEN_COLORS } from './markupTypes';
import { CustomColorSwatch } from './CustomColorSwatch';
import type { MarkupLayersController } from './useMarkupLayers';
import styles from './MarkupLayers.module.css';

// The Layers tab of the markup panel. Top of the list is drawn on top. Everyone can hide, fade and
// solo (that's their own view); editors can also pick the layer they draw on, make layers, add a
// trade's starter set, and rename, recolour, reorder or delete them (that's shared with everyone).

type Translate = (key: string) => string;

const fill = (template: string, values: Record<string, string | number>): string =>
	template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

type RowProps = {
	t: Translate;
	layer: MarkupLayerDef;
	controller: MarkupLayersController;
	canEdit: boolean;
	active: boolean;
	visible: boolean;
	soloed: boolean;
	opacity: number;
	count: number;
	isTop: boolean;
	isBottom: boolean;
	open: boolean;
	/** A layer just made: its name field takes focus so it can be named straight away. */
	focusName: boolean;
	onToggleOpen: () => void;
	onNameFocused: () => void;
};

function LayerRow(props: RowProps): React.JSX.Element {
	const { t, layer, controller, canEdit } = props;
	const name = layerDisplayName(layer, t);
	const percent = Math.round(props.opacity * 100);
	// You can't hide the layer you're drawing on: there'd be nothing to see of what you draw.
	const eyeLocked = canEdit && props.active;
	const [confirming, setConfirming] = React.useState(false);
	const [draftName, setDraftName] = React.useState(layer.name);
	const nameRef = React.useRef<HTMLInputElement | null>(null);
	const { focusName, onNameFocused } = props;

	// Someone else renamed it while the field was open.
	React.useEffect(() => setDraftName(layer.name), [layer.name]);
	React.useEffect(() => {
		if (!props.open) setConfirming(false);
	}, [props.open]);
	React.useEffect(() => {
		if (!props.open || !focusName) return;
		nameRef.current?.focus({ preventScroll: true });
		nameRef.current?.select();
		onNameFocused();
	}, [focusName, onNameFocused, props.open]);

	const commitName = (): void => {
		const trimmed = draftName.trim();
		// An emptied name keeps the old one (base goes back to its default name instead).
		if (!trimmed && layer.id !== BASE_LAYER_ID) {
			setDraftName(layer.name);
			return;
		}
		controller.rename(layer.id, trimmed);
	};

	return (
		<div role="listitem" className={`${styles.row}${canEdit && props.active ? ` ${styles.rowActive}` : ''}${props.visible ? '' : ` ${styles.rowHidden}`}`}>
			<div className={styles.rowMain}>
				<span className={`${styles.dot}${layer.color ? '' : ` ${styles.dotEmpty}`}`} style={layer.color ? { background: layer.color } : undefined} aria-hidden="true" />
				{canEdit ? (
					<button
						type="button"
						className={styles.name}
						onClick={() => controller.activate(layer.id)}
						aria-pressed={props.active}
						title={fill(t(props.active ? 'documents.markupLayerDrawingOn' : 'documents.markupLayerDrawOn'), { name })}
					>
						<span className={styles.nameText}>{name}</span>
						{props.active ? <FontAwesomeIcon icon={faPen} className={styles.activeIcon} /> : null}
					</button>
				) : (
					<span className={styles.name}>
						<span className={styles.nameText}>{name}</span>
					</span>
				)}
				<span className={styles.count}>{props.count}</span>
				<button
					type="button"
					className={`${styles.iconButton}${props.soloed ? ` ${styles.iconButtonOn}` : ` ${styles.iconButtonOff}`}`}
					onClick={() => controller.toggleSolo(layer.id)}
					aria-pressed={props.soloed}
					aria-label={props.soloed ? t('documents.markupLayerUnsolo') : fill(t('documents.markupLayerSolo'), { name })}
					title={props.soloed ? t('documents.markupLayerUnsolo') : fill(t('documents.markupLayerSolo'), { name })}
				>
					<FontAwesomeIcon icon={faBullseye} />
				</button>
				<button
					type="button"
					className={`${styles.iconButton}${props.visible ? '' : ` ${styles.iconButtonOff}`}`}
					onClick={() => controller.toggleHidden(layer.id)}
					disabled={eyeLocked}
					aria-pressed={!props.visible}
					aria-label={eyeLocked ? t('documents.markupLayerActiveAlwaysShown') : fill(t(props.visible ? 'documents.markupLayerHide' : 'documents.markupLayerShow'), { name })}
					title={eyeLocked ? t('documents.markupLayerActiveAlwaysShown') : fill(t(props.visible ? 'documents.markupLayerHide' : 'documents.markupLayerShow'), { name })}
				>
					<FontAwesomeIcon icon={props.visible ? faEye : faEyeSlash} />
				</button>
				{canEdit ? (
					<button
						type="button"
						className={`${styles.iconButton}${props.open ? ` ${styles.iconButtonOn}` : ''}`}
						onClick={props.onToggleOpen}
						aria-expanded={props.open}
						aria-label={fill(t('documents.markupLayerOptions'), { name })}
						title={fill(t('documents.markupLayerOptions'), { name })}
					>
						<FontAwesomeIcon icon={faEllipsisVertical} />
					</button>
				) : null}
			</div>
			<div className={styles.opacityRow}>
				<input
					type="range"
					className={styles.slider}
					min={Math.round(MIN_LAYER_OPACITY * 100)}
					max={100}
					step={5}
					value={percent}
					onChange={(event) => controller.setOpacity(layer.id, Number(event.target.value) / 100)}
					aria-label={fill(t('documents.markupLayerOpacity'), { name })}
				/>
				<span className={styles.percent}>{`${percent}%`}</span>
			</div>
			{props.open && canEdit ? (
				<div className={styles.options}>
					<input
						ref={nameRef}
						className={styles.rename}
						value={draftName}
						maxLength={MAX_LAYER_NAME_LENGTH}
						placeholder={layer.id === BASE_LAYER_ID ? t('documents.markupLayerBase') : t('documents.markupLayerNamePlaceholder')}
						aria-label={t('documents.markupLayerRename')}
						autoComplete="off"
						enterKeyHint="done"
						onChange={(event) => setDraftName(event.target.value)}
						onBlur={commitName}
						onKeyDown={(event) => {
							if (event.key === 'Enter') {
								event.preventDefault();
								event.currentTarget.blur();
							} else if (event.key === 'Escape') {
								// Stopped here so Escape puts the name back instead of closing the viewer.
								event.preventDefault();
								event.stopPropagation();
								setDraftName(layer.name);
								window.setTimeout(() => nameRef.current?.blur(), 0);
							}
						}}
					/>
					<div className={styles.swatches} role="radiogroup" aria-label={t('documents.markupLayerColor')}>
						{MARKUP_PEN_COLORS.map((color, index) => (
							<button
								key={color}
								type="button"
								role="radio"
								aria-checked={layer.color === color}
								className={`${styles.swatch}${layer.color === color ? ` ${styles.swatchActive}` : ''}`}
								style={{ background: color }}
								onClick={() => controller.recolor(layer.id, color)}
								aria-label={`${t('documents.markupLayerColor')} ${index + 1}`}
								title={`${t('documents.markupLayerColor')} ${index + 1}`}
							/>
						))}
						{/* Any colour at all: some trades have their own, bright yellow for lighting and so on. */}
						<CustomColorSwatch
							t={t}
							slot="layer"
							value={layer.color}
							palette={MARKUP_PEN_COLORS}
							onPick={(color) => controller.recolor(layer.id, color)}
							className={styles.swatch}
							activeClassName={styles.swatchActive}
						/>
					</div>
					<div className={styles.optionButtons}>
						<button type="button" className={styles.optionButton} disabled={props.isTop} onClick={() => controller.move(layer.id, 'up')}>
							<FontAwesomeIcon icon={faArrowUp} />
							<span>{t('documents.markupLayerMoveUp')}</span>
						</button>
						<button type="button" className={styles.optionButton} disabled={props.isBottom} onClick={() => controller.move(layer.id, 'down')}>
							<FontAwesomeIcon icon={faArrowDown} />
							<span>{t('documents.markupLayerMoveDown')}</span>
						</button>
						{layer.id !== BASE_LAYER_ID && !confirming ? (
							<button type="button" className={`${styles.optionButton} ${styles.danger}`} onClick={() => setConfirming(true)}>
								<FontAwesomeIcon icon={faTrashCan} />
								<span>{t('documents.markupLayerDelete')}</span>
							</button>
						) : null}
					</div>
					{confirming ? (
						<div className={styles.confirm} role="alertdialog" aria-label={t('documents.markupLayerDelete')}>
							<p>
								{props.count > 0
									? fill(t('documents.markupLayerDeleteConfirm'), { name, n: props.count })
									: fill(t('documents.markupLayerDeleteConfirmEmpty'), { name })}
							</p>
							<div className={styles.optionButtons}>
								<button type="button" className={styles.optionButton} onClick={() => setConfirming(false)}>
									{t('common.cancel')}
								</button>
								<button type="button" className={`${styles.optionButton} ${styles.dangerSolid}`} onClick={() => controller.remove(layer.id)}>
									<FontAwesomeIcon icon={faTrashCan} />
									<span>{t('documents.markupLayerDelete')}</span>
								</button>
							</div>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}

export function MarkupLayersTab(props: {
	t: Translate;
	canEdit: boolean;
	layers: MarkupLayersController;
	/** Under the layers, scrolling with them: the sheet's overlays (SheetOverlayRows), drawn beneath all of it. */
	after?: React.ReactNode;
	/** "Add a trade set" (false: a drawing, which has no trades to set up). Default true. */
	tradeSets?: boolean;
}): React.JSX.Element {
	const { t, canEdit, layers: controller } = props;
	const offerTradeSets = props.tradeSets !== false;
	const { view } = controller;
	const [openId, setOpenId] = React.useState<string | null>(null);
	const [focusNameId, setFocusNameId] = React.useState<string | null>(null);
	const [tradesOpen, setTradesOpen] = React.useState(false);
	// Top of the list is drawn on top, the way every layer list reads.
	const topFirst = React.useMemo(() => controller.layers.slice().reverse(), [controller.layers]);
	const clearFocusName = React.useCallback((): void => setFocusNameId(null), []);

	const createLayer = (): void => {
		const id = controller.create();
		if (!id) return;
		setTradesOpen(false);
		setOpenId(id);
		setFocusNameId(id);
	};

	return (
		<div className={styles.body}>
			{canEdit ? (
				<div className={styles.controls}>
					<div className={styles.controlRow}>
						<button type="button" className={styles.action} onClick={createLayer}>
							<FontAwesomeIcon icon={faPlus} />
							<span>{t('documents.markupLayerNew')}</span>
						</button>
						{offerTradeSets ? (
							<button
								type="button"
								className={`${styles.action}${tradesOpen ? ` ${styles.actionActive}` : ''}`}
								onClick={() => setTradesOpen((open) => !open)}
								aria-expanded={tradesOpen}
							>
								<span>{t('documents.markupLayerAddTrade')}</span>
								<FontAwesomeIcon icon={tradesOpen ? faChevronUp : faChevronDown} />
							</button>
						) : null}
					</div>
					{offerTradeSets && tradesOpen ? (
						<div>
							<p className={styles.hint}>{t('documents.markupLayerTradeHint')}</p>
							<div className={styles.tradeList}>
								{LAYER_TRADE_SETS.map((set) => {
									const complete = controller.tradeSetComplete(set.trade);
									return (
										<button
											key={set.trade}
											type="button"
											className={styles.trade}
											disabled={complete}
											onClick={() => {
												controller.addTradeSet(set.trade);
												setTradesOpen(false);
											}}
										>
											<span className={styles.tradeDots} aria-hidden="true">
												{set.layers.map((preset) => <span key={preset.key} style={{ background: preset.color }} />)}
											</span>
											<span>{t(set.labelKey)}</span>
											{complete ? <span className={styles.tradeDone}>{t('documents.markupLayerTradeAdded')}</span> : null}
										</button>
									);
								})}
							</div>
						</div>
					) : null}
				</div>
			) : null}
			<div className={styles.list}>
				<div role="list" aria-label={t('documents.markupTabLayers')}>
					{topFirst.map((layer, index) => (
						<LayerRow
							key={layer.id}
							t={t}
							layer={layer}
							controller={controller}
							canEdit={canEdit}
							active={view.active === layer.id}
							visible={view.visible.has(layer.id)}
							soloed={view.solo === layer.id}
							opacity={view.opacity.get(layer.id) ?? 1}
							count={controller.counts.get(layer.id) ?? 0}
							isTop={index === 0}
							isBottom={index === topFirst.length - 1}
							open={openId === layer.id}
							focusName={focusNameId === layer.id}
							onToggleOpen={() => setOpenId((current) => (current === layer.id ? null : layer.id))}
							onNameFocused={clearFocusName}
						/>
					))}
				</div>
				{props.after}
			</div>
			<p className={styles.footer}>{t('documents.markupLayerPersonalHint')}</p>
		</div>
	);
}
