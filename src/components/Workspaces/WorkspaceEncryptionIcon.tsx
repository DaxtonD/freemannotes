import React from 'react';
import styles from './WorkspaceEncryptionIcon.module.css';

// The folder beside a workspace's name: a plain one for an ordinary workspace, one with a small
// lock for an encrypted one (board 17 of the encryption canvas, his pick 2027-01-02). The encrypted
// folder leaves its bottom-right corner open for the lock rather than painting over the outline, so
// it needs no background colour and looks right on any row, hovered, active or in any theme.
//
// Whether it's encrypted is the caller's to say, and must be what the DEVICE will do: a workspace
// list item's `encrypted` (which already keeps what this device knows, whatever the server says
// later) or isEncryptedWorkspaceHere / isEncryptedDocHere. Never a raw server flag.
//
// No i18n here on purpose: the label comes in as a prop, so the screen tests can render it.

const FOLDER = 'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z';
// The same folder, stopping short of the corner where the lock sits.
const FOLDER_OPEN_CORNER = 'M21 11V9.5A2.5 2.5 0 0 0 18.5 7H11L9 5H5.5A2.5 2.5 0 0 0 3 7.5v10A2.5 2.5 0 0 0 5.5 20H11';

type Props = {
	/** true: encrypted. false: not. null: no icon, but the space is kept so names line up (Shared With Me). */
	encrypted: boolean | null;
	/** What a screen reader hears ("Encrypted" / "Not encrypted"). Leave out where words beside it already say so. */
	label?: string;
	size?: number;
	/** Take the colour from the parent instead of accent / muted (the + button's row uses the workspace's colour). */
	inheritColor?: boolean;
	className?: string;
};

export function WorkspaceEncryptionIcon({ encrypted, label, size = 18, inheritColor = false, className }: Props): React.ReactElement {
	const tone = inheritColor || encrypted === null ? '' : encrypted ? styles.encrypted : styles.plain;
	const classes = [styles.icon, tone, className || ''].filter(Boolean).join(' ');
	const box = { width: size, height: size };
	if (encrypted === null) return <span className={classes} style={box} aria-hidden="true" />;
	return (
		<span className={classes} style={box} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}>
			<svg
				viewBox="0 0 24 24"
				width={size}
				height={size}
				fill="none"
				stroke="currentColor"
				strokeWidth={1.9}
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
				focusable="false"
				data-encrypted={encrypted ? 'yes' : 'no'}
			>
				{encrypted ? (
					<>
						<path d={FOLDER_OPEN_CORNER} />
						<rect x="13.5" y="15.5" width="7" height="5.5" rx="1.2" />
						<path d="M15 15.5V14a2 2 0 0 1 4 0v1.5" />
					</>
				) : (
					<path d={FOLDER} />
				)}
			</svg>
		</span>
	);
}

type NameLineProps = {
	/** The workspace's name, or the note's title in the note's Share window. */
	name: string;
	encrypted: boolean;
	/** The line under it: "Encrypted", or "In Work · Not encrypted". */
	detail: string;
	nameClassName?: string;
};

/**
 * The Share windows' heading: the name, large, with the icon, and the words under it, so the icon
 * never has to be decoded (his "words where you look" rule). Both Share windows use it.
 */
export function EncryptionNameLine({ name, encrypted, detail, nameClassName }: NameLineProps): React.ReactElement {
	return (
		<div className={styles.nameBlock}>
			<div className={styles.nameLine}>
				<WorkspaceEncryptionIcon encrypted={encrypted} size={24} />
				<span className={[styles.name, nameClassName || ''].filter(Boolean).join(' ')}>{name}</span>
			</div>
			<p className={`${styles.detail} ${encrypted ? styles.encrypted : styles.plain}`}>{detail}</p>
		</div>
	);
}
