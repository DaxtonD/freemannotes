'use strict';

// Which road a push takes to a device.
//
// It used to be decided by platform: iPhone meant Firebase, and Firebase means a native app and an
// Apple developer account. But since iOS 16.4 an app added to the home screen gets ordinary Web Push,
// the same as Android, with the same VAPID keys and no fee. So what matters is the kind of address
// the device gave us: an FCM token goes through Firebase, a web endpoint goes through Web Push.

/** @returns {'fcm' | 'web' | null} null when the row has no address to send to. */
function getPushChannel(sub) {
	if (sub && sub.fcmToken) return 'fcm';
	return sub && sub.endpoint ? 'web' : null;
}

/** Can this server push to this one device, with what it has configured? */
function canPushTo(sub, { vapidReady, fcmReady }) {
	const channel = getPushChannel(sub);
	return channel === 'fcm' ? Boolean(fcmReady) : channel === 'web' && Boolean(vapidReady);
}

/** Can this server push to this platform at all? */
function isPushConfigured(platform, { vapidReady, fcmReady }) {
	return Boolean(vapidReady) || (platform === 'IOS' && Boolean(fcmReady));
}

/**
 * The address part of a push_subscription row, from what the browser (or a native iOS build) sent.
 * Saving one kind clears the other, so a device never has two.
 *
 * @returns {{ data: object } | { error: string }}
 */
// Where browsers' push services live. A subscription is a URL the server will POST to, and the
// browser always gets it from one of these; accepting any https address let an account holder point
// the server at something on its own network. Chrome, Samsung, Opera, Vivaldi and Brave use Google's,
// Firefox Mozilla's, Safari Apple's, Edge Microsoft's.
const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];

/** Is this a push address a browser could have handed out? https, at one of the push services. */
function isKnownPushService(endpoint) {
	let url;
	try {
		url = new URL(String(endpoint || ''));
	} catch {
		return false;
	}
	if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
	const host = url.hostname.toLowerCase();
	return PUSH_SERVICE_HOSTS.some((service) => host === service || host.endsWith(`.${service}`));
}

function readPushAddress(platform, body, isValidEndpoint = isKnownPushService) {
	if (platform === 'IOS' && typeof body.fcmToken === 'string' && body.fcmToken) {
		return { data: { fcmToken: body.fcmToken.slice(0, 500), endpoint: null, p256dh: null, auth: null } };
	}
	if (!body.endpoint || typeof body.endpoint !== 'string') return { error: 'endpoint is required' };
	if (!isValidEndpoint(body.endpoint)) {
		return { error: "This browser's push service isn't one we know, so notifications can't be sent to it here. Try Chrome, Firefox, Edge or Safari.", code: 'UNKNOWN_PUSH_SERVICE' };
	}
	return {
		data: {
			endpoint: body.endpoint,
			p256dh: String(body.p256dh ?? '').slice(0, 200),
			auth: String(body.auth ?? '').slice(0, 50),
			fcmToken: null,
		},
	};
}

module.exports = { canPushTo, getPushChannel, isKnownPushService, isPushConfigured, readPushAddress };
