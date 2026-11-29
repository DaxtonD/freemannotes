import { test, expect } from './support/fixtures';
import { login, switchNoteView } from './support/app';

/**
 * Journey 2: every top-level render path survives being navigated to.
 *
 * This is the highest-value-per-risk group in the suite and it is worth saying why
 * rather than leaving it to be rediscovered. Each view mode and each sidebar
 * destination is a *different* branch through App.tsx's render — different hooks
 * reached, different effects fired, different early returns in play. That is
 * exactly the surface a hook-order mistake breaks, and none of these tests write a
 * single byte of data, so they cost nothing to run repeatedly.
 *
 * Selector policy, continued from support/app.ts: `aria-label` where the app gives
 * one (stable, and incidentally the accessible name, so it is worth keeping
 * correct), plus `[class*="..."]` substring matches for CSS-module classes. The
 * full module class is `_sourceName_<hash>` and the hash is regenerated on every
 * build, so matching the whole thing would break on the next `npm run build`.
 * Matching the source-name substring survives.
 */

const VIEW_MODES = ['Card view', 'List view', 'Detailed list view', 'Bubble view'] as const;

/**
 * Sidebar destinations that render their own view. Deliberately a subset:
 * Collections and Labels open a submenu rather than navigating, and Collaborators
 * depends on the account actually having some, which makes it a data-dependent test
 * rather than a render-path test.
 */
const SIDEBAR_VIEWS = ['Images', 'Documents', 'Trash'] as const;

test.describe('navigation render paths', () => {
	test('every note view mode renders without the app falling over', async ({ page }) => {
		await login(page);

		for (const label of VIEW_MODES) {
			await test.step(`switch to ${label}`, async () => {
				await switchNoteView(page, label);

				// The shell must still be there. If a hook-order violation fires, the
				// React tree unmounts and this is what goes missing — and the fixture
				// in support/fixtures.ts will separately fail on the thrown error.
				await expect(page.locator('.app-shell')).toBeVisible();
				await expect(page.locator('main.app-main')).toBeVisible();

				// And the option we clicked should now be the selected one, which proves
				// the click did something rather than silently no-opping.
				await page.locator('button[aria-label="Choose note view"]').click();
				await expect(page.locator(`.app-view-mode-option[aria-label="${label}"]`)).toHaveClass(
					/is-selected/,
				);
				await page.keyboard.press('Escape');
			});
		}
	});

	test('switching views repeatedly does not break the shell', async ({ page }) => {
		await login(page);

		/**
		 * Three passes, not one. Cold-start gates in the grid are armed once and are
		 * explicitly NOT supposed to re-arm on a view change (they do re-arm on a
		 * workspace change). A first pass can therefore pass while a second trips over
		 * state the first left behind, which a single pass will never catch.
		 */
		for (let pass = 0; pass < 3; pass += 1) {
			for (const label of VIEW_MODES) {
				await switchNoteView(page, label);
				await expect(page.locator('.app-shell')).toBeVisible();
			}
		}

		await expect(page.locator('main.app-main')).toBeVisible();
	});

	test('sidebar destinations render', async ({ page }) => {
		await login(page);

		for (const label of SIDEBAR_VIEWS) {
			await test.step(`open ${label}`, async () => {
				await page.locator(`.app-sidebar-link[aria-label="${label}"]`).click();
				await expect(page.locator('.app-shell')).toBeVisible();
				await expect(page.locator('main.app-main')).toBeVisible();
			});
		}
	});

	test('preferences closes with Escape, one layer at a time', async ({ page }) => {
		await login(page);

		await page.locator('.avatar-trigger[aria-label="Preferences"]').click();

		await expect(page.locator('[role="dialog"]').first()).toBeVisible();
		// The body scroll lock is the other observable side effect. On a fine pointer
		// it also applies `overflow: hidden`; if this starts failing, read the
		// scroll-lock section of CLAUDE.md before "fixing" the test, because the lock
		// behaves deliberately differently by pointer type.
		await expect(page.locator('body')).toHaveClass(/body-scroll-locked/);

		/**
		 * Open a section so there are two layers to escape out of. The LAST section row
		 * is Support, which is always present and opens an in-modal sub-page — unlike
		 * User and Appearance, which hand off to entirely separate modals and would
		 * make this test about something else.
		 */
		await page.locator('[class*="sectionButton"]').last().click();
		/**
		 * Note the trailing underscore. CSS-module classes come out as
		 * `_name_<hash>_<line>`, so `[class*="subModal"]` also matches `_subModalBody_`
		 * and the locator resolves to two elements. Anchoring both underscores pins the
		 * exact source class while staying immune to the hash.
		 */
		const subModal = page.locator('section[class*="_subModal_"]');
		await expect(subModal).toBeVisible();

		// First Escape closes the section only. Escaping from a sub-page straight out
		// to the note grid would throw away your place for no reason.
		await page.keyboard.press('Escape');
		await expect(subModal).toHaveCount(0);
		await expect(page.locator('[role="dialog"]').first()).toBeVisible();
		await expect(page.locator('body')).toHaveClass(/body-scroll-locked/);

		// Second Escape closes Preferences itself.
		await page.keyboard.press('Escape');
		await expect(page.locator('body')).not.toHaveClass(/body-scroll-locked/);
		await expect(page.locator('.app-shell')).toBeVisible();
	});
});
