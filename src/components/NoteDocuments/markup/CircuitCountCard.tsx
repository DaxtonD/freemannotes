import React from 'react';
import { circuitTables, formatNeutralGroup, groupNeutrals, type CircuitTable, type PageBox } from './circuitCount';
import {
	CIRCUIT_COLOR_SCHEME_IDS,
	circuitLineSegments,
	circuitNumberColor,
	readCircuitPhases,
	readCircuitScheme,
	saveCircuitPhases,
	saveCircuitScheme,
} from './circuitColors';
import type { CircuitColorScheme, CircuitColors } from './markupTypes';
import type { CircuitCountResult } from './useCircuitCount';
import styles from './CircuitCount.module.css';

// What the Count tool picked: the circuits, grouped by shared neutral, with a phase switch, phase
// colours, and a tap on any circuit for a neutral of its own. Each power source gets a table on
// the sheet beside the area, kept in step with the card while it's open (his ask: tables, not a
// Copy button). Without the right to edit the document there are no tables, so it's Copy instead.

export type CountTablesInput = { resultId: number; page: number; bounds: PageBox; tables: CircuitTable[]; colors: CircuitColors | null };

const SCHEME_LABEL_KEYS: Record<CircuitColorScheme | 'off', string> = {
	ca: 'documents.circuitColorsCanada',
	us208: 'documents.circuitColorsUs208',
	us480: 'documents.circuitColorsUs480',
	iec: 'documents.circuitColorsIec',
	off: 'documents.circuitColorsOff',
};

export function CircuitCountCard(props: {
	t: (key: string) => string;
	result: CircuitCountResult | null;
	/** Points so far in a shape being tapped out; 0 when none. */
	shapePoints: number;
	onFinishShape: () => void;
	onCancelShape: () => void;
	onClose: () => void;
	/** Whether the sheets overlaid on the page are counted too; the switch only shows when there are some. */
	includeOverlays: boolean;
	/** New areas add to what's picked (Shift does the same with a keyboard). */
	addMode: boolean;
	onAddMode: (add: boolean) => void;
	onIncludeOverlays: (include: boolean) => void;
	/** Absent when tables can't be added (no editing rights): Copy shows instead. */
	onTables?: (input: CountTablesInput) => void;
	onRemoveTables?: (resultId: number) => void;
}): React.JSX.Element {
	const { t, result, onTables, onRemoveTables } = props;
	const [phases, setPhases] = React.useState<1 | 3>(readCircuitPhases);
	const [scheme, setScheme] = React.useState<CircuitColorScheme | 'off'>(readCircuitScheme);
	const [dedicated, setDedicated] = React.useState<ReadonlySet<string>>(() => new Set());
	const [tablesOn, setTablesOn] = React.useState(true);
	const [copied, setCopied] = React.useState(false);
	const [collapsed, setCollapsed] = React.useState(false);
	const colors: CircuitColors | null = scheme === 'off' ? null : { scheme, phases };

	const choosePhases = (next: 1 | 3): void => {
		setPhases(next);
		setCopied(false);
		saveCircuitPhases(next);
	};
	const chooseScheme = (next: CircuitColorScheme | 'off'): void => {
		setScheme(next);
		setCopied(false);
		saveCircuitScheme(next);
	};
	const toggleDedicated = (key: string): void => {
		setCopied(false);
		setDedicated((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const done = result?.status === 'done' ? result : null;
	const circuits = React.useMemo(() => done?.circuits ?? [], [done]);
	const groups = React.useMemo(() => groupNeutrals(circuits, phases, dedicated), [circuits, dedicated, phases]);
	const lines = React.useMemo(() => groups.map(formatNeutralGroup), [groups]);
	const tables = React.useMemo(() => circuitTables(groups), [groups]);

	// The tables on the sheet follow the card: added, changed, or taken away.
	const resultId = done?.id ?? null;
	const page = done?.page ?? 0;
	const bounds = done?.bounds ?? null;
	const colorScheme = colors?.scheme ?? null;
	React.useEffect(() => {
		if (resultId === null || !bounds || !onTables) return;
		if (!tablesOn || tables.length === 0) {
			onRemoveTables?.(resultId);
			return;
		}
		onTables({ resultId, page, bounds, tables, colors: colorScheme ? { scheme: colorScheme, phases } : null });
	}, [bounds, colorScheme, onRemoveTables, onTables, page, phases, resultId, tables, tablesOn]);

	const copy = (): void => {
		void navigator.clipboard?.writeText(lines.join('\n')).then(() => setCopied(true), () => undefined);
	};

	let body: React.ReactNode;
	// A shape being tapped out takes over the card until it's finished or cancelled.
	if (!result || props.shapePoints > 0) {
		body = (
			<>
				<p className={styles.note}>{t('documents.circuitCountShape').replace('{count}', String(props.shapePoints))}</p>
				<div className={styles.phases}>
					<button type="button" className={styles.phase} onClick={props.onCancelShape}>{t('documents.circuitCountShapeCancel')}</button>
					<button type="button" className={styles.copy} disabled={props.shapePoints < 3} onClick={props.onFinishShape}>{t('documents.circuitCountShapeDone')}</button>
				</div>
			</>
		);
	} else if (result.status === 'reading') {
		body = <p className={styles.note}>{t('documents.circuitCountReading')}</p>;
	} else if (!result.hasText) {
		body = <p className={styles.note}>{t('documents.circuitCountNoText')}</p>;
	} else if (circuits.length === 0) {
		body = <p className={styles.note}>{t('documents.circuitCountNone')}</p>;
	} else {
		body = (
			<>
				<p className={styles.note}>
					{t('documents.circuitCountSummary').replace('{circuits}', String(circuits.length)).replace('{labels}', String(result.labels))}
				</p>
				<div className={styles.phases} role="group" aria-label={t('documents.circuitCountPhases')}>
					<button type="button" aria-pressed={phases === 1} className={styles.phase} onClick={() => choosePhases(1)}>
						{t('documents.circuitCountSinglePhase')}
					</button>
					<button type="button" aria-pressed={phases === 3} className={styles.phase} onClick={() => choosePhases(3)}>
						{t('documents.circuitCountThreePhase')}
					</button>
				</div>
				<label className={styles.scheme}>
					<span>{t('documents.circuitColorsLabel')}</span>
					<select value={scheme} onChange={(event) => chooseScheme(event.target.value as CircuitColorScheme | 'off')}>
						{[...CIRCUIT_COLOR_SCHEME_IDS, 'off' as const].map((id) => (
							<option key={id} value={id}>{t(SCHEME_LABEL_KEYS[id])}</option>
						))}
					</select>
				</label>
				<ul className={styles.groups}>
					{lines.map((text) => (
						<li key={text}>
							{circuitLineSegments(text, colors).map((segment, index) => (
								<React.Fragment key={index}>{segment.color ? <span style={{ color: segment.color }}>{segment.text}</span> : segment.text}</React.Fragment>
							))}
						</li>
					))}
				</ul>
				<p className={styles.hint}>{t('documents.circuitCountDedicatedHint')}</p>
				<div className={styles.chips}>
					{circuits.map((circuit) => (
						<button
							key={circuit.key}
							type="button"
							className={styles.chip}
							aria-pressed={dedicated.has(circuit.key)}
							onClick={() => toggleDedicated(circuit.key)}
						>
							{colors ? circuit.numbers.map((number) => (
								<span key={number} className={styles.dot} style={{ background: circuitNumberColor(number, colors) }} aria-hidden="true" />
							)) : null}
							<span>{circuit.key}</span>
							{circuit.count > 1 ? <span className={styles.chipCount}>×{circuit.count}</span> : null}
							{dedicated.has(circuit.key) ? <span className={styles.chipOwn}>{t('documents.circuitCountOwnNeutral')}</span> : null}
						</button>
					))}
				</div>
				{onTables ? (
					<button type="button" className={styles.copy} aria-pressed={tablesOn} onClick={() => setTablesOn((on) => !on)}>
						{tablesOn ? t('documents.circuitCountRemoveTables') : t('documents.circuitCountAddTables')}
					</button>
				) : (
					<button type="button" className={styles.copy} onClick={copy}>
						{copied ? t('documents.circuitCountCopied') : t('documents.circuitCountCopy')}
					</button>
				)}
			</>
		);
	}

	return (
		<section className={styles.card} aria-label={t('documents.circuitCountTitle')}>
			<header className={styles.header}>
				<h2 className={styles.title}>{t('documents.circuitCountTitle')}</h2>
				{/* Folds the card down to its title, so it stops covering the sheet on a phone. */}
				<button
					type="button"
					className={styles.close}
					aria-expanded={!collapsed}
					aria-label={collapsed ? t('documents.circuitCountExpand') : t('documents.circuitCountCollapse')}
					onClick={() => setCollapsed((value) => !value)}
				>
					{collapsed ? '▴' : '▾'}
				</button>
				<button type="button" className={styles.close} aria-label={t('documents.circuitCountClose')} onClick={props.onClose}>
					×
				</button>
			</header>
			{collapsed ? null : (
				<>
					{done && props.shapePoints === 0 ? (
						<button type="button" className={styles.phase} aria-pressed={props.addMode} onClick={() => props.onAddMode(!props.addMode)}>
							{t('documents.circuitCountAddMode')}
						</button>
					) : null}
					{done && done.overlays > 0 && props.shapePoints === 0 ? (
						<label className={styles.overlays}>
							<input type="checkbox" checked={props.includeOverlays} onChange={(event) => props.onIncludeOverlays(event.target.checked)} />
							<span>{t('documents.circuitCountOverlays').replace('{count}', String(done.overlays))}</span>
						</label>
					) : null}
					{body}
					<p className={styles.hint}>{t('documents.circuitCountHowTo')}</p>
				</>
			)}
		</section>
	);
}
