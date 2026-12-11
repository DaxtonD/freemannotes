import React from 'react';
import { formatNeutralGroup, groupNeutrals } from './circuitCount';
import type { CircuitCountResult } from './useCircuitCount';
import styles from './CircuitCount.module.css';

// What the Count tool found in its box: the circuits, grouped by shared neutral, with a phase
// switch, a tap on any circuit to give it a neutral of its own, and Copy for pasting into a
// schedule or a note. The phase choice is this device's; neutral picks last as long as the card.

const PHASES_KEY = 'freemannotes.circuitCountPhases.v1';

function readPhases(): 1 | 3 {
	try {
		return window.localStorage.getItem(PHASES_KEY) === '1' ? 1 : 3;
	} catch {
		return 3;
	}
}

export function CircuitCountCard(props: {
	t: (key: string) => string;
	result: CircuitCountResult;
	onClose: () => void;
}): React.JSX.Element {
	const { t, result } = props;
	const [phases, setPhases] = React.useState<1 | 3>(readPhases);
	const [dedicated, setDedicated] = React.useState<ReadonlySet<string>>(() => new Set());
	const [copied, setCopied] = React.useState(false);

	const choosePhases = (next: 1 | 3): void => {
		setPhases(next);
		setCopied(false);
		try {
			window.localStorage.setItem(PHASES_KEY, String(next));
		} catch {
			// Storage blocked: it still holds while the card is open.
		}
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

	const copy = (): void => {
		void navigator.clipboard?.writeText(lines.join('\n')).then(() => setCopied(true), () => undefined);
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
				<ul className={styles.groups}>
					{lines.map((text) => <li key={text}>{text}</li>)}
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
