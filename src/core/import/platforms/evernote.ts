import { createMarkdownParser } from '../../markdown/markdownParser';
import { markdownToNoteJson, type FromMarkdownOptions } from '../../markdown/fromMarkdown';
import { makeNoteId } from '../../noteModel';
import { FileIndex, NoteFiles } from '../fileIndex';
import { noLeftovers, type ParsedImport, type ParsedNote, type RawFile } from '../ImportTypes';
import { breathe } from '../readFiles';
import { enmlToMarkdown } from './enml';
import { readChecklist } from './markdownNote';

// ─────────────────────────────────────────────────────────────────────────────
// Evernote's export: one .enex file per notebook (or one for a pile of notes), each an XML file with
// every note, its tags and dates, and its pictures and files packed inside as base64.
//
//   <en-export>
//     <note>
//       <title>…</title>
//       <content><![CDATA[ <en-note>…</en-note> ]]></content>
//       <created>20231001T120000Z</created>  <updated>…</updated>
//       <tag>Home</tag> <tag>…</tag>
//       <note-attributes><source-url>…</source-url></note-attributes>
//       <resource><data encoding="base64">…</data><mime>image/png</mime>
//         <resource-attributes><file-name>receipt.png</file-name></resource-attributes></resource>
//     </note>
//   </en-export>
//
// Read by hand rather than with an XML parser: a big notebook runs to hundreds of megabytes, nearly
// all of it base64 that's only decoded if that file is actually uploaded. So a file is kept as the
// slice of text it sits in, and turned into bytes only when somebody asks for it.
//
// Several .enex files means several notebooks, and each becomes a collection. One file is one
// notebook, so it names the workspace instead.
//
// Evernote doesn't export the trash, and has no note ids in the file, so a note is recognised again
// by its notebook, when it was made and its title.
// ─────────────────────────────────────────────────────────────────────────────

const { unescapeAll } = createMarkdownParser().utils;
const decode = (text: string): string => text.replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (code) => unescapeAll(code));
const cdata = (text: string): string => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

/** The text inside the first <tag>…</tag>, or null. */
function field(xml: string, tag: string): string | null {
	const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
	return match ? match[1] : null;
}

function fields(xml: string, tag: string): string[] {
	return Array.from(xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi')), (match) => match[1]);
}

/** "20231001T120000Z" → ms. Evernote always writes UTC in exactly this shape. */
export function enexDate(value: string | null): number | undefined {
	const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value?.trim() ?? '');
	if (!match) return undefined;
	const [, year, month, day, hour, minute, second] = match.map(Number);
	const time = Date.UTC(year, month - 1, day, hour, minute, second);
	return Number.isFinite(time) ? time : undefined;
}

const EXTENSION_BY_MIME: Record<string, string> = {
	'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic',
	'image/heif': 'heif', 'image/tiff': 'tiff', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg',
	'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md', 'text/csv': 'csv', 'application/rtf': 'rtf',
	'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'application/vnd.oasis.opendocument.text': 'odt', 'application/vnd.oasis.opendocument.spreadsheet': 'ods',
	'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'audio/amr': 'amr', 'video/mp4': 'mp4',
};

const extensionOf = (name: string): string => (/\.([^./]+)$/.exec(name)?.[1] ?? '').toLowerCase();

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
	const binary = atob(base64.replace(/[^A-Za-z0-9+/=]/g, ''));
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

/** One packed file as a RawFile, decoded only when read. */
function resourceFile(resource: string, notePath: string, index: number): RawFile {
	const mime = (field(resource, 'mime') ?? '').trim().toLowerCase();
	const given = decode(cdata(field(field(resource, 'resource-attributes') ?? '', 'file-name') ?? '')).trim().replace(/[\\/]/g, '-');
	const fallbackExt = EXTENSION_BY_MIME[mime] ?? (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/g, '');
	const name = given && extensionOf(given) ? given : `${given || `attachment-${index + 1}`}.${fallbackExt}`;
	const data = field(resource, 'data') ?? '';
	const bytes = (): Uint8Array<ArrayBuffer> => base64ToBytes(data);
	return {
		path: `${notePath}/${index + 1}-${name}`,
		name,
		ext: extensionOf(name),
		text: async () => new TextDecoder().decode(bytes()),
		blob: async () => new Blob([bytes()], mime ? { type: mime } : undefined),
	};
}

export async function parseEvernote(files: RawFile[]): Promise<ParsedImport> {
	const leftovers = noLeftovers();
	const exports = files.filter((file) => file.ext === 'enex');
	const notebookOf = (file: RawFile): string => file.name.replace(/\.enex$/i, '').trim();
	// No files of its own to look things up in: every attachment arrives already in hand.
	const noIndex = new FileIndex([]);
	const notes: ParsedNote[] = [];
	let read = 0;

	for (const file of exports) {
		const notebook = notebookOf(file);
		let xml: string;
		try {
			xml = await file.text();
		} catch {
			leftovers.unreadable.push(file.name);
			continue;
		}
		let position = 0;
		for (;;) {
			const start = xml.indexOf('<note>', position);
			if (start === -1) break;
			const end = xml.indexOf('</note>', start);
			if (end === -1) { leftovers.unreadable.push(file.name); break; }
			position = end + 7;
			const block = xml.slice(start + 6, end);
			read += 1;
			if (read % 25 === 0) await breathe();

			try {
				// A note's own text can't contain "<resource>", so the files start after the content.
				const contentEnd = block.indexOf('</content>');
				const head = contentEnd === -1 ? block : block.slice(0, contentEnd + 10);
				const title = decode(cdata(field(head, 'title') ?? '')).trim();
				const created = enexDate(field(block, 'created'));
				const updated = enexDate(field(block, 'updated'));
				const markdown = enmlToMarkdown(cdata(field(head, 'content') ?? ''));
				const notePath = `${file.path}/${read}`;

				const noteFiles = new NoteFiles(noIndex, notePath, leftovers);
				fields(block.slice(Math.max(0, contentEnd)), 'resource').forEach((resource, index) => {
					noteFiles.addFile(resourceFile(resource, notePath, index));
				});

				if (!title && !markdown.trim() && noteFiles.files.length === 0) {
					leftovers.empty += 1;
					continue;
				}
				const options: FromMarkdownOptions = {
					// Every file is attached already; a link to the web stays a link.
					onFile: () => false,
				};
				const items = readChecklist(markdown, options);
				const attributes = field(block, 'note-attributes') ?? '';
				const sourceUrl = decode(field(attributes, 'source-url') ?? '').trim();
				notes.push({
					noteId: makeNoteId('note'),
					sourceKey: `evernote:${notebook}:${created ?? ''}:${title}`,
					title,
					type: items ? 'checklist' : 'text',
					...(items ? { items } : { richContent: markdownToNoteJson(markdown, options) }),
					createdAt: created ?? updated,
					updatedAt: updated ?? created,
					labels: [...new Set(fields(block, 'tag').map((tag) => decode(cdata(tag)).trim()).filter(Boolean))],
					collectionPath: exports.length > 1 && notebook ? [notebook] : [],
					colorToken: null,
					pinned: false,
					archived: false,
					// A clipped web page keeps the page it came from, with its preview.
					webLinks: /^https?:\/\//i.test(sourceUrl) ? [sourceUrl] : [],
					files: noteFiles.files,
				});
			} catch {
				leftovers.unreadable.push(`${notebook}: ${read}`);
			}
		}
	}
	notes.sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
	return {
		platform: 'evernote',
		suggestedName: exports.length === 1 ? notebookOf(exports[0]) || 'Evernote' : 'Evernote',
		notes,
		leftovers,
	};
}
