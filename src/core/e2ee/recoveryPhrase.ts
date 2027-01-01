// The recovery phrase: six words the app picks at random (decided 2026-12-26, canvas screen 3).
//
// Six words from a 2048-word list is 66 bits. Behind Argon2id at 64 MiB per guess (recovery.ts),
// trying them all would keep a large graphics-card farm busy for longer than people have existed,
// which is the point: a phrase people choose themselves averages far less, and the server's
// database is exactly what an attacker would be guessing against.
//
// The words are drawn with crypto.getRandomValues, 11 bits each. 2048 divides 65536 evenly, so
// masking a 16-bit value is uniform with no rejection loop.
//
// One canonical form for the phrase, used both when it's made and when it's typed back in later
// (phase 5): lowercase words, one space between them. Whatever someone pastes or types (capitals,
// numbers from the list, commas, line breaks, a trailing full stop) becomes the same string, so
// Argon2id sees the same input either way.

import { RECOVERY_WORDS } from './wordlist';

export const PHRASE_WORD_COUNT = 6;
/** How many of the words someone types back to show they saved them (canvas screen 4). */
export const PHRASE_CHECK_COUNT = 2;

export function generateRecoveryPhrase(): string[] {
	const random = new Uint16Array(PHRASE_WORD_COUNT);
	crypto.getRandomValues(random);
	const words = Array.from(random, (value) => RECOVERY_WORDS[value & 0x7ff]);
	random.fill(0);
	return words;
}

/** Lowercase letters only, one space between words. */
export function canonicalPhrase(text: string): string {
	return text
		.normalize('NFKC')
		.toLowerCase()
		.split(/[^a-z]+/)
		.filter(Boolean)
		.join(' ');
}

/** The string Argon2id is given. */
export function phraseSecret(words: readonly string[]): string {
	return canonicalPhrase(words.join(' '));
}

/** A word as someone typed it, ready to compare. */
export function normalizeTypedWord(text: string): string {
	return canonicalPhrase(text);
}

export function isPhraseWord(text: string): boolean {
	const word = normalizeTypedWord(text);
	return RECOVERY_WORDS.includes(word);
}

/**
 * Which words to ask for, as positions (0-based), in order. Picked at random so the check is
 * about having the phrase written down rather than remembering the last two words seen.
 */
export function pickWordsToCheck(randomInt: (exclusiveMax: number) => number = secureRandomIndex): number[] {
	const positions = Array.from({ length: PHRASE_WORD_COUNT }, (_, index) => index);
	const picked: number[] = [];
	while (picked.length < PHRASE_CHECK_COUNT) {
		const [position] = positions.splice(randomInt(positions.length), 1);
		picked.push(position);
	}
	return picked.sort((a, b) => a - b);
}

export function isWordAt(words: readonly string[], position: number, typed: string): boolean {
	const expected = words[position];
	return Boolean(expected) && normalizeTypedWord(typed) === expected;
}

function secureRandomIndex(exclusiveMax: number): number {
	// Small ranges only (at most six): rejection keeps it uniform.
	const limit = Math.floor(256 / exclusiveMax) * exclusiveMax;
	const byte = new Uint8Array(1);
	for (;;) {
		crypto.getRandomValues(byte);
		if (byte[0] < limit) return byte[0] % exclusiveMax;
	}
}
