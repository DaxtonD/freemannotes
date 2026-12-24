'use strict';

// Every request the server makes to an address a USER typed goes through here: link
// previews (noteLinkPreview.js) and "add image from URL" (noteMediaRouter.js import-url).
//
// Why this exists: both used to hand the address straight to fetch(). The server sits
// inside somebody's home network (an Unraid box, a NAS, a Pi), so "fetch this for me"
// let any account holder read pages off the router, the NAS admin, other containers and
// anything else that trusts local traffic, then read the results back out of the note.
// Reported 2026-12-22 by Ugur Celik (ucsurf); see CONTRIBUTING "Fetching an Address a
// User Gave You".
//
// The rules, all of them load-bearing:
//   - Look the name up ONCE, refuse it if ANY of its addresses is private or local, then
//     connect to exactly those addresses. Checking a name and letting the HTTP client
//     look it up again is a DNS-rebinding hole: the second answer can be 127.0.0.1.
//   - Redirects are followed by hand, and every hop goes through the same check. A public
//     page that answers 302 to http://192.168.1.1/ is the classic way round a check that
//     only looks at the first address.
//   - One deadline covers the whole thing (DNS, every hop, the body). A per-socket idle
//     timeout doesn't: a server dripping a byte a second never goes idle.
//   - Bodies are capped AFTER decompression, so a small gzip bomb can't balloon.
//   - Anything blocked, unresolvable or unreachable fails with the same message, so the
//     error text can't be used to map which internal names and ports exist.

const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const zlib = require('node:zlib');

// Browsers allow 20. Real link chains are http -> https -> www -> /en/, so 5 is plenty.
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const UNREACHABLE_MESSAGE = "Couldn't reach that address";

class OutboundFetchError extends Error {
	constructor(message, code, detail) {
		super(message);
		this.name = 'OutboundFetchError';
		this.code = code;
		// The real reason, for the server log only. Never send this back to the user: for a
		// blocked address it names what the address resolved to.
		this.detail = detail || message;
	}
}

function parseIpv4(text) {
	const value = String(text || '');
	if (!net.isIPv4(value)) return null;
	return value.split('.').map((part) => Number.parseInt(part, 10));
}

// 16 bytes, or null. Handles "::" and a dotted IPv4 tail (::ffff:127.0.0.1).
function parseIpv6(text) {
	let value = String(text || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
	if (!net.isIPv6(value)) return null;
	const lastColon = value.lastIndexOf(':');
	const tail = value.slice(lastColon + 1);
	if (tail.includes('.')) {
		const v4 = parseIpv4(tail);
		if (!v4) return null;
		value = `${value.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
	}
	const halves = value.split('::');
	if (halves.length > 2) return null;
	const head = halves[0] ? halves[0].split(':') : [];
	let groups = head;
	if (halves.length === 2) {
		const rest = halves[1] ? halves[1].split(':') : [];
		const fill = 8 - head.length - rest.length;
		if (fill < 0) return null;
		groups = [...head, ...new Array(fill).fill('0'), ...rest];
	}
	if (groups.length !== 8) return null;
	const bytes = new Array(16);
	for (let i = 0; i < 8; i += 1) {
		const group = Number.parseInt(groups[i], 16);
		if (!Number.isFinite(group) || group < 0 || group > 0xffff) return null;
		bytes[i * 2] = group >> 8;
		bytes[i * 2 + 1] = group & 0xff;
	}
	return bytes;
}

// 'local': never fetched. The machine itself, link-local (which is where cloud metadata
//   lives, 169.254.169.254), multicast, and ranges that are never real destinations.
// 'private': someone's LAN, a VPN like Tailscale (100.64/10), a Docker network. Fetched
//   only when the operator sets ALLOW_PRIVATE_NETWORK_FETCH=true.
// 'public': everything else.
function classifyIpv4(octets) {
	const [a, b, c] = octets;
	if (a === 0 || a === 127) return 'local';
	if (a === 169 && b === 254) return 'local';
	if (a >= 224) return 'local';
	if (a === 192 && b === 0 && (c === 0 || c === 2)) return 'local';
	if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return 'local';
	if (a === 10) return 'private';
	if (a === 172 && b >= 16 && b <= 31) return 'private';
	if (a === 192 && b === 168) return 'private';
	if (a === 100 && b >= 64 && b <= 127) return 'private';
	if (a === 198 && (b === 18 || b === 19)) return 'private';
	return 'public';
}

function classifyIpv6(bytes) {
	const allZeroBefore = (end) => bytes.slice(0, end).every((byte) => byte === 0);
	const embeddedV4 = (start) => classifyIpv4(bytes.slice(start, start + 4));
	if (allZeroBefore(16)) return 'local'; // ::
	if (allZeroBefore(15) && bytes[15] === 1) return 'local'; // ::1
	// ::ffff:a.b.c.d (mapped) and the old ::a.b.c.d (compatible) are IPv4 in disguise.
	if (allZeroBefore(10) && bytes[10] === 0xff && bytes[11] === 0xff) return embeddedV4(12);
	if (allZeroBefore(12)) return embeddedV4(12);
	// NAT64 64:ff9b::a.b.c.d reaches the IPv4 address inside it; 64:ff9b:1::/48 is local-use.
	if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
		if (bytes.slice(4, 12).every((byte) => byte === 0)) return embeddedV4(12);
		if (bytes[4] === 0x00 && bytes[5] === 0x01) return 'private';
	}
	// 6to4 2002:AABB:CCDD:: carries the IPv4 address AA.BB.CC.DD.
	if (bytes[0] === 0x20 && bytes[1] === 0x02) return embeddedV4(2);
	// Teredo (2001:0::/32) hides an obfuscated IPv4 address; nobody needs a preview through it.
	if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) return 'local';
	if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return 'local'; // documentation
	if (bytes[0] === 0xff) return 'local'; // multicast
	if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return 'local'; // fe80::/10 link-local
	if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return 'private'; // fec0::/10 old site-local
	if ((bytes[0] & 0xfe) === 0xfc) return 'private'; // fc00::/7 unique local
	return 'public';
}

// 'public' | 'private' | 'local'. Anything that doesn't parse is 'local', i.e. refused.
function classifyAddress(address) {
	const v4 = parseIpv4(String(address || '').trim());
	if (v4) return classifyIpv4(v4);
	const v6 = parseIpv6(address);
	if (v6) return classifyIpv6(v6);
	return 'local';
}

function allowPrivateNetworkFromEnv() {
	return /^(1|true|yes)$/i.test(String(process.env.ALLOW_PRIVATE_NETWORK_FETCH || '').trim());
}

function isAddressAllowed(address, { allowPrivateNetwork = allowPrivateNetworkFromEnv() } = {}) {
	const kind = classifyAddress(address);
	return kind === 'public' || (kind === 'private' && allowPrivateNetwork);
}

function unreachable(detail) {
	return new OutboundFetchError(UNREACHABLE_MESSAGE, 'UNREACHABLE', detail);
}

function timedOut() {
	return new OutboundFetchError('The request took too long', 'TIMEOUT');
}

function untilDeadline(promise, deadline) {
	const remaining = deadline - Date.now();
	if (remaining <= 0) return Promise.reject(timedOut());
	let timer = null;
	return Promise.race([
		promise,
		new Promise((_resolve, reject) => {
			timer = setTimeout(() => reject(timedOut()), remaining);
		}),
	]).finally(() => clearTimeout(timer));
}

function parseUserUrl(input, base) {
	let url;
	try {
		url = base ? new URL(String(input || ''), base) : new URL(String(input || ''));
	} catch {
		throw new OutboundFetchError('That is not a web address', 'INVALID_URL');
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		throw new OutboundFetchError('Only http and https addresses can be fetched', 'INVALID_URL');
	}
	// http://user:pass@host/ has no business arriving from a note, and some parsers disagree
	// about which part is the host.
	if (url.username || url.password) throw unreachable(`credentials in ${url.host}`);
	url.hash = '';
	return url;
}

// The addresses to connect to, every one of them already checked.
async function resolveTarget(url, { lookup, allowed }) {
	const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
	if (!host) throw unreachable('empty host');
	if (net.isIP(host)) {
		if (!allowed(host)) throw unreachable(`blocked address ${host}`);
		return [{ address: host, family: net.isIP(host) }];
	}
	// RFC 6761: these always mean this machine, whatever DNS says.
	if (host === 'localhost' || host.endsWith('.localhost')) throw unreachable(`blocked name ${host}`);
	let records;
	try {
		records = await lookup(host);
	} catch (error) {
		throw unreachable(`lookup failed for ${host}: ${error && error.code ? error.code : error}`);
	}
	if (!Array.isArray(records) || records.length === 0) throw unreachable(`no addresses for ${host}`);
	const blocked = records.find((record) => !allowed(record.address));
	if (blocked) throw unreachable(`${host} resolves to blocked address ${blocked.address}`);
	return records.map((record) => ({ address: record.address, family: record.family === 6 ? 6 : 4 }));
}

// Hands the HTTP client the addresses we checked instead of letting it ask DNS again.
// Node 20 calls lookup with { all: true } (happy eyeballs) and expects an array back;
// older paths expect (address, family). Both are answered from the same checked list.
function pinnedLookup(records) {
	return (_hostname, options, callback) => {
		const opts = typeof options === 'object' && options ? options : {};
		const wantFamily = opts.family === 4 || opts.family === 6 ? opts.family : 0;
		const usable = wantFamily ? records.filter((record) => record.family === wantFamily) : records;
		if (usable.length === 0) {
			callback(Object.assign(new Error('No checked address for this family'), { code: 'ENOTFOUND' }));
			return;
		}
		if (opts.all) callback(null, usable.map((record) => ({ address: record.address, family: record.family })));
		else callback(null, usable[0].address, usable[0].family);
	};
}

function decoderFor(encoding) {
	const value = String(encoding || '').trim().toLowerCase();
	if (!value || value === 'identity') return null;
	if (value === 'gzip' || value === 'x-gzip') return zlib.createGunzip();
	if (value === 'deflate') return zlib.createInflate();
	if (value === 'br') return zlib.createBrotliDecompress();
	return undefined;
}

function requestOnce(url, records, options) {
	return new Promise((resolve, reject) => {
		const remaining = options.deadline - Date.now();
		if (remaining <= 0) {
			reject(timedOut());
			return;
		}
		let settled = false;
		let timer = null;
		let req = null;
		const finish = (callback, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			callback(value);
		};
		const client = url.protocol === 'https:' ? https : http;
		req = client.request(url, {
			method: 'GET',
			headers: options.headers,
			lookup: pinnedLookup(records),
			// No shared keep-alive pool: a pooled socket is a connection somebody else's
			// check approved, and these requests are rare enough not to need one.
			agent: false,
		}, (res) => {
			const status = res.statusCode || 0;
			if (REDIRECT_STATUSES.has(status) && res.headers.location) {
				res.resume();
				finish(resolve, { redirectTo: String(res.headers.location) });
				return;
			}
			if (status < 200 || status >= 300) {
				res.resume();
				finish(reject, new OutboundFetchError(`The site answered ${status}`, 'HTTP_STATUS'));
				return;
			}
			const contentType = String(res.headers['content-type'] || '').toLowerCase();
			if (options.expectContentType && !options.expectContentType(contentType)) {
				res.destroy();
				finish(reject, new OutboundFetchError(options.unexpectedContentTypeMessage || 'Unexpected content type', 'CONTENT_TYPE'));
				return;
			}
			const declaredLength = Number(res.headers['content-length'] || '0');
			if (options.overflow === 'error' && Number.isFinite(declaredLength) && declaredLength > options.maxBytes) {
				res.destroy();
				finish(reject, new OutboundFetchError(options.tooLargeMessage || 'The response was too large', 'TOO_LARGE'));
				return;
			}
			const decoder = decoderFor(res.headers['content-encoding']);
			if (decoder === undefined) {
				res.destroy();
				finish(reject, new OutboundFetchError('The site sent an encoding I can\u2019t read', 'ENCODING'));
				return;
			}
			const stream = decoder ? res.pipe(decoder) : res;
			const chunks = [];
			let total = 0;
			stream.on('data', (chunk) => {
				if (settled) return;
				const room = options.maxBytes - total;
				if (chunk.length <= room) {
					chunks.push(chunk);
					total += chunk.length;
					return;
				}
				if (options.overflow === 'truncate') {
					if (room > 0) chunks.push(chunk.subarray(0, room));
					total += Math.max(room, 0);
					finish(resolve, { status, contentType, body: Buffer.concat(chunks), truncated: true });
				} else {
					finish(reject, new OutboundFetchError(options.tooLargeMessage || 'The response was too large', 'TOO_LARGE'));
				}
				res.destroy();
				if (decoder) decoder.destroy();
			});
			stream.on('end', () => finish(resolve, { status, contentType, body: Buffer.concat(chunks), truncated: false }));
			stream.on('error', (error) => finish(reject, unreachable(`read failed: ${error && error.message}`)));
			res.on('error', (error) => finish(reject, unreachable(`read failed: ${error && error.message}`)));
		});
		timer = setTimeout(() => {
			finish(reject, timedOut());
			req.destroy();
		}, remaining);
		req.on('error', (error) => finish(reject, unreachable(`connect failed: ${error && error.code ? error.code : error && error.message}`)));
		req.end();
	});
}

function defaultLookup(host) {
	return dns.promises.lookup(host, { all: true, verbatim: true });
}

/**
 * GET an address a user supplied, refusing private and local destinations at every hop.
 *
 * @param {string} rawUrl absolute http(s) URL
 * @param {object} options
 * @param {number} options.timeoutMs whole-request deadline: DNS, every redirect, the body
 * @param {number} options.maxBytes body cap, counted after decompression
 * @param {'error'|'truncate'} [options.overflow] 'truncate' keeps the first maxBytes (fine
 *   for HTML, where the tags we want are at the top); 'error' refuses the response
 * @param {(contentType: string) => boolean} [options.expectContentType] checked before the
 *   body is read, so a 1 GB video never gets downloaded just to be refused
 * @param {string} [options.unexpectedContentTypeMessage]
 * @param {string} [options.tooLargeMessage]
 * @param {object} [options.headers]
 * @param {boolean} [options.allowPrivateNetwork] defaults to ALLOW_PRIVATE_NETWORK_FETCH
 * @param {(host: string) => Promise<{address: string, family: number}[]>} [options.lookup]
 *   test seam: a fake DNS
 * @param {(address: string) => boolean} [options.isAddressAllowed] test seam: lets a test
 *   treat its 127.0.0.1 server as "public". Production callers never pass this.
 * @returns {Promise<{url: string, status: number, contentType: string, body: Buffer, truncated: boolean}>}
 */
async function fetchUserUrl(rawUrl, options = {}) {
	const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 8000;
	const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : 2 * 1024 * 1024;
	const deadline = Date.now() + timeoutMs;
	const allowPrivateNetwork = typeof options.allowPrivateNetwork === 'boolean'
		? options.allowPrivateNetwork
		: allowPrivateNetworkFromEnv();
	const allowed = typeof options.isAddressAllowed === 'function'
		? options.isAddressAllowed
		: (address) => isAddressAllowed(address, { allowPrivateNetwork });
	const lookup = typeof options.lookup === 'function' ? options.lookup : defaultLookup;
	const headers = {
		'accept-encoding': 'gzip, deflate, br',
		...(options.headers || {}),
	};
	const requestOptions = {
		deadline,
		headers,
		maxBytes,
		overflow: options.overflow === 'truncate' ? 'truncate' : 'error',
		expectContentType: options.expectContentType,
		unexpectedContentTypeMessage: options.unexpectedContentTypeMessage,
		tooLargeMessage: options.tooLargeMessage,
	};

	let url = parseUserUrl(rawUrl);
	for (let hop = 0; ; hop += 1) {
		const records = await untilDeadline(resolveTarget(url, { lookup, allowed }), deadline);
		const result = await requestOnce(url, records, requestOptions);
		if (!result.redirectTo) {
			return { url: url.toString(), ...result };
		}
		if (hop >= MAX_REDIRECTS) throw new OutboundFetchError('Too many redirects', 'TOO_MANY_REDIRECTS');
		url = parseUserUrl(result.redirectTo, url);
	}
}

module.exports = {
	MAX_REDIRECTS,
	OutboundFetchError,
	UNREACHABLE_MESSAGE,
	allowPrivateNetworkFromEnv,
	classifyAddress,
	fetchUserUrl,
	isAddressAllowed,
};
