# Adding or Changing a Language

**The app doesn't read this folder any more.** The text it uses is in `src/locales/`, and it's built into the app so that switching language works offline. The files here are old copies; leave them alone.

## Add a language

1. Copy `src/locales/en.json` to `src/locales/<code>.json`, such as `src/locales/fr.json`.
2. Translate the values. Keep the key names, and keep anything in curly brackets, like `{count}`, exactly as it is.
3. Add its name to `LOCALE_LABELS` in `src/core/i18n.tsx`. The language list finds the file by itself.

Anything you leave out shows in English.

## Add or change text in the app

New text goes in three places: `src/locales/en.json`, `src/locales/es.json` and `FALLBACK_MESSAGES` in `src/core/i18n.tsx`. `tests/locale-parity.test.js` fails if they don't match.

## Check it

Run `npm test`, then change the language in Preferences.
