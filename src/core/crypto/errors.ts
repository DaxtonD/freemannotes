// What the encryption core throws. Four kinds, because callers handle them differently:
// - CryptoFormatError: the bytes aren't shaped like anything we write. A bug, an old or newer
//   format, or someone poking at the data.
// - DecryptionError: the shape was fine but the key was wrong or the bytes were changed. AES-GCM
//   can't tell those two apart, and neither can we, on purpose.
// - UntrustedKeyError: a device's keys aren't signed by the person they supposedly belong to.
// - CeremonyError: the check between two devices stopped. It carries a code the screen turns into
//   words, because "something went wrong" is exactly what people can't act on.

export class CryptoFormatError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'CryptoFormatError';
	}
}

export class DecryptionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'DecryptionError';
	}
}

/** A key that isn't vouched for by the identity it claims, so nothing may be sent to or accepted from it. */
export class UntrustedKeyError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UntrustedKeyError';
	}
}

export type CeremonyErrorCode =
	/** The joining device revealed different keys from the ones it committed to. */
	| 'commitment-mismatch'
	/** The other device's confirmation didn't match: something between the two changed a message. */
	| 'confirmation-mismatch'
	/** A step was called before the one it depends on, or after the ceremony ended. */
	| 'out-of-order'
	/** Asked to send a key before both people confirmed the pictures. */
	| 'not-confirmed';

export class CeremonyError extends Error {
	readonly code: CeremonyErrorCode;

	constructor(code: CeremonyErrorCode, message: string) {
		super(message);
		this.name = 'CeremonyError';
		this.code = code;
	}
}
