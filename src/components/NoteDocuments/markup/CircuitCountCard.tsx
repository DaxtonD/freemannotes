import React from 'react';
import { formatNeutralGroup, groupNeutrals } from './circuitCount';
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

// What the Count tool found in its box: the circuits, grouped by shared neutral, with a phase
// switch, phase colours, a tap on any circuit to give it a neutral of its own, and Copy for
// pasting into a text, a callout or a schedule. Phases and colours are this device's; neutral
// picks last as long as the card.

const SCHEME_LABEL_KEYS: Record<CircuitColorScheme | 'off', string> = {
	ca: 'documents.circuitColorsCanada',
	us208: 'documents.circuitColorsUs208',
	us480: 'documents.circuitColorsUs480',
	iec: 'documents.circuitColorsIec',
	off: 'documents.circuitColorsOff',
};

const escapeHtml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function CircuitCountCard(props: {
	t: (key: string) => string;
	result: CircuitCountResult;
	onClose: () => void;
}): React.JSX.Element {
	const { t, result } = props;
	const [phases, setPhases] = React.useState<1 | 3>(readCircuitPhases);
	const [scheme, setScheme] = React.useState<CircuitColorScheme | 'off'>(readCircuitScheme);
	const [dedicated, setDedicated] = React.useState<ReadonlySet<string>>(() => new Set());
	const [copied, setCopied] = React.useState(false);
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

	const circuits = result.status === 'done' ? result.circuits : [];
	const lines = React.useMemo(() => groupNeutrals(circuits, phases, dedicated).map(formatNeutralGroup), [circuits, dedicated, phases]);

	// Plain text for a markup text or callout (which colours it again from the scheme it saves),
	// and coloured HTML alongside for Word, email and anything else that keeps colour.
	const copy = (): void => {
		const plain = lines.join('\n');
		const html = lines.map((line) => circuitLineSegments(line, colors)
			.map((segment) => (segment.color ? `<span style="color:${segment.color}">${escapeHtml(segment.text)}</span>` : escapeHtml(segment.text)))
			.join('')).join('<br>');
		const done = (): void => setCopied(true);
		const clipboard = navigator.clipboard;
		if (!clipboard) return;
		if (typeof ClipboardItem !== 'undefined' && clipboard.write) {
			clipboard.write([new ClipboardItem({
				'text/plain': new Blob([plain], { type: 'text/plain' }),
				'text/html': new Blob([html], { type: 'text/html' }),
			})]).then(done, () => clipboard.writeText(plain).then(done, () => undefined));
			return;
		}
		clipboard.writeText(plain).then(done, () => undefined);
	};

	let body: React.ReactNode;
	if (result.status === 'reading') {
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
							disabled={circuit.numbers.length > 1}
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
				<button type="button" className={styles.copy} onClick={copy}>
					{copied ? t('documents.circuitCountCopied') : t('documents.circuitCountCopy')}
				</button>
			</>
		);
	}

	return (
		<section className={styles.card} aria-label={t('documents.circuitCountTitle')}>
			<header className={styles.header}>
				<h2 className={styles.title}>{t('documents.circuitCountTitle')}</h2>
				<button type="button" className={styles.close} aria-label={t('documents.circuitCountClose')} onClick={props.onClose}>
					×
				</button>
			</header>
			{body}
		</section>
	);
}
