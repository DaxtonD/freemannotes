'use strict';

// The headers every response carries, the report-only page policy, and the report endpoint's
// summaries, which must never log a full address.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
	baseSecurityHeaders, contentSecurityPolicy, inlineScriptHashes, readFramingOrigins, summarizeReport,
} = require('../server/securityHeaders');

test('every response: no sniffing, no full referrer, and only this app may frame it', () => {
	const headers = baseSecurityHeaders();
	assert.equal(headers['X-Content-Type-Options'], 'nosniff');
	assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
	assert.equal(headers['X-Frame-Options'], 'SAMEORIGIN');
	assert.equal(headers['Content-Security-Policy'], "frame-ancestors 'self'");
});

test('dashboards in ALLOW_FRAMING_FROM may frame it, and nothing else gets into the header', () => {
	const warnings = [];
	const origins = readFramingOrigins(
		'https://dash.example.com, http://192.168.1.20:7575 https://*.home.example.org/ '
		+ "https://evil.example.com;script-src * 'unsafe-inline' * javascript:alert(1)",
		(message) => warnings.push(message),
	);
	assert.deepEqual(origins, ['https://dash.example.com', 'http://192.168.1.20:7575', 'https://*.home.example.org']);
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], /ignoring/);
	const header = baseSecurityHeaders(origins)['Content-Security-Policy'];
	assert.equal(header, "frame-ancestors 'self' https://dash.example.com http://192.168.1.20:7575 https://*.home.example.org");
	assert.doesNotMatch(contentSecurityPolicy({ framingOrigins: origins }), /evil|unsafe-inline'? \*|javascript/);
});

test('the inline script in a page is allowed by its own hash, and scripts with src are left alone', () => {
	const inline = "\n\t\t\t(function () { var x = 1; })();\n\t\t";
	const html = `<html><head><script>${inline}</script><script type="module" src="/assets/index.js"></script></head></html>`;
	const expected = `'sha256-${crypto.createHash('sha256').update(inline, 'utf8').digest('base64')}'`;
	assert.deepEqual(inlineScriptHashes(html), [expected]);
	assert.ok(contentSecurityPolicy({ scriptHashes: [expected] }).includes(`script-src 'self' 'wasm-unsafe-eval' ${expected}`));
});

test('the page policy blocks plugins and other sites\' scripts, and reports to us', () => {
	const policy = contentSecurityPolicy();
	for (const piece of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", 'report-uri /api/csp-report']) {
		assert.ok(policy.includes(piece), piece);
	}
	assert.doesNotMatch(policy.split('; ').find((part) => part.startsWith('script-src')), /unsafe-inline|https:/);
});

test('a report is boiled down without share tokens, query strings or anything odd', () => {
	const oldStyle = { 'csp-report': {
		'document-uri': 'https://notes.example.com/share/SECRET-TOKEN-123?q=private',
		'effective-directive': 'script-src-elem',
		'blocked-uri': 'https://cdn.evil.example/x.js?session=abc',
	} };
	assert.deepEqual(summarizeReport(oldStyle), [{ directive: 'script-src-elem', what: 'https://cdn.evil.example', page: '/share' }]);

	const newStyle = [{ type: 'csp-violation', body: { documentURL: 'https://notes.example.com/', effectiveDirective: 'style-src-attr', blockedURL: 'inline' } }];
	assert.deepEqual(summarizeReport(newStyle), [{ directive: 'style-src-attr', what: 'inline', page: '/' }]);

	assert.deepEqual(summarizeReport({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'data:image/png;base64,AAAA' } }), [{ directive: 'img-src', what: 'data', page: '' }]);
	assert.deepEqual(summarizeReport('nonsense'), []);
	assert.deepEqual(summarizeReport(null), []);
	assert.equal(summarizeReport(Array(500).fill(newStyle[0])).length, 20, 'a flood of reports in one request is capped');
});
