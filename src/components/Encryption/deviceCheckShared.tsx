import React from 'react';
import { useBackButtonTarget } from '../../core/backButtonLayer';
import type { FlowSnapshot } from '../../core/e2ee/pairingFlow';
import styles from './DeviceCheck.module.css';

// What both sides of the check between two of your devices share: words with blanks, following a
// flow, being woken when the other device moved, and the dialog's frame.

/** The window event App fires when /ws/metadata says a check between your devices moved on. */
export const PAIRING_NEWS_EVENT = 'freemannotes:e2ee-pairing';

export function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

/** Workspace names in quotes, as a list in the page's language: “Family”, or “Family” and “Trip”. */
export function listNames(names: readonly string[]): string {
	const quoted = names.map((name) => `\u201c${name}\u201d`);
	// Not in this project's TypeScript lib yet; every browser the app supports has it.
	const ListFormat = (Intl as unknown as { ListFormat?: new (locale?: string, options?: { type: 'conjunction' }) => { format(list: string[]): string } }).ListFormat;
	if (!ListFormat) return quoted.join(', ');
	try {
		const lang = typeof document !== 'undefined' ? document.documentElement.lang : '';
		return new ListFormat(lang || undefined, { type: 'conjunction' }).format(quoted);
	} catch {
		return quoted.join(', ');
	}
}

/** `text` with `{key}` replaced by a node (a name in bold), the rest as plain text. */
export function fillNode(text: string, key: string, node: React.ReactNode): React.ReactNode {
	const [before, ...rest] = text.split(`{${key}}`);
	if (rest.length === 0) return text;
	return <>{before}{node}{rest.join(`{${key}}`)}</>;
}

type Followable<State> = { subscribe: (listener: () => void) => () => void; getSnapshot: () => FlowSnapshot<State> };

export function useFlowSnapshot<State>(flow: Followable<State> | null): FlowSnapshot<State> | null {
	const subscribe = React.useCallback((listener: () => void) => (flow ? flow.subscribe(listener) : () => undefined), [flow]);
	const read = React.useCallback(() => (flow ? flow.getSnapshot() : null), [flow]);
	return React.useSyncExternalStore(subscribe, read, read);
}

/**
 * Calls `wake` when the other device may have moved: the server's nudge, coming back online, or the
 * page being shown again (a phone that slept missed the nudge). The flow's own poll covers the rest,
 * so nothing here waits on a timer.
 */
export function useWakeOnPairingNews(enabled: boolean, wake: () => void): void {
	const wakeRef = React.useRef(wake);
	wakeRef.current = wake;
	React.useEffect(() => {
		if (!enabled) return;
		const run = () => wakeRef.current();
		const onVisible = () => { if (document.visibilityState === 'visible') run(); };
		window.addEventListener(PAIRING_NEWS_EVENT, run);
		window.addEventListener('online', run);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener(PAIRING_NEWS_EVENT, run);
			window.removeEventListener('online', run);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, [enabled]);
}

export function timeOf(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/**
 * A centred dialog on a computer, the whole screen on a phone; Close or Cancel in words, top right.
 * The phone's Back button and Escape do what that button does on the screen showing (Cancel ends a
 * check for both devices, Close just closes), and nothing while it's greyed. The dialog's one
 * history entry belongs to useDeviceChecks, not to this frame: the phrase screen and Not me mount a
 * frame of their own, and an entry per frame would be popped and pushed again on every such step.
 */
export function DeviceCheckShell(props: {
	title: string;
	closeLabel: string;
	onClose: () => void;
	closeDisabled?: boolean;
	narrow?: boolean;
	footer?: React.ReactNode;
	children: React.ReactNode;
}): React.JSX.Element {
	const disabled = Boolean(props.closeDisabled);
	const onClose = props.onClose;
	useBackButtonTarget(onClose, disabled);
	React.useEffect(() => {
		if (disabled) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented) return;
			event.preventDefault();
			onClose();
		};
		document.addEventListener('keydown', onKeyDown);
		return () => document.removeEventListener('keydown', onKeyDown);
	}, [disabled, onClose]);
	return (
		<div className={styles.overlay} role="presentation">
			<section className={`${styles.modal} ${props.narrow ? styles.narrow : ''}`} role="dialog" aria-modal="true" aria-label={props.title}>
				<header className={styles.header}>
					<h2 className={styles.headerTitle}>{props.title}</h2>
					<button type="button" className={styles.secondaryButton} onClick={props.onClose} disabled={props.closeDisabled}>{props.closeLabel}</button>
				</header>
				<div className={styles.body}>{props.children}</div>
				{props.footer ? <footer className={styles.footer}>{props.footer}</footer> : null}
			</section>
		</div>
	);
}
