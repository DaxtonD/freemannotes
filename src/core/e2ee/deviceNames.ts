// What a device is called in the check between two of your devices: "Windows · Chrome". Worked out
// from the app's own device label ("windows-chrome-1920x1080") or app device id
// ("fp-windows-chrome-1920x1080-<hash>"), which start the same way.
//
// Only ever a description, never proof: the asking device says what it is, and anyone signed in as
// you could say anything. The pictures are the proof (encrypted-workspaces-plan.md, decision 51).

import { getDeviceLabel } from '../deviceId';

const SYSTEMS: Record<string, string> = { android: 'Android', ios: 'iOS', macos: 'Mac', windows: 'Windows', linux: 'Linux' };
const BROWSERS: Record<string, string> = { edge: 'Edge', opera: 'Opera', firefox: 'Firefox', chrome: 'Chrome', safari: 'Safari' };
const LABEL_START = /^(?:fp-)?(android|ios|macos|windows|linux)-(edge|opera|firefox|chrome|safari)(?:-|$)/;

/** "Windows · Chrome", or null when the label doesn't say (an old id, an unknown browser). */
export function describeDevice(labelOrDeviceId: string): string | null {
	const match = LABEL_START.exec(String(labelOrDeviceId || '').trim().toLowerCase());
	return match ? `${SYSTEMS[match[1]]} · ${BROWSERS[match[2]]}` : null;
}

/** This device's name for a request, or '' when it can't tell: the other device then says "a device". */
export function thisDeviceName(): string {
	try {
		return describeDevice(getDeviceLabel()) ?? '';
	} catch {
		return '';
	}
}
