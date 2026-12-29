import React from 'react';
import { fetchWithTimeout } from './network';
import { setLiveUserAvatar } from './liveUserAvatarCache';
import type { KnownPersonHow } from './priorCollaboratorsApi';
import { refuseSharingIfEncrypted } from './sharingRefusal';

// Who can be @mentioned in a note, and what each mention in a note should say.
//
// Both are about one note. The @ list used to be the same everywhere (your current workspace plus
// everyone you had ever worked with), so it offered people who couldn't see the note at all, and a
// mention of one of them silently invited them. Now the server says, per note, who can see it and
// (only to someone who may share it) who would be invited; and, per mention, whether that person
// can see the note, has been invited, or neither, so the chip can say so in words.

export type MentionPerson = {
	id: string;
	name: string | null;
	email: string | null;
	profileImage: string | null;
	how?: KnownPersonHow | null;
};

export type MentionPeople = {
	docId: string;
	canManage: boolean;
	canSee: MentionPerson[];
	invite: MentionPerson[];
};

export type MentionStatus = { status: 'access' | 'invited' | 'none'; role?: 'EDITOR' | 'VIEWER' };

const PEOPLE_CACHE_PREFIX = 'freemannotes.mentionPeople.v1:';
// Enough for every note somebody actually mentions people in; the oldest go first.
const PEOPLE_CACHE_MAX_NOTES = 60;

let currentUserId: string | null = null;
let peopleByDoc = new Map<string, MentionPeople>();
const peopleInflight = new Map<string, Promise<MentionPeople | null>>();

async function fetchJson<T>(input: string, init: RequestInit = {}): Promise<T> {
	const res = await fetchWithTimeout(input, { credentials: 'include', ...init, timeoutMs: 8000 });
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		throw Object.assign(new Error(body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`), {
			status: res.status,
			code: body && typeof body.code === 'string' ? body.code : undefined,
		});
	}
	return body as T;
}

/**
 * The mention card's "Invite … to this note": the same request as the Share box's Send invite, so
 * the same checks apply. Made here rather than through noteShareApi, which brings the whole sharing
 * machinery (and the service worker's update code) into everything that draws a mention.
 */
export async function inviteMentionedPerson(docId: string, email: string, role: 'VIEWER' | 'EDITOR'): Promise<void> {
	// A note in an encrypted workspace can't be shared on its own yet; the server says the same.
	refuseSharingIfEncrypted('note', docId);
	await fetchJson<unknown>('/api/note-shares/invitations', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ docId, identifier: email, role }),
	});
}

function normalizePerson(raw: unknown): MentionPerson | null {
	if (!raw || typeof raw !== 'object') return null;
	const person = raw as Record<string, unknown>;
	if (typeof person.id !== 'string' || !person.id) return null;
	return {
		id: person.id,
		name: typeof person.name === 'string' && person.name.trim() ? person.name.trim() : null,
		email: typeof person.email === 'string' && person.email.trim() ? person.email.trim().toLowerCase() : null,
		profileImage: typeof person.profileImage === 'string' && person.profileImage ? person.profileImage : null,
		how: person.how && typeof person.how === 'object' ? (person.how as KnownPersonHow) : null,
	};
}

function normalizePeople(docId: string, raw: unknown): MentionPeople | null {
	if (!raw || typeof raw !== 'object') return null;
	const body = raw as Record<string, unknown>;
	const list = (value: unknown) => (Array.isArray(value) ? value.map(normalizePerson).filter((p): p is MentionPerson => Boolean(p)) : []);
	return { docId, canManage: body.canManage === true, canSee: list(body.canSee), invite: list(body.invite) };
}

function readStoredPeople(): Map<string, MentionPeople> {
	if (typeof window === 'undefined' || !currentUserId) return new Map();
	try {
		const raw = window.localStorage.getItem(`${PEOPLE_CACHE_PREFIX}${currentUserId}`);
		const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
		const map = new Map<string, MentionPeople>();
		for (const [docId, value] of Object.entries(parsed || {})) {
			const people = normalizePeople(docId, value);
			if (people) map.set(docId, people);
		}
		return map;
	} catch {
		return new Map();
	}
}

function writeStoredPeople(): void {
	if (typeof window === 'undefined' || !currentUserId) return;
	try {
		const entries = Array.from(peopleByDoc.entries()).slice(-PEOPLE_CACHE_MAX_NOTES);
		window.localStorage.setItem(`${PEOPLE_CACHE_PREFIX}${currentUserId}`, JSON.stringify(Object.fromEntries(entries)));
	} catch {
		// Best effort: the @ list still works online without it.
	}
}

/** After signing in. Another person's cached lists are never read. */
export function initMentionPeopleForUser(userId: string): void {
	if (currentUserId === userId) return;
	currentUserId = userId;
	peopleByDoc = readStoredPeople();
	peopleInflight.clear();
	statusByDoc.clear();
	localInvites.clear();
}

/** On signing out. The stored copy stays for when the same person signs back in. */
export function clearMentionPeopleCache(): void {
	currentUserId = null;
	peopleByDoc = new Map();
	peopleInflight.clear();
	statusByDoc.clear();
	localInvites.clear();
}

function fetchMentionPeople(docId: string): Promise<MentionPeople | null> {
	const inflight = peopleInflight.get(docId);
	if (inflight) return inflight;
	const request = fetchJson<unknown>(`/api/note-shares/mention-people?docId=${encodeURIComponent(docId)}`)
		.then((body) => {
			const people = normalizePeople(docId, body);
			if (people) {
				// Re-insert so this note counts as the most recent when the cache is trimmed.
				peopleByDoc.delete(docId);
				peopleByDoc.set(docId, people);
				writeStoredPeople();
				for (const person of [...people.canSee, ...people.invite]) setLiveUserAvatar(person.id, person.profileImage);
			}
			return people;
		})
		.catch(() => peopleByDoc.get(docId) ?? null)
		.finally(() => { peopleInflight.delete(docId); });
	peopleInflight.set(docId, request);
	return request;
}

/**
 * The people for a note's @ list. A copy from earlier answers at once (and offline), and a fresh
 * one is fetched behind it for next time; with no copy, this waits for the server.
 */
export async function getMentionPeople(docId: string | null | undefined): Promise<MentionPeople | null> {
	if (!docId) return null;
	const cached = peopleByDoc.get(docId);
	if (cached) {
		void fetchMentionPeople(docId);
		return cached;
	}
	return fetchMentionPeople(docId);
}

/** What's known now, without asking. For the chip card, which mustn't wait to open. */
export function peekMentionPeople(docId: string | null | undefined): MentionPeople | null {
	return docId ? peopleByDoc.get(docId) ?? null : null;
}

// ── What each mention says ───────────────────────────────────────────────────

const statusByDoc = new Map<string, Map<string, MentionStatus>>();
// Mentions this device just placed of someone who'll be invited. The invitation is only made once
// everyone has left the note (so a mention typed and deleted straight away sends nothing), and until
// then the server can't know about it. Without this, the person who placed it would see "no access"
// and think it hadn't worked.
const localInvites = new Map<string, Set<string>>();
const statusListeners = new Map<string, Set<() => void>>();
const queued = new Map<string, Set<string>>();
let flushScheduled = false;

function notifyStatus(docId: string): void {
	statusListeners.get(docId)?.forEach((listener) => listener());
}

function flushStatusQueue(): void {
	flushScheduled = false;
	if (queued.size === 0 || !currentUserId) return;
	const notes = Array.from(queued.entries()).map(([docId, userIds]) => ({ docId, userIds: Array.from(userIds) }));
	queued.clear();
	// The server answers at most 25 notes a request; the grid can show more cards than that.
	for (let start = 0; start < notes.length; start += 25) {
		const batch = notes.slice(start, start + 25);
		void fetchJson<{ notes?: Record<string, Record<string, MentionStatus>> }>('/api/note-shares/mention-status', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ notes: batch }),
		}).then((body) => {
			for (const { docId } of batch) {
				const answer = body && body.notes ? body.notes[docId] : undefined;
				if (!answer) continue;
				const known = statusByDoc.get(docId) ?? new Map<string, MentionStatus>();
				for (const [userId, status] of Object.entries(answer)) {
					if (!status || !['access', 'invited', 'none'].includes(status.status)) continue;
					known.set(userId, status);
					// Once the server knows, it speaks for itself.
					if (status.status !== 'none') localInvites.get(docId)?.delete(userId);
				}
				statusByDoc.set(docId, known);
				notifyStatus(docId);
			}
		}).catch(() => {
			// Offline or refused: chips keep their plain look until the next time something asks.
		});
	}
}

function requestStatuses(docId: string, userIds: readonly string[]): void {
	if (!docId || userIds.length === 0) return;
	const set = queued.get(docId) ?? new Set<string>();
	for (const userId of userIds) set.add(userId);
	queued.set(docId, set);
	// Every chip that renders in this pass joins one request, so a card with five mentions, or a grid
	// of them, asks once. A microtask, not a timer: it's "after this render", not a guess at a delay.
	if (!flushScheduled) {
		flushScheduled = true;
		queueMicrotask(flushStatusQueue);
	}
}

/** Somebody's access to this note changed: ask again who can see it, and about everyone mentioned. */
export function refreshMentionStatuses(docId: string): void {
	if (peopleByDoc.has(docId)) void fetchMentionPeople(docId);
	const known = statusByDoc.get(docId);
	if (!known || known.size === 0) return;
	requestStatuses(docId, Array.from(known.keys()));
}

/** This device just mentioned someone who'll be invited. */
export function markMentionInvitedLocally(docId: string | null | undefined, userId: string): void {
	if (!docId) return;
	const set = localInvites.get(docId) ?? new Set<string>();
	set.add(userId);
	localInvites.set(docId, set);
	notifyStatus(docId);
}

function resolveStatus(docId: string, userId: string): MentionStatus | null {
	const known = statusByDoc.get(docId)?.get(userId) ?? null;
	if (localInvites.get(docId)?.has(userId) && (!known || known.status === 'none')) return { status: 'invited' };
	return known;
}

/**
 * What a mention of `userId` in `docId` should say. null until the server has answered: a chip
 * shows its plain look until then, never a guess.
 */
export function useMentionStatus(docId: string | null | undefined, userId: string | null | undefined): MentionStatus | null {
	const [, forceUpdate] = React.useReducer((count: number) => count + 1, 0);
	React.useEffect(() => {
		if (!docId || !userId) return undefined;
		const listeners = statusListeners.get(docId) ?? new Set<() => void>();
		listeners.add(forceUpdate);
		statusListeners.set(docId, listeners);
		if (!statusByDoc.get(docId)?.has(userId)) requestStatuses(docId, [userId]);
		return () => { listeners.delete(forceUpdate); };
	}, [docId, userId]);
	return docId && userId ? resolveStatus(docId, userId) : null;
}
