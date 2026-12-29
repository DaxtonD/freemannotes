import React from 'react';
import { createPortal } from 'react-dom';
import { translate } from '../../core/translate';
import { inviteMentionedPerson, markMentionInvitedLocally, peekMentionPeople, refreshMentionStatuses, type MentionStatus } from '../../core/mentionPeople';
import { isEncryptedSharingTarget } from '../../core/sharingRefusal';
import styles from './MentionCard.module.css';

// What a tap (or click) on an @mention of a person opens: who it is, whether they can see the note,
// and the one thing you can do about it if there is one.
//
// The chip itself already says "invited" or "no access" in words. This card is the full sentence,
// for anyone who wonders why. It's never a hover hint: in the editor those pop up while you're just
// moving the mouse over text you're writing. It sits over the text below the chip and never pushes
// anything; it closes on a tap elsewhere, Escape, typing, or scrolling.

type Props = {
	anchor: HTMLElement;
	docId: string | null;
	userId: string;
	label: string;
	avatar: React.ReactNode;
	status: MentionStatus | null;
	onClose: () => void;
};

const CARD_GAP = 6;
const VIEWPORT_MARGIN = 8;

function firstName(label: string): string {
	return label.trim().split(/\s+/)[0] || label;
}

export function MentionCard({ anchor, docId, userId, label, avatar, status, onClose }: Props): React.JSX.Element {
	const cardRef = React.useRef<HTMLDivElement | null>(null);
	const [position, setPosition] = React.useState<{ top: number; left: number } | null>(null);
	const [choosingRole, setChoosingRole] = React.useState(false);
	const [sending, setSending] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);

	const people = peekMentionPeople(docId);
	const known = people ? [...people.canSee, ...people.invite].find((person) => person.id === userId) ?? null : null;
	const canManage = people?.canManage === true;
	// Only someone this person already knows can be invited from here, by the address the app knows.
	// Anyone else goes through the Share box with their email address, as everywhere else.
	const invitable = canManage && people?.invite.some((person) => person.id === userId && person.email);
	const sharingNotYet = Boolean(docId) && isEncryptedSharingTarget('note', docId);

	// Placed once, when it opens: below the chip, or above it when there's no room below.
	React.useLayoutEffect(() => {
		const card = cardRef.current;
		if (!card) return;
		const chip = anchor.getBoundingClientRect();
		const height = card.offsetHeight;
		const width = card.offsetWidth;
		const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
		const below = chip.bottom + CARD_GAP;
		const top = below + height > viewportHeight - VIEWPORT_MARGIN ? Math.max(VIEWPORT_MARGIN, chip.top - CARD_GAP - height) : below;
		const left = Math.min(Math.max(VIEWPORT_MARGIN, chip.left), window.innerWidth - width - VIEWPORT_MARGIN);
		setPosition({ top, left });
	}, [anchor]);

	React.useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (target && (cardRef.current?.contains(target) || anchor.contains(target))) return;
			onClose();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (cardRef.current?.contains(event.target as Node)) {
				if (event.key === 'Escape') onClose();
				return;
			}
			onClose();
		};
		const onScroll = (event: Event) => {
			if (cardRef.current?.contains(event.target as Node)) return;
			onClose();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		document.addEventListener('keydown', onKeyDown, true);
		window.addEventListener('scroll', onScroll, true);
		window.addEventListener('resize', onClose);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown, true);
			document.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', onClose);
		};
	}, [anchor, onClose]);

	const invite = async (role: 'VIEWER' | 'EDITOR') => {
		if (!docId || !known?.email) return;
		setSending(true);
		setError(null);
		try {
			await inviteMentionedPerson(docId, known.email, role);
			markMentionInvitedLocally(docId, userId);
			refreshMentionStatuses(docId);
			onClose();
		} catch (cause) {
			// Our own words, never the server's English: a refusal we know, or "try again".
			const code = (cause as { code?: unknown } | null)?.code;
			setError(translate(code === 'CANNOT_MANAGE_SHARING' ? 'share.cannotManage' : code === 'WORKSPACE_ENCRYPTED' ? 'share.encryptedNotYet' : 'references.cardInviteFailed'));
			setSending(false);
		}
	};

	let title: string | null = null;
	let detail: string | null = null;
	if (status?.status === 'access') {
		title = translate('references.cardCanSee');
	} else if (status?.status === 'invited') {
		title = translate('references.cardInvited');
		detail = status.role
			? translate('references.cardInvitedAs').replace('{role}', () => translate(status.role === 'VIEWER' ? 'references.roleViewer' : 'references.roleEditor'))
			: translate('references.cardInvitedSoon');
	} else if (status?.status === 'none') {
		title = translate('references.cardNoAccess');
		detail = translate('references.cardNobodyInvited');
		if (!canManage) detail += ` ${translate('references.cardOnlySharers')}`;
		else if (!invitable) detail += ` ${translate('references.cardUseShareBox')}`;
	}

	return createPortal(
		<div
			ref={cardRef}
			className={styles.card}
			role="dialog"
			aria-label={label}
			style={position ? { top: position.top, left: position.left } : { top: 0, left: 0, visibility: 'hidden' }}
		>
			<div className={styles.person}>
				{avatar}
				<div className={styles.names}>
					<span className={styles.name}>{label}</span>
					{known?.email ? <span className={styles.email}>{known.email}</span> : null}
				</div>
			</div>
			{title ? <div className={styles.status}>{title}</div> : null}
			{detail ? <p className={styles.detail}>{detail}</p> : null}
			{error ? <p className={styles.error} role="alert">{error}</p> : null}
			{/* A note in an encrypted workspace can't be shared yet: the button stays, greyed, with why. */}
			{status?.status === 'none' && invitable && sharingNotYet ? (
				<>
					<p className={styles.detail}>{translate('share.encryptedNotYet')}</p>
					<button type="button" className={styles.inviteButton} disabled>
						{translate('references.cardInviteButton').replace('{name}', () => firstName(label))}
					</button>
				</>
			) : status?.status === 'none' && invitable ? (
				choosingRole ? (
					<div className={styles.roles}>
						<button type="button" className={styles.roleButton} disabled={sending} onClick={() => void invite('VIEWER')}>
							{translate('references.roleViewer')}
						</button>
						<button type="button" className={styles.roleButton} disabled={sending} onClick={() => void invite('EDITOR')}>
							{translate('references.roleEditor')}
						</button>
					</div>
				) : (
					<button type="button" className={styles.inviteButton} onClick={() => setChoosingRole(true)}>
						{translate('references.cardInviteButton').replace('{name}', () => firstName(label))}
					</button>
				)
			) : null}
		</div>,
		document.body,
	);
}
