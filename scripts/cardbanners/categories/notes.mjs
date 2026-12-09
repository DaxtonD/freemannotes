// Notes: a spiral-bound notepad with a few scribbled lines, two sticky notes stuck beside it, and
// a pencil across the pad. The default for a plain text note that hasn't been given a banner of
// its own (see the note-type defaults in src/core/noteBannerDefaults.ts). Indigo.
import { g, f, rng } from '../lib.mjs';

// Pencil in local coords: tip at 0,0, body along +x (~340 long). Same pencil as school.mjs.
function pencil(c) {
	return `
		<path d="M0,0 L46,-11 L46,11 Z" fill="${g(c.wood)}"/>
		<path d="M0,0 L14,-3.4 L14,3.4 Z" fill="${g(c.lead)}"/>
		<path d="M46,-11 L290,-11 L290,11 L46,11 Z" fill="${g(c.pencil)}"/>
		<path d="M46,-11 L290,-11 L290,-3.5 L46,-3.5 Z" fill="${g(c.pencilHi)}" opacity="0.8"/>
		<path d="M46,4 L290,4 L290,11 L46,11 Z" fill="${g(c.pencilLo)}"/>
		<path d="M46,-11 Q52,-6 46,0 Q52,6 46,11" fill="none" stroke="${g(c.pencilLo)}" stroke-width="2"/>
		<rect x="290" y="-12" width="26" height="24" fill="${g(c.ferrule)}"/>
		<path d="M296,-12 V12 M304,-12 V12" stroke="${g(c.pencilLo)}" stroke-width="1.5"/>
		<path d="M316,-12 H330 Q338,-12 338,0 Q338,12 330,12 H316 Z" fill="${g(c.eraser)}"/>`;
}
const pencilShadow = (c) => `<g transform="translate(8,12)" opacity="${c.shadowOp}" filter="url(#tight)"><path d="M0,0 L46,-11 L338,-11 L338,11 L46,11 Z" fill="${g(c.shadow)}"/></g>`;

/** A line of handwriting from x0 at baseline y, about len long. */
function scribble(r, x0, y, len) {
	let d = `M${x0},${f(y)}`;
	for (let x = 0; x < len; x += 12) d += ` q3,${f(-3 - r() * 3)} 6,0 t6,0`;
	return `<path d="${d}"/>`;
}

// Notepad, top-left corner at 0,0, spiral binding along the top.
function notepad(c, { w = 210, h = 240, lines = 9, written = 5, k = 1 } = {}) {
	const r = rng(17);
	let ruled = '', ink = '', rings = '';
	for (let i = 0; i < lines; i++) {
		const y = 50 + i * 22;
		ruled += `<path d="M10,${y} H${w - 10}"/>`;
		if (i < written) ink += scribble(r, 46, y - 5, i === 0 ? 70 : 96 + r() * 48);
	}
	for (let x = 20; x < w - 8; x += 22) rings += `<rect x="${x - 3}" y="-9" width="6" height="24" rx="3"/>`;
	return `
		<rect width="${w}" height="${h}" rx="6" transform="translate(10,12)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<rect width="${w}" height="${h}" rx="6" fill="${g(c.page)}"/>
		<rect width="${w}" height="${h}" rx="6" filter="url(#paperTex)" opacity="0.1"/>
		<path d="M6,0 H${w - 6} Q${w},0 ${w},6 V24 H0 V6 Q0,0 6,0 Z" fill="${g(c.binding)}"/>
		<path d="M36,24 V${h}" stroke="${g(c.margin)}" stroke-width="1.6" opacity="0.7"/>
		<g stroke="${g(c.rule)}" stroke-width="1.2" opacity="0.7">${ruled}</g>
		<g fill="none" stroke="${g(c.ink)}" stroke-width="${f(1.8 * k)}" stroke-linecap="round" opacity="0.7">${ink}</g>
		<g fill="${g(c.ring)}">${rings}</g>`;
}

// A sticky note, top-left at 0,0, with its bottom-right corner curling up.
function sticky(c, tone, { s = 96, seed = 5 } = {}) {
	const r = rng(seed);
	const shape = `M0,0 H${s} V${s - 16} L${s - 16},${s} H0 Z`;
	let ink = '';
	for (let i = 0; i < 3; i++) ink += scribble(r, 14, 34 + i * 20, 40 + r() * 20);
	return `
		<path d="${shape}" transform="translate(6,9)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		<path d="${shape}" fill="${g(c[tone])}"/>
		<rect width="${s}" height="14" fill="${g(c[tone] - 0.06)}" opacity="0.6"/>
		<path d="M${s},${s - 16} L${s - 16},${s} L${s - 13},${s - 13} Z" fill="${g(c[tone] - 0.14)}"/>
		<g fill="none" stroke="${g(c.ink)}" stroke-width="1.8" stroke-linecap="round" opacity="0.6">${ink}</g>`;
}

export default {
	name: 'notes',
	ramp: {
		dark: ['#0B0A1C', '#1D1A44', '#3D3890', '#8C85E8', '#E2E0FC'],
		light: ['#1F1B4E', '#48419E', '#968FDF', '#E4E2F8', '#F7F6FE'],
	},
	levels: {
		dark: {
			bg: 0.24, page: 0.5, binding: 0.16, rule: 0.38, margin: 0.66, ink: 0.24, ring: 0.62,
			stickyA: 0.64, stickyB: 0.44, shadow: 0.03, shadowOp: 0.6,
			pencil: 0.2, pencilHi: 0.3, pencilLo: 0.12, wood: 0.56, lead: 0.1, ferrule: 0.55, eraser: 0.38,
		},
		light: {
			bg: 0.9, page: 0.98, binding: 0.42, rule: 0.8, margin: 0.62, ink: 0.48, ring: 0.55,
			stickyA: 0.8, stickyB: 0.68, shadow: 0.45, shadowOp: 0.4,
			pencil: 0.36, pencilHi: 0.48, pencilLo: 0.26, wood: 0.78, lead: 0.2, ferrule: 0.72, eraser: 0.6,
		},
	},
	card: (c) => `
		<g transform="translate(424,34) rotate(-9)">${sticky(c, 'stickyA', { s: 96, seed: 5 })}</g>
		<g transform="translate(494,118) rotate(7)">${sticky(c, 'stickyB', { s: 82, seed: 9 })}</g>
		<g transform="translate(596,20) rotate(4)">${notepad(c)}</g>
		<g transform="translate(588,206) rotate(-22)">${pencilShadow(c)}${pencil(c)}</g>`,
	icon: (c) => `
		<g transform="translate(-30,-38) scale(0.3)">${notepad(c, { lines: 7, written: 4, k: 2.6 })}</g>
		<g transform="translate(-14,34) rotate(-34) scale(0.2)">${pencilShadow(c)}${pencil(c)}</g>`,
};
