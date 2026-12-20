import type { ParsedImport, RawFile } from '../ImportTypes';
import { fileTitle, parseMarkdownFolder } from './markdownFolder';

// Notion puts a 32-character id after every name: "Trip 0123456789abcdef0123456789abcdef.md", and the
// pages inside it go in a folder called "Trip 0123...".
const withoutId = (name: string): string => name.replace(/\s+[a-f0-9]{32}$/i, '').trim();

export const parseNotion = (files: RawFile[]): Promise<ParsedImport> => (
	parseMarkdownFolder(files, {
		platform: 'notion',
		fallbackName: 'Notion',
		titleOf: (file) => withoutId(fileTitle(file)),
		folderName: withoutId,
	}));
