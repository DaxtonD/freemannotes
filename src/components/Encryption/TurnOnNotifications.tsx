import React from 'react';
import { getDeviceId } from '../../core/deviceId';
import { encryptionAskedAboutPush, markEncryptionAskedAboutPush, pushOfferHere, type PushOffer } from '../../core/pushHere';
import { subscribeToPush } from '../../core/pushManager';
import { fill } from './deviceCheckShared';
import buttons from './DeviceCheck.module.css';
import styles from './TurnOnNotifications.module.css';

// Encryption asks people to turn on notifications at the end of its own flows (plan decision 65,
// canvas board 16): checks and admissions buzz, and someone waiting to be checked in is waiting on a
// person who may not be looking. Only where it would work: not when they're on already, not where
// the server sends email or nothing, not where the browser can't. What shows is decided once, when
// the card first draws, from the device alone (pushHere.ts), so it never appears late or flips while
// someone is reading it.
//
// In a flow (joining, a workspace just made, a device just set up) it asks once on this device: Turn
// on or Not now, or the screen's own Done (the caller marks that), and the flows don't ask again.
// Preferences > Encryption keeps its card until they're on. It never holds a flow up: Turn on opens
// the browser's own question, and anything that goes wrong is one line under the button.

export type TurnOnNotificationsPlace = 'joining' | 'made' | 'device' | 'prefs';

type Outcome = 'on' | 'blocked' | null;

export function TurnOnNotifications(props: {
	t: (key: string) => string;
	place: TurnOnNotificationsPlace;
	/** The workspace it's about: joining and made. */
	workspaceName?: string;
	/** Who will check them in, when known: joining. */
	personName?: string | null;
}): React.JSX.Element | null {
	const { t, place } = props;
	const [deviceId] = React.useState(() => getDeviceId());
	const [offer] = React.useState<PushOffer>(() => (
		place === 'prefs' || !encryptionAskedAboutPush(deviceId) ? pushOfferHere(deviceId) : 'hidden'
	));
	const [outcome, setOutcome] = React.useState<Outcome>(null);
	const [dismissed, setDismissed] = React.useState(false);
	const [busy, setBusy] = React.useState(false);
	const [problem, setProblem] = React.useState(false);

	if (offer === 'hidden' || dismissed) return null;

	const name = props.workspaceName || t('checkIn.thisWorkspace');
	if (outcome === 'on') {
		return <p className={styles.on} role="status">{t('checkIn.notifyOn')}</p>;
	}

	const turnOn = async (): Promise<void> => {
		markEncryptionAskedAboutPush(deviceId);
		setBusy(true);
		setProblem(false);
		try {
			const answer = await subscribeToPush(deviceId);
			if (answer === 'granted') setOutcome('on');
			else if (answer === 'denied') setOutcome('blocked');
			// 'default': they closed the browser's question without answering. The card stays.
		} catch {
			setProblem(true);
		} finally {
			setBusy(false);
		}
	};
	const notNow = (): void => {
		markEncryptionAskedAboutPush(deviceId);
		setDismissed(true);
	};

	const shown = outcome ?? offer;
	const title = shown === 'blocked'
		? t('checkIn.notifyBlockedTitle')
		: shown === 'home-screen'
			? t('checkIn.notifyHomeScreenTitle')
			: place === 'joining'
				? t('checkIn.notifyJoiningTitle')
				: place === 'prefs'
					? t('checkIn.notifyOffTitle')
					: t('checkIn.notifyHereTitle');
	const body = shown === 'blocked'
		? t('checkIn.notifyBlockedBody')
		: shown === 'home-screen'
			? t('checkIn.notifyHomeScreenBody')
			: place === 'joining'
				? (props.personName ? fill(t('checkIn.notifyJoiningBody'), { person: props.personName, name }) : fill(t('checkIn.notifyJoiningBodyNoName'), { name }))
				: place === 'made'
					? fill(t('checkIn.notifyMadeBody'), { name })
					: place === 'prefs'
						? t('checkIn.notifyOffBody')
						: t('checkIn.notifyDeviceBody');

	const turnOnButton = (
		<button
			type="button"
			className={place === 'prefs' ? buttons.secondaryButton : buttons.primaryButton}
			onClick={() => void turnOn()}
			disabled={busy}
		>
			{place === 'joining' ? t('checkIn.notifyTurnOn') : t('checkIn.notifyTurnOnLong')}
		</button>
	);
	return (
		<div className={styles.card} data-turn-on-notifications={place}>
			<h3 className={styles.title}>{title}</h3>
			<p className={styles.body}>{body}</p>
			{shown === 'offer' ? (
				place === 'joining' ? (
					<div className={styles.row}>
						<button type="button" className={buttons.secondaryButton} onClick={notNow} disabled={busy}>{t('checkIn.notifyNotNow')}</button>
						{turnOnButton}
					</div>
				) : turnOnButton
			) : place === 'joining' ? (
				// Blocked, or needs the Home Screen: nothing to turn on from here, so just a way to put it away.
				<div className={styles.row}>
					<button type="button" className={buttons.secondaryButton} onClick={notNow}>{t('checkIn.notifyNotNow')}</button>
				</div>
			) : null}
			{problem ? <p className={styles.problem} role="status">{t('checkIn.notifyFailed')}</p> : null}
		</div>
	);
}
