'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Headers that tell the browser what this app will and won't do, so a mistake somewhere else can't
// be turned against the people using it.
//
// Sent on everything:
//   X-Content-Type-Options   never guess a file's type: a "picture" that's really a page stays a picture
//   Referrer-Policy          other sites learn which server a link came from, never the page (a
//                            /share/<token> address stays here)
//   frame-ancestors + X-Frame-Options
//                            only this app may show its pages in a frame. Otherwise another site could
//                            show it invisibly over its own and steer a click onto "Delete workspace".
//                            ALLOW_FRAMING_FROM lists dashboards that may (Homarr, Home Assistant...).
//
// Sent on the page itself, as report-only for now: the full Content-Security-Policy. Browsers report
// what it would have blocked to /api/csp-report, which logs each kind once, and block nothing. Once
// the log stays quiet on real use it can be enforced, and then any cross-site scripting that turns
// up later has nowhere to load its code from.
//
// HSTS isn't here on purpose: it belongs at the HTTPS proxy, which knows whether HTTPS is really
// there. Sent from here behind a proxy that later goes away, it locks people out.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('node:crypto');
const fs = require('node:fs');

// An origin someone could mean: scheme, host (optionally *.domain), optional port. Nothing that could
// end a header or a directive.
const ORIGIN = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;

/**
 * ALLOW_FRAMING_FROM, as origins that are safe to put in the header. Anything else is reported and
 * left out, never passed through.
 */
function readFramingOrigins(raw = process.env.ALLOW_FRAMING_FROM, warn = (message) => console.warn(message)) {
	const tokens = String(raw || '').split(/[\s,]+/).map((token) => token.trim().replace(/\/+$/, '')).filter(Boolean);
	const good = tokens.filter((token) => ORIGIN.test(token));
	const bad = tokens.filter((token) => !ORIGIN.test(token));
	if (bad.length > 0) {
		warn(`[security] ALLOW_FRAMING_FROM: ignoring ${bad.map((token) => JSON.stringify(token)).join(', ')}. Each entry must look like https://dashboard.example.com`);
	}
	return good;
}

/** Headers for every response. */
function baseSecurityHeaders(framingOrigins = []) {
	return {
		'X-Content-Type-Options': 'nosniff',
		'Referrer-Policy': 'strict-origin-when-cross-origin',
		// Old browsers only know this one, and it can't name other sites. Browsers that know
		// frame-ancestors use it instead, so dashboards in ALLOW_FRAMING_FROM still work there.
		'X-Frame-Options': 'SAMEORIGIN',
		'Content-Security-Policy': `frame-ancestors ${["'self'", ...framingOrigins].join(' ')}`,
	};
}

/** `'sha256-…'` for each inline script in a page we serve: the one in index.html locks the viewport. */
function inlineScriptHashes(html) {
	const hashes = [];
	const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
	let match;
	while ((match = pattern.exec(html)) !== null) {
		if (/\bsrc\s*=/i.test(match[1])) continue;
		hashes.push(`'sha256-${crypto.createHash('sha256').update(match[2], 'utf8').digest('base64')}'`);
	}
	return hashes;
}

/** The policy the app should be able to live under. Report-only until the log says it does. */
function contentSecurityPolicy({ scriptHashes = [], framingOrigins = [] } = {}) {
	return [
		"default-src 'self'",
		// wasm: PDF.js decodes some images with WebAssembly.
		`script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.join(' ')}`.trim(),
		// React and the animation library set style attributes as they go.
		"style-src 'self' 'unsafe-inline'",
		// Link previews show the site's own picture.
		"img-src 'self' data: blob: https:",
		"font-src 'self' data:",
		"connect-src 'self' ws: wss: data: blob:",
		"media-src 'self' data: blob:",
		"worker-src 'self' blob:",
		"frame-src 'self' blob:",
		"manifest-src 'self'",
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'self'",
		`frame-ancestors ${["'self'", ...framingOrigins].join(' ')}`,
		'report-uri /api/csp-report',
	].join('; ');
}

/** The report-only policy for a page on disk, remade only when the file changes. */
function createPagePolicy(framingOrigins = []) {
	const byPath = new Map();
	return (filePath) => {
		let mtimeMs = 0;
		try {
			mtimeMs = fs.statSync(filePath).mtimeMs;
		} catch {
			return contentSecurityPolicy({ framingOrigins });
		}
		const hit = byPath.get(filePath);
		if (hit && hit.mtimeMs === mtimeMs) return hit.policy;
		let html = '';
		try {
			html = fs.readFileSync(filePath, 'utf8');
		} catch {
			// Served anyway; without the hash the inline script just gets reported.
		}
		const policy = contentSecurityPolicy({ scriptHashes: inlineScriptHashes(html), framingOrigins });
		byPath.set(filePath, { mtimeMs, policy });
		return policy;
	};
}

/**
 * One report, boiled down to what's worth a log line: which rule, what kind of thing it would have
 * blocked (an origin, or "inline"/"eval"/"data"...) and the first part of the page's path. Never a
 * full address: those can hold share tokens and search terms.
 */
function summarizeReport(body) {
	const entries = Array.isArray(body) ? body.map((entry) => entry && entry.body) : [body && body['csp-report']];
	return entries.filter((entry) => entry && typeof entry === 'object').slice(0, 20).map((entry) => {
		const directive = String(entry.effectiveDirective || entry['effective-directive'] || entry['violated-directive'] || '').split(' ')[0].slice(0, 40);
		const blocked = String(entry.blockedURL || entry['blocked-uri'] || '');
		let what = blocked.slice(0, 20);
		try {
			const url = new URL(blocked);
			what = url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'ws:' || url.protocol === 'wss:' ? url.origin : url.protocol.replace(':', '');
		} catch {
			// Already a keyword such as "inline" or "eval".
		}
		let page = '';
		try {
			page = `/${new URL(String(entry.documentURL || entry['document-uri'] || '')).pathname.split('/')[1] || ''}`;
		} catch {
			// No page given.
		}
		return { directive, what: what.replace(/[^\w:/.*-]/g, ''), page: page.replace(/[^\w/-]/g, '') };
	}).filter((report) => report.directive);
}

module.exports = { baseSecurityHeaders, contentSecurityPolicy, createPagePolicy, inlineScriptHashes, readFramingOrigins, summarizeReport };
