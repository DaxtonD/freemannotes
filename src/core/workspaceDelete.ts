// Deleting a workspace on the server, then this device's own record of it: the one way both the
// Workspaces window and the locked panel (a workspace Start over locked) delete one online, so the
// two can't drift apart on what a delete leaves behind here.
//
// Online only: the Workspaces window queues a delete it can't send (queueOfflineWorkspaceDelete) and
// calls this when it can. A failure throws an Error with the HTTP `status` when there was one: none,
// or 502-504, means the server couldn't be reached and nothing is known to have happened.

import { fetchWithTimeout } from './network';
import { cacheActiveWorkspaceSelection, removeCachedWorkspace } from './workspaceMetadataStore';

export async function deleteWorkspaceOnServer(args: {
	workspaceId: string;
	userId: string | null;
	deviceId: string;
	timeoutMs?: number;
}): Promise<{ activeWorkspaceId: string | null }> {
	const res = await fetchWithTimeout(`/api/workspaces/${encodeURIComponent(args.workspaceId)}`, {
		method: 'DELETE',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ deviceId: args.deviceId }),
		timeoutMs: args.timeoutMs ?? 8000,
	});
	const contentType = String(res.headers.get('content-type') || '').toLowerCase();
	const body = (contentType.includes('application/json') ? await res.json().catch(() => null) : null) as { error?: unknown; activeWorkspaceId?: unknown } | null;
	if (!res.ok) {
		const error = new Error(body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`) as Error & { status?: number };
		error.status = res.status;
		throw error;
	}
	const activeWorkspaceId = typeof body?.activeWorkspaceId === 'string' ? body.activeWorkspaceId : null;
	if (args.userId) {
		await removeCachedWorkspace({ workspaceId: args.workspaceId, userId: args.userId, deviceId: args.deviceId });
		await cacheActiveWorkspaceSelection({ userId: args.userId, deviceId: args.deviceId, activeWorkspaceId });
	}
	return { activeWorkspaceId };
}
