import React from 'react';
import type { PersonJoinerState } from '../../core/e2ee/personCheckFlow';
import { fill } from './deviceCheckShared';
import { SasPicture, sasPictureNameKey } from './sasPictures';
import styles from './DeviceCheck.module.css';

// What someone waiting to be checked in to an encrypted workspace sees in its grid's place (canvas
// board 12 screen 4, board 13 screen 4; plan decision 66). Nothing of the workspace shows, no notes,
// no titles, because they have no key yet. The check happens right here: the pictures take this
// panel's place, so nothing moves, and it waits for whoever checks them in rather than the other way
// round. It only draws; usePersonChecks runs the check.

type Props = {
	t: (key: string) => string;
	workspaceName: string;
	/** Who will be asked to check them in, to name while waiting (the workspace's owner), if known. */
	askedName: string | null;
	/** Who is checking them in, once someone has answered. */
	holderName: string | null;
	online: boolean;
	/** This account has no encryption yet: set it up before anyone can check them in. */
	needsSetUp: boolean;
	state: PersonJoinerState | null;
	unreachable: boolean;
	onSetUp: () => void;
	onConfirm: () => void;
	onTryAgain: () => void;
	/**
	 * The ask to turn on notifications (TurnOnNotifications), at the bottom while waiting: they're
	 * waiting on someone anyway, and a buzz tells them when the check starts (board 16 screen 1).
	 */
	notify?: React.ReactNode;
};

const ENDINGS: Record<string, string> = {
	mismatch: 'checkIn.endedMismatch',
	'ended-elsewhere': 'checkIn.endedElsewhere',
	'access-changed': 'checkIn.endedAccess',
};

export function WaitingToBeCheckedIn(props: Props): React.JSX.Element {
	const { t, state } = props;
	const name = props.workspaceName || t('workspace.unnamed');
	const named = (key: string, person: string | null, extra: Record<string, string> = {}) =>
		person ? fill(t(key), { person, name, ...extra }) : fill(t(`${key}NoName`), { name, ...extra });

	if (props.needsSetUp) {
		return (
			<section className={styles.locked} aria-labelledby="waiting-check-title">
				<h2 id="waiting-check-title" className={styles.title}>{t('checkIn.needsSetUpTitle')}</h2>
				<p className={styles.lead}>{fill(t('checkIn.needsSetUpBody'), { name })}</p>
				<div className={styles.lockedGroup}>
					<button type="button" className={styles.primaryButton} onClick={props.onSetUp} disabled={!props.online}>{t('checkIn.setUpButton')}</button>
					<p className={styles.lockedLine} aria-live="polite">{props.online ? '' : t('checkIn.offline')}</p>
				</div>
			</section>
		);
	}

	const line = !props.online ? t('checkIn.offline') : props.unreachable ? t('checkIn.unreachable') : '';

	if (state?.stage === 'pictures' || state?.stage === 'receiving') {
		const pictures = state.pictures;
		const confirmed = state.stage === 'receiving' || state.confirmed;
		return (
			<section className={styles.locked} aria-labelledby="waiting-check-title">
				<h2 id="waiting-check-title" className={styles.title}>{named('checkIn.startedTitle', props.holderName)}</h2>
				<p className={styles.lead}>{named('checkIn.picturesLead', props.holderName)}</p>
				<ol className={styles.pictures} aria-label={named('checkIn.startedTitle', props.holderName)}>
					{pictures.map((index, position) => {
						const pictureName = t(sasPictureNameKey(index));
						return (
							<li key={position} className={styles.picture}>
								<span className={styles.pictureNumber}>{position + 1}</span>
								<SasPicture index={index} label={pictureName} size={56} />
								<span className={styles.pictureName}>{pictureName}</span>
							</li>
						);
					})}
				</ol>
				<p className={styles.lead}>{named('checkIn.nothingSent', props.holderName)}</p>
				<div className={styles.lockedGroup}>
					<p className={styles.lead}>{named('checkIn.allMatchedQuestion', props.holderName)}</p>
					<button type="button" className={styles.primaryButton} onClick={props.onConfirm} disabled={confirmed}>{t('checkIn.allMatchedYes')}</button>
					<p className={styles.lockedLine} aria-live="polite">{line || (state.stage === 'receiving' ? t('checkIn.receiving') : confirmed ? t('checkIn.allMatchedWaiting') : '')}</p>
				</div>
			</section>
		);
	}

	if (state?.stage === 'done') {
		return (
			<section className={styles.locked} aria-labelledby="waiting-check-title">
				<h2 id="waiting-check-title" className={styles.title}>{t('checkIn.doneTitle')}</h2>
				<p className={styles.lead}>{named('checkIn.doneBody', props.holderName)}</p>
				<p className={styles.lockedLine} aria-live="polite">{line}</p>
			</section>
		);
	}

	if (state?.stage === 'ended' && state.reason !== 'gone' && state.reason !== 'cancelled') {
		return (
			<section className={styles.locked} aria-labelledby="waiting-check-title">
				<h2 id="waiting-check-title" className={styles.title}>{named('checkIn.waitingTitle', props.askedName)}</h2>
				<p className={styles.lead}>{t(ENDINGS[state.reason] ?? 'checkIn.endedFailed')}</p>
				<div className={styles.lockedGroup}>
					<button type="button" className={styles.primaryButton} onClick={props.onTryAgain} disabled={!props.online}>{t('checkIn.tryAgain')}</button>
					<p className={styles.lockedLine} aria-live="polite">{line}</p>
				</div>
			</section>
		);
	}

	const answered = state?.stage === 'answered';
	return (
		<section className={styles.locked} aria-labelledby="waiting-check-title">
			<h2 id="waiting-check-title" className={styles.title}>
				{answered ? named('checkIn.startedTitle', props.holderName) : named('checkIn.waitingTitle', props.askedName)}
			</h2>
			<p className={styles.lead}>{answered ? t('checkIn.gettingPictures') : named('checkIn.waitingBody', props.askedName)}</p>
			<p className={styles.lead}>{fill(t('checkIn.waitingAfter'), { name })}</p>
			<p className={styles.lockedLine} aria-live="polite">{line}</p>
			{answered ? null : props.notify}
		</section>
	);
}
