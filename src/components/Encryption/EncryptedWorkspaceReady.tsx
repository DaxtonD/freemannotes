import React from 'react';
import { fill } from './deviceCheckShared';
import { TurnOnNotifications } from './TurnOnNotifications';
import styles from './EncryptedWorkspaceSteps.module.css';

// The last screen of making an encrypted workspace, shown only when this device would be asked to
// turn on notifications (shouldAskAboutPushInFlow, plan decision 65, canvas board 16 screen 2).
// Otherwise making one ends as it always did, back on the list. Done goes there too, and counts as
// the answer: the flows don't ask again on this device.

export function EncryptedWorkspaceReady(props: {
	t: (key: string) => string;
	name: string;
	onDone: () => void;
}): React.JSX.Element {
	const { t } = props;
	const name = props.name || t('checkIn.thisWorkspace');
	return (
		<div className={styles.screen}>
			<h3 className={styles.title}>{fill(t('checkIn.readyTitle'), { name })}</h3>
			<p className={styles.pointBody}>{t('checkIn.readyBody')}</p>
			<TurnOnNotifications t={t} place="made" workspaceName={props.name} />
			<div className={styles.buttons}>
				<button type="button" className={styles.secondaryButton} onClick={props.onDone}>
					{t('common.done')}
				</button>
			</div>
		</div>
	);
}
