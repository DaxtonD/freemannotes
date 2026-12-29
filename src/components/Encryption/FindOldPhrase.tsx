import React from 'react';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { WrongPhraseError } from '../../core/e2ee/becomeDevice';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { markUnlocked, refreshLockedWorkspaces } from '../../core/e2ee/lockedWorkspacesHere';
import {
	NothingLockedError,
	openLockedWithPhrase,
	OtherKeysHereError,
	RecoveryNotCurrentError,
	SetUpThisDeviceFirstError,
} from '../../core/e2ee/oldPhrase';
import { createArchiveApi, createBecomeDeviceApi, PairingRequestError, PairingUnreachableError } from '../../core/e2ee/pairingApi';
import { DeviceCheckShell, fill } from './deviceCheckShared';
import { PhraseEntry, type PhraseProblem } from './SetUpThisDevice';
import styles from './DeviceCheck.module.css';

// "I found my old phrase" (plan decision 63, PART 2): opens the encrypted workspaces Start over
// locked. The words are typed on the same screen as setting up with the phrase; what they open, and
// how, is oldPhrase.ts. The done screen says which phrase opens them from now on, because that's the
// part people get wrong: after a move it's the current one, after a restore it's the old one again.

type Props = {
	t: (key: string) => string;
	userId: string;
	appDeviceId: string;
	online: boolean;
	workspaceNames: Readonly<Record<string, string>>;
	/** The locked workspace this was opened from, offered once it opens. */
	cameFrom: { id: string; name: string } | null;
	onClose: () => void;
	/** Keys arrived on this device (or the workspaces stopped being locked): rooms can connect. */
	onKeysArrived: () => void;
	onOpenWorkspace: (workspaceId: string) => void;
};

const CHANGED_CODES = new Set(['E2EE_WORKSPACES_CHANGED', 'E2EE_RECOVERY_CHANGED', 'E2EE_IDENTITY_EXISTS', 'E2EE_NO_ARCHIVE', 'E2EE_NO_IDENTITY']);

export function FindOldPhrase(props: Props): React.JSX.Element {
	const { t } = props;
	useBodyScrollLock(true, { disableTouchAction: false });
	const [done, setDone] = React.useState<{ way: 'restored' | 'moved'; workspaceIds: string[] } | null>(null);

	const problemOf = (error: unknown): PhraseProblem => {
		if (error instanceof WrongPhraseError) return { line: t('oldPhrase.wrong'), wrong: true };
		if (error instanceof PairingUnreachableError) return { line: t('deviceCheck.phraseNeedsConnection') };
		if (error instanceof NothingLockedError) return { line: t('oldPhrase.nothingLocked') };
		if (error instanceof SetUpThisDeviceFirstError) return { line: t('oldPhrase.setUpFirst') };
		if (error instanceof RecoveryNotCurrentError) return { line: t('oldPhrase.recoveryNotCurrent') };
		if (error instanceof OtherKeysHereError) return { line: t('oldPhrase.otherKeys') };
		if (error instanceof PairingRequestError && error.code && CHANGED_CODES.has(error.code)) return { line: t('oldPhrase.changed') };
		console.warn('[e2ee] opening the locked workspaces with the old phrase failed', error);
		return { line: t('oldPhrase.failed') };
	};

	if (done) {
		const openable = props.cameFrom && done.workspaceIds.includes(props.cameFrom.id) ? props.cameFrom : null;
		return (
			<DeviceCheckShell
				title={t('oldPhrase.title')}
				closeLabel={t('common.close')}
				onClose={props.onClose}
				footer={(
					<button type="button" className={styles.primaryButton} onClick={() => (openable ? props.onOpenWorkspace(openable.id) : props.onClose())}>
						{openable ? fill(t('deviceCheck.openWorkspace'), { name: openable.name }) : t('common.done')}
					</button>
				)}
			>
				<h3 className={styles.title}>{t('oldPhrase.doneTitle')}</h3>
				{done.workspaceIds.length > 0 ? (
					<ul className={styles.readyList}>
						{done.workspaceIds.map((id) => (
							<li key={id} className={styles.readyRow}>
								<span className={styles.readyName}>{props.workspaceNames[id] || t('workspace.unnamed')}</span>
								<span className={styles.ready}>{t('deviceCheck.ready')}</span>
							</li>
						))}
					</ul>
				) : null}
				<p className={styles.lead} role="status">{t(done.way === 'moved' ? 'oldPhrase.doneMoved' : 'oldPhrase.doneRestored')}</p>
			</DeviceCheckShell>
		);
	}

	return (
		<PhraseEntry
			t={t}
			online={props.online}
			onClose={props.onClose}
			title={t('oldPhrase.title')}
			heading={t('oldPhrase.heading')}
			lead={t('oldPhrase.lead')}
			note={t('oldPhrase.note')}
			openLabel={t('oldPhrase.open')}
			open={async (words) => {
				const result = await openLockedWithPhrase({
					store: deviceKeyStore(),
					api: { ...createBecomeDeviceApi(), ...createArchiveApi() },
					userId: props.userId,
					appDeviceId: props.appDeviceId,
					words,
				});
				// What's locked now: the panel and Preferences go by this. Either way, there's a current
				// identity now, and these aren't locked.
				markUnlocked(props.userId, result.workspaceIds, true);
				await refreshLockedWorkspaces(props.userId).catch(() => undefined);
				return () => {
					setDone(result);
					props.onKeysArrived();
				};
			}}
			problemOf={problemOf}
		/>
	);
}
