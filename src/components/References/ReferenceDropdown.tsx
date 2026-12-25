import React from 'react';
import { translate } from '../../core/translate';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faUser, faNoteSticky, faListCheck, faPencil, faBell, faEye, faPenToSquare, faXmark } from '@fortawesome/free-solid-svg-icons';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import type { ReferenceGroup, ReferenceResult } from '../../core/references/ReferenceProvider';
import styles from './ReferenceDropdown.module.css';

function noteIcon(noteType?: string): IconDefinition {
	switch (noteType) {
		case 'checklist': return faListCheck;
		case 'drawing':   return faPencil;
		case 'reminder':  return faBell;
		default:          return faNoteSticky;
	}
}

export interface RolePickState {
	result: ReferenceResult;
	roleIndex: 0 | 1; // 0 = VIEWER, 1 = EDITOR
}

interface Props {
	groups: ReferenceGroup[];
	selectedIndex: number;
	onSelect: (result: ReferenceResult) => void;
	maxHeight?: number;
	rolePick?: RolePickState | null;
	onRoleConfirm?: (idx: 0 | 1) => void;
	onDismiss?: () => void;
}

/** "Sam can't see this note yet": the first word of a full name reads naturally; a lone word stays. */
function firstName(label: string): string {
	const first = label.trim().split(/\s+/)[0];
	return first || label;
}

export default function ReferenceDropdown({ groups, selectedIndex, onSelect, maxHeight, rolePick, onRoleConfirm, onDismiss }: Props) {
	const dropdownStyle = maxHeight ? { maxHeight: `${maxHeight}px` } : undefined;

	if (rolePick) {
		const { result, roleIndex } = rolePick;
		return (
			<div className={styles.dropdown} style={dropdownStyle}>
				{onDismiss && (
					<div className={styles.mobileBar}>
						<button type="button" className={styles.dismissBtn} onMouseDown={(e) => { e.preventDefault(); onDismiss(); }}>
							<FontAwesomeIcon icon={faXmark} />
						</button>
					</div>
				)}
				<div className={styles.rolePickHeader}>
					{result.avatarUrl ? (
						<img src={result.avatarUrl} className={styles.avatar} alt="" />
					) : (
						<span className={styles.iconWrap}>
							<FontAwesomeIcon icon={faUser} />
						</span>
					)}
					<span className={styles.rolePickName}>{result.label}</span>
				</div>
				{/* Only asked about someone who's about to be invited, so say that's what this is. */}
				<p className={styles.rolePickExplain}>
					{translate('references.inviteExplain').replace('{name}', () => firstName(result.label))}
				</p>
				<div className={styles.rolePickButtons}>
					<button
						type="button"
						className={`${styles.roleBtn}${roleIndex === 0 ? ` ${styles.roleBtnActive}` : ''}`}
						onMouseDown={(e) => { e.preventDefault(); onRoleConfirm?.(0); }}
					>
						<FontAwesomeIcon icon={faEye} />
						{translate('references.roleViewer')}
					</button>
					<button
						type="button"
						className={`${styles.roleBtn}${roleIndex === 1 ? ` ${styles.roleBtnActive}` : ''}`}
						onMouseDown={(e) => { e.preventDefault(); onRoleConfirm?.(1); }}
					>
						<FontAwesomeIcon icon={faPenToSquare} />
						{translate('references.roleEditor')}
					</button>
				</div>
			</div>
		);
	}

	let absoluteIndex = 0;

	const mobileBar = onDismiss ? (
		<div className={styles.mobileBar}>
			<button type="button" className={styles.dismissBtn} onMouseDown={(e) => { e.preventDefault(); onDismiss(); }}>
				<FontAwesomeIcon icon={faXmark} />
			</button>
		</div>
	) : null;

	if (groups.length === 0) {
		return (
			<div className={styles.dropdown} style={dropdownStyle}>
				{mobileBar}
				<div className={styles.empty}>{translate('references.noResults')}</div>
			</div>
		);
	}

	return (
		<div className={styles.dropdown} style={dropdownStyle}>
			{mobileBar}
			{groups.map((group) => (
				<div key={group.key ?? group.type} className={styles.group}>
					<div className={styles.groupLabel}>{group.groupLabel}</div>
					{group.message ? <div className={styles.empty}>{group.message}</div> : null}
					{group.results.map((result) => {
						const idx = absoluteIndex++;
						return (
							<button
								key={result.id}
								type="button"
								className={`${styles.item}${idx === selectedIndex ? ` ${styles.selected}` : ''}`}
								onMouseDown={(e) => {
									e.preventDefault();
									onSelect(result);
								}}
							>
								{result.type === 'user' && result.avatarUrl ? (
									<img src={result.avatarUrl} className={styles.avatar} alt="" />
								) : (
									<span className={styles.iconWrap}>
										<FontAwesomeIcon icon={result.type === 'user' ? faUser : noteIcon(result.noteType)} />
									</span>
								)}
								<span className={styles.label}>{result.label}</span>
								{result.sublabel && (
									<span className={styles.sublabel}>{result.sublabel}</span>
								)}
							</button>
						);
					})}
				</div>
			))}
		</div>
	);
}
