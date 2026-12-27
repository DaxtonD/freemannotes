import React from 'react';
import styles from './DeviceCheck.module.css';

// Where an encrypted workspace's notes would be, on a device that doesn't have its keys (canvas board
// "Starting on a device that can't open it yet", screen 1). Says why it's empty and offers the two
// ways in. The line under the first button names the devices that could send the keys; a button that
// can't work stays where it is, greyed, with the line saying why.

export type KeyHoldingDevice = { name: string | null; createdAt: string };

type Props = {
	t: (key: string) => string;
	workspaceName: string;
	/** This person's devices holding the keys, or null while that isn't known (loading, offline). */
	devices: KeyHoldingDevice[] | null;
	online: boolean;
	onUseDevice: () => void;
	onUsePhrase: () => void;
};

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

export function EncryptedWorkspaceLocked(props: Props): React.JSX.Element {
	const { t } = props;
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

	return (
		<section className={styles.locked} aria-labelledby="encrypted-locked-title">
			<h2 id="encrypted-locked-title" className={styles.title}>{fill(t('deviceCheck.lockedTitle'), { name: props.workspaceName })}</h2>
			<p className={styles.lead}>{t('deviceCheck.lockedBody')}</p>
			<div className={styles.lockedGroup}>
				<button type="button" className={styles.primaryButton} onClick={props.onUseDevice} disabled={!props.online || noneCanSend}>
					{t('deviceCheck.fromDevice')}
				</button>
				<p className={styles.lockedLine} aria-live="polite">{line}</p>
			</div>
			<button type="button" className={styles.secondaryButton} style={{ alignSelf: 'flex-start' }} onClick={props.onUsePhrase} disabled={!props.online}>
				{t('deviceCheck.usePhrase')}
			</button>
		</section>
	);
}
