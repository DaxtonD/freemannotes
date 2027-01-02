import React from 'react';
import { normalizeHexColor } from '../../core/colorContrast';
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
//
// Each row: its name, its hex value as a field (paste one in from elsewhere, or tweak a digit), and a
// swatch that opens the picker (CustomThemePicker) with the Appearance window out of the way.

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

/** The translation key of a colour's name. */
export function customThemeLabelKey(key: CustomThemeKey): string {
	return LABEL_KEYS[key];
}

const FULL_HEX = /^#?[0-9a-fA-F]{6}$/;

/**
 * A colour's hex value, typed or pasted. Six digits apply as they're typed, so pasting shows at once;
 * three ("#fa0") only on Enter or leaving the field, since they're on the way to six far more often
 * than they're meant.
 */
function HexField(props: { id: string; value: string; ariaLabel: string; onChange: (hex: string) => void }): React.JSX.Element {
	const [text, setText] = React.useState<string | null>(null);
	const shown = props.value.toUpperCase();
	const commit = (raw: string): void => {
		const hex = normalizeHexColor(raw);
		if (hex && hex.toLowerCase() !== props.value.toLowerCase()) props.onChange(hex);
	};
	return (
		<input
			id={props.id}
			type="text"
			className={styles.customThemeHex}
			value={text ?? shown}
			maxLength={16}
			spellCheck={false}
			autoCapitalize="off"
			autoComplete="off"
			autoCorrect="off"
			aria-label={props.ariaLabel}
			onFocus={() => setText(shown)}
			onChange={(event) => {
				const next = event.target.value;
				setText(next);
				if (FULL_HEX.test(next.trim())) commit(next.trim());
			}}
			onBlur={(event) => {
				commit(event.target.value.trim());
				setText(null);
			}}
			onKeyDown={(event) => {
				if (event.key !== 'Enter') return;
				event.preventDefault();
				event.currentTarget.blur();
			}}
		/>
	);
}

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
	/** The swatch was pressed: open the picker on this colour. */
	onOpenPicker: (key: CustomThemeKey) => void;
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
		const label = t(LABEL_KEYS[key]);
		return (
			<div key={key} className={styles.customThemeRow}>
				<label htmlFor={id} className={styles.customThemeLabel}>{label}</label>
				<HexField
					id={id}
					value={draft[key]}
					ariaLabel={t('prefs.customThemeHexField').replace('{name}', label)}
					onChange={(hex) => onChange(key, hex)}
				/>
				<button
					type="button"
					className={styles.customThemeSwatch}
					style={{ backgroundColor: draft[key] }}
					onClick={() => props.onOpenPicker(key)}
					aria-label={t('prefs.customThemeChangeColor').replace('{name}', label)}
					title={t('prefs.customThemeChangeColor').replace('{name}', label)}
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
