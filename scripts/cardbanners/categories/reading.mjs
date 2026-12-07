// Reading: a stack of old hardbacks with an open book lying in front,
// barcode (card only). Library navy.
import { g, barcode } from '../lib.mjs';

// one closed book lying flat: w x h slab, cover + page edge + spine bands
function slab(c, w, h, tone) {
	return `
		<rect x="0" y="0" width="${w}" height="${h}" rx="4" fill="${g(c[tone])}"/>
		<rect x="0" y="0" width="${w}" height="${h * 0.16}" rx="4" fill="${g(c.coverHi)}" opacity="0.5"/>
		<rect x="5" y="${h * 0.2}" width="${w - 20}" height="${h * 0.6}" rx="2" fill="${g(c.pages)}"/>
		<path d="M8,${h * 0.32} H${w - 18} M8,${h * 0.44} H${w - 18} M8,${h * 0.56} H${w - 18} M8,${h * 0.68} H${w - 18}" stroke="${g(c.pageLine)}" stroke-width="1" opacity="0.5"/>
		<path d="M${w - 18},0 H${w - 6} Q${w},0 ${w},${h * 0.5} Q${w},${h} ${w - 6},${h} H${w - 18} Z" fill="${g(c.spine)}"/>
		<path d="M${w - 12},${h * 0.2} V${h * 0.8}" stroke="${g(c.gilt)}" stroke-width="2" opacity="0.7"/>`;
}

function stack(c) {
	return `
		<g transform="translate(12,10)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="0" y="0" width="206" height="170" fill="${g(c.shadow)}"/></g>
		<g transform="translate(8,112) rotate(-2)">${slab(c, 200, 58, 'coverA')}</g>
		<g transform="translate(0,58) rotate(1.5)">${slab(c, 188, 56, 'coverB')}</g>
		<g transform="translate(20,6) rotate(-3)">${slab(c, 172, 54, 'coverA')}</g>`;
}

function openBook(c) {
	return `
		<g transform="translate(8,10)" opacity="${c.shadowOp}" filter="url(#soft)"><path d="M-110,0 H110 V70 H-110 Z" fill="${g(c.shadow)}"/></g>
		<path d="M-112,6 C-70,-6 -24,-4 0,8 C24,-4 70,-6 112,6 L116,72 C70,62 24,64 0,76 C-24,64 -70,62 -116,72 Z" fill="${g(c.coverB)}"/>
		<path d="M0,6 C-30,-8 -70,-10 -106,0 L-110,64 C-70,56 -30,58 0,70 Z" fill="${g(c.pages)}"/>
		<path d="M0,6 C30,-8 70,-10 106,0 L110,64 C70,56 30,58 0,70 Z" fill="${g(c.pages)}"/>
		<g stroke="${g(c.pageLine)}" stroke-width="1.6" opacity="0.6" fill="none">
			<path d="M-94,14 C-70,8 -40,8 -14,16 M-96,28 C-70,22 -40,22 -14,30 M-98,42 C-70,36 -40,36 -14,44"/>
			<path d="M14,16 C40,8 70,8 94,14 M14,30 C40,22 70,22 96,28 M14,44 C40,36 70,36 98,42"/>
		</g>
		<path d="M0,8 V70" stroke="${g(c.spine)}" stroke-width="2.5" opacity="0.7"/>`;
}

export default {
	name: 'reading',
	ramp: {
		dark: ['#05051A', '#101340', '#232974', '#5C64BE', '#D8DBF8'],
		light: ['#141842', '#3E4692', '#8288CC', '#DEE0F5', '#F6F7FD'],
	},
	levels: {
		dark: {
			bg: 0.22, barcode: 0.46, shadow: 0.03, shadowOp: 0.6,
			coverA: 0.34, coverB: 0.27, coverHi: 0.46, spine: 0.2, gilt: 0.6, pages: 0.58, pageLine: 0.36,
		},
		light: {
			bg: 0.9, barcode: 0.62, shadow: 0.45, shadowOp: 0.4,
			coverA: 0.5, coverB: 0.43, coverHi: 0.64, spine: 0.34, gilt: 0.82, pages: 0.97, pageLine: 0.7,
		},
	},
	card: (c) => `
		${barcode(c, 22, 196, 16, 19)}
		<g transform="translate(586,8)">${stack(c)}</g>
		<g transform="translate(560,170) rotate(-8) scale(0.85)">${openBook(c)}</g>`,
	icon: (c) => `<g transform="translate(-46,-38) scale(0.44)">${stack(c)}</g>`,
};
