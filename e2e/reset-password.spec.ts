import { test, expect } from './support/fixtures';
import { closeModalViaBackdrop } from './support/app';

/**
 * The "choose a new password" dialog that a reset email links to.
 *
 * Written against the inline App.tsx version BEFORE it was moved into its own
 * component, then run unchanged afterwards. That ordering is the whole point: a test
 * written after a refactor only proves the refactor agrees with itself.
 *
 * None of this needs an account. The dialog lives on the sign-in screen and opens
 * from `?resetPassword=<token>` in the URL. The token here is made up, so the real
 * server can only ever say no to it — it hashes it, finds nothing, and returns 400.
 * The one journey that needs a "yes" fakes the server's answer instead, because the
 * honest alternative is resetting the test account's password on every run.
 */

const FAKE_TOKEN = 'e2e-not-a-real-token';
const RESET_URL = `/?resetPassword=${FAKE_TOKEN}`;
const RESET_ENDPOINT = '**/api/auth/reset-password';
const STRONG_PASSWORD = 'Correct-Horse-9-Battery';

function dialogParts(page: import('@playwright/test').Page) {
	const modal = page.locator('.auth-modal[role="dialog"]');
	const passwords = modal.locator('input[type="password"]');
	const actions = modal.locator('.auth-modal-actions');
	return {
		modal,
		newPassword: passwords.nth(0),
		confirmPassword: passwords.nth(1),
		cancel: actions.locator('button.auth-secondary-button'),
		update: actions.locator('button').last(),
		error: modal.locator('.auth-error'),
		success: modal.locator('.auth-success'),
		strengthFill: modal.locator('.auth-password-strength-fill'),
	};
}

test.describe('password reset link', () => {
	test('opens over the sign-in form, and Cancel or the backdrop closes it and strips the token', async ({ page }) => {
		await page.goto(RESET_URL);
		const dialog = dialogParts(page);

		await expect(dialog.modal).toBeVisible();
		await expect(dialog.newPassword).toBeVisible();
		await expect(dialog.confirmPassword).toBeVisible();
		// Nothing typed yet, so there is nothing to submit.
		await expect(dialog.update).toBeDisabled();

		await dialog.cancel.click();
		await expect(dialog.modal).toHaveCount(0);
		// Closing has to take the token out of the address bar too, or a reload
		// reopens a dialog the person already dismissed.
		await expect(page).not.toHaveURL(/resetPassword/);
		await expect(page.locator('form.auth-form button[type="submit"]')).toBeEnabled();

		await page.goto(RESET_URL);
		await expect(dialog.modal).toBeVisible();
		await closeModalViaBackdrop(page);
		await expect(dialog.modal).toHaveCount(0);
		await expect(page).not.toHaveURL(/resetPassword/);
	});

	test('checks the passwords itself and never bothers the server with a bad pair', async ({ page }) => {
		let serverCalls = 0;
		page.on('request', (request) => {
			if (request.url().includes('/api/auth/reset-password')) serverCalls += 1;
		});

		await page.goto(RESET_URL);
		const dialog = dialogParts(page);
		await expect(dialog.modal).toBeVisible();

		// The meter has to follow the field. Losing that wiring is the most likely
		// way for a move like this to break quietly: the bar would sit at "weak"
		// forever and nothing would throw.
		await dialog.newPassword.fill('abc');
		await expect(dialog.strengthFill).toHaveClass(/auth-password-strength-weak/);
		await dialog.newPassword.fill(STRONG_PASSWORD);
		await expect(dialog.strengthFill).toHaveClass(/auth-password-strength-strong/);

		// A mismatch is caught locally.
		await dialog.confirmPassword.fill(`${STRONG_PASSWORD}-typo`);
		await expect(dialog.update).toBeEnabled();
		await dialog.update.click();
		await expect(dialog.error).toBeVisible();
		const mismatchMessage = await dialog.error.textContent();

		// So is a weak password that matches. Comparing against the previous message,
		// rather than against any wording, is what proves the second check ran — the
		// copy is English-only today and will not stay that way.
		await dialog.newPassword.fill('abc');
		await dialog.confirmPassword.fill('abc');
		await dialog.update.click();
		await expect(dialog.error).toBeVisible();
		await expect(dialog.error).not.toHaveText(mismatchMessage ?? '');

		expect(serverCalls).toBe(0);
	});

	test('sends the token from the link, and shows the server refusing it', async ({ page }) => {
		await page.goto(RESET_URL);
		const dialog = dialogParts(page);
		await expect(dialog.modal).toBeVisible();

		await dialog.newPassword.fill(STRONG_PASSWORD);
		await dialog.confirmPassword.fill(STRONG_PASSWORD);

		const requestPromise = page.waitForRequest(RESET_ENDPOINT);
		const responsePromise = page.waitForResponse(RESET_ENDPOINT);
		await dialog.update.click();

		const request = await requestPromise;
		expect(request.postDataJSON()).toEqual({ token: FAKE_TOKEN, password: STRONG_PASSWORD });
		expect((await responsePromise).status()).toBe(400);

		// The refusal is shown, the dialog stays put so they can see it, and the
		// button comes back so the busy state was actually cleared.
		await expect(dialog.error).toBeVisible();
		await expect(dialog.modal).toBeVisible();
		await expect(page).toHaveURL(/resetPassword/);
		await expect(dialog.update).toBeEnabled();
	});

	test('on success it shows the server message, clears the sign-in password, then closes itself', async ({ page }) => {
		const serverMessage = 'e2e-mocked-reset-success';
		await page.route(RESET_ENDPOINT, (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ message: serverMessage }),
			}),
		);

		await page.goto(RESET_URL);
		const dialog = dialogParts(page);
		await expect(dialog.modal).toBeVisible();

		// Something already typed on the sign-in form underneath. A successful reset
		// is supposed to clear it, which is the dialog reaching back out into the
		// rest of the app — exactly the connection a move has to keep.
		const signInPassword = page.locator('form.auth-form input[type="password"]').first();
		await signInPassword.fill('stale-sign-in-password');

		await dialog.newPassword.fill(STRONG_PASSWORD);
		await dialog.confirmPassword.fill(STRONG_PASSWORD);
		await dialog.update.click();

		await expect(dialog.success).toHaveText(serverMessage);
		await expect(signInPassword).toHaveValue('');

		// It lingers long enough to read the message, then closes on its own.
		await expect(dialog.modal).toHaveCount(0);
		await expect(page).not.toHaveURL(/resetPassword/);
	});
});
