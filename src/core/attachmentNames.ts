// Names of attached images and documents: the rules for renaming them, and the names that have
// been given but haven't reached the server yet.
//
// A rename only changes the part before the extension. The extension stays the file's own, since
// it's what makes a download open in the right app. server/attachmentNames.js applies the same
// rules on the way in; these are here so the app can show the result before the server has seen it.
//
// Dependency-free on purpose: the image and document stores both read the pending names, and the
// rename queue (attachmentRenameQueue.ts) imports both stores.

export const MAX_ATTACHMENT_NAME_LENGTH = 120;

/** ".pdf" from "Report.final.pdf"; "" when there's no plausible extension ("Mr. Smith notes"). */
export function attachmentNameExtension(fileName: string | null | undefined): string {
	const match = /\.[A-Za-z0-9]{1,10}$/.exec(String(fileName || '').trim());
	return match ? match[0] : '';
}

/** "Report.final" from "Report.final.pdf": what a rename field starts with. */
export function attachmentBaseName(fileName: string | null | undefined): string {
	const name = String(fileName || '').trim();
	const extension = attachmentNameExtension(name);
	return extension ? name.slice(0, -extension.length) : name;
}

/** What somebody typed, the way the server will store it. Empty means "no name". */
export function cleanAttachmentBaseName(raw: string, extension = ''): string {
	// Whitespace first, so a tab or newline between two words becomes a space rather than vanishing.
	let text = String(raw ?? '')
		.replace(/\s+/g, ' ')
		.replace(/[\u0000-\u001f\u007f]/g, '')
		.replace(/[\\/]/g, '-')
		.trim();
	if (extension && text.toLowerCase().endsWith(extension.toLowerCase())) {
		text = text.slice(0, -extension.length).trim();
	}
	return text.slice(0, MAX_ATTACHMENT_NAME_LENGTH).trim();
}

/** "Tax return" + the extension of "IMG_2041.pdf" -> "Tax return.pdf". */
export function withAttachmentExtension(baseName: string, currentFileName: string | null | undefined): string {
	return `${baseName}${attachmentNameExtension(currentFileName)}`;
}

/** How two image names are compared for "already used in this note", as the upload dialog does. */
export function normalizeAttachmentName(name: string | null | undefined): string {
	return attachmentBaseName(name).replace(/\s+/g, ' ').trim().toLowerCase();
}

// ── Names given but not yet confirmed by the server ─────────────────────────────────────────────
// Filled by the rename queue. The stores lay these over whatever the server (or their offline
// cache) last said, so a rename shows at once, offline included, and a list fetched before the
// rename has been sent can't flash the old name back.

export type AttachmentKind = 'image' | 'document';

const pendingNames = new Map<string, string>();
const keyOf = (kind: AttachmentKind, id: string): string => `${kind}:${id}`;

/** The base name waiting to be sent, or undefined. '' for a document means "back to its file name". */
export function getPendingAttachmentName(kind: AttachmentKind, id: string): string | undefined {
	return pendingNames.get(keyOf(kind, id));
}

export function hasPendingAttachmentNames(): boolean {
	return pendingNames.size > 0;
}

export function setPendingAttachmentName(kind: AttachmentKind, id: string, name: string | null): void {
	if (name === null) pendingNames.delete(keyOf(kind, id));
	else pendingNames.set(keyOf(kind, id), name);
}

export function clearPendingAttachmentNames(): void {
	pendingNames.clear();
}
