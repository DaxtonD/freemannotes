'use strict';

// Names people give attached images and documents when they rename them.
//
// A rename only ever changes the part before the extension. The extension comes from the file
// itself, because it is what makes a download open in the right app: "Tax return" for a PDF is
// saved as "Tax return.pdf" however it was typed, and typing "Tax return.pdf" doesn't make it
// "Tax return.pdf.pdf". src/core/attachmentNames.ts is the client's copy of the same rules.

const MAX_ATTACHMENT_NAME_LENGTH = 120;

const IMAGE_EXTENSION_BY_MIME = {
	'image/jpeg': '.jpg',
	'image/png': '.png',
	'image/webp': '.webp',
	'image/gif': '.gif',
	'image/avif': '.avif',
};

/** ".pdf" from "Report.final.pdf"; "" when there's no plausible extension ("Mr. Smith notes"). */
function attachmentNameExtension(fileName) {
	const match = /\.[A-Za-z0-9]{1,10}$/.exec(String(fileName || '').trim());
	return match ? match[0] : '';
}

/**
 * What somebody typed, made safe to store and show: no control characters, no path separators
 * (it ends up as a download's file name), one space where they typed several, and a length cap.
 * An empty result means "no name".
 */
function cleanAttachmentBaseName(raw, extension = '') {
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

/** The extension a renamed image keeps: its current one, or one from its type. */
function imageNameExtension(fileName, mimeType) {
	return attachmentNameExtension(fileName) || IMAGE_EXTENSION_BY_MIME[String(mimeType || '').toLowerCase()] || '';
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids here are Postgres uuids; anything else is a 404 rather than a Prisma error and a 500. */
function looksLikeUuid(value) {
	return UUID_PATTERN.test(String(value || ''));
}

module.exports = {
	MAX_ATTACHMENT_NAME_LENGTH,
	attachmentNameExtension,
	cleanAttachmentBaseName,
	imageNameExtension,
	looksLikeUuid,
};
