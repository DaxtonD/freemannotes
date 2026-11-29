import { test, expect } from './support/fixtures';
import { login, waitForSplashToClear, dismissPwaInstallPromptIfPresent } from './support/app';

/**
 * Journey 3: a note you type actually survives.
 *
 * Create a note, give it a title and a body, close the editor, confirm the card
 * appears, then reload and confirm it is still there. That covers the editor's
 * render path, the save path, and persistence — the three things most likely to
 * break quietly when code moves out of App.tsx.
 *
 * Two notes on how this is written:
 *
 * There is no fixed wait for the 5-second auto-save debounce, deliberately. Closing
 * the editor runs the save path, and waiting for the card to appear in the grid is
 * a real observation of a real state change rather than a guess about how long
 * something takes. A hardcoded settle delay would pass on this machine and go flaky
 * on a slower one, which is the house rule about invented time windows applied to
 * test code.
 *
 * NOTE ON DATA: this journey leaves a note behind in whatever database it points
 * at. Titles are prefixed `[e2e]` with a timestamp so they are easy to find and
 * bulk-trash. They are NOT cleaned up automatically — doing that reliably means
 * driving the card's dock menu, whose buttons are all labelled "Dock action", and a
 * fragile cleanup step that sometimes trashes the wrong note is worse than a few
 * stray notes in a dev database. Run this against dev, never production.
 */

function uniqueTitle(): string {
	// Second-resolution is plenty and keeps the title readable in the grid.
	return `[e2e] ${new Date().toISOString().replace(/[:.]/g, '-')}`;
}

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_TITLE = '[class*="editorTitleInput"]';
const EDITOR_BODY = '.tiptap.ProseMirror';
/**
 * The editor's bottom dock, right-hand side. For a new note this holds two
 * buttons — discard (✕) then save (floppy) — and for an existing note just the
 * one. They share the SAME CSS-module class (`bottomDockClose`, for both, which is
 * a slightly unfortunate name) and are distinguishable only by `aria-label`, which
 * is translated and therefore off-limits as a selector here.
 *
 * So we take the last button in the group: that is save in both cases. Picking by
 * position feels fragile until you consider the alternative, which is keying on the
 * English word "Save" and breaking the first time someone runs with a Spanish
 * locale.
 */
const EDITOR_SAVE = '[class*="bottomDockRightActions"] button';

test.describe('note persistence', () => {
	test('a typed note survives closing the editor and reloading', async ({ page }) => {
		await login(page);

		const title = uniqueTitle();
		const body = `written by the e2e suite at ${Date.now()}`;

		await test.step('create and type', async () => {
			await page.locator('.top-action-primary').click();
			await expect(page.locator(EDITOR_OPEN)).toBeVisible();

			await page.locator(EDITOR_TITLE).fill(title);

			// The body is a ProseMirror contenteditable, not an input — `fill()` does not
			// apply. Click to place the caret, then type like a person.
			await page.locator(EDITOR_BODY).click();
			await page.keyboard.type(body);

			await expect(page.locator(EDITOR_BODY)).toContainText(body);
		});

		await test.step('save and see it in the grid', async () => {
			await page.locator(EDITOR_SAVE).last().click();

			await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);

			// Waiting for the card itself is the save confirmation. Generous timeout
			// because this is the first point at which the note has to round-trip.
			await expect(page.locator(`[class*="_card_"]`).filter({ hasText: title })).toBeVisible({
				timeout: 30_000,
			});
		});

		await test.step('survive a reload', async () => {
			await page.reload();
			await dismissPwaInstallPromptIfPresent(page);
			await waitForSplashToClear(page);

			/**
			 * This is the assertion the whole journey exists for. If the note is gone
			 * here, it never reached the server — and because the grid draws from a
			 * local snapshot as well as from live docs, a note can look saved for the
			 * rest of a session and simply not be there next time.
			 */
			await expect(page.locator(`[class*="_card_"]`).filter({ hasText: title })).toBeVisible({
				timeout: 30_000,
			});
		});
	});
});
