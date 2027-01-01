'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// authRouter.js — Authentication REST API (register/login/logout/me).
//
// Endpoints:
//   - POST /api/auth/register  (creates user + personal workspace; sets session)
//   - POST /api/auth/login     (verifies password; sets session)
//   - POST /api/auth/logout    (clears session cookie)
//   - GET  /api/auth/me        (returns current user + workspaceId; may refresh cookie)
//
// Key behaviors and invariants:
//   - First-ever registered user is bootstrapped as global ADMIN. This prevents
//     a fresh install from getting locked out of admin functionality.
//   - Single-user installs auto-promote the only user to ADMIN on login/me.
//     This provides resilience if the DB role is accidentally reset.
//   - Admin-issued registration invite tokens can authorize a single signup even
//     when AUTH_ALLOW_REGISTER=false, so operators do not need a server restart
//     just to onboard one user.
//   - All endpoints are cookie-authenticated; CSRF mitigation is enforced via
//     `enforceSameOrigin` for state-changing requests.
//   - Wrong passwords are limited per account and per address (loginGuard.js), the rest per address.
//
// Security notes:
//   - Passwords are stored as bcrypt hashes (bcryptjs).
//   - Session is a signed JWT stored in an HttpOnly cookie.
//   - The session token includes only identifiers (userId/role/workspaceId).
//
// Operational notes:
//   - This router expects Prisma models: user, workspace, workspaceMember,
//     userPreference.
// ─────────────────────────────────────────────────────────────────────────────

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { clientAddresses } = require('./clientAddress');
const { isValidEmail } = require('./emailAddress');
const { readJsonBody: readBody } = require('./jsonBody');
const { readKnownDevice, rememberDevice } = require('./knownDevice');
const { loginGuard } = require('./loginGuard');
const { createRateLimiter } = require('./rateLimit');
const { isSmtpConfigured, sendNotificationEmail } = require('./mailer');
const {
	appendSetCookie,
	baseUrlFromRequest,
	makeClearSessionCookie,
	makeSessionCookie,
	SESSION_IS_NON_EXPIRING,
	signSession,
	getSessionFromRequest,
	isSecureRequest,
	enforceSameOrigin,
} = require('./auth');
const {
	findFirstLiveWorkspaceMembership,
	findLastActiveWorkspaceId,
	resolveLiveWorkspaceId,
} = require('./workspaceAccess');
const { ensureSharedWithMeWorkspace } = require('./systemWorkspaces');
const { validatePassword } = require('./passwordPolicy');
const { endSessionsData, sessionsEnded } = require('./sessionState');
const { seedWelcomeNote } = require('./seedWelcomeNote');

const BCRYPT_ROUNDS = Number(process.env.AUTH_BCRYPT_ROUNDS || 12);
// Anyone may sign up only when this says so. The first account can always be made, so a new install
// works with nothing set; after that it takes AUTH_ALLOW_REGISTER=true or an invitation from an admin.
// It used to default to open, and the first account becomes the admin, so a new server on the
// internet was a race to register first.
const ALLOW_REGISTER = ['true', '1', 'yes'].includes(String(process.env.AUTH_ALLOW_REGISTER || '').trim().toLowerCase());
const PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1000;

/**
 * What to check a password against when there's no such account. Checking one is slow on purpose, and
 * answering straight away when there's nothing to check would say which addresses have an account.
 */
let decoyHash = null;
function getDecoyHash() {
	decoyHash ??= bcrypt.hash(crypto.randomBytes(16).toString('hex'), Number.isFinite(BCRYPT_ROUNDS) ? BCRYPT_ROUNDS : 12);
	return decoyHash;
}

const registerLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const forgotPasswordLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const resetPasswordLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
// Reset emails to one address, whoever asks. Without it anybody could fill somebody's inbox. The hour
// is how long a link lasts, so when this says no the newest one still works.
const resetEmailLimiter = createRateLimiter({ windowMs: PASSWORD_RESET_WINDOW_MS, max: 5 });

function jsonResponse(res, status, body) {
	if (res.writableEnded) return;
	const json = JSON.stringify(body);
	// If another handler already started the response (bug/edge-case),
	// avoid throwing ERR_HTTP_HEADERS_SENT.
	if (!res.headersSent) {
		res.writeHead(status, {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		});
	}
	try {
		res.end(json);
	} catch {
		// ignore
	}
}

/**
 * Too many tries. The app has its own words for each of these and says when to try again
 * (src/core/authRefusal.ts). The words here are for anything else.
 */
const TOO_MANY = {
	WRONG_PASSWORDS: 'Too many wrong passwords for this account. Try again later, or reset your password.',
	WRONG_PASSWORDS_HERE: 'Too many wrong passwords. Try again later, or reset your password.',
	TOO_MANY_ATTEMPTS: 'Too many attempts. Try again later.',
	RESET_EMAILS_SENT: 'We have sent several reset emails already. The newest one works, or try again later.',
};

// What loginGuard.js turned an attempt down for.
const SIGN_IN_REFUSALS = { account: 'WRONG_PASSWORDS', browser: 'WRONG_PASSWORDS_HERE', address: 'TOO_MANY_ATTEMPTS' };

function tooMany(res, code, retryAfterMs) {
	const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
	if (!res.headersSent) res.setHeader('Retry-After', String(retryAfterSeconds));
	jsonResponse(res, 429, { error: TOO_MANY[code], code, retryAfterSeconds });
}

// Nobody has to be signed in to send us one of these, and the longest is a name, an email address and
// a password.
const readJsonBody = (req) => readBody(req, { maxBytes: 16 * 1024 });

function normalizeEmail(input) {
	return String(input || '').trim().toLowerCase();
}

function sha256(value) {
	return crypto.createHash('sha256').update(String(value)).digest('hex');
}

async function resolveRegistrationInvite(prisma, rawToken) {
	const token = String(rawToken || '').trim();
	if (!token) return null;
	const tokenHash = sha256(token);
	return prisma.userRegistrationInviteToken.findUnique({
		where: { tokenHash },
		select: {
			id: true,
			email: true,
			expiresAt: true,
			usedAt: true,
		},
	});
}

function buildPasswordResetUrl(req, token) {
	const appUrl = String(process.env.APP_URL || '').trim().replace(/\/$/, '');
	const base = appUrl || baseUrlFromRequest(req);
	return `${base}/?resetPassword=${encodeURIComponent(token)}`;
}

function buildPasswordResetEmailHtml({ name, resetUrl }) {
	const safeName = String(name || '').trim();
	const greeting = safeName ? `Hello ${safeName},` : 'Hello,';
	return `<!doctype html>
<html>
	<body style="margin:0;padding:24px;background:#eef2f7;font-family:Segoe UI,Arial,sans-serif;color:#152033;">
		<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #d8e0ea;box-shadow:0 18px 50px rgba(17,24,39,0.08);">
			<tr>
				<td style="padding:28px 32px;background:linear-gradient(135deg,#18253f 0%,#284a77 55%,#5e8bc2 100%);color:#ffffff;">
					<div style="font-size:12px;font-weight:700;letter-spacing:0.22em;text-transform:uppercase;opacity:0.84;">FreemanNotes</div>
					<h1 style="margin:12px 0 0;font-size:28px;line-height:1.15;">Reset your password</h1>
					<p style="margin:12px 0 0;font-size:15px;line-height:1.55;max-width:460px;opacity:0.92;">Use the secure link below to choose a new password for your FreemanNotes account.</p>
				</td>
			</tr>
			<tr>
				<td style="padding:28px 32px 8px;">
					<p style="margin:0 0 18px;font-size:15px;line-height:1.6;">${greeting}</p>
					<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">We received a password reset request for your FreemanNotes account. This link expires in 1 hour.</p>
					<div style="padding:0 0 24px;">
						<a href="${resetUrl}" style="display:inline-block;background:#264b79;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 22px;border-radius:999px;">Reset password</a>
					</div>
					<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#64748b;word-break:break-all;">If the button does not open, copy this link into your browser:<br>${resetUrl}</p>
				</td>
			</tr>
			<tr>
				<td style="padding:0 32px 28px;color:#64748b;font-size:13px;line-height:1.6;">
					If you did not request this reset, you can ignore this email. Your current password will remain unchanged.
				</td>
			</tr>
		</table>
	</body>
</html>`;
}

function createApiAuthRouter({ prisma }) {
	const LEGACY_DEVICE_ID = 'legacy';
	function normalizeDeviceId(raw) {
		if (typeof raw !== 'string') return LEGACY_DEVICE_ID;
		const id = raw.trim();
		if (!id) return LEGACY_DEVICE_ID;
		if (id.length > 120) return LEGACY_DEVICE_ID;
		return id;
	}
	/**
	 * @param {import('http').IncomingMessage} req
	 * @param {import('http').ServerResponse} res
	 */
	function handleRequest(req, res) {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;
		const method = req.method || 'GET';

		// CSRF mitigation for cookie-based auth.
		if (!enforceSameOrigin(req, res)) return true;

		// ── POST /api/auth/register ──────────────────────────────────────
		if (pathname === '/api/auth/register' && method === 'POST') {
			const attempt = registerLimiter.takeRequest(req);
			if (!attempt.ok) {
				tooMany(res, 'TOO_MANY_ATTEMPTS', attempt.retryAfterMs);
				return true;
			}

			(async () => {
				try {
					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const email = normalizeEmail(body.email);
					const name = String(body.name || '').trim();
					const password = String(body.password || '');
					const inviteToken = String(body.inviteToken || '').trim();
					// BCP-47 locale selected by the user on the register screen.
					// Used to seed the welcome note in the user's language.
					const registerLocale = String(body.locale || 'en').trim() || 'en';

					if (!email || !isValidEmail(email)) {
						jsonResponse(res, 400, { error: 'Invalid email' });
						return;
					}
					if (!name || name.length < 1 || name.length > 120) {
						jsonResponse(res, 400, { error: 'Invalid name' });
						return;
					}
					const passwordError = validatePassword(password, { email, name });
					if (passwordError) {
						jsonResponse(res, 400, passwordError);
						return;
					}

					const registrationInvite = inviteToken
						? await resolveRegistrationInvite(prisma, inviteToken)
						: null;
					// A valid admin-issued invite is the only runtime bypass for disabled public
					// registration. That keeps signup closed by default without requiring restarts
					// whenever an admin needs to onboard one specific email address.
					if (!ALLOW_REGISTER && !registrationInvite && (await prisma.user.count()) > 0) {
						jsonResponse(res, 403, {
							error: "This server isn't taking new sign-ups. Ask the person who runs it for an invitation.",
							code: 'REGISTRATION_CLOSED',
						});
						return;
					}
					if (inviteToken) {
						if (!registrationInvite || registrationInvite.usedAt || registrationInvite.expiresAt.getTime() < Date.now()) {
							jsonResponse(res, 400, { error: 'This registration invite is invalid or has expired' });
							return;
						}
						if (normalizeEmail(registrationInvite.email) !== email) {
							jsonResponse(res, 403, { error: 'Invite email does not match the requested email' });
							return;
						}
					}

					const existing = await prisma.user.findUnique({ where: { email } });
					if (existing) {
						jsonResponse(res, 409, { error: 'Email already registered' });
						return;
					}

					const passwordHash = await bcrypt.hash(password, Number.isFinite(BCRYPT_ROUNDS) ? BCRYPT_ROUNDS : 12);

					const result = await prisma.$transaction(async (tx) => {
						const existingUsers = await tx.user.count();
						const role = existingUsers === 0 ? 'ADMIN' : 'USER';
						// Shown to whoever checks this person into an encrypted workspace ("Account made
						// Jan 1, 2027, by signing up"), so it says only what happened here.
						const createdVia = existingUsers === 0 ? 'first-account' : registrationInvite ? 'invitation' : 'sign-up';
						const user = await tx.user.create({
							data: { email, name, passwordHash, role, createdVia },
							select: { id: true, email: true, name: true, role: true, disabled: true, createdAt: true },
						});

						// Workspace names are globally unique in the DB schema.
						// Using the full user UUID guarantees uniqueness while staying human-readable.
						// IMPORTANT: Always set systemKind = 'PERSONAL' at creation so new users are
						// identified canonically without relying on the legacy UUID-name pattern.
						// The name pattern is kept as a display fallback only (see workspaceDisplay.ts).
						const workspaceName = `Personal (${user.id})`;
						const workspace = await tx.workspace.create({
							data: { name: workspaceName, ownerUserId: user.id, systemKind: 'PERSONAL' },
							select: { id: true, name: true },
						});

						await tx.workspaceMember.create({
							data: { userId: user.id, workspaceId: workspace.id, role: 'OWNER' },
						});

						await ensureSharedWithMeWorkspace(tx, user.id);

						await tx.userPreference.create({
							data: { userId: user.id, deleteAfterDays: 30 },
						});

						if (registrationInvite) {
							// Consume the accepted invite and retire any sibling invites for the same
							// email because the account now exists and no extra bypass is needed.
							const consumedAt = new Date();
							await tx.userRegistrationInviteToken.updateMany({
								where: {
									email,
									usedAt: null,
								},
								data: { usedAt: consumedAt },
							});
						}

						return { user, workspace };
					});

					// Seed welcome note — non-fatal if it fails
					try {
						await seedWelcomeNote(prisma, result.workspace.id, registerLocale);
					} catch (seedErr) {
						console.warn('[auth] welcome note seeding failed (non-fatal):', seedErr?.message);
					}

					const secure = isSecureRequest(req);
					const knownDeviceId = rememberDevice(req, res, result.user.id);
					const sessionJwt = signSession({
						userId: result.user.id,
						role: result.user.role,
						workspaceId: result.workspace.id,
						kd: knownDeviceId,
					});
					appendSetCookie(res, makeSessionCookie(sessionJwt, { secure }));

					jsonResponse(res, 201, {
						user: {
							id: result.user.id,
							email: result.user.email,
							name: result.user.name,
							role: result.user.role,
						},
						workspace: result.workspace,
					});
				} catch (err) {
					console.error('[auth] register error:', err);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── POST /api/auth/login ─────────────────────────────────────────
		if (pathname === '/api/auth/login' && method === 'POST') {
			(async () => {
				try {
					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const email = normalizeEmail(body.email);
					const password = String(body.password || '');
					if (!email || !isValidEmail(email) || !password) {
						jsonResponse(res, 400, { error: 'Invalid credentials' });
						return;
					}

					let user = await prisma.user.findUnique({
						where: { email },
						select: {
							id: true,
							email: true,
							name: true,
							role: true,
							disabled: true,
							passwordHash: true,
						},
					});

					const attempt = loginGuard.begin(req, { userId: user?.id, email });
					if (!attempt.ok) {
						tooMany(res, SIGN_IN_REFUSALS[attempt.because], attempt.retryAfterMs);
						return;
					}

					const matches = await bcrypt.compare(password, user ? user.passwordHash : await getDecoyHash());
					if (!matches || !user || user.disabled) {
						// Somebody who runs a server can check here that it sees who's really asking
						// (DEPLOYMENT.md, "Who a request is from"). Not what they typed: people type
						// their password in the wrong box.
						console.warn('[auth] sign-in failed', JSON.stringify({ from: clientAddresses(req), userId: user?.id ?? null }));
						jsonResponse(res, 401, { error: 'Invalid credentials' });
						return;
					}
					attempt.succeeded();

					// Bootstrap: if this is a single-user install, ensure the only user is ADMIN.
					// This avoids locking the first user out of admin features.
					if (String(user.role || '').toUpperCase() !== 'ADMIN') {
						const totalUsers = await prisma.user.count();
						if (totalUsers === 1) {
							user = await prisma.user.update({
								where: { id: user.id },
								data: { role: 'ADMIN' },
								select: {
									id: true,
									email: true,
									name: true,
									role: true,
									disabled: true,
									passwordHash: true,
								},
							});
						}
					}

					await ensureSharedWithMeWorkspace(prisma, user.id);

					// Land them where they were, not in whichever workspace sorts first. The
					// cookie minted here is what the client boots with, so getting it right also
					// spares them a flash of the wrong workspace before /api/auth/me applies the
					// device preference. Login carries no device id, hence "last active
					// anywhere" rather than "last active on this device".
					const lastActiveWorkspaceId = await findLastActiveWorkspaceId(prisma, user.id);
					const membership = lastActiveWorkspaceId
						? { workspaceId: lastActiveWorkspaceId }
						: await findFirstLiveWorkspaceMembership(prisma, user.id, { workspaceId: true });

					if (!membership) {
						jsonResponse(res, 403, { error: 'User has no workspace' });
						return;
					}

					await prisma.user.update({
						where: { id: user.id },
						data: { lastLogin: new Date() },
					});

					const secure = isSecureRequest(req);
					const knownDeviceId = rememberDevice(req, res, user.id);
					const sessionJwt = signSession({
						userId: user.id,
						role: user.role,
						workspaceId: membership.workspaceId,
						kd: knownDeviceId,
					});
					appendSetCookie(res, makeSessionCookie(sessionJwt, { secure }));

					jsonResponse(res, 200, {
						user: { id: user.id, email: user.email, name: user.name, role: user.role },
						workspaceId: membership.workspaceId,
					});
				} catch (err) {
					console.error('[auth] login error:', err);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── POST /api/auth/forgot-password ───────────────────────────────
		if (pathname === '/api/auth/forgot-password' && method === 'POST') {
			// Said to everybody. Finding out halfway through meant an error for addresses that have an
			// account and "a link has been sent" for ones that don't.
			if (!isSmtpConfigured()) {
				jsonResponse(res, 503, { error: 'This server is not set up to send email. Ask the person who runs it to set a new password for you.', code: 'EMAIL_NOT_SET_UP' });
				return true;
			}
			const attempt = forgotPasswordLimiter.takeRequest(req);
			if (!attempt.ok) {
				tooMany(res, 'TOO_MANY_ATTEMPTS', attempt.retryAfterMs);
				return true;
			}

			(async () => {
				try {
					const body = await readJsonBody(req);
					const email = normalizeEmail(body?.email);
					if (!email || !isValidEmail(email)) {
						jsonResponse(res, 200, { ok: true, message: 'If the email exists, a reset link has been sent.' });
						return;
					}
					// Before looking the account up, so this says nothing about whether there is one.
					const resetEmail = resetEmailLimiter.take(email);
					if (!resetEmail.ok) {
						tooMany(res, 'RESET_EMAILS_SENT', resetEmail.retryAfterMs);
						return;
					}

					const user = await prisma.user.findUnique({
						where: { email },
						select: { id: true, name: true, email: true, disabled: true },
					});

					// The same answer at the same moment whether or not the address has an account.
					// Sending the email first made a real account's answer seconds slower, which gave it away.
					jsonResponse(res, 200, { ok: true, message: 'If the email exists, a reset link has been sent.' });

					if (user && !user.disabled) {
						const rawToken = crypto.randomBytes(32).toString('base64url');
						const tokenHash = sha256(rawToken);
						const expiresAt = new Date(Date.now() + PASSWORD_RESET_WINDOW_MS);

						await prisma.$transaction(async (tx) => {
							await tx.passwordResetToken.deleteMany({
								where: {
									userId: user.id,
									OR: [{ usedAt: null }, { expiresAt: { lt: new Date() } }],
								},
							});
							await tx.passwordResetToken.create({
								data: { userId: user.id, tokenHash, expiresAt },
							});
						});

						const resetUrl = buildPasswordResetUrl(req, rawToken);
						await sendNotificationEmail({
							to: user.email,
							subject: 'FreemanNotes password reset',
							text: [
								'FreemanNotes password reset',
								'',
								'We received a request to reset your password.',
								'This link expires in 1 hour.',
								'',
								resetUrl,
								'',
								'If you did not request this change, you can ignore this email.',
							].join('\n'),
							html: buildPasswordResetEmailHtml({ name: user.name, resetUrl }),
						});
					}
				} catch (err) {
					console.error('[auth] forgot-password error:', err);
					if (!res.headersSent) jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── POST /api/auth/reset-password ────────────────────────────────
		if (pathname === '/api/auth/reset-password' && method === 'POST') {
			const attempt = resetPasswordLimiter.takeRequest(req);
			if (!attempt.ok) {
				tooMany(res, 'TOO_MANY_ATTEMPTS', attempt.retryAfterMs);
				return true;
			}

			(async () => {
				try {
					const body = await readJsonBody(req);
					const token = String(body?.token || '').trim();
					const password = String(body?.password || '');
					if (!token) {
						jsonResponse(res, 400, { error: 'Reset token is required' });
						return;
					}
					const passwordError = validatePassword(password);
					if (passwordError) {
						jsonResponse(res, 400, passwordError);
						return;
					}

					const tokenHash = sha256(token);
					const resetToken = await prisma.passwordResetToken.findUnique({
						where: { tokenHash },
						select: { id: true, userId: true, expiresAt: true, usedAt: true },
					});
					if (!resetToken || resetToken.usedAt || resetToken.expiresAt.getTime() < Date.now()) {
						jsonResponse(res, 400, { error: 'This password reset link is invalid or has expired' });
						return;
					}

					const passwordHash = await bcrypt.hash(password, Number.isFinite(BCRYPT_ROUNDS) ? BCRYPT_ROUNDS : 12);
					await prisma.$transaction(async (tx) => {
						// Signs out every device, including the one somebody else has, which is usually
						// why you're resetting it.
						await tx.user.update({
							where: { id: resetToken.userId },
							data: { passwordHash, ...endSessionsData('SIGNED_OUT_PASSWORD_RESET') },
						});
						await tx.passwordResetToken.update({
							where: { tokenHash },
							data: { usedAt: new Date() },
						});
						await tx.passwordResetToken.deleteMany({
							where: {
								userId: resetToken.userId,
								id: { not: resetToken.id },
							},
						});
					});

					// Opening the link showed the account is theirs. If somebody is guessing at it, or
					// they'd been guessing themselves, they can still sign in from here.
					loginGuard.forgetAccount(resetToken.userId);
					sessionsEnded(resetToken.userId, 'SIGNED_OUT_PASSWORD_RESET');
					rememberDevice(req, res, resetToken.userId);

					jsonResponse(res, 200, { ok: true, message: 'Password updated successfully' });
				} catch (err) {
					console.error('[auth] reset-password error:', err);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── POST /api/auth/sign-out-others ───────────────────────────────
		// Every other device signed in to this account is signed out, and this one is handed a fresh
		// cookie so it stays in. Same-origin is enforced above, like every other change here.
		if (pathname === '/api/auth/sign-out-others' && method === 'POST') {
			(async () => {
				try {
					const session = req.auth;
					if (!session) {
						jsonResponse(res, 401, { error: 'Not signed in' });
						return;
					}
					await prisma.user.update({ where: { id: session.userId }, data: endSessionsData('SIGNED_OUT_ELSEWHERE') });
					// Before the sockets close, so this device's reconnect carries the new cookie.
					appendSetCookie(res, makeSessionCookie(signSession({
						userId: session.userId,
						role: session.role,
						workspaceId: session.workspaceId,
						kd: session.knownDeviceId || readKnownDevice(req, session.userId) || undefined,
					}), { secure: isSecureRequest(req) }));
					jsonResponse(res, 200, { ok: true });
					sessionsEnded(session.userId, 'SIGNED_OUT_ELSEWHERE');
				} catch (err) {
					console.error('[auth] sign-out-others error:', err);
					if (!res.headersSent) jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── POST /api/auth/change-password ───────────────────────────────
		// { currentPassword, newPassword }. Signed in AND knowing the current password: a session alone
		// (a phone left unlocked, a stolen cookie) can't lock the owner out. Wrong current passwords
		// count against the same per-account limit as signing in. On success every other device is
		// signed out (which also switches off access keys), any reset link still out there stops
		// working, this device gets a fresh cookie, and the account's email hears of it.
		if (pathname === '/api/auth/change-password' && method === 'POST') {
			(async () => {
				try {
					const session = req.auth;
					if (!session) {
						jsonResponse(res, 401, { error: 'Not signed in' });
						return;
					}
					const body = await readJsonBody(req);
					const currentPassword = String(body?.currentPassword || '');
					const newPassword = String(body?.newPassword || '');
					const user = await prisma.user.findUnique({
						where: { id: session.userId },
						select: { id: true, email: true, name: true, role: true, disabled: true, passwordHash: true },
					});
					if (!user || user.disabled) {
						jsonResponse(res, 403, { error: 'This account is turned off', code: 'ACCOUNT_DISABLED' });
						return;
					}

					const attempt = loginGuard.begin(req, { userId: user.id, email: user.email });
					if (!attempt.ok) {
						tooMany(res, SIGN_IN_REFUSALS[attempt.because], attempt.retryAfterMs);
						return;
					}
					if (!currentPassword || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
						// Not 401: that reads as "signed out" everywhere in the app.
						jsonResponse(res, 403, { error: "That isn't your current password", code: 'CURRENT_PASSWORD_WRONG' });
						return;
					}
					attempt.succeeded();

					const passwordError = validatePassword(newPassword, { email: user.email, name: user.name });
					if (passwordError) {
						jsonResponse(res, 400, passwordError);
						return;
					}
					if (await bcrypt.compare(newPassword, user.passwordHash)) {
						jsonResponse(res, 400, { error: "That's the password you have now", code: 'PASSWORD_UNCHANGED' });
						return;
					}

					const passwordHash = await bcrypt.hash(newPassword, Number.isFinite(BCRYPT_ROUNDS) ? BCRYPT_ROUNDS : 12);
					await prisma.$transaction(async (tx) => {
						await tx.user.update({
							where: { id: user.id },
							data: { passwordHash, ...endSessionsData('SIGNED_OUT_PASSWORD_CHANGED') },
						});
						await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
					});
					// Before the sockets close, so this device's reconnect carries the new cookie.
					appendSetCookie(res, makeSessionCookie(signSession({
						userId: session.userId,
						role: session.role,
						workspaceId: session.workspaceId,
						kd: session.knownDeviceId || readKnownDevice(req, session.userId) || undefined,
					}), { secure: isSecureRequest(req) }));
					jsonResponse(res, 200, { ok: true });
					sessionsEnded(user.id, 'SIGNED_OUT_PASSWORD_CHANGED');

					// After the answer: whoever changed it doesn't wait on the mail server. If it wasn't the
					// owner, this is how the owner finds out, and "Forgot password" takes the account back.
					if (isSmtpConfigured()) {
						void sendNotificationEmail({
							to: user.email,
							subject: 'Your FreemanNotes password was changed',
							text: [
								'Your FreemanNotes password was just changed, and every other device was signed out.',
								'',
								"If that was you, there's nothing to do.",
								"If it wasn't, choose Forgot password on the sign-in screen to set a new one: that signs out everyone, including whoever changed it.",
							].join('\n'),
						}).catch((error) => console.warn('[auth] password-changed email failed:', error?.message || error));
					}
				} catch (err) {
					console.error('[auth] change-password error:', err);
					if (!res.headersSent) jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── POST /api/auth/logout ────────────────────────────────────────
		if (pathname === '/api/auth/logout' && method === 'POST') {
			const secure = isSecureRequest(req);
			appendSetCookie(res, makeClearSessionCookie({ secure }));
			res.writeHead(204, { 'Cache-Control': 'no-store' });
			res.end();
			return true;
		}

		// ── GET /api/auth/me ─────────────────────────────────────────────
		if (pathname === '/api/auth/me' && method === 'GET') {
			(async () => {
				try {
					// server.js has already refused a cookie from before a sign-out; only fall back to
					// reading the cookie when it didn't look (tests calling the router directly).
					const session = 'auth' in req ? req.auth : getSessionFromRequest(req);
					if (!session) {
						if (req.sessionEndedBecause) {
							// The app shows this on the sign-in screen (src/core/authRefusal.ts).
							appendSetCookie(res, makeClearSessionCookie({ secure: isSecureRequest(req) }));
							jsonResponse(res, 200, { authenticated: false, user: null, workspaceId: null, code: req.sessionEndedBecause });
							return;
						}
						jsonResponse(res, 200, { authenticated: false, user: null, workspaceId: null });
						return;
					}

					const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
					const deviceId = normalizeDeviceId(url.searchParams.get('deviceId'));

					let user = await prisma.user.findUnique({
						where: { id: session.userId },
						select: { id: true, email: true, name: true, role: true, disabled: true, profileImage: true, lastLogin: true, createdAt: true, isSupporter: true, supporterShowPublic: true },
					});
					if (!user || user.disabled) {
						// Clear the stale cookie so subsequent requests don't keep referencing
						// a userId that no longer exists (e.g. after a database wipe).
						if (!user) {
							const secure = isSecureRequest(req);
							appendSetCookie(res, makeClearSessionCookie({ secure }));
						}
						jsonResponse(res, 200, { authenticated: false, user: null, workspaceId: null, ...(user ? { code: 'ACCOUNT_DISABLED' } : {}) });
						return;
					}

					// Bootstrap: if this is a single-user install, ensure the only user is ADMIN.
					if (String(user.role || '').toUpperCase() !== 'ADMIN') {
						const totalUsers = await prisma.user.count();
						if (totalUsers === 1) {
							user = await prisma.user.update({
								where: { id: user.id },
								data: { role: 'ADMIN' },
								select: { id: true, email: true, name: true, role: true, disabled: true, profileImage: true, lastLogin: true, createdAt: true, isSupporter: true, supporterShowPublic: true },
							});
						}
					}

					await ensureSharedWithMeWorkspace(prisma, user.id);

					// If the DB role differs from the role in the session cookie, refresh the cookie.
					// This keeps long-lived sessions consistent after admin promotion/demotion.
					let preferredWorkspaceId = session.workspaceId || null;
					// Hoisted so the repair upsert further down can tell an unchanged workspace from
					// a changed one. See the comment on that upsert for why that matters.
					let devicePref = null;
					if (deviceId) {
						try {
							// Read before writing. This used to upsert the row FIRST, seeding it with
							// the session's workspace, and only then read it back — so a device we'd
							// never seen always came back looking like it had a remembered preference
							// (the session default), and the fallback below could never fire. The
							// repair upsert further down creates the row anyway, with identical
							// defaults, so nothing is lost by not creating it here.
							const pref = await prisma.userDevicePreference.findUnique({
								where: { userId_deviceId: { userId: user.id, deviceId } },
								select: { activeWorkspaceId: true },
							});
							devicePref = pref;
							if (pref && pref.activeWorkspaceId) {
								preferredWorkspaceId = String(pref.activeWorkspaceId);
							} else {
								// A device with nothing stored — including "same device, cleared site
								// data" (see findLastActiveWorkspaceId). Their last active workspace
								// beats the session's first-sorted default.
								const lastActiveWorkspaceId = await findLastActiveWorkspaceId(prisma, user.id);
								if (lastActiveWorkspaceId) preferredWorkspaceId = lastActiveWorkspaceId;
							}
						} catch (err) {
							console.warn('[auth] me: device preference lookup failed:', err.message);
						}
					}

					const effectiveWorkspaceId = await resolveLiveWorkspaceId(prisma, user.id, preferredWorkspaceId);
					// Only write when the workspace actually CHANGED.
					//
					// `updatedAt` is `@updatedAt`, and findLastActiveWorkspaceId() orders by it to
					// answer "which workspace did this user last choose" for a device with no row of
					// its own — which is the normal case after clearing site data, because the device
					// id is a fingerprint over userAgent/screen/DPR/cores/timezone/language and any
					// of those shifting presents the same machine as a new device.
					//
					// This endpoint is called on every session refresh, and it used to rewrite the
					// row unconditionally, so `updatedAt` tracked "most recent session refresh on any
					// device" rather than "most recently chosen workspace". Whichever device had
					// pinged most recently won, which is how clearing the cache dropped people into a
					// workspace they had not opened in weeks.
					//
					// Known limit: a device-preference write from preferencesRouter (font scale and
					// friends) still bumps `updatedAt`. This removes the dominant noise source, not
					// all of it. If it proves insufficient the honest fix is a dedicated
					// `activeWorkspaceChangedAt` column, which needs a migration.
					const deviceWorkspaceUnchanged = Boolean(
						devicePref
						&& devicePref.activeWorkspaceId
						&& String(devicePref.activeWorkspaceId) === String(effectiveWorkspaceId)
					);
					if (deviceId && !deviceWorkspaceUnchanged) {
						try {
							await prisma.userDevicePreference.upsert({
								where: { userId_deviceId: { userId: user.id, deviceId } },
								update: { activeWorkspaceId: effectiveWorkspaceId },
								create: {
									userId: user.id,
									deviceId,
									activeWorkspaceId: effectiveWorkspaceId,
									noteCardFontScale: 0.85,
									noteEditorFontScale: 0.85,
									noteCardMaxHeightPx: 400,
									editorToolbarMode: 'condensed',
									checklistShowCompleted: false,
									quickDeleteChecklist: false,
									showMarkdownToggle: false,
									noteCardCompletedExpandedByNoteId: {},
								},
							});
						} catch (err) {
							console.warn('[auth] me: device preference repair failed:', err.message);
						}
					}

					const roleChanged =
						String(session.role || '').toUpperCase() !== String(user.role || '').toUpperCase();
					const workspaceChanged = String(session.workspaceId || '') !== String(effectiveWorkspaceId || '');
					// Finite sessions are rolling: each successful auth probe extends the
					// cookie/JWT window so active users do not age out after a fixed number
					// of days. Non-expiring sessions only need a cookie rewrite when the
					// role/workspace payload changes.
					// The browser id this session already carries stays: a request leaving out the
					// known-device cookie only gets that cookie back, never a new id. Otherwise one request
					// would move a session off the id its device was registered under, and removing that
					// device later would sign out nobody (server/sessionState.js, plan decision 49a).
					const knownDeviceId = rememberDevice(req, res, user.id, session.knownDeviceId);
					// A cookie without the browser's id (made before it was carried) gets one, so removing
					// this device later can sign it out. Only ever filled in, never replaced.
					const browserMissing = !session.knownDeviceId;
					const shouldRefreshSession = roleChanged || workspaceChanged || browserMissing || !SESSION_IS_NON_EXPIRING;
					if (shouldRefreshSession) {
						const secure = isSecureRequest(req);
						const sessionJwt = signSession({
							userId: user.id,
							role: user.role,
							workspaceId: effectiveWorkspaceId || undefined,
							kd: session.knownDeviceId || knownDeviceId,
						});
						appendSetCookie(res, makeSessionCookie(sessionJwt, { secure }));
					}

					jsonResponse(res, 200, {
						authenticated: true,
						user: {
							id: user.id,
							email: user.email,
							name: user.name,
							role: user.role,
							profileImage: user.profileImage,
							lastLogin: user.lastLogin ? user.lastLogin.toISOString() : null,
							createdAt: user.createdAt.toISOString(),
							isSupporter: user.isSupporter ?? false,
							supporterShowPublic: user.supporterShowPublic ?? false,
						},
						workspaceId: effectiveWorkspaceId || null,
					});
				} catch (err) {
					console.error('[auth] me error:', err);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		return false;
	}

	return handleRequest;
}

module.exports = { createApiAuthRouter }; 
