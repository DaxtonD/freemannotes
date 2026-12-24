'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Reading IP addresses: what one is, and what kind it is.
//
// Used in both directions. outboundFetch.js asks whether an address a user typed is somebody's own
// network, and clientAddress.js works out who is talking to us.
// ─────────────────────────────────────────────────────────────────────────────

const net = require('node:net');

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

/**
 * One way of writing each address, or null when it isn't one. Takes what turns up in proxy headers:
 * `1.2.3.4:5678`, `[::1]:443`, and IPv4 written as IPv6 (`::ffff:1.2.3.4`), which is how Node reports
 * every IPv4 visitor when it listens on both.
 */
function cleanAddress(text) {
	let value = String(text || '').trim();
	const bracketed = value.match(/^\[([^\]]*)\](?::\d+)?$/);
	if (bracketed) value = bracketed[1];
	else if (/^[\d.]+:\d+$/.test(value)) value = value.slice(0, value.indexOf(':'));
	const v4 = parseIpv4(value);
	if (v4) return v4.join('.');
	const v6 = parseIpv6(value);
	if (!v6) return null;
	const isMapped = v6.slice(0, 10).every((byte) => byte === 0) && v6[10] === 0xff && v6[11] === 0xff;
	return isMapped ? v6.slice(12).join('.') : formatIpv6(v6, 8);
}

/** The first `groups` groups of an IPv6 address, written out in full. */
function formatIpv6(bytes, groups) {
	return Array.from({ length: groups }, (_, i) => ((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16)).join(':');
}

/**
 * What to count an address as. One IPv6 connection comes with at least a /64, which is more
 * addresses than anybody could count, so the whole /64 is one visitor.
 */
function networkOf(address) {
	const v6 = parseIpv6(address);
	return v6 ? `${formatIpv6(v6, 4)}::/64` : String(address);
}

// https://www.cloudflare.com/ips/, checked 2026-12-23. They change it very rarely. One that's
// missing here only means those visitors share a limit (see clientAddress.js), never the reverse.
const CLOUDFLARE_RANGES = [
	'173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
	'108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
	'162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
	'2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
	'2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflare = new net.BlockList();
for (const range of CLOUDFLARE_RANGES) {
	const [network, prefix] = range.split('/');
	cloudflare.addSubnet(network, Number(prefix), net.isIPv6(network) ? 'ipv6' : 'ipv4');
}

function isCloudflareAddress(address) {
	const family = net.isIP(String(address || ''));
	return family !== 0 && cloudflare.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

module.exports = { classifyAddress, cleanAddress, isCloudflareAddress, networkOf };
