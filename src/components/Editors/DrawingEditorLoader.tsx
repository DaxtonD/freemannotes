import React from 'react';
import type { DrawingEditor as DrawingEditorComponent } from './DrawingEditor';
import { useI18n } from '../../core/i18n';
import { logClientEvent } from '../../core/debugLogger';
import { recordSyncDiagEvent } from '../../core/syncTimingDiagnostics';
import styles from './DrawingEditorLoader.module.css';

// The drawing editor, its code fetched the first time a drawing opens, and what happens when that
// goes wrong.
//
// It used to sit behind an error boundary whose fallback read "Loading editor…", full screen, with
// no way out. So anything that broke while opening a drawing looked like loading that never ended,
// told nobody what had happened, and stayed that way until the app was closed (his report, 2026-12-27:
// offline, add a drawing, stuck; back online, still stuck). The likeliest cause is code that isn't
// there any more: a new version takes over while this page is hidden or an editor is open, the page
// keeps running the old one (pwa.ts puts the reload off until then), and the old version's drawing
// editor has gone from the cache and from the server alike. Now the failure says so, is written to
// the debug log and the ?syncDiag=1 report, and offers Try again, Reload Freeman and Close.

type DrawingEditorProps = React.ComponentProps<typeof DrawingEditorComponent>;

// A failed fetch isn't kept, so Try again really fetches again. React.lazy keeps whatever its loader
// returned for good, which is why Try again also makes a new lazy component.
let editorModule: Promise<{ default: typeof DrawingEditorComponent }> | null = null;
function loadDrawingEditor(): Promise<{ default: typeof DrawingEditorComponent }> {
	if (!editorModule) {
		editorModule = import('./DrawingEditor')
			.then((module) => ({ default: module.DrawingEditor }))
			.catch((error: unknown) => {
				editorModule = null;
				throw error;
			});
	}
	return editorModule;
}

/** The browser couldn't fetch a piece of the app's code (each browser words it its own way). */
export function isModuleLoadError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? '');
	return /dynamically imported module|importing a module script failed|failed to fetch|error loading/i.test(message);
}

type BoundaryProps = { children: React.ReactNode; renderError: (error: unknown) => React.ReactNode };
type BoundaryState = { failed: boolean; error: unknown };

class DrawingEditorBoundary extends React.Component<BoundaryProps, BoundaryState> {
	override state: BoundaryState = { failed: false, error: null };

	static getDerivedStateFromError(error: unknown): BoundaryState {
		return { failed: true, error };
	}

	override componentDidCatch(error: unknown): void {
		const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
		console.error('[drawing] the editor failed to open', error);
		recordSyncDiagEvent(`drawing editor: FAILED to open: ${text}`);
		void logClientEvent('DRAWING_EDITOR_FAILED', { error: text, moduleLoad: isModuleLoadError(error) });
	}

	override render(): React.ReactNode {
		return this.state.failed ? this.props.renderError(this.state.error) : this.props.children;
	}
}

export function DrawingEditorLoader(props: DrawingEditorProps): React.JSX.Element {
	const { t } = useI18n();
	const [attempt, setAttempt] = React.useState(0);
	// eslint-disable-next-line react-hooks/exhaustive-deps -- a new attempt is what makes a new one
	const LazyDrawingEditor = React.useMemo(() => React.lazy(loadDrawingEditor), [attempt]);
	const titleId = React.useId();

	const renderError = (error: unknown): React.ReactNode => (
		<div className={styles.surface} role="presentation">
			<section className={styles.card} role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
				<h2 id={titleId} className={styles.title}>{t('app.drawingOpenFailedTitle')}</h2>
				<p className={styles.body}>
					{isModuleLoadError(error) ? t('app.drawingOpenFailedUpdate') : t('app.drawingOpenFailedOther')}
				</p>
				{/* The same three, in the same places, whatever went wrong. */}
				<div className={styles.actions}>
					<button type="button" className={styles.secondaryButton} onClick={() => props.onClose()}>
						{t('common.close')}
					</button>
					<button type="button" className={styles.secondaryButton} onClick={() => setAttempt((count) => count + 1)}>
						{t('app.tryAgain')}
					</button>
					<button type="button" className={styles.primaryButton} onClick={() => window.location.reload()}>
						{t('app.reloadFreeman')}
					</button>
				</div>
			</section>
		</div>
	);

	return (
		<DrawingEditorBoundary key={attempt} renderError={renderError}>
			<React.Suspense
				fallback={
					<div className={styles.surface} role="presentation">
						<div className={styles.loading}>{t('app.loadingEditor')}</div>
					</div>
				}
			>
				<LazyDrawingEditor {...props} />
			</React.Suspense>
		</DrawingEditorBoundary>
	);
}
