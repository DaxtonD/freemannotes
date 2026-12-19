'use strict';

// Settings for the demo copy of the app (made-up people and notes, for screenshots).
//
// The demo borrows the database server from .env and nothing else. That server also holds the dev
// and live databases, and the login in .env can drop any of them, so the two database names the
// demo may touch are constants in this file and everything that drops or copies goes through
// assertDemoDatabase(). Do not make the names configurable.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const DEMO_DIR = path.join(ROOT, 'demo-data');
const DEMO_UPLOADS = path.join(DEMO_DIR, 'uploads');
const SAVED_UPLOADS = path.join(DEMO_DIR, 'uploads-saved');
const SECRETS_FILE = path.join(DEMO_DIR, 'secrets.json');
const GUIDE_FILE = path.join(DEMO_DIR, 'GUIDE.md');
// What fill.cjs made, so anything else in the demo can be recognised as added by hand.
const RECORD_FILE = path.join(DEMO_DIR, 'filled.json');
const SAVED_RECORD_FILE = path.join(DEMO_DIR, 'filled-saved.json');

const DEMO_DB = 'freemandemo';
const SAVED_DB = 'freemandemo_saved';
const ALLOWED_DATABASES = new Set([DEMO_DB, SAVED_DB]);

// Not 27017: that one is MongoDB on the dev PC.
const DEMO_PORT = 27030;
const DEMO_URL = `http://localhost:${DEMO_PORT}`;

function assertDemoDatabase(name) {
	if (!ALLOWED_DATABASES.has(name)) {
		throw new Error(`Refusing to touch database "${name}": the demo only ever uses ${[...ALLOWED_DATABASES].join(' and ')}.`);
	}
	return name;
}

/** The database server from .env, pointed at the given database. */
function serverUrlFor(databaseName) {
	const fromFile = require('dotenv').parse(fs.readFileSync(path.join(ROOT, '.env')));
	const source = String(fromFile.DATABASE_URL || '').trim();
	if (!source) throw new Error('No DATABASE_URL in .env, so there is no database server to put the demo on.');
	const url = new URL(source);
	url.pathname = `/${databaseName}`;
	return url.toString();
}

function demoDatabaseUrl() {
	return serverUrlFor(assertDemoDatabase(DEMO_DB));
}

/** A password and signing secret made once per machine. They live in demo-data/, which git ignores. */
function readSecrets() {
	try {
		const saved = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
		if (saved.password && saved.jwtSecret) return saved;
	} catch {
		// First run.
	}
	const secrets = {
		password: `Campfire-${crypto.randomInt(1000, 9999)}`,
		jwtSecret: crypto.randomBytes(32).toString('hex'),
	};
	fs.mkdirSync(DEMO_DIR, { recursive: true });
	fs.writeFileSync(SECRETS_FILE, `${JSON.stringify(secrets, null, 2)}\n`);
	return secrets;
}

/**
 * The environment the demo server runs with. Everything .env sets that could reach a real person or
 * a real instance is blanked here. An empty string is enough: dotenv never replaces a key that is
 * already present.
 */
function demoEnv() {
	fs.mkdirSync(DEMO_UPLOADS, { recursive: true });
	return {
		...process.env,
		NODE_ENV: 'production',
		HOST: '0.0.0.0',
		PORT: String(DEMO_PORT),
		APP_URL: DEMO_URL,
		DATABASE_URL: demoDatabaseUrl(),
		DB_SCHEMA_SYNC: 'deploy',
		REDIS_URL: '',
		UPLOAD_DIR: DEMO_UPLOADS,
		AUTH_JWT_SECRET: readSecrets().jwtSecret,
		// Browsers share localhost cookies between ports, so the stock name would sign you out of the
		// dev app every time you signed in to the demo.
		AUTH_COOKIE_NAME: 'freemannotes_demo_session',
		AUTH_COOKIE_SECURE: 'false',
		AUTH_ALLOW_REGISTER: 'true',
		DEBUG_LOGGING: '0',
		SMTP_HOST: '',
		SMTP_USER: '',
		SMTP_PASS: '',
		VAPID_PUBLIC_KEY: '',
		VAPID_PRIVATE_KEY: '',
		FCM_PROJECT_ID: '',
		FCM_CLIENT_EMAIL: '',
		FCM_PRIVATE_KEY: '',
		WEB_NOTIFICATION_MODE: 'off',
		ANDROID_NOTIFICATION_MODE: 'off',
		IOS_NOTIFICATION_MODE: 'off',
	};
}

/** Runs one job on the server's own "postgres" database, where databases are made and dropped. */
async function withAdminClient(job) {
	const client = new Client({ connectionString: serverUrlFor('postgres') });
	await client.connect();
	try {
		return await job(client);
	} finally {
		await client.end();
	}
}

async function databaseExists(name) {
	assertDemoDatabase(name);
	return withAdminClient(async (client) => {
		const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
		return found.rowCount > 0;
	});
}

async function dropDatabase(name) {
	assertDemoDatabase(name);
	await withAdminClient((client) => client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
}

/** Makes `to` an exact copy of `from`, replacing whatever `to` held. */
async function copyDatabase(from, to) {
	assertDemoDatabase(from);
	assertDemoDatabase(to);
	if (from === to) throw new Error('Cannot copy a database onto itself.');
	await dropDatabase(to);
	await withAdminClient((client) => client.query(`CREATE DATABASE "${to}" TEMPLATE "${from}"`));
}

async function isDemoServerUp() {
	try {
		const response = await fetch(`http://127.0.0.1:${DEMO_PORT}/healthz`, { signal: AbortSignal.timeout(2000) });
		return response.ok;
	} catch {
		return false;
	}
}

module.exports = {
	ROOT,
	DEMO_DIR,
	DEMO_UPLOADS,
	SAVED_UPLOADS,
	GUIDE_FILE,
	RECORD_FILE,
	SAVED_RECORD_FILE,
	DEMO_DB,
	SAVED_DB,
	DEMO_PORT,
	DEMO_URL,
	assertDemoDatabase,
	demoDatabaseUrl,
	demoEnv,
	readSecrets,
	databaseExists,
	dropDatabase,
	copyDatabase,
	isDemoServerUp,
};
