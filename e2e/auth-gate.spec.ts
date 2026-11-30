import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';

/**
 * The sign-in / sign-up screen itself: which fields each mode shows, and that every
 * one of them is actually connected to something.
 *
 * Written against the inline App.tsx version before the screen was moved into its
 * own component. The move passes about two dozen values and setters across a
 * component boundary, and the realistic way to break it is to wire one to the
 * wrong thing: the confirm box writing into the password, the language picker
 * reading a stale value. Nothing throws when that happens, so each field gets
 * typed into and read back.
 *
 * Nothing here signs in or creates an account. Invite and share links are opened
 * signed-out, which is safe because the app waits for a session before it sends
 * either token anywhere.
 */

function gateParts(page: Page) {
	const form = page.locator('form.auth-form');
	const passwords = form.locator('input[type="password"]');
	return {
		form,
		email: form.locator('input[type="email"]'),
		name: form.locator('input[autocomplete="name"]'),
		language: form.locator('select'),
		languageHint: form.locator('.auth-field-hint'),
		password: passwords.nth(0),
		confirm: passwords.nth(1),
		passwords,
		strengthFill: form.locator('.auth-password-strength-fill'),
		error: form.locator('.auth-error'),
		forgotLink: form.locator('button.auth-link'),
		submit: form.locator('button[type="submit"]'),
		modeToggle: form.locator('button.auth-form-secondary-button'),
		hints: page.locator('.auth-card .auth-hint'),
		subtitle: page.locator('.auth-card .auth-subtitle'),
	};
}

test.describe('sign-in screen', () => {
	test('sign-up shows its extra fields, each one wired up, and switching back keeps the email', async ({ page }) => {
		await page.goto('/');
		const gate = gateParts(page);
		await expect(gate.form).toBeVisible();

		const email = 'someone@example.test';
		await gate.email.fill(email);

		// Sign-in mode: one password, a forgot link, none of the sign-up extras.
		await expect(gate.passwords).toHaveCount(1);
		await expect(gate.forgotLink).toBeVisible();
		await expect(gate.name).toHaveCount(0);
		await expect(gate.language).toHaveCount(0);
		const signInLabel = await gate.submit.textContent();

		await gate.modeToggle.click();

		// Sign-up mode.
		await expect(gate.name).toBeVisible();
		await expect(gate.language).toBeVisible();
		await expect(gate.passwords).toHaveCount(2);
		await expect(gate.forgotLink).toHaveCount(0);
		await expect(gate.email).toHaveValue(email);
		await expect(gate.submit).not.toHaveText(signInLabel ?? '');

		await gate.name.fill('Test Person');
		await expect(gate.name).toHaveValue('Test Person');

		await gate.password.fill('abc');
		await expect(gate.strengthFill).toHaveClass(/auth-password-strength-weak/);
		await gate.password.fill('Correct-Horse-9-Battery');
		await expect(gate.strengthFill).toHaveClass(/auth-password-strength-strong/);
		await expect(gate.password).toHaveValue('Correct-Horse-9-Battery');

		// The mismatch warning appears while the two disagree and goes when they match.
		await gate.confirm.fill('Correct-Horse-9-Batter');
		await expect(gate.error).toBeVisible();
		await gate.confirm.fill('Correct-Horse-9-Battery');
		await expect(gate.error).toHaveCount(0);
		// And typing in the confirm box did not touch the password box.
		await expect(gate.password).toHaveValue('Correct-Horse-9-Battery');

		// The language picker changes the language immediately. Compared against the
		// previous text, never against wording.
		const originalLocale = await gate.language.inputValue();
		const originalHint = await gate.languageHint.textContent();
		const otherLocale = await gate.language
			.locator('option')
			.evaluateAll((options, current) => options.map((o) => (o as HTMLOptionElement).value).find((v) => v !== current) ?? null, originalLocale);
		expect(otherLocale).not.toBeNull();
		await gate.language.selectOption(otherLocale as string);
		await expect(gate.language).toHaveValue(otherLocale as string);
		await expect(gate.languageHint).not.toHaveText(originalHint ?? '');
		await gate.language.selectOption(originalLocale);
		await expect(gate.languageHint).toHaveText(originalHint ?? '');

		// Back to sign in: the extras go, the email stays.
		await gate.modeToggle.click();
		await expect(gate.name).toHaveCount(0);
		await expect(gate.language).toHaveCount(0);
		await expect(gate.passwords).toHaveCount(1);
		await expect(gate.email).toHaveValue(email);
		await expect(gate.submit).toHaveText(signInLabel ?? '');

		// Coming back to sign-up starts the confirm box empty again.
		await gate.modeToggle.click();
		await expect(gate.confirm).toHaveValue('');
	});

	test('an admin invite link opens sign-up with the invited email locked in', async ({ page }) => {
		await page.goto('/?registerInvite=e2e-not-a-real-invite&inviteEmail=invited%40example.test');
		const gate = gateParts(page);

		await expect(gate.name).toBeVisible();
		await expect(gate.email).toHaveValue('invited@example.test');
		await expect(gate.email).toHaveAttribute('readonly', '');
		// One hint that this is an invite, and one that the email cannot be changed.
		await expect(gate.hints).toHaveCount(2);
	});

	test('workspace invite and share links explain themselves before sign-in', async ({ page }) => {
		const gate = gateParts(page);

		await page.goto('/');
		await expect(gate.form).toBeVisible();
		// A plain visit has nothing to explain.
		await expect(gate.subtitle).toHaveCount(0);
		await expect(gate.hints).toHaveCount(0);

		await page.goto('/invite/e2e-not-a-real-invite');
		await expect(gate.form).toBeVisible();
		await expect(gate.subtitle).toBeVisible();
		await expect(gate.hints).toHaveCount(1);
		const inviteSubtitle = await gate.subtitle.textContent();

		await page.goto('/share/e2e-not-a-real-share');
		await expect(gate.form).toBeVisible();
		await expect(gate.subtitle).toBeVisible();
		await expect(gate.hints).toHaveCount(1);
		await expect(gate.subtitle).not.toHaveText(inviteSubtitle ?? '');
	});
});
