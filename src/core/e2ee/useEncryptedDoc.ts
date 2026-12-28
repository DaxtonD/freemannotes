// Whether a note (by its docId, "<workspaceId>:<noteId>") is in a workspace this device knows is
// encrypted, for the screens that offer what such a note can't have yet: photos, documents, link
// previews. Follows the device's list (encryptedWorkspaceSet.ts), so it changes the moment the list
// does, and never back.

import React from 'react';
import { isEncryptedDocHere, onEncryptedWorkspacesChanged } from './encryptedWorkspaceSet';

export function useIsEncryptedDoc(docId: string | null | undefined): boolean {
	const read = React.useCallback(() => isEncryptedDocHere(docId), [docId]);
	return React.useSyncExternalStore(onEncryptedWorkspacesChanged, read, read);
}
