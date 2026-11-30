import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';

/**
 * The optional profile photo on the sign-up form: pick a file, crop it, zoom it.
 *
 * Written against the inline App.tsx version before it was moved out, then run
 * unchanged afterwards, same as the other carves.
 *
 * Nothing here ever presses the sign-up button. That would create a real account
 * on every run. So the one thing these journeys cannot see is the crop actually
 * being uploaded after sign-up, and that is on the manual checklist instead.
 *
 * Two of the checks reach past the screen and ask the browser whether an old
 * photo has been let go of. The app holds each picked photo as an in-memory
 * `blob:` address and has to release it when the photo is replaced, removed, or
 * the person leaves the sign-up form. Forgetting to is invisible: nothing breaks,
 * the page just quietly holds on to every photo anyone ever picked.
 */

// A 200x120 solid red PNG. Deliberately not square, so there is something to crop.
const PHOTO = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAMgAAAB4CAIAAAA48Cq8AAAACXBIWXMAAAPoAAAD6AG1e1JrAAACa0lEQVR4nO2UAQnAQACE1ucTrL3RVmLjmAgmOOUu7hMtwNsZXG3aAnxwLoVVWKewiuD85V97rL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DjBTW3gFGCmvvACOFtXeAkcLaO8BIYe0dYKSw9g4wUlh7BxgprL0DJYW1d4CRwto7wEhh7R1gpLD2DjBSWHsHGCmsvQOMFNbeAUYKa+8AI4W1d4CRwto7wEhh7R1g5AHYZfU3EzNvAgAAAABJRU5ErkJggg==',
	'base64',
);

function photoFile(name: string) {
	return { name, mimeType: 'image/png', buffer: PHOTO };
}

function avatarParts(page: Page) {
	const form = page.locator('form.auth-form');
	const section = form.locator('.auth-avatar');
	return {
		form,
		modeToggle: form.locator('button.auth-form-secondary-button'),
		section,
		fileInput: section.locator('input[type="file"]'),
		crop: section.locator('.auth-avatar-crop'),
		image: section.locator('.auth-avatar-cropper img'),
		zoom: section.locator('.auth-avatar-zoom input[type="range"]'),
	};
}

async function openSignUpForm(page: Page) {
	await page.goto('/');
	const parts = avatarParts(page);
	await expect(parts.form).toBeVisible();
	await expect(parts.section).toHaveCount(0);
	await parts.modeToggle.click();
	await expect(parts.section).toBeVisible();
	return parts;
}

/** True once the browser has let go of a `blob:` address, i.e. fetching it fails. */
async function isReleased(page: Page, blobUrl: string): Promise<boolean> {
	return page.evaluate(async (url) => {
		try {
			await fetch(url);
			return false;
		} catch {
			return true;
		}
	}, blobUrl);
}

test.describe('sign-up profile photo', () => {
	test('picking a photo shows the cropper, and the zoom slider drives it', async ({ page }) => {
		const avatar = await openSignUpForm(page);

		// Nothing picked, nothing to crop.
		await expect(avatar.crop).toHaveCount(0);

		await avatar.fileInput.setInputFiles(photoFile('first.png'));
		await expect(avatar.crop).toBeVisible();
		await expect(avatar.image).toHaveAttribute('src', /^blob:/);
		await expect(avatar.zoom).toHaveValue('1');

		// The slider has to reach the cropper. If the wiring is lost the slider
		// still moves happily and the picture just never changes.
		await avatar.zoom.fill('2');
		await expect(avatar.image).toHaveAttribute('style', /scale\(2\)/);
	});

	test('a new photo starts back at 1x, and replaced or removed photos are released', async ({ page }) => {
		const avatar = await openSignUpForm(page);

		await avatar.fileInput.setInputFiles(photoFile('first.png'));
		await expect(avatar.image).toHaveAttribute('src', /^blob:/);
		const firstUrl = (await avatar.image.getAttribute('src')) ?? '';
		await avatar.zoom.fill('2');
		await expect(avatar.zoom).toHaveValue('2');

		await avatar.fileInput.setInputFiles(photoFile('second.png'));
		await expect(avatar.image).not.toHaveAttribute('src', firstUrl);
		const secondUrl = (await avatar.image.getAttribute('src')) ?? '';
		expect(secondUrl).toMatch(/^blob:/);
		await expect(avatar.zoom).toHaveValue('1');
		// The photo on screen must still be readable, or "released" below would pass
		// for any reason at all, including the check itself being broken.
		expect(await isReleased(page, secondUrl)).toBe(false);
		await expect.poll(() => isReleased(page, firstUrl)).toBe(true);

		// Clearing the picker removes the photo entirely.
		await avatar.fileInput.setInputFiles([]);
		await expect(avatar.crop).toHaveCount(0);
		await expect.poll(() => isReleased(page, secondUrl)).toBe(true);
	});

	test('leaving the sign-up form drops the photo, so it cannot ride along on a later sign-up', async ({ page }) => {
		const avatar = await openSignUpForm(page);

		await avatar.fileInput.setInputFiles(photoFile('first.png'));
		await expect(avatar.image).toHaveAttribute('src', /^blob:/);
		const pickedUrl = (await avatar.image.getAttribute('src')) ?? '';
		expect(await isReleased(page, pickedUrl)).toBe(false);

		// Back to sign in...
		await avatar.modeToggle.click();
		await expect(avatar.section).toHaveCount(0);
		await expect.poll(() => isReleased(page, pickedUrl)).toBe(true);

		// ...and back to sign-up again. The photo must not still be there.
		await avatar.modeToggle.click();
		await expect(avatar.section).toBeVisible();
		await expect(avatar.crop).toHaveCount(0);
	});
});
