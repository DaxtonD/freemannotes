import React from 'react';
import { translate } from '../../core/translate';
import { useMentionStatus } from '../../core/mentionPeople';

// An @mention of a person on a note card in the grid, saying the same words as in the editor
// ("· invited", "· no access"), so it reads the same wherever you see it. The card provides its
// note through MentionDocContext; the card's text is drawn by plain functions that can't take
// another argument at every level.

export const MentionDocContext = React.createContext<string | null>(null);

type Props = {
	userId: string;
	label: string;
	avatarUrl: string | null;
	classNames: { chip: string; avatar: string; status: string; invited: string; noAccess: string };
};

export function CardMentionChip({ userId, label, avatarUrl, classNames }: Props): React.JSX.Element {
	const docId = React.useContext(MentionDocContext);
	const status = useMentionStatus(docId, userId);
	const word = status?.status === 'invited'
		? translate('references.chipInvited')
		: status?.status === 'none'
			? translate('references.chipNoAccess')
			: null;
	const stateClass = status?.status === 'invited' ? ` ${classNames.invited}` : status?.status === 'none' ? ` ${classNames.noAccess}` : '';
	return (
		<span className={`${classNames.chip}${stateClass}`}>
			{avatarUrl ? <img src={avatarUrl} className={classNames.avatar} alt="" aria-hidden /> : null}
			{label}
			{word ? <span className={classNames.status}> · {word}</span> : null}
		</span>
	);
}
