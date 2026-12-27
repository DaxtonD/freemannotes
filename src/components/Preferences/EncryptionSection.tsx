import React from 'react';
import { toHex } from '../../core/crypto/bytes';
import { describeDevice } from '../../core/e2ee/deviceNames';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { listOwnKeyDevices, revokeOwnDevice, type OwnKeyDevice } from '../../core/e2ee/pairingApi';
import { deviceKeyIdHere } from '../../core/e2ee/workspaceKeys';
import styles from './EncryptionSection.module.css';

// Preferences > Encryption: the devices that can open your encrypted workspaces, and removing one
// (encrypted-workspaces-plan.md, decisions 49 and 49a). Removing stops it being sent keys and signs it
// out of Freeman. What it already opened stays on it, and the words say so: taking a key back from a
// device is what rotation is for (phase 8), not something a list can promise.

type Props = {
	t: (key: string) => string;
	authUserId: string | null;
	connectionState: 'connected' | 'connecting' | 'offline';
};

type Listing = { state: 'loading' } | { state: 'offline' } | { state: 'failed' } | { state: 'ready'; devices: OwnKeyDevice[]; here: string | null };

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

export function EncryptionSection({ t, authUserId, connectionState }: Props): React.JSX.Element {
	const [listing, setListing] = React.useState<Listing>({ state: 'loading' });
	const [removing, setRemoving] = React.useState<string | null>(null);
	const [note, setNote] = React.useState<{ kind: 'done' | 'failed'; text: string } | null>(null);
	const online = connectionState !== 'offline';

	const load = React.useCallback(async () => {
		if (!authUserId) return;
		if (!online) {
			setListing({ state: 'offline' });
			return;
		}
		try {
			const [devices, hereBytes] = await Promise.all([listOwnKeyDevices(), deviceKeyIdHere(deviceKeyStore(), authUserId).catch(() => null)]);
			setListing({ state: 'ready', devices, here: hereBytes ? toHex(hereBytes) : null });
		} catch {
			setListing({ state: 'failed' });
		}
	}, [authUserId, online]);

	React.useEffect(() => { void load(); }, [load]);

	const nameOf = (device: OwnKeyDevice) => describeDevice(device.appDeviceId) || t('encryptionPrefs.unnamedDevice');
	const remove = async (device: OwnKeyDevice) => {
		const name = nameOf(device);
		if (!window.confirm(fill(t('encryptionPrefs.removeConfirm'), { device: name }))) return;
		setRemoving(device.keyId);
		setNote(null);
		try {
			await revokeOwnDevice(device.keyId);
			setNote({ kind: 'done', text: fill(t('encryptionPrefs.removed'), { device: name }) });
			await load();
		} catch {
			setNote({ kind: 'failed', text: t('encryptionPrefs.removeFailed') });
		} finally {
			setRemoving(null);
		}
	};

	let body: React.ReactNode;
	if (listing.state === 'loading') {
		body = <p className={styles.text}>{t('common.loading')}</p>;
	} else if (listing.state === 'offline') {
		body = <p className={styles.text}>{t('encryptionPrefs.needsConnection')}</p>;
	} else if (listing.state === 'failed') {
		body = (
			<p className={styles.text}>
				{t('encryptionPrefs.loadFailed')}{' '}
				<button type="button" className={styles.linkButton} onClick={() => void load()}>{t('app.tryAgain')}</button>
			</p>
		);
	} else if (listing.devices.length === 0) {
		body = <p className={styles.text}>{t('encryptionPrefs.none')}</p>;
	} else {
		body = (
			<>
				<ul className={styles.list}>
					{listing.devices.map((device) => {
						const isHere = device.keyId === listing.here;
						return (
							<li key={device.keyId} className={styles.row}>
								<div className={styles.rowText}>
									<span className={styles.name}>{nameOf(device)}</span>
									<span className={styles.meta}>
										{fill(t('encryptionPrefs.setUpOn'), { date: new Date(device.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) })}
										{isHere ? ` · ${t('encryptionPrefs.thisDevice')}` : ''}
									</span>
								</div>
								{isHere ? null : (
									<button
										type="button"
										className={styles.removeButton}
										onClick={() => void remove(device)}
										disabled={removing !== null || !online}
									>
										{removing === device.keyId ? t('common.loading') : t('encryptionPrefs.remove')}
									</button>
								)}
							</li>
						);
					})}
				</ul>
				{listing.here ? null : <p className={styles.text}>{t('encryptionPrefs.notHere')}</p>}
			</>
		);
	}

	return (
		<div className={styles.section}>
			<p className={styles.text}>{t('encryptionPrefs.intro')}</p>
			{body}
			{/* Last, so the answer appearing moves nothing above it. */}
			{note ? <p className={note.kind === 'failed' ? styles.error : styles.text} role={note.kind === 'failed' ? 'alert' : 'status'}>{note.text}</p> : null}
			<p className={styles.note}>{t('encryptionPrefs.removeLimits')}</p>
		</div>
	);
}
