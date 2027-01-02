import React from 'react';
import { useBackdropDismiss } from '../../core/backdropDismiss';
import type { LocaleCode } from '../../core/i18n';
import { applyTheme, getTheme, isLightTheme, previewCustomTheme, sortThemesLightestFirst, type ThemeId } from '../../core/theme';
import {
	CUSTOM_THEME_BASE_KEYS,
	CUSTOM_THEME_DARK_START,
	CUSTOM_THEME_DERIVED_KEYS,
	CUSTOM_THEME_ID,
	CUSTOM_THEME_LIGHT_START,
	customThemeFromVariables,
	deriveCustomTheme,
	isHexColor,
	readCustomTheme,
	sameCustomTheme,
	writeCustomTheme,
	type CustomThemeColors,
	type CustomThemeKey,
} from '../../core/customTheme';
import { CustomThemeEditor, customThemeLabelKey, type CustomThemeStatus } from './CustomThemeEditor';
import { CustomThemePicker } from './CustomThemePicker';
import type { NoteCardBannerTitlePosition } from '../../core/deviceAppearancePreferences';
import { doesBannerColorCard, setBannerColorsCard } from '../../core/noteBannerCardColors';
import { areDefaultNoteBannersEnabled, setDefaultNoteBannersEnabled } from '../../core/noteBannerDefaults';
import styles from './PreferencesModal.module.css';

type ThemeCategory = 'built-in' | 'earth' | 'nord' | 'catppuccin' | 'gruvbox' | 'everforest' | 'rose-pine' | 'tokyo-night' | 'custom';
type AppearancePane = 'theme' | 'language' | 'display-size';

type ThemeOption = { id: ThemeId; label: string };

type LanguageOption = { code: LocaleCode; label: string };

type SliderFieldProps = {
	label: string;
	valueLabel: string;
	value: number;
	min: number;
	max: number;
	step: number;
	onChange: (nextValue: number) => void;
	onCommit?: (nextValue: number) => void;
};

function getThemeCategory(themeId: ThemeId): ThemeCategory {
	if (themeId === CUSTOM_THEME_ID) return 'custom';
	if (themeId.startsWith('earth-')) return 'earth';
	if (themeId.startsWith('nord')) return 'nord';
	if (themeId.startsWith('catppuccin-')) return 'catppuccin';
	if (themeId.startsWith('gruvbox-')) return 'gruvbox';
	if (themeId.startsWith('everforest-')) return 'everforest';
	if (themeId.startsWith('rosePine-')) return 'rose-pine';
	if (themeId.startsWith('tokyoNight-')) return 'tokyo-night';
	// freeman-* ids deliberately fall through to Built In. The ids are historical; their labels
	// carry no family prefix, so there's nothing to group them under any more.
	return 'built-in';
}

function stripThemePrefixForDisplay(theme: ThemeOption): string {
	const label = theme.label;
	if (theme.id.startsWith('earth-')) {
		const stripped = label.replace(/^Earth\s*/i, '').trim();
		return stripped || label;
	}
	if (theme.id.startsWith('nord')) {
		const stripped = label.replace(/^Nord\s*/i, '').trim();
		return stripped || label;
	}
	if (theme.id.startsWith('catppuccin-')) {
		const stripped = label.replace(/^Catppuccin\s*/i, '').trim();
		return stripped || label;
	}
	if (theme.id.startsWith('gruvbox-')) {
		const stripped = label.replace(/^Gruvbox\s*/i, '').trim();
		return stripped || label;
	}
	if (theme.id.startsWith('everforest-')) {
		const stripped = label.replace(/^Everforest\s*/i, '').trim();
		return stripped || label;
	}
	if (theme.id.startsWith('rosePine-')) {
		const stripped = label.replace(/^Rose\s*Pine\s*/i, '').trim();
		return stripped || label;
	}
	if (theme.id.startsWith('tokyoNight-')) {
		const stripped = label.replace(/^Tokyo\s*Night\s*/i, '').trim();
		return stripped || label;
	}
	return label;
}

export type AppearanceModalProps = {
	isOpen: boolean;
	onClose: () => void;
	onBack: () => void;
	t: (key: string) => string;
	themeId: ThemeId;
	onThemeChange: (nextTheme: ThemeId) => void;
	themeOptions: readonly ThemeOption[];
	language: LocaleCode;
	onLanguageChange: (nextLanguage: LocaleCode) => void;
	languageOptions: readonly LanguageOption[];
	noteCardFontScale: number;
	onNoteCardFontScaleChange: (nextScale: number) => void;
	onNoteCardFontScaleCommit: (nextScale: number) => void;
	noteEditorFontScale: number;
	onNoteEditorFontScaleChange: (nextScale: number) => void;
	onNoteEditorFontScaleCommit: (nextScale: number) => void;
	noteCardMaxHeightPx: number;
	onNoteCardMaxHeightPxChange: (nextHeightPx: number) => void;
	onNoteCardMaxHeightPxCommit: (nextHeightPx: number) => void;
	noteCardBannerTitlePosition: NoteCardBannerTitlePosition;
	onNoteCardBannerTitlePositionChange: (nextPosition: NoteCardBannerTitlePosition) => void;
	onNoteCardBannerTitlePositionCommit: (nextPosition: NoteCardBannerTitlePosition) => void;
};

const FONT_SCALE_MIN = 0.60;
const FONT_SCALE_MAX = 1.5;
const FONT_SCALE_STEP = 0.05;
const NOTE_CARD_HEIGHT_MIN = 320;
const NOTE_CARD_HEIGHT_MAX = 1400;
const NOTE_CARD_HEIGHT_STEP = 20;

function clampFontScale(value: number): number {
	if (!Number.isFinite(value)) return 1;
	return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, value));
}

function formatFontScalePercent(value: number): string {
	return `${Math.round(clampFontScale(value) * 100)}%`;
}

function formatHeightPx(value: number): string {
	return `${Math.round(value)}px`;
}

function SliderField(props: SliderFieldProps): React.JSX.Element {
	const dirtyRef = React.useRef(false);
	const commitIfDirty = React.useCallback((value: number): void => {
		if (!dirtyRef.current || !props.onCommit) return;
		dirtyRef.current = false;
		props.onCommit(value);
	}, [props]);
	const handleKeyUp = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>): void => {
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
		commitIfDirty(Number(event.currentTarget.value));
	}, [commitIfDirty]);

	return (
		<label className={styles.scaleField}>
			<div className={styles.scaleFieldHeader}>
				<span>{props.label}</span>
				<strong>{props.valueLabel}</strong>
			</div>
			<input
				type="range"
				className={styles.scaleSlider}
				min={props.min}
				max={props.max}
				step={props.step}
				value={props.value}
				onChange={(event) => {
					dirtyRef.current = true;
					props.onChange(Number(event.target.value));
				}}
				onPointerUp={(event) => commitIfDirty(Number(event.currentTarget.value))}
				onMouseUp={(event) => commitIfDirty(Number(event.currentTarget.value))}
				onBlur={(event) => commitIfDirty(Number(event.currentTarget.value))}
				onKeyUp={handleKeyUp}
			/>
		</label>
	);
}

export function AppearanceModal(props: AppearanceModalProps): React.JSX.Element | null {
	const [category, setCategory] = React.useState<ThemeCategory>(() => getThemeCategory(props.themeId));
	const [activePane, setActivePane] = React.useState<AppearancePane>('theme');

	// Display-size uses a deferred-commit pattern to prevent a database write
	// on every tick of the sliders:
	//   displaySizeDraft  – live values shown in the UI while dragging
	//   displaySizeInitial – values captured when the pane was opened, used both
	//                        to detect changes (enables the Save button) and to
	//                        revert the live preview when the user discards.
	// The props.onChange callbacks are still called on every slider move so the
	// rest of the app shows a live preview; only the Commit callbacks (which
	// trigger a persistence write) are deferred to the explicit Save click.
	const [displaySizeDraft, setDisplaySizeDraft] = React.useState(() => ({
		noteCardFontScale: props.noteCardFontScale,
		noteEditorFontScale: props.noteEditorFontScale,
		noteCardMaxHeightPx: props.noteCardMaxHeightPx,
		noteCardBannerTitlePosition: props.noteCardBannerTitlePosition,
		defaultBanners: areDefaultNoteBannersEnabled(),
		bannerColorsCard: doesBannerColorCard(),
	}));
	const [displaySizeInitial, setDisplaySizeInitial] = React.useState(() => ({
		noteCardFontScale: props.noteCardFontScale,
		noteEditorFontScale: props.noteEditorFontScale,
		noteCardMaxHeightPx: props.noteCardMaxHeightPx,
		noteCardBannerTitlePosition: props.noteCardBannerTitlePosition,
		defaultBanners: areDefaultNoteBannersEnabled(),
		bannerColorsCard: doesBannerColorCard(),
	}));
	const hasDisplaySizeChanges = (
		displaySizeDraft.noteCardFontScale !== displaySizeInitial.noteCardFontScale ||
		displaySizeDraft.noteEditorFontScale !== displaySizeInitial.noteEditorFontScale ||
		displaySizeDraft.noteCardMaxHeightPx !== displaySizeInitial.noteCardMaxHeightPx ||
		displaySizeDraft.noteCardBannerTitlePosition !== displaySizeInitial.noteCardBannerTitlePosition ||
		displaySizeDraft.defaultBanners !== displaySizeInitial.defaultBanners ||
		displaySizeDraft.bannerColorsCard !== displaySizeInitial.bannerColorsCard
	);

	// Reset to the default pane each time the modal OPENS.
	//
	// Two things matter here, and the old version got both wrong:
	//
	// 1. This is a layout effect, not a regular one. The modal renders null while
	//    closed instead of unmounting, so it keeps whatever pane the user last
	//    selected in state. With a normal effect React paints that stale pane and
	//    only then runs the reset — which is exactly the flash of the previous
	//    pane snapping back to Theme on reopen. A layout effect lands the reset
	//    before the browser paints, so the modal simply opens on Theme.
	//
	// 2. It fires only on the closed→open transition. themeId has to stay in the
	//    dependency list, but re-running the reset whenever the theme changes
	//    would drag the user back to the Theme pane mid-edit — changing the theme
	//    while sitting on Language or Display shouldn't move them. Keeping the
	//    category in step with a live theme change is the separate effect below.
	const wasOpenRef = React.useRef(false);
	React.useLayoutEffect(() => {
		const justOpened = props.isOpen && !wasOpenRef.current;
		wasOpenRef.current = props.isOpen;
		if (!justOpened) return;
		setActivePane('theme');
		setCategory(getThemeCategory(props.themeId));
	}, [props.isOpen, props.themeId]);

	// Keep the theme category in step when the theme itself changes while open.
	React.useEffect(() => {
		if (!props.isOpen) return;
		setCategory(getThemeCategory(props.themeId));
	}, [props.isOpen, props.themeId]);

	// Lightest first in every family. They used to come in whatever order each family was defined:
	// Catppuccin light to dark, Gruvbox dark to light, Earth and Nord mixed.
	const themesInCategory = React.useMemo(() => {
		return sortThemesLightestFirst(props.themeOptions.filter((theme) => getThemeCategory(theme.id) === category));
	}, [category, props.themeOptions]);

	// The chosen theme is in view whenever the list appears: on opening, and on switching family.
	// The list scrolls, not the window, and never on a tap: picking a theme must not move the list
	// under the finger. A layout effect, so the list is already in place when it's painted.
	const themeListRef = React.useRef<HTMLDivElement | null>(null);
	React.useLayoutEffect(() => {
		if (!props.isOpen || activePane !== 'theme') return;
		const list = themeListRef.current;
		const active = list?.querySelector<HTMLElement>('[aria-current="true"]');
		if (!list || !active) return;
		const listRect = list.getBoundingClientRect();
		const itemRect = active.getBoundingClientRect();
		const itemTop = itemRect.top - listRect.top + list.scrollTop;
		const visible = itemTop >= list.scrollTop && itemTop + itemRect.height <= list.scrollTop + list.clientHeight;
		if (!visible) list.scrollTop = Math.max(0, itemTop - (list.clientHeight - itemRect.height) / 2);
		// themeId left out on purpose: a tap changes it, and a tap mustn't scroll anything.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [props.isOpen, activePane, category]);

	// "Your theme" (core/customTheme.ts). The colours being picked are shown on the whole app as they're
	// picked, while "Your theme" is the family on show; saved only by Save, on this device only. Moving to
	// another family, or closing the window any way at all, puts the real theme back if it wasn't saved.
	const showingCustom = props.isOpen && category === 'custom';
	const [customDraft, setCustomDraft] = React.useState<CustomThemeColors | null>(null);
	const [customAdvanced, setCustomAdvanced] = React.useState(false);
	const [customStatus, setCustomStatus] = React.useState<CustomThemeStatus>(null);
	// The colour the picker is open on (CustomThemePicker), and every colour as it was when it opened,
	// which is what Cancel puts back.
	const [pickerKey, setPickerKey] = React.useState<CustomThemeKey | null>(null);
	const pickerStartRef = React.useRef<CustomThemeColors | null>(null);
	const themeIdRef = React.useRef(props.themeId);
	themeIdRef.current = props.themeId;
	const previewingRef = React.useRef(false);

	// Where "Your theme" starts when nothing is saved yet: the theme in use, its own colours.
	const customStart = React.useCallback((): CustomThemeColors => {
		const fromCurrent = props.themeId === CUSTOM_THEME_ID ? null : customThemeFromVariables(getTheme(props.themeId).variables);
		return fromCurrent ?? (isLightTheme(props.themeId) ? CUSTOM_THEME_LIGHT_START : CUSTOM_THEME_DARK_START);
	}, [props.themeId]);

	React.useEffect(() => {
		if (!showingCustom) {
			setCustomDraft(null);
			setCustomAdvanced(false);
			setCustomStatus(null);
			setPickerKey(null);
			pickerStartRef.current = null;
			return;
		}
		setCustomDraft((draft) => draft ?? readCustomTheme() ?? customStart());
	}, [showingCustom, customStart]);

	// A colour picker reports every step of a drag, and each preview restyles the whole app, so at most
	// one a frame: on a phone with a full grid, every step would stutter.
	React.useEffect(() => {
		if (showingCustom && customDraft) {
			previewingRef.current = true;
			const frame = window.requestAnimationFrame(() => previewCustomTheme(customDraft));
			return () => window.cancelAnimationFrame(frame);
		}
		if (previewingRef.current) {
			previewingRef.current = false;
			applyTheme(themeIdRef.current);
		}
	}, [showingCustom, customDraft]);

	// Gone altogether (signed out with it open): the real theme back too.
	React.useEffect(() => () => {
		if (previewingRef.current) applyTheme(themeIdRef.current);
	}, []);

	const savedCustom = React.useMemo(() => (showingCustom ? readCustomTheme() : null), [showingCustom, customStatus, props.themeId]);
	const customUndoTarget = savedCustom ?? (showingCustom ? customStart() : null);
	const canUndoCustom = Boolean(customDraft && customUndoTarget && !sameCustomTheme(customDraft, customUndoTarget));
	const canSaveCustom = Boolean(customDraft && (!sameCustomTheme(customDraft, savedCustom) || props.themeId !== CUSTOM_THEME_ID));

	const setCustomBaseColor = (key: CustomThemeKey, value: string) => {
		if (!isHexColor(value)) return;
		setCustomStatus(null);
		setCustomDraft((draft) => (draft
			? deriveCustomTheme({
				'--color-app-bg': draft['--color-app-bg'],
				'--color-surface': draft['--color-surface'],
				'--color-text': draft['--color-text'],
				'--color-accent': draft['--color-accent'],
				[key]: value.toLowerCase(),
			})
			: draft));
	};
	const setCustomDerivedColor = (key: CustomThemeKey, value: string) => {
		if (!isHexColor(value)) return;
		setCustomStatus(null);
		setCustomDraft((draft) => (draft ? { ...draft, [key]: value.toLowerCase() } : draft));
	};
	const pickerKeys: readonly CustomThemeKey[] = customAdvanced
		? [...CUSTOM_THEME_BASE_KEYS, ...CUSTOM_THEME_DERIVED_KEYS]
		: CUSTOM_THEME_BASE_KEYS;
	const openCustomPicker = (key: CustomThemeKey) => {
		pickerStartRef.current = customDraft;
		setPickerKey(key);
	};
	const closeCustomPicker = (keep: boolean) => {
		const start = pickerStartRef.current;
		pickerStartRef.current = null;
		setPickerKey(null);
		if (!keep && start) setCustomDraft(start);
	};
	const setCustomPickedColor = (key: CustomThemeKey, value: string) => {
		if ((CUSTOM_THEME_BASE_KEYS as readonly CustomThemeKey[]).includes(key)) setCustomBaseColor(key, value);
		else setCustomDerivedColor(key, value);
	};
	const saveCustom = () => {
		if (!customDraft) return;
		if (!writeCustomTheme(customDraft)) {
			setCustomStatus('not-saved');
			return;
		}
		setCustomStatus('saved');
		props.onThemeChange(CUSTOM_THEME_ID);
	};

	const activateDisplaySizePane = () => {
		const initial = {
			noteCardFontScale: props.noteCardFontScale,
			noteEditorFontScale: props.noteEditorFontScale,
			noteCardMaxHeightPx: props.noteCardMaxHeightPx,
			noteCardBannerTitlePosition: props.noteCardBannerTitlePosition,
			defaultBanners: areDefaultNoteBannersEnabled(),
			bannerColorsCard: doesBannerColorCard(),
		};
		setDisplaySizeInitial(initial);
		setDisplaySizeDraft(initial);
		setActivePane('display-size');
	};

	const revertDisplaySizePreview = () => {
		props.onNoteCardFontScaleChange(displaySizeInitial.noteCardFontScale);
		props.onNoteEditorFontScaleChange(displaySizeInitial.noteEditorFontScale);
		props.onNoteCardMaxHeightPxChange(displaySizeInitial.noteCardMaxHeightPx);
		props.onNoteCardBannerTitlePositionChange(displaySizeInitial.noteCardBannerTitlePosition);
		setDefaultNoteBannersEnabled(displaySizeInitial.defaultBanners);
		setBannerColorsCard(displaySizeInitial.bannerColorsCard);
	};

	// Only a press that starts and ends beside the window closes it (core/backdropDismiss.ts).
	const backdrop = useBackdropDismiss(() => {
		if (hasDisplaySizeChanges) revertDisplaySizePreview();
		props.onClose();
	});

	if (!props.isOpen) return null;

	return (
		<>
		<div className={`${styles.subOverlay}${pickerKey ? ` ${styles.subOverlayPeeking}` : ''}`} role="presentation" {...backdrop}>
			<section
				className={styles.subModal}
				role="dialog"
				aria-modal="true"
				aria-label={props.t('prefs.appearance')}
				onClick={(e) => e.stopPropagation()}
			>
				<header className={styles.subHeader}>
					<h3 className={styles.subTitle}>{props.t('prefs.appearance')}</h3>
					<button type="button" className={styles.iconButton} onClick={() => { if (hasDisplaySizeChanges) revertDisplaySizePreview(); props.onClose(); }} aria-label={props.t('common.close')}>
						✕
					</button>
				</header>

				<div className={styles.subBody}>
					<div className={`${styles.appearanceLayout}${activePane === 'theme' ? ` ${styles.appearanceLayoutFill}` : ''}`}>
						<nav className={styles.appearanceNav} aria-label={props.t('prefs.appearance')}>
							<button
								type="button"
								className={`${styles.appearanceNavItem}${activePane === 'theme' ? ` ${styles.appearanceNavItemActive}` : ''}`}
								onClick={() => setActivePane('theme')}
								aria-current={activePane === 'theme' ? 'true' : undefined}
							>
								{props.t('prefs.theme')}
							</button>
							<button
								type="button"
								className={`${styles.appearanceNavItem}${activePane === 'language' ? ` ${styles.appearanceNavItemActive}` : ''}`}
								onClick={() => setActivePane('language')}
								aria-current={activePane === 'language' ? 'true' : undefined}
							>
								{props.t('prefs.language')}
							</button>
							<button
								type="button"
								className={`${styles.appearanceNavItem}${activePane === 'display-size' ? ` ${styles.appearanceNavItemActive}` : ''}`}
							onClick={() => activateDisplaySizePane()}
								aria-current={activePane === 'display-size' ? 'true' : undefined}
							>
								{props.t('prefs.displaySize')}
							</button>
						</nav>

						<div className={styles.appearanceContent}>
							{activePane === 'theme' ? (
								<>
									<label className={styles.field}>
										<span>{props.t('prefs.theme')}</span>
										<select value={category} onChange={(e) => setCategory(e.target.value as ThemeCategory)}>
											<option value="built-in">{props.t('prefs.themeCategoryBuiltIn')}</option>
											<option value="earth">{props.t('prefs.themeCategoryEarth')}</option>
											<option value="nord">{props.t('prefs.themeCategoryNord')}</option>
											<option value="catppuccin">{props.t('prefs.themeCategoryCatppuccin')}</option>
											<option value="gruvbox">{props.t('prefs.themeCategoryGruvbox')}</option>
											<option value="everforest">{props.t('prefs.themeCategoryEverforest')}</option>
											<option value="rose-pine">{props.t('prefs.themeCategoryRosePine')}</option>
											<option value="tokyo-night">{props.t('prefs.themeCategoryTokyoNight')}</option>
											<option value="custom">{props.t('prefs.themeCategoryCustom')}</option>
										</select>
									</label>

									{category === 'custom' ? (
										customDraft ? (
											<CustomThemeEditor
												t={props.t}
												draft={customDraft}
												advanced={customAdvanced}
												onAdvancedChange={setCustomAdvanced}
												onBaseColorChange={setCustomBaseColor}
												onDerivedColorChange={setCustomDerivedColor}
												onOpenPicker={openCustomPicker}
												onStartFrom={(which) => {
													setCustomStatus(null);
													setCustomDraft(which === 'light' ? CUSTOM_THEME_LIGHT_START : CUSTOM_THEME_DARK_START);
												}}
												onUndo={() => {
													setCustomStatus(null);
													if (customUndoTarget) setCustomDraft(customUndoTarget);
												}}
												canUndo={canUndoCustom}
												onSave={saveCustom}
												canSave={canSaveCustom}
												status={customStatus}
											/>
										) : null
									) : (

									<div ref={themeListRef} className={styles.themeList} role="list" aria-label={props.t('prefs.theme')}>
										{themesInCategory.map((theme) => {
											const isActive = theme.id === props.themeId;
											return (
												<button
													key={theme.id}
													type="button"
													role="listitem"
													className={`${styles.themeListItem}${isActive ? ` ${styles.themeListItemActive}` : ''}`}
													onClick={() => props.onThemeChange(theme.id)}
													aria-current={isActive ? 'true' : undefined}
												>
													{stripThemePrefixForDisplay(theme)}
												</button>
											);
										})}
									</div>
								)}
								</>
							) : null}

							{activePane === 'language' ? (
								<label className={styles.field}>
									<span>{props.t('prefs.language')}</span>
									<select value={props.language} onChange={(event) => props.onLanguageChange(event.target.value as LocaleCode)}>
										{props.languageOptions.map((locale) => (
											<option key={locale.code} value={locale.code}>
												{locale.label}
											</option>
										))}
									</select>
								</label>
							) : null}

							{activePane === 'display-size' ? (
								<div className={styles.displaySizeSection}>
									<SliderField
										label={props.t('prefs.noteCardFontScale')}
										valueLabel={formatFontScalePercent(displaySizeDraft.noteCardFontScale)}
										value={clampFontScale(displaySizeDraft.noteCardFontScale)}
										min={FONT_SCALE_MIN}
										max={FONT_SCALE_MAX}
										step={FONT_SCALE_STEP}
										onChange={(v) => {
											setDisplaySizeDraft((d) => ({ ...d, noteCardFontScale: v }));
											props.onNoteCardFontScaleChange(v);
										}}
									/>

									<SliderField
										label={props.t('prefs.noteEditorFontScale')}
										valueLabel={formatFontScalePercent(displaySizeDraft.noteEditorFontScale)}
										value={clampFontScale(displaySizeDraft.noteEditorFontScale)}
										min={FONT_SCALE_MIN}
										max={FONT_SCALE_MAX}
										step={FONT_SCALE_STEP}
										onChange={(v) => {
											setDisplaySizeDraft((d) => ({ ...d, noteEditorFontScale: v }));
											props.onNoteEditorFontScaleChange(v);
										}}
									/>

									<SliderField
										label={props.t('prefs.noteCardMaxHeight')}
										valueLabel={formatHeightPx(displaySizeDraft.noteCardMaxHeightPx)}
										value={displaySizeDraft.noteCardMaxHeightPx}
										min={NOTE_CARD_HEIGHT_MIN}
										max={NOTE_CARD_HEIGHT_MAX}
										step={NOTE_CARD_HEIGHT_STEP}
										onChange={(v) => {
											setDisplaySizeDraft((d) => ({ ...d, noteCardMaxHeightPx: v }));
											props.onNoteCardMaxHeightPxChange(v);
										}}
									/>

									<label className={styles.field}>
										<span>{props.t('prefs.noteCardBannerTitlePosition')}</span>
										<select
											value={displaySizeDraft.noteCardBannerTitlePosition}
											onChange={(event) => {
												const value = event.target.value as NoteCardBannerTitlePosition;
												setDisplaySizeDraft((draft) => ({ ...draft, noteCardBannerTitlePosition: value }));
												props.onNoteCardBannerTitlePositionChange(value);
											}}
										>
											<option value="below">{props.t('prefs.noteCardBannerTitlePositionBelow')}</option>
											<option value="above">{props.t('prefs.noteCardBannerTitlePositionAbove')}</option>
										</select>
									</label>

									{/* Default banners (core/noteBannerDefaults.ts): this device only, previewed live like the rest. */}
									<label className={styles.field}>
										<span>{props.t('noteBanners.defaultsToggle')}</span>
										<select
											value={displaySizeDraft.defaultBanners ? 'on' : 'off'}
											data-default-banners-toggle=""
											onChange={(event) => {
												const value = event.target.value === 'on';
												setDisplaySizeDraft((draft) => ({ ...draft, defaultBanners: value }));
												setDefaultNoteBannersEnabled(value);
											}}
										>
											<option value="on">{props.t('noteBanners.defaultsOn')}</option>
											<option value="off">{props.t('noteBanners.defaultsOff')}</option>
										</select>
										<small className={styles.fieldHint}>{props.t('noteBanners.defaultsToggleHint')}</small>
									</label>

									{/* Cards coloured from their banner (core/noteBannerCardColors.ts): this device only too. */}
									<label className={styles.field}>
										<span>{props.t('noteBanners.cardColorToggle')}</span>
										<select
											value={displaySizeDraft.bannerColorsCard ? 'on' : 'off'}
											data-banner-card-color-toggle=""
											onChange={(event) => {
												const value = event.target.value === 'on';
												setDisplaySizeDraft((draft) => ({ ...draft, bannerColorsCard: value }));
												setBannerColorsCard(value);
											}}
										>
											<option value="off">{props.t('noteBanners.defaultsOff')}</option>
											<option value="on">{props.t('noteBanners.defaultsOn')}</option>
										</select>
										<small className={styles.fieldHint}>{props.t('noteBanners.cardColorToggleHint')}</small>
									</label>

									<div className={styles.displaySizeSaveRow}>
										<button
											type="button"
											className={styles.displaySizeSaveButton}
											disabled={!hasDisplaySizeChanges}
											onClick={() => {
												props.onNoteCardFontScaleCommit(displaySizeDraft.noteCardFontScale);
												props.onNoteEditorFontScaleCommit(displaySizeDraft.noteEditorFontScale);
												props.onNoteCardMaxHeightPxCommit(displaySizeDraft.noteCardMaxHeightPx);
												props.onNoteCardBannerTitlePositionCommit(displaySizeDraft.noteCardBannerTitlePosition);
												setDisplaySizeInitial({ ...displaySizeDraft });
											}}
										>
											{props.t('common.save')}
										</button>
									</div>
								</div>
							) : null}
						</div>
					</div>
				</div>

				<footer className={styles.subFooter}>
					<button
						type="button"
						className={styles.subBackButton}
						onClick={() => { if (hasDisplaySizeChanges) revertDisplaySizePreview(); props.onBack(); }}
						aria-label={props.t('common.back')}
					>
						← {props.t('common.back')}
					</button>
				</footer>
			</section>
		</div>
		{pickerKey && customDraft ? (
			<CustomThemePicker
				t={props.t}
				keys={pickerKeys}
				colorKey={pickerKey}
				labelOf={(key) => props.t(customThemeLabelKey(key))}
				draft={customDraft}
				onColorKeyChange={setPickerKey}
				onColorChange={setCustomPickedColor}
				onDone={() => closeCustomPicker(true)}
				onCancel={() => closeCustomPicker(false)}
			/>
		) : null}
		</>
	);
}
