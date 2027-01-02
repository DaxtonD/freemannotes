'use strict';

// Encrypted workspaces' members list (encrypted-workspaces-plan.md decision 66, board 15): who let
// each person in and when, or that they're still waiting to be checked in. The server side
// (server/inviteRouter.js readCheckInState/checkInFields) and the line each member gets
// (src/components/Invites/MemberCheckInStatus.tsx).
//
// Run individually:  node --test tests/e2ee-member-check-in.test.js

require('ts-node/register/transpile-only');

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const en = require('../src/locales/en.json');
const { readCheckInState, checkInFields } = require('../server/inviteRouter');
const { MemberCheckInStatus } = require('../src/components/Invites/MemberCheckInStatus.tsx');

const W = '11111111-1111-4111-8111-111111111111';
const OWNER = 'owner-1';
const DAN = 'dan-1';
const JAKE = 'jake-1';
const GONE = 'gone-1';
const WAITING = 'sam-1';
const AT = new Date('2027-01-03T10:00:00Z');

function fakePrisma() {
	const asked = [];
	return {
		asked,
		e2eeAdmission: {
			findMany: async (args) => {
				asked.push(['admission', args.where]);
				return [
					{ userId: JAKE, createdAt: AT, admittedByUserId: DAN, admittedBy: { name: 'Dan', email: 'dan@example.com' } },
					// The one who let them in has since deleted their account.
					{ userId: GONE, createdAt: AT, admittedByUserId: null, admittedBy: null },
				];
			},
		},
		e2eeWorkspaceKey: {
			findMany: async (args) => {
				asked.push(['key', args.where]);
				return [{ userId: OWNER }, { userId: DAN }, { userId: JAKE }, { userId: GONE }];
			},
		},
	};
}

describe('the members list, server side', () => {
	it('reads only this workspace', async () => {
		const prisma = fakePrisma();
		await readCheckInState(prisma, W);
		assert.deepEqual(prisma.asked, [['admission', { workspaceId: W }], ['key', { workspaceId: W }]]);
	});

	it('says who let each person in and when, and who is still waiting', async () => {
		const state = await readCheckInState(fakePrisma(), W);
		assert.deepEqual(checkInFields(state, OWNER), { waitingForCheck: false, checkedInAt: null, checkedInBy: null, checkedInById: null }, 'the owner: nobody let them in');
		assert.deepEqual(checkInFields(state, JAKE), { waitingForCheck: false, checkedInAt: AT.toISOString(), checkedInBy: 'Dan', checkedInById: DAN });
		assert.deepEqual(checkInFields(state, GONE), { waitingForCheck: false, checkedInAt: AT.toISOString(), checkedInBy: null, checkedInById: null }, 'the date stands when the admitter is gone');
		assert.deepEqual(checkInFields(state, WAITING), { waitingForCheck: true, checkedInAt: null, checkedInBy: null, checkedInById: null }, 'no key yet: waiting');
	});
});

const t = (key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), en) ?? key;
const person = (extra = {}) => ({ workspaceId: W, workspaceName: 'Family', userId: WAITING, name: 'Sam', email: 'sam@example.com', joinedAt: null, hasIdentity: true, checkedBefore: false, openCheckId: null, ...extra });

function line(props) {
	return renderToStaticMarkup(React.createElement(MemberCheckInStatus, { t, authUserId: DAN, waitingPerson: null, opening: false, disabled: false, onCheck: () => {}, ...props }));
}

describe('the member line', () => {
	it('says nothing outside an encrypted workspace, or for the owner', () => {
		assert.equal(line({ checkIn: null }), '');
		assert.equal(line({ checkIn: { waiting: false, at: null, by: null, byId: null } }), '');
	});

	it('offers Check in only to someone who may check them in', () => {
		const waiting = { waiting: true, at: null, by: null, byId: null };
		const without = line({ checkIn: waiting });
		assert.ok(without.includes(en.checkIn.memberWaiting));
		assert.ok(!without.includes('<button'), 'not in your list: no button');
		assert.ok(line({ checkIn: waiting, waitingPerson: person() }).includes(`>${en.checkIn.memberCheckIn}</button>`));
		assert.ok(line({ checkIn: waiting, waitingPerson: person({ checkedBefore: true }) }).includes(`>${en.checkIn.memberLetIn}</button>`), 'checked before: no pictures');
		assert.ok(line({ checkIn: waiting, waitingPerson: person(), opening: true }).includes(`disabled="">${en.checkIn.opening}</button>`), 'while its facts load');
	});

	it('names who let them in, you included, and keeps the date when they are gone', () => {
		const at = AT.toISOString();
		assert.ok(line({ checkIn: { waiting: false, at, by: 'Dan', byId: DAN } }).includes('Checked in by you, '));
		assert.ok(line({ checkIn: { waiting: false, at, by: 'Dan', byId: DAN }, authUserId: JAKE }).includes('Checked in by Dan, '));
		assert.ok(line({ checkIn: { waiting: false, at, by: null, byId: null } }).includes('Checked in '));
		assert.ok(!line({ checkIn: { waiting: false, at, by: null, byId: null } }).includes('{'), 'no placeholders left over');
	});
});
