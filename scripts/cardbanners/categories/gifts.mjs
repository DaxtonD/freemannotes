// Gifts: a large wrapped box with ribbon and bow, a smaller box and a gift
// tag on a string, confetti (card). List icon: the gift box. Rose pink.
import { g, f, rng } from '../lib.mjs';

// gift box front view, origin at bottom-centre: w x h box + lid + bow
function giftBox(c, w = 150, h = 120, k = 1) {
	const lidH = 26, lidW = w + 16;
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="${-lidW / 2}" y="${-h - lidH}" width="${lidW}" height="${h + lidH}" fill="${g(c.shadow)}"/></g>
		<rect x="${-w / 2}" y="${-h}" width="${w}" height="${h}" fill="${g(c.box)}"/>
		<rect x="${-w / 2}" y="${-h}" width="${w * 0.16}" height="${h}" fill="${g(c.boxHi)}" opacity="0.35"/>
		<rect x="${w / 2 - w * 0.14}" y="${-h}" width="${w * 0.14}" height="${h}" fill="${g(c.boxLo)}" opacity="0.5"/>
		<rect x="${-lidW / 2}" y="${-h - lidH}" width="${lidW}" height="${lidH}" rx="3" fill="${g(c.lid)}"/>
		<rect x="${-lidW / 2}" y="${-h - 4}" width="${lidW}" height="4" fill="${g(c.boxLo)}" opacity="0.6"/>
		<rect x="${-12 * k}" y="${-h - lidH}" width="${24 * k}" height="${h + lidH}" fill="${g(c.ribbon)}"/>
		<rect x="${-12 * k}" y="${-h - lidH}" width="${7 * k}" height="${h + lidH}" fill="${g(c.ribbonHi)}" opacity="0.5"/>
		<g transform="translate(0,${-h - lidH})">
			<path d="M0,0 C-20,-34 -62,-36 -56,-10 C-52,6 -20,4 0,0 Z" fill="${g(c.ribbon)}"/>
			<path d="M0,0 C20,-34 62,-36 56,-10 C52,6 20,4 0,0 Z" fill="${g(c.ribbon)}"/>
			<path d="M-8,-2 C-24,-22 -46,-24 -44,-10" fill="none" stroke="${g(c.ribbonLo)}" stroke-width="3" opacity="0.6"/>
			<path d="M8,-2 C24,-22 46,-24 44,-10" fill="none" stroke="${g(c.ribbonLo)}" stroke-width="3" opacity="0.6"/>
			<path d="M-4,2 L-20,26 L-12,24 L-8,32 Z M4,2 L20,26 L12,24 L8,32 Z" fill="${g(c.ribbonLo)}"/>
			<ellipse cx="0" cy="-2" rx="11" ry="9" fill="${g(c.ribbonHi)}"/>
		</g>`;
}

function confetti(c) {
	const r = rng(41);
	let s = '';
	for (let i = 0; i < 26; i++) {
		const x = f(200 + r() * 330), y = f(18 + r() * 190), a = f(r() * 180), L = r() < 0.5 ? 'conA' : 'conB';
		s += r() < 0.5 ? `<rect x="${x}" y="${y}" width="9" height="4" rx="1" transform="rotate(${a},${x},${y})" fill="${g(c[L])}"/>` : `<circle cx="${x}" cy="${y}" r="3" fill="${g(c[L])}"/>`;
	}
	return `<g opacity="0.6">${s}</g>`;
}

export default {
	name: 'gifts',
	ramp: {
		dark: ['#16050C', '#3E1022', '#7E2446', '#E8628E', '#FFD6E4'],
		light: ['#4E0E26', '#A2345A', '#E2849E', '#F8DCE5', '#FEF5F8'],
	},
	levels: {
		dark: {
			bg: 0.24, conA: 0.5, conB: 0.66, shadow: 0.03, shadowOp: 0.6,
			box: 0.38, boxHi: 0.6, boxLo: 0.24, lid: 0.44, ribbon: 0.7, ribbonHi: 0.86, ribbonLo: 0.5, tag: 0.62, string: 0.5,
		},
		light: {
			bg: 0.9, conA: 0.62, conB: 0.74, shadow: 0.45, shadowOp: 0.4,
			box: 0.6, boxHi: 0.82, boxLo: 0.46, lid: 0.66, ribbon: 0.4, ribbonHi: 0.6, ribbonLo: 0.3, tag: 0.97, string: 0.5,
		},
	},
	card: (c) => `
		${confetti(c)}
		<g transform="translate(626,226)">${giftBox(c, 160, 124)}</g>
		<g transform="translate(748,228)">${giftBox(c, 76, 62, 0.6)}</g>
		<path d="M562,104 C540,118 530,140 528,162" fill="none" stroke="${g(c.string)}" stroke-width="2"/>
		<g transform="translate(506,160) rotate(-16)">
			<path d="M0,0 H44 L58,14 L44,28 H0 Z" transform="translate(4,6)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
			<path d="M0,0 H44 L58,14 L44,28 H0 Z" fill="${g(c.tag)}"/>
			<circle cx="46" cy="14" r="4" fill="${g(c.bg)}"/>
			<path d="M8,10 H34 M8,18 H26" stroke="${g(c.ribbonLo)}" stroke-width="2.4" stroke-linecap="round" opacity="0.6"/>
		</g>`,
	icon: (c) => `<g transform="translate(0,40) scale(0.45)">${giftBox(c, 140, 106)}</g>`,
};
