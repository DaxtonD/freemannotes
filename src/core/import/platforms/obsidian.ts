import type { ParsedImport, RawFile } from '../ImportTypes';
import { parseMarkdownFolder } from './markdownFolder';

// Obsidian writes tags in the text as well as at the top. A tag needs at least one letter, which is
// how "#1 priority" and "room #204" stay what they are.
const INLINE_TAG = /(^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu;

/** The text with everything inside code blanked out, so a "#include" isn't a label. */
const withoutCode = (text: string): string => text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');

export const parseObsidian = (files: RawFile[]): Promise<ParsedImport> => (
	parseMarkdownFolder(files, {
		platform: 'obsidian',
		fallbackName: 'Obsidian',
		prepare: (body) => ({ body, labels: Array.from(withoutCode(body).matchAll(INLINE_TAG), (match) => match[2]) }),
	}));
