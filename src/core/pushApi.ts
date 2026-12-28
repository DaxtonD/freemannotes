/**
 * pushApi.ts — Typed fetch wrappers for the /api/push/* endpoints.
 *
 * All functions throw on network error; callers should handle rejection.
 */

import { fetchWithTimeout } from './network';
import { isEncryptedDocHere } from './e2ee/encryptedWorkspaceSet';
import { withLocalReminderTitles } from './reminderLocalTitles';

export type PushPlatform = 'WEB' | 'IOS' | 'ANDROID';

export type NotificationConfiguredMode = 'auto' | 'push' | 'email' | 'off';
export type NotificationEffectiveMode = 'push' | 'email' | 'off';

export type NotificationDeliveryPolicy = {
	platform: PushPlatform;
	configuredMode: NotificationConfiguredMode;
	effectiveMode: NotificationEffectiveMode;
	pushConfigured: boolean;
	emailConfigured: boolean;
	canRegisterPush: boolean;
};

export type PushSubscriptionStatus = {
	subscription: {
		platform: PushPlatform;
		enabled: boolean;
		endpoint: string | null;
		lastSeenAt: string;
		updatedAt: string;
	} | null;
	recentLogs: Array<{
		type: string;
		title: string;
		status: string;
		latencyMs: number | null;
		error: string | null;
		sentAt: string;
	}>;
	deliveryPolicy: NotificationDeliveryPolicy;
	deliveryPolicies: Record<PushPlatform, NotificationDeliveryPolicy>;
};

export type VapidPublicKeyResponse = {
	publicKey: string;
	vapidConfigured: boolean;
	fcmConfigured: boolean;
	deliveryPolicies: Record<PushPlatform, NotificationDeliveryPolicy>;
};

async function checkResponse(res: Response): Promise<void> {
	if (!res.ok) {
		let message = `HTTP ${res.status}`;
		try {
			const body = await res.json();
			if (typeof body.error === 'string') message = body.error;
		} catch {
			// ignore
		}
		throw new Error(message);
	}
}

/** Fetch the VAPID public key from the server. No auth required. */
export async function fetchVapidPublicKey(): Promise<VapidPublicKeyResponse> {
	const res = await fetchWithTimeout('/api/push/vapid-public-key', {
		cache: 'no-store',
		credentials: 'include',
		requestName: 'push-vapid-public-key',
		timeoutMs: 2000,
	});
	await checkResponse(res);
	return res.json();
}

/** Fetch subscription status and recent delivery logs for the current user/device. */
export async function fetchPushStatus(deviceId: string, platform: PushPlatform): Promise<PushSubscriptionStatus> {
	const res = await fetchWithTimeout(
		`/api/push/status?deviceId=${encodeURIComponent(deviceId)}&platform=${encodeURIComponent(platform)}`,
		{ cache: 'no-store', credentials: 'include', requestName: 'push-status', timeoutMs: 2000 }
	);
	await checkResponse(res);
	return res.json();
}

/** Save this device's push address: a Web Push subscription, or an FCM token from a native iOS build. */
export async function savePushSubscription(
	deviceId: string,
	platform: PushPlatform,
	subscription: PushSubscriptionJSON
): Promise<{ ok: boolean; id: string }> {
	const body: Record<string, string> = { deviceId, platform };
	if (subscription.fcmToken) {
		body.fcmToken = subscription.fcmToken;
	} else {
		body.endpoint = subscription.endpoint;
		body.p256dh = subscription.p256dh;
		body.auth = subscription.auth;
	}
	const res = await fetchWithTimeout('/api/push/subscribe', {
		method: 'POST',
		credentials: 'include',
		requestName: 'push-subscribe-save',
		timeoutMs: 2000,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	await checkResponse(res);
	return res.json();
}

/** Remove a push subscription from the server. */
export async function deletePushSubscription(deviceId: string): Promise<void> {
	const res = await fetchWithTimeout('/api/push/subscribe', {
		method: 'DELETE',
		credentials: 'include',
		requestName: 'push-subscribe-delete',
		timeoutMs: 2000,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ deviceId }),
	});
	await checkResponse(res);
}

/** Trigger a test push notification for the current user/device. */
export async function sendTestPushNotification(
	platform: PushPlatform,
	deviceId: string
): Promise<{ sent: number; failed: number; emailSent: boolean; emailError?: string | null }> {
	const res = await fetchWithTimeout('/api/push/test', {
		method: 'POST',
		credentials: 'include',
		requestName: 'push-test',
		timeoutMs: 2000,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ platform, deviceId }),
	});
	await checkResponse(res);
	return res.json();
}

/**
 * Register or update a note reminder on the server.
 * Pass `reminderAt: null` to clear an existing reminder.
 */
export async function syncNoteReminder(opts: {
	deviceId: string;
	docId: string;
	noteId: string;
	workspaceId: string;
	reminderAt: string | null;
	noteTitle?: string;
}): Promise<void> {
	// An encrypted workspace's note: its title is part of what's encrypted. The server is told
	// when the reminder is due, never what it says (e2ee/encryptedWorkspaceSet.ts). Done here, the
	// last step before the network, so the offline queue's replay is covered too.
	const { noteTitle, ...rest } = opts;
	const body = isEncryptedDocHere(opts.docId) ? rest : { ...rest, noteTitle };
	const res = await fetchWithTimeout('/api/push/reminder', {
		method: 'PUT',
		credentials: 'include',
		requestName: 'push-reminder-sync',
		timeoutMs: 2000,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
		if (body && body.code === 'REMINDER_REFUSED') throw new ReminderRefusedError();
	}
	await checkResponse(res);
}

/**
 * The server won't take this reminder, now or later: the note isn't one this person can open any
 * more, or the workspace it was filed under isn't theirs. Told apart from a failed request by the
 * code the server sends, not by the status, so a retry queue can drop it instead of sending it on
 * every reconnect (and holding up the reminders queued behind it).
 */
export class ReminderRefusedError extends Error {
	readonly code = 'REMINDER_REFUSED';
	constructor() {
		super('Reminder refused');
		this.name = 'ReminderRefusedError';
	}
}

/**
 * Fetch the count of fired reminders that haven't been acknowledged yet.
 * Used to drive the notification bell badge.
 */
export async function fetchPendingReminderCount(): Promise<number> {
	const res = await fetchWithTimeout('/api/push/reminders/pending', {
		cache: 'no-store',
		credentials: 'include',
		requestName: 'push-reminders-pending',
		timeoutMs: 2000,
	});
	await checkResponse(res);
	const data: { count: number } = await res.json();
	return typeof data.count === 'number' ? data.count : 0;
}

/**
 * A single fired reminder entry returned by the /api/push/reminders/fired endpoint.
 */
export type FiredReminder = {
	id: string;
	noteId: string;
	workspaceId: string;
	noteTitle: string | null;
	reminderAt: string;
	firedAt: string | null;
};

export type NoteReminderState = {
	docId: string;
	noteId: string;
	workspaceId: string;
	reminderAt: string;
	noteTitle: string | null;
	// Server-confirmed "the scheduler has actually flipped this due" state, independent
	// of whether the bell notification for it has been acknowledged — see
	// server/pushRouter.js's GET /api/push/reminders handler for why the two are kept
	// separate. Optional because cached copies written before this field existed won't
	// have it; treat missing as not-fired.
	fired?: boolean;
};

export async function fetchNoteReminderStates(): Promise<{ reminders: NoteReminderState[] }> {
	const res = await fetchWithTimeout('/api/push/reminders', {
		cache: 'no-store',
		credentials: 'include',
		requestName: 'push-reminders',
		timeoutMs: 2000,
	});
	await checkResponse(res);
	const data = (await res.json()) as { reminders: NoteReminderState[] };
	// The server has no title for an encrypted note's reminder; this device does.
	return { ...data, reminders: withLocalReminderTitles(Array.isArray(data?.reminders) ? data.reminders : []) };
}

/**
 * Fetch the list of fired reminders that haven't been acknowledged yet.
 * Used to populate the notifications panel with reminder entries.
 */
export async function fetchFiredReminders(): Promise<{ reminders: FiredReminder[] }> {
	const res = await fetchWithTimeout('/api/push/reminders/fired', {
		cache: 'no-store',
		credentials: 'include',
		requestName: 'push-reminders-fired',
		timeoutMs: 2000,
	});
	await checkResponse(res);
	const data = (await res.json()) as { reminders: FiredReminder[] };
	return { ...data, reminders: withLocalReminderTitles(Array.isArray(data?.reminders) ? data.reminders : []) };
}

/**
 * Mark all fired reminders for the current user as acknowledged so the bell
 * badge clears. Call this when the user opens the notifications panel.
 */
export async function acknowledgeReminderNotifications(): Promise<void> {
	const res = await fetchWithTimeout('/api/push/reminders/acknowledge', {
		method: 'POST',
		credentials: 'include',
		requestName: 'push-reminders-acknowledge',
		timeoutMs: 2000,
		headers: { 'Content-Type': 'application/json' },
		body: '{}',
	});
	await checkResponse(res);
}

// ── Canonical subscription JSON shape ─────────────────────────────────────────
// Used as a normalised intermediate type between the browser PushSubscription
// object and the server API.

export type PushSubscriptionJSON = {
	endpoint: string;
	p256dh: string;
	auth: string;
	// iOS / Capacitor FCM path
	fcmToken?: string;
};
