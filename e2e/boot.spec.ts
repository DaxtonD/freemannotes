import { test, expect } from './support/fixtures';
import { login, dismissPwaInstallPromptIfPresent } from './support/app';

/**
 * Journey 1: the app boots, the login gate renders, and logging in reaches the
 * authenticated shell without the page throwing.
 *
 * This is the least glamorous test in the suite and probably the most useful. The
 * auth gate is where App.tsx's early `return`s live, which makes it the exact spot
 * where a misplaced hook turns the whole app into a white screen.
 */

test.describe('boot and authentication', () => {
	test('the login gate renders on a cold load', async ({ page }) => {
		await page.goto('/');

		const form = page.locator('form.auth-form');
		await expect(form).toBeVisible();
		await expect(form.locator('input[type="email"]')).toBeVisible();
		await expect(form.locator('input[type="password"]').first()).toBeVisible();
		await expect(form.locator('button[type="submit"]')).toBeEnabled();
	});

	test('logging in reaches the authenticated app shell', async ({ page }) => {
		await login(page);

		await expect(page.locator('.app-shell')).toBeVisible();
		await expect(page.locator('main.app-main')).toBeVisible();
		// The auth gate must be gone, not merely covered.
		await expect(page.locator('form.auth-form')).toHaveCount(0);
	});

	test('a reload keeps the session and comes back to the app shell', async ({ page }) => {
		await login(page);

		await page.reload();
		await dismissPwaInstallPromptIfPresent(page);

		/**
		 * The session is an HTTP-only cookie, so surviving a reload is the whole
		 * contract. If this fails, either the cookie's Secure flag is being set on a
		 * plain-HTTP origin or the session is not rolling — both have happened here.
		 */
		await expect(page.locator('.app-shell')).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('form.auth-form')).toHaveCount(0);
	});
});
