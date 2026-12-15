import type * as Y from 'yjs';
import { layerOf } from './markupLayers';
import { isMarkup, type Markup, type MarkupAuthor } from './markupTypes';

// Which layers are showing is yours alone (useMarkupLayerView keeps it on this device), and that is
// what makes layers useful: hide the plumbing, see the lighting. It is also how a coworker can draw
// for ten minutes on a layer you hid last week while you stare at a page where nothing happens.
// That happened (2026-12-15), so a collaborator's work landing on a layer you've hidden now says so,
// once per layer per visit, and offers to show it. Nothing here ever unhides anything by itself.
//
// "A collaborator's work" is decided from the data, not from timing (CLAUDE.md, offline-first): the
// change has to arrive through the server connection (a transaction whose origin is the
// WebsocketProvider, never this device's own edit, its undo, or its IndexedDB copy loading), and the
// markup carries who saved it last (`editedBy`, stamped by the markup store on every save).

/** A markup someone changed somewhere else, as it arrived from the server. */
export type RemoteMarkupChange = {
	markup: Markup;
	/**
	 * Came in while connected and synced: they're drawing right now. False for the catch-up sync when
	 * the document opens or the connection comes back, which is work done while this device was away.
	 */
	live: boolean;
};

/**
 * A layer faded this far or further is treated like a hidden one for notices. Fading is how you
 * trace over a plan, so most fades should stay quiet; at 30% a thin line or a highlight (already
 * see-through) is easy to miss. His pick, 2026-12-15. It's a perception call, not a timing one.
 */
export const FADED_NOTICE_OPACITY = 0.3;

export type HiddenLayerNoticeReason = 'hidden' | 'faded';

export type HiddenLayerNotice = {
	layerId: string;
	/** Off the page, or on it but faded to FADED_NOTICE_OPACITY or less. */
	reason: HiddenLayerNoticeReason;
	/** Who drew, as stamped on the markup. Null when it wasn't (an older app saved it, or no name was known). */
	who: string | null;
	live: boolean;
};

/** The person who saved a markup last, if it says and the stamp looks sane. */
export function markupEditor(markup: Markup): MarkupAuthor | null {
	const editor = markup.editedBy as Partial<MarkupAuthor> | undefined;
	if (!editor || typeof editor.id !== 'string' || !editor.id) return null;
	return { id: editor.id, name: typeof editor.name === 'string' ? editor.name : '' };
}

/**
 * The markups added or changed by one transaction on the markup map. Deletions are left out: work
 * taken away can't be hiding from you. Comments too, since they aren't on layers.
 */
export function remoteMarkupChanges(event: Y.YMapEvent<unknown>, items: Y.Map<unknown>, live: boolean): RemoteMarkupChange[] {
	const changes: RemoteMarkupChange[] = [];
	event.changes.keys.forEach((change, key) => {
		if (change.action === 'delete') return;
		const value = items.get(key);
		if (isMarkup(value) && value.kind !== 'comment') changes.push({ markup: value, live });
	});
	return changes;
}

/**
 * New notices for a batch of remote changes: one per hidden layer that hasn't had one yet this
 * visit. Your own saves from another device don't count (it's you, and you know what you drew).
 *
 * Two sets of layers on purpose. `knownLayerIds` is read from the doc as the change lands, so a
 * stroke on a layer that arrived in the same update finds its layer rather than reading as base.
 * `hiddenLayerIds` is what this device has off the page, from the last render: a layer it hasn't
 * rendered yet isn't in it, and so is never "hidden" (new layers come in showing). The same goes
 * for `fadedLayerIds` (on the page, faded to FADED_NOTICE_OPACITY or less). A layer is in one or
 * the other, never both (fadedLayerIdsOf leaves hidden layers out), but hidden is checked first.
 */
export function hiddenLayerNotices(args: {
	changes: readonly RemoteMarkupChange[];
	knownLayerIds: ReadonlySet<string>;
	hiddenLayerIds: ReadonlySet<string>;
	fadedLayerIds?: ReadonlySet<string>;
	userId: string | null;
	alreadyNotified: ReadonlySet<string>;
}): HiddenLayerNotice[] {
	const notices = new Map<string, HiddenLayerNotice>();
	for (const { markup, live } of args.changes) {
		if (markup.kind === 'comment') continue;
		const editor = markupEditor(markup);
		if (args.userId && editor?.id === args.userId) continue;
		const layerId = layerOf(markup, args.knownLayerIds);
		const reason: HiddenLayerNoticeReason | null = args.hiddenLayerIds.has(layerId) ? 'hidden' : args.fadedLayerIds?.has(layerId) ? 'faded' : null;
		if (!reason || args.alreadyNotified.has(layerId)) continue;
		const who = editor?.name.trim() || null;
		const existing = notices.get(layerId);
		// A name beats no name, and "drawing right now" beats "drew while you were away".
		notices.set(layerId, existing ? { layerId, reason, who: existing.who ?? who, live: existing.live || live } : { layerId, reason, who, live });
	}
	return Array.from(notices.values());
}

/**
 * Layers on the page but faded to FADED_NOTICE_OPACITY or less. Hidden ones aren't in it: they
 * already get the hidden notice. A small epsilon, because 30 on the slider is 30 / 100.
 */
export function fadedLayerIdsOf(layers: readonly { id: string }[], visibleLayerIds: ReadonlySet<string>, opacity: ReadonlyMap<string, number>): Set<string> {
	return new Set(layers
		.filter((layer) => visibleLayerIds.has(layer.id) && (opacity.get(layer.id) ?? 1) <= FADED_NOTICE_OPACITY + 1e-9)
		.map((layer) => layer.id));
}

/** Layers off the page right now. Its size is what the tool bar's layer chip counts. */
export function hiddenLayerIdsOf(layers: readonly { id: string }[], visibleLayerIds: ReadonlySet<string>): Set<string> {
	return new Set(layers.filter((layer) => !visibleLayerIds.has(layer.id)).map((layer) => layer.id));
}
