import * as decoding from 'lib0/decoding';
import { RequestError } from './patientFetch';

// Notes in bulk, for a device that hasn't got them yet. The other end, and why it exists, is in
// server/noteStates.js.

/** MAX_NOTES_PER_REQUEST in server/noteStates.js. */
export const NOTE_STATES_PER_REQUEST = 100;
const ANSWER_VERSION = 1;

export type NoteStatesAnswer = {
	/** Each note that came back, as an update to merge into this device's copy. */
	states: ReadonlyMap<string, Uint8Array>;
	/** Notes that didn't fit in this answer. Anything in neither list has nothing here for us. */
	later: readonly string[];
};

export function decodeNoteStates(bytes: Uint8Array): NoteStatesAnswer {
	const decoder = decoding.createDecoder(bytes);
	const version = decoding.readVarUint(decoder);
	if (version !== ANSWER_VERSION) throw new Error(`Unknown note states version ${version}`);
	const states = new Map<string, Uint8Array>();
	for (let left = decoding.readVarUint(decoder); left > 0; left -= 1) {
		const docId = decoding.readVarString(decoder);
		states.set(docId, decoding.readVarUint8Array(decoder));
	}
	const later: string[] = [];
	for (let left = decoding.readVarUint(decoder); left > 0; left -= 1) later.push(decoding.readVarString(decoder));
	return { states, later };
}

/** Asks once. Trying again, and knowing when to stop, is FirstLoadQueue's job. */
export async function fetchNoteStates(docIds: readonly string[], signal?: AbortSignal): Promise<NoteStatesAnswer> {
	const response = await fetch('/api/notes/states', {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ docIds }),
		signal,
	});
	if (!response.ok) throw new RequestError(response.status);
	return decodeNoteStates(new Uint8Array(await response.arrayBuffer()));
}
