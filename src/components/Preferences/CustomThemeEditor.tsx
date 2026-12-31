import React from 'react';
import {
	CUSTOM_THEME_BASE_KEYS,
	CUSTOM_THEME_DERIVED_KEYS,
	isCustomThemeHardToRead,
	type CustomThemeColors,
	type CustomThemeKey,
} from '../../core/customTheme';
import styles from './PreferencesModal.module.css';

// "Your theme" in Appearance > Theme: the four colours, and with "Show every colour" the other nine
// under them (core/customTheme.ts). The whole app shows the colours as they're picked; AppearanceModal
// owns the draft, applies it, and puts the real theme back if it isn't saved.
//
// Nothing moves as colours change: the status line keeps its height whether it says anything or not,
// and the nine appear UNDER the four, so the four never shift.

const LABEL_KEYS: Record<CustomThemeKey, string> = {
	'--color-app-bg': 'prefs.customThemeBackground',
	'--color-surface': 'prefs.customThemeCards',
	'--color-text': 'prefs.customThemeText',
	'--color-accent': 'prefs.customThemeAccent',
	'--color-surface-2': 'prefs.customThemeSurface2',
	'--color-border': 'prefs.customThemeBorder',
	'--color-outline': 'prefs.customThemeOutline',
	'--color-text-muted': 'prefs.customThemeTextMuted',
	'--color-button-bg': 'prefs.customThemeButtonBg',
	'--color-button-text': 'prefs.customThemeButtonText',
	'--color-input-bg': 'prefs.customThemeInputBg',
	'--color-input-text': 'prefs.customThemeInputText',
	'--color-overlay': 'prefs.customThemeOverlay',
};

export type CustomThemeStatus = 'saved' | 'not-saved' | null;

export function CustomThemeEditor(props: {
	t: (key: string) => string;
	draft: CustomThemeColors;
	advanced: boolean;
	onAdvancedChange: (next: boolean) => void;
	/** One of the four: the other nine are worked out again. */
	onBaseColorChange: (key: CustomThemeKey, value: string) => void;
	/** One of the nine: just that one. */
	onDerivedColorChange: (key: CustomThemeKey, value: string) => void;
	onStartFrom: (which: 'light' | 'dark') => void;
	onUndo: () => void;
	canUndo: boolean;
	onSave: () => void;
	canSave: boolean;
	status: CustomThemeStatus;
}): React.JSX.Element {
	const { t, draft } = props;
	const hardToRead = isCustomThemeHardToRead(draft);
	const statusText = props.status === 'not-saved'
		? t('prefs.customThemeNotSaved')
		: hardToRead
			? t('prefs.customThemeHardToRead')
			: props.status === 'saved'
				? t('prefs.customThemeSaved')
				: '';

	const row = (key: CustomThemeKey, onChange: (key: CustomThemeKey, value: string) => void) => {
		const id = `custom-theme-${key.replace(/^--color-/, '')}`;
		return (
			<div key={key} className={styles.customThemeRow}>
				<label htmlFor={id} className={styles.customThemeLabel}>{t(LABEL_KEYS[key])}</label>
				<span className={styles.customThemeHex} aria-hidden="true">{draft[key].toUpperCase()}</span>
				<input
					id={id}
					type="color"
					className={styles.customThemeSwatch}
					value={draft[key]}
					onChange={(event) => onChange(key, event.target.value)}
				/>
			</div>
		);
	};

	return (
		<div className={styles.customTheme}>
			<div className={styles.customThemeScroll}>
				{CUSTOM_THEME_BASE_KEYS.map((key) => row(key, props.onBaseColorChange))}
				<label className={styles.customThemeToggle}>
					<input type="checkbox" checked={props.advanced} onChange={(event) => props.onAdvancedChange(event.target.checked)} />
					<span>{t('prefs.customThemeShowAll')}</span>
				</label>
				{props.advanced ? (
					<>
						<p className={styles.customThemeNote}>{t('prefs.customThemeShowAllNote')}</p>
						{CUSTOM_THEME_DERIVED_KEYS.map((key) => row(key, props.onDerivedColorChange))}
					</>
				) : null}
				<div className={styles.customThemeStarts}>
					<button type="button" className={styles.customThemeSecondary} onClick={() => props.onStartFrom('light')}>
						{t('prefs.customThemeStartLight')}
					</button>
					<button type="button" className={styles.customThemeSecondary} onClick={() => props.onStartFrom('dark')}>
						{t('prefs.customThemeStartDark')}
					</button>
				</div>
			</div>
			{/* Keeps its height when empty, so a warning appearing never pushes the buttons down. */}
			<p className={`${styles.customThemeStatus}${props.status === 'not-saved' || hardToRead ? ` ${styles.customThemeStatusWarn}` : ''}`} role="status">
				{statusText}
			</p>
			<p className={styles.customThemeNote}>{t('prefs.customThemeLocalOnly')}</p>
			<div className={styles.customThemeActions}>
				<button type="button" className={styles.customThemeSecondary} onClick={props.onUndo} disabled={!props.canUndo}>
					{t('prefs.customThemeUndo')}
				</button>
				<button type="button" className={styles.customThemePrimary} onClick={props.onSave} disabled={!props.canSave}>
					{t('prefs.customThemeSave')}
				</button>
			</div>
		</div>
	);
}
