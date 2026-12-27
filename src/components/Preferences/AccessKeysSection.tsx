import React from 'react';
import {
	AccessKeyRequestError,
	createAccessKey,
	listAccessKeys,
	revokeAccessKey,
	type AccessKeyInfo,
	type KeyableWorkspace,
} from '../../core/accessKeysApi';
import { getWorkspaceDisplayName, labelWorkspaceChoices } from '../../core/workspaceDisplay';
import prefStyles from './PreferencesModal.module.css';
import styles from './AccessKeysSection.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Preferences → Access keys: make one, see what each is up to, switch one off.
//
// Three views inside the one section: the list, the form, and the new key (shown once). Each
// answer appears where the person is already looking and moves nothing they might be about to
// press: a field's error takes the place of its hint, and errors with no field go after the
// buttons. A new key joins the top of the list only once they press Done.
// ─────────────────────────────────────────────────────────────────────────────

type Props = {
	t: (key: string) => string;
	connectionState: 'connected' | 'connecting' | 'offline';
};

type Loaded = { keys: AccessKeyInfo[]; workspaces: KeyableWorkspace[] };
type LoadState = { kind: 'loading' } | { kind: 'offline' } | { kind: 'failed' } | ({ kind: 'ready' } & Loaded);
type View = { kind: 'list' } | { kind: 'make' } | { kind: 'shown'; key: string; accessKey: AccessKeyInfo };
type FieldError = { field: 'name' | 'workspace' | 'password' | null; messageKey: string };

const fill = (text: string, values: Record<string, string>): string => (
	Object.entries(values).reduce((out, [name, value]) => out.split(`{${name}}`).join(value), text));

function formatDay(iso: string): string {
	const date = new Date(iso);
	const sameYear = date.getFullYear() === new Date().getFullYear();
	return date.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatAgo(iso: string, t: Props['t']): string {
	const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
	if (minutes < 1) return t('accessKeys.justNow');
	if (minutes === 1) return t('accessKeys.minuteAgo');
	if (minutes < 60) return fill(t('accessKeys.minutesAgo'), { n: String(minutes) });
	const hours = Math.floor(minutes / 60);
	if (hours === 1) return t('accessKeys.hourAgo');
	if (hours < 24) return fill(t('accessKeys.hoursAgo'), { n: String(hours) });
	const days = Math.floor(hours / 24);
	if (days === 1) return t('accessKeys.dayAgo');
	if (days < 7) return fill(t('accessKeys.daysAgo'), { n: String(days) });
	return formatDay(iso);
}

const REVOKED_REASON_KEYS: Record<string, string> = {
	REVOKED: 'accessKeys.revokedByYou',
	SIGNED_OUT_ELSEWHERE: 'accessKeys.revokedSignedOut',
	SIGNED_OUT_PASSWORD_RESET: 'accessKeys.revokedPasswordReset',
	SIGNED_OUT_PASSWORD_CHANGED: 'accessKeys.revokedPasswordChanged',
	SIGNED_OUT_ADMIN_RESET: 'accessKeys.revokedAdminReset',
};

function errorFor(error: unknown): FieldError {
	const code = error instanceof AccessKeyRequestError ? error.code : 'FAILED';
	switch (code) {
		case 'PASSWORD_WRONG': return { field: 'password', messageKey: 'accessKeys.errorPassword' };
		case 'NAME_REQUIRED': return { field: 'name', messageKey: 'accessKeys.errorName' };
		case 'WORKSPACE_REQUIRED':
		case 'CANNOT_EDIT_WORKSPACE': return { field: 'workspace', messageKey: 'accessKeys.errorWorkspace' };
		case 'TOO_MANY_KEYS': return { field: null, messageKey: 'accessKeys.errorTooMany' };
		case 'TOO_MANY_REQUESTS': return { field: null, messageKey: 'accessKeys.errorTooManyTries' };
		case 'OFFLINE': return { field: null, messageKey: 'accessKeys.errorOffline' };
		default: return { field: null, messageKey: 'accessKeys.errorFailed' };
	}
}

function KeyRow(props: {
	t: Props['t'];
	accessKey: AccessKeyInfo;
	busy: boolean;
	failed: boolean;
	onSwitchOff: (accessKey: AccessKeyInfo) => void;
}): React.JSX.Element {
	const { t, accessKey } = props;
	const workspaceName = accessKey.workspace ? getWorkspaceDisplayName(accessKey.workspace, t) : t('accessKeys.deletedWorkspace');
	const starts = fill(t('accessKeys.startsWith'), { prefix: `fnk_${accessKey.prefix}` });
	let statusKey = 'accessKeys.statusActive';
	let statusClass = styles.statusActive;
	let detail: string;
	if (accessKey.status === 'revoked') {
		statusKey = 'accessKeys.statusRevoked';
		statusClass = styles.statusRevoked;
		const reasonKey = REVOKED_REASON_KEYS[accessKey.revokedReason ?? ''] ?? 'accessKeys.revokedOther';
		detail = fill(t(reasonKey), { date: formatDay(accessKey.revokedAt ?? accessKey.createdAt) });
	} else if (accessKey.status === 'no-access') {
		statusKey = 'accessKeys.statusNoAccess';
		statusClass = styles.statusNoAccess;
		detail = accessKey.workspace ? fill(t('accessKeys.noAccess'), { workspace: workspaceName }) : t('accessKeys.workspaceDeleted');
	} else {
		const made = fill(t('accessKeys.made'), { date: formatDay(accessKey.createdAt) });
		const used = accessKey.lastUsedAt ? fill(t('accessKeys.lastUsed'), { when: formatAgo(accessKey.lastUsedAt, t) }) : t('accessKeys.neverUsed');
		detail = `${made} · ${used}`;
	}
	return (
		<li className={`${styles.keyRow} ${accessKey.status === 'active' ? '' : styles.keyRowStopped}`}>
			<div className={styles.keyHeading}>
				<h4 className={styles.keyName}>{accessKey.name}</h4>
				<span className={`${styles.status} ${statusClass}`}>{t(statusKey)}</span>
			</div>
			<p className={styles.keyDetail}>
				{workspaceName} · {starts}
				<br />
				{detail}
			</p>
			{accessKey.status !== 'revoked' ? (
				<button type="button" className={styles.secondaryButton} disabled={props.busy} onClick={() => props.onSwitchOff(accessKey)}>
					{props.busy ? t('common.loading') : t('accessKeys.switchOff')}
				</button>
			) : null}
			{props.failed ? <p className={prefStyles.userError} role="alert">{t('accessKeys.switchOffFailed')}</p> : null}
		</li>
	);
}

function MakeKeyForm(props: {
	t: Props['t'];
	workspaces: KeyableWorkspace[];
	online: boolean;
	onCancel: () => void;
	onMade: (made: { key: string; accessKey: AccessKeyInfo }) => void;
}): React.JSX.Element {
	const { t } = props;
	const [name, setName] = React.useState('');
	const [workspaceId, setWorkspaceId] = React.useState(props.workspaces[0]?.id ?? '');
	const [password, setPassword] = React.useState('');
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<FieldError | null>(null);
	const workspace = props.workspaces.find((candidate) => candidate.id === workspaceId) ?? null;
	// A key for the wrong "Family" would be a real mistake: the one that isn't yours says whose it is.
	const choiceLabels = React.useMemo(
		() => labelWorkspaceChoices(props.workspaces.map((candidate) => ({ ...candidate, mine: candidate.ownedByYou !== false })), t),
		[props.workspaces, t]
	);
	const workspaceName = workspace ? getWorkspaceDisplayName(workspace, t) : '';
	const canSubmit = props.online && !busy && name.trim().length > 0 && Boolean(workspace) && password.length > 0;

	const submit = async (event: React.FormEvent): Promise<void> => {
		event.preventDefault();
		if (!canSubmit) return;
		setBusy(true);
		setError(null);
		try {
			const made = await createAccessKey({ name: name.trim(), workspaceId, password });
			// Not kept a moment longer than it's needed.
			setPassword('');
			props.onMade(made);
		} catch (caught) {
			setError(errorFor(caught));
			setBusy(false);
		}
	};

	const hint = (field: FieldError['field'], hintKey: string): React.JSX.Element => (
		error?.field === field
			? <span className={styles.fieldError} role="alert">{t(error.messageKey)}</span>
			: <span className={styles.fieldHint}>{t(hintKey)}</span>
	);

	return (
		<form className={styles.view} onSubmit={(event) => void submit(event)}>
			<h4 className={styles.viewTitle}>{t('accessKeys.makeTitle')}</h4>
			<label className={styles.field}>
				<span className={styles.fieldLabel}>{t('accessKeys.nameLabel')}</span>
				<input
					className={`${styles.input} ${error?.field === 'name' ? styles.inputInvalid : ''}`}
					type="text"
					value={name}
					maxLength={80}
					autoComplete="off"
					placeholder={t('accessKeys.namePlaceholder')}
					onChange={(event) => setName(event.target.value)}
				/>
				{hint('name', 'accessKeys.nameHint')}
			</label>
			{props.workspaces.length > 0 ? (
				<label className={styles.field}>
					<span className={styles.fieldLabel}>{t('accessKeys.workspaceLabel')}</span>
					<select
						className={`${styles.input} ${error?.field === 'workspace' ? styles.inputInvalid : ''}`}
						value={workspaceId}
						onChange={(event) => setWorkspaceId(event.target.value)}
					>
						{props.workspaces.map((candidate) => (
							<option key={candidate.id} value={candidate.id}>{choiceLabels.get(candidate.id) ?? getWorkspaceDisplayName(candidate, t)}</option>
						))}
					</select>
					{hint('workspace', 'accessKeys.workspaceHint')}
				</label>
			) : (
				<p className={styles.note}>{t('accessKeys.noWorkspaces')}</p>
			)}
			<label className={styles.field}>
				<span className={styles.fieldLabel}>{t('accessKeys.passwordLabel')}</span>
				<input
					className={`${styles.input} ${error?.field === 'password' ? styles.inputInvalid : ''}`}
					type="password"
					value={password}
					autoComplete="current-password"
					onChange={(event) => setPassword(event.target.value)}
				/>
				{hint('password', 'accessKeys.passwordHint')}
			</label>
			<div className={styles.scope}>
				<p className={styles.scopeTitle}>{t('accessKeys.canTitle')}</p>
				<ul className={styles.scopeList}>
					<li>✓ {fill(t('accessKeys.can1'), { workspace: workspaceName || '…' })}</li>
					<li>✓ {t('accessKeys.can2')}</li>
					<li>✓ {t('accessKeys.can3')}</li>
				</ul>
				<p className={styles.scopeTitle}>{t('accessKeys.cantTitle')}</p>
				<ul className={styles.scopeList}>
					<li>✗ {t('accessKeys.cant1')}</li>
					<li>✗ {t('accessKeys.cant2')}</li>
					<li>✗ {t('accessKeys.cant3')}</li>
				</ul>
			</div>
			<div className={styles.actions}>
				<button type="button" className={styles.secondaryButton} onClick={props.onCancel} disabled={busy}>
					{t('common.cancel')}
				</button>
				<button type="submit" className={styles.primaryButton} disabled={!canSubmit}>
					{busy ? t('common.loading') : t('accessKeys.makeKeyButton')}
				</button>
			</div>
			{/* Last, so it moves nothing. */}
			{error && error.field === null ? <p className={prefStyles.userError} role="alert">{t(error.messageKey)}</p> : null}
			{!props.online ? <p className={styles.note}>{t('accessKeys.offline')}</p> : null}
		</form>
	);
}

function NewKey(props: { t: Props['t']; secret: string; accessKey: AccessKeyInfo; onDone: () => void }): React.JSX.Element {
	const { t } = props;
	const [copy, setCopy] = React.useState<'idle' | 'copied' | 'failed'>('idle');
	const boxRef = React.useRef<HTMLPreElement | null>(null);
	const text = `${window.location.origin}\n${props.secret}`;
	const workspaceName = props.accessKey.workspace ? getWorkspaceDisplayName(props.accessKey.workspace, t) : '';

	const selectBox = (): void => {
		const box = boxRef.current;
		const selection = window.getSelection();
		if (!box || !selection) return;
		const range = document.createRange();
		range.selectNodeContents(box);
		selection.removeAllRanges();
		selection.addRange(range);
	};

	const copyKey = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(text);
			setCopy('copied');
		} catch {
			// Not allowed here (an address that isn't https, an old browser): hand it over selected.
			selectBox();
			setCopy('failed');
		}
	};

	return (
		<div className={styles.view}>
			<h4 className={styles.viewTitle}>{t('accessKeys.shownTitle')}</h4>
			<p className={styles.warning}>{t('accessKeys.shownWarning')}</p>
			<p className={styles.text}>{t('accessKeys.shownHow')}</p>
			<pre ref={boxRef} className={styles.secret}>{text}</pre>
			<button type="button" className={`${styles.primaryButton} ${styles.copyButton}`} onClick={() => void copyKey()}>
				{copy === 'copied' ? t('accessKeys.copied') : t('accessKeys.copy')}
			</button>
			{copy === 'failed' ? <p className={prefStyles.userError} role="alert">{t('accessKeys.copyFailed')}</p> : null}
			<p className={styles.note}>{fill(t('accessKeys.shownSafety'), { workspace: workspaceName })}</p>
			<div className={styles.actions}>
				<button type="button" className={styles.secondaryButton} onClick={props.onDone}>{t('accessKeys.done')}</button>
			</div>
		</div>
	);
}

export function AccessKeysSection(props: Props): React.JSX.Element {
	const { t } = props;
	const online = props.connectionState !== 'offline';
	const [load, setLoad] = React.useState<LoadState>({ kind: 'loading' });
	const [view, setView] = React.useState<View>({ kind: 'list' });
	const [switchingOff, setSwitchingOff] = React.useState<string | null>(null);
	const [switchOffFailed, setSwitchOffFailed] = React.useState<string | null>(null);

	const refresh = React.useCallback(async (): Promise<void> => {
		try {
			const loaded = await listAccessKeys();
			setLoad({ kind: 'ready', ...loaded });
		} catch (error) {
			setLoad({ kind: error instanceof AccessKeyRequestError && error.code === 'OFFLINE' ? 'offline' : 'failed' });
		}
	}, []);

	// Again whenever the connection comes back and there's nothing to show. Read through a ref, so a
	// failed load doesn't set off another one straight away.
	const loadKindRef = React.useRef(load.kind);
	loadKindRef.current = load.kind;
	React.useEffect(() => {
		if (!online) {
			setLoad((current) => (current.kind === 'ready' ? current : { kind: 'offline' }));
			return;
		}
		if (loadKindRef.current === 'ready') return;
		void refresh();
	}, [online, refresh]);

	const switchOff = async (accessKey: AccessKeyInfo): Promise<void> => {
		if (!window.confirm(fill(t('accessKeys.switchOffConfirm'), { name: accessKey.name }))) return;
		setSwitchingOff(accessKey.id);
		setSwitchOffFailed(null);
		try {
			const { accessKey: updated } = await revokeAccessKey(accessKey.id);
			setLoad((current) => (current.kind === 'ready'
				? { ...current, keys: current.keys.map((candidate) => (candidate.id === updated.id ? updated : candidate)) }
				: current));
		} catch {
			setSwitchOffFailed(accessKey.id);
		} finally {
			setSwitchingOff(null);
		}
	};

	if (view.kind === 'make' && load.kind === 'ready') {
		return (
			<MakeKeyForm
				t={t}
				workspaces={load.workspaces}
				online={online}
				onCancel={() => setView({ kind: 'list' })}
				onMade={(made) => setView({ kind: 'shown', key: made.key, accessKey: made.accessKey })}
			/>
		);
	}

	if (view.kind === 'shown') {
		return (
			<NewKey
				t={t}
				secret={view.key}
				accessKey={view.accessKey}
				onDone={() => {
					const made = view.accessKey;
					setLoad((current) => (current.kind === 'ready' && !current.keys.some((candidate) => candidate.id === made.id)
						? { ...current, keys: [made, ...current.keys] }
						: current));
					setView({ kind: 'list' });
				}}
			/>
		);
	}

	return (
		<div className={styles.view}>
			<p className={styles.text}>{t('accessKeys.intro')}</p>
			<p className={styles.note}>{t('accessKeys.signOutNote')}</p>
			<button
				type="button"
				className={`${styles.primaryButton} ${styles.makeButton}`}
				disabled={!online || load.kind !== 'ready'}
				onClick={() => setView({ kind: 'make' })}
			>
				{t('accessKeys.makeKey')}
			</button>
			{load.kind === 'loading' ? <p className={styles.note}>{t('common.loading')}</p> : null}
			{load.kind === 'offline' ? <p className={styles.note}>{t('accessKeys.offline')}</p> : null}
			{load.kind === 'failed' ? <p className={prefStyles.userError} role="alert">{t('accessKeys.loadFailed')}</p> : null}
			{load.kind === 'ready' && load.keys.length === 0 ? <p className={styles.note}>{t('accessKeys.empty')}</p> : null}
			{load.kind === 'ready' && load.keys.length > 0 ? (
				<ul className={styles.keyList}>
					{load.keys.map((accessKey) => (
						<KeyRow
							key={accessKey.id}
							t={t}
							accessKey={accessKey}
							busy={switchingOff === accessKey.id}
							failed={switchOffFailed === accessKey.id}
							onSwitchOff={(target) => void switchOff(target)}
						/>
					))}
				</ul>
			) : null}
		</div>
	);
}
