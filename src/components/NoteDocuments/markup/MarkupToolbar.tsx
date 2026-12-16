import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowPointer,
	faCheck,
	faCommentDots,
	faCopy,
	faDeleteLeft,
	faEraser,
	faEyeSlash,
	faFillDrip,
	faFont,
	faHand,
	faHighlighter,
	faLayerGroup,
	faListOl,
	faObjectGroup,
	faPaste,
	faPen,
	faRotate,
	faRotateLeft,
	faRotateRight,
	faRulerCombined,
	faScissors,
	faShapes,
	faStamp,
	faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import { cloudPath, rectCloudPoints } from './markupGeometry';
import type { CloudShape } from './markupPrefs';
import {
	MARKUP_FILL_COLORS,
	MARKUP_HIGHLIGHTER_COLORS,
	MARKUP_HIGHLIGHTER_WIDTHS,
	MARKUP_PEN_COLORS,
	MARKUP_PEN_WIDTHS,
	MARKUP_STAMPS,
	MARKUP_TEXT_SIZES,
	SHAPE_KINDS,
	isPointShape,
	lineDashArray,
	type LineStyle,
	type MarkupTool,
	type ShapeKind,
	type StampPreset,
} from './markupTypes';
import { MarkupSymbolLibrary } from './MarkupSymbolLibrary';
import { MarkupLayerMenu } from './MarkupLayerMenu';
import type { MarkupLayerEntry } from './useMarkupLayers';
import layerStyles from './MarkupLayers.module.css';
import hiddenStyles from './HiddenLayers.module.css';
import { SymbolGlyph, symbolById, symbolName, type SymbolDefinition } from './markupSymbols';
import { CustomColorSwatch } from './CustomColorSwatch';
import styles from './Markup.module.css';
import { SymbolLabelField } from './SymbolLabelField';
import { MAX_RAIL_LABEL } from './rails';

type IconKind =
	| 'line'
	| 'arrow'
	| 'rect'
	| 'roundedRect'
	| 'ellipse'
	| 'shapes'
	| 'triangle'
	| 'diamond'
	| 'polygon'
	| 'polyline'
	| 'cloudRect'
	| 'cloudFreeform'
	| 'callout'
	| 'move'
	| 'measureLength'
	| 'measurePath'
	| 'measureArea'
	| 'wire'
	| 'wireSquare'
	| 'wireStraight'
	| 'rails';

// The cloud icons are drawn with the same scallop code as the real thing.
const CLOUD_RECT_ICON = cloudPath(rectCloudPoints({ x: 2.5, y: 3.5, w: 11, h: 9 }), 3.2);
const CLOUD_FREEFORM_ICON = cloudPath([3, 9.5, 5, 3.5, 11, 3, 13.5, 8, 9.5, 13, 4, 12.5], 3.2);

/** Two overlapping squares, the solid one on top (front) or underneath (back). */
function StackIcon(props: { front: boolean }): React.JSX.Element {
	const back = <rect x="2" y="2" width="8.5" height="8.5" rx="1.2" fill={props.front ? 'none' : 'currentColor'} />;
	const front = <rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.2" fill={props.front ? 'currentColor' : 'none'} />;
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
			{back}
			{front}
		</svg>
	);
}

function ShapeIcon(props: { kind: IconKind }): React.JSX.Element {
	const { kind } = props;
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
			{kind === 'line' ? <line x1="3" y1="13" x2="13" y2="3" /> : null}
			{kind === 'arrow' ? (
				<>
					<line x1="3" y1="13" x2="12" y2="4" />
					<polyline points="6.5,3.5 12.5,3.5 12.5,9.5" />
				</>
			) : null}
			{kind === 'rect' ? <rect x="2.5" y="4" width="11" height="8" rx="0.5" /> : null}
			{kind === 'ellipse' ? <ellipse cx="8" cy="8" rx="5.5" ry="4.2" /> : null}
			{kind === 'roundedRect' ? <rect x="2.5" y="4" width="11" height="8" rx="2.6" /> : null}
			{/* The Shapes tool itself: a triangle tucked behind a diamond. */}
			{kind === 'shapes' ? (
				<>
					<polygon points="5.5,2.5 10,10 1,10" />
					<polygon points="11,6 14.5,9.75 11,13.5 7.5,9.75" />
				</>
			) : null}
			{kind === 'triangle' ? <polygon points="8,2.5 14,13 2,13" /> : null}
			{kind === 'diamond' ? <polygon points="8,2 14,8 8,14 2,8" /> : null}
			{kind === 'polygon' ? <polygon points="8,2.5 13.5,6.5 11.5,13 4.5,13 2.5,6.5" /> : null}
			{kind === 'polyline' ? <polyline points="2.5,12.5 5.5,4.5 10,10.5 13.5,3.5" /> : null}
			{kind === 'cloudRect' ? <path d={CLOUD_RECT_ICON} strokeWidth="1.4" /> : null}
			{kind === 'cloudFreeform' ? <path d={CLOUD_FREEFORM_ICON} strokeWidth="1.4" /> : null}
			{kind === 'callout' ? (
				<>
					<rect x="6.5" y="2.5" width="7.5" height="6" rx="0.8" />
					<line x1="6.5" y1="8.5" x2="2.8" y2="13.2" />
					<polyline points="2.5,10.2 2.5,13.5 5.8,13.5" />
				</>
			) : null}
			{kind === 'measureLength' ? (
				<>
					<line x1="2.5" y1="9.5" x2="13.5" y2="9.5" />
					<line x1="2.5" y1="6.5" x2="2.5" y2="12.5" />
					<line x1="13.5" y1="6.5" x2="13.5" y2="12.5" />
				</>
			) : null}
			{kind === 'measurePath' ? (
				<>
					<polyline points="2.5,12.5 6,5 10,10 13.5,3.5" />
					<circle cx="6" cy="5" r="1.2" fill="currentColor" />
					<circle cx="10" cy="10" r="1.2" fill="currentColor" />
				</>
			) : null}
			{kind === 'measureArea' ? <polygon points="3,12.5 4.5,4 12,3 13.5,11" fill="currentColor" fillOpacity="0.25" /> : null}
			{/* A wire: a square run between two terminals. */}
			{kind === 'wire' ? (
				<>
					<polyline points="3.5,12.5 8,12.5 8,3.5 12.5,3.5" />
					<circle cx="2.6" cy="12.5" r="1.6" fill="currentColor" />
					<circle cx="13.4" cy="3.5" r="1.6" fill="currentColor" />
				</>
			) : null}
			{kind === 'wireSquare' ? <polyline points="2.5,12.5 8,12.5 8,3.5 13.5,3.5" /> : null}
			{kind === 'wireStraight' ? <line x1="2.5" y1="12.5" x2="13.5" y2="3.5" /> : null}
			{/* Rails: two uprights with a rung between them. */}
			{kind === 'rails' ? <path d="M3.5 2.5V13.5M12.5 2.5V13.5M3.5 8H12.5" /> : null}
			{kind === 'move' ? (
				<>
					<circle cx="4" cy="12" r="2.2" />
					<line x1="5.8" y1="10.2" x2="12" y2="4" strokeDasharray="2 1.8" strokeLinecap="butt" />
					<polyline points="8.5,3.5 12.5,3.5 12.5,7.5" />
				</>
			) : null}
		</svg>
	);
}

type ToolEntry = { tool: MarkupTool; labelKey: string; shortcut: string; icon: React.ReactNode };

// Desktop shortcut letters are shown in the tooltips, so people find them without a manual.
const TOOLS: readonly ToolEntry[] = [
	{ tool: 'select', labelKey: 'documents.markupSelect', shortcut: 'V', icon: <FontAwesomeIcon icon={faArrowPointer} /> },
	{ tool: 'pen', labelKey: 'documents.markupPen', shortcut: 'P', icon: <FontAwesomeIcon icon={faPen} /> },
	{ tool: 'highlighter', labelKey: 'documents.markupHighlighter', shortcut: 'H', icon: <FontAwesomeIcon icon={faHighlighter} /> },
	{ tool: 'eraser', labelKey: 'documents.markupEraser', shortcut: 'E', icon: <FontAwesomeIcon icon={faEraser} /> },
	{ tool: 'line', labelKey: 'documents.markupLine', shortcut: 'L', icon: <ShapeIcon kind="line" /> },
	{ tool: 'arrow', labelKey: 'documents.markupArrow', shortcut: 'A', icon: <ShapeIcon kind="arrow" /> },
	{ tool: 'rect', labelKey: 'documents.markupRectangle', shortcut: 'R', icon: <ShapeIcon kind="rect" /> },
	{ tool: 'ellipse', labelKey: 'documents.markupEllipse', shortcut: 'O', icon: <ShapeIcon kind="ellipse" /> },
	{ tool: 'shape', labelKey: 'documents.markupShapes', shortcut: 'X', icon: <ShapeIcon kind="shapes" /> },
	// G, as in Photoshop. Only drawings offer it (DrawingCanvas.tsx), so the key lives there too.
	{ tool: 'bucket', labelKey: 'documents.markupBucket', shortcut: 'G', icon: <FontAwesomeIcon icon={faFillDrip} /> },
	{ tool: 'text', labelKey: 'documents.markupText', shortcut: 'T', icon: <FontAwesomeIcon icon={faFont} /> },
	{ tool: 'cloud', labelKey: 'documents.markupCloud', shortcut: 'C', icon: <ShapeIcon kind="cloudRect" /> },
	{ tool: 'callout', labelKey: 'documents.markupCallout', shortcut: 'K', icon: <ShapeIcon kind="callout" /> },
	{ tool: 'comment', labelKey: 'documents.markupComment', shortcut: 'N', icon: <FontAwesomeIcon icon={faCommentDots} /> },
	{ tool: 'move', labelKey: 'documents.markupMove', shortcut: 'M', icon: <ShapeIcon kind="move" /> },
	{ tool: 'stamp', labelKey: 'documents.markupStamp', shortcut: 'S', icon: <FontAwesomeIcon icon={faStamp} /> },
	{ tool: 'symbol', labelKey: 'documents.markupSymbol', shortcut: 'Y', icon: <FontAwesomeIcon icon={faShapes} /> },
	// J, as in join: W was already the measured path.
	{ tool: 'wire', labelKey: 'documents.markupWire', shortcut: 'J', icon: <ShapeIcon kind="wire" /> },
	{ tool: 'length', labelKey: 'documents.markupLength', shortcut: 'D', icon: <ShapeIcon kind="measureLength" /> },
	{ tool: 'path', labelKey: 'documents.markupPath', shortcut: 'W', icon: <ShapeIcon kind="measurePath" /> },
	{ tool: 'area', labelKey: 'documents.markupArea', shortcut: 'Q', icon: <ShapeIcon kind="measureArea" /> },
	{ tool: 'count', labelKey: 'documents.markupCount', shortcut: 'U', icon: <FontAwesomeIcon icon={faListOl} /> },
];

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

const toolEntry = (tool: MarkupTool): ToolEntry => TOOLS.find((entry) => entry.tool === tool) ?? TOOLS[0];

/** Tools only a drawing offers (it passes its own `tools`): a fill bucket on someone's print is no use. */
const DRAWING_ONLY_TOOLS: ReadonlySet<MarkupTool> = new Set<MarkupTool>(['bucket']);
const DEFAULT_TOOLS: readonly MarkupTool[] = TOOLS.map((entry) => entry.tool).filter((tool) => !DRAWING_ONLY_TOOLS.has(tool));

const SHAPE_OPTIONS: ReadonlyArray<{ kind: ShapeKind; labelKey: string; icon: IconKind }> = SHAPE_KINDS.map((kind) => ({
	kind,
	labelKey: `documents.markupShape${kind.charAt(0).toUpperCase()}${kind.slice(1)}`,
	icon: kind,
}));

const CLOUD_SHAPE_OPTIONS: ReadonlyArray<{ shape: CloudShape; labelKey: string; icon: IconKind }> = [
	{ shape: 'rect', labelKey: 'documents.markupCloudRect', icon: 'cloudRect' },
	{ shape: 'freeform', labelKey: 'documents.markupCloudFreeform', icon: 'cloudFreeform' },
];

// On-screen size of the width choices, so thin/medium/thick read at a glance.
const PEN_DOTS = [4, 7, 11];
const HIGHLIGHTER_DOTS = [8, 12, 17];
const TEXT_GLYPHS = [11, 13, 16, 19];
// Near-black stamps would vanish on the dark tool bar; their chip uses the bar's own text colour.
const chipColor = (color: string): string => (color === '#111827' ? 'var(--color-text)' : color);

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

const LINE_STYLE_CHOICES: ReadonlyArray<{ dash: LineStyle | null; labelKey: string }> = [
	{ dash: null, labelKey: 'documents.markupLineSolid' },
	{ dash: 'dashed', labelKey: 'documents.markupLineDashed' },
	{ dash: 'dotted', labelKey: 'documents.markupLineDotted' },
];

/** A short line in the bar's own colour, drawn the way the choice draws (lineDashArray). */
function LineStyleIcon(props: { dash: LineStyle | null }): React.JSX.Element {
	const dashArray = lineDashArray(props.dash, 2);
	return (
		<svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
			<line x1="2" y1="5" x2="22" y2="5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={dashArray ? dashArray.join(' ') : undefined} />
		</svg>
	);
}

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

type MarkupToolbarProps = {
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
	const activeLayer = props.layers?.entries.find((entry) => entry.id === props.layers?.activeId) ?? null;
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
	if (props.layers && activeLayer) {
		// Hidden layers stay on the chip for as long as there are any, so a layer you hid last week
		// is never out of sight and out of mind (the reason a coworker's work once went unseen).
		const hiddenCount = props.layers.hiddenCount ?? 0;
		const hiddenText = hiddenCount === 1
			? t('documents.markupLayersHiddenOne')
			: t('documents.markupLayersHiddenMany').replace('{n}', String(hiddenCount));
		const chipLabel = t('documents.markupLayerChip').replace('{name}', activeLayer.name) + (hiddenCount > 0 ? ` (${hiddenText})` : '');
		const chipPulse = layerPulse && !layerPulse.edge ? layerPulse.key : 0;
		options.push(
			<button
				key="layer"
				ref={chipRef}
				type="button"
				className={`${styles.libraryButton} ${hiddenStyles.chipHost}`}
				onClick={props.layers.onOpen}
				title={chipLabel}
				aria-label={chipLabel}
				data-layer-chip=""
			>
				<span
					className={`${layerStyles.chipDot}${activeLayer.color ? '' : ` ${layerStyles.dotEmpty}`}`}
					style={activeLayer.color ? { background: activeLayer.color } : undefined}
					aria-hidden="true"
				/>
				<span className={layerStyles.chipName}>{activeLayer.name}</span>
				{hiddenCount > 0 ? (
					<span className={hiddenStyles.chipHidden} data-layer-chip-hidden={hiddenCount}>
						<span key={chipPulse} className={`${hiddenStyles.chipHiddenIcon}${chipPulse ? ` ${hiddenStyles.chipHiddenIconPop}` : ''}`}>
							<FontAwesomeIcon icon={faEyeSlash} />
						</span>
						{/* Phones: just the number, the row is short of room. The label says the rest. */}
						<span>{isCoarsePointer ? hiddenCount : hiddenText}</span>
					</span>
				) : null}
				{chipPulse ? <span key={chipPulse} className={hiddenStyles.ring} aria-hidden="true" /> : null}
			</button>,
		);
	}
	if (isCoarsePointer && activeGroup.tools.length > 1) {
		options.push(<div key="subtools" className={styles.group}>{activeGroup.tools.map((entry) => toolButton(toolEntry(entry), entry === groupTool))}</div>);
	}
	if (tool === 'cloud') {
		addDivider();
		options.push(
			<div key="cloud" className={styles.group} role="radiogroup" aria-label={t('documents.markupCloud')}>
				{CLOUD_SHAPE_OPTIONS.map((option) => (
					<button
						key={option.shape}
						type="button"
						role="radio"
						aria-checked={props.cloudShape === option.shape}
						className={`${styles.tool}${props.cloudShape === option.shape ? ` ${styles.toolActive}` : ''}`}
						onClick={() => props.onCloudShapeChange(option.shape)}
						aria-label={t(option.labelKey)}
						title={t(option.labelKey)}
					>
						<ShapeIcon kind={option.icon} />
					</button>
				))}
			</div>,
		);
	}
	if (tool === 'shape' && props.shapes) {
		const shapes = props.shapes;
		const needed = shapes.kind === 'polygon' ? 3 : 2;
		addDivider();
		options.push(
			<div key="shape-kind" className={styles.group} role="radiogroup" aria-label={t('documents.markupShapes')}>
				{SHAPE_OPTIONS.map((option) => (
					<button
						key={option.kind}
						type="button"
						role="radio"
						aria-checked={shapes.kind === option.kind}
						className={`${styles.tool}${shapes.kind === option.kind ? ` ${styles.toolActive}` : ''}`}
						onClick={() => shapes.onKindChange(option.kind)}
						aria-label={t(option.labelKey)}
						title={t(option.labelKey)}
					>
						<ShapeIcon kind={option.icon} />
					</button>
				))}
				{isPointShape(shapes.kind) && shapes.polyPoints > 0 ? (
					<>
						<button type="button" className={styles.tool} onClick={shapes.onUndoPolyPoint} aria-label={t('documents.markupMeasureUndoPoint')} title={label('documents.markupMeasureUndoPoint', 'Backspace')}>
							<FontAwesomeIcon icon={faDeleteLeft} />
						</button>
						<button type="button" className={styles.libraryButton} onClick={shapes.onFinishPoly} disabled={shapes.polyPoints < needed} title={label('documents.markupMeasureFinish', 'Enter')}>
							<FontAwesomeIcon icon={faCheck} />
							<span>{t('documents.markupMeasureFinish')}</span>
						</button>
					</>
				) : null}
			</div>,
		);
	}
	if (tool === 'wire' && props.wires) {
		const wires = props.wires;
		addDivider();
		options.push(
			<div key="wire-route" className={styles.group} role="radiogroup" aria-label={t('documents.markupWireRoute')}>
				{([false, true] as const).map((straight) => (
					<button
						key={straight ? 'straight' : 'square'}
						type="button"
						role="radio"
						aria-checked={wires.straight === straight}
						className={`${styles.tool}${wires.straight === straight ? ` ${styles.toolActive}` : ''}`}
						onClick={() => wires.onStraightChange(straight)}
						aria-label={t(straight ? 'documents.markupWireStraight' : 'documents.markupWireSquare')}
						title={t(straight ? 'documents.markupWireStraight' : 'documents.markupWireSquare')}
					>
						<ShapeIcon kind={straight ? 'wireStraight' : 'wireSquare'} />
					</button>
				))}
			</div>,
		);
		if (wires.onAddRails) {
			const onAddRails = wires.onAddRails;
			addDivider();
			options.push(
				<button key="add-rails" type="button" className={styles.libraryButton} onClick={onAddRails} title={t('documents.markupAddRailsHint')}>
					<ShapeIcon kind="rails" />
					<span>{t('documents.markupAddRails')}</span>
				</button>,
			);
		}
	}
	if (tool === 'stamp') {
		addDivider();
		options.push(
			<div key="stamps" className={`${styles.group} ${styles.groupWrap}`} role="radiogroup" aria-label={t('documents.markupStamps')}>
				{MARKUP_STAMPS.map((entry) => (
					<button
						key={entry.preset}
						type="button"
						role="radio"
						aria-checked={props.stampPreset === entry.preset}
						className={`${styles.stampChip}${props.stampPreset === entry.preset ? ` ${styles.stampChipActive}` : ''}`}
						style={{ color: chipColor(entry.color) }}
						onClick={() => props.onStampPresetChange(entry.preset)}
					>
						{t(entry.labelKey)}
					</button>
				))}
			</div>,
		);
	}
	if (tool === 'symbol') {
		addDivider();
		// The library button, then the recently used symbols (or just the current one, first time).
		const recent = (props.recentSymbols.length > 0 ? props.recentSymbols : [props.symbolId])
			.map((id) => symbolById(id))
			.filter((definition): definition is SymbolDefinition => definition !== null);
		options.push(
			<div key="symbols" className={styles.group}>
				<button
					type="button"
					data-symbol-library-toggle="true"
					className={`${styles.libraryButton}${libraryOpen ? ` ${styles.libraryButtonActive}` : ''}`}
					onClick={() => setLibraryOpen((open) => !open)}
					aria-expanded={libraryOpen}
					title={t('documents.markupSymbolLibrary')}
				>
					<FontAwesomeIcon icon={faShapes} />
					<span>{t('documents.markupSymbols')}</span>
				</button>
				{/* A phone has no mouse to carry a turned preview, so this is how it picks which way round:
				    set it here, then every tap places it that way. */}
				{props.onRotateSymbol ? (
					<button
						type="button"
						className={styles.tool}
						onClick={props.onRotateSymbol}
						aria-label={t('documents.markupSymbolRotate')}
						title={isCoarsePointer ? t('documents.markupSymbolRotate') : `${t('documents.markupSymbolRotate')} (Space)`}
						data-symbol-rotate={props.symbolRotation}
					>
						<FontAwesomeIcon icon={faRotateRight} />
					</button>
				) : null}
				{recent.map((definition) => (
					<button
						key={definition.id}
						type="button"
						className={`${styles.tool}${definition.id === props.symbolId ? ` ${styles.toolActive}` : ''}`}
						onClick={() => props.onSymbolChange(definition.id)}
						aria-pressed={definition.id === props.symbolId}
						aria-label={symbolName(definition, t)}
						title={symbolName(definition, t)}
					>
						<span
							className={styles.symbolTurn}
							style={props.onRotateSymbol && props.symbolRotation ? { transform: `rotate(${props.symbolRotation}deg)` } : undefined}
						>
							<SymbolGlyph definition={definition} size={24} />
						</span>
					</button>
				))}
			</div>,
		);
	}
	if (props.measure) {
		const measure = props.measure;
		const needed = tool === 'area' ? 3 : 2;
		addDivider();
		options.push(
			<div key="measure" className={styles.group}>
				<button
					type="button"
					data-scale-panel-toggle="true"
					className={`${styles.libraryButton}${measure.scaleOpen ? ` ${styles.libraryButtonActive}` : ''}${measure.hasScale ? '' : ` ${styles.scaleButtonUnset}`}`}
					onClick={measure.onToggleScale}
					aria-expanded={measure.scaleOpen}
					title={t('documents.markupScale')}
				>
					<FontAwesomeIcon icon={faRulerCombined} />
					<span>{measure.scaleLabel}</span>
				</button>
				{tool === 'calibrate' ? <span className={styles.measureHint}>{t('documents.markupScaleCalibrateHint')}</span> : null}
				{(tool === 'path' || tool === 'area') && measure.polyPoints > 0 ? (
					<>
						<button type="button" className={styles.tool} onClick={measure.onUndoPolyPoint} aria-label={t('documents.markupMeasureUndoPoint')} title={label('documents.markupMeasureUndoPoint', 'Backspace')}>
							<FontAwesomeIcon icon={faDeleteLeft} />
						</button>
						<button type="button" className={styles.libraryButton} onClick={measure.onFinishPoly} disabled={measure.polyPoints < needed} title={label('documents.markupMeasureFinish', 'Enter')}>
							<FontAwesomeIcon icon={faCheck} />
							<span>{t('documents.markupMeasureFinish')}</span>
						</button>
					</>
				) : null}
			</div>,
		);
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
		const rails = styleControls.rails;
		if (rails) {
			addDivider();
			options.push(
				<div key="rails" className={styles.group}>
					<SymbolLabelField t={t} caption={t('documents.markupRailLeft')} maxLength={MAX_RAIL_LABEL} value={rails.left} onCommit={(railsLeft) => props.onStyleChange({ railsLeft })} />
					<SymbolLabelField t={t} caption={t('documents.markupRailRight')} maxLength={MAX_RAIL_LABEL} value={rails.right} onCommit={(railsRight) => props.onStyleChange({ railsRight })} />
					<button
						type="button"
						aria-pressed={rails.transformer}
						className={`${styles.libraryButton}${rails.transformer ? ` ${styles.libraryButtonActive}` : ''}`}
						onClick={() => props.onStyleChange({ railsTransformer: !rails.transformer })}
						title={t('documents.markupRailsTransformerHint')}
					>
						<span>{t('documents.markupRailsTransformer')}</span>
					</button>
					{props.onRenumberWires ? (
						<button type="button" className={styles.libraryButton} onClick={props.onRenumberWires} title={t('documents.markupRenumberWiresHint')}>
							<span>{t('documents.markupRenumberWires')}</span>
						</button>
					) : null}
				</div>,
			);
		}
		const symbolLabel = styleControls.label;
		if (symbolLabel !== undefined) {
			addDivider();
			options.push(
				<div key="label" className={styles.group}>
					<SymbolLabelField t={t} value={symbolLabel} onCommit={(label) => props.onStyleChange({ label })} />
				</div>,
			);
		}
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
