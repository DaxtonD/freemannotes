// Media: film clapperboard with the clapper raised and a film reel, barcode
// (card only). Cinema purple.
import { g, barcode } from '../lib.mjs';

function stripes(c, w, h) {
	let s = '';
	for (let x = -h; x < w; x += 36) s += `<path d="M${x},${h} L${x + h},0 H${x + h + 18} L${x + 18},${h} Z"/>`;
	return s;
}

// clapperboard, origin = top-left of the board body, 200 x 130
function clapper(c) {
	return `
		<clipPath id="armClip"><rect x="0" y="-26" width="200" height="26" rx="3"/></clipPath>
		<clipPath id="bandClip"><rect x="0" y="0" width="200" height="26"/></clipPath>
		<g transform="translate(12,14)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="0" y="-30" width="200" height="160" fill="${g(c.shadow)}"/></g>
		<rect x="0" y="0" width="200" height="130" rx="5" fill="${g(c.board)}"/>
		<rect x="0" y="0" width="200" height="26" fill="${g(c.stripeA)}"/>
		<g clip-path="url(#bandClip)" fill="${g(c.stripeB)}">${stripes(c, 200, 26)}</g>
		<g stroke="${g(c.chalk)}" stroke-width="2" opacity="0.55"><path d="M14,58 H186 M14,86 H186 M14,114 H186 M100,30 V126"/></g>
		<g transform="rotate(-16)">
			<rect x="0" y="-26" width="200" height="26" rx="3" fill="${g(c.stripeA)}"/>
			<g clip-path="url(#armClip)" fill="${g(c.stripeB)}">${stripes(c, 200, 26).replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (m, x, y) => `${x},${+y - 26}`)}</g>
		</g>
		<circle cx="6" cy="0" r="6" fill="${g(c.hinge)}"/>`;
}

function reel(c, R = 56) {
	const holes = [0, 1, 2, 3, 4].map((i) => { const a = (i / 5) * Math.PI * 2 - Math.PI / 2; return `<circle cx="${(Math.cos(a) * R * 0.52).toFixed(1)}" cy="${(Math.sin(a) * R * 0.52).toFixed(1)}" r="${R * 0.22}" fill="${g(c.reelHole)}"/>`; }).join('');
	return `
		<circle r="${R}" transform="translate(8,10)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		<circle r="${R}" fill="${g(c.reel)}"/>
		<circle r="${R - 5}" fill="none" stroke="${g(c.reelHi)}" stroke-width="2" opacity="0.6"/>
		${holes}<circle r="${R * 0.12}" fill="${g(c.reelHole)}"/>`;
}

export default {
	name: 'media',
	ramp: {
		dark: ['#0E0614', '#2A1238', '#562A70', '#B06FD8', '#F1DAFC'],
		light: ['#38144C', '#74389A', '#B582D4', '#EEDDF7', '#FBF6FE'],
	},
	levels: {
		dark: {
			bg: 0.24, barcode: 0.46, shadow: 0.03, shadowOp: 0.6,
			board: 0.2, stripeA: 0.14, stripeB: 0.6, chalk: 0.5, hinge: 0.5, reel: 0.36, reelHi: 0.56, reelHole: 0.2,
		},
		light: {
			bg: 0.9, barcode: 0.62, shadow: 0.45, shadowOp: 0.4,
			board: 0.4, stripeA: 0.3, stripeB: 0.92, chalk: 0.82, hinge: 0.7, reel: 0.56, reelHi: 0.74, reelHole: 0.9,
		},
	},
	card: (c) => `
		${barcode(c, 22, 196, 16, 23)}
		<g transform="translate(486,74) rotate(-4) scale(1.1)">${clapper(c)}</g>
		<g transform="translate(724,170)">${reel(c, 58)}</g>`,
	icon: (c) => `<g transform="translate(-36,-12) scale(0.36)">${clapper(c)}</g>`,
};
