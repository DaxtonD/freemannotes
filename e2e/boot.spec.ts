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

	test('the forgot-password modal opens, seeds the email, and closes', async ({ page }) => {
		await page.goto('/');

		const form = page.locator('form.auth-form');
		await expect(form).toBeVisible();

		// Type an address into the sign-in form FIRST. The "Forgot password?" trigger
		// copies whatever is in that field into the modal, and that seeding is the
		// easiest behaviour to lose when this code gets moved somewhere else — so it
		// is the thing most worth pinning down.
		const typedEmail = 'someone@example.test';
		await form.locator('input[type="email"]').fill(typedEmail);

		await form.locator('button.auth-link').click();

		const modal = page.locator('.auth-modal[role="dialog"]');
		await expect(modal).toBeVisible();
		await expect(modal.locator('input[type="email"]')).toHaveValue(typedEmail);

		// Submit is disabled on an empty address. Nothing here ever actually submits:
		// the endpoint sends a real email, and a test suite that quietly mails people
		// is a test suite that gets switched off.
		const actions = modal.locator('.auth-modal-actions');
		await modal.locator('input[type="email"]').fill('');
		await expect(actions.locator('button').last()).toBeDisabled();
		await modal.locator('input[type="email"]').fill(typedEmail);
		await expect(actions.locator('button').last()).toBeEnabled();

		await actions.locator('button.auth-secondary-button').click();
		await expect(modal).toHaveCount(0);

		// The sign-in form is still usable afterwards.
		await expect(form.locator('button[type="submit"]')).toBeEnabled();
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
