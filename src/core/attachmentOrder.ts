import React from 'react';
import * as Y from 'yjs';

// How a note's attachments are ordered in the media sheet: which sort each tab uses, and the
// hand-made order when someone drags things around.
//
// It lives in the note's own Y.Doc, in a top-level map of its own, because the order belongs to
// the note: everyone on it sees the same arrangement, it works offline, and it syncs like any
// other edit. A separate map rather than `metadata` so a drag doesn't wake up every observer
// that watches the note's title, colour and friends. Older app versions never open this map, and
// Yjs carries a root type nobody asked for through untouched, so they can't damage it.
//
// Keys:
//   sort:<kind>        → AttachmentSort
//   pos:<kind>:<key>   → number, smaller first
//
// Each item carries its own position number instead of the map holding one list of ids. A list
// would have to be deleted and re-inserted on every move, and two people moving different items
// at the same time would duplicate or lose entries (the checklist bug, parked in the roadmap).
// With a number per item, a move writes exactly one key, so concurrent moves of different items
// both survive, and a tie between two equal numbers is settled by the key, the same on every
// device.

export const ATTACHMENT_ORDER_MAP = 'attachmentOrder';

export type AttachmentKind = 'images' | 'links' | 'drawings' | 'documents';
export type AttachmentSort = 'custom' | 'newest' | 'oldest' | 'name' | 'note';

const SORTS_BY_KIND: Record<AttachmentKind, readonly AttachmentSort[]> = {
	images: ['newest', 'oldest', 'name', 'custom'],
	drawings: ['newest', 'oldest', 'name', 'custom'],
	documents: ['newest', 'oldest', 'name', 'custom'],
	// Links have always followed the order they appear in the note, so that stays the default.
	links: ['note', 'newest', 'oldest', 'name', 'custom'],
};

/** Gap between positions when a whole list is numbered afresh. */
const POSITION_STEP = 1024;
/** Below this, two neighbours are too close to fit another between them, so renumber. */
const MIN_POSITION_GAP = 1e-6;

export function sortsForKind(kind: AttachmentKind): readonly AttachmentSort[] {
	return SORTS_BY_KIND[kind];
}

export function defaultSortForKind(kind: AttachmentKind): AttachmentSort {
	return SORTS_BY_KIND[kind][0];
}

function sortKey(kind: AttachmentKind): string {
	return `sort:${kind}`;
}

function positionPrefix(kind: AttachmentKind): string {
	return `pos:${kind}:`;
}

export function readAttachmentSort(map: Y.Map<unknown> | null, kind: AttachmentKind): AttachmentSort {
	const stored = map?.get(sortKey(kind));
	return typeof stored === 'string' && (SORTS_BY_KIND[kind] as readonly string[]).includes(stored)
		? stored as AttachmentSort
		: defaultSortForKind(kind);
}

export function readAttachmentPositions(map: Y.Map<unknown> | null, kind: AttachmentKind): Map<string, number> {
	const positions = new Map<string, number>();
	if (!map) return positions;
	const prefix = positionPrefix(kind);
	map.forEach((value, key) => {
		if (!key.startsWith(prefix)) return;
		if (typeof value !== 'number' || !Number.isFinite(value)) return;
		positions.set(key.slice(prefix.length), value);
	});
	return positions;
}

type OrderAccessors<T> = {
	keyOf: (item: T) => string;
	createdAtOf: (item: T) => string;
	nameOf: (item: T) => string;
};

const nameCollator = typeof Intl !== 'undefined'
	? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
	: null;

function compareNames(left: string, right: string): number {
	return nameCollator ? nameCollator.compare(left, right) : left.localeCompare(right);
}

function compareNewest<T>(accessors: OrderAccessors<T>): (left: T, right: T) => number {
	return (left, right) => {
		const diff = String(accessors.createdAtOf(right) || '').localeCompare(String(accessors.createdAtOf(left) || ''));
		return diff !== 0 ? diff : accessors.keyOf(left).localeCompare(accessors.keyOf(right));
	};
}

/**
 * The items in display order. `note` keeps the order they were given in (links pass them in the
 * order they appear in the note). `custom` puts anything added since the list was last arranged
 * at the top, newest first, so a fresh upload is where people look for it, then the arranged
 * items by position.
 */
export function orderAttachments<T>(
	items: readonly T[],
	sort: AttachmentSort,
	positions: ReadonlyMap<string, number>,
	accessors: OrderAccessors<T>,
): T[] {
	const list = [...items];
	const newest = compareNewest(accessors);
	switch (sort) {
		case 'note':
			return list;
		case 'oldest':
			return list.sort((left, right) => newest(right, left));
		case 'name':
			return list.sort((left, right) => {
				const leftName = accessors.nameOf(left) || '';
				const rightName = accessors.nameOf(right) || '';
				// Nameless ones (a photo with only a camera's "photo-1", an untitled drawing) after the
				// named ones, newest first, rather than all bunched at the top.
				if (!leftName !== !rightName) return leftName ? -1 : 1;
				const diff = compareNames(leftName, rightName);
				return diff !== 0 ? diff : newest(left, right);
			});
		case 'custom': {
			const unplaced = list.filter((item) => !positions.has(accessors.keyOf(item))).sort(newest);
			const placed = list.filter((item) => positions.has(accessors.keyOf(item))).sort((left, right) => {
				const leftKey = accessors.keyOf(left);
				const rightKey = accessors.keyOf(right);
				const diff = (positions.get(leftKey) as number) - (positions.get(rightKey) as number);
				return diff !== 0 ? diff : leftKey.localeCompare(rightKey);
			});
			return [...unplaced, ...placed];
		}
		case 'newest':
		default:
			return list.sort(newest);
	}
}

export function setAttachmentSort(map: Y.Map<unknown>, kind: AttachmentKind, sort: AttachmentSort): void {
	if (!(SORTS_BY_KIND[kind] as readonly string[]).includes(sort)) return;
	if (map.get(sortKey(kind)) === sort) return;
	map.set(sortKey(kind), sort);
}

/**
 * Move one item, given the keys exactly as they are on screen. If the list isn't already a fully
 * arranged custom order, what's on screen becomes the custom order first (so dragging from
 * "Newest" freezes that order and then applies the move), and positions for attachments that no
 * longer exist are dropped while we're renumbering anyway.
 */
export function moveAttachment(
	map: Y.Map<unknown>,
	kind: AttachmentKind,
	displayedKeys: readonly string[],
	fromIndex: number,
	toIndex: number,
): void {
	if (fromIndex === toIndex) return;
	if (fromIndex < 0 || fromIndex >= displayedKeys.length) return;
	if (toIndex < 0 || toIndex >= displayedKeys.length) return;
	const keys = [...displayedKeys];
	const [moved] = keys.splice(fromIndex, 1);
	keys.splice(toIndex, 0, moved);

	const run = (): void => {
		const positions = readAttachmentPositions(map, kind);
		const arranged = readAttachmentSort(map, kind) === 'custom' && keys.every((key) => positions.has(key));
		if (!arranged) {
			renumber(map, kind, keys, positions);
			setAttachmentSort(map, kind, 'custom');
			return;
		}
		const before = toIndex > 0 ? positions.get(keys[toIndex - 1]) : undefined;
		const after = toIndex < keys.length - 1 ? positions.get(keys[toIndex + 1]) : undefined;
		let next: number;
		if (before === undefined && after === undefined) next = POSITION_STEP;
		else if (before === undefined) next = (after as number) - POSITION_STEP;
		else if (after === undefined) next = before + POSITION_STEP;
		else if (after - before > MIN_POSITION_GAP) next = (before + after) / 2;
		else {
			renumber(map, kind, keys, positions);
			return;
		}
		map.set(`${positionPrefix(kind)}${moved}`, next);
	};
	if (map.doc) map.doc.transact(run);
	else run();
}

function renumber(map: Y.Map<unknown>, kind: AttachmentKind, keys: readonly string[], existing: ReadonlyMap<string, number>): void {
	const prefix = positionPrefix(kind);
	const keep = new Set(keys);
	for (const key of existing.keys()) {
		if (!keep.has(key)) map.delete(`${prefix}${key}`);
	}
	keys.forEach((key, index) => {
		const position = (index + 1) * POSITION_STEP;
		if (existing.get(key) !== position) map.set(`${prefix}${key}`, position);
	});
}

export type AttachmentOrderState = {
	sort: AttachmentSort;
	positions: ReadonlyMap<string, number>;
	/** False with no note doc to keep the order in (a card's link rail, say). */
	available: boolean;
	setSort: (sort: AttachmentSort) => void;
	move: (displayedKeys: readonly string[], fromIndex: number, toIndex: number) => void;
};

/** Read and change one tab's order, re-rendering when anyone (here or elsewhere) changes it. */
export function useAttachmentOrder(doc: Y.Doc | null | undefined, kind: AttachmentKind): AttachmentOrderState {
	const map = React.useMemo(() => (doc ? doc.getMap<unknown>(ATTACHMENT_ORDER_MAP) : null), [doc]);
	const [version, setVersion] = React.useState(0);
	React.useEffect(() => {
		if (!map) return;
		const observer = (): void => setVersion((current) => current + 1);
		map.observe(observer);
		return () => map.unobserve(observer);
	}, [map]);
	const sort = React.useMemo(() => readAttachmentSort(map, kind), [map, kind, version]);
	const positions = React.useMemo(() => readAttachmentPositions(map, kind), [map, kind, version]);
	const setSort = React.useCallback((next: AttachmentSort) => {
		if (map) setAttachmentSort(map, kind, next);
	}, [map, kind]);
	const move = React.useCallback((displayedKeys: readonly string[], fromIndex: number, toIndex: number) => {
		if (map) moveAttachment(map, kind, displayedKeys, fromIndex, toIndex);
	}, [map, kind]);
	return { sort, positions, available: Boolean(map), setSort, move };
}
