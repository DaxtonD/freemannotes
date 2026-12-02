// Is this an installed app or a browser tab, and on which platform. Moved out of App.tsx unchanged.

export function detectStandaloneDisplayMode(): boolean {
	if (typeof window === 'undefined') return false;
	const isManifestStandalone = Boolean(
		window.matchMedia?.('(display-mode: standalone)')?.matches ||
		window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
		window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
		document.referrer.startsWith('android-app://')
	);
	return (
		isManifestStandalone ||
		// iOS Safari
		Boolean((window.navigator as unknown as { standalone?: boolean }).standalone)
	);
}

export function detectIosStandaloneDisplayMode(): boolean {
	if (typeof window === 'undefined') return false;
	return detectIosSafariBrowser() && detectStandaloneDisplayMode();
}

export function detectIosSafariBrowser(): boolean {
	if (typeof window === 'undefined') return false;
	const navigatorValue = window.navigator;
	const ua = navigatorValue.userAgent || '';
	const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigatorValue.platform === 'MacIntel' && navigatorValue.maxTouchPoints > 1);
	const isWebkit = /WebKit/i.test(ua);
	const isCriOS = /CriOS/i.test(ua);
	const isFxiOS = /FxiOS/i.test(ua);
	const isEdgiOS = /EdgiOS/i.test(ua);
	return isIOS && isWebkit && !isCriOS && !isFxiOS && !isEdgiOS;
}

export function detectAndroidStandaloneDisplayMode(): boolean {
	if (typeof window === 'undefined') return false;
	const ua = window.navigator.userAgent || '';
	if (!/Android/i.test(ua)) return false;
	return Boolean(
		window.matchMedia?.('(display-mode: standalone)')?.matches ||
		window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
		window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
		document.referrer.startsWith('android-app://')
	);
}
