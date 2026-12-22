// What a card says about one attached picture or document: its name, its type and size, and when
// it was added. Shared by the Images and Documents galleries and a note's attachments sheet, so all
// three say the same thing the same way.
//
// The interesting part is names. A picture's file name is usually something a camera or a phone
// made up: our own camera calls every shot "photo-1", "photo-2"... and starts again from 1 every
// time it opens, so one grocery list can collect five "photo-1"s. Phones do the same with IMG_2041
// and PXL_20261205_183022, and a picture added from a link gets named after the web address. None
// of that tells anyone anything, so a made-up name is never shown: the card says when the picture
// was added instead. A name somebody typed (a rename) always shows, because it won't look like any
// of these.
//
// Dependency-free so the tests can load it on its own.

import { attachmentBaseName, attachmentNameExtension } from './attachmentNames';

// Matched against the whole name, without its extension and without a trailing copy counter
// ("IMG_2041 (1)", "IMG_2041~2"), case ignored. Each line is one family of made-up names.
//
// Every pattern needs the digits, dates or hashes a machine puts there. A word a person would type
// ("Screenshot of the bill", "Mom & Dad", "received 2 boxes") must not match: hiding a real name is
// worse than showing a made-up one.
const MADE_UP_IMAGE_NAMES: readonly RegExp[] = [
	/^photo[\s_-]*\d+(-source)?$/, // ours: the camera in the image dialog and the scanner
	/^img[\s_-]*\d+([\s_-]+\d+)*([\s_-](hdr|burst\d*|bokeh|portrait|night|edit(ed)?|cover|top))?$/, // IMG_2041, IMG_20261205_183022, IMG_20261205_183022_HDR
	/^img-\d{8}-wa\d+$/, // WhatsApp
	/^(pxl|mvimg|pano)_\d{8}_\d+(\.[a-z_]+)?$/, // Pixel: PXL_20261205_183022123, PXL_20261205_183022123.PORTRAIT
	/^\d{8}[_-]\d{6}(\d{3})?([_-](hdr|\d+))?$/, // Samsung camera: 20261205_183022, 20261205_183022_HDR
	/^(screenshot|screen[\s_-]?shot|scr|capture)[\s_-]*\d.*$/, // Screenshot_20261205-183022_Chrome, Screenshot 2026-12-05 183022 (Windows), Screenshot 2026-12-05 at 6.30.22 PM (Mac)
	/^(dsc|dscn|dscf|_dsc|_mg|dji|gopr|gp|p)[_-]?\d{3,}([_-]\d+)?$/, // cameras: DSC_0042, DSCN1234, _MG_1234, DJI_0042, GOPR0012, P1010001
	/^(fb_img|received|snapchat|inshot)[_-]\d+([_-]\d+)*$/, // Facebook, Messenger downloads, Snapchat, InShot
	/^signal-\d{4}-\d{2}-\d{2}-[\d_-]+$/, // Signal
	/^photo_\d{4}-\d{2}-\d{2}_[\d_-]+$/, // Telegram
	/^messenger_creation_.+$/,
	/^(image|images|img|photo|picture|pic|unnamed|download|untitled|file|clipboard|blob)([\s_-]*\d+)*$/, // pasted or saved with no name at all: image.png, image (3).png, unnamed.jpg
	/^pasted[\s_-]*image([\s_-]*[\d-]+)*$/, // Pasted image 20261205183022 (Obsidian and friends)
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}([._-].*)?$/, // a UUID (imports, other apps)
	/^[0-9a-f._-]{16,}$/, // a long hash or hex blob
	/^\d{9,}([\s_-]\d+)*$/, // a timestamp, or digits nobody chose
	/[?&][a-z0-9_]+=|%[0-9a-f]{2}/, // a web address's query string or %20s: a picture added from a link is named after the URL
];

const COPY_COUNTER = /(\s*\(\d+\)|~\d+)$/;

/** True for a name a camera, phone or app made up (photo-1, IMG_2041, Screenshot_…), false for one somebody chose. */
export function isMadeUpImageName(fileName: string | null | undefined): boolean {
	const base = attachmentBaseName(fileName).trim().replace(COPY_COUNTER, '').trim().toLowerCase();
	if (!base) return true;
	return MADE_UP_IMAGE_NAMES.some((pattern) => pattern.test(base));
}

/** The name to show for a picture, without its extension, or null when it only has a made-up one. */
export function realImageName(fileName: string | null | undefined): string | null {
	if (isMadeUpImageName(fileName)) return null;
	return attachmentBaseName(fileName).trim() || null;
}

function parseTime(value: string | null | undefined): Date | null {
	const time = Date.parse(String(value || ''));
	return Number.isFinite(time) ? new Date(time) : null;
}

// The device's own locale (undefined), like the rest of the app's dates: 18/12 people get 18 Dec,
// 12/18 people get Dec 18. The year only when it isn't this year.

/** "Dec 18, 4:12 PM" (or "18 Dec, 16:12"): what an unnamed picture is called. */
export function formatAddedAt(value: string | null | undefined, now: Date = new Date()): string {
	const date = parseTime(value);
	if (!date) return '';
	return date.toLocaleString(undefined, {
		month: 'short',
		day: 'numeric',
		...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
		hour: 'numeric',
		minute: '2-digit',
	});
}

/** "Dec 18" (or "18 Dec"): the date at the end of a card's details line. */
export function formatAddedDay(value: string | null | undefined, now: Date = new Date()): string {
	const date = parseTime(value);
	if (!date) return '';
	return date.toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric',
		...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
	});
}

export function formatAttachmentBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const IMAGE_TYPE_BY_MIME: Readonly<Record<string, string>> = {
	'image/jpeg': 'JPG',
	'image/jpg': 'JPG',
	'image/pjpeg': 'JPG',
	'image/png': 'PNG',
	'image/webp': 'WEBP',
	'image/gif': 'GIF',
	'image/avif': 'AVIF',
	'image/heic': 'HEIC',
	'image/heif': 'HEIF',
	'image/svg+xml': 'SVG',
	'image/bmp': 'BMP',
	'image/tiff': 'TIFF',
};

/**
 * "JPG" for a picture. Its type, not its name's: a photo is recompressed when it's added, so
 * "IMG_1.jpg" may well be a WebP by now and the name would say the wrong thing.
 */
export function imageTypeLabel(fileName: string | null | undefined, mimeType: string | null | undefined): string {
	const fromMime = IMAGE_TYPE_BY_MIME[String(mimeType || '').trim().toLowerCase()];
	if (fromMime) return fromMime;
	const extension = attachmentNameExtension(fileName).slice(1).toUpperCase();
	if (extension === 'JPEG') return 'JPG';
	return extension || 'IMAGE';
}

/**
 * What a downloaded or shared picture is called: its name with the extension of what it actually
 * is. A photo is recompressed when it's added, so "IMG_1.jpg" may be a WebP by now; the stored
 * file's address knows (export goes by it too), and failing that its type does.
 */
export function imageDownloadName(fileName: string | null | undefined, originalUrl: string | null | undefined, mimeType: string | null | undefined): string {
	// A picture added from a link can be called "photo.jpg?w=800": the query goes first.
	const raw = String(fileName || '').trim().replace(/[?#].*$/, '');
	const base = attachmentBaseName(raw).trim() || 'image';
	const fromUrl = attachmentNameExtension(String(originalUrl || '').split(/[?#]/)[0]);
	if (fromUrl) return `${base}${fromUrl.toLowerCase()}`;
	const type = imageTypeLabel(raw, mimeType);
	return type === 'IMAGE' ? `${base}${attachmentNameExtension(raw)}` : `${base}.${type.toLowerCase()}`;
}

export type ImageCardText = {
	/** Its own name, or when it was added if it only has a made-up one. */
	title: string;
	/** Whether `title` is a real name. */
	named: boolean;
	/** "JPG · 180 KB · Dec 5". No date when the title already is one. */
	details: string;
};

export function describeImageForCard(image: {
	fileName: string | null | undefined;
	mimeType: string | null | undefined;
	byteSize: number;
	createdAt: string;
}, now: Date = new Date()): ImageCardText {
	const name = realImageName(image.fileName);
	const addedAt = formatAddedAt(image.createdAt, now);
	const title = name ?? addedAt;
	const details = [
		imageTypeLabel(image.fileName, image.mimeType),
		formatAttachmentBytes(image.byteSize),
		name ? formatAddedDay(image.createdAt, now) : null,
	].filter(Boolean).join(' · ');
	return { title, named: Boolean(name), details };
}
