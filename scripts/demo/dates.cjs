'use strict';

// Demo dates are written as "days ago", so the demo always looks recently used however long after
// it was written you fill it.

const DAY_MS = 86_400_000;
const START = Date.now();

/** Epoch ms for `days` ago. Anything a day or older is nudged to a waking hour. */
function daysAgo(days) {
	const exact = START - days * DAY_MS;
	if (days < 1) return exact;
	const at = new Date(exact);
	const spread = Math.abs(Math.sin(days * 12.9898)) * 13;
	at.setHours(8 + Math.floor(spread), Math.floor((spread % 1) * 60), 0, 0);
	return Math.min(at.getTime(), START);
}

/** ISO time for a reminder `days` from now, at `hour` if one is given. */
function reminderTime({ in: days, hour }) {
	const at = new Date(START + days * DAY_MS);
	if (hour !== undefined) at.setHours(hour, 0, 0, 0);
	return at.toISOString();
}

module.exports = { DAY_MS, START, daysAgo, reminderTime };
