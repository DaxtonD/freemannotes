import React from 'react';
import Cropper from 'react-easy-crop';
import { useBackdropDismiss } from '../../core/backdropDismiss';
import type { CropAreaPixels } from '../../core/avatarProfileImage';
import type { ChangePasswordOutcome } from '../../core/changePassword';
import { getPasswordStrengthLevel, getPasswordStrengthScore } from '../../core/passwordStrength';
import styles from './PreferencesModal.module.css';

export type UserModalProps = {
	isOpen: boolean;
	onClose: () => void;
	onBack: () => void;
	t: (key: string) => string;
	currentProfileImage: string | null;
	/** Who you're signed in as. Read from the identity cache (localStorage-backed), so it
	 *  still shows correctly with no connection. Display only — changing either is an
	 *  admin action in User Management, not a self-service one. */
	displayName?: string | null;
	email?: string | null;
	busy?: boolean;
	error?: string | null;
	onSave: (args: { imageUrl: string; crop: CropAreaPixels | null }) => Promise<void> | void;
	/** Signs out every other device on the account. False when nothing changed (offline, refused). */
	onSignOutOtherDevices?: () => Promise<boolean>;
	/** Changes the password (signing out every other device); the outcome carries the words to show. */
	onChangePassword?: (currentPassword: string, newPassword: string) => Promise<ChangePasswordOutcome>;
	/** False while the server can't be reached: changing the password waits, greyed, with a line why. */
	online?: boolean;
};

type SignOutOthersState = 'idle' | 'busy' | 'done' | 'failed';
const STRENGTH_KEYS = { weak: 'prefs.passwordStrengthWeak', fair: 'prefs.passwordStrengthFair', good: 'prefs.passwordStrengthGood', strong: 'prefs.passwordStrengthStrong' } as const;
type PasswordChange = { state: 'idle' | 'busy' | 'done' } | { state: 'failed'; message: string };

export function UserModal(props: UserModalProps): React.JSX.Element | null {
	const fileInputRef = React.useRef<HTMLInputElement | null>(null);
	const [selectedImageUrl, setSelectedImageUrl] = React.useState<string | null>(null);
	const [selectedFileName, setSelectedFileName] = React.useState('');
	const [crop, setCrop] = React.useState({ x: 0, y: 0 });
	const [zoom, setZoom] = React.useState(1);
	const [areaPixels, setAreaPixels] = React.useState<CropAreaPixels | null>(null);
	const [signOutOthers, setSignOutOthers] = React.useState<SignOutOthersState>('idle');
	const [currentPassword, setCurrentPassword] = React.useState('');
	const [newPassword, setNewPassword] = React.useState('');
	const [passwordChange, setPasswordChange] = React.useState<PasswordChange>({ state: 'idle' });

	React.useEffect(() => {
		if (props.isOpen) return;
		setSignOutOthers('idle');
		// Passwords never outlive the window.
		setCurrentPassword('');
		setNewPassword('');
		setPasswordChange({ state: 'idle' });
		setSelectedImageUrl(null);
		setSelectedFileName('');
		setCrop({ x: 0, y: 0 });
		setZoom(1);
		setAreaPixels(null);
	}, [props.isOpen]);

	React.useEffect(() => {
		return () => {
			if (selectedImageUrl) URL.revokeObjectURL(selectedImageUrl);
		};
	}, [selectedImageUrl]);

	// Only a press that starts and ends beside the window closes it: selecting a password and
	// letting go past the edge used to (core/backdropDismiss.ts).
	const backdrop = useBackdropDismiss(props.onClose);

	if (!props.isOpen) return null;

	const previewImageUrl = selectedImageUrl || props.currentProfileImage;
	const discardPhoto = () => {
		setSelectedImageUrl(null);
		setSelectedFileName('');
		setCrop({ x: 0, y: 0 });
		setZoom(1);
		setAreaPixels(null);
	};

	// A photo just chosen gets the window to itself: the cropper, then its own Cancel and Save
	// right under it. In the middle of the account details it pushed Save off the bottom of a phone,
	// with nothing saying there was more below (2026-12-27). Cancel here drops the photo, not the
	// window.
	const cropScreen = selectedImageUrl ? (
		<div className={styles.userCropSection}>
			<p className={styles.userTitle}>{props.t('prefs.userAvatarTitle')}</p>
			<div className={styles.userCropper}>
				<Cropper
					image={selectedImageUrl}
					crop={crop}
					zoom={zoom}
					aspect={1}
					onCropChange={setCrop}
					onZoomChange={setZoom}
					onCropComplete={(_area, nextAreaPixels) => {
						setAreaPixels({
							width: nextAreaPixels.width,
							height: nextAreaPixels.height,
							x: nextAreaPixels.x,
							y: nextAreaPixels.y,
						});
					}}
				/>
			</div>
			<label className={styles.userZoomField}>
				<span>{props.t('prefs.avatarZoom')}</span>
				<input type="range" min={1} max={3} step={0.1} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} disabled={Boolean(props.busy)} />
			</label>
			{props.error ? <p className={styles.userError}>{props.error}</p> : null}
			<div className={styles.userActions}>
				<button type="button" className={styles.footerButton} onClick={discardPhoto} disabled={Boolean(props.busy)}>
					{props.t('common.cancel')}
				</button>
				<button
					type="button"
					className={styles.footerButton}
					onClick={() => {
						if (props.busy) return;
						void props.onSave({ imageUrl: selectedImageUrl, crop: areaPixels });
					}}
					disabled={Boolean(props.busy)}
				>
					{props.busy ? props.t('common.loading') : props.t('common.save')}
				</button>
			</div>
		</div>
	) : null;

	return (
		<div className={styles.subOverlay} role="presentation" {...backdrop}>
			<section className={styles.subModal} role="dialog" aria-modal="true" aria-label={props.t('prefs.user')} onClick={(event) => event.stopPropagation()}>
				<header className={styles.subHeader}>
					<h3 className={styles.subTitle}>{props.t('prefs.user')}</h3>
					<button type="button" className={styles.iconButton} onClick={props.onClose} aria-label={props.t('common.close')}>
						✕
					</button>
				</header>

				<div className={styles.subBody}>
					{/* The crop screen while a new photo is being placed, the account screen otherwise. */}
					{cropScreen ?? (<>
					{(props.displayName || props.email) ? (
						<dl className={styles.userIdentity}>
							{props.displayName ? (
								<div className={styles.userIdentityRow}>
									<dt className={styles.userIdentityLabel}>{props.t('prefs.userNameLabel')}</dt>
									<dd className={styles.userIdentityValue}>{props.displayName}</dd>
								</div>
							) : null}
							{props.email ? (
								<div className={styles.userIdentityRow}>
									<dt className={styles.userIdentityLabel}>{props.t('prefs.userEmailLabel')}</dt>
									<dd className={styles.userIdentityValue}>{props.email}</dd>
								</div>
							) : null}
						</dl>
					) : null}
					<div className={styles.userSection}>
						<div className={styles.userAvatarPreview}>
							{previewImageUrl ? (
								<img className={styles.userAvatarPreviewImage} src={previewImageUrl} alt="" />
							) : (
								<div className={styles.userAvatarPreviewFallback} aria-hidden="true">U</div>
							)}
						</div>
						<div className={styles.userCopy}>
							<p className={styles.userTitle}>{props.t('prefs.userAvatarTitle')}</p>
							<p className={styles.userDescription}>{props.t('prefs.userAvatarDescription')}</p>
						</div>
					</div>

					<label className={styles.field}>
						<span>{props.t('prefs.chooseProfilePhoto')}</span>
						<input
							ref={fileInputRef}
							type="file"
							className={styles.hiddenFileInput}
							accept="image/*"
							disabled={Boolean(props.busy)}
							onChange={(event) => {
								const file = event.currentTarget.files?.[0] ?? null;
								if (!file) return;
								if (selectedImageUrl) URL.revokeObjectURL(selectedImageUrl);
								const nextUrl = URL.createObjectURL(file);
								setSelectedImageUrl(nextUrl);
								setSelectedFileName(file.name);
								setCrop({ x: 0, y: 0 });
								setZoom(1);
								setAreaPixels(null);
								event.currentTarget.value = '';
							}}
						/>
						<div className={styles.filePickerRow}>
							<button type="button" className={styles.footerButton} onClick={() => fileInputRef.current?.click()} disabled={Boolean(props.busy)}>
								{props.t('common.chooseFiles')}
							</button>
							<div className={styles.filePickerSummary}>{selectedFileName || props.t('common.noFilesChosen')}</div>
						</div>
					</label>

					{props.error ? <p className={styles.userError}>{props.error}</p> : null}

					{props.onChangePassword ? (
						<form
							className={styles.userCopy}
							onSubmit={(event) => {
								event.preventDefault();
								const run = props.onChangePassword;
								if (!run || passwordChange.state === 'busy' || !currentPassword || !newPassword || props.online === false) return;
								setPasswordChange({ state: 'busy' });
								void run(currentPassword, newPassword).then((outcome) => {
									if (outcome.ok) {
										setCurrentPassword('');
										setNewPassword('');
										setPasswordChange({ state: 'done' });
									} else {
										setPasswordChange({ state: 'failed', message: outcome.message });
									}
								});
							}}
						>
							<p className={styles.userTitle}>{props.t('prefs.passwordTitle')}</p>
							<p className={styles.userDescription}>{props.t('prefs.passwordDescription')}</p>
							{/* For password managers: whose password this is. */}
							<input type="text" name="username" autoComplete="username" value={props.email ?? ''} readOnly hidden />
							<label className={styles.field}>
								<span>{props.t('prefs.currentPassword')}</span>
								<input
									className={styles.passwordInput}
									type="password"
									autoComplete="current-password"
									value={currentPassword}
									onChange={(event) => { setCurrentPassword(event.target.value); if (passwordChange.state !== 'busy') setPasswordChange({ state: 'idle' }); }}
									disabled={passwordChange.state === 'busy'}
								/>
							</label>
							<label className={styles.field}>
								<span>{props.t('prefs.newPassword')}</span>
								<input
									className={styles.passwordInput}
									type="password"
									autoComplete="new-password"
									value={newPassword}
									onChange={(event) => { setNewPassword(event.target.value); if (passwordChange.state !== 'busy') setPasswordChange({ state: 'idle' }); }}
									disabled={passwordChange.state === 'busy'}
								/>
							</label>
							{/* The same meter as the sign-up and reset screens, there from the start so nothing moves. */}
							<div className="auth-password-strength" aria-live="polite">
								<div className="auth-password-strength-bar" aria-hidden="true">
									<div
										className={`auth-password-strength-fill auth-password-strength-${getPasswordStrengthLevel(newPassword)}`}
										style={{ width: `${Math.max(8, getPasswordStrengthScore(newPassword) * 25)}%` }}
									/>
								</div>
								<div className="auth-password-strength-copy">
									{props.t('prefs.passwordStrength').split('{level}').join(props.t(STRENGTH_KEYS[getPasswordStrengthLevel(newPassword)]))}
								</div>
							</div>
							<button
								type="submit"
								className={styles.footerButton}
								disabled={passwordChange.state === 'busy' || !currentPassword || !newPassword || props.online === false}
							>
								{passwordChange.state === 'busy' ? props.t('common.loading') : props.t('prefs.changePasswordButton')}
							</button>
							{/* Last thing in the section, so the answer appearing moves nothing below it. */}
							{props.online === false && passwordChange.state !== 'done' ? <p className={styles.userDescription} role="status">{props.t('prefs.passwordNeedsConnection')}</p> : null}
							{passwordChange.state === 'done' ? <p className={styles.userDescription} role="status">{props.t('prefs.passwordChanged')}</p> : null}
							{passwordChange.state === 'failed' ? <p className={styles.userError} role="alert">{passwordChange.message}</p> : null}
						</form>
					) : null}

					{props.onSignOutOtherDevices ? (
						<div className={styles.userCopy}>
							<p className={styles.userTitle}>{props.t('prefs.signOutOthersTitle')}</p>
							<p className={styles.userDescription}>{props.t('prefs.signOutOthersDescription')}</p>
							<button
								type="button"
								className={styles.footerButton}
								disabled={signOutOthers === 'busy'}
								onClick={() => {
									const run = props.onSignOutOtherDevices;
									if (!run || signOutOthers === 'busy') return;
									if (!window.confirm(props.t('prefs.signOutOthersConfirm'))) return;
									setSignOutOthers('busy');
									void run().then((ok) => setSignOutOthers(ok ? 'done' : 'failed'));
								}}
							>
								{signOutOthers === 'busy' ? props.t('common.loading') : props.t('prefs.signOutOthersButton')}
							</button>
							{/* Last thing in the section, so the answer appearing moves nothing below it. */}
							{signOutOthers === 'done' ? <p className={styles.userDescription} role="status">{props.t('prefs.signOutOthersDone')}</p> : null}
							{signOutOthers === 'failed' ? <p className={styles.userError} role="alert">{props.t('prefs.signOutOthersFailed')}</p> : null}
						</div>
					) : null}
					</>)}{/* end of the account screen */}
				</div>

				<footer className={styles.subFooter}>
					<button type="button" className={styles.subBackButton} onClick={props.onBack} aria-label={props.t('common.back')}>
						← {props.t('common.back')}
					</button>
				</footer>
			</section>
		</div>
	);
}