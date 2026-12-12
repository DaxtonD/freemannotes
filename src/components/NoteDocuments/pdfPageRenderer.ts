// One render queue and one memory budget per PDF viewer, shared by every page in it.
//
// Before this, each page started drawing the moment it entered the drawing window and threw its
// picture away the moment it left. Three complaints traced back to that:
//
// - The page you were looking at shared the CPU with four or five neighbours nobody was looking
//   at, so on a heavy plan set it tended to be the last one to appear instead of the first.
// - Scroll from page 3 to page 23 and back, and page 3 was drawn again from nothing.
// - After a zoom, every page in the window held its old canvas AND a new one at the same moment,
//   plus pdf.js's own scratch canvases for each. WebKit caps the total canvas memory a page may
//   hold, and a canvas it won't give memory to cannot draw, which on screen is a white page. That
//   is my best explanation for the iPhone "pages go white when I pinch" reports. It's reasoning,
//   not a measurement: nobody here has an iPhone to test on.
//
// So now:
//
// - Pages ask the queue to draw and it runs ONE render at a time, the most on-screen page first.
//   A render in progress steps aside when something more on screen is waiting: it's paused, not
//   thrown away, through pdf.js's own onContinue hook (the same one pdf.js's viewer uses).
// - Everything pauses while a pinch or zoom is moving, so the gesture gets the main thread.
// - A page leaving the drawing window hands its canvas to the keeper instead of destroying it.
//   Coming back to it is instant, for as many pages as the device's budget holds.

import type { PDFPageProxy } from 'pdfjs-dist';
import { debugLog } from '../../core/debugLog';

export type PdfRenderTask = ReturnType<PDFPageProxy['render']>;

/** 'page' draws a whole page; 'detail' redraws the on-screen part of a zoomed page sharper. */
export type PdfRenderKind = 'page' | 'detail';

export type PdfRenderJob = {
	/** The page's element. How much of it is on screen decides what runs first. */
	host: HTMLElement;
	kind: PdfRenderKind;
	/**
	 * Does the drawing. Every pdf.js render task it starts goes through `attach`, so the queue can
	 * pause it, with the canvas's pixel count, so the queue learns how fast this device draws.
	 */
	run: (attach: (task: PdfRenderTask, pixels: number) => void) => Promise<void>;
};

export type PdfPageRenderer = {
	/** The most pixels one page canvas may have on this device. Past it a page is drawn a little softer. */
	maxCanvasPixels: number;
	/**
	 * The most pixels a whole-page canvas should have right now: what this device draws in about
	 * a second, as measured on this document's own pages, within [a floor, maxCanvasPixels].
	 * Past it, the on-screen part of the page is redrawn sharp on its own (the 'detail' render).
	 */
	pageCanvasPixels: () => number;
	/** Queue a render. Call what comes back to take it out again (it's fine to call it after it ran). */
	schedule: (job: PdfRenderJob) => () => void;
	/** True while a pinch or zoom is moving: renders pause at their next step until it lands. */
	hold: (held: boolean) => void;
	/** A page left the drawing window with this canvas on it. The keeper calls `release` once it's over budget. */
	keep: (pageNumber: number, pixels: number, release: () => void) => void;
	/** The page is back in the drawing window (or gone), so its canvas is no longer the keeper's to throw away. */
	unkeep: (pageNumber: number) => void;
	/** Throw away everything kept: a different file was loaded into the viewer. */
	releaseKept: () => void;
};

export type PdfRenderBudget = { maxCanvasPixels: number; keepPixels: number };

// pdf.js's own viewer limits a canvas to 5,242,880 pixels (5 MP, 20 MB) on iPhones and Android
// ("Limit canvas size to 5 mega-pixels on mobile", web/app_options.js). We use that on iPhones,
// where the WebKit canvas-memory ceiling is the suspect. Android stays on the 8 MP it has had all
// along, because that's what has been tested on real plan sets there and it isn't the platform
// going white.
const IOS_MAX_CANVAS_PIXELS = 5_242_880;
const MAX_CANVAS_PIXELS = 8_000_000;

// How many pixels of pages that have left the drawing window may be kept, on top of the pages
// in it. 4 bytes a pixel, so 12 MP is 48 MB: at fit width on a phone that's six or so letter pages
// or a dozen plan sheets, and on an iPhone it leaves the drawing window plus one render in flight
// comfortably under the few hundred MB WebKit allows. Desktop browsers have far more room. pdf.js's
// own viewer keeps 10 drawn pages regardless of size, which is the same idea counted in pages.
const IOS_KEEP_PIXELS = 12_000_000;
const PHONE_KEEP_PIXELS = 24_000_000;
const DESKTOP_KEEP_PIXELS = 48_000_000;

/** pdf.js's own iOS test (web/app_options.js), iPads that claim to be Macs included. */
function isIos(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /\b(iPad|iPhone|iPod)(?=;)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function pdfRenderBudget(isCoarsePointer: boolean): PdfRenderBudget {
	if (isIos()) return { maxCanvasPixels: IOS_MAX_CANVAS_PIXELS, keepPixels: IOS_KEEP_PIXELS };
	return { maxCanvasPixels: MAX_CANVAS_PIXELS, keepPixels: isCoarsePointer ? PHONE_KEEP_PIXELS : DESKTOP_KEEP_PIXELS };
}

// Urgency, lowest first: a page on screen, then the sharper redraw of a page on screen, then
// everything off screen. Within a tier, more of it on screen (or less far away) goes first.
const TIER_SPAN = 1e7;

type Entry = {
	job: PdfRenderJob;
	/** A paused render's way back in: calling it carries on exactly where it stopped. */
	resume: (() => void) | null;
	/** Finished, failed or taken out. */
	done: boolean;
	/** Time spent actually drawing, not paused or waiting its turn. */
	activeMs: number;
	runningSince: number | null;
	/** The canvas size it's drawing, and whether pdf.js finished it (not cancelled). */
	pixels: number;
	drawn: boolean;
};

// How fast this device draws this document, in pixels a millisecond, learned from real renders.
// A construction print on a jobsite laptop (his report, 2026-12-11) drew so slowly that every
// zoom meant a long wait for a full 8 MP page, most of it off screen. A whole page is now sized
// to draw in about a second; the part on screen still gets drawn sharp on its own. A fast
// desktop measures well over 8 MP a second, so it stays at the cap and nothing changes there.
/** About how long a whole page may take to draw: a human-scale wait, not a network one. */
const PAGE_DRAW_TARGET_MS = 1000;
/** Never below this, so a slow device's pages aren't mush before the sharp redraw lands. */
const MIN_PAGE_CANVAS_PIXELS = 2_000_000;
/** Renders this short say more about overhead than drawing speed. */
const MIN_SAMPLE_MS = 40;

export function createPdfPageRenderer(options: { getView: () => DOMRect | null; budget: PdfRenderBudget }): PdfPageRenderer {
	const { getView, budget } = options;
	const waiting = new Set<Entry>();
	let running: Entry | null = null;
	let held = false;
	let pumpQueued = false;
	let pixelsPerMs: number | null = null;

	const startClock = (entry: Entry): void => {
		entry.runningSince = performance.now();
	};
	const stopClock = (entry: Entry): void => {
		if (entry.runningSince === null) return;
		entry.activeMs += performance.now() - entry.runningSince;
		entry.runningSince = null;
	};
	const pageCanvasPixels = (): number => {
		if (pixelsPerMs === null) return budget.maxCanvasPixels;
		return Math.round(Math.min(budget.maxCanvasPixels, Math.max(MIN_PAGE_CANVAS_PIXELS, pixelsPerMs * PAGE_DRAW_TARGET_MS)));
	};

	const tierOf = (entry: Entry, view: DOMRect | null): { tier: number; within: number } => {
		const rect = entry.job.host.getBoundingClientRect();
		if (!view) return { tier: 0, within: 0 };
		const overlapY = Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top);
		const overlapX = Math.min(rect.right, view.right) - Math.max(rect.left, view.left);
		if (overlapY > 0 && overlapX > 0) return { tier: entry.job.kind === 'page' ? 0 : 1, within: -overlapY };
		return { tier: 2, within: rect.top >= view.bottom ? rect.top - view.bottom : view.top - rect.bottom };
	};
	const priorityOf = (entry: Entry, view: DOMRect | null): number => {
		const { tier, within } = tierOf(entry, view);
		return tier * TIER_SPAN + within;
	};

	// Only a better TIER interrupts a render. Two pages both on screen don't take turns every few
	// milliseconds as the scroll shifts which one shows more; the one already drawing finishes.
	const somethingMoreUrgent = (entry: Entry): boolean => {
		if (waiting.size === 0) return false;
		const view = getView();
		const mine = tierOf(entry, view).tier;
		for (const other of waiting) {
			if (tierOf(other, view).tier < mine) return true;
		}
		return false;
	};

	const pump = (): void => {
		pumpQueued = false;
		if (running || held || waiting.size === 0) return;
		const view = getView();
		let next: Entry | null = null;
		let best = Infinity;
		for (const entry of waiting) {
			const priority = priorityOf(entry, view);
			if (priority < best) {
				best = priority;
				next = entry;
			}
		}
		if (!next) return;
		waiting.delete(next);
		running = next;
		startClock(next);
		if (next.resume) {
			const resume = next.resume;
			next.resume = null;
			resume();
			return;
		}
		const entry = next;
		void entry.job
			.run((task, pixels) => attach(entry, task, pixels))
			.catch(() => undefined)
			.finally(() => finish(entry));
	};

	// Pages schedule from their effects, one after another in the same commit. Starting the first
	// one straight away would start whichever page happens to come first in the document (often one
	// off screen) before the one you're looking at had even asked. So wait until they've all asked.
	const pumpSoon = (): void => {
		if (pumpQueued) return;
		pumpQueued = true;
		queueMicrotask(pump);
	};

	const finish = (entry: Entry): void => {
		stopClock(entry);
		if (!entry.done && entry.drawn && entry.pixels > 0 && entry.activeMs >= MIN_SAMPLE_MS) {
			const sample = entry.pixels / entry.activeMs;
			// Weighted toward what came before, so one unusually busy or empty page doesn't swing it.
			pixelsPerMs = pixelsPerMs === null ? sample : pixelsPerMs * 0.7 + sample * 0.3;
			debugLog('pdf-draw', {
				kind: entry.job.kind,
				megapixels: Math.round(entry.pixels / 1e4) / 100,
				ms: Math.round(entry.activeMs),
				megapixelsPerSecond: Math.round(sample * 100) / 100,
				pageBudgetMegapixels: Math.round(pageCanvasPixels() / 1e4) / 100,
			});
		}
		entry.done = true;
		entry.resume = null;
		waiting.delete(entry);
		if (running === entry) {
			running = null;
			pumpSoon();
		}
	};

	const attach = (entry: Entry, task: PdfRenderTask, pixels: number): void => {
		entry.pixels = pixels;
		// Only a render pdf.js finished teaches the queue anything; a cancelled one says nothing.
		if (task.promise) {
			task.promise.then(() => {
				entry.drawn = true;
			}, () => undefined);
		}
		// pdf.js calls this between slices of drawing, handing over the function that does the next
		// slice. Call it now to carry on, or hold on to it to pause.
		task.onContinue = (proceed: () => void): void => {
			if (entry.done || (running === entry && !held && !somethingMoreUrgent(entry))) {
				proceed();
				return;
			}
			entry.resume = proceed;
			stopClock(entry);
			if (running === entry) running = null;
			waiting.add(entry);
			pumpSoon();
		};
	};

	const kept = new Map<number, { pixels: number; release: () => void }>();
	let keptPixels = 0;

	const unkeep = (pageNumber: number): void => {
		const entry = kept.get(pageNumber);
		if (!entry) return;
		kept.delete(pageNumber);
		keptPixels -= entry.pixels;
	};

	return {
		maxCanvasPixels: budget.maxCanvasPixels,
		pageCanvasPixels,
		schedule: (job) => {
			const entry: Entry = { job, resume: null, done: false, activeMs: 0, runningSince: null, pixels: 0, drawn: false };
			waiting.add(entry);
			pumpSoon();
			return () => {
				if (entry.done) return;
				// The owner cancels its own pdf.js task; this just frees the slot for the next one.
				finish(entry);
			};
		},
		hold: (value) => {
			held = value;
			if (!held) pumpSoon();
		},
		keep: (pageNumber, pixels, release) => {
			unkeep(pageNumber);
			kept.set(pageNumber, { pixels, release });
			keptPixels += pixels;
			// A Map iterates oldest first, so this lets go of the pages left longest ago.
			for (const [page, entry] of kept) {
				if (keptPixels <= budget.keepPixels) break;
				kept.delete(page);
				keptPixels -= entry.pixels;
				entry.release();
			}
		},
		unkeep,
		releaseKept: () => {
			const entries = [...kept.values()];
			kept.clear();
			keptPixels = 0;
			for (const entry of entries) entry.release();
		},
	};
}
