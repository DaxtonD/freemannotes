// Checklist: clipboard with metal clip and hand-ticked rows on a grungy
// charcoal surface, hazard stripes + faint diagonal bands (card only).
// Cool gray-blue.
import { g, f, hazard } from '../lib.mjs';

// Clipboard in local coords: board centred on x=0, top edge at y=0.
//   w,h board size; rows; k stroke multiplier (bolder when drawn small)
function clipboard(c, tf, { w, h, rows, k = 1, rowGap = 48, firstRow = 62, checked = rows - 1 }) {
	const pw = w - 34, px = -pw / 2;
	let ink = '';
	for (let i = 0; i < rows; i++) {
		const y = firstRow + i * rowGap, bx = px + 20;
		const lineEnd = px + pw - 22 - (i % 2) * 34, line2End = px + pw * (0.55 + (i % 3) * 0.08);
		const b = 26 * k, lx = bx + b + 16 * k;
		ink += `
			<rect x="${f(bx)}" y="${f(y - b / 2)}" width="${f(b)}" height="${f(b)}" rx="${f(3 * k)}" fill="${g(c.paperShade)}" stroke="${g(c.box)}" stroke-width="${f(2.4 * k)}"/>
			${i < checked ? `<path d="M${f(bx + b * 0.2)},${f(y - b * 0.04)} q${f(b * 0.12)},${f(b * 0.16)} ${f(b * 0.26)},${f(b * 0.32)} q${f(b * 0.28)},${f(-b * 0.6)} ${f(b * 0.82)},${f(-b * 0.92)}" fill="none" stroke="${g(c.ink)}" stroke-width="${f(4 * k)}" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
			<path d="M${f(lx)},${f(y - 6 * k)} Q${f((lx + lineEnd) / 2)},${f(y - 9 * k)} ${f(lineEnd)},${f(y - 5 * k)}" fill="none" stroke="${g(c.ink)}" stroke-width="${f(5 * k)}" stroke-linecap="round" opacity="0.8"/>
			<path d="M${f(lx)},${f(y + 9 * k)} Q${f((lx + line2End) / 2)},${f(y + 11 * k)} ${f(line2End)},${f(y + 8 * k)}" fill="none" stroke="${g(c.ink)}" stroke-width="${f(4 * k)}" stroke-linecap="round" opacity="0.55"/>`;
	}
	return `
	<g transform="${tf} translate(12,14)" opacity="${c.shadowOp}"><rect x="${-w / 2}" y="0" width="${w}" height="${h}" rx="14" fill="${g(c.shadow)}" filter="url(#soft)"/></g>
	<g transform="${tf}">
		<rect x="${-w / 2 + 3}" y="5" width="${w}" height="${h}" rx="14" fill="${g(c.boardEdge)}"/>
		<rect x="${-w / 2}" y="0" width="${w}" height="${h}" rx="14" fill="${g(c.board)}"/>
		<rect x="${px}" y="20" width="${pw}" height="${h - 36}" rx="4" fill="${g(c.paper)}"/>
		<rect x="${px}" y="20" width="${pw}" height="${h - 36}" rx="4" filter="url(#paperTex)" opacity="0.07"/>
		<g>${ink}</g>
		<rect x="-54" y="-10" width="108" height="38" rx="7" fill="${g(c.metalDark)}"/>
		<rect x="-50" y="-12" width="100" height="32" rx="6" fill="${g(c.metal)}"/>
		<rect x="-46" y="-9" width="92" height="7" rx="3" fill="${g(c.metalHi)}" opacity="0.7"/>
		<path d="M-22,-12 v-10 a22,22 0 0 1 44,0 v10 Z" fill="${g(c.metal)}"/>
		<circle cx="0" cy="-20" r="8" fill="${g(c.board)}"/>
		<path d="M-16,-14 a16,14 0 0 1 32,0" fill="none" stroke="${g(c.metalHi)}" stroke-width="2" opacity="0.6"/>
	</g>`;
}

// small pencil, tip at 0,0, body along +x (~120 long)
const pencil = (c) => `
	<g transform="translate(6,9)" opacity="${c.shadowOp}" filter="url(#tight)"><path d="M0,0 L22,-8 H120 V8 H22 Z" fill="${g(c.shadow)}"/></g>
	<path d="M0,0 L22,-8 V8 Z" fill="${g(c.paper)}"/><path d="M0,0 L7,-2.6 V2.6 Z" fill="${g(c.ink)}"/>
	<rect x="22" y="-8" width="86" height="16" fill="${g(c.metalDark)}"/><rect x="22" y="-8" width="86" height="5" fill="${g(c.metal)}" opacity="0.6"/>
	<rect x="108" y="-8.5" width="10" height="17" fill="${g(c.metal)}"/><path d="M118,-8.5 H124 Q128,-8.5 128,0 Q128,8.5 124,8.5 H118 Z" fill="${g(c.box)}"/>`;

export default {
	name: 'checklist',
	ramp: {
		dark: ['#0B0E13', '#1C232D', '#3A4655', '#7C8A9B', '#DCE3EB'],
		light: ['#26303C', '#566474', '#95A3B3', '#E2E7ED', '#F8FAFC'],
	},
	levels: {
		dark: {
			bg: 0.24, band: 0.3, hazard: 0.42, hazardOp: 0.55,
			board: 0.17, boardEdge: 0.09, paper: 0.56, paperShade: 0.5, ink: 0.2, box: 0.24,
			metal: 0.64, metalDark: 0.34, metalHi: 0.8, shadow: 0.04, shadowOp: 0.6,
		},
		light: {
			bg: 0.9, band: 0.84, hazard: 0.66, hazardOp: 0.6,
			board: 0.5, boardEdge: 0.36, paper: 0.98, paperShade: 0.94, ink: 0.42, box: 0.5,
			metal: 0.8, metalDark: 0.56, metalHi: 0.94, shadow: 0.42, shadowOp: 0.4,
		},
	},
	card: (c) => `
		<g fill="${g(c.band)}" opacity="0.6"><path d="M318,230 L400,96 L426,96 L344,230 Z"/><path d="M352,230 L434,96 L446,96 L364,230 Z"/></g>
		${hazard(c, 0, 184, 240, 22)}
		${clipboard(c, 'translate(604,46) rotate(3)', { w: 320, h: 300, rows: 4, checked: 4 })}`,
	// whole clipboard, ~84px tall incl. clip, centred on the anchor
	icon: (c) => `${clipboard(c, 'translate(-6,-36) rotate(3) scale(0.185)', { w: 300, h: 400, rows: 4, k: 1.7, rowGap: 80, firstRow: 84, checked: 3 })}
		<g transform="translate(6,40) rotate(-56) scale(0.62)">${pencil(c)}</g>`,
};
