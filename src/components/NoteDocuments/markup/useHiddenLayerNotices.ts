import React from 'react';
import type { PdfMarkup } from './markupStore';
import type { MarkupLayersController } from './useMarkupLayers';
import { FADED_NOTICE_OPACITY, hiddenLayerNotices, type HiddenLayerNotice } from './hiddenLayerNotices';

// The banner's brain: listens for collaborators' markup (markupStore.subscribeRemoteChanges), keeps
// one notice per hidden or faded layer per visit in a queue, and shows them one at a time. The rules
// live in hiddenLayerNotices.ts; this only holds the state. Shared by the PDF viewer and drawings.

type QueuedNotice = HiddenLayerNotice & { seq: number };

export type HiddenLayerNoticeView = QueuedNotice & {
	layerName: string;
	layerColor?: string;
	/** The layer's fade right now, 10-100, for the "which you've faded to 20%" wording. */
	opacityPercent: number;
};

export type HiddenLayerNoticesState = {
	/** The notice to show, oldest first. Null when there's nothing to say. */
	notice: HiddenLayerNoticeView | null;
	/** Changes each time a new notice comes up (0 for none): the tool bar pulses its layer chip on it. */
	pulse: number;
	/** Brings the notice's layer back (on the page, and at full strength if it was faded) and moves on. */
	show: () => void;
	dismiss: () => void;
};

export function useHiddenLayerNotices(args: {
	/** The document version or drawing being looked at. A new one is a new visit: notices start over. */
	visitKey: string | null;
	userId: string | null;
	subscribeRemoteChanges: PdfMarkup['subscribeRemoteChanges'];
	layers: Pick<MarkupLayersController, 'layers' | 'knownLayerIds' | 'hiddenLayerIds' | 'fadedLayerIds' | 'paint' | 'nameOf' | 'show' | 'setOpacity'>;
}): HiddenLayerNoticesState {
	const { visitKey, userId, subscribeRemoteChanges, layers } = args;
	const { knownLayerIds, hiddenLayerIds, fadedLayerIds, paint, nameOf, show: showLayer, setOpacity } = layers;
	const [queue, setQueue] = React.useState<readonly QueuedNotice[]>([]);
	// Layers already told about this visit: once each, however long the coworker keeps drawing, and
	// not again if you show a layer and hide it back (that's you deciding you've seen it). One set
	// for both reasons, so a layer you unhid but left faded doesn't come straight back as "faded".
	const notifiedRef = React.useRef(new Set<string>());
	const seqRef = React.useRef(0);
	const latest = React.useRef({ hiddenLayerIds, fadedLayerIds, userId, paint });
	latest.current = { hiddenLayerIds, fadedLayerIds, userId, paint };

	React.useEffect(() => {
		notifiedRef.current = new Set();
		setQueue([]);
	}, [visitKey]);

	React.useEffect(() => subscribeRemoteChanges((changes, docLayerIds) => {
		const fresh = hiddenLayerNotices({
			changes,
			knownLayerIds: docLayerIds,
			hiddenLayerIds: latest.current.hiddenLayerIds,
			fadedLayerIds: latest.current.fadedLayerIds,
			userId: latest.current.userId,
			alreadyNotified: notifiedRef.current,
		});
		if (fresh.length === 0) return;
		for (const notice of fresh) notifiedRef.current.add(notice.layerId);
		setQueue((current) => [...current, ...fresh.map((notice) => ({ ...notice, seq: (seqRef.current += 1) }))]);
	}), [subscribeRemoteChanges]);

	// Dealt with some other way (an eye in the Layers tab, its slider turned up, solo ending) or
	// deleted: nothing left to say. A hidden layer that's shown but still faint drops its notice too;
	// you've just looked at that layer, which is what the notice was asking for.
	React.useEffect(() => {
		setQueue((current) => {
			const kept = current.filter((notice) => knownLayerIds.has(notice.layerId)
				&& (notice.reason === 'hidden' ? hiddenLayerIds.has(notice.layerId) : fadedLayerIds.has(notice.layerId)));
			return kept.length === current.length ? current : kept;
		});
	}, [fadedLayerIds, hiddenLayerIds, knownLayerIds]);

	const head = queue[0] ?? null;
	const layerDefs = layers.layers;
	// layerDefs and paint are deps so a rename, recolour or fade while the notice is up shows straight away.
	const notice = React.useMemo<HiddenLayerNoticeView | null>(() => {
		if (!head) return null;
		const layer = layerDefs.find((entry) => entry.id === head.layerId);
		const opacity = paint.opacity.get(head.layerId) ?? 1;
		return { ...head, layerName: nameOf(head.layerId), layerColor: layer?.color, opacityPercent: Math.round(opacity * 100) };
	}, [head, layerDefs, nameOf, paint]);

	const show = React.useCallback((): void => {
		if (!head) return;
		if (head.reason === 'hidden') showLayer(head.layerId);
		// Faded past the line (whether that's why it was flagged, or it was hidden AND faint): full
		// strength, or the work you were just told about is still a ghost.
		const opacity = latest.current.paint.opacity.get(head.layerId) ?? 1;
		if (opacity <= FADED_NOTICE_OPACITY + 1e-9) setOpacity(head.layerId, 1);
		setQueue((current) => current.filter((entry) => entry.seq !== head.seq));
	}, [head, setOpacity, showLayer]);

	const dismiss = React.useCallback((): void => {
		if (!head) return;
		setQueue((current) => current.filter((entry) => entry.seq !== head.seq));
	}, [head]);

	return { notice, pulse: head?.seq ?? 0, show, dismiss };
}
