import { makeNoteId } from '../../noteModel';
import { markdownToNoteJson } from '../../markdown/fromMarkdown';
import { noLeftovers, type ParsedImport, type ParsedNote, type RawFile } from '../ImportTypes';

// OneNote exports pages as Word documents. Each "Heading 1" starts a new note.
//
// Step 7 of the import plan does this properly. For now it's what it always was, minus the part where
// two files at once imported nothing.

export async function parseOneNote(files: RawFile[]): Promise<ParsedImport> {
	const leftovers = noLeftovers();
	const notes: ParsedNote[] = [];
	for (const file of files.filter((candidate) => candidate.ext === 'docx')) {
		try {
			const mammoth = await import('mammoth');
			const { value: html } = await mammoth.convertToHtml({ arrayBuffer: await (await file.blob()).arrayBuffer() });
			const markdown = html
				.replace(/<h([1-6])[^>]*>(.*?)<\/h\1>/gi, (_all, level: string, text: string) => `\n\n${'#'.repeat(Number(level))} ${text}\n\n`)
				.replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**')
				.replace(/<em[^>]*>(.*?)<\/em>/gi, '*$1*')
				.replace(/<li[^>]*>(.*?)<\/li>/gi, '\n- $1')
				.replace(/<\/(ul|ol)>/gi, '\n\n')
				.replace(/<p[^>]*>(.*?)<\/p>/gi, '$1\n\n')
				.replace(/<[^>]+>/g, '')
				.replace(/&nbsp;/g, ' ')
				.replace(/&lt;/g, '<')
				.replace(/&gt;/g, '>')
				.replace(/&amp;/g, '&')
				.trim();
			const fileTitle = file.name.replace(/\.docx$/i, '');
			const sections = markdown.split(/^# /m);
			const intro = sections.shift()?.trim();
			if (intro) sections.unshift(`${fileTitle}\n${intro}`);
			sections.forEach((section, position) => {
				const [title, ...body] = section.split('\n');
				notes.push({
					noteId: makeNoteId('onenote'),
					sourceKey: `onenote:${file.path}:${position}`,
					title: title.trim(),
					type: 'text',
					richContent: markdownToNoteJson(body.join('\n').trim()),
					labels: [],
					collectionPath: [],
					colorToken: null,
					pinned: false,
					archived: false,
					webLinks: [],
					files: [],
				});
			});
		} catch {
			leftovers.unreadable.push(file.name);
		}
	}
	return { platform: 'onenote', suggestedName: 'OneNote', notes, leftovers };
}
