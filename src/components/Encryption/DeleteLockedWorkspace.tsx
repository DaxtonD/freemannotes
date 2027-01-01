import React from 'react';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { getDeviceId } from '../../core/deviceId';
import { refreshLockedWorkspaces } from '../../core/e2ee/lockedWorkspacesHere';
import { deleteWorkspaceOnServer } from '../../core/workspaceDelete';
import { DeviceCheckShell, fill } from './deviceCheckShared';
import { normalizeTypedWords } from './EncryptedSignOut';
import styles from './DeviceCheck.module.css';
import own from './EncryptedSignOut.module.css';

// Deleting a workspace Start over locked, from its locked panel (plan decision 63, PART 2). It can't
// be opened without the old phrase, so this is the way to be rid of it for someone who knows they'll
// never find it. Typing "delete" (in their language, case and spaces don't count) is the
// confirmation, because nothing brings it back: not the old phrase, not anyone.
//
// Online only: whether it worked is the server's answer, and the panel greys the button offline.

type Props = {
	t: (key: string) => string;
	userId: string;
	workspaceId: string;
	name: string;
	online: boolean;
	onClose: () => void;
	/** Before the request, so App can ignore the echo of its own delete (as the Workspaces window does). */
	onBeforeDelete: (workspaceId: string) => void;
	onDeleted: (workspaceId: string, nextActiveWorkspaceId: string | null) => void;
};

export function DeleteLockedWorkspace(props: Props): React.JSX.Element {
	const { t } = props;
	useBodyScrollLock(true, { disableTouchAction: false });
	const [typed, setTyped] = React.useState('');
	const [busy, setBusy] = React.useState(false);
	const [problem, setProblem] = React.useState<'offline' | 'failed' | null>(null);
	const typedRight = normalizeTypedWords(typed) === normalizeTypedWords(t('oldPhrase.deleteWord'));

	const remove = async () => {
		if (!typedRight || busy || !props.online) return;
		setBusy(true);
		setProblem(null);
		try {
			props.onBeforeDelete(props.workspaceId);
			const { activeWorkspaceId } = await deleteWorkspaceOnServer({ workspaceId: props.workspaceId, userId: props.userId, deviceId: getDeviceId() });
			await refreshLockedWorkspaces(props.userId).catch(() => undefined);
			props.onDeleted(props.workspaceId, activeWorkspaceId);
		} catch (error) {
			const status = (error as { status?: number } | null)?.status;
			// Gone already (an earlier try that got through): that's what was asked for.
			if (status === 404) {
				await refreshLockedWorkspaces(props.userId).catch(() => undefined);
				props.onDeleted(props.workspaceId, null);
				return;
			}
			setProblem(status === undefined || status === 502 || status === 503 || status === 504 ? 'offline' : 'failed');
			if (status !== undefined) console.warn('[e2ee] deleting a locked workspace failed', error);
		} finally {
			setBusy(false);
		}
	};

	let line = '';
	if (!props.online || problem === 'offline') line = t('oldPhrase.deleteNeedsConnection');
	else if (problem === 'failed') line = t('oldPhrase.deleteFailed');

	return (
		<DeviceCheckShell
			title={fill(t('oldPhrase.deleteTitle'), { name: props.name })}
			closeLabel={t('common.cancel')}
			onClose={props.onClose}
			closeDisabled={busy}
			narrow
			footer={(
				<button type="button" className={own.dangerButton} onClick={() => void remove()} disabled={!typedRight || busy || !props.online} aria-busy={busy}>
					{t('oldPhrase.deleteButton')}
				</button>
			)}
		>
			<p className={styles.lead}>{fill(t('oldPhrase.deleteBody'), { name: props.name })}</p>
			<form onSubmit={(event) => { event.preventDefault(); void remove(); }}>
				<label className={styles.wordLabel} htmlFor="locked-workspace-delete-word">
					{fill(t('oldPhrase.deleteTypeLabel'), { word: t('oldPhrase.deleteWord') })}
				</label>
				<input
					id="locked-workspace-delete-word"
					className={styles.wordInput}
					value={typed}
					onChange={(event) => setTyped(event.target.value)}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					disabled={busy}
				/>
			</form>
			<p className={styles.errorLine} aria-live="polite">{line}</p>
		</DeviceCheckShell>
	);
}
