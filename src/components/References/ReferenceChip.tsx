/**
 * Inline chip rendered by ReactNodeViewRenderer for Reference atom nodes.
 *
 * User chips: avatar image (captured at insertion) → colored initials fallback.
 * Note chips: type-specific FontAwesome icon + title.
 *
 * data-reference / data-type / data-id are forwarded on the NodeViewWrapper so
 * RichTextEditor's handleReferenceClick can find the node via .closest() and
 * open the referenced note.
 */
import React from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faNoteSticky, faListCheck, faPencil, faBell, faLock } from '@fortawesome/free-solid-svg-icons';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { useIsNoteDenied } from '../../core/references/noteAccessCache';
import { useLiveUserAvatar } from '../../core/liveUserAvatarCache';
import { useMentionStatus } from '../../core/mentionPeople';
import { translate } from '../../core/translate';
import { MentionCard } from './MentionCard';

function noteTypeIcon(noteType?: string | null): IconDefinition {
	switch (noteType) {
		case 'checklist': return faListCheck;
		case 'drawing':   return faPencil;
		case 'reminder':  return faBell;
		default:          return faNoteSticky;
	}
}

// Deterministic accent color for a user's initials fallback, derived from their id.
const AVATAR_PALETTE = ['#4a9eff', '#f47b5f', '#54c77d', '#a07af4', '#f4bb54', '#e05fd4'];

function avatarColor(seed: string): string {
	let h = 0;
	for (let i = 0; i < seed.length; i++) {
		h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
	}
	return AVATAR_PALETTE[Math.abs(h) % AVATAR_PALETTE.length];
}

function initials(label: string): string {
	const parts = label.trim().split(/\s+/).filter(Boolean);
	if (!parts.length) return '?';
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function ReferenceChip({ node, extension }: NodeViewProps) {
	const { type, label, noteType, id, nodeId, avatarUrl } = node.attrs as {
		type: string;
		label: string;
		noteType?: string | null;
		id: string;
		nodeId?: string | null;
		avatarUrl?: string | null;
	};

	// Empty string never matches a real noteId, so user chips are always non-denied.
	const isDenied = useIsNoteDenied(type === 'note' ? id : '');
	const liveAvatarUrl = useLiveUserAvatar(id, avatarUrl);
	// Which note this chip is in, from the editor's @ extension (ReferenceExtension, mentionContext).
	const mentionDocId = type === 'user'
		? ((extension?.options as { mentionContext?: { docId: string | null } | null } | undefined)?.mentionContext?.docId ?? null)
		: null;
	// Whether this person can see the note. Updates live: somebody accepting, being removed or
	// being invited redraws every mention of them (mentionPeople.ts, note-share-access-changed).
	const mentionStatus = useMentionStatus(mentionDocId, type === 'user' ? id : null);
	const [cardAnchor, setCardAnchor] = React.useState<HTMLElement | null>(null);
	const closeCard = React.useCallback(() => setCardAnchor(null), []);

	if (type === 'user') {
		const bg = avatarColor(id || label);
		// Said in words on the chip itself: there's no icon to learn and no hover hint to find.
		const statusWord = mentionStatus?.status === 'invited'
			? translate('references.chipInvited')
			: mentionStatus?.status === 'none'
				? translate('references.chipNoAccess')
				: null;
		const statusClass = mentionStatus?.status === 'invited'
			? ' fn-reference-chip--invited'
			: mentionStatus?.status === 'none'
				? ' fn-reference-chip--no-access'
				: '';
		const avatarFor = (size: 'chip' | 'card') => (liveAvatarUrl ? (
			<img
				src={liveAvatarUrl}
				className={size === 'chip' ? 'fn-reference-chip__avatar-img' : undefined}
				style={size === 'card' ? { width: 30, height: 30, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 } : undefined}
				alt=""
				aria-hidden="true"
			/>
		) : (
			<span
				className={size === 'chip' ? 'fn-reference-chip__avatar' : undefined}
				style={size === 'card'
					? { width: 30, height: 30, borderRadius: '50%', background: bg, color: '#fff', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }
					: ({ background: bg } as React.CSSProperties)}
				aria-hidden="true"
			>
				{initials(label)}
			</span>
		));
		return (
			<NodeViewWrapper
				as="span"
				className={`fn-reference-chip fn-reference-chip--user${statusClass}`}
				data-reference="true"
				data-type="user"
				data-id={id}
				data-node-id={nodeId ?? undefined}
				data-mention-status={mentionStatus?.status ?? undefined}
				aria-label={statusWord ? `${label}, ${statusWord}` : undefined}
				contentEditable={false}
				onClick={(event: React.MouseEvent<HTMLElement>) => {
					event.preventDefault();
					event.stopPropagation();
					const chip = event.currentTarget;
					// On a phone the tap may have focused the editor; the keyboard would cover the card.
					if (window.matchMedia?.('(pointer: coarse)').matches && document.activeElement instanceof HTMLElement) {
						document.activeElement.blur();
					}
					setCardAnchor((current) => (current ? null : chip));
				}}
			>
				{avatarFor('chip')}
				<span className="fn-reference-chip__label">{label}</span>
				{statusWord ? <span className="fn-reference-chip__status">· {statusWord}</span> : null}
				{cardAnchor ? (
					<MentionCard
						anchor={cardAnchor}
						docId={mentionDocId}
						userId={id}
						label={label}
						avatar={avatarFor('card')}
						status={mentionStatus}
						onClose={closeCard}
					/>
				) : null}
			</NodeViewWrapper>
		);
	}

	return (
		<NodeViewWrapper
			as="span"
			className={`fn-reference-chip fn-reference-chip--note${isDenied ? ' fn-reference-chip--denied' : ''}`}
			data-reference="true"
			data-type="note"
			data-id={id}
			data-note-type={noteType ?? 'note'}
			data-access={isDenied ? 'denied' : undefined}
			title={isDenied ? "You don't have access to this note" : undefined}
			contentEditable={false}
		>
			<span className="fn-reference-chip__icon" aria-hidden="true">
				<FontAwesomeIcon icon={isDenied ? faLock : noteTypeIcon(noteType)} />
			</span>
			<span className="fn-reference-chip__label">{label}</span>
		</NodeViewWrapper>
	);
}
