import React from 'react';
import type * as Y from 'yjs';
import { useI18n } from '../../core/i18n';
import { AttachmentBrowserModalFrame } from '../NoteAttachments/AttachmentBrowserModalFrame';
import { NoteMediaPanel } from './NoteMediaPanel';

type NoteMediaBrowserModalProps = {
	isOpen: boolean;
	docId: string | null;
	/** The note, for its attachment sort and order. */
	doc?: Y.Doc | null;
	authUserId?: string | null;
	canEdit: boolean;
	noteTitle?: string | null;
	onClose: () => void;
	onAddImage?: (() => void) | undefined;
};

export function NoteMediaBrowserModal(props: NoteMediaBrowserModalProps): React.JSX.Element | null {
	const { t } = useI18n();

	if (!props.isOpen || !props.docId) return null;

	return (
		<AttachmentBrowserModalFrame
			isOpen={props.isOpen}
			noteTitle={props.noteTitle}
			subtitle={t('app.sidebarImages')}
			onClose={props.onClose}
			closeLabel={t('common.close')}
		>
			<NoteMediaPanel
				docId={props.docId}
				authUserId={props.authUserId}
				canEdit={props.canEdit}
				onAddImage={props.onAddImage}
				noteDoc={props.doc}
			/>
		</AttachmentBrowserModalFrame>
	);
}
