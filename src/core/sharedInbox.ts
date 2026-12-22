import React from 'react';
import { getDocumentUploadMaxBytes } from './instanceConfig';
import { isSupportedNoteDocumentFile } from './noteDocumentTypes';

/**
 * Share to Freeman Notes: Android's share sheet, or Share in Windows.
 *
 * The manifest (vite.config.ts, `share_target`) posts what was shared to /share-target, which the
 * service worker answers on its own (src/sw.js, receiveShare): it keeps the lot in IndexedDB and
 * opens the app as `/?share=<id>`. Nothing reaches the server, so it works offline, and a share made
 * while signed out simply waits here until you sign in.
 *
 * This file is the app's half: read the id from the address, wait until the app is ready (signed
 * in, workspace known, like the home-screen shortcuts), take the share out of IndexedDB and hand
 * it over as a draft note. The share is deleted as it's read, so a reload can't make a second note.
 */

// Must match SHARE_DB_NAME / SHARE_STORE in src/sw.js (tests/share-target.test.js checks).
const SHARE_DB_NAME = 'freemannotes-share-inbox';
const SHARE_STORE = 'shares';
const SHARE_PARAM = 'share';
/** The service worker's answer when it couldn't keep a share. */
export const SHARE_FAILED = 'failed';
/** Shares nobody came back for (signed out and never signed in, say) are cleared after this. */
const STALE_SHARE_MS = 7 * 24 * 60 * 60 * 1000;
/** MAX_SOURCE_FILE_BYTES in server/noteMediaRouter.js. */
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_TITLE_LENGTH = 200;

export type SharedItem = {
	id: string;
	receivedAt: number;
	title: string;
	text: string;
	url: string;
	files: File[];
};

/** A share as a new note: what goes in it, and what couldn't. */
export type ShareDraft = {
	title: string;
	body: string;
	links: string[];
	images: File[];
	documents: File[];
	/** Names of files we can't keep (a video, a zip) or that are too big. */
	leftOut: string[];
	/** Files that never reached the device: the share went the server's way (readInlineShare). */
	filesSkipped: number;
};

/** The share id the server's fallback uses: everything is in the address instead of IndexedDB. */
export const SHARE_INLINE = 'inline';
const INLINE_PARAMS = ['shareTitle', 'shareText', 'shareUrl', 'shareFiles'] as const;

/**
 * A share that came through the server instead of the service worker (server/shareTargetFallback.js:
 * the phone had the new manifest but not yet the service worker that answers shares). The text is
 * in the address; the files were left behind and only counted. Null for any other address.
 */
export function readInlineShare(search: string): { title: string; text: string; url: string; filesSkipped: number } | null {
	const params = new URLSearchParams(search);
	if (params.get(SHARE_PARAM) !== SHARE_INLINE) return null;
	const files = Number.parseInt(params.get('shareFiles') ?? '', 10);
	return {
		title: params.get('shareTitle') ?? '',
		text: params.get('shareText') ?? '',
		url: params.get('shareUrl') ?? '',
		filesSkipped: Number.isFinite(files) && files > 0 ? files : 0,
	};
}

/** The share id in this address (or SHARE_FAILED), else null. Exported for the tests. */
export function readShareId(search: string): string | null {
	const value = new URLSearchParams(search).get(SHARE_PARAM);
	return value && value.trim() ? value.trim() : null;
}

/** The same address without the share, everything else kept. Exported for the tests. */
export function stripShareParam(href: string): string {
	const url = new URL(href);
	url.searchParams.delete(SHARE_PARAM);
	for (const name of INLINE_PARAMS) url.searchParams.delete(name);
	return `${url.pathname}${url.search}${url.hash}`;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/gi;

/** A link as it appears in running text, without the full stop or bracket that ended the sentence. */
function trimLink(raw: string): string {
	let link = raw.replace(/[.,;:!?'"]+$/, '');
	if (link.endsWith(')') && !link.includes('(')) link = link.slice(0, -1);
	return link;
}

/**
 * What a share becomes. Apps fill the three text fields however they like: Chrome sends the page
 * title as `title` and the address as `text` with `url` empty, others put the link in `url`, some
 * wrap it in a sentence. So: every link anywhere becomes a link preview; the text is the body unless
 * it's nothing but that link; the title is kept unless it just repeats the text or the link.
 */
export function shareToDraft(item: Pick<SharedItem, 'title' | 'text' | 'url' | 'files'>, limits: { maxImageBytes: number; maxDocumentBytes: number }): ShareDraft {
	const text = String(item.text || '').trim();
	const links: string[] = [];
	for (const raw of [String(item.url || '').trim(), ...(text.match(URL_PATTERN) ?? [])]) {
		const link = trimLink(raw);
		if (/^https?:\/\//i.test(link) && !links.includes(link)) links.push(link);
	}
	const body = links.includes(text) ? '' : text;
	let title = String(item.title || '').trim().slice(0, MAX_TITLE_LENGTH);
	if (title && (title === text || links.includes(title))) title = '';

	const images: File[] = [];
	const documents: File[] = [];
	const leftOut: string[] = [];
	for (const file of item.files ?? []) {
		const name = file.name || 'file';
		if (String(file.type || '').startsWith('image/')) {
			if (file.size <= limits.maxImageBytes) images.push(file);
			else leftOut.push(name);
		} else if (isSupportedNoteDocumentFile({ name, type: file.type })) {
			if (file.size <= limits.maxDocumentBytes) documents.push(file);
			else leftOut.push(name);
		} else {
			leftOut.push(name);
		}
	}
	return { title, body, links, images, documents, leftOut, filesSkipped: 0 };
}

function openShareDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(SHARE_DB_NAME, 1);
		request.onupgradeneeded = () => {
			if (!request.result.objectStoreNames.contains(SHARE_STORE)) request.result.createObjectStore(SHARE_STORE, { keyPath: 'id' });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/** Takes a share out of IndexedDB (read and deleted in one go), and clears any left over for a week. */
async function takeShare(id: string): Promise<SharedItem | null> {
	const db = await openShareDb();
	try {
		return await new Promise<SharedItem | null>((resolve, reject) => {
			const tx = db.transaction(SHARE_STORE, 'readwrite');
			const store = tx.objectStore(SHARE_STORE);
			let found: SharedItem | null = null;
			const cursor = store.openCursor();
			const cutoff = Date.now() - STALE_SHARE_MS;
			cursor.onsuccess = () => {
				const current = cursor.result;
				if (!current) return;
				const value = current.value as SharedItem;
				if (value.id === id) {
					found = value;
					current.delete();
				} else if (!(value.receivedAt > cutoff)) {
					current.delete();
				}
				current.continue();
			};
			tx.oncomplete = () => resolve(found);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

/**
 * `gone`: the address named a share that isn't in the inbox any more (this launch was a reload,
 * or another tab took it). Said out loud so the "Save to" cover, which goes up the moment a share
 * address opens the app, isn't left waiting for something that will never come.
 */
export type ShareArrival = { kind: 'draft'; draft: ShareDraft } | { kind: 'failed' } | { kind: 'gone' };

/** Whether this page was opened by a share (its address carries one). Read before it's stripped. */
export function pageOpenedByShare(): boolean {
	return typeof window !== 'undefined' && readShareId(window.location.search) !== null;
}

/**
 * Runs `run` once with what was shared, as soon as `ready` (signed in, with the active workspace and
 * its role known). Waits on that rather than a timer: on two bars it can take seconds, offline the
 * cached workspace makes it instant. The parameter leaves the address bar straight away.
 */
export function useShareTarget(ready: boolean, run: (arrival: ShareArrival) => void): void {
	const pendingRef = React.useRef<string | null>(typeof window === 'undefined' ? null : readShareId(window.location.search));
	// Read now: the address is cleaned up before the app is ready, and this share lives only in it.
	const inlineRef = React.useRef(typeof window === 'undefined' ? null : readInlineShare(window.location.search));
	const runRef = React.useRef(run);
	runRef.current = run;

	React.useEffect(() => {
		const id = pendingRef.current;
		if (!id) return;
		try {
			window.history.replaceState(window.history.state, '', stripShareParam(window.location.href));
		} catch {
			/* pendingRef is the real guard. */
		}
		if (!ready) return;
		pendingRef.current = null;
		if (id === SHARE_FAILED) {
			runRef.current({ kind: 'failed' });
			return;
		}
		if (id === SHARE_INLINE) {
			const inline = inlineRef.current;
			inlineRef.current = null;
			if (!inline) {
				runRef.current({ kind: 'gone' });
				return;
			}
			const draft = shareToDraft({ title: inline.title, text: inline.text, url: inline.url, files: [] }, { maxImageBytes: MAX_IMAGE_BYTES, maxDocumentBytes: getDocumentUploadMaxBytes() });
			runRef.current({ kind: 'draft', draft: { ...draft, filesSkipped: inline.filesSkipped } });
			return;
		}
		void takeShare(id)
			.then((item) => {
				// Gone already: this launch was a reload, or another tab took it.
				if (!item) {
					runRef.current({ kind: 'gone' });
					return;
				}
				runRef.current({ kind: 'draft', draft: shareToDraft(item, { maxImageBytes: MAX_IMAGE_BYTES, maxDocumentBytes: getDocumentUploadMaxBytes() }) });
			})
			.catch((error) => {
				console.warn('[share] could not read what was shared', error);
				runRef.current({ kind: 'failed' });
			});
	}, [ready]);
}
