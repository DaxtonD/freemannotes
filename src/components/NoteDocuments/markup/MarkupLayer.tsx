import React from 'react';
import {
	arrowGeometry,
	boxShapePath,
	calloutAnchor,
	cloudPath,
	inkMarkupPath,
	markupBounds,
	markupFooterText,
	markupHandles,
	markupsBounds,
	moveMarkerRadius,
	rotateHandleStalk,
	roundUnit,
	STAMP_LAYOUT,
	stampMainText,
	stampWidestLine,
	strutOutline,
	turnedBox,
} from './markupGeometry';
import {
	formatMeasure,
	lengthTicks,
	measureLabelPoint,
	measureLabelSize,
	pathVertexRadius,
	pointsPath,
	type MeasureContext,
} from './markupMeasure';
import type { MarkupDraftStore, MarkupGroupDraftStore } from './markupStore';
import { SymbolParts, symbolById } from './markupSymbols';
import { pageLabels } from './labelLayout';
import { symbolTerminalPoints } from './symbolLabels';
import { symbolTerminals, wireDotRadius, wireInfo } from './wires';
import { railsCoreLines, railsPath, type RailsMarkup } from './railsShape';
import type { WireEndMark } from './markupTypes';
import { circuitLineSegments } from './circuitColors';
import type { CircuitColors } from './markupTypes';
import {
	HIGHLIGHTER_OPACITY,
	isRailsMarkup,
	isRotatable,
	lineDashArray,
	markupDash,
	markupFill,
	markupRotation,
	stampDefinition,
	type CalloutMarkup,
	type CommentMarkup,
	type Markup,
	type StampMarkup,
	type SymbolMarkup,
	type TextMarkup,
	type TypedMarkup,
} from './markupTypes';
import styles from './Markup.module.css';

const percent = (value: number): string => `${value * 100}%`;

/** The SVG transform that turns a box about its centre, or nothing when it's upright. */
export function turnTransform(markup: Markup): string | undefined {
	const turn = markupRotation(markup);
	if (!turn || !isRotatable(markup)) return undefined;
	return `rotate(${turn} ${markup.x + markup.w / 2} ${markup.y + markup.h / 2})`;
}
// Font sizes are page units; --markup-scale (set on the page) turns them into screen pixels.
const scaledPx = (units: number): string => `calc(var(--markup-scale, 1) * ${units}px)`;
const MARKUP_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

/**
 * A stamp is all SVG: a rounded frame, the big word, and the author line. Its box was sized from
 * the wording when it was placed; the longer of the two lines is then fitted to the box exactly,
 * so it never spills out whatever font the device has.
 */
function StampShape(props: { markup: StampMarkup; hideMainText?: boolean }): React.JSX.Element {
	const { x, y, w, h, color } = props.markup;
	const layout = STAMP_LAYOUT;
	const stroke = h * layout.stroke;
	const main = stampMainText(props.markup);
	const footer = markupFooterText(props.markup.author, props.markup.createdAt);
	const widest = stampWidestLine(main, footer);
	const fit = { textLength: roundUnit(Math.max(1, w - layout.padX * 2 * h)), lengthAdjust: 'spacingAndGlyphs' as const };
	const centreX = x + w / 2;
	return (
		<g>
			<rect
				x={x + stroke / 2}
				y={y + stroke / 2}
				width={Math.max(0, w - stroke)}
				height={Math.max(0, h - stroke)}
				rx={h * layout.radius}
				fill="rgba(255, 255, 255, 0.82)"
				stroke={color}
				strokeWidth={stroke}
			/>
			{!props.hideMainText ? (
				<text
					x={centreX}
					y={y + h * layout.mainBaseline}
					textAnchor="middle"
					fill={color}
					fontSize={h * layout.mainSize}
					fontWeight={800}
					fontFamily={MARKUP_FONT}
					{...(widest === 'main' ? fit : {})}
				>
					{main}
				</text>
			) : null}
			{footer ? (
				<text
					x={centreX}
					y={y + h * layout.footerBaseline}
					textAnchor="middle"
					fill={color}
					fillOpacity={0.85}
					fontSize={h * layout.footerSize}
					fontWeight={600}
					fontFamily={MARKUP_FONT}
					{...(widest === 'footer' ? fit : {})}
				>
					{footer}
				</text>
			) : null}
		</g>
	);
}

type ShapeStroke = { stroke: string; strokeWidth: number; strokeLinecap: 'round'; strokeLinejoin: 'round'; strokeDasharray?: string };

/** A rail pair (railsShape.ts): the two rails, and a transformer's secondary across the top if it has one. Its labels are MarkupLabels'. */
function RailsShape(props: { markup: RailsMarkup; stroke: ShapeStroke }): React.JSX.Element {
	const { markup, stroke } = props;
	return (
		<g data-rails="">
			<path d={railsPath(markup)} {...stroke} fill="none" />
			{railsCoreLines(markup).map((line) => (
				<line key={line.y} x1={line.x1} y1={line.y} x2={line.x2} y2={line.y} {...stroke} />
			))}
		</g>
	);
}

export function MarkupShape(props: { markup: Markup; measure?: MeasureContext }): React.JSX.Element | null {
	const { markup } = props;
	if (markup.kind === 'text') return null;
	// Dashed or dotted (markupDash: only the kinds that take a line style ever get one). Arrow heads
	// are drawn on their own and stay solid.
	const dashArray = lineDashArray(markupDash(markup), markup.width);
	const stroke = {
		stroke: markup.color,
		strokeWidth: markup.width,
		fill: 'none',
		strokeLinecap: 'round' as const,
		strokeLinejoin: 'round' as const,
		...(dashArray ? { strokeDasharray: dashArray.join(' ') } : {}),
	};
	switch (markup.kind) {
		case 'ink': {
			const path = (
				<path
					d={inkMarkupPath(markup)}
					{...stroke}
					fill={markupFill(markup) ?? 'none'}
					strokeOpacity={markup.highlighter ? HIGHLIGHTER_OPACITY : undefined}
				/>
			);
			const info = wireInfo(markup);
			// Its wire number isn't drawn here: MarkupLabels puts every label over every wire.
			if (!info || (!info.fromEnd && !info.toEnd)) return path;
			// A wire's ends: a junction dot where it tees onto another wire, a hollow ring where the
			// symbol it was on has gone (wires.ts keeps these marks up to date).
			const n = markup.points.length;
			const ends: Array<{ key: string; mark: WireEndMark | undefined; x: number; y: number }> = [
				{ key: 'from', mark: info.fromEnd, x: markup.points[0], y: markup.points[1] },
				{ key: 'to', mark: info.toEnd, x: markup.points[n - 2], y: markup.points[n - 1] },
			];
			return (
				<g>
					{path}
					{ends.map((end) => (end.mark === 'tee'
						? <circle key={end.key} cx={end.x} cy={end.y} r={wireDotRadius(markup.width)} fill={markup.color} />
						: end.mark === 'loose'
							? <circle key={end.key} cx={end.x} cy={end.y} r={wireDotRadius(markup.width)} fill="#ffffff" stroke={markup.color} strokeWidth={Math.max(markup.width * 0.75, 0.75)} />
							: null))}
				</g>
			);
		}
		case 'line':
			return <line x1={markup.x1} y1={markup.y1} x2={markup.x2} y2={markup.y2} {...stroke} />;
		case 'strut':
			// Square corners: it's a length of steel, not a pen stroke.
			return <path d={pointsPath(strutOutline(markup), true)} {...stroke} strokeLinejoin="miter" />;
		case 'arrow': {
			const arrow = arrowGeometry(markup.x1, markup.y1, markup.x2, markup.y2, markup.width);
			return (
				<g>
					<line x1={markup.x1} y1={markup.y1} x2={arrow.shaftX} y2={arrow.shaftY} {...stroke} />
					<polygon points={arrow.head} fill={markup.color} stroke={markup.color} strokeWidth={markup.width} strokeLinejoin="round" />
				</g>
			);
		}
		case 'move': {
			// A ring where the thing is now, a dashed run to where it's going, and a head at the new spot.
			const radius = moveMarkerRadius(markup.width);
			const length = Math.hypot(markup.x2 - markup.x1, markup.y2 - markup.y1);
			const arrow = arrowGeometry(markup.x1, markup.y1, markup.x2, markup.y2, markup.width);
			const startX = length > 0 ? markup.x1 + ((markup.x2 - markup.x1) / length) * radius : markup.x1;
			const startY = length > 0 ? markup.y1 + ((markup.y2 - markup.y1) / length) * radius : markup.y1;
			return (
				<g>
					<circle cx={markup.x1} cy={markup.y1} r={radius} {...stroke} />
					{length > radius * 2 ? (
						<line
							x1={startX}
							y1={startY}
							x2={arrow.shaftX}
							y2={arrow.shaftY}
							{...stroke}
							strokeLinecap="butt"
							strokeDasharray={`${markup.width * 3} ${markup.width * 2.4}`}
						/>
					) : null}
					<polygon points={arrow.head} fill={markup.color} stroke={markup.color} strokeWidth={markup.width} strokeLinejoin="round" />
				</g>
			);
		}
		case 'rect': {
			if (isRailsMarkup(markup)) return <RailsShape markup={markup} stroke={stroke} />;
			// A triangle, a diamond or rounded corners: an outline drawn inside the same box.
			const outline = boxShapePath(markup);
			if (outline) return <path d={outline} {...stroke} fill={markupFill(markup) ?? 'none'} transform={turnTransform(markup)} />;
			return <rect x={markup.x} y={markup.y} width={markup.w} height={markup.h} {...stroke} fill={markupFill(markup) ?? 'none'} transform={turnTransform(markup)} />;
		}
		case 'ellipse':
			return <ellipse cx={markup.x + markup.w / 2} cy={markup.y + markup.h / 2} rx={markup.w / 2} ry={markup.h / 2} {...stroke} fill={markupFill(markup) ?? 'none'} transform={turnTransform(markup)} />;
		case 'cloud':
			return <path d={cloudPath(markup.points, markup.arc)} {...stroke} />;
		case 'callout': {
			// Just the leader here; the box is HTML so its text wraps (see MarkupCalloutBox).
			const anchor = calloutAnchor(markup);
			if (!anchor) return null;
			const arrow = arrowGeometry(anchor.x, anchor.y, markup.tipX, markup.tipY, markup.width);
			return (
				<g>
					<line x1={anchor.x} y1={anchor.y} x2={arrow.shaftX} y2={arrow.shaftY} {...stroke} />
					<polygon points={arrow.head} fill={markup.color} stroke={markup.color} strokeWidth={markup.width} strokeLinejoin="round" />
				</g>
			);
		}
		case 'stamp':
			return <StampShape markup={markup} />;
		case 'measure': {
			const { points } = markup;
			if (points.length < 4) {
				// The first point of a path or area, before the second tap.
				return <circle cx={points[0]} cy={points[1]} r={pathVertexRadius(markup.width) * 1.4} fill={markup.color} />;
			}
			const d = pointsPath(points, markup.mode === 'area');
			const label = formatMeasure(markup, props.measure?.scale ?? null, props.measure?.noScale ?? 'no scale');
			const at = measureLabelPoint(markup);
			const size = measureLabelSize(markup.width);
			// A rough width for the label's backing; the text itself is centred on the same point.
			const labelWidth = label.length * size * 0.58 + size;
			return (
				<g>
					{markup.mode === 'area' ? <path d={d} fill={markup.color} fillOpacity={0.12} stroke="none" /> : null}
					<path d={d} {...stroke} />
					{markup.mode === 'length'
						? lengthTicks(points, markup.width).map((tick, index) => <line key={index} x1={tick[0]} y1={tick[1]} x2={tick[2]} y2={tick[3]} {...stroke} />)
						: null}
					{markup.mode === 'path'
						? Array.from({ length: points.length / 2 }, (_, index) => (
							<circle key={index} cx={points[index * 2]} cy={points[index * 2 + 1]} r={pathVertexRadius(markup.width)} fill={markup.color} />
						))
						: null}
					<rect
						x={at.x - labelWidth / 2}
						y={at.y - size * 0.75}
						width={labelWidth}
						height={size * 1.5}
						rx={size * 0.3}
						fill="rgba(255, 255, 255, 0.9)"
						stroke={markup.color}
						strokeWidth={Math.max(0.5, markup.width * 0.3)}
					/>
					<text x={at.x} y={at.y} fontSize={size} fontWeight={700} fontFamily={MARKUP_FONT} textAnchor="middle" dominantBaseline="central" fill={markup.color}>
						{label}
					</text>
				</g>
			);
		}
		case 'symbol': {
			// Drawn upright in its own unrotated box, then turned about its centre — the box itself
			// never changes shape for a rotation, see SymbolMarkup's own comment.
			const definition = symbolById(markup.symbol);
			// Its label is drawn by MarkupLabels, over the wires and never turned with it.
			return (
				<g transform={turnTransform(markup)}>
					<svg
						x={markup.x}
						y={markup.y}
						width={markup.w}
						height={markup.h}
						viewBox={definition ? `0 0 ${definition.w} ${definition.h}` : '0 0 100 100'}
						preserveAspectRatio="none"
						overflow="visible"
					>
						{definition ? (
							<SymbolParts definition={definition} color={markup.color} bodyFill={markupFill(markup)} />
						) : (
							<g fill="none" stroke={markup.color} strokeWidth={4}>
								<rect x={4} y={4} width={92} height={92} strokeDasharray="10 8" />
								<text x={50} y={50} fontSize={48} textAnchor="middle" dominantBaseline="central" fill={markup.color} stroke="none">?</text>
							</g>
						)}
					</svg>
				</g>
			);
		}
		default:
			return null;
	}
}

/**
 * The symbol labels and wire numbers among `items`, where labelLayout.ts puts them. Drawn after the
 * shapes, so a wire never covers one. `opacityOf` fades each with its own layer.
 */
export function MarkupLabels(props: { items: readonly Markup[]; paper?: string; opacityOf?: (id: string) => number | undefined }): React.JSX.Element | null {
	const labels = React.useMemo(() => pageLabels(props.items), [props.items]);
	if (labels.length === 0) return null;
	return (
		<g data-markup-labels="">
			{labels.map((label) => (
				<g key={`${label.kind}:${label.id}:${label.text}:${label.anchor}:${label.x}`} opacity={props.opacityOf?.(label.id)}>
					{label.backing ? <rect x={label.backing.x} y={label.backing.y} width={label.backing.w} height={label.backing.h} rx={label.size * 0.2} fill={props.paper ?? '#ffffff'} /> : null}
					<text
						x={label.x}
						y={label.y}
						fontSize={label.size}
						textAnchor={label.anchor}
						dominantBaseline="central"
						fontWeight={700}
						fontFamily={MARKUP_FONT}
						fill={label.color}
						stroke="none"
						{...(label.kind === 'wire' ? { 'data-wire-number': '' } : label.kind === 'rail' ? { 'data-rail-label': '' } : { 'data-symbol-label': '' })}
					>
						{label.text}
					</text>
				</g>
			))}
		</g>
	);
}

/** A faded layer's opacity as a style, or nothing at full strength (so unlayered pages are unchanged). */
const fade = (opacity: number | undefined): number | undefined => (opacity !== undefined && opacity < 1 ? opacity : undefined);

function textBoxStyle(markup: TextMarkup, pageWidth: number, pageHeight: number, opacity?: number): React.CSSProperties {
	const turn = markupRotation(markup);
	return {
		left: percent(markup.x / pageWidth),
		top: percent(markup.y / pageHeight),
		width: percent(markup.w / pageWidth),
		color: markup.color,
		fontSize: scaledPx(markup.fontSize),
		opacity: fade(opacity),
		// Turned about the centre of its STORED box, not of whatever height the browser lays it out
		// at: that's the point the handles, hit-testing and the PDF turn it about. While it's being
		// typed in it grows downwards, so its top-left corner stays put (useMarkupEditing keeps it
		// there when the new height is saved).
		...(turn ? { transform: `rotate(${turn}deg)`, transformOrigin: `${scaledPx(markup.w / 2)} ${scaledPx(markup.h / 2)}` } : {}),
	};
}

function calloutBoxStyle(markup: CalloutMarkup, pageWidth: number, pageHeight: number, opacity?: number): React.CSSProperties {
	return {
		left: percent(markup.x / pageWidth),
		top: percent(markup.y / pageHeight),
		width: percent(markup.w / pageWidth),
		color: markup.color,
		borderColor: markup.color,
		borderWidth: scaledPx(markup.width),
		fontSize: scaledPx(markup.fontSize),
		opacity: fade(opacity),
	};
}

/** A text's words, with circuit numbers in their phase colours if it carries a scheme (circuitColors.ts). */
function boxText(text: string, colors: CircuitColors | undefined): React.ReactNode {
	if (!colors) return text;
	return text.split('\n').map((line, index) => (
		<React.Fragment key={index}>
			{index > 0 ? '\n' : null}
			{circuitLineSegments(line, colors).map((segment, part) => (
				<React.Fragment key={part}>{segment.color ? <span style={{ color: segment.color }}>{segment.text}</span> : segment.text}</React.Fragment>
			))}
		</React.Fragment>
	));
}

/** Text is HTML rather than SVG so it wraps inside its box; positioned in page percentages like everything else. */
export function MarkupTextBox(props: { markup: TextMarkup; pageWidth: number; pageHeight: number; opacity?: number }): React.JSX.Element {
	const { markup } = props;
	if (markup.table) {
		// A row per line, the first the header (circuitColors.ts has the matching geometry).
		return (
			<div className={`${styles.textItem} ${styles.textTable}`} style={textBoxStyle(markup, props.pageWidth, props.pageHeight, props.opacity)} aria-hidden="true">
				{markup.text.split('\n').map((row, index) => (
					<div key={index} className={index === 0 ? styles.tableHead : styles.tableRow}>{boxText(row, markup.circuitColors)}</div>
				))}
			</div>
		);
	}
	return (
		<div
			className={`${styles.textItem}${markup.background !== false ? ` ${styles.textItemBackground}` : ''}`}
			style={textBoxStyle(markup, props.pageWidth, props.pageHeight, props.opacity)}
			aria-hidden="true"
		>
			{boxText(markup.text, markup.circuitColors)}
		</div>
	);
}

export function MarkupCalloutBox(props: { markup: CalloutMarkup; pageWidth: number; pageHeight: number; opacity?: number }): React.JSX.Element {
	const { markup } = props;
	return (
		<div className={`${styles.textItem} ${styles.calloutBox}`} style={calloutBoxStyle(markup, props.pageWidth, props.pageHeight, props.opacity)} aria-hidden="true">
			<div className={styles.calloutText}>{boxText(markup.text, markup.circuitColors)}</div>
			<div className={styles.markupFooter}>{markupFooterText(markup.author, markup.createdAt)}</div>
		</div>
	);
}

/**
 * How a page's layers are painted (markupLayers.ts): which layer each markup is on, the layers
 * bottom first, and how faded each one is. Absent means no layers: everything in one group at full
 * strength, exactly as before layers existed.
 */
export type LayerPaint = {
	layerOf: (markup: Markup) => string;
	/** Layer ids, bottom first. Always includes the base layer. */
	order: readonly string[];
	opacity: ReadonlyMap<string, number>;
};

type PaintGroup = { key: string; opacity: number | undefined; items: Markup[] };

/**
 * Splits a page's markup into one group per layer, bottom first, keeping each layer's own drawing
 * order. A markup naming a layer this paint doesn't know goes with the bottom one rather than
 * vanishing (layerOf already maps unknown layers to base, so this is belt and braces).
 */
function paintGroups(items: readonly Markup[], paint: LayerPaint | undefined): PaintGroup[] {
	if (!paint) return [{ key: 'all', opacity: undefined, items: items.slice() }];
	if (paint.order.length <= 1) {
		const only = paint.order[0];
		return [{ key: 'all', opacity: only === undefined ? undefined : fade(paint.opacity.get(only)), items: items.slice() }];
	}
	const byLayer = new Map<string, Markup[]>();
	const known = new Set(paint.order);
	for (const item of items) {
		const resolved = paint.layerOf(item);
		const id = known.has(resolved) ? resolved : paint.order[0];
		const list = byLayer.get(id);
		if (list) list.push(item);
		else byLayer.set(id, [item]);
	}
	return paint.order.filter((id) => byLayer.has(id)).map((id) => ({ key: id, opacity: fade(paint.opacity.get(id)), items: byLayer.get(id) ?? [] }));
}

type PageLayerProps = {
	items: readonly Markup[];
	/** The page's size in page units; the SVG's coordinate system. */
	pageWidth: number;
	pageHeight: number;
	/** The page's scale, for measurement labels. */
	measure?: MeasureContext;
	paint?: LayerPaint;
	/** The page's colour, for the patch behind a label that has nowhere clear to go. White when left out. */
	paper?: string;
};

const isHighlight = (item: Markup): boolean => item.kind === 'ink' && Boolean(item.highlighter);

/**
 * A page's saved drawn markup. Highlighter strokes get their own layer that multiplies with the
 * page (so the drawing underneath stays readable); everything else sits on top of them.
 *
 * Each markup layer is one <g> with its opacity, inside those two SVGs. NOT a wrapping element with
 * CSS opacity: that makes an isolated group, and the highlighter's multiply would then blend with
 * nothing inside the wrapper instead of with the drawing. As a group the layer also fades as one
 * piece, so where two of its strokes cross they don't show darker than the rest.
 */
export const MarkupLayer = React.memo(function MarkupLayer(props: PageLayerProps): React.JSX.Element | null {
	const { items, pageWidth, pageHeight } = props;
	const drawn = items.filter((item) => item.kind !== 'text' && item.kind !== 'comment');
	if (drawn.length === 0) return null;
	const groups = paintGroups(drawn, props.paint);
	const highlightGroups = groups.map((group) => ({ ...group, items: group.items.filter(isHighlight) })).filter((group) => group.items.length > 0);
	const otherGroups = groups.map((group) => ({ ...group, items: group.items.filter((item) => !isHighlight(item)) })).filter((group) => group.items.length > 0);
	const viewBox = `0 0 ${pageWidth} ${pageHeight}`;
	const { paint } = props;
	const opacityById = new Map<string, number>();
	if (paint) for (const group of otherGroups) if (group.opacity !== undefined) for (const item of group.items) opacityById.set(item.id, group.opacity);
	return (
		<>
			{highlightGroups.length > 0 ? (
				<svg className={`${styles.layer} ${styles.layerHighlight}`} viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true">
					{highlightGroups.map((group) => (
						<g key={group.key} opacity={group.opacity}>
							{group.items.map((item) => <MarkupShape key={item.id} markup={item} />)}
						</g>
					))}
				</svg>
			) : null}
			{otherGroups.length > 0 ? (
				<svg className={styles.layer} viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true">
					{otherGroups.map((group) => (
						<g key={group.key} opacity={group.opacity}>
							{group.items.map((item) => <MarkupShape key={item.id} markup={item} measure={props.measure} />)}
						</g>
					))}
					<MarkupLabels items={items} paper={props.paper} opacityOf={(id) => opacityById.get(id)} />
				</svg>
			) : null}
		</>
	);
});

/** Text notes and callout boxes: the markup that wraps text, so it's HTML over the SVG layers. */
export const MarkupTextLayer = React.memo(function MarkupTextLayer(props: PageLayerProps): React.JSX.Element | null {
	const boxes = props.items.filter((item): item is TextMarkup | CalloutMarkup => item.kind === 'text' || item.kind === 'callout');
	if (boxes.length === 0) return null;
	// Bottom layer first, so a box on a higher layer covers one below it.
	const groups = paintGroups(boxes, props.paint);
	return (
		<>
			{groups.flatMap((group) => group.items.map((item) => (item.kind === 'text'
				? <MarkupTextBox key={item.id} markup={item} pageWidth={props.pageWidth} pageHeight={props.pageHeight} opacity={group.opacity} />
				: <MarkupCalloutBox key={item.id} markup={item as CalloutMarkup} pageWidth={props.pageWidth} pageHeight={props.pageHeight} opacity={group.opacity} />)))}
		</>
	);
});

/**
 * Comment pins: numbered badges that keep the same size on screen at any zoom (a pin you can't
 * tap at fit-width on a 36-inch sheet is no use). Resolved ones fade back.
 */
export const MarkupPinLayer = React.memo(function MarkupPinLayer(props: PageLayerProps & { pending: CommentMarkup | null; activeId: string | null }): React.JSX.Element | null {
	const pins = props.items.filter((item): item is CommentMarkup => item.kind === 'comment');
	if (props.pending) pins.push(props.pending);
	if (pins.length === 0) return null;
	return (
		<>
			{pins.map((pin) => {
				const active = pin === props.pending || pin.id === props.activeId;
				return (
					<span
						key={pin.id}
						className={`${styles.pin}${pin.status === 'resolved' ? ` ${styles.pinResolved}` : ''}${active ? ` ${styles.pinActive}` : ''}`}
						style={{ left: percent(pin.x / props.pageWidth), top: percent(pin.y / props.pageHeight), background: pin.color }}
						aria-hidden="true"
					>
						{pin.number}
					</span>
				);
			})}
		</>
	);
});

/**
 * The shape being drawn, moved or resized on this page. Only this re-renders while a pointer drags.
 * Drawn at the active layer's opacity (only the active layer's markup can be drawn or dragged), so
 * a stroke doesn't jump from solid to faded the moment you let go.
 */
export function MarkupDraftLayer(props: { store: MarkupDraftStore; page: number; pageWidth: number; pageHeight: number; measure?: MeasureContext; opacity?: number }): React.JSX.Element | null {
	const draft = React.useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
	if (!draft || draft.page !== props.page) return null;
	const viewBox = `0 0 ${props.pageWidth} ${props.pageHeight}`;
	const opacity = fade(props.opacity);
	if (draft.kind === 'text' || draft.kind === 'callout') {
		return (
			<>
				{draft.kind === 'callout' ? (
					<svg className={`${styles.layer} ${styles.layerDraft}`} viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true">
						<g opacity={opacity}>
							<MarkupShape markup={draft} />
						</g>
					</svg>
				) : null}
				<div className={styles.layerDraftText}>
					{draft.kind === 'text'
						? <MarkupTextBox markup={draft} pageWidth={props.pageWidth} pageHeight={props.pageHeight} opacity={opacity} />
						: <MarkupCalloutBox markup={draft} pageWidth={props.pageWidth} pageHeight={props.pageHeight} opacity={opacity} />}
				</div>
			</>
		);
	}
	const highlighter = draft.kind === 'ink' && draft.highlighter;
	return (
		<svg
			className={`${styles.layer} ${styles.layerDraft}${highlighter ? ` ${styles.layerHighlight}` : ''}`}
			viewBox={viewBox}
			preserveAspectRatio="none"
			aria-hidden="true"
		>
			<g opacity={opacity}>
				<MarkupShape markup={draft} measure={props.measure} />
				<DraftLabels draft={draft} />
			</g>
		</svg>
	);
}

/** The one being dragged keeps its label with it. */
function DraftLabels(props: { draft: Markup }): React.JSX.Element | null {
	const items = React.useMemo(() => [props.draft], [props.draft]);
	return <MarkupLabels items={items} />;
}

/** Dashed outline and drag handles around the selected markup. Handles keep a fixed on-screen size. */
export function MarkupSelectionLayer(props: { markup: Markup; pageWidth: number; pageHeight: number; cssWidth: number }): React.JSX.Element | null {
	const { markup } = props;
	// A selected pin shows as highlighted in the pin layer instead.
	if (markup.kind === 'comment') return null;
	const unitsPerPx = props.pageWidth / Math.max(1, props.cssWidth);
	const pad = 4 * unitsPerPx;
	const radius = 5.5 * unitsPerPx;
	const segment = markup.kind === 'line' || markup.kind === 'arrow' || markup.kind === 'move' || markup.kind === 'strut';
	// Handle positions come back already turned with the box (see markupHandles), so a turnable box's
	// dashed outline is its own upright box, turned the same way: otherwise it would visibly
	// disagree with its own handles.
	const turned = turnedBox(markup);
	const bounds = turned ? turned.box : markupBounds(markup);
	const rotation = turned?.rotation ?? 0;
	const handles = markupHandles(markup, unitsPerPx);
	const stalk = isRotatable(markup) ? rotateHandleStalk(markup, unitsPerPx, pad) : null;
	const terminals = markup.kind === 'symbol' ? symbolTerminalPoints(markup) : [];
	return (
		<svg className={`${styles.layer} ${styles.layerSelection}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
			{segment ? (
				<line x1={markup.x1} y1={markup.y1} x2={markup.x2} y2={markup.y2} className={styles.selectionOutline} vectorEffect="non-scaling-stroke" />
			) : markup.kind === 'measure' ? (
				<path d={pointsPath(markup.points, markup.mode === 'area')} className={styles.selectionOutline} vectorEffect="non-scaling-stroke" />
			) : markup.kind === 'ink' && markup.wire ? (
				// A wire's route, not a box round it: a box round an L takes in half the rung.
				<path d={pointsPath(markup.points, false)} className={styles.selectionOutline} vectorEffect="non-scaling-stroke" />
			) : (
				<rect
					x={bounds.x - pad}
					y={bounds.y - pad}
					width={bounds.w + pad * 2}
					height={bounds.h + pad * 2}
					className={styles.selectionOutline}
					vectorEffect="non-scaling-stroke"
					transform={rotation ? `rotate(${rotation} ${bounds.x + bounds.w / 2} ${bounds.y + bounds.h / 2})` : undefined}
				/>
			)}
			{stalk ? (
				<line
					x1={stalk.from.x}
					y1={stalk.from.y}
					x2={stalk.to.x}
					y2={stalk.to.y}
					className={styles.selectionOutline}
					vectorEffect="non-scaling-stroke"
				/>
			) : null}
			{terminals.map((point, index) => (
				<circle key={`terminal-${index}`} cx={point.x} cy={point.y} r={radius * 0.7} className={styles.symbolTerminal} vectorEffect="non-scaling-stroke" />
			))}
			{handles.map((handle) => (
				<circle
					key={handle.handle}
					cx={handle.x}
					cy={handle.y}
					r={handle.handle === 'rotate' ? radius * 1.15 : radius}
					className={handle.handle === 'rotate' ? `${styles.selectionHandle} ${styles.rotateHandle}` : styles.selectionHandle}
					vectorEffect="non-scaling-stroke"
				/>
			))}
		</svg>
	);
}

/**
 * While the Wire tool is out: every symbol's terminals on the page, the same orange dots a selected
 * symbol shows, so you can see where a wire will attach before you start dragging. A fixed size on
 * screen at any zoom, like the selection handles.
 */
export const MarkupTerminalLayer = React.memo(function MarkupTerminalLayer(props: { items: readonly Markup[]; pageWidth: number; pageHeight: number; cssWidth: number }): React.JSX.Element | null {
	const symbols = props.items.filter((item): item is SymbolMarkup => item.kind === 'symbol');
	if (symbols.length === 0) return null;
	const radius = 4 * (props.pageWidth / Math.max(1, props.cssWidth));
	return (
		<svg className={`${styles.layer} ${styles.layerSelection}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
			{symbols.flatMap((symbol) => symbolTerminals(symbol).map((point, index) => (
				<circle
					key={`${symbol.id}:${index}`}
					data-wire-terminal={`${symbol.id}:${index}`}
					cx={point.x}
					cy={point.y}
					r={radius}
					className={styles.symbolTerminal}
					vectorEffect="non-scaling-stroke"
				/>
			)))}
		</svg>
	);
});

/**
 * The line being calibrated against a known dimension. Unlike markup it stays the same thin line at
 * any zoom, with crosshair ends of a fixed on-screen size, so it can be set to the exact ends of a
 * scale bar. Dragging an end fine-tunes it (see useMarkupDrawing).
 */
export function MarkupCalibrationLayer(props: { store: MarkupDraftStore; page: number; pageWidth: number; pageHeight: number; cssWidth: number }): React.JSX.Element | null {
	const line = React.useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
	if (!line || line.page !== props.page || line.kind !== 'measure' || line.points.length < 4) return null;
	const unitsPerPx = props.pageWidth / Math.max(1, props.cssWidth);
	const radius = 9 * unitsPerPx;
	const [x1, y1, x2, y2] = line.points;
	return (
		<svg className={`${styles.layer} ${styles.layerSelection}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
			<line x1={x1} y1={y1} x2={x2} y2={y2} className={styles.calibrationHalo} vectorEffect="non-scaling-stroke" />
			<line x1={x1} y1={y1} x2={x2} y2={y2} className={styles.calibrationLine} vectorEffect="non-scaling-stroke" />
			{[[x1, y1], [x2, y2]].map(([x, y], index) => (
				<g key={index}>
					<circle cx={x} cy={y} r={radius} className={styles.calibrationHandle} vectorEffect="non-scaling-stroke" />
					<line x1={x - radius} y1={y} x2={x + radius} y2={y} className={styles.calibrationCross} vectorEffect="non-scaling-stroke" />
					<line x1={x} y1={y - radius} x2={x} y2={y + radius} className={styles.calibrationCross} vectorEffect="non-scaling-stroke" />
				</g>
			))}
		</svg>
	);
}

export type MarkupTextEditorHandlers = {
	placeholders: { text: string; stampNumber: string; stampLabel: string };
	onChange: (text: string) => void;
	onCommit: () => void;
	/** The element whose height is saved as the markup's height when typing finishes. */
	setElement: (element: HTMLElement | null) => void;
};

type EditorProps<T extends TypedMarkup> = { markup: T; pageWidth: number; pageHeight: number; handlers: MarkupTextEditorHandlers };

function useEditorFocus(ref: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>): void {
	React.useEffect(() => {
		const element = ref.current;
		if (!element) return;
		element.focus({ preventScroll: true });
		const end = element.value.length;
		element.setSelectionRange(end, end);
		// On a phone the keyboard slides up over the lower half of the screen; bring the box back into view.
		const timer = window.setTimeout(() => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 300);
		return () => window.clearTimeout(timer);
	}, [ref]);
}

function useAutoGrow(ref: React.RefObject<HTMLTextAreaElement | null>, deps: readonly unknown[]): void {
	// Grow with the text instead of scrolling inside a tiny box.
	React.useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		element.style.height = 'auto';
		element.style.height = `${element.scrollHeight}px`;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, deps);
}

function commitOnKey(event: React.KeyboardEvent, handlers: MarkupTextEditorHandlers, enterCommits: boolean): void {
	if (event.key === 'Escape' || (event.key === 'Enter' && (enterCommits || event.ctrlKey || event.metaKey))) {
		event.preventDefault();
		event.stopPropagation();
		handlers.onCommit();
	}
}

function TextNoteEditor(props: EditorProps<TextMarkup>): React.JSX.Element {
	const { markup, handlers } = props;
	const elementRef = React.useRef<HTMLTextAreaElement | null>(null);
	const setRef = React.useCallback((element: HTMLTextAreaElement | null): void => {
		elementRef.current = element;
		handlers.setElement(element);
	}, [handlers]);
	useAutoGrow(elementRef, [markup.text, markup.fontSize, markup.w]);
	useEditorFocus(elementRef);
	return (
		<textarea
			ref={setRef}
			data-markup-text-editor="true"
			className={`${styles.textItem} ${styles.textItemBackground} ${styles.textEditor}`}
			style={textBoxStyle(markup, props.pageWidth, props.pageHeight)}
			value={markup.text}
			rows={1}
			placeholder={handlers.placeholders.text}
			spellCheck
			onChange={(event) => handlers.onChange(event.target.value)}
			onBlur={() => handlers.onCommit()}
			onKeyDown={(event) => commitOnKey(event, handlers, false)}
		/>
	);
}

function CalloutEditor(props: EditorProps<CalloutMarkup>): React.JSX.Element {
	const { markup, handlers } = props;
	const areaRef = React.useRef<HTMLTextAreaElement | null>(null);
	useAutoGrow(areaRef, [markup.text, markup.fontSize, markup.w]);
	useEditorFocus(areaRef);
	return (
		<>
			<svg className={`${styles.layer} ${styles.layerEditorShape}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
				<MarkupShape markup={markup} />
			</svg>
			<div
				ref={handlers.setElement}
				data-markup-text-editor="true"
				className={`${styles.textItem} ${styles.calloutBox} ${styles.boxEditor}`}
				style={calloutBoxStyle(markup, props.pageWidth, props.pageHeight)}
				// A press on the author line shouldn't take focus away from the text (which would save it).
				onMouseDown={(event) => {
					if (event.target !== areaRef.current) event.preventDefault();
				}}
			>
				<textarea
					ref={areaRef}
					className={styles.calloutTextarea}
					value={markup.text}
					rows={1}
					placeholder={handlers.placeholders.text}
					spellCheck
					onChange={(event) => handlers.onChange(event.target.value)}
					onBlur={() => handlers.onCommit()}
					onKeyDown={(event) => commitOnKey(event, handlers, false)}
				/>
				<div className={styles.markupFooter}>{markupFooterText(markup.author, markup.createdAt)}</div>
			</div>
		</>
	);
}

function StampEditor(props: EditorProps<StampMarkup>): React.JSX.Element {
	const { markup, handlers } = props;
	const inputRef = React.useRef<HTMLInputElement | null>(null);
	const definition = stampDefinition(markup.stamp);
	useEditorFocus(inputRef);
	return (
		<>
			<svg className={`${styles.layer} ${styles.layerEditorShape}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
				<StampShape markup={markup} hideMainText />
			</svg>
			<div
				data-markup-text-editor="true"
				className={styles.stampEditor}
				style={{
					left: percent(markup.x / props.pageWidth),
					top: percent(markup.y / props.pageHeight),
					width: percent(markup.w / props.pageWidth),
					height: percent(markup.h / props.pageHeight),
					color: markup.color,
					fontSize: scaledPx(markup.h * STAMP_LAYOUT.mainSize),
					borderRadius: scaledPx(markup.h * STAMP_LAYOUT.radius),
				}}
			>
				<div className={styles.stampEditorLine}>
					{definition.input === 'number' ? <span className={styles.stampEditorPrefix}>{`${markup.label} #`}</span> : null}
					<input
						ref={inputRef}
						className={styles.stampEditorInput}
						value={markup.text}
						placeholder={definition.input === 'number' ? handlers.placeholders.stampNumber : handlers.placeholders.stampLabel}
						autoComplete="off"
						enterKeyHint="done"
						spellCheck={definition.input !== 'number'}
						onChange={(event) => handlers.onChange(event.target.value)}
						onBlur={() => handlers.onCommit()}
						onKeyDown={(event) => commitOnKey(event, handlers, true)}
					/>
				</div>
			</div>
		</>
	);
}

/** Typing into a text note, callout or stamp, in place and at its real size, so what you type is what gets saved. */
export function MarkupTextEditor(props: EditorProps<TypedMarkup>): React.JSX.Element {
	const { markup } = props;
	if (markup.kind === 'callout') return <CalloutEditor {...props} markup={markup} />;
	if (markup.kind === 'stamp') return <StampEditor {...props} markup={markup} />;
	return <TextNoteEditor {...props} markup={markup} />;
}

/**
 * The rubber band while a marquee is being dragged out. One rect, on the page it started on —
 * a marquee doesn't span pages, because nothing you'd select across a page break shares a
 * coordinate system anyway.
 */
export function MarkupMarqueeLayer(props: { rect: { x: number; y: number; w: number; h: number }; pageWidth: number; pageHeight: number }): React.JSX.Element {
	return (
		<svg className={`${styles.layer} ${styles.layerSelection}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
			<rect x={props.rect.x} y={props.rect.y} width={props.rect.w} height={props.rect.h} className={styles.marquee} vectorEffect="non-scaling-stroke" />
		</svg>
	);
}

/**
 * The outline round a multi-selection: one box for the group, plus a light box per member so you
 * can see exactly what you caught. No handles — there is no single box to resize, and offering one
 * would imply a group resize that doesn't exist.
 */
export function MarkupGroupSelectionLayer(props: { items: readonly Markup[]; pageWidth: number; pageHeight: number; cssWidth: number }): React.JSX.Element | null {
	const outer = markupsBounds(props.items);
	if (!outer) return null;
	const unitsPerPx = props.pageWidth / Math.max(1, props.cssWidth);
	const pad = 4 * unitsPerPx;
	return (
		<svg className={`${styles.layer} ${styles.layerSelection}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
			{props.items.map((item) => {
				// A turned member is outlined round itself, turned, rather than round its page box.
				const bounds = turnedBox(item)?.box ?? markupBounds(item);
				return (
					<rect
						key={item.id}
						x={bounds.x - pad / 2}
						y={bounds.y - pad / 2}
						width={bounds.w + pad}
						height={bounds.h + pad}
						className={styles.groupMemberOutline}
						vectorEffect="non-scaling-stroke"
						transform={turnTransform(item)}
					/>
				);
			})}
			<rect
				x={outer.x - pad * 2}
				y={outer.y - pad * 2}
				width={outer.w + pad * 4}
				height={outer.h + pad * 4}
				className={styles.groupOutline}
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
}

/**
 * A group following the pointer mid-move. The real markups are hidden while this is up.
 *
 * Reads the group straight out of its store rather than taking it as a prop, so dragging twelve
 * markups repaints this one SVG instead of re-rendering the whole page component every frame —
 * the same reason MarkupDraftLayer works this way.
 */
export function MarkupGroupPreviewLayer(props: { store: MarkupGroupDraftStore; page: number; pageWidth: number; pageHeight: number; measure?: MeasureContext; opacity?: number }): React.JSX.Element | null {
	const items = React.useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
	const onThisPage = items.length > 0 && items[0].page === props.page;
	if (!onThisPage) return null;
	return (
		<svg className={`${styles.layer} ${styles.layerDraft}`} viewBox={`0 0 ${props.pageWidth} ${props.pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
			<g opacity={fade(props.opacity)}>
				{items.map((item) => <MarkupShape key={item.id} markup={item} measure={props.measure} />)}
				<MarkupLabels items={items} />
			</g>
		</svg>
	);
}
