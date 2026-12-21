import type { ImportPlatform } from '../../core/import/ImportTypes';

const NAMES: Partial<Record<ImportPlatform, string>> = { obsidian: 'Obsidian', keep: 'Google Keep', joplin: 'Joplin', notion: 'Notion', onenote: 'OneNote', evernote: 'Evernote' };

/** What to call where the notes came from. App names are the same in every language. */
export const platformLabel = (platform: ImportPlatform, t: (key: string) => string): string => NAMES[platform] ?? t('importExport.plainFiles');
