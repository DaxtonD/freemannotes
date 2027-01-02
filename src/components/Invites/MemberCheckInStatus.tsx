import React from 'react';
import type { AwaitingPerson } from '../../core/e2ee/personCheckApi';
import type { MemberCheckIn } from '../../core/syncOutbox';
import styles from './SendInviteModal.module.css';

// A member's line in an encrypted workspace's members list (encrypted-workspaces-plan.md decision
// 66, board 15): who let them in and when, or that they're still waiting to be checked in. The
// button is there only when this person is in your own list of people to check in, which is the
// server's say on whether you may (GET /api/e2ee/awaiting), so the list can't offer what the
// server would refuse.

function formatDay(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return '';
	return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function MemberCheckInStatus(props: {
	t: (key: string) => string;
	checkIn: MemberCheckIn | null | undefined;
	authUserId: string | null;
	/** This member, as your check-in list has them; null when you can't check them in. */
	waitingPerson: AwaitingPerson | null;
	opening: boolean;
	disabled: boolean;
	onCheck: (person: AwaitingPerson) => void;
}): React.JSX.Element | null {
	const { t, checkIn } = props;
	if (!checkIn) return null;
	if (checkIn.waiting) {
		const person = props.waitingPerson;
		return (
			<div className={`${styles.rowSecondary} ${styles.checkInStatus}`}>
				<span>{t('checkIn.memberWaiting')}</span>
				{person ? (
					<button
						type="button"
						className={`${styles.secondaryAction} ${styles.checkInButton}`}
						onClick={() => props.onCheck(person)}
						disabled={props.disabled || props.opening}
					>
						{props.opening ? t('checkIn.opening') : person.checkedBefore ? t('checkIn.memberLetIn') : t('checkIn.memberCheckIn')}
					</button>
				) : null}
			</div>
		);
	}
	// In, with nobody having let them in: the owner, who made it.
	if (!checkIn.at) return null;
	const date = formatDay(checkIn.at);
	const text = checkIn.byId && checkIn.byId === props.authUserId
		? t('checkIn.memberCheckedInByYou').replace('{date}', () => date)
		: checkIn.by
			? t('checkIn.memberCheckedInBy').replace('{name}', () => checkIn.by as string).replace('{date}', () => date)
			: t('checkIn.memberCheckedIn').replace('{date}', () => date);
	return <div className={`${styles.rowSecondary} ${styles.checkInStatus}`}>{text}</div>;
}
