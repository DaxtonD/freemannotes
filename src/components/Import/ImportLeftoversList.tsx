import React from 'react';
import { countText } from '../../core/countText';
import { useI18n } from '../../core/i18n';
import type { ImportLeftovers } from '../../core/import/ImportTypes';
import styles from './ImportFlow.module.css';

/** A line about some files, opening to show which ones. */
export function NamedFiles(props: { text: string; names: readonly string[] }): React.JSX.Element {
	return (
		<details className={styles.details}>
			<summary>{props.text}</summary>
			<ul>{props.names.slice(0, 200).map((name, index) => <li key={`${index}-${name}`}>{name}</li>)}</ul>
		</details>
	);
}

/** What won't be coming along, in so many words. Nothing at all when everything is. */
export function ImportLeftoversList(props: { leftovers: ImportLeftovers }): React.JSX.Element | null {
	const { t } = useI18n();
	const { unreadable, missingFiles, unsupportedFiles, trashed, empty } = props.leftovers;
	const named: Array<[string, readonly string[]]> = [
		['importExport.leftUnreadable', unreadable],
		['importExport.leftMissing', missingFiles],
		['importExport.leftUnsupported', unsupportedFiles],
	];
	if (trashed === 0 && empty === 0 && named.every(([, names]) => names.length === 0)) return null;
	return (
		<div className={styles.leftovers}>
			<p className={styles.fieldLabel}>{t('importExport.leftTitle')}</p>
			{trashed > 0 ? <p className={styles.text}>{countText(t, 'importExport.leftTrashed', trashed)}</p> : null}
			{empty > 0 ? <p className={styles.text}>{countText(t, 'importExport.leftEmpty', empty)}</p> : null}
			{named.map(([key, names]) => (names.length > 0 ? <NamedFiles key={key} text={countText(t, key, names.length)} names={names} /> : null))}
		</div>
	);
}
