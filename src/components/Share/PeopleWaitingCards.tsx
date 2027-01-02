import React from 'react';
import type { AwaitingPerson } from '../../core/e2ee/personCheckApi';
import styles from './CollaborationModal.module.css';

// The bell's "check them in" cards (canvas board 13, screen 1; plan decision 66): someone joined an
// encrypted workspace this person can let people into, and waits. It's an answer owed, so it's in the
// bell and stays there until they're checked in or taken out. Someone checked before, with the keys
// they have now, is let in with no pictures, and the card says so.

type Props = {
	t: (key: string) => string;
	people: readonly AwaitingPerson[];
	/** "workspaceId|userId" of the card whose check screen is opening. */
	openingFor: string | null;
	/** A locale key, said under the cards, when one couldn't open. */
	problem: string | null;
	onCheck: (person: AwaitingPerson) => void;
};

const fill = (text: string, values: Record<string, string>) => Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);

export function PeopleWaitingCards(props: Props): React.JSX.Element | null {
	const { t } = props;
	if (props.people.length === 0) return null;
	return (
		<div className={`${styles.section} ${styles.notificationList}`}>
			{props.people.map((person) => {
				const key = `${person.workspaceId}|${person.userId}`;
				const who = person.name?.trim() || person.email;
				const name = person.workspaceName || t('workspace.unnamed');
				const opening = props.openingFor === key;
				return (
					<div key={key} className={`${styles.notificationCard} ${styles.notificationCardCompact}`}>
						<div className={styles.notificationHeader}>
							<div className={`${styles.notificationAvatarFallback} ${styles.notificationAvatarCompact}`} aria-hidden="true">🔒</div>
							<div className={styles.notificationCopy}>
								<div className={`${styles.rowMessage} ${styles.notificationMessageCompact}`}>
									<strong>{fill(t('checkIn.bellJoinedTitle'), { person: who, name })}</strong>
								</div>
								<div className={`${styles.rowMeta} ${styles.notificationMetaCompact}`}>
									{person.checkedBefore ? fill(t('checkIn.bellCheckedBeforeMeta'), { person: who }) : t('checkIn.bellJoinedMeta')}
								</div>
							</div>
						</div>
						<div className={styles.actionRow}>
							<button type="button" className={styles.primaryButton} onClick={() => props.onCheck(person)} disabled={Boolean(props.openingFor)}>
								{opening ? t('checkIn.opening') : fill(t(person.checkedBefore ? 'checkIn.bellLetIn' : 'checkIn.bellCheckIn'), { person: who })}
							</button>
						</div>
					</div>
				);
			})}
			{/* Kept in place whether or not it says anything, so the cards under it don't move. */}
			<p className={styles.rowMeta} role="status">{props.problem ? t(props.problem) : ''}</p>
		</div>
	);
}
