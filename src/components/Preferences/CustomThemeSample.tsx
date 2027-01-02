import React from 'react';
import { CUSTOM_THEME_BASE_KEYS, type CustomThemeKey } from '../../core/customTheme';
import styles from './CustomThemePicker.module.css';

// The sample window above Your theme's picker (CustomThemePicker), for the nine colours the grid
// doesn't show: text boxes, buttons, the shade behind windows and so on. Without it, changing
// "Buttons" changed nothing anyone could see until they closed the picker and went looking.

const ON_THE_GRID: ReadonlySet<CustomThemeKey> = new Set(CUSTOM_THEME_BASE_KEYS);

/** Whether this colour gets the sample window: the four already show on the grid. */
export function needsThemeSample(key: CustomThemeKey): boolean {
	return !ON_THE_GRID.has(key);
}

/**
 * A little window over the shade, drawn in the theme's own colours (it sits outside the dock, so it
 * gets them, not the dock's fixed ones). Each part is labelled with the name of its colour. Above
 * the dock, so showing or hiding it never moves the controls.
 */
export function ThemeSample(props: { t: (key: string) => string }): React.JSX.Element {
	const { t } = props;
	return (
		<div className={styles.sample} aria-hidden="true" data-custom-theme-sample="">
			<div className={styles.sampleWindow}>
				<span className={styles.sampleTitle}>{t('prefs.customThemeSampleTitle')}</span>
				<span className={styles.sampleFaint}>{t('prefs.customThemeTextMuted')}</span>
				<span className={styles.sampleInput}>{t('prefs.customThemeInputText')}</span>
				<span className={styles.sampleRow}>
					<span className={styles.sampleButton}>{t('prefs.customThemeButtonText')}</span>
					<span className={styles.samplePanel}>{t('prefs.customThemeSurface2')}</span>
				</span>
			</div>
		</div>
	);
}
