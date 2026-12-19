'use strict';

// The demo's cast. Everybody here is made up. example.com is reserved and can never receive mail.
//
// `look` drives the drawn avatar (avatars.cjs): skin, hair, hair shape, shirt, background.

const person = (name, look) => ({
	name,
	email: `${name.split(' ')[0].toLowerCase()}@example.com`,
	look,
});

const PEOPLE = {
	maya: person('Maya Bennett', { skin: '#c98d65', hair: '#3a2418', shape: 'long', shirt: '#f4f1ea', background: '#2ea59a' }),
	sam: person('Sam Bennett', { skin: '#f0c5a0', hair: '#8a4f2a', shape: 'short', shirt: '#2f4d77', background: '#f0c74d' }),
	ellie: person('Ellie Bennett', { skin: '#dfa97f', hair: '#5a3320', shape: 'bun', shirt: '#fff3d6', background: '#df80b5' }),
	marcus: person('Marcus Reid', { skin: '#7b4b30', hair: '#1d1512', shape: 'crop', shirt: '#ef7a43', background: '#465a75' }),
	priya: person('Priya Nair', { skin: '#a86a43', hair: '#1c1413', shape: 'long', shirt: '#e9d9b8', background: '#9a76de' }),
	tom: person('Tom Kowalski', { skin: '#f3cfb0', hair: '#c9963f', shape: 'short', shirt: '#4d6b52', background: '#5bb9f0' }),
	jonah: person('Jonah Weiss', { skin: '#eebf98', hair: '#2d2220', shape: 'beard', shirt: '#9c3d3d', background: '#97c94c' }),
	grace: person('Grace Okafor', { skin: '#6f4129', hair: '#17100e', shape: 'curly', shirt: '#f6d04d', background: '#d95c67' }),
	leo: person('Leo Marchetti', { skin: '#e5b58c', hair: '#6b6b70', shape: 'crop', shirt: '#20262e', background: '#ecab86' }),
};

// Order matters twice: the first account on a new server becomes its admin, and an invitation can
// only go out from somebody who already exists.
const SIGN_UP_ORDER = ['maya', 'sam', 'ellie', 'marcus', 'priya', 'tom', 'jonah', 'grace', 'leo'];

const WORKSPACES = {
	home: { name: 'Home', owner: 'maya', members: { sam: 'ADMIN', ellie: 'EDITOR' }, created: 210 },
	northline: { name: 'Northline Electric', owner: 'marcus', members: { maya: 'ADMIN', priya: 'EDITOR', tom: 'EDITOR' }, created: 180 },
	// Maya's invitation is left unanswered on purpose, so there is one waiting in the bell.
	bookclub: { name: 'Thursday Book Club', owner: 'grace', members: { leo: 'EDITOR' }, invited: { maya: 'EDITOR' }, created: 24 },
};

// What each person sees first on a device they've never signed in on.
const OPENS_ON = { maya: 'home', sam: 'home', ellie: 'home', marcus: 'northline', priya: 'northline', tom: 'northline' };

module.exports = { PEOPLE, SIGN_UP_ORDER, WORKSPACES, OPENS_ON };
