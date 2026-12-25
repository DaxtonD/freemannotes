'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Was this live connection (/yjs, /ws/metadata) opened by our own page?
//
// A socket carries the sign-in cookie like any request, and browsers don't stop another site from
// opening one. SameSite=Lax keeps unrelated sites out, but not a sibling on the same domain: another
// app behind the same proxy (photos.example.com next to notes.example.com) counts as the same site,
// and a hole in that app could open sockets here as whoever is signed in. The browser says which
// page opened the socket in Origin, and nobody's page can change that.
//
// Ours means the page's address is the one the connection was made to: Host, X-Forwarded-Host from a
// proxy that rewrites Host, or APP_URL. A non-browser client sends no Origin; it has no cookie of
// anybody else's to borrow, so there's nothing cross-site to stop.
// ─────────────────────────────────────────────────────────────────────────────

function hostsThisRequestCameTo(req, appUrl) {
	const hosts = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',')]
		.map((value) => String(value || '').trim().toLowerCase())
		.filter(Boolean);
	try {
		if (appUrl) hosts.push(new URL(appUrl).host.toLowerCase());
	} catch {
		// A malformed APP_URL just isn't one of them.
	}
	return hosts;
}

/** True when the page that opened this socket is ours (or there's no page at all). */
function isOwnOrigin(req, appUrl = process.env.APP_URL) {
	const origin = req.headers.origin;
	if (!origin) return true;
	let host;
	try {
		host = new URL(String(origin)).host.toLowerCase();
	} catch {
		return false;
	}
	return hostsThisRequestCameTo(req, appUrl).includes(host);
}

module.exports = { isOwnOrigin };
