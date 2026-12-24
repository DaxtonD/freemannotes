'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Who is this request from?
//
// Only one thing about that can't be made up: the address at the other end of the connection. Behind
// a reverse proxy that's the proxy, so the visitor's own address has to come from a header, and
// anybody can put anything in a header. This used to take the first address in X-Forwarded-For. A
// proxy adds to the END of that list, so the first one is whatever the visitor wrote, and writing a
// new one on every request made the sign-in limit count nothing.
//
// People run this straight on a LAN, behind one proxy, behind Cloudflare and a proxy, and through a
// Cloudflare Tunnel, and most of them will never read about a setting. So with nothing set:
//
//   - Somebody connecting straight from the internet is whoever they're connecting from. Headers
//     mean nothing then.
//   - Behind a proxy, it's the LAST address in X-Forwarded-For, the one our own proxy added.
//   - If that one belongs to Cloudflare, they came through Cloudflare, which says who the visitor is
//     in CF-Connecting-IP and overwrites anything the visitor put there.
//   - If a request carries CF-Connecting-IP and we can't tell that it came from Cloudflare, it counts
//     as BOTH addresses. Either could be made up, but not both at once: a proxy reached directly adds
//     the real one, and Nginx Proxy Manager can be talked into adding a made-up one by a visitor
//     coming through Cloudflare (it believes X-Real-IP from there), where CF-Connecting-IP is real.
//
// Where that can't tell people apart, it puts them together. Strangers sharing a limit is a
// nuisance; a visitor choosing their own address is no limit at all.
//
// It can't cover a proxy that passes X-Forwarded-For through untouched, because that looks like one
// that adds to it. That's one reason guesses at a password are counted per account as well
// (loginGuard.js), and that count doesn't look at addresses.
//
// TRUSTED_PROXY_COUNT is for setups this gets wrong, and is then followed to the letter: how many
// proxies a visitor passes through, 0 for none. DEPLOYMENT.md has the table.
// ─────────────────────────────────────────────────────────────────────────────

const { classifyAddress, cleanAddress, isCloudflareAddress } = require('./ipAddress');

/** @returns {number | null} null means "work it out" */
function readTrustedProxyCount(raw = process.env.TRUSTED_PROXY_COUNT) {
	const text = String(raw ?? '').trim();
	if (!text) return null;
	if (/^\d{1,2}$/.test(text)) return Number(text);
	console.warn(`[config] TRUSTED_PROXY_COUNT should be a whole number, not "${text}". Working it out from each request instead.`);
	return null;
}

const TRUSTED_PROXY_COUNT = readTrustedProxyCount();

/**
 * The addresses to count a request against: nearly always one. See the top of this file for when
 * it's two.
 *
 * @returns {string[]}
 */
function clientAddresses(req, proxyCount = TRUSTED_PROXY_COUNT) {
	const peer = cleanAddress(req.socket?.remoteAddress) || 'unknown';
	const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((entry) => entry.trim()).filter(Boolean);

	if (proxyCount !== null) {
		// Each proxy adds the address it was reached from, so we're one past the end of the list.
		const chain = [...forwarded, peer];
		return [cleanAddress(chain[Math.max(0, chain.length - 1 - proxyCount)]) || peer];
	}

	const fromInternet = classifyAddress(peer) === 'public';
	if (fromInternet && !isCloudflareAddress(peer)) return [peer];
	const nearest = fromInternet ? peer : cleanAddress(forwarded[forwarded.length - 1]) || peer;
	const visitor = cleanAddress(req.headers['cf-connecting-ip']);
	if (!visitor || visitor === nearest) return [nearest];
	return isCloudflareAddress(nearest) ? [visitor] : [nearest, visitor];
}

module.exports = { clientAddresses, readTrustedProxyCount };
