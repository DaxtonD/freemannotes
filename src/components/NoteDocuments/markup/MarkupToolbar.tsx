import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faCheck,
	faCopy,
	faHand,
	faLayerGroup,
	faObjectGroup,
	faPaste,
	faRotate,
	faRotateLeft,
	faRotateRight,
	faScissors,
	faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import type { CloudShape } from './markupPrefs';
import {
	MARKUP_FILL_COLORS,
	MARKUP_HIGHLIGHTER_COLORS,
	MARKUP_HIGHLIGHTER_WIDTHS,
	MARKUP_PEN_COLORS,
	MARKUP_PEN_WIDTHS,
	MARKUP_TEXT_SIZES,
	type LineStyle,
	type MarkupTool,
	type ShapeKind,
	type StampPreset,
} from './markupTypes';
import { HIGHLIGHTER_DOTS, LINE_STYLE_CHOICES, LineStyleIcon, PEN_DOTS, ShapeIcon, StackIcon, TEXT_GLYPHS, TOOLS, toolEntry, type ToolEntry } from './markupToolbarParts';
import { LayerChip, selectionContext, toolContext } from './markupToolbarContext';
import { MarkupSymbolLibrary } from './MarkupSymbolLibrary';
import { MarkupLayerMenu } from './MarkupLayerMenu';
import type { MarkupLayerEntry } from './useMarkupLayers';
import hiddenStyles from './HiddenLayers.module.css';
import { CustomColorSwatch } from './CustomColorSwatch';
import styles from './Markup.module.css';

// Phones: related tools share one button, and the choices inside the group show in the options
// row above it, so the main row fits a phone's width instead of scrolling.
const TOOL_GROUPS: ReadonlyArray<{ id: string; tools: readonly MarkupTool[] }> = [
	{ id: 'select', tools: ['select'] },
	{ id: 'draw', tools: ['pen', 'highlighter', 'eraser'] },
	{ id: 'shapes', tools: ['line', 'arrow', 'rect', 'ellipse', 'shape', 'cloud', 'move'] },
	{ id: 'bucket', tools: ['bucket'] },
	{ id: 'measure', tools: ['length', 'path', 'area', 'count'] },
	{ id: 'notes', tools: ['text', 'callout', 'comment'] },
	{ id: 'stamp', tools: ['stamp'] },
	{ id: 'symbol', tools: ['symbol', 'wire'] },
];

/** Tools only a drawing offers (it passes its own `tools`): a fill bucket on someone's print is no use. */
const DRAWING_ONLY_TOOLS: ReadonlySet<MarkupTool> = new Set<MarkupTool>(['bucket']);
const DEFAULT_TOOLS: readonly MarkupTool[] = TOOLS.map((entry) => entry.tool).filter((tool) => !DRAWING_ONLY_TOOLS.has(tool));

/** What the colour and size controls show and change: a tool's defaults, or the selected markup. */
export type MarkupStyleControls = {
	/** 'colors' (stamps, symbols): colour only, they're resized with their handles.
	 *  'bucket': the Fill row alone, no ink colour or size. */
	family: 'pen' | 'highlighter' | 'text' | 'colors' | 'bucket';
	color: string;
	/** Stroke width, or font size for text. */
	size: number;
	/** Rectangles and ellipses: their fill (null: none). Left out, there's no Fill row. */
	fill?: string | null;
	/** Pen, lines, arrows, boxes: their line style (null: solid). Left out, there's no line-style row. */
	dash?: LineStyle | null;
	/** Rectangles: rounded corners. Left out, there's no Rounded corners button. */
	rounded?: boolean;
	/** Schematic symbols: their label (empty: none). Left out, there's no Label field. */
	label?: string;
	/** Rails: each rail's label and the transformer across the top. Left out, none of that shows. */
	rails?: { left: string; right: string; transformer: boolean };
};

/** A change from the colour, fill, size or line-style controls. fill: null takes the fill away; dash: null is solid. */
export type MarkupStylePatch = {
	color?: string;
	size?: number;
	fill?: string | null;
	dash?: LineStyle | null;
	rounded?: boolean;
	label?: string;
	railsLeft?: string;
	railsRight?: string;
	railsTransformer?: boolean;
};

/** Measuring tools' extras in the options row: the page's scale, and a path or area in progress. */
export type MarkupMeasureControls = {
	scaleLabel: string;
	hasScale: boolean;
	scaleOpen: boolean;
	onToggleScale: () => void;
	polyPoints: number;
	onFinishPoly: () => void;
	onUndoPolyPoint: () => void;
};

export type MarkupToolbarProps = {
	placement: 'top' | 'bottom';
	tool: MarkupTool;
	styleControls: MarkupStyleControls | null;
	cloudShape: CloudShape;
	stampPreset: StampPreset;
	symbolId: string;
	recentSymbols: readonly string[];
	/** Which way round the next symbol goes down; the bar's symbols are drawn turned to match. */
	symbolRotation: number;
	/** Turns the next symbol 90° (Space does the same on a keyboard). Null for strut, which is dragged. */
	onRotateSymbol: (() => void) | null;
	hasSelection: boolean;
	/** A symbol is selected: offer the quarter-turn button. */
	canRotate: boolean;
	canUndo: boolean;
	canRedo: boolean;
	isCoarsePointer: boolean;
	t: (key: string) => string;
	onToolChange: (tool: MarkupTool) => void;
	/**
	 * Drawings on a phone: the Hand, which only moves the page. While it's on, no tool is pressed and
	 * a one-finger drag pans instead of selecting or drawing. Left out (desktop, PDF markup): no Hand.
	 */
	hand?: { active: boolean; onSelect: () => void };
	onStyleChange: (patch: MarkupStylePatch) => void;
	onCloudShapeChange: (shape: CloudShape) => void;
	/**
	 * The Shapes tool's choices and, for a polygon or polyline being placed, its points so far with
	 * Remove last point and Finish. Left out, the tool has no choices row.
	 */
	/** Selected rails: number every wire on their page afresh, in reading order (wireNumbers.ts). */
	onRenumberWires?: () => void;
	/** The Wire tool's route for new wires: square (one bend) or straight. */
	wires?: {
		straight: boolean;
		onStraightChange: (straight: boolean) => void;
		/** Puts a pair of ladder rails in the clear part of the page in view (rails.ts). */
		onAddRails?: () => void;
	};
	shapes?: {
		kind: ShapeKind;
		onKindChange: (kind: ShapeKind) => void;
		polyPoints: number;
		onFinishPoly: () => void;
		onUndoPolyPoint: () => void;
	};
	onStampPresetChange: (preset: StampPreset) => void;
	onSymbolChange: (id: string) => void;
	onRotateSelection: () => void;
	measure: MarkupMeasureControls | null;
	/** A floating panel shown next to the bar (the scale settings). */
	panel?: React.ReactNode;
	onDeleteSelection: () => void;
	/** Bring to front / Send to back for the selection. Left out, the two buttons don't show. */
	onRestack?: (direction: 'front' | 'back') => void;
	/** Touch only: blank-page drags marquee instead of scrolling while this is on. */
	marqueeEnabled: boolean;
	onMarqueeEnabledChange: (enabled: boolean) => void;
	/** Something is on the markup clipboard, so Paste is worth offering. */
	canPaste: boolean;
	/** The selection holds something that can be cut or copied (a lone comment pin can't). */
	canCopy: boolean;
	onCut: () => void;
	onCopy: () => void;
	onPaste: () => void;
	onUndo: () => void;
	onRedo: () => void;
	/** Leaves markup mode. Left out where the bar is always up (the drawing editor): no Done button. */
	onDone?: () => void;
	/** Only these tools, in the bar's usual order (the drawing editor). Left out: every tool but the drawings-only ones. */
	tools?: readonly MarkupTool[];
	/** Undo and redo live somewhere else on screen (the drawing editor floats them over the page). */
	hideUndoRedo?: boolean;
	/**
	 * Layers: a chip naming the layer being drawn on, which opens the Layers tab (shown even when Base
	 * is the only layer, so the tab is always one tap away), and "Move to layer" for a selection once
	 * there is another layer to move it to. Null hides both.
	 */
	layers: {
		/** Top first. */
		entries: readonly MarkupLayerEntry[];
		activeId: string;
		onOpen: () => void;
		onMoveSelection: (layerId: string) => void;
		/** Layers this device has off the page. Shown on the chip, with an eye-slash, whenever any are. */
		hiddenCount?: number;
		/**
		 * Changes each time a collaborator's work lands on a layer you've hidden (useHiddenLayerNotices):
		 * the chip pulses, or, scrolled out of sight in its row, that row's edge on the chip's side does.
		 */
		pulse?: number;
	} | null;
};

/** Where the layer chip's pulse plays: on the chip, or on the options row's edge when the chip is scrolled off it. */
type LayerPulse = { key: number; edge: { side: 'left' | 'right'; top: number; height: number } | null };

export function MarkupToolbar(props: MarkupToolbarProps): React.JSX.Element {
	const { tool, styleControls, t, isCoarsePointer } = props;
	const family = styleControls?.family ?? 'pen';
	const colors = family === 'highlighter' ? MARKUP_HIGHLIGHTER_COLORS : MARKUP_PEN_COLORS;
	const sizes: readonly number[] = family === 'highlighter' ? MARKUP_HIGHLIGHTER_WIDTHS : family === 'text' ? MARKUP_TEXT_SIZES : family === 'colors' || family === 'bucket' ? [] : MARKUP_PEN_WIDTHS;
	const sizeLabelKey = family === 'text' ? 'documents.markupTextSize' : 'documents.markupWidth';
	const label = (key: string, shortcut: string): string => (isCoarsePointer ? t(key) : `${t(key)} (${shortcut})`);
	// The last tool used in each group, so tapping the group button comes back to it.
	const lastInGroupRef = React.useRef<Record<string, MarkupTool>>({});
	// Calibrating is part of measuring: its group is the measure group, showing Length.
	const groupTool: MarkupTool = tool === 'calibrate' ? 'length' : tool;
	// Left out, it's every tool but the drawings-only ones (the PDF viewer passes none).
	const offered = props.tools ?? DEFAULT_TOOLS;
	const shownTools = React.useMemo(() => TOOLS.filter((entry) => offered.includes(entry.tool)), [offered]);
	const shownGroups = React.useMemo(() => TOOL_GROUPS
		.map((group) => ({ ...group, tools: group.tools.filter((entry) => offered.includes(entry)) }))
		.filter((group) => group.tools.length > 0), [offered]);
	const activeGroup = shownGroups.find((group) => group.tools.includes(groupTool)) ?? shownGroups[0];
	lastInGroupRef.current[activeGroup.id] = groupTool;
	const [libraryOpen, setLibraryOpen] = React.useState(false);
	React.useEffect(() => {
		if (tool !== 'symbol') setLibraryOpen(false);
	}, [tool]);
	const closeLibrary = React.useCallback((): void => setLibraryOpen(false), []);
	const [layerMenuOpen, setLayerMenuOpen] = React.useState(false);
	const closeLayerMenu = React.useCallback((): void => setLayerMenuOpen(false), []);
	const canMoveToLayer = (props.layers?.entries.length ?? 0) > 1 && props.hasSelection && props.canCopy;
	React.useEffect(() => {
		if (!canMoveToLayer) setLayerMenuOpen(false);
	}, [canMoveToLayer]);
	const chipRef = React.useRef<HTMLButtonElement | null>(null);
	const optionsRowRef = React.useRef<HTMLDivElement | null>(null);
	const stackRef = React.useRef<HTMLDivElement | null>(null);
	const [layerPulse, setLayerPulse] = React.useState<LayerPulse | null>(null);
	const pulse = props.layers?.pulse ?? 0;
	// A phone's options row scrolls sideways, so the chip (first in it) can be off the left edge when
	// the notice arrives. A ring round something you can't see helps nobody: pulse the edge it's past.
	React.useLayoutEffect(() => {
		if (!pulse) return;
		const chip = chipRef.current;
		const row = optionsRowRef.current;
		const stack = stackRef.current;
		if (!chip || !row || !stack) {
			setLayerPulse(null);
			return;
		}
		const chipBox = chip.getBoundingClientRect();
		const rowBox = row.getBoundingClientRect();
		const middle = (chipBox.left + chipBox.right) / 2;
		if (middle >= rowBox.left && middle <= rowBox.right) {
			setLayerPulse({ key: pulse, edge: null });
			return;
		}
		const stackBox = stack.getBoundingClientRect();
		setLayerPulse({ key: pulse, edge: { side: middle < rowBox.left ? 'left' : 'right', top: rowBox.top - stackBox.top, height: rowBox.height } });
	}, [pulse]);

	const toolButton = (entry: ToolEntry, active: boolean): React.JSX.Element => (
		<button
			key={entry.tool}
			type="button"
			className={`${styles.tool}${active && !props.hand?.active ? ` ${styles.toolActive}` : ''}`}
			onClick={() => props.onToolChange(entry.tool)}
			aria-pressed={active && !props.hand?.active}
			aria-label={t(entry.labelKey)}
			title={label(entry.labelKey, entry.shortcut)}
		>
			{entry.icon}
		</button>
	);

	const options: React.ReactNode[] = [];
	const addDivider = (): void => {
		if (options.length > 0) options.push(<span key={`divider-${options.length}`} className={styles.divider} aria-hidden="true" />);
	};
	// First thing in the options row, so whatever tool is out you can see which layer it draws on.
	if (props.layers) {
		const chipPulse = layerPulse && !layerPulse.edge ? layerPulse.key : 0;
		options.push(<LayerChip key="layer" chipRef={chipRef} layers={props.layers} pulse={chipPulse} compact={isCoarsePointer} t={t} />);
	}
	if (isCoarsePointer && activeGroup.tools.length > 1) {
		options.push(<div key="subtools" className={styles.group}>{activeGroup.tools.map((entry) => toolButton(toolEntry(entry), entry === groupTool))}</div>);
	}
	for (const node of toolContext(props, { libraryOpen, onLibraryOpenChange: setLibraryOpen })) {
		addDivider();
		options.push(node);
	}
	if (styleControls) {
		// The bucket pours a fill and has no ink, so it skips straight to the Fill row.
		if (family !== 'bucket') addDivider();
		if (family !== 'bucket') options.push(
			<div key="colors" className={styles.group} role="radiogroup" aria-label={t('documents.markupColor')}>
				{colors.map((color, index) => (
					<button
						key={color}
						type="button"
						role="radio"
						aria-checked={styleControls.color === color}
						className={`${styles.swatch}${styleControls.color === color ? ` ${styles.swatchActive}` : ''}`}
						style={{ background: color }}
						onClick={() => props.onStyleChange({ color })}
						aria-label={`${t('documents.markupColor')} ${index + 1}`}
						title={`${t('documents.markupColor')} ${index + 1}`}
					/>
				))}
				<CustomColorSwatch
					t={t}
					slot={family === 'highlighter' ? 'highlighter' : 'pen'}
					value={styleControls.color}
					palette={colors}
					onPick={(color) => props.onStyleChange({ color })}
					className={styles.swatch}
					activeClassName={styles.swatchActive}
				/>
			</div>,
		);
		const fill = styleControls.fill;
		if (fill !== undefined) {
			addDivider();
			options.push(
				<div key="fill" className={styles.group} role="radiogroup" aria-label={t('documents.markupFill')}>
					{isCoarsePointer ? null : <span className={styles.optionLabel} aria-hidden="true">{t('documents.markupFill')}</span>}
					<button
						type="button"
						role="radio"
						aria-checked={fill === null}
						className={`${styles.swatch} ${styles.swatchNone}${fill === null ? ` ${styles.swatchActive}` : ''}`}
						onClick={() => props.onStyleChange({ fill: null })}
						aria-label={t('documents.markupNoFill')}
						title={t('documents.markupNoFill')}
					/>
					{MARKUP_FILL_COLORS.map((color, index) => (
						<button
							key={color}
							type="button"
							role="radio"
							aria-checked={fill === color}
							className={`${styles.swatch}${fill === color ? ` ${styles.swatchActive}` : ''}`}
							style={{ background: color }}
							onClick={() => props.onStyleChange({ fill: color })}
							aria-label={`${t('documents.markupFill')} ${index + 1}`}
							title={`${t('documents.markupFill')} ${index + 1}`}
						/>
					))}
					<CustomColorSwatch
						t={t}
						slot="fill"
						value={fill ?? ''}
						palette={MARKUP_FILL_COLORS}
						onPick={(color) => props.onStyleChange({ fill: color })}
						className={styles.swatch}
						activeClassName={styles.swatchActive}
					/>
				</div>,
			);
		}
		if (sizes.length > 0) {
			addDivider();
			options.push(
				<div key="sizes" className={styles.group} role="radiogroup" aria-label={t(sizeLabelKey)}>
					{sizes.map((size, index) => (
						<button
							key={size}
							type="button"
							role="radio"
							aria-checked={styleControls.size === size}
							className={`${styles.tool}${styleControls.size === size ? ` ${styles.toolActive}` : ''}`}
							onClick={() => props.onStyleChange({ size })}
							aria-label={`${t(sizeLabelKey)} ${index + 1}`}
							title={`${t(sizeLabelKey)} ${index + 1}`}
						>
							{family === 'text' ? (
								// The bar's own text colour, not the ink's: a size choice is about size (the swatches
								// show the colour), and a drawing's near-black pen made these vanish on a dark theme.
								<span className={styles.sizeGlyph} style={{ fontSize: TEXT_GLYPHS[index] }}>A</span>
							) : (
								<span
									className={styles.widthDot}
									style={{
										width: (family === 'highlighter' ? HIGHLIGHTER_DOTS : PEN_DOTS)[index],
										height: (family === 'highlighter' ? HIGHLIGHTER_DOTS : PEN_DOTS)[index],
										opacity: family === 'highlighter' ? 0.7 : 1,
									}}
								/>
							)}
						</button>
					))}
				</div>,
			);
		}
		const dash = styleControls.dash;
		if (dash !== undefined) {
			addDivider();
			options.push(
				<div key="line-style" className={styles.group} role="radiogroup" aria-label={t('documents.markupLineStyle')}>
					{LINE_STYLE_CHOICES.map((choice) => (
						<button
							key={choice.dash ?? 'solid'}
							type="button"
							role="radio"
							aria-checked={dash === choice.dash}
							className={`${styles.tool}${dash === choice.dash ? ` ${styles.toolActive}` : ''}`}
							onClick={() => props.onStyleChange({ dash: choice.dash })}
							aria-label={t(choice.labelKey)}
							title={t(choice.labelKey)}
						>
							<LineStyleIcon dash={choice.dash} />
						</button>
					))}
				</div>,
			);
		}
		const rounded = styleControls.rounded;
		if (rounded !== undefined) {
			options.push(
				<div key="rounded" className={styles.group}>
					<button
						type="button"
						aria-pressed={rounded}
						className={`${styles.tool}${rounded ? ` ${styles.toolActive}` : ''}`}
						onClick={() => props.onStyleChange({ rounded: !rounded })}
						aria-label={t('documents.markupRoundedCorners')}
						title={t('documents.markupRoundedCorners')}
					>
						<ShapeIcon kind="roundedRect" />
					</button>
				</div>,
			);
		}
	}
	for (const node of selectionContext(props)) {
		addDivider();
		options.push(node);
	}

	const bottom = props.placement === 'bottom';
	const optionsRow = options.length > 0 ? (
		<div ref={optionsRowRef} className={`${styles.bar} ${styles.barOptions}${bottom ? ` ${styles.barBottom}` : ''}`}>{options}</div>
	) : null;
	const mainRow = (
		<div className={`${styles.bar}${bottom ? ` ${styles.barBottom}` : ''}`}>
			<div className={styles.group}>
				{props.hand ? (
					<button
						type="button"
						className={`${styles.tool}${props.hand.active ? ` ${styles.toolActive}` : ''}`}
						aria-pressed={props.hand.active}
						onClick={props.hand.onSelect}
						aria-label={t('documents.markupHand')}
						title={t('documents.markupHand')}
					>
						<FontAwesomeIcon icon={faHand} />
					</button>
				) : null}
				{isCoarsePointer
					? shownGroups.map((group) => {
						const shown = group.tools.includes(tool) ? tool : lastInGroupRef.current[group.id] ?? group.tools[0];
						const entry = toolEntry(shown);
						return <React.Fragment key={group.id}>{toolButton(entry, group.id === activeGroup.id)}</React.Fragment>;
					})
					: shownTools.map((entry) => toolButton(entry, entry.tool === groupTool))}
			</div>
			{tool === 'select' && isCoarsePointer ? (
				<>
					<span className={styles.divider} aria-hidden="true" />
					<button
						type="button"
						className={`${styles.tool}${props.marqueeEnabled ? ` ${styles.toolActive}` : ''}`}
						onClick={() => props.onMarqueeEnabledChange(!props.marqueeEnabled)}
						aria-pressed={props.marqueeEnabled}
						aria-label={t('documents.markupMarquee')}
						title={t('documents.markupMarquee')}
					>
						<FontAwesomeIcon icon={faObjectGroup} />
					</button>
				</>
			) : null}
			{props.hasSelection ? (
				<>
					<span className={styles.divider} aria-hidden="true" />
					{props.canCopy ? (
						<>
							<button type="button" className={styles.tool} onClick={props.onCut} aria-label={t('documents.markupCut')} title={label('documents.markupCut', 'Ctrl+X')}>
								<FontAwesomeIcon icon={faScissors} />
							</button>
							<button type="button" className={styles.tool} onClick={props.onCopy} aria-label={t('documents.markupCopy')} title={label('documents.markupCopy', 'Ctrl+C')}>
								<FontAwesomeIcon icon={faCopy} />
							</button>
						</>
					) : null}
					{props.canCopy && props.onRestack ? (
						<>
							<button type="button" className={styles.tool} onClick={() => props.onRestack?.('front')} aria-label={t('documents.markupBringToFront')} title={label('documents.markupBringToFront', 'Ctrl+Shift+]')}>
								<StackIcon front />
							</button>
							<button type="button" className={styles.tool} onClick={() => props.onRestack?.('back')} aria-label={t('documents.markupSendToBack')} title={label('documents.markupSendToBack', 'Ctrl+Shift+[')}>
								<StackIcon front={false} />
							</button>
						</>
					) : null}
					{canMoveToLayer ? (
						<button
							type="button"
							data-layer-menu-toggle="true"
							className={`${styles.tool}${layerMenuOpen ? ` ${styles.toolActive}` : ''}`}
							onClick={() => setLayerMenuOpen((open) => !open)}
							aria-expanded={layerMenuOpen}
							aria-label={t('documents.markupMoveToLayer')}
							title={t('documents.markupMoveToLayer')}
						>
							<FontAwesomeIcon icon={faLayerGroup} />
						</button>
					) : null}
					<button type="button" className={styles.tool} onClick={props.onDeleteSelection} aria-label={t('documents.markupDelete')} title={label('documents.markupDelete', 'Del')}>
						<FontAwesomeIcon icon={faTrashCan} />
					</button>
				</>
			) : null}
			{tool === 'select' && props.canPaste ? (
				<button type="button" className={styles.tool} onClick={props.onPaste} aria-label={t('documents.markupPaste')} title={label('documents.markupPaste', 'Ctrl+V')}>
					<FontAwesomeIcon icon={faPaste} />
				</button>
			) : null}
			{props.canRotate ? (
				<button type="button" className={styles.tool} onClick={props.onRotateSelection} aria-label={t('documents.markupRotate')} title={t('documents.markupRotate')}>
					<FontAwesomeIcon icon={faRotate} />
				</button>
			) : null}
			{!props.hideUndoRedo ? (
				<>
					<span className={styles.divider} aria-hidden="true" />
					<div className={styles.group}>
						<button type="button" className={styles.tool} onClick={props.onUndo} disabled={!props.canUndo} aria-label={t('documents.markupUndo')} title={label('documents.markupUndo', 'Ctrl+Z')}>
							<FontAwesomeIcon icon={faRotateLeft} />
						</button>
						<button type="button" className={styles.tool} onClick={props.onRedo} disabled={!props.canRedo} aria-label={t('documents.markupRedo')} title={label('documents.markupRedo', 'Ctrl+Y')}>
							<FontAwesomeIcon icon={faRotateRight} />
						</button>
					</div>
				</>
			) : null}
			{props.onDone ? (
				<button type="button" className={styles.done} onClick={props.onDone} aria-label={t('documents.markupDone')}>
					<FontAwesomeIcon icon={faCheck} />
					{!isCoarsePointer ? <span>{t('documents.markupDone')}</span> : null}
				</button>
			) : null}
		</div>
	);

	return (
		<div
			ref={stackRef}
			className={styles.barStack}
			role="toolbar"
			aria-label={t('documents.markupTools')}
			// Desktop: clicking a colour while typing a text note shouldn't pull focus out of the note.
			onMouseDown={(event) => event.preventDefault()}
		>
			{bottom ? optionsRow : mainRow}
			{bottom ? mainRow : optionsRow}
			{layerPulse?.edge ? (
				<span
					key={layerPulse.key}
					className={`${hiddenStyles.edgePulse} ${layerPulse.edge.side === 'left' ? hiddenStyles.edgeLeft : hiddenStyles.edgeRight}`}
					style={{ top: layerPulse.edge.top, height: layerPulse.edge.height }}
					aria-hidden="true"
					data-layer-edge-pulse={layerPulse.edge.side}
				/>
			) : null}
			{tool === 'symbol' && libraryOpen ? (
				<MarkupSymbolLibrary
					placement={props.placement}
					selectedId={props.symbolId}
					isCoarsePointer={isCoarsePointer}
					t={t}
					onPick={(id) => {
						props.onSymbolChange(id);
						setLibraryOpen(false);
					}}
					onClose={closeLibrary}
				/>
			) : null}
			{layerMenuOpen && canMoveToLayer && props.layers ? (
				<MarkupLayerMenu
					placement={props.placement}
					targets={props.layers.entries.filter((entry) => entry.id !== props.layers?.activeId)}
					t={t}
					onPick={(layerId) => {
						setLayerMenuOpen(false);
						props.layers?.onMoveSelection(layerId);
					}}
					onClose={closeLayerMenu}
				/>
			) : null}
			{props.panel ?? null}
		</div>
	);
}
