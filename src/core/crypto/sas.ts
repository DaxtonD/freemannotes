// The seven pictures two people compare, and the forced-choice rounds (plan section 6).
//
// Seven pictures from a set of 64 is 42 bits: a man in the middle gets through with a chance of
// one in 2^42, about one in four trillion. Those are Matrix's parameters for its emoji check.
//
// Forced choice: rather than asking "do all seven match?" (which people answer yes to without
// looking), the key holder's screen shows four pictures each round, the right one among three
// decoys, plus "None of these". The person taps whichever the other screen shows. The decoys add
// nothing to the security and aren't secret; they make skimming impossible. One wrong tap, or
// "None of these", ends the check.
//
// Pictures are numbers here (0-63). Which picture each number is, and its fixed colour, belongs to
// the picture set (phase 4); colour is never part of the code.

import { CryptoFormatError } from './errors';

export const PICTURE_COUNT = 64;
export const SAS_LENGTH = 7;
/** 42 bits needed, so 6 bytes of derived output. */
export const SAS_BYTES = 6;
export const OPTIONS_PER_ROUND = 4;

/** The first 42 bits of `data`, six at a time, most significant first. */
export function sasPicturesFromBytes(data: Uint8Array): number[] {
	if (data.length < SAS_BYTES) throw new CryptoFormatError('pictures: need 6 bytes');
	const pictures: number[] = [];
	let buffer = 0;
	let bufferedBits = 0;
	let next = 0;
	while (pictures.length < SAS_LENGTH) {
		if (bufferedBits < 6) {
			buffer = (buffer << 8) | data[next++];
			bufferedBits += 8;
		}
		bufferedBits -= 6;
		pictures.push((buffer >> bufferedBits) & 0x3f);
		buffer &= (1 << bufferedBits) - 1;
	}
	return pictures;
}

export type RandomInt = (exclusiveMax: number) => number;

/** A uniform integer in [0, exclusiveMax), by rejection sampling so no value is favoured. */
export function secureRandomInt(exclusiveMax: number): number {
	if (!Number.isInteger(exclusiveMax) || exclusiveMax < 1 || exclusiveMax > 0x100000000) {
		throw new RangeError(`bad range ${exclusiveMax}`);
	}
	const limit = Math.floor(0x100000000 / exclusiveMax) * exclusiveMax;
	const word = new Uint32Array(1);
	for (;;) {
		globalThis.crypto.getRandomValues(word);
		if (word[0] < limit) return word[0] % exclusiveMax;
	}
}

export interface ForcedChoiceRound {
	/** Four distinct pictures in the order shown, the right one among them. */
	options: number[];
	correct: number;
}

export type ForcedChoiceAnswer = number | 'none';

/**
 * One round per picture. Where the right picture sits among the four is random, as are the
 * decoys. `randomInt` is only replaceable so tests can pin the layout.
 */
export function buildForcedChoiceRounds(pictures: number[], randomInt: RandomInt = secureRandomInt): ForcedChoiceRound[] {
	return pictures.map((correct) => {
		if (!Number.isInteger(correct) || correct < 0 || correct >= PICTURE_COUNT) throw new RangeError(`not a picture: ${correct}`);
		const options = [correct];
		while (options.length < OPTIONS_PER_ROUND) {
			const decoy = randomInt(PICTURE_COUNT);
			if (!options.includes(decoy)) options.push(decoy);
		}
		// Fisher-Yates, so the right picture is equally likely in each of the four places.
		for (let i = options.length - 1; i > 0; i--) {
			const j = randomInt(i + 1);
			[options[i], options[j]] = [options[j], options[i]];
		}
		return { options, correct };
	});
}

/** Only the right picture passes. A decoy fails, and so does "None of these". */
export function isCorrectAnswer(round: ForcedChoiceRound, answer: ForcedChoiceAnswer): boolean {
	return answer !== 'none' && answer === round.correct;
}
