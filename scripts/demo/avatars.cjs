'use strict';

// Small drawn portraits for the demo's people. Drawn rather than photographs, so nobody real ends
// up with their face in a public screenshot.

const HAIR_BACK = {
	long: '<path d="M62 118c0-46 28-74 66-74s66 28 66 74v62c0 14-132 14-132 0z"/>',
	bun: '<circle cx="128" cy="34" r="24"/>',
	curly: '<g><circle cx="76" cy="92" r="30"/><circle cx="180" cy="92" r="30"/><circle cx="92" cy="58" r="30"/><circle cx="164" cy="58" r="30"/><circle cx="128" cy="46" r="32"/><circle cx="70" cy="124" r="24"/><circle cx="186" cy="124" r="24"/></g>',
};

const HAIR_FRONT = {
	long: '<path d="M78 112c0-40 20-60 50-60s50 20 50 60c-14-8-26-22-32-36-14 20-40 32-68 36z"/>',
	short: '<path d="M76 108c-6-42 18-66 52-66 36 0 58 24 52 66-6-10-10-18-12-28-22 4-48 2-66-8-8 10-20 22-26 36z"/>',
	crop: '<path d="M78 100c-2-36 18-54 50-54s52 18 50 54c-6-12-12-20-18-24-20-6-44-6-64 0-6 4-12 12-18 24z"/>',
	bun: '<path d="M77 112c-2-42 18-62 51-62s53 20 51 62c-8-20-20-34-34-40-20 4-50 10-68 40z"/>',
	curly: '<path d="M74 104c0-34 22-54 54-54s54 20 54 54c-14-14-34-22-54-22s-40 8-54 22z"/>',
	beard: '<path d="M78 102c-2-38 18-56 50-56s52 18 50 56c-6-14-12-22-20-26-20 2-42 2-60 0-8 4-14 12-20 26z"/>',
};

const BEARD = '<path d="M78 124c2 40 22 60 50 60s48-20 50-60c-8 12-18 18-28 18-8-6-36-6-44 0-10 0-20-6-28-18z"/>';

function avatarSvg({ skin, hair, shape, shirt, background }) {
	const mouthColor = shape === 'beard' ? '#ffffff' : '#00000066';
	return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 256 256">
		<rect width="256" height="256" fill="${background}"/>
		<g fill="${hair}">${HAIR_BACK[shape] || ''}</g>
		<path d="M36 256c0-42 40-62 92-62s92 20 92 62z" fill="${shirt}"/>
		<path d="M104 168h48v28c0 14-48 14-48 0z" fill="${skin}"/>
		<path d="M104 176c14 12 34 12 48 0v8c-14 10-34 10-48 0z" fill="#00000022"/>
		<circle cx="76" cy="120" r="10" fill="${skin}"/><circle cx="180" cy="120" r="10" fill="${skin}"/>
		<path d="M78 108c0-36 20-54 50-54s50 18 50 54c0 44-20 74-50 74s-50-30-50-74z" fill="${skin}"/>
		${shape === 'beard' ? `<g fill="${hair}">${BEARD}</g>` : ''}
		<g fill="${hair}">${HAIR_FRONT[shape]}</g>
		<circle cx="108" cy="116" r="5" fill="#1b1512"/><circle cx="148" cy="116" r="5" fill="#1b1512"/>
		<path d="M112 148c8 9 24 9 32 0" fill="none" stroke="${mouthColor}" stroke-width="5" stroke-linecap="round"/>
	</svg>`;
}

async function avatarPng(look) {
	return require('sharp')(Buffer.from(avatarSvg(look))).resize(512, 512).png().toBuffer();
}

module.exports = { avatarPng };
