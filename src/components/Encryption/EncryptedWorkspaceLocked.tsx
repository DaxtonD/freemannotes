import React from 'react';
import styles from './DeviceCheck.module.css';

// Where an encrypted workspace's notes would be, on a device that doesn't have its keys (canvas board
// "Starting on a device that can't open it yet", screen 1, and board 6 "Back in with your
// fingerprint"). Says why it's empty and offers the ways in: the fingerprint first, when a passkey of
// this person's really can open the keys (it's the cheapest way in), then another device, then the
// phrase. The line under each button says why it can or can't be used; a button that can't work right
// now stays where it is, greyed, and one that can never work isn't drawn at all.
//
// Until it's known whether the fingerprint can (one request, or what this device remembers), the
// buttons wait, so the fingerprint button can't arrive above the others as someone reaches for them.

export type KeyHoldingDevice = { name: string | null; createdAt: string };

export type FingerprintWay =
	/** Not known yet: asking the server. */
	| { kind: 'pending' }
	/** No button. `reason` picks the line under the phrase: none for someone without passkeys. */
	| { kind: 'absent'; reason: 'no-passkeys' | 'cannot' | 'not-yet' }
	/** A passkey of theirs has a copy. `names` are where those passkeys were made. */
	| { kind: 'ready'; names: string[]; phase: 'idle' | 'asking' | 'opening' | 'failed' };

/**
 * What the panel offers for the fingerprint, from what this device knows: which passkeys have a copy
 * of the keys (`copies`, null if it has never been told), whether asking the server failed, and the
 * lock's passkeys (their names, and whether they can do this at all).
 */
export function chooseFingerprintWay(args: {
	copies: { generation: number | null; credentialIds: readonly string[] } | null;
	askFailed: boolean;
	online: boolean;
	passkeys: ReadonlyArray<{ credentialId: string; label: string; prfEnabled: boolean }>;
	phase: 'idle' | 'asking' | 'opening' | 'failed';
	/** The name for a passkey the lock has no label for. */
	unnamed: string;
}): FingerprintWay {
	const copied = args.copies && args.copies.generation !== null ? args.copies.credentialIds : [];
	if (copied.length > 0) {
		const names = [...new Set(copied.map((credentialId) => args.passkeys.find((passkey) => passkey.credentialId === credentialId)?.label || args.unnamed))];
		return { kind: 'ready', names, phase: args.phase };
	}
	if (args.copies === null) {
		// Never told. Asking (or about to): the buttons wait for the answer. Offline, or the asking
		// failed: no button and no claim either way, since nobody knows.
		return !args.askFailed && args.online ? { kind: 'pending' } : { kind: 'absent', reason: 'no-passkeys' };
	}
	if (args.passkeys.length === 0) return { kind: 'absent', reason: 'no-passkeys' };
	return { kind: 'absent', reason: args.passkeys.some((passkey) => passkey.prfEnabled) ? 'not-yet' : 'cannot' };
}

type Props = {
	t: (key: string) => string;
	workspaceName: string;
	/** This person's devices holding the keys, or null while that isn't known (loading, offline). */
	devices: KeyHoldingDevice[] | null;
	online: boolean;
	fingerprint: FingerprintWay;
	onUseFingerprint: () => void;
	onUseDevice: () => void;
	onUsePhrase: () => void;
	/**
	 * This device has keys, but from before a phrase changed elsewhere, and this workspace was made
	 * since (canvas board 9, option A). The phrase is the way in: the other two would find keys here
	 * and stop.
	 */
	outOfDate?: boolean;
	/**
	 * Start over locked this workspace (plan decision 63): nobody can read or change it until the old
	 * phrase opens it, or it's deleted. Shown on every device, one still holding the old keys too.
	 */
	archived?: { archivedAt: string; needsSetUpFirst: boolean } | null;
	onFoundPhrase?: () => void;
	onDelete?: () => void;
};

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

export function EncryptedWorkspaceLocked(props: Props): React.JSX.Element {
	const { t, fingerprint } = props;
	if (props.archived) {
		const { needsSetUpFirst } = props.archived;
		const date = new Date(props.archived.archivedAt);
		const when = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
		const foundLine = !props.online
			? t('deviceCheck.phraseNeedsConnection')
			: needsSetUpFirst ? fill(t('oldPhrase.setUpFirstLine'), { name: props.workspaceName }) : '';
		// Set up this device comes last: it's there only while it's needed, so it can come and go
		// without moving the two buttons above it.
		return (
			<section className={styles.locked} aria-labelledby="encrypted-locked-title">
				<h2 id="encrypted-locked-title" className={styles.title}>{fill(t('oldPhrase.lockedTitle'), { name: props.workspaceName })}</h2>
				<p className={styles.lead}>{fill(t(when ? 'oldPhrase.lockedBody' : 'oldPhrase.lockedBodyUndated'), { name: props.workspaceName, date: when })}</p>
				<div className={styles.lockedGroup}>
					<button type="button" className={styles.primaryButton} onClick={props.onFoundPhrase} disabled={!props.online || needsSetUpFirst}>
						{t('oldPhrase.foundButton')}
					</button>
					<p className={styles.lockedLine} aria-live="polite">{foundLine}</p>
				</div>
				<div className={styles.lockedGroup}>
					<button type="button" className={styles.secondaryButton} onClick={props.onDelete} disabled={!props.online}>
						{fill(t('oldPhrase.deleteOpen'), { name: props.workspaceName })}
					</button>
					<p className={styles.lockedLine}>{props.online ? t('oldPhrase.deleteLine') : t('oldPhrase.deleteNeedsConnection')}</p>
				</div>
				{needsSetUpFirst ? (
					<div className={styles.lockedGroup}>
						<button type="button" className={styles.secondaryButton} onClick={props.onUseDevice} disabled={!props.online}>
							{t('oldPhrase.setUpButton')}
						</button>
					</div>
				) : null}
			</section>
		);
	}
	if (props.outOfDate) {
		return (
			<section className={styles.locked} aria-labelledby="encrypted-locked-title">
				<h2 id="encrypted-locked-title" className={styles.title}>{fill(t('deviceCheck.lockedTitle'), { name: props.workspaceName })}</h2>
				<p className={styles.lead}>{fill(t('deviceCheck.outOfDateBody'), { name: props.workspaceName })}</p>
				<p className={styles.lead}>{fill(t('deviceCheck.outOfDateOnce'), { name: props.workspaceName })}</p>
				<div className={styles.lockedGroup}>
					<button type="button" className={styles.primaryButton} onClick={props.onUsePhrase} disabled={!props.online}>
						{t('deviceCheck.typeNewPhrase')}
					</button>
					<p className={styles.lockedLine} aria-live="polite">{props.online ? '' : t('deviceCheck.phraseNeedsConnection')}</p>
				</div>
			</section>
		);
	}
	const noneCanSend = props.devices !== null && props.devices.length === 0;
	let line = '';
	if (!props.online) {
		line = t('deviceCheck.needsConnection');
	} else if (noneCanSend) {
		line = t('deviceCheck.noneCanSend');
	} else if (props.devices) {
		const named = props.devices.map((device) => fill(t('deviceCheck.deviceSetUpOn'), {
			device: device.name || t('deviceCheck.unnamedDevice'),
			date: new Date(device.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
		}));
		line = fill(t('deviceCheck.canSend'), { devices: named.join('; ') });
	}

	let fingerprintGroup: React.ReactNode = null;
	if (fingerprint.kind === 'ready') {
		const working = fingerprint.phase === 'asking' || fingerprint.phase === 'opening';
		let fingerprintLine: string;
		if (fingerprint.phase === 'opening') fingerprintLine = t('deviceCheck.fingerprintAccepted');
		else if (!props.online) fingerprintLine = t('deviceCheck.fingerprintNeedsConnection');
		else if (fingerprint.phase === 'failed') fingerprintLine = t('deviceCheck.fingerprintFailed');
		else fingerprintLine = fill(t(fingerprint.names.length > 1 ? 'deviceCheck.fingerprintCanOpenMany' : 'deviceCheck.fingerprintCanOpen'), { devices: fingerprint.names.join(', ') });
		fingerprintGroup = (
			<div className={styles.lockedGroup}>
				<button type="button" className={styles.primaryButton} onClick={props.onUseFingerprint} disabled={!props.online || working} aria-busy={working}>
					{fingerprint.phase === 'opening' ? t('deviceCheck.fingerprintOpening') : t('deviceCheck.fingerprintButton')}
				</button>
				<p className={styles.lockedLine} aria-live="polite">{fingerprintLine}</p>
			</div>
		);
	}
	const fingerprintBusy = fingerprint.kind === 'ready' && (fingerprint.phase === 'asking' || fingerprint.phase === 'opening');
	// With the fingerprint first, the other two step down to secondary: one big button on the screen.
	const deviceButtonClass = fingerprint.kind === 'ready' ? styles.secondaryButton : styles.primaryButton;
	const phraseLine = fingerprint.kind === 'absent' && fingerprint.reason === 'cannot'
		? t('deviceCheck.fingerprintCannot')
		: fingerprint.kind === 'absent' && fingerprint.reason === 'not-yet'
			? t('deviceCheck.fingerprintNotYet')
			: '';

	return (
		<section className={styles.locked} aria-labelledby="encrypted-locked-title">
			<h2 id="encrypted-locked-title" className={styles.title}>{fill(t('deviceCheck.lockedTitle'), { name: props.workspaceName })}</h2>
			<p className={styles.lead}>{t('deviceCheck.lockedBody')}</p>
			{fingerprint.kind === 'pending' ? (
				<p className={styles.lockedLine} aria-live="polite">{t('deviceCheck.waysLoading')}</p>
			) : (
				<>
					{fingerprintGroup}
					<div className={styles.lockedGroup}>
						<button type="button" className={deviceButtonClass} onClick={props.onUseDevice} disabled={!props.online || noneCanSend || fingerprintBusy}>
							{t('deviceCheck.fromDevice')}
						</button>
						<p className={styles.lockedLine} aria-live="polite">{line}</p>
					</div>
					<div className={styles.lockedGroup}>
						<button type="button" className={styles.secondaryButton} onClick={props.onUsePhrase} disabled={!props.online || fingerprintBusy}>
							{t('deviceCheck.usePhrase')}
						</button>
						{phraseLine ? <p className={styles.lockedLine}>{phraseLine}</p> : null}
					</div>
				</>
			)}
		</section>
	);
}
