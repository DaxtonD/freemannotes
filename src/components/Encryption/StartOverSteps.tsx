import React from 'react';
import { useBackButtonTarget } from '../../core/backButtonLayer';
import { refreshLockedWorkspaces } from '../../core/e2ee/lockedWorkspacesHere';
import { forgetCachedOwnDevices } from '../../core/e2ee/ownDevicesHere';
import { PairingRequestError, PairingUnreachableError, postStartOver } from '../../core/e2ee/pairingApi';
import { refreshPasskeyCopies } from '../../core/e2ee/passkeyCopiesHere';
import { PAIRING_NEWS_EVENT } from './deviceCheckShared';
import shared from './EncryptedWorkspaceSteps.module.css';
import phraseStyles from './NewRecoveryPhraseSteps.module.css';
import own from './EncryptedSignOut.module.css';

// Start over, from Preferences > Encryption (plan decision 63). For someone who has lost their
// recovery phrase AND every device that holds their keys: without it they could never make another
// encrypted workspace. What it does, said before it does it, and the account password, so a stolen
// sign-in cookie can't do it: every encrypted workspace stays, locked (the old phrase opens them
// again, or each can be deleted from its panel); the keys and the devices that held them go; the
// next encrypted workspace sets encryption up from scratch. Nothing else is touched.
//
// It's offered only on a device that holds none of the person's keys (the section decides): one that
// holds them hasn't lost every way in, and someone worried their phrase is known makes a new one.

type Props = {
	t: (key: string) => string;
	userId: string;
	online: boolean;
	onClose: (changed: boolean) => void;
};

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

/** The line a refused or failed Start over shows. */
export function startOverFailureKey(error: unknown): string {
	if (error instanceof PairingUnreachableError) return 'startOver.unreachable';
	if (error instanceof PairingRequestError) {
		if (error.code === 'PASSWORD_WRONG') return 'appLock.passwordWrong';
		if (error.code === 'TOO_MANY_REQUESTS') return 'appLock.passwordTooMany';
		if (error.code === 'E2EE_SHARED_ENCRYPTED') return 'startOver.shared';
		if (error.code === 'E2EE_NO_IDENTITY') return 'startOver.nothingToStartOver';
		if (error.code === 'ACCOUNT_DISABLED') return 'startOver.disabled';
	}
	return 'startOver.failed';
}

export function StartOverSteps(props: Props): React.JSX.Element {
	const { t } = props;
	const [password, setPassword] = React.useState('');
	const [busy, setBusy] = React.useState(false);
	const [failure, setFailure] = React.useState<string | null>(null);
	const [locked, setLocked] = React.useState<number | null>(null);

	const done = locked !== null;
	useBackButtonTarget(() => props.onClose(done), busy);

	const startOver = async () => {
		if (busy || !props.online || !password) return;
		setBusy(true);
		setFailure(null);
		try {
			const result = await postStartOver(password);
			setPassword('');
			setLocked(result.lockedWorkspaceIds.length);
			// The devices and passkey copies went with the keys; what's locked is new.
			forgetCachedOwnDevices(props.userId);
			await Promise.all([
				refreshLockedWorkspaces(props.userId).catch(() => undefined),
				refreshPasskeyCopies(props.userId).catch(() => undefined),
			]);
			window.dispatchEvent(new Event(PAIRING_NEWS_EVENT));
		} catch (error) {
			const key = startOverFailureKey(error);
			if (key === 'startOver.failed') console.warn('[e2ee] start over failed', error);
			setFailure(key);
		} finally {
			setBusy(false);
		}
	};

	const point = (title: string, body: string) => (
		<div className={shared.point}>
			<h4 className={shared.pointTitle}>{title}</h4>
			<p className={shared.pointBody}>{body}</p>
		</div>
	);

	if (done) {
		return (
			<div className={shared.screen}>
				<h3 className={shared.title}>{t('startOver.doneTitle')}</h3>
				<p className={shared.pointBody} role="status">
					{locked === 0 ? t('startOver.doneNone') : fill(t(locked === 1 ? 'startOver.doneOne' : 'startOver.doneMany'), { count: String(locked) })}
				</p>
				{locked ? <p className={shared.pointBody}>{t('startOver.doneHowBack')}</p> : null}
				<p className={shared.pointBody}>{t('startOver.doneNext')}</p>
				<div className={shared.buttons}>
					<button type="button" className={shared.primaryButton} onClick={() => props.onClose(true)}>
						{t('common.done')}
					</button>
				</div>
			</div>
		);
	}

	const status = !props.online ? t('startOver.needsConnection') : failure ? t(failure) : busy ? t('startOver.working') : '';
	return (
		<form
			className={shared.screen}
			onSubmit={(event) => {
				event.preventDefault();
				void startOver();
			}}
		>
			<h3 className={shared.title}>{t('startOver.title')}</h3>
			<p className={shared.pointBody}>{t('startOver.forWho')}</p>
			{point(t('startOver.keptTitle'), t('startOver.keptBody'))}
			{point(t('startOver.goneTitle'), t('startOver.goneBody'))}
			{point(t('startOver.untouchedTitle'), t('startOver.untouchedBody'))}
			<div className={phraseStyles.limit}>
				<p className={phraseStyles.limitTitle}>{t('startOver.breachTitle')}</p>
				<p className={phraseStyles.limitBody}>{t('startOver.breachBody')}</p>
			</div>
			<div className={phraseStyles.passwordField}>
				<label htmlFor="start-over-password" className={shared.fieldLabel}>{t('appLock.passwordLabel')}</label>
				<input
					id="start-over-password"
					className={phraseStyles.passwordInput}
					type="password"
					autoComplete="current-password"
					value={password}
					onChange={(event) => {
						setPassword(event.target.value);
						setFailure(null);
					}}
					disabled={busy || !props.online}
				/>
			</div>
			{/* Kept in place whatever it says, so the buttons never move. */}
			<p className={shared.statusLine} role="status">{status}</p>
			<div className={shared.buttons}>
				<button type="button" className={shared.secondaryButton} onClick={() => props.onClose(false)} disabled={busy}>
					{t('common.cancel')}
				</button>
				<button type="submit" className={own.dangerButton} disabled={busy || !props.online || !password} aria-busy={busy}>
					{t('startOver.button')}
				</button>
			</div>
		</form>
	);
}
