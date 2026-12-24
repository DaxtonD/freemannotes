'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// rateLimit.js — Lightweight in-memory rate limiting.
//
// Counts what happened under each key in the last `windowMs`, and says no after `max`. Kept in
// memory, so a restart starts again from nothing, and several copies of the server would each keep
// their own count (Redis would fix that, if it ever matters).
//
//   - Being turned away doesn't count. Otherwise somebody who keeps trying would keep the limit shut
//     for everybody who shares it, for as long as they liked.
//   - It never holds more than `maxKeys` keys. Keys come from strangers, so without that a flood of
//     made-up ones would fill the memory.
// ─────────────────────────────────────────────────────────────────────────────

const { clientAddresses } = require('./clientAddress');
const { networkOf } = require('./ipAddress');

function createRateLimiter({ windowMs, max, maxKeys = 20_000, now = Date.now }) {
	/** @type {Map<string, number[]>} key -> when, oldest first. Least recently used key first. */
	const hits = new Map();
	let nextSweepAt = 0;

	function recent(key, t) {
		const times = hits.get(key) || [];
		while (times.length > 0 && times[0] <= t - windowMs) times.shift();
		return times;
	}

	// Every so often, not on every call: with a lot of keys that was the slowest part.
	function sweep(t) {
		if (t < nextSweepAt) return;
		nextSweepAt = t + windowMs / 4;
		for (const key of [...hits.keys()]) if (recent(key, t).length === 0) hits.delete(key);
	}

	/**
	 * Count one against every key, or against none of them if any has had enough.
	 *
	 * @param {string | string[]} keyOrKeys
	 * @returns {{ ok: true, undo: () => void } | { ok: false, retryAfterMs: number }}
	 */
	function take(keyOrKeys) {
		const keys = [...new Set([].concat(keyOrKeys))];
		const t = now();
		sweep(t);
		const waits = keys.map((key) => recent(key, t)).filter((times) => times.length >= max).map((times) => times[0] + windowMs - t);
		if (waits.length > 0) return { ok: false, retryAfterMs: Math.max(...waits) };
		for (const key of keys) {
			const times = recent(key, t);
			times.push(t);
			hits.delete(key);
			hits.set(key, times);
		}
		while (hits.size > maxKeys) hits.delete(hits.keys().next().value);
		return {
			ok: true,
			undo() {
				for (const key of keys) {
					const times = hits.get(key);
					const at = times ? times.lastIndexOf(t) : -1;
					if (at >= 0) times.splice(at, 1);
				}
			},
		};
	}

	return {
		take,
		allow: (keyOrKeys) => take(keyOrKeys).ok,
		/** Count one against wherever this request came from. */
		takeRequest: (req) => take(clientAddresses(req).map(networkOf)),
		allowRequest: (req) => take(clientAddresses(req).map(networkOf)).ok,
		/** Start again for every key `matches` says yes to. */
		forget(matches) {
			for (const key of [...hits.keys()]) if (matches(key)) hits.delete(key);
		},
		get size() { return hits.size; },
	};
}

module.exports = { createRateLimiter };
