// `t` for the few screens drawn outside the I18nProvider's tree, such as the @ list, which is its
// own React root inside the editor and so can't use the useI18n hook.
//
// It lives apart from i18n.tsx on purpose: that file finds the locale files with Vite's
// import.meta.glob, which doesn't exist in Node, and code that imports this also runs in the tests.
// The provider hands over its messages on every render (setTranslateMessages), so this always
// speaks the language the app has loaded. Before the provider has rendered, it answers with the key.

type Messages = { readonly [key: string]: unknown };

let active: Messages | null = null;
let fallback: Messages | null = null;

export function setTranslateMessages(messages: Messages, fallbackMessages: Messages): void {
	active = messages;
	fallback = fallbackMessages;
}

function lookup(messages: Messages | null, key: string): string | null {
	let node: unknown = messages;
	for (const part of key.split('.')) {
		if (!node || typeof node !== 'object') return null;
		node = (node as Messages)[part];
	}
	return typeof node === 'string' ? node : null;
}

export function translate(key: string): string {
	return lookup(active, key) ?? lookup(fallback, key) ?? key;
}
