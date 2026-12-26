// Telling a photo still waiting in this device's upload queue apart from the same photo once the
// server has it. Its own file so tests can load it: noteMediaStore reaches the PWA module, which
// Node can't.

type QueuedUpload = { id: string; remoteImageId: string | null };
type RemoteImage = { id: string; clientUploadId?: string | null };

/**
 * Queued uploads the server doesn't have yet. Once a photo is up, its queue row hangs about for a
 * moment (the upload's answer is still being handled), and the server's "photo added" message can
 * have the list refreshed in that moment, so without this the photo shows twice and then once.
 *
 * Matched by the id the photo was queued under, which the server keeps (clientUploadId). It used to
 * match on name and size, which never worked: the server re-encodes every photo, so the sizes never
 * agree. That was the flicker, worst on a slow phone where the moment is longest.
 */
export function filterQueuedUploadsNotYetRemote<Row extends QueuedUpload>(
	queuedRows: readonly Row[],
	remoteImages: readonly RemoteImage[],
): Row[] {
	if (queuedRows.length === 0) return [];
	if (remoteImages.length === 0) return [...queuedRows];
	const remoteIds = new Set(remoteImages.map((img) => img.id));
	const uploadedQueueIds = new Set(
		remoteImages.map((img) => img.clientUploadId).filter((id): id is string => Boolean(id))
	);
	return queuedRows.filter((row) => {
		if (row.remoteImageId && remoteIds.has(row.remoteImageId)) return false;
		return !uploadedQueueIds.has(row.id);
	});
}
