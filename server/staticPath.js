'use strict';

const path = require('path');

/**
 * The file under `rootDir` a request path names, or null when it names nothing inside it.
 *
 * "Inside" means rootDir itself or below it: a plain startsWith(rootDir) also let a path climb out
 * into a sibling whose name merely begins the same way (`/..%2fdist-old/x` from `dist`). Only build
 * output lives next to dist/ today, but the check should mean what it says. A malformed %-escape
 * names nothing, rather than throwing.
 *
 * @param {string} rootDir absolute
 * @param {string} urlPathname
 * @returns {string | null}
 */
function resolveStaticPath(rootDir, urlPathname) {
	let pathname;
	try {
		pathname = decodeURIComponent(String(urlPathname || '').split('?')[0]);
	} catch {
		return null;
	}
	if (pathname.includes('\0')) return null;
	const resolved = path.resolve(rootDir, `.${pathname}`);
	if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) return null;
	return resolved;
}

module.exports = { resolveStaticPath };
