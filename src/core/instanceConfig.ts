// Instance-wide settings a self-hosted deployment's admin controls via env
// vars (IMAGE_CAPTURE_MAX_DIMENSION_PX / IMAGE_CAPTURE_JPEG_QUALITY / DOCUMENT_UPLOAD_MAX_MB — see
// server/noteMediaRouter.js). There's no DB row or admin UI for these by
// design: a deployment sizes them once for its own storage/bandwidth budget
// and user count, not something that needs to change at runtime. The client
// fetches the effective values once per session (persisted to localStorage so
// a returning session doesn't wait on a network round-trip before the first
// photo capture) rather than hardcoding a value that can't vary per instance.

const INSTANCE_CONFIG_CACHE_KEY = 'freemannotes.instanceConfig.v1';

const DEFAULT_IMAGE_CAPTURE_MAX_DIMENSION_PX = 2560;
const DEFAULT_IMAGE_CAPTURE_JPEG_QUALITY = 0.82;
// The server's own default for DOCUMENT_UPLOAD_MAX_MB, until /api/config says otherwise.
const DEFAULT_DOCUMENT_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

type InstanceConfig = {
	imageCaptureMaxDimensionPx: number;
	imageCaptureJpegQuality: number;
	/** The server has Gotenberg (GOTENBERG_URL), so office files get a PDF copy. */
	documentConversion: boolean;
	/** Largest document the server accepts (DOCUMENT_UPLOAD_MAX_MB). */
	documentUploadMaxBytes: number;
	/**
	 * The server makes new encrypted workspaces (ENCRYPTED_WORKSPACES, server/encryptionSwitch.js).
	 * False until it says so: encryption isn't finished, and a server that never answered offers no
	 * switch. It only decides whether the switch is offered; the server is what refuses.
	 */
	encryptedWorkspaces: boolean;
	/**
	 * Whether the server pushes to each kind of device. Null until it has said: nothing offers to
	 * turn notifications on where it might only fail.
	 */
	pushPlatforms: PushPlatforms | null;
};

export type PushPlatforms = { WEB: boolean; ANDROID: boolean; IOS: boolean };

const defaultConfig: InstanceConfig = {
	imageCaptureMaxDimensionPx: DEFAULT_IMAGE_CAPTURE_MAX_DIMENSION_PX,
	imageCaptureJpegQuality: DEFAULT_IMAGE_CAPTURE_JPEG_QUALITY,
	documentConversion: false,
	documentUploadMaxBytes: DEFAULT_DOCUMENT_UPLOAD_MAX_BYTES,
	encryptedWorkspaces: false,
	pushPlatforms: null,
};

const positiveNumber = (value: unknown, fallback: number): number => (
	typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
);

function readPushPlatforms(value: unknown): PushPlatforms | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	return { WEB: record.WEB === true, ANDROID: record.ANDROID === true, IOS: record.IOS === true };
}

function readPersistedConfig(): InstanceConfig | null {
	try {
		if (typeof localStorage === 'undefined') return null;
		const raw = localStorage.getItem(INSTANCE_CONFIG_CACHE_KEY);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object') return null;
		const { imageCaptureMaxDimensionPx, imageCaptureJpegQuality } = parsed as Partial<InstanceConfig>;
		if (typeof imageCaptureMaxDimensionPx !== 'number' || typeof imageCaptureJpegQuality !== 'number') return null;
		return {
			imageCaptureMaxDimensionPx,
			imageCaptureJpegQuality,
			documentConversion: (parsed as { documentConversion?: unknown }).documentConversion === true,
			documentUploadMaxBytes: positiveNumber((parsed as { documentUploadMaxBytes?: unknown }).documentUploadMaxBytes, DEFAULT_DOCUMENT_UPLOAD_MAX_BYTES),
			encryptedWorkspaces: (parsed as { encryptedWorkspaces?: unknown }).encryptedWorkspaces === true,
			pushPlatforms: readPushPlatforms((parsed as { pushPlatforms?: unknown }).pushPlatforms),
		};
	} catch {
		return null;
	}
}

function writePersistedConfig(config: InstanceConfig): void {
	try {
		if (typeof localStorage === 'undefined') return;
		localStorage.setItem(INSTANCE_CONFIG_CACHE_KEY, JSON.stringify(config));
	} catch {
		// Best effort only.
	}
}

let cachedConfig: InstanceConfig = readPersistedConfig() ?? defaultConfig;
let fetchStarted = false;

function ensureInstanceConfigLoaded(): void {
	if (fetchStarted || typeof fetch !== 'function') return;
	fetchStarted = true;
	void (async () => {
		try {
			const response = await fetch('/api/config', { credentials: 'include' });
			if (!response.ok) return;
			const data: unknown = await response.json();
			if (!data || typeof data !== 'object') return;
			const { imageCaptureMaxDimensionPx, imageCaptureJpegQuality } = data as Partial<InstanceConfig>;
			const next: InstanceConfig = {
				imageCaptureMaxDimensionPx: typeof imageCaptureMaxDimensionPx === 'number' && imageCaptureMaxDimensionPx > 0
					? imageCaptureMaxDimensionPx
					: defaultConfig.imageCaptureMaxDimensionPx,
				imageCaptureJpegQuality: typeof imageCaptureJpegQuality === 'number' && imageCaptureJpegQuality > 0
					? imageCaptureJpegQuality
					: defaultConfig.imageCaptureJpegQuality,
				documentConversion: (data as { documentConversion?: unknown }).documentConversion === true,
				documentUploadMaxBytes: positiveNumber((data as { documentUploadMaxBytes?: unknown }).documentUploadMaxBytes, DEFAULT_DOCUMENT_UPLOAD_MAX_BYTES),
				encryptedWorkspaces: (data as { encryptedWorkspaces?: unknown }).encryptedWorkspaces === true,
				pushPlatforms: readPushPlatforms((data as { pushPlatforms?: unknown }).pushPlatforms),
			};
			cachedConfig = next;
			writePersistedConfig(next);
		} catch {
			// Offline, unauthenticated, or the request otherwise failed — keep
			// using the cached/default value. fetchStarted intentionally stays
			// true so a failure doesn't retry on every photo capture in this
			// session; the next full page load tries again.
		}
	})();
}

export function getImageCaptureMaxDimensionPx(): number {
	ensureInstanceConfigLoaded();
	return cachedConfig.imageCaptureMaxDimensionPx;
}

export function getImageCaptureJpegQuality(): number {
	ensureInstanceConfigLoaded();
	return cachedConfig.imageCaptureJpegQuality;
}

export function getDocumentConversionEnabled(): boolean {
	ensureInstanceConfigLoaded();
	return cachedConfig.documentConversion;
}

export function getDocumentUploadMaxBytes(): number {
	ensureInstanceConfigLoaded();
	return cachedConfig.documentUploadMaxBytes;
}

/** Whether to offer "Encrypt it" for a new workspace. The server refuses one anyway when it's off. */
export function getEncryptedWorkspacesEnabled(): boolean {
	ensureInstanceConfigLoaded();
	return cachedConfig.encryptedWorkspaces;
}

/** Whether the server pushes to this kind of device; null while it has never said. */
export function getPushWorksOn(platform: keyof PushPlatforms): boolean | null {
	ensureInstanceConfigLoaded();
	return cachedConfig.pushPlatforms ? cachedConfig.pushPlatforms[platform] : null;
}
