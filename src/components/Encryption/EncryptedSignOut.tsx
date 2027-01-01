import React from 'react';
import type { UnsentEncryptedChange } from '../../core/e2ee/signOutHere';
import { DeviceCheckShell, fill } from './deviceCheckShared';
import styles from './DeviceCheck.module.css';
import own from './EncryptedSignOut.module.css';

// Signing out with encrypted workspaces on this device (canvas board 5, decided 2026-12-27). It takes
// them off the device, so it first says what goes and how you'd get back in, listing only the ways
// back you really have. Changes that haven't been sent exist nowhere else, so losing them takes
// typing, not a tap: the unsent ones are listed (each keeps its row and says Sent once it goes, so
// nothing moves), Stay signed in is the big button, and the red one waits for "lose my changes".
//
// From the lock screen it shows no names: the lock hides even workspace names from whoever holds
// the phone, and signing out mustn't undo that.

export type SignOutWaysBack = {
	/** Where the passkeys that can open the keys were made ("Android · Chrome"). */
	passkeys: string[];
	/** The person's other devices that hold the keys. */
	devices: string[];
};

type Props = {
	t: (key: string) => string;
	/** The encrypted workspaces this takes off the device. */
	workspaces: ReadonlyArray<{ id: string; name: string }>;
	/** What hasn't been sent, as of now. */
	unsent: readonly UnsentEncryptedChange[];
	online: boolean;
	waysBack: SignOutWaysBack;
	/** From the lock screen: counts, never names. */
	hideNames: boolean;
	busy: boolean;
	onStay: () => void;
	onSignOut: () => void;
};

/** Case and spacing don't count, so a capital L or a double space still matches. */
export function normalizeTypedWords(text: string): string {
	return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function changeKey(change: UnsentEncryptedChange): string {
	return change.kind === 'note' ? `note:${change.roomName}` : `${change.kind}:${change.workspaceId}`;
}

export function EncryptedSignOut(props: Props): React.JSX.Element {
	const { t } = props;
	// The rows as they were when it opened: one that's sent since keeps its place and says so.
	const [rows, setRows] = React.useState<UnsentEncryptedChange[]>(() => [...props.unsent]);
	React.useEffect(() => {
		const known = new Set(rows.map(changeKey));
		const added = props.unsent.filter((change) => !known.has(changeKey(change)));
		// Something new to lose goes below what's shown, never above it.
		if (added.length > 0) setRows((current) => [...current, ...added]);
	}, [props.unsent, rows]);
	const [typed, setTyped] = React.useState('');

	const stillUnsent = new Set(props.unsent.map(changeKey));
	const allSent = rows.every((row) => !stillUnsent.has(changeKey(row)));
	const nameOf = (workspaceId: string) => props.workspaces.find((workspace) => workspace.id.toLowerCase() === workspaceId.toLowerCase())?.name || t('workspace.unnamed');
	const names = props.workspaces.map((workspace) => workspace.name || t('workspace.unnamed')).join(', ');

	const ways: string[] = [];
	if (props.waysBack.passkeys.length > 0) ways.push(t('encSignOut.wayFingerprintShort'));
	ways.push(...props.waysBack.devices.filter(Boolean));
	ways.push(t('encSignOut.wayPhraseShort'));
	const phraseOnly = props.waysBack.passkeys.length === 0 && props.waysBack.devices.length === 0;
	const backLater = <p className={styles.note}>{fill(t('encSignOut.backLater'), { ways: ways.join(', ') })}</p>;

	// Screen 1: everything is on the server. Only the ways back you really have.
	if (rows.length === 0) {
		return (
			<DeviceCheckShell
				title={t('encSignOut.title')}
				closeLabel={t('common.cancel')}
				onClose={props.onStay}
				closeDisabled={props.busy}
				narrow
				footer={(
					<>
						<button type="button" className={styles.secondaryButton} onClick={props.onStay} disabled={props.busy}>{t('encSignOut.stay')}</button>
						<button type="button" className={styles.primaryButton} onClick={props.onSignOut} disabled={props.busy}>
							{props.busy ? t('encSignOut.signingOut') : t('encSignOut.signOut')}
						</button>
					</>
				)}
			>
				<h3 className={styles.title}>{t('encSignOut.title')}</h3>
				<p className={styles.lead}>{props.hideNames ? t('encSignOut.bodyNoNames') : fill(t('encSignOut.body'), { names })}</p>
				<h4 className={styles.title}>{t('encSignOut.waysTitle')}</h4>
				<dl className={styles.facts}>
					{props.waysBack.passkeys.length > 0 ? (
						<div className={styles.fact}>
							<dt>{t('encSignOut.wayFingerprint')}</dt>
							<dd>{fill(t('encSignOut.wayFingerprintDetail'), { devices: props.waysBack.passkeys.join(', ') })}</dd>
						</div>
					) : null}
					{props.waysBack.devices.length > 0 ? (
						<div className={styles.fact}>
							<dt>{t('encSignOut.wayDevice')}</dt>
							<dd>{fill(t(props.waysBack.devices.length > 1 ? 'encSignOut.wayDeviceDetailMany' : 'encSignOut.wayDeviceDetail'), { devices: props.waysBack.devices.join(', ') })}</dd>
						</div>
					) : null}
					<div className={styles.fact}>
						<dt>{t('encSignOut.wayPhrase')}</dt>
						<dd>{t('encSignOut.wayPhraseDetail')}</dd>
					</div>
				</dl>
				{phraseOnly ? <p className={own.onlyWay}>{props.hideNames ? t('encSignOut.onlyWayNoNames') : fill(t('encSignOut.onlyWay'), { names })}</p> : null}
			</DeviceCheckShell>
		);
	}

	// Screens 2 to 4: some changes exist only here.
	const typedRight = normalizeTypedWords(typed) === normalizeTypedWords(t('encSignOut.loseWords'));
	const line = allSent ? t('encSignOut.allSent') : props.online ? t('encSignOut.sending') : t('encSignOut.offlineLine');
	const rowName = (row: UnsentEncryptedChange) => {
		if (row.kind === 'note') return row.title || t('encSignOut.aNote');
		if (row.kind === 'note-list') return t('encSignOut.noteList');
		return fill(t('encSignOut.madeOffline'), { name: row.name || t('workspace.unnamed') });
	};
	return (
		<DeviceCheckShell
			title={t('encSignOut.title')}
			closeLabel={t('common.cancel')}
			onClose={props.onStay}
			closeDisabled={props.busy}
			narrow
			footer={(
				<>
					<button type="button" className={styles.primaryButton} onClick={props.onStay} disabled={props.busy}>{t('encSignOut.stay')}</button>
					{allSent ? (
						<button type="button" className={styles.secondaryButton} onClick={props.onSignOut} disabled={props.busy}>
							{props.busy ? t('encSignOut.signingOut') : t('encSignOut.signOut')}
						</button>
					) : (
						<button type="button" className={own.dangerButton} onClick={props.onSignOut} disabled={props.busy || !typedRight}>
							{props.busy ? t('encSignOut.signingOut') : t('encSignOut.loseButton')}
						</button>
					)}
				</>
			)}
		>
			<h3 className={styles.title}>{t('encSignOut.unsentTitle')}</h3>
			<p className={styles.lead}>{t('encSignOut.unsentBody')}</p>
			{props.hideNames ? (
				<p className={styles.lead}>
					{allSent ? t('encSignOut.everythingSent') : fill(t('encSignOut.unsentCount'), { count: String(rows.filter((row) => stillUnsent.has(changeKey(row))).length) })}
				</p>
			) : (
				<ul className={styles.readyList}>
					{rows.map((row) => {
						const sent = !stillUnsent.has(changeKey(row));
						return (
							<li key={changeKey(row)} className={styles.readyRow}>
								<span className={styles.readyName}>
									{rowName(row)}
									<span className={styles.note}>{` \u00b7 ${nameOf(row.workspaceId)}`}</span>
								</span>
								{sent ? <span className={styles.ready}>{t('encSignOut.sent')}</span> : <span className={styles.notReady}>{t('encSignOut.notSent')}</span>}
							</li>
						);
					})}
				</ul>
			)}
			<p className={styles.status} aria-live="polite">{line}</p>
			{/* The same place either way: the field, or the words saying it's no longer needed. */}
			<div className={own.loseBox}>
				{allSent ? (
					<p className={styles.lead}>{t('encSignOut.everythingSent')}</p>
				) : (
					<>
						<label className={styles.wordLabel} htmlFor="encrypted-sign-out-words">
							{fill(t('encSignOut.typeLabel'), { words: t('encSignOut.loseWords') })}
						</label>
						<input
							id="encrypted-sign-out-words"
							className={styles.wordInput}
							value={typed}
							onChange={(event) => setTyped(event.target.value)}
							autoComplete="off"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							disabled={props.busy}
						/>
					</>
				)}
			</div>
			{backLater}
		</DeviceCheckShell>
	);
}
