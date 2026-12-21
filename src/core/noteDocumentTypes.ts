// Which documents a note can hold. Kept apart from noteDocumentStore.ts (which re-exports all of
// it) so that anything needing only the list, like the share target, doesn't drag in the store.

/** Mirrors SUPPORTED_NOTE_DOCUMENT_EXTENSIONS in server/noteDocumentPreview.js. */
export const NOTE_DOCUMENT_EXTENSIONS: readonly string[] = [
	'pdf',
	'doc', 'docx', 'odt', 'rtf',
	'xls', 'xlsx', 'ods', 'csv',
	'ppt', 'pptx', 'odp',
	'txt', 'md',
];

const NOTE_DOCUMENT_MIME_EXTENSIONS: Record<string, string> = {
	'application/pdf': 'pdf',
	'application/msword': 'doc',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.oasis.opendocument.text': 'odt',
	'application/rtf': 'rtf',
	'text/rtf': 'rtf',
	'application/vnd.ms-excel': 'xls',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'application/vnd.oasis.opendocument.spreadsheet': 'ods',
	'text/csv': 'csv',
	'application/vnd.ms-powerpoint': 'ppt',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'application/vnd.oasis.opendocument.presentation': 'odp',
	'text/plain': 'txt',
	'text/markdown': 'md',
	'text/x-markdown': 'md',
};

// Extensions for desktop pickers, MIME types for Android's picker (which greys out
// files it can't map from an extension alone, .md being the usual casualty).
export const NOTE_DOCUMENT_ACCEPT = [
	...NOTE_DOCUMENT_EXTENSIONS.map((extension) => `.${extension}`),
	...Object.keys(NOTE_DOCUMENT_MIME_EXTENSIONS),
].join(',');

export function getNoteDocumentExtension(fileName: string, mimeType = ''): string {
	const name = String(fileName || '');
	const dot = name.lastIndexOf('.');
	const fromName = dot > 0 ? name.slice(dot + 1).trim().toLowerCase() : '';
	if (fromName) return fromName;
	return NOTE_DOCUMENT_MIME_EXTENSIONS[String(mimeType || '').toLowerCase()] || '';
}

export function isSupportedNoteDocumentFile(file: { name: string; type: string }): boolean {
	return NOTE_DOCUMENT_EXTENSIONS.includes(getNoteDocumentExtension(file.name, file.type));
}
