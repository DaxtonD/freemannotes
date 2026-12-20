import type { ParsedImport, RawFile } from '../ImportTypes';
import { parseMarkdownFolder } from './markdownFolder';

/** Markdown and text files that didn't come from anywhere we recognise. */
export const parseGeneric = (files: RawFile[]): Promise<ParsedImport> => (
	parseMarkdownFolder(files, { platform: 'generic', fallbackName: 'Imported Notes' }));
