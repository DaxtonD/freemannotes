import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faDeleteLeft, faEyeSlash, faRotateRight, faRulerCombined, faShapes } from '@fortawesome/free-solid-svg-icons';
import { MARKUP_STAMPS, isPointShape } from './markupTypes';
import { SymbolGlyph, symbolById, symbolName, type SymbolDefinition } from './markupSymbols';
import { SymbolLabelField } from './SymbolLabelField';
import { MAX_RAIL_LABEL } from './rails';
import { CLOUD_SHAPE_OPTIONS, SHAPE_OPTIONS, ShapeIcon, chipColor } from './markupToolbarParts';
import type { MarkupToolbarProps } from './MarkupToolbar';
import layerStyles from './MarkupLayers.module.css';
import hiddenStyles from './HiddenLayers.module.css';
import styles from './Markup.module.css';

// The controls that belong to the tool that's out (a cloud's shape, a wire's route, the symbol
// library, the page scale, Finish for a polygon) or to what's selected (a symbol's label, the
// rails' labels). Both tool bars show them in the row next to their tools.

/** Each is keyed, so a caller can drop them straight into a row. */
export function toolContext(props: MarkupToolbarProps, ctx: {
	libraryOpen: boolean;
	onLibraryOpenChange: (open: boolean) => void;
	/** The shape is picked somewhere else (the phone bar's tray): only Finish and Remove last point. */
	hideShapeKinds?: boolean;
}): React.ReactNode[] {
	const { tool, t, isCoarsePointer } = props;
	const label = (key: string, shortcut: string): string => (isCoarsePointer ? t(key) : `${t(key)} (${shortcut})`);
	const nodes: React.ReactNode[] = [];
	if (tool === 'cloud') {
		nodes.push(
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
		const placing = isPointShape(shapes.kind) && shapes.polyPoints > 0;
		if (!ctx.hideShapeKinds || placing) nodes.push(
			<div key="shape-kind" className={styles.group} role="radiogroup" aria-label={t('documents.markupShapes')}>
				{(ctx.hideShapeKinds ? [] : SHAPE_OPTIONS).map((option) => (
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
				{placing ? (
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
		nodes.push(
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
				nodes.push(
				<button key="add-rails" type="button" className={styles.libraryButton} onClick={onAddRails} title={t('documents.markupAddRailsHint')}>
					<ShapeIcon kind="rails" />
					<span>{t('documents.markupAddRails')}</span>
				</button>,
			);
		}
	}
	if (tool === 'stamp') {
		nodes.push(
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
		// The library button, then the recently used symbols (or just the current one, first time).
		const recent = (props.recentSymbols.length > 0 ? props.recentSymbols : [props.symbolId])
			.map((id) => symbolById(id))
			.filter((definition): definition is SymbolDefinition => definition !== null);
		nodes.push(
			<div key="symbols" className={styles.group}>
				<button
					type="button"
					data-symbol-library-toggle="true"
					className={`${styles.libraryButton}${ctx.libraryOpen ? ` ${styles.libraryButtonActive}` : ''}`}
					onClick={() => ctx.onLibraryOpenChange(!ctx.libraryOpen)}
					aria-expanded={ctx.libraryOpen}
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
		nodes.push(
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
	return nodes;
}

/** A selected symbol's label, or a selected rail pair's labels, transformer and Renumber. */
export function selectionContext(props: MarkupToolbarProps): React.ReactNode[] {
	const { styleControls, t } = props;
	const nodes: React.ReactNode[] = [];
	if (!styleControls) return nodes;
	const rails = styleControls.rails;
	if (rails) {
			nodes.push(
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
			nodes.push(
			<div key="label" className={styles.group}>
				<SymbolLabelField t={t} value={symbolLabel} onCommit={(label) => props.onStyleChange({ label })} />
			</div>,
		);
	}
	return nodes;
}

/** Names the layer being drawn on and opens the Layers panel; says how many layers are hidden, whenever any are. */
export function LayerChip(props: {
	layers: NonNullable<MarkupToolbarProps['layers']>;
	/** Changes to play the ring (a collaborator's work landed on a layer you've hidden). 0: no ring. */
	pulse: number;
	/** Just the number of hidden layers, no word: a phone's row is short of room. */
	compact: boolean;
	chipRef?: React.Ref<HTMLButtonElement>;
	t: (key: string) => string;
}): React.JSX.Element | null {
	const { layers, t } = props;
	const activeLayer = layers.entries.find((entry) => entry.id === layers.activeId) ?? null;
	if (!activeLayer) return null;
	// Hidden layers stay on the chip for as long as there are any, so a layer you hid last week
	// is never out of sight and out of mind (the reason a coworker's work once went unseen).
	const hiddenCount = layers.hiddenCount ?? 0;
	const hiddenText = hiddenCount === 1
		? t('documents.markupLayersHiddenOne')
		: t('documents.markupLayersHiddenMany').replace('{n}', String(hiddenCount));
	const chipLabel = t('documents.markupLayerChip').replace('{name}', activeLayer.name) + (hiddenCount > 0 ? ` (${hiddenText})` : '');
	return (
		<button
			ref={props.chipRef}
			type="button"
			className={`${styles.libraryButton} ${hiddenStyles.chipHost}`}
			onClick={layers.onOpen}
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
					<span key={props.pulse} className={`${hiddenStyles.chipHiddenIcon}${props.pulse ? ` ${hiddenStyles.chipHiddenIconPop}` : ''}`}>
						<FontAwesomeIcon icon={faEyeSlash} />
					</span>
					{/* Phones: just the number, the row is short of room. The label says the rest. */}
					<span>{props.compact ? hiddenCount : hiddenText}</span>
				</span>
			) : null}
			{props.pulse ? <span key={props.pulse} className={hiddenStyles.ring} aria-hidden="true" /> : null}
		</button>
	);
}
