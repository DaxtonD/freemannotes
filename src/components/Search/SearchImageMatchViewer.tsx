import React from 'react';
import { realImageName } from '../../core/attachmentCardText';
import { useI18n } from '../../core/i18n';
import type { NoteSearchImageMatch } from '../../core/noteMediaApi';
import { NoteImageViewer } from '../NoteMedia/NoteImageViewer';
import { SearchHighlight } from './SearchHighlight';

// A picture opened straight from a search result. It used to open the note's whole image browser
// instead, which was one tap short of the picture you picked and didn't say what had matched. Now
// it's the picture itself, with the text the search found in it shown over the bottom and the
// searched word marked. If the same note had several matching pictures, the arrows (and a swipe)
// step through those, and only those.

type SearchImageMatchViewerProps = {
	matches: readonly NoteSearchImageMatch[];
	startIndex: number;
	noteTitle: string;
	query: string;
	onClose: () => void;
};

export function SearchImageMatchViewer(props: SearchImageMatchViewerProps): React.JSX.Element | null {
	const { t } = useI18n();
	const [index, setIndex] = React.useState(() => Math.max(0, Math.min(props.startIndex, props.matches.length - 1)));
	const match = props.matches[index];
	if (!match) return null;
	const name = realImageName(match.fileName);
	const title = name || props.noteTitle || t('media.imageLabel');
	return (
		<NoteImageViewer
			src={match.originalUrl}
			thumbnailUrl={match.thumbnailUrl}
			title={title}
			// The note it's in, unless the title already is the note's.
			subtitle={name && props.noteTitle ? props.noteTitle : null}
			caption={match.snippet ? <SearchHighlight text={match.snippet} query={props.query} /> : null}
			hasPrevious={index > 0}
			hasNext={index < props.matches.length - 1}
			onPrevious={() => setIndex((current) => Math.max(0, current - 1))}
			onNext={() => setIndex((current) => Math.min(props.matches.length - 1, current + 1))}
			onClose={props.onClose}
		/>
	);
}
