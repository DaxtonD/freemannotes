import { test, expect } from './support/fixtures';
import { ensureWritableWorkspace, login, loginReusingSession } from './support/app';

/**
 * A fresh install opens onto a grid that stays put.
 *
 * Every Playwright test gets a new browser context: no IndexedDB, no localStorage, nothing this
 * device has ever seen. That is a fresh install, which is where the grid used to come apart (his
 * report, 2026-12-07): the splash lifted onto blank cards at invented heights, and then for the
 * next 30-40s cards flew between columns and vanished as each note's document arrived. Measured on
 * his account: 500-900 column changes and ~140 visible jumps after the splash, 7 runs of 9.
 *
 * The causes, each fixed and each covered by what this records:
 *   - a fixed 5s timer that gave up waiting, plus a reveal check that took a skeleton for a card;
 *   - skeletons' invented heights recorded as measurements;
 *   - shared notes, image/document counts and the legacy pin bit missing from the note digest;
 *   - the grid not reading the digest when deciding what is trashed and where pinned notes go;
 *   - pins, card size and text size waiting behind unrelated IndexedDB work;
 *   - the attachment chip reading its empty never-loaded cache as "0 attachments", which dropped
 *     the paperclip row off every PDF card ~15s in and shoved the rows below up 42px each.
 *
 * What it asserts is what he described wanting: the cards appear in place, with data, and then at
 * most grow or shrink a little.
 *
 * ENVIRONMENT: the dev server takes PORT from `.env` (27015). If a server is already running there,
 * the one Playwright starts cannot bind and this test silently talks to the other one, running
 * whatever code that has. Run with `PORT=27018 VITE_API_PROXY_TARGET=http://localhost:27018` then.
 */

type Card = [id: string, x: number, y: number, width: number, height: number, skeleton: number];
type Recording = { frames: Array<{ t: number; cards: Card[] }>; splash: Array<{ t: number; state: string }> };

declare global {
	interface Window {
		__freshGridRecording?: Recording;
	}
}

/** Cards on the first screen: any part of them inside the window's height. */
const FIRST_SCREEN_PX = 900;
/** A card may grow or shrink a little when its own document replaces the digest's description. */
const MAX_SETTLE_MOVE_PX = 80;

test('a fresh install opens onto a grid that stays put', async ({ page, browser }) => {
	test.setTimeout(300_000);
	// The account is sometimes left in Shared With Me (see ensureWritableWorkspace), and a fresh
	// install opens wherever the account is: onto an empty grid, with nothing to check. Put it back in
	// its own workspace from another browser first, so this one is still a device that's seen nothing.
	const elsewhere = await browser.newContext();
	const setup = await elsewhere.newPage();
	await loginReusingSession(setup);
	await ensureWritableWorkspace(setup);
	await setup.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
	await elsewhere.close();
	await page.addInitScript(() => {
		const start = performance.now();
		const recording: Recording = { frames: [], splash: [] };
		window.__freshGridRecording = recording;
		let lastCards = '';
		let lastSplash = '';
		const tick = (): void => {
			const overlay = document.querySelector('.splash-overlay');
			const splash = overlay ? (overlay.classList.contains('splash-fade-out') ? 'fading' : 'up') : 'gone';
			if (splash !== lastSplash) {
				lastSplash = splash;
				recording.splash.push({ t: Math.round(performance.now() - start), state: splash });
			}
			const cards: Card[] = [];
			document.querySelectorAll<HTMLElement>('.app-main [data-note-id]').forEach((node) => {
				if (typeof node.checkVisibility === 'function' && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
				const rect = node.getBoundingClientRect();
				cards.push([
					node.getAttribute('data-note-id') || '',
					Math.round(rect.left),
					Math.round(rect.top + window.scrollY),
					Math.round(rect.width),
					Math.round(rect.height),
					node.getAttribute('data-note-skeleton') === 'true' ? 1 : 0,
				]);
			});
			const key = JSON.stringify(cards);
			if (key !== lastCards) {
				lastCards = key;
				recording.frames.push({ t: Math.round(performance.now() - start), cards });
			}
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});

	await login(page);
	// Long enough for every note on the test account to arrive behind the first screen.
	await page.waitForTimeout(20_000);
	const recording = await page.evaluate(() => window.__freshGridRecording);
	expect(recording, 'the recorder ran').toBeTruthy();
	const { frames, splash } = recording!;

	const revealAt = splash.find((entry) => entry.state === 'fading')?.t ?? splash.find((entry, index) => index > 0 && entry.state === 'gone')?.t;
	expect(revealAt, 'the splash lifted').toBeDefined();
	// What was on screen as the splash lifted, then every change since. A frame is only recorded when
	// the cards change, so a grid that's already in place and never moves again (the whole point) has
	// none after the splash; the last one from before it is what you're looking at.
	const standing = frames.filter((frame) => frame.t < revealAt!).slice(-1);
	const after = [...standing, ...frames.filter((frame) => frame.t >= revealAt!)];
	expect(after.length, 'cards were on screen after the splash').toBeGreaterThan(0);

	const onFirstScreen = (card: Card): boolean => card[2] < FIRST_SCREEN_PX && card[2] + card[4] > 0;
	const firstScreen = after[0].cards.filter(onFirstScreen);
	expect(firstScreen.length, 'the first screen has cards').toBeGreaterThan(0);

	// 1. Cards, not placeholders: the splash lifts once the screen can be drawn for real.
	const blanks = firstScreen.filter((card) => card[5] === 1).map((card) => card[0]);
	expect(blanks, 'skeletons on the first screen when the splash lifted').toEqual([]);

	// 2. In place: nothing on the first screen changes column, disappears, or is joined by a card
	//    that wasn't there (a late pinned note, a trashed note leaving, the order arriving).
	const problems: string[] = [];
	const firstIds = new Set(firstScreen.map((card) => card[0]));
	for (const start of firstScreen) {
		let maxMove = 0;
		for (const frame of after) {
			const now = frame.cards.find((card) => card[0] === start[0]);
			if (!now) {
				problems.push(`${start[0]} vanished at ${frame.t}ms`);
				break;
			}
			if (now[1] !== start[1]) {
				problems.push(`${start[0]} changed column at ${frame.t}ms (${start[1]} -> ${now[1]})`);
				break;
			}
			maxMove = Math.max(maxMove, Math.abs(now[2] - start[2]));
		}
		// 3. At most a small settle.
		if (maxMove > MAX_SETTLE_MOVE_PX) problems.push(`${start[0]} moved ${maxMove}px`);
	}
	for (const frame of after) {
		for (const card of frame.cards) {
			if (onFirstScreen(card) && !firstIds.has(card[0]) && card[2] < start0(firstScreen)) {
				problems.push(`${card[0]} arrived on the first screen at ${frame.t}ms`);
				firstIds.add(card[0]);
			}
		}
	}
	expect(problems, 'first-screen movement after the splash').toEqual([]);
});

/** Newcomers only count above the lowest card that was there from the start: a card scrolling up
 * from below to fill a gap left by a card that shrank is the small settle, not a rearrangement. */
function start0(cards: Card[]): number {
	return Math.max(...cards.map((card) => card[2]));
}
