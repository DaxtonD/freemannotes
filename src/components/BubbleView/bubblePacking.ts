// Bubble view's circle packer and the seeded hash it (and BubbleView) use, in their own module so
// the packer can be measured by a unit test without a browser.

// ── Seeded deterministic hash (no crypto) ─────────────────────────────────
// These helpers produce a stable float in [0, 1) for any string key.
// Using a deterministic seed (noteId + suffix) means layout values such as
// rotation, float timing, and vertical stagger remain constant across re-renders
// and across devices, so the bubble cloud looks the same to every user.

export function hashCode(str: string): number {
	let hash = 0;
	for (let i = 0; i < str.length; i++) {
		hash = (Math.imul(31, hash) + str.charCodeAt(i)) | 0;
	}
	return hash;
}

export function seededRandom(seed: string): number {
	const h = Math.abs(hashCode(seed));
	return (h % 1000) / 1000;
}

/**
 * Greedy circle packing using an Archimedean spiral search and a spatial hash
 * grid for O(1) collision lookups.
 *
 * For each bubble (sorted largest-first so large circles claim space early):
 *  1. Pick a seeded-random start position inside a score-weighted vertical band.
 *  2. Walk an Archimedean spiral from that start, checking each candidate.
 *  3. Place the bubble at the first collision-free, in-bounds position.
 *
 * Complexity: O(N × S × G) — N bubbles, S ≤ 500 spiral steps per bubble,
 * G ≈ constant neighbors per grid cell.  Handles 500+ bubbles in < 5 ms.
 *
 * @param inputs        Items with noteId and radius (visual radius, without gap).
 * @param containerWidth Available pixel width.
 * @param gap           Minimum gap between bubble edges in pixels.
 * @returns Map of noteId → centre position { cx, cy }.
 */
/** Bubble area / cloud area a greedy spiral packer reaches on a real cloud (measured, see the test). */
export const PACKING_DENSITY_ESTIMATE = 0.5;
/** How far down the cloud the lowest-ranked bubble's floor may reach (see topFloor). */
export const FLOOR_REACH = 0.85;

export function packBubbles(
	inputs: readonly { noteId: string; r: number; score: number }[],
	containerWidth: number,
	gap: number,
): Map<string, { cx: number; cy: number }> {
	const result = new Map<string, { cx: number; cy: number }>();
	if (inputs.length === 0 || containerWidth <= 0) return result;

	// Sort by SCORE first (not radius) — this order decides who gets first pick
	// of the topmost placement band below, i.e. which bubbles read as "most
	// important." r is only a tiebreaker for equal scores, still placing the
	// visually bigger one first for packing efficiency.
	//
	// This used to sort by r (radius) first, on the reasoning that "big circles
	// claim centre space, small ones fill gaps" — true for packing efficiency,
	// but r isn't a pure function of score: resolveBubbleTitleLayout grows a
	// bubble up to 14% to fit its title, and how much growth that is depends on
	// getBubbleTitleFontSize/getBubbleTitleClamp's font-size/line-clamp
	// breakpoints, which are fixed absolute pixel thresholds, NOT proportional
	// to the current zoom scale. So two notes at nearly the same score/size can
	// cross those breakpoints at different zoom levels and end up with their
	// grown radii in a different relative order than their scores — sorting by
	// r first let that reorder who got placed (and therefore who visually sat
	// "on top") as you moved the zoom slider, even though nothing about either
	// note's actual importance had changed.
	const sorted = [...inputs].sort((a, b) => (b.score - a.score) || (b.r - a.r));
	const maxR = sorted[0]?.r ?? 0;
	const minR = sorted[sorted.length - 1]?.r ?? maxR;

	// Spatial hash grid: cell size = smallest bubble radius × 1.5 so each query
	// covers at most 9 cells and finds all potential colliders.
	const CELL = Math.max(24, (sorted[sorted.length - 1]?.r ?? 24) * 1.5);
	const grid = new Map<number, string[]>();
	const placed = new Map<string, { cx: number; cy: number; r: number }>();
	let cloudMaxY = 0; // bottom edge of the tallest placed bubble

	// How deep the finished cloud should come out: every bubble's area (with its share of the gap)
	// spread across the width at a density a greedy packer actually reaches. The rank floors below
	// are measured against THIS, not just against how deep the cloud has got so far. Measured
	// against the growing bottom edge alone, the lowest-ranked bubbles' floors landed at or past
	// that edge (floor = cloudMaxY + r), so each had to go entirely below everything already placed,
	// pushed the edge down, and made the next one do the same: the long, sparse trail of single
	// bubbles at the bottom of the cloud. tests/bubble-packing.test.js measures it.
	const estimatedDepth = sorted.reduce((sum, item) => sum + Math.PI * (item.r + gap / 2) ** 2, 0)
		/ (containerWidth * PACKING_DENSITY_ESTIMATE);

	// Integer grid key — offset to handle potential negative x cells near left edge.
	const gk = (gx: number, gy: number): number => (gx + 512) * 8192 + gy;

	const register = (id: string, cx: number, cy: number, r: number): void => {
		const x0 = Math.floor((cx - r) / CELL);
		const x1 = Math.floor((cx + r) / CELL);
		const y0 = Math.floor((cy - r) / CELL);
		const y1 = Math.floor((cy + r) / CELL);
		for (let gx = x0; gx <= x1; gx++) {
			for (let gy = y0; gy <= y1; gy++) {
				const key = gk(gx, gy);
				const bucket = grid.get(key);
				if (bucket) bucket.push(id);
				else grid.set(key, [id]);
			}
		}
		placed.set(id, { cx, cy, r });
		result.set(id, { cx, cy });
		cloudMaxY = Math.max(cloudMaxY, cy + r);
	};

	const fits = (cx: number, cy: number, r: number): boolean => {
		// Keep within container horizontally; no top bound (cloud grows down).
		if (cx - r < 2 || cx + r > containerWidth - 2 || cy - r < 2) return false;
		const margin = r + gap;
		const x0 = Math.floor((cx - margin) / CELL);
		const x1 = Math.floor((cx + margin) / CELL);
		const y0 = Math.floor((cy - margin) / CELL);
		const y1 = Math.floor((cy + margin) / CELL);
		for (let gx = x0; gx <= x1; gx++) {
			for (let gy = y0; gy <= y1; gy++) {
				const bucket = grid.get(gk(gx, gy));
				if (!bucket) continue;
				for (const id of bucket) {
					const o = placed.get(id)!;
					const dx = cx - o.cx;
					const dy = cy - o.cy;
					const minD = r + o.r + gap;
					if (dx * dx + dy * dy < minD * minD) return false;
				}
			}
		}
		return true;
	};

	for (const [index, { noteId, r }] of sorted.entries()) {
		const sizeBias = maxR > minR ? 1 - ((r - minR) / (maxR - minR)) : 0;
		const orderBias = sorted.length > 1 ? index / (sorted.length - 1) : 0;
		const depthReference = Math.min(
			Math.max(cloudMaxY, maxR * 1.35),
			Math.max(estimatedDepth, maxR * 1.35),
		);
		// Rank (orderBias) now dominates and ramps early — pow(orderBias, 0.7) is
		// front-loaded, so a bubble doesn't need to be near the very bottom of
		// the ranking before its floor drops meaningfully; it only needs to be
		// past the top handful. sizeBias stays as a smaller secondary nudge so
		// genuinely differently-sized bubbles at similar rank still separate a
		// bit. Together they can now reach depthReference in full (1.0) —
		// previously capped at 0.70 of it (0.52 + 0.18), which was the actual
		// bug: by the time a mid-ranked bubble was placed, everything above it
		// in score had already pushed cloudMaxY down further than this bubble's
		// own floor ever caught up to, so its spiral search kept finding "free"
		// space back up inside the top cluster instead of below it — read as
		// smaller bubbles nestled between bigger ones, or a lower-scored bubble
		// ending up placed higher than a higher-scored one nearby. This won't
		// make ordering perfectly strict (it's still a greedy first-fit packer,
		// not a grid), but it should be a lot less common now.
		const verticalBandProgress = Math.min(
			1,
			Math.pow(orderBias, 0.7) * 0.7 + Math.pow(sizeBias, 1.12) * 0.3,
		);
		// FLOOR_REACH < 1 so even the last-ranked bubble's floor stops short of the bottom, and it
		// can tuck into a gap among the bottom row instead of starting a row of its own.
		const topFloor = r + 2 + depthReference * verticalBandProgress * FLOOR_REACH;
		const seedBandHeight = index === 0
			? Math.max(10, r * 0.16)
			: Math.max(r * 0.35, depthReference * 0.08);

		// Seed a start position inside the cloud's current extent.
		// The vertical seed band is always rank-aware so important bubbles keep
		// first access to the upper region even in narrow/mobile layouts.
		const sx = Math.max(r + 2, Math.min(containerWidth - r - 2,
			seededRandom(`${noteId}:px`) * containerWidth));
		const sy = topFloor + seededRandom(`${noteId}:py`) * seedBandHeight;

		// Archimedean spiral: radius = a × θ / 2π, step angle 0.45 rad.
		// Setting a = max(r×0.5, 8) keeps arms reasonably tight so nearby gaps
		// are probed before marching far from the seed.
		const a = Math.max(r * 0.5, 8);
		const dTheta = 0.45;
		let found = false;

		for (let t = 0; t < 500; t++) {
			const theta = t * dTheta;
			const rs = a * theta / (2 * Math.PI);
			const cx = sx + Math.cos(theta) * rs;
			const cy = sy + Math.sin(theta) * rs;
			if (cy >= topFloor && fits(cx, cy, r)) {
				register(noteId, cx, cy, r);
				found = true;
				break;
			}
		}

		if (!found) {
			// Fallback: systematic strip scan from the top so we always place.
			const step = r * 0.7;
			let placed_ = false;
			outer: for (let cy = Math.max(r + 2, topFloor); cy < cloudMaxY + 800; cy += step) {
				for (let cx = r + 2; cx <= containerWidth - r - 2; cx += step) {
					if (fits(cx, cy, r)) {
						register(noteId, cx, cy, r);
						placed_ = true;
						break outer;
					}
				}
			}
			if (!placed_) {
				// Ultimate fallback: stack below everything.
				register(noteId, containerWidth / 2, cloudMaxY + r + gap, r);
			}
		}
	}

	return result;
}
