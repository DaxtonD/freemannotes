// Drawing: a sheet with a hand-drawn diagram on it (rough boxes, an ellipse, an arrow between
// them, the way a quick sketch in the drawing editor comes out) and a marker pen lying beside it.
// The default for a drawing note that hasn't been given a banner of its own (see the note-type
// defaults in src/core/noteBannerDefaults.ts). Deliberately not on graph paper: school already is.
// Blueprint cyan.
import { g, f, rng } from '../lib.mjs';

// Hand-drawn look: every shape is drawn twice, each pass a little off, like a sketchy stroke.
function roughRect(r, x, y, w, h) {
	const j = () => f((r() - 0.5) * 5);
	return `M${f(x + j())},${f(y + j())} L${f(x + w + j())},${f(y + j())} L${f(x + w + j())},${f(y + h + j())} L${f(x + j())},${f(y + h + j())} Z`;
}
function roughEllipse(r, cx, cy, rx, ry) {
	const j = () => (r() - 0.5) * 5;
	return `<ellipse cx="${f(cx + j())}" cy="${f(cy + j())}" rx="${f(rx + j())}" ry="${f(ry + j())}" transform="rotate(${f(j())} ${cx} ${cy})"/>`;
}

// The sheet and its sketch, top-left at 0,0.
function sheet(c, { w = 290, h = 200, k = 1 } = {}) {
	const r = rng(23);
	const boxA = [28, 40, 92, 58];
	const boxB = [170, 112, 92, 58];
	const twice = (make) => make() + make();
	return `
		<rect width="${w}" height="${h}" rx="4" transform="translate(10,12)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<rect width="${w}" height="${h}" rx="4" fill="${g(c.paper)}"/>
		<rect width="${w}" height="${h}" rx="4" filter="url(#paperTex)" opacity="0.1"/>
		<path d="${roughRect(r, ...boxA)}" fill="${g(c.fill)}" opacity="0.55"/>
		<g fill="none" stroke="${g(c.ink)}" stroke-width="${f(2.2 * k)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.85">
			${twice(() => `<path d="${roughRect(r, ...boxA)}"/>`)}
			${twice(() => `<path d="${roughRect(r, ...boxB)}"/>`)}
			${twice(() => roughEllipse(r, 224, 52, 40, 24))}
			<path d="M120,72 C150,74 168,92 196,110"/>
			<path d="M184,98 L198,112 L180,114"/>
			<path d="M244,76 C246,90 238,100 230,108" stroke-dasharray="6 6"/>
		</g>
		<g fill="none" stroke="${g(c.inkSoft)}" stroke-width="${f(1.6 * k)}" stroke-linecap="round" opacity="0.7">
			<path d="M44,70 h40 M44,82 h28"/>
			<path d="M186,140 h44 M186,152 h30"/>
		</g>`;
}

// Marker in local coords: nib at 0,0, body along +x (~240 long).
function marker(c) {
	return `
		<g transform="translate(8,12)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><path d="M0,0 L18,-8 H242 V16 H18 Z"/></g>
		<path d="M0,0 L18,-7 L18,7 Z" fill="${g(c.nib)}"/>
		<rect x="18" y="-11" width="34" height="22" rx="4" fill="${g(c.grip)}"/>
		<rect x="52" y="-14" width="150" height="28" rx="8" fill="${g(c.barrel)}"/>
		<rect x="58" y="-13" width="140" height="8" rx="4" fill="${g(c.barrelHi)}" opacity="0.6"/>
		<rect x="202" y="-15" width="40" height="30" rx="9" fill="${g(c.cap)}"/>
		<rect x="214" y="-15" width="6" height="30" fill="${g(c.barrelHi)}" opacity="0.35"/>`;
}

export default {
	name: 'drawing',
	ramp: {
		dark: ['#03101A', '#072A40', '#0F5C88', '#43B4E8', '#D4F1FF'],
		light: ['#0A2E45', '#1D6D9C', '#6FC0E8', '#D9F0FB', '#F4FBFE'],
	},
	levels: {
		dark: {
			bg: 0.24, paper: 0.46, ink: 0.14, inkSoft: 0.3, fill: 0.66, stroke: 0.4, shadow: 0.03, shadowOp: 0.6,
			nib: 0.12, grip: 0.3, barrel: 0.66, barrelHi: 0.86, cap: 0.2,
		},
		light: {
			bg: 0.9, paper: 0.99, ink: 0.36, inkSoft: 0.56, fill: 0.84, stroke: 0.74, shadow: 0.45, shadowOp: 0.4,
			nib: 0.24, grip: 0.44, barrel: 0.72, barrelHi: 0.9, cap: 0.4,
		},
	},
	card: (c) => `
		<g fill="none" stroke="${g(c.stroke)}" stroke-width="5" stroke-linecap="round" opacity="0.45">
			<path d="M50,170 C100,130 150,196 214,150"/>
			<path d="M206,142 L216,150 L204,158"/>
			<ellipse cx="300" cy="80" rx="46" ry="26" transform="rotate(-6 300 80)"/>
		</g>
		<g transform="translate(452,18) rotate(-4)">${sheet(c)}</g>
		<g transform="translate(704,214) rotate(-38)">${marker(c)}</g>`,
	icon: (c) => `
		<g transform="translate(-44,-32) scale(0.3)">${sheet(c, { k: 2.4 })}</g>
		<g transform="translate(-4,36) rotate(-36) scale(0.24)">${marker(c)}</g>`,
};
