'use strict';

// Encryption asks people to turn on notifications at the end of its own flows (plan decision 65,
// canvas board 16): src/core/pushHere.ts decides, from the device alone, and
// src/components/Encryption/TurnOnNotifications.tsx draws it in four places.
//
// Run individually:  node --test tests/encryption-notify.test.js

require('ts-node/register/transpile-only');

const path = require('node:path');
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

// network.ts reads import.meta (debugLogger), which plain Node can't load; nothing here fetches.
const networkPath = path.join(__dirname, '..', 'src', 'core', 'network.ts');
require.cache[networkPath] = { id: networkPath, filename: networkPath, loaded: true, exports: { fetchWithTimeout: async () => { throw new Error('no network in this test'); } } };

const store = new Map();
const localStorage = {
	getItem: (key) => (store.has(key) ? store.get(key) : null),
	setItem: (key, value) => { store.set(key, String(value)); },
	removeItem: (key) => { store.delete(key); },
};
const DEVICE = 'device-1';
const CONFIG = JSON.stringify({ imageCaptureMaxDimensionPx: 2560, imageCaptureJpegQuality: 0.82, pushPlatforms: { WEB: true, ANDROID: true, IOS: true } });
function resetStorage() {
	store.clear();
	store.set('freemannotes.deviceId', DEVICE);
	store.set('freemannotes.instanceConfig.v1', CONFIG);
}
resetStorage();
globalThis.localStorage = localStorage;
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64', maxTouchPoints: 0, serviceWorker: {} }, configurable: true });
globalThis.window = { localStorage, navigator: globalThis.navigator, PushManager: function PushManager() {}, matchMedia: () => ({ matches: false }) };
globalThis.Notification = { permission: 'default' };
// The config as last cached is what decides: nothing fetches it here.
globalThis.fetch = undefined;

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const en = require('../src/locales/en.json');
const pushHere = require('../src/core/pushHere.ts');
const { TurnOnNotifications } = require('../src/components/Encryption/TurnOnNotifications.tsx');
const { EncryptedWorkspaceReady } = require('../src/components/Encryption/EncryptedWorkspaceReady.tsx');
const { WaitingToBeCheckedIn } = require('../src/components/Encryption/WaitingToBeCheckedIn.tsx');

const t = (key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), en) ?? key;
const card = (place, extra = {}) => renderToStaticMarkup(React.createElement(TurnOnNotifications, { t, place, ...extra }));

beforeEach(() => {
	resetStorage();
	globalThis.Notification.permission = 'default';
});

describe('whether to ask', () => {
	const base = { pushWorks: true, supported: true, ios: false, iosInstalled: false, permission: 'default', rememberedOn: null };
	it('asks only where it would work and they are off', () => {
		assert.equal(pushHere.pushOfferFor(base), 'offer');
		assert.equal(pushHere.pushOfferFor({ ...base, pushWorks: false }), 'hidden', 'the server sends email or nothing');
		assert.equal(pushHere.pushOfferFor({ ...base, pushWorks: null }), 'hidden', 'the server never said');
		assert.equal(pushHere.pushOfferFor({ ...base, supported: false }), 'hidden', 'this browser cannot push');
		assert.equal(pushHere.pushOfferFor({ ...base, permission: 'unsupported' }), 'hidden');
	});
	it('says so when blocked, and points iPhones at the Home Screen', () => {
		assert.equal(pushHere.pushOfferFor({ ...base, permission: 'denied' }), 'blocked');
		assert.equal(pushHere.pushOfferFor({ ...base, ios: true, iosInstalled: false, supported: false }), 'home-screen');
		assert.equal(pushHere.pushOfferFor({ ...base, ios: true, iosInstalled: true }), 'offer');
	});
	it('counts allowed as on, unless this device turned them off', () => {
		assert.equal(pushHere.pushOfferFor({ ...base, permission: 'granted' }), 'hidden', 'allowed before this was kept');
		assert.equal(pushHere.pushOfferFor({ ...base, permission: 'granted', rememberedOn: true }), 'hidden');
		assert.equal(pushHere.pushOfferFor({ ...base, permission: 'granted', rememberedOn: false }), 'offer');
	});
	it('remembers what this device did, and that the flows asked', () => {
		assert.equal(pushHere.readPushHere(DEVICE), null);
		pushHere.rememberPushHere(DEVICE, false);
		assert.equal(pushHere.readPushHere(DEVICE), false);
		pushHere.rememberPushHere(DEVICE, true);
		assert.equal(pushHere.readPushHere(DEVICE), true);
		assert.equal(pushHere.shouldAskAboutPushInFlow(DEVICE), true);
		pushHere.markEncryptionAskedAboutPush(DEVICE);
		assert.equal(pushHere.shouldAskAboutPushInFlow(DEVICE), false);
	});
});

describe('the card', () => {
	it('joining: names who checks them in and the workspace, with Not now and Turn on', () => {
		const html = card('joining', { workspaceName: 'Family', personName: 'Dan' });
		assert.ok(html.includes(`>${en.checkIn.notifyJoiningTitle}<`));
		assert.ok(html.includes('So you hear when Dan starts checking you in, and when someone new is let into Family'));
		assert.ok(html.includes(`>${en.checkIn.notifyNotNow}</button>`));
		assert.ok(html.includes(`>${en.checkIn.notifyTurnOn}</button>`));
	});

	it('the flows ask once; Preferences keeps asking until they are on', () => {
		pushHere.markEncryptionAskedAboutPush(DEVICE);
		for (const place of ['joining', 'made', 'device']) assert.equal(card(place, { workspaceName: 'Family' }), '', place);
		assert.ok(card('prefs').includes(`>${en.checkIn.notifyOffTitle}<`));
	});

	it('nothing where they are on already', () => {
		globalThis.Notification.permission = 'granted';
		for (const place of ['joining', 'made', 'device', 'prefs']) assert.equal(card(place), '', place);
	});

	it('blocked: says where to change it, and offers nothing it cannot do', () => {
		globalThis.Notification.permission = 'denied';
		const html = card('prefs');
		assert.ok(html.includes(`>${en.checkIn.notifyBlockedTitle}<`));
		assert.ok(!html.includes('<button'), 'the app cannot ask again');
		assert.ok(card('joining', { workspaceName: 'Family' }).includes(`>${en.checkIn.notifyNotNow}</button>`), 'but the waiting panel can put it away');
	});

	it('"Family is ready" carries the card, and Done', () => {
		const html = renderToStaticMarkup(React.createElement(EncryptedWorkspaceReady, { t, name: 'Family', onDone: () => {} }));
		assert.ok(html.includes('>Family is ready<'));
		assert.ok(html.includes("You&#x27;ll hear when someone is let into Family"));
		assert.ok(html.includes(`>${en.common.done}</button>`));
	});

	it('the waiting panel shows it while waiting, and not once the check has started', () => {
		const props = { t, workspaceName: 'Family', askedName: 'Dan', holderName: null, online: true, needsSetUp: false, unreachable: false, onSetUp() {}, onConfirm() {}, onTryAgain() {}, notify: React.createElement('aside', null, 'NOTIFY') };
		assert.ok(renderToStaticMarkup(React.createElement(WaitingToBeCheckedIn, { ...props, state: null })).includes('NOTIFY'));
		assert.ok(!renderToStaticMarkup(React.createElement(WaitingToBeCheckedIn, { ...props, state: { stage: 'answered' } })).includes('NOTIFY'));
	});
});
