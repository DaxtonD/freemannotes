// Contacts: a contact card with an avatar and details over an open address
// book with index tabs, and a phone handset (card). List icon: the contact
// card. Aqua.
import { g, f } from '../lib.mjs';

// contact card centred on 0,0: 200 x 124
function contactCard(c, k = 1) {
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="-100" y="-62" width="200" height="124" rx="10" fill="${g(c.shadow)}"/></g>
		<rect x="-100" y="-62" width="200" height="124" rx="10" fill="${g(c.card)}"/>
		<rect x="-100" y="-62" width="200" height="26" rx="10" fill="${g(c.band)}"/>
		<rect x="-100" y="-44" width="200" height="8" fill="${g(c.band)}"/>
		<circle cx="-52" cy="10" r="30" fill="${g(c.avatarBg)}"/>
		<circle cx="-52" cy="0" r="11" fill="${g(c.avatar)}"/>
		<path d="M-74,30 C-72,16 -62,12 -52,12 C-42,12 -32,16 -30,30 Z" fill="${g(c.avatar)}"/>
		<g fill="${g(c.ink)}">
			<rect x="-8" y="-20" width="${f(92)}" height="${f(9 * k)}" rx="4"/>
			<rect x="-8" y="-2" width="70" height="${f(6 * k)}" rx="3" opacity="0.7"/>
			<rect x="-8" y="12" width="84" height="${f(6 * k)}" rx="3" opacity="0.7"/>
			<rect x="-8" y="26" width="56" height="${f(6 * k)}" rx="3" opacity="0.7"/>
		</g>`;
}

function book(c) {
	const tabs = [0, 1, 2, 3, 4, 5].map((i) => `<rect x="236" y="${14 + i * 26}" width="18" height="20" rx="3" fill="${g(i % 2 ? c.tabA : c.tabB)}"/>`).join('');
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><rect width="250" height="180" rx="6" fill="${g(c.shadow)}"/></g>
		${tabs}
		<rect width="240" height="180" rx="6" fill="${g(c.cover)}"/>
		<rect x="10" y="8" width="222" height="164" rx="3" fill="${g(c.page)}"/>
		<path d="M24,40 H220 M24,64 H220 M24,88 H220 M24,112 H220 M24,136 H220" stroke="${g(c.line)}" stroke-width="1.5" opacity="0.7"/>
		<rect x="0" y="0" width="16" height="180" rx="4" fill="${g(c.spine)}"/>`;
}

const HANDSET = 'M0,0 C-8,-4 -14,4 -12,14 C-8,40 18,74 48,92 C58,98 66,94 66,86 L58,72 C54,66 48,66 44,70 L38,76 C24,68 10,48 6,32 L14,28 C20,26 22,20 18,14 Z';

export default {
	name: 'contacts',
	ramp: {
		dark: ['#03101A', '#0A2A3A', '#16566E', '#2EB8D4', '#C6F2FB'],
		light: ['#0A3446', '#24748E', '#6AC2D6', '#D4F0F6', '#F2FCFE'],
	},
	levels: {
		dark: {
			bg: 0.24, shadow: 0.03, shadowOp: 0.6,
			card: 0.62, band: 0.42, avatarBg: 0.4, avatar: 0.74, ink: 0.3,
			cover: 0.3, page: 0.5, line: 0.38, spine: 0.2, tabA: 0.56, tabB: 0.7, phone: 0.44, phoneHi: 0.66,
		},
		light: {
			bg: 0.9, shadow: 0.45, shadowOp: 0.4,
			card: 0.98, band: 0.66, avatarBg: 0.72, avatar: 0.95, ink: 0.46,
			cover: 0.5, page: 0.94, line: 0.8, spine: 0.4, tabA: 0.6, tabB: 0.74, phone: 0.48, phoneHi: 0.7,
		},
	},
	card: (c) => `
		<g transform="translate(520,24) rotate(-4)">${book(c)}</g>
		<g transform="translate(650,150) rotate(-8)">${contactCard(c)}</g>
		<g transform="translate(470,60) rotate(-12) scale(1.15)">
			<path d="${HANDSET}" transform="translate(5,8)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
			<path d="${HANDSET}" fill="${g(c.phone)}"/>
			<path d="M-6,10 C-4,30 8,52 22,66" fill="none" stroke="${g(c.phoneHi)}" stroke-width="3" stroke-linecap="round" opacity="0.6"/>
		</g>`,
	icon: (c) => `<g transform="translate(0,2) rotate(-6) scale(0.46)">${contactCard(c, 1.4)}</g>`,
};
