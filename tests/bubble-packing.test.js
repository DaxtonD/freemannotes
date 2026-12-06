'use strict';

// Tests for BubbleView's circle packer (src/components/BubbleView/bubblePacking.ts).
//
// The reported bug: most of the cloud packed well, but towards the bottom the bubbles drifted
// further and further apart, one per row. Each bubble has a rank "floor" it may not be placed
// above (so important notes sit higher), and for the lowest-ranked ones that floor was measured
// against the cloud's growing bottom edge and landed past it, so every one of them had to go
// entirely below everything already placed. Measured before the fix on the clouds below: the
// bottom 15% of bubbles sat 45-155px from their nearest neighbour on average (minimum gap 8px),
// up to 505px, and only ~30% of the cloud was bubble.
//
// These pin the fix down with the same measurements, plus the thing the floors exist for: higher
// scores still mostly sit higher.
//
// Run individually:  node --test tests/bubble-packing.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { packBubbles } = require('../src/components/BubbleView/bubblePacking.ts');

const GAP = 8;
const DIAMETERS = [38, 52, 68, 88, 112, 140, 170, 204]; // BubbleView's size classes

function sizeClass(score) {
	if (score >= 13) return 7;
	if (score >= 11) return 6;
	if (score >= 9) return 5;
	if (score >= 7) return 4;
	if (score >= 5) return 3;
	if (score >= 3.25) return 2;
	if (score >= 1.5) return 1;
	return 0;
}

/** A cloud like the reported one: a few big, important notes and a long tail of small ones. */
function makeCloud(count, seed) {
	let state = seed;
	const random = () => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return state / 2147483648;
	};
	return Array.from({ length: count }, (_, index) => {
		const score = Math.pow(random(), 2.2) * 15;
		return { noteId: `note-${seed}-${index}`, score, r: DIAMETERS[sizeClass(score)] / 2 };
	});
}

function pack(count, width, seed) {
	const items = makeCloud(count, seed);
	const positions = packBubbles(items, width, GAP);
	return items.map((item) => ({ ...item, ...positions.get(item.noteId) }));
}

function nearestEdgeGap(bubble, all) {
	let best = Infinity;
	for (const other of all) {
		if (other === bubble) continue;
		best = Math.min(best, Math.hypot(bubble.cx - other.cx, bubble.cy - other.cy) - bubble.r - other.r);
	}
	return best;
}

const SCENARIOS = [
	{ count: 120, width: 760 },
	{ count: 120, width: 1100 },
	{ count: 200, width: 760 },
	{ count: 60, width: 380 }, // a phone
];
const SEEDS = [1, 2, 3];

describe('bubble packing', () => {
	for (const { count, width } of SCENARIOS) {
		for (const seed of SEEDS) {
			const label = `${count} bubbles, ${width}px wide, cloud ${seed}`;

			it(`${label}: nothing overlaps and everything is inside the width`, () => {
				const placed = pack(count, width, seed);
				assert.equal(placed.length, count);
				for (const bubble of placed) {
					assert.ok(Number.isFinite(bubble.cx) && Number.isFinite(bubble.cy), `${bubble.noteId} was placed`);
					assert.ok(bubble.cx - bubble.r >= 0 && bubble.cx + bubble.r <= width, `${bubble.noteId} is inside the width`);
				}
				for (let i = 0; i < placed.length; i++) {
					for (let j = i + 1; j < placed.length; j++) {
						const a = placed[i];
						const b = placed[j];
						assert.ok(
							Math.hypot(a.cx - b.cx, a.cy - b.cy) >= a.r + b.r + GAP - 0.01,
							`${a.noteId} and ${b.noteId} overlap`
						);
					}
				}
			});

			it(`${label}: the bottom of the cloud stays as tight as the rest`, () => {
				const placed = pack(count, width, seed);
				const byDepth = [...placed].sort((a, b) => a.cy - b.cy);
				const bottom = byDepth.slice(Math.floor(byDepth.length * 0.85));
				const gaps = bottom.map((bubble) => nearestEdgeGap(bubble, placed));
				const meanGap = gaps.reduce((sum, value) => sum + value, 0) / gaps.length;
				assert.ok(meanGap <= GAP * 3, `bottom bubbles average ${meanGap.toFixed(1)}px from their nearest neighbour`);
				const widest = Math.max(...placed.map((bubble) => nearestEdgeGap(bubble, placed)));
				assert.ok(widest <= GAP * 8, `a bubble sits ${widest.toFixed(1)}px from its nearest neighbour`);
			});

			it(`${label}: the cloud is dense, and higher scores still mostly sit higher`, () => {
				const placed = pack(count, width, seed);
				const height = Math.max(...placed.map((bubble) => bubble.cy + bubble.r));
				const area = placed.reduce((sum, bubble) => sum + Math.PI * bubble.r * bubble.r, 0);
				assert.ok(area / (width * height) >= 0.45, `only ${((area / (width * height)) * 100).toFixed(0)}% of the cloud is bubble`);

				let concordant = 0;
				let pairs = 0;
				for (let i = 0; i < placed.length; i++) {
					for (let j = i + 1; j < placed.length; j++) {
						const a = placed[i];
						const b = placed[j];
						if (Math.abs(a.score - b.score) < 2) continue;
						pairs += 1;
						if ((a.score > b.score) === (a.cy < b.cy)) concordant += 1;
					}
				}
				assert.ok(concordant / pairs >= 0.85, `only ${((concordant / pairs) * 100).toFixed(0)}% of clearly different scores are in order`);
			});
		}
	}
});
