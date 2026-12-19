import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faCopy,
	faEllipsis,
	faGrip,
	faHand,
	faLayerGroup,
	faObjectGroup,
	faPaste,
	faRotate,
	faScissors,
	faShapes,
	faTrashCan,
	faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { CustomColorSwatch } from './CustomColorSwatch';
import { MarkupLayerMenu } from './MarkupLayerMenu';
import { MarkupSymbolLibrary } from './MarkupSymbolLibrary';
import type { MarkupToolbarProps } from './MarkupToolbar';
import { phoneSlots, type Slot, type SlotId } from './phoneSlots';
import { LayerChip, selectionContext, toolContext } from './markupToolbarContext';
import { HIGHLIGHTER_DOTS, LINE_STYLE_CHOICES, LineStyleIcon, PEN_DOTS, SHAPE_OPTIONS, ShapeIcon, StackIcon, TEXT_GLYPHS, toolEntry } from './markupToolbarParts';
import {
	MARKUP_FILL_COLORS,
	MARKUP_HIGHLIGHTER_COLORS,
	MARKUP_HIGHLIGHTER_WIDTHS,
	MARKUP_PEN_COLORS,
	MARKUP_PEN_WIDTHS,
	MARKUP_TEXT_SIZES,
	type MarkupTool,
} from './markupTypes';
import { useDirectTaps } from './useDirectTaps';
import base from './Markup.module.css';
import styles from './MarkupPhoneBar.module.css';

// A drawing's tool bar on a phone (his ask, 2026-12-18: "there is just so many toolbar options and
// I have to scroll to find what I want"; mockup approved the same day). One row that always fits:
// seven tools and a colour button. Everything else is one tap away and in full view:
//
// - tapping a tool that's already on opens its tray: every choice at once, with its name. What you
//   pick is what that spot on the bar is from then on;
// - the colour button opens one panel with colour, width, line and fill;
// - with something selected, the row swaps to what you can do with it, and the X swaps it back.
//
// A second, short row shows only when the tool or the selection has something of its own to say
// (the symbol library, a wire's route, the page scale, Finish for a polygon, a label).
//
// PDF markup on a phone still has the long bar (MarkupToolbar.tsx); both are built from
// markupToolbarParts.tsx and markupToolbarContext.tsx.

/** Which tray is up. The drawing holds this, so phone Back can close it like any other sheet. */
export type PhoneTray = 'draw' | 'shapes' | 'text' | 'symbol' | 'more' | 'style' | 'actions';

type Tile = { key: string; icon: React.ReactNode; label: string; active?: boolean; onPick: () => void };

type MarkupPhoneBarProps = MarkupToolbarProps & {
	tray: PhoneTray | null;
	onTrayChange: (tray: PhoneTray | null) => void;
	/** Lets go of what's selected, which brings the tools back. */
	onClearSelection: () => void;
};

export function MarkupPhoneBar(props: MarkupPhoneBarProps): React.JSX.Element {
	const { tool, styleControls, t, tray, onTrayChange, hasSelection } = props;
	const handActive = props.hand?.active ?? false;
	const slots = React.useMemo(() => phoneSlots(props.tools ?? []), [props.tools]);
	// Calibrating is part of measuring a length.
	const shownTool: MarkupTool = tool === 'calibrate' ? 'length' : tool;
	const activeSlot = handActive ? null : slots.find((slot) => slot.tools.includes(shownTool)) ?? null;
	const lastInSlotRef = React.useRef<Partial<Record<SlotId, MarkupTool>>>({});
	if (activeSlot) lastInSlotRef.current[activeSlot.id] = shownTool;

	const directTaps = useDirectTaps();
	const stackRef = React.useRef<HTMLDivElement | null>(null);
	const contextRowRef = React.useRef<HTMLDivElement | null>(null);
	const [libraryOpen, setLibraryOpen] = React.useState(false);
	React.useEffect(() => {
		if (tool !== 'symbol') setLibraryOpen(false);
	}, [tool]);
	const [layerMenuOpen, setLayerMenuOpen] = React.useState(false);
	const canMoveToLayer = (props.layers?.entries.length ?? 0) > 1 && hasSelection && props.canCopy;
	React.useEffect(() => {
		if (!canMoveToLayer) setLayerMenuOpen(false);
	}, [canMoveToLayer]);

	// A tray belongs to the row it came from: picking something, or letting go of it, swaps the row.
	const trayRef = React.useRef(tray);
	trayRef.current = tray;
	const closeTrayRef = React.useRef(() => onTrayChange(null));
	closeTrayRef.current = () => onTrayChange(null);
	React.useEffect(() => {
		if (trayRef.current && trayRef.current !== 'style') closeTrayRef.current();
	}, [hasSelection]);
	const styleGone = styleControls === null;
	React.useEffect(() => {
		if (styleGone && trayRef.current === 'style') closeTrayRef.current();
	}, [styleGone]);

	// Touching the page puts the tray away, and that same touch draws or moves the page as usual.
	React.useEffect(() => {
		if (!tray) return undefined;
		const onPress = (event: PointerEvent): void => {
			const target = event.target instanceof Element ? event.target : null;
			if (!target || stackRef.current?.contains(target)) return;
			if (target.closest('[data-drawing-canvas]')) closeTrayRef.current();
		};
		document.addEventListener('pointerdown', onPress, true);
		return () => document.removeEventListener('pointerdown', onPress, true);
	}, [tray]);

	// A hidden-layer notice rings the layer chip, the first thing in the second row: bring it into view.
	const layerPulse = props.layers?.pulse ?? 0;
	React.useEffect(() => {
		if (layerPulse) contextRowRef.current?.scrollTo({ left: 0 });
	}, [layerPulse]);

	const toggleTray = (next: PhoneTray): void => onTrayChange(tray === next ? null : next);
	const pickTool = (next: MarkupTool): void => {
		props.onToolChange(next);
		onTrayChange(null);
	};

	const shapeKindIcon = props.shapes ? SHAPE_OPTIONS.find((option) => option.kind === props.shapes?.kind) : undefined;
	const iconFor = (entry: MarkupTool): React.ReactNode => (entry === 'shape' && shapeKindIcon ? <ShapeIcon kind={shapeKindIcon.icon} /> : toolEntry(entry).icon);
	const nameFor = (entry: MarkupTool): string => t(entry === 'shape' && shapeKindIcon ? shapeKindIcon.labelKey : toolEntry(entry).labelKey);

	// ── What's in each tray ──
	const toolTile = (entry: MarkupTool): Tile => ({
		key: entry,
		icon: toolEntry(entry).icon,
		label: t(toolEntry(entry).labelKey),
		active: !handActive && shownTool === entry,
		onPick: () => pickTool(entry),
	});
	const marqueeTile: Tile = {
		key: 'marquee',
		icon: <FontAwesomeIcon icon={faObjectGroup} />,
		label: t('documents.markupMarquee'),
		active: !handActive && tool === 'select' && props.marqueeEnabled,
		onPick: () => {
			const on = !handActive && tool === 'select' && props.marqueeEnabled;
			props.onMarqueeEnabledChange(!on);
			pickTool('select');
		},
	};
	const pasteTiles: Tile[] = props.canPaste ? [{
		key: 'paste',
		icon: <FontAwesomeIcon icon={faPaste} />,
		label: t('documents.markupPaste'),
		onPick: () => {
			pickTool('select');
			props.onPaste();
		},
	}] : [];
	const tilesFor = (id: PhoneTray): { title: string; hint?: string; tiles: Tile[] } => {
		const toolsIn = (slotId: SlotId): readonly MarkupTool[] => slots.find((slot) => slot.id === slotId)?.tools ?? [];
		switch (id) {
			case 'shapes':
				return {
					title: t('documents.markupShapes'),
					hint: t('documents.markupTrayHint'),
					tiles: toolsIn('shapes').flatMap((entry): Tile[] => {
						const { shapes } = props;
						if (entry !== 'shape' || !shapes) return [toolTile(entry)];
						return SHAPE_OPTIONS.map((option) => ({
							key: option.kind,
							icon: <ShapeIcon kind={option.icon} />,
							label: t(option.labelKey),
							active: !handActive && shownTool === 'shape' && shapes.kind === option.kind,
							onPick: () => {
								shapes.onKindChange(option.kind);
								pickTool('shape');
							},
						}));
					}),
				};
			case 'symbol':
				return {
					title: t('documents.markupSymbols'),
					tiles: [
						{
							key: 'library',
							icon: <FontAwesomeIcon icon={faShapes} />,
							label: t('documents.markupSymbolLibrary'),
							onPick: () => {
								pickTool('symbol');
								setLibraryOpen(true);
							},
						},
						...toolsIn('symbol').filter((entry) => entry !== 'symbol').map(toolTile),
						...(props.wires?.onAddRails ? [{
							key: 'rails',
							icon: <ShapeIcon kind="rails" />,
							label: t('documents.markupAddRails'),
							onPick: () => {
								onTrayChange(null);
								props.wires?.onAddRails?.();
							},
						}] : []),
					],
				};
			case 'more':
				return { title: t('documents.markupMoreTools'), tiles: [...toolsIn('more').map(toolTile), marqueeTile, ...pasteTiles] };
			case 'actions':
				return {
					title: t('documents.markupMore'),
					tiles: [
						...(props.canCopy ? [{ key: 'cut', icon: <FontAwesomeIcon icon={faScissors} />, label: t('documents.markupCut'), onPick: () => { onTrayChange(null); props.onCut(); } }] : []),
						...pasteTiles,
						...(canMoveToLayer ? [{ key: 'layer', icon: <FontAwesomeIcon icon={faLayerGroup} />, label: t('documents.markupMoveToLayer'), onPick: () => { onTrayChange(null); setLayerMenuOpen(true); } }] : []),
						marqueeTile,
					],
				};
			case 'text':
			case 'draw':
			default:
				return { title: t(id === 'text' ? 'documents.markupText' : 'documents.markupDraw'), tiles: toolsIn(id === 'text' ? 'text' : 'draw').map(toolTile) };
		}
	};

	// ── The row ──
	const pressSlot = (slot: Slot): void => {
		if (slot.id === 'more') {
			toggleTray('more');
			return;
		}
		if (slot !== activeSlot) {
			// Coming back to Select means picking one thing, not whatever it was last left doing.
			if (slot.id === 'select') props.onMarqueeEnabledChange(false);
			pickTool(lastInSlotRef.current[slot.id] ?? slot.tools[0]);
			return;
		}
		if (slot.id === 'select') props.onMarqueeEnabledChange(false);
		else if (slot.id !== 'bucket' && tilesFor(slot.id).tiles.length > 1) toggleTray(slot.id);
	};
	const slotButton = (slot: Slot): React.JSX.Element => {
		const active = slot === activeSlot;
		const last = lastInSlotRef.current[slot.id];
		const shown = active ? shownTool : last ?? slot.tools[0];
		// More shows its own icon until one of its tools is the one that's out.
		const isMore = slot.id === 'more';
		const marquee = slot.id === 'select' && active && props.marqueeEnabled;
		const hasTray = slot.id === 'draw' || slot.id === 'shapes' || slot.id === 'symbol';
		const name = isMore && !active ? t('documents.markupMoreTools') : marquee ? t('documents.markupMarquee') : nameFor(shown);
		return (
			<button
				key={slot.id}
				type="button"
				className={`${styles.slot}${active ? ` ${styles.slotActive}` : tray === slot.id ? ` ${styles.slotOpen}` : ''}`}
				aria-pressed={active}
				aria-expanded={hasTray || isMore ? tray === slot.id : undefined}
				aria-label={name}
				onClick={() => pressSlot(slot)}
				data-phone-slot={slot.id}
			>
				{isMore && !active ? <FontAwesomeIcon icon={faGrip} /> : marquee ? <FontAwesomeIcon icon={faObjectGroup} /> : iconFor(shown)}
				{hasTray ? <span className={styles.corner} aria-hidden="true" /> : null}
			</button>
		);
	};

	// ── The colour button and its panel ──
	const family = styleControls?.family ?? 'pen';
	const inkless = family === 'bucket';
	const chipColor = styleControls ? (inkless ? styleControls.fill ?? null : styleControls.color) : null;
	const styleButton = (
		<button
			type="button"
			className={`${styles.styleButton}${tray === 'style' ? ` ${styles.styleButtonOpen}` : ''}`}
			disabled={!styleControls}
			aria-expanded={tray === 'style'}
			aria-label={t('documents.markupStyleButton')}
			onClick={() => toggleTray('style')}
			data-phone-style=""
		>
			<span className={`${styles.styleDot}${chipColor ? '' : ` ${base.swatchNone}`}`} style={chipColor ? { background: chipColor } : undefined} aria-hidden="true" />
		</button>
	);
	const colors = family === 'highlighter' ? MARKUP_HIGHLIGHTER_COLORS : MARKUP_PEN_COLORS;
	const sizes: readonly number[] = family === 'highlighter' ? MARKUP_HIGHLIGHTER_WIDTHS : family === 'text' ? MARKUP_TEXT_SIZES : family === 'colors' || inkless ? [] : MARKUP_PEN_WIDTHS;
	const sizeLabel = t(family === 'text' ? 'documents.markupTextSize' : 'documents.markupWidth');
	const swatch = (color: string, label: string, on: boolean, pick: () => void, none = false): React.JSX.Element => (
		<button
			key={color || 'none'}
			type="button"
			role="radio"
			aria-checked={on}
			aria-label={label}
			className={`${base.swatch} ${styles.swatch}${none ? ` ${base.swatchNone}` : ''}${on ? ` ${base.swatchActive}` : ''}`}
			style={none ? undefined : { background: color }}
			onClick={pick}
		/>
	);
	const choice = (key: string, label: string, on: boolean, pick: () => void, inside: React.ReactNode, role: 'radio' | 'toggle' = 'radio'): React.JSX.Element => (
		<button
			key={key}
			type="button"
			{...(role === 'radio' ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })}
			aria-label={label}
			className={`${styles.choice}${on ? ` ${styles.choiceActive}` : ''}`}
			onClick={pick}
		>
			{inside}
		</button>
	);
	const section = (key: string, title: string, inside: React.ReactNode): React.JSX.Element => (
		<div key={key} className={styles.section}>
			<div className={styles.sectionTitle} aria-hidden="true">{title}</div>
			<div className={styles.sectionRow} role="radiogroup" aria-label={title}>{inside}</div>
		</div>
	);
	const stylePanel = styleControls ? (
		<>
			{!inkless ? section('colors', t('documents.markupColor'), (
				<>
					{colors.map((color, index) => swatch(color, `${t('documents.markupColor')} ${index + 1}`, styleControls.color === color, () => props.onStyleChange({ color })))}
					<CustomColorSwatch
						t={t}
						slot={family === 'highlighter' ? 'highlighter' : 'pen'}
						value={styleControls.color}
						palette={colors}
						onPick={(color) => props.onStyleChange({ color })}
						className={`${base.swatch} ${styles.swatch}`}
						activeClassName={base.swatchActive}
					/>
				</>
			)) : null}
			{sizes.length > 0 || styleControls.dash !== undefined ? (
				<div className={styles.pair}>
					{sizes.length > 0 ? section('sizes', sizeLabel, sizes.map((size, index) => choice(String(size), `${sizeLabel} ${index + 1}`, styleControls.size === size, () => props.onStyleChange({ size }), (
						family === 'text'
							? <span className={base.sizeGlyph} style={{ fontSize: TEXT_GLYPHS[index] }}>A</span>
							: (
								<span
									className={base.widthDot}
									style={{
										width: (family === 'highlighter' ? HIGHLIGHTER_DOTS : PEN_DOTS)[index],
										height: (family === 'highlighter' ? HIGHLIGHTER_DOTS : PEN_DOTS)[index],
										opacity: family === 'highlighter' ? 0.7 : 1,
									}}
								/>
							)
					)))) : null}
					{styleControls.dash !== undefined ? section('dash', t('documents.markupLineStyle'), LINE_STYLE_CHOICES.map((entry) => (
						choice(entry.dash ?? 'solid', t(entry.labelKey), styleControls.dash === entry.dash, () => props.onStyleChange({ dash: entry.dash }), <LineStyleIcon dash={entry.dash} />)
					))) : null}
				</div>
			) : null}
			{styleControls.fill !== undefined ? section('fill', t('documents.markupFill'), (
				<>
					{swatch('', t('documents.markupNoFill'), styleControls.fill === null, () => props.onStyleChange({ fill: null }), true)}
					{MARKUP_FILL_COLORS.map((color, index) => swatch(color, `${t('documents.markupFill')} ${index + 1}`, styleControls.fill === color, () => props.onStyleChange({ fill: color })))}
					<CustomColorSwatch
						t={t}
						slot="fill"
						value={styleControls.fill ?? ''}
						palette={MARKUP_FILL_COLORS}
						onPick={(color) => props.onStyleChange({ fill: color })}
						className={`${base.swatch} ${styles.swatch}`}
						activeClassName={base.swatchActive}
					/>
				</>
			)) : null}
			{styleControls.rounded !== undefined ? (
				<button
					type="button"
					aria-pressed={styleControls.rounded}
					className={`${styles.wideChoice}${styleControls.rounded ? ` ${styles.choiceActive}` : ''}`}
					onClick={() => props.onStyleChange({ rounded: !styleControls.rounded })}
				>
					<ShapeIcon kind="roundedRect" />
					<span>{t('documents.markupRoundedCorners')}</span>
				</button>
			) : null}
		</>
	) : null;

	const opened = tray && tray !== 'style' ? tilesFor(tray) : null;
	const trayTitle = tray === 'style' ? t('documents.markupStyle') : opened?.title ?? '';
	const trayNode = tray && (opened || stylePanel) ? (
		<section className={styles.tray} aria-label={trayTitle} data-phone-tray={tray}>
			<div className={styles.trayHead}>
				<h2 className={styles.trayTitle}>{trayTitle}</h2>
				{opened?.hint ? <span className={styles.trayHint}>{opened.hint}</span> : null}
			</div>
			{opened ? (
				<div className={styles.tiles}>
					{opened.tiles.map((tile) => (
						<button key={tile.key} type="button" aria-pressed={tile.active ?? undefined} className={`${styles.tile}${tile.active ? ` ${styles.tileActive}` : ''}`} onClick={tile.onPick}>
							<span className={styles.tileIcon}>{tile.icon}</span>
							<span className={styles.tileLabel}>{tile.label}</span>
						</button>
					))}
				</div>
			) : stylePanel}
		</section>
	) : null;

	// ── The short second row ──
	const layers = props.layers;
	const showChip = layers !== null && (layers.entries.length > 1 || (layers.hiddenCount ?? 0) > 0);
	const context: React.ReactNode[] = [
		...(showChip ? [<LayerChip key="layer" layers={layers} pulse={layerPulse} compact t={t} />] : []),
		// The Hand has no tool out, so nothing of the last one's to show.
		...(handActive ? [] : toolContext(props, { libraryOpen, onLibraryOpenChange: setLibraryOpen, hideShapeKinds: true })),
		...(handActive ? [] : selectionContext(props)),
	];

	const action = (key: string, icon: React.ReactNode, text: string, label: string, onPress: () => void, extra = ''): React.JSX.Element => (
		<button key={key} type="button" className={`${styles.action}${extra}`} aria-label={label} onClick={onPress} data-phone-action={key}>
			{icon}
			<span className={styles.actionText} aria-hidden="true">{text}</span>
		</button>
	);

	return (
		<div
			ref={stackRef}
			className={styles.stack}
			role="toolbar"
			aria-label={t('documents.markupTools')}
			{...directTaps}
			// A press on the bar shouldn't pull focus out of a text note being typed.
			onMouseDown={(event) => {
				if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
			}}
		>
			{context.length > 0 ? <div ref={contextRowRef} className={styles.context}>{context}</div> : null}
			<div className={styles.rowWrap}>
				{trayNode}
				{hasSelection ? (
					<div className={styles.row} data-phone-row="selection">
						<button type="button" className={styles.slot} aria-label={t('documents.markupDeselect')} onClick={props.onClearSelection}>
							<FontAwesomeIcon icon={faXmark} />
						</button>
						<span className={styles.rule} aria-hidden="true" />
						{props.canRotate ? action('rotate', <FontAwesomeIcon icon={faRotate} />, t('documents.markupRotate'), t('documents.markupRotate'), props.onRotateSelection) : null}
						{props.canCopy ? action('copy', <FontAwesomeIcon icon={faCopy} />, t('documents.markupCopy'), t('documents.markupCopy'), props.onCopy) : null}
						{props.canCopy && props.onRestack ? action('front', <StackIcon front />, t('documents.markupFrontShort'), t('documents.markupBringToFront'), () => props.onRestack?.('front')) : null}
						{props.canCopy && props.onRestack ? action('back', <StackIcon front={false} />, t('documents.markupBackShort'), t('documents.markupSendToBack'), () => props.onRestack?.('back')) : null}
						{action('delete', <FontAwesomeIcon icon={faTrashCan} />, t('documents.markupDeleteShort'), t('documents.markupDelete'), props.onDeleteSelection, ` ${styles.actionDanger}`)}
						{action('more', <FontAwesomeIcon icon={faEllipsis} />, t('documents.markupMore'), t('documents.markupMore'), () => toggleTray('actions'))}
						{styleButton}
					</div>
				) : (
					<div className={styles.row} data-phone-row="tools">
						{props.hand ? (
							<button
								type="button"
								className={`${styles.slot}${handActive ? ` ${styles.slotActive}` : ''}`}
								aria-pressed={handActive}
								aria-label={t('documents.markupHand')}
								onClick={() => {
									onTrayChange(null);
									props.hand?.onSelect();
								}}
							>
								<FontAwesomeIcon icon={faHand} />
							</button>
						) : null}
						{slots.map(slotButton)}
						{styleButton}
					</div>
				)}
			</div>
			{tool === 'symbol' && libraryOpen ? (
				<MarkupSymbolLibrary
					placement="bottom"
					selectedId={props.symbolId}
					isCoarsePointer
					t={t}
					onPick={(id) => {
						props.onSymbolChange(id);
						setLibraryOpen(false);
					}}
					onClose={() => setLibraryOpen(false)}
				/>
			) : null}
			{layerMenuOpen && canMoveToLayer && layers ? (
				<MarkupLayerMenu
					placement="bottom"
					targets={layers.entries.filter((entry) => entry.id !== layers.activeId)}
					t={t}
					onPick={(layerId) => {
						setLayerMenuOpen(false);
						layers.onMoveSelection(layerId);
					}}
					onClose={() => setLayerMenuOpen(false)}
				/>
			) : null}
			{props.panel ?? null}
		</div>
	);
}
