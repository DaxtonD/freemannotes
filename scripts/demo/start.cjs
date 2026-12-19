'use strict';

// npm run demo: opens the demo copy of the app until you press Ctrl+C.

const os = require('node:os');
const { DEMO_DB, DEMO_PORT, DEMO_URL, databaseExists } = require('./demoEnv.cjs');
const { startDemoServer, requireBuild } = require('./server.cjs');

function homeNetworkAddress() {
	const found = Object.values(os.networkInterfaces()).flat()
		.find((address) => address && address.family === 'IPv4' && !address.internal && address.address.startsWith('192.168.'));
	return found ? `http://${found.address}:${DEMO_PORT}` : null;
}

async function main() {
	if (!(await databaseExists(DEMO_DB))) throw new Error('The demo is empty. Fill it with: npm run demo:fill');
	const built = requireBuild();
	const server = await startDemoServer({ stdio: 'inherit' });
	const phone = homeNetworkAddress();
	console.log(`\nDemo:      ${DEMO_URL}`);
	if (phone) console.log(`Phone:     ${phone}  (same Wi-Fi; runs in the browser, not as an installed app)`);
	console.log('Accounts:  demo-data/GUIDE.md');
	console.log(`Build:     ${built.toLocaleString()}`);
	console.log('Ctrl+C stops it.\n');
	server.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((error) => {
	console.error(`\n${error.message}`);
	process.exit(1);
});
