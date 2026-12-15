import React from 'react';
import type { PdfMarkup } from './markupStore';
import type { MarkupLayersController } from './useMarkupLayers';
import { hiddenLayerNotices, type HiddenLayerNotice } from './hiddenLayerNotices';

// The banner's brain: listens for collaborators' markup (markupStore.subscribeRemoteChanges), keeps
// one notice per hidden layer per visit in a queue, and shows them one at a time. The rules live in
// hiddenLayerNotices.ts; this only holds the state. Shared by the PDF viewer and drawings.

type QueuedNotice = HiddenLayerNotice & { seq: number };

export type HiddenLayerNoticeView = QueuedNotice & { layerName: string; layerColor?: string };

export type HiddenLayerNoticesState = {
	/** The notice to show, oldest first. Null when there's nothing to say. */
	notice: HiddenLayerNoticeView | null;
	/** Changes each time a new notice comes up (0 for none): the tool bar pulses its layer chip on it. */
	pulse: number;
	/** Puts the notice's layer back on the page and moves on. */
	show: () => void;
	dismiss: () => void;
};

export function useHiddenLayerNotices(args: {
	/** The document version or drawing being looked at. A new one is a new visit: notices start over. */
	visitKey: string | null;
	userId: string | null;
	subscribeRemoteChanges: PdfMarkup['subscribeRemoteChanges'];
	layers: Pick<MarkupLayersController, 'layers' | 'knownLayerIds' | 'hiddenLayerIds' | 'nameOf' | 'show'>;
}): HiddenLayerNoticesState {
	const { visitKey, userId, subscribeRemoteChanges, layers } = args;
	const { knownLayerIds, hiddenLayerIds, nameOf, show: showLayer } = layers;
	const [queue, setQueue] = React.useState<readonly QueuedNotice[]>([]);
	// Layers already told about this visit: once each, however long the coworker keeps drawing, and
	// not again if you show a layer and hide it back (that's you deciding you've seen it).
	const notifiedRef = React.useRef(new Set<string>());
	const seqRef = React.useRef(0);
	const latest = React.useRef({ hiddenLayerIds, userId });
	latest.current = { hiddenLayerIds, userId };

	React.useEffect(() => {
		notifiedRef.current = new Set();
		setQueue([]);
	}, [visitKey]);

	React.useEffect(() => subscribeRemoteChanges((changes, docLayerIds) => {
		const fresh = hiddenLayerNotices({
			changes,
			knownLayerIds: docLayerIds,
			hiddenLayerIds: latest.current.hiddenLayerIds,
			userId: latest.current.userId,
			alreadyNotified: notifiedRef.current,
		});
		if (fresh.length === 0) return;
		for (const notice of fresh) notifiedRef.current.add(notice.layerId);
		setQueue((current) => [...current, ...fresh.map((notice) => ({ ...notice, seq: (seqRef.current += 1) }))]);
	}), [subscribeRemoteChanges]);

	// Shown some other way (an eye in the Layers tab, solo ending) or deleted: nothing left to say.
	React.useEffect(() => {
		setQueue((current) => {
			const kept = current.filter((notice) => knownLayerIds.has(notice.layerId) && hiddenLayerIds.has(notice.layerId));
			return kept.length === current.length ? current : kept;
		});
	}, [hiddenLayerIds, knownLayerIds]);

	const head = queue[0] ?? null;
	const layerDefs = layers.layers;
	// layerDefs is a dep so a rename or recolour of the layer while its notice is up shows straight away.
	const notice = React.useMemo<HiddenLayerNoticeView | null>(() => {
		if (!head) return null;
		const layer = layerDefs.find((entry) => entry.id === head.layerId);
		return { ...head, layerName: nameOf(head.layerId), layerColor: layer?.color };
	}, [head, layerDefs, nameOf]);

	const show = React.useCallback((): void => {
		if (!head) return;
		showLayer(head.layerId);
		setQueue((current) => current.filter((entry) => entry.seq !== head.seq));
	}, [head, showLayer]);

	const dismiss = React.useCallback((): void => {
		if (!head) return;
		setQueue((current) => current.filter((entry) => entry.seq !== head.seq));
	}, [head]);

	return { notice, pulse: head?.seq ?? 0, show, dismiss };
}
