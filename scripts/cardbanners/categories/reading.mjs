// Reading: a run of upright hardbacks on a shelf (spines with bands and
// label plates, one leaning), reading glasses in front, barcode (card).
// List icon: a few upright books with one leaning. Library navy.
import { g, f, barcode } from '../lib.mjs';

// one upright book, origin at its bottom-left corner on the shelf
function spine(c, w, h, tone, tilt = 0) {
	const t = c[tone];
	return `
	<g transform="rotate(${tilt})">
		<rect x="0" y="${-h}" width="${w}" height="${h}" rx="3" fill="${g(t)}"/>
		<rect x="0" y="${-h}" width="${f(w * 0.22)}" height="${h}" rx="3" fill="${g(t + 0.1)}" opacity="0.7"/>
		<rect x="${f(w * 0.78)}" y="${-h}" width="${f(w * 0.22)}" height="${h}" rx="3" fill="${g(t - 0.09)}" opacity="0.8"/>
		<path d="M2,${-h + 12} H${w - 2} M2,${-h + 17} H${w - 2} M2,-14 H${w - 2} M2,-19 H${w - 2}" stroke="${g(c.gilt)}" stroke-width="2" opacity="0.75"/>
		<rect x="${f(w * 0.2)}" y="${f(-h * 0.62)}" width="${f(w * 0.6)}" height="${f(h * 0.2)}" rx="2" fill="${g(c.label)}" opacity="0.85"/>
		<path d="M${f(w * 0.3)},${f(-h * 0.55)} H${f(w * 0.7)} M${f(w * 0.3)},${f(-h * 0.49)} H${f(w * 0.62)}" stroke="${g(t - 0.06)}" stroke-width="1.6" opacity="0.7"/>
	</g>`;
}

// shelf of books; origin = left end of the shelf top
function shelf(c, books) {
	let x = 0, out = '';
	for (const [w, h, tone, tilt] of books) {
		out += `<g transform="translate(${tilt > 0 ? x + 4 : x},0)">${spine(c, w, h, tone, tilt || 0)}</g>`;
		x += w + 3 + (tilt ? 12 : 0);
	}
	return { out, width: x };
}

function glasses(c) {
	const lens = (cx) => `<circle cx="${cx}" cy="0" r="17" fill="${g(c.lens)}" opacity="0.45"/><circle cx="${cx}" cy="0" r="17" fill="none" stroke="${g(c.frame)}" stroke-width="4"/>`;
	return `
		<g transform="translate(4,6)" opacity="${c.shadowOp}" filter="url(#tight)" fill="none" stroke="${g(c.shadow)}" stroke-width="5"><circle cx="-22" r="17"/><circle cx="22" r="17"/></g>
		<path d="M-39,-4 L-62,-12 M39,-4 L62,-12" stroke="${g(c.frame)}" stroke-width="3.5" stroke-linecap="round"/>
		${lens(-22)}${lens(22)}
		<path d="M-5,-2 Q0,-8 5,-2" fill="none" stroke="${g(c.frame)}" stroke-width="4" stroke-linecap="round"/>
		<path d="M-32,-8 a12,12 0 0 1 8,-6 M12,-8 a12,12 0 0 1 8,-6" stroke="${g(c.lensHi)}" stroke-width="2.4" stroke-linecap="round" opacity="0.8"/>`;
}

const CARD_BOOKS = [[34, 150, 'coverA'], [28, 128, 'coverB'], [40, 162, 'coverC'], [30, 140, 'coverA'], [36, 118, 'coverC'], [26, 150, 'coverB'], [38, 134, 'coverA'], [30, 156, 'coverC', 12]];
const ICON_BOOKS = [[20, 70, 'coverA'], [16, 60, 'coverC'], [22, 76, 'coverB'], [18, 66, 'coverA', 14]];

export default {
	name: 'reading',
	ramp: {
		dark: ['#05051A', '#101340', '#232974', '#5C64BE', '#D8DBF8'],
		light: ['#141842', '#3E4692', '#8288CC', '#DEE0F5', '#F6F7FD'],
	},
	levels: {
		dark: {
			bg: 0.22, barcode: 0.46, shadow: 0.03, shadowOp: 0.6,
			coverA: 0.36, coverB: 0.28, coverC: 0.46, gilt: 0.7, label: 0.62,
			shelf: 0.4, shelfHi: 0.56, shelfLo: 0.2, lens: 0.6, lensHi: 0.9, frame: 0.14,
		},
		light: {
			bg: 0.9, barcode: 0.62, shadow: 0.45, shadowOp: 0.4,
			coverA: 0.64, coverB: 0.56, coverC: 0.74, gilt: 0.92, label: 0.95,
			shelf: 0.78, shelfHi: 0.9, shelfLo: 0.72, lens: 0.97, lensHi: 1, frame: 0.3,
		},
	},
	card: (c) => {
		const s = shelf(c, CARD_BOOKS);
		return `
		${barcode(c, 22, 196, 16, 19)}
		<rect x="452" y="196" width="${s.width + 40}" height="30" transform="translate(6,10)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<g transform="translate(470,196)">
			<rect x="-8" y="${-170}" width="${s.width + 16}" height="170" fill="${g(c.shadow)}" opacity="${c.shadowOp * 0.35}" filter="url(#soft)"/>
			${s.out}
		</g>
		<rect x="450" y="196" width="${s.width + 44}" height="14" fill="${g(c.shelf)}"/>
		<rect x="450" y="196" width="${s.width + 44}" height="3" fill="${g(c.shelfHi)}"/>
		<rect x="450" y="210" width="${s.width + 44}" height="20" fill="${g(c.shelfLo)}"/>
		<g transform="translate(408,186) rotate(-8)">${glasses(c)}</g>`;
	},
	icon: (c) => {
		const s = shelf(c, ICON_BOOKS);
		return `
		<g transform="translate(${-s.width / 2},34)">
			${s.out}
			<rect x="-6" y="0" width="${s.width + 10}" height="7" fill="${g(c.shelf)}"/>
			<rect x="-6" y="0" width="${s.width + 10}" height="2" fill="${g(c.shelfHi)}"/>
		</g>`;
	},
};
