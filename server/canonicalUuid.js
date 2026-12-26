'use strict';

/**
 * A UUID in its one standard spelling (lowercase, hyphenated), or null if it isn't one at all.
 *
 * Prisma takes a UUID column's value in any spelling (no hyphens, capitals, braces, `urn:uuid:`) and
 * finds the same row. So any check that compares ids as strings, or keys a cache or a lookup on
 * them, has to agree on one spelling first, or a differently spelled id sails past it while still
 * matching the database. This accepts at least every spelling Prisma does.
 */
function canonicalUuid(value) {
	let text = String(value ?? '').trim().toLowerCase();
	if (text.startsWith('urn:uuid:')) text = text.slice('urn:uuid:'.length);
	if (text.startsWith('{') && text.endsWith('}')) text = text.slice(1, -1);
	const hex = text.replace(/-/g, '');
	if (!/^[0-9a-f]{32}$/.test(hex)) return null;
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

module.exports = { canonicalUuid };
