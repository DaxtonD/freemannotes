import React from 'react';

// ── The phone's Back button for a screen inside a window ────────────────────────────────────────
//
// App keeps its own layers (editor, sidebar, Preferences, the Workspaces window...) in history as
// overlay snapshots, so Back closes them. A screen *inside* one of those, or a dialog App doesn't
// track, needs an entry of its own or Back skips it and closes whatever is underneath: the whole
// Workspaces window from its New workspace screen, say, with the name already typed.
//
// A layer is one history entry for as long as it's open, however many screens it shows. Each screen
// says what Back does on it (the same as its own Cancel or Back button) through a context, so a
// screen that mounts and unmounts as the person moves along doesn't push and pop entries as it goes:
// a pop lands late, and one landing after the next push closes the screen just opened.
//
// Two rules the layer keeps that every hand-rolled version here has got wrong at least once:
// - A layer closed by a button takes its entry away, or the next Back does nothing visible.
// - A layer handing over to another window (leaveThen) steps off its entry *first* and opens the
//   other window after, or that window's entry sits on an orphan of ours. Back from it lands on the
//   orphan, which App treats as "still inside the app" and leaves the window open.
//
// The key must also be listed in `isMobileDismissLayerHistoryState` (overlayHistory.ts), so App
// knows landing on it means still in the app.

export type BackTarget = {
	/** What Back does on the screen showing: its own Cancel or Back button. */
	onBack: () => void;
	/** The screen's own button is greyed (something is being sent): Back is ignored meanwhile. */
	disabled: boolean;
};

/** The bits of `window.history` a layer uses, so tests can hand it a fake one. */
export type HistoryPort = {
	readonly state: unknown;
	pushState(state: unknown, unused: string): void;
	back(): void;
};

export type BackButtonLayer = {
	/** Puts the layer's entry on top. */
	open(): void;
	/** Call from a `popstate` listener. */
	onPopState(): void;
	/** The layer went away by itself (a button): takes its entry away if it's still on top. */
	close(): void;
	/** Steps off the entry, then runs `next`. Runs `next` straight away when there's no entry. */
	leaveThen(next: () => void): void;
};

export function createBackButtonLayer(options: {
	key: string;
	history: HistoryPort;
	/** Runs a function once the current popstate has been handled by every listener. */
	afterThisEvent: (run: () => void) => void;
	target: () => BackTarget | null;
	/** Back with no screen saying what it does. Shouldn't happen; the layer just closes. */
	fallback: () => void;
}): BackButtonLayer {
	const { key, history } = options;
	let onTop = false;
	let handOff: (() => void) | null = null;
	const isOurs = (state: unknown) => Boolean(state && typeof state === 'object' && (state as Record<string, unknown>)[key] === true);
	const push = () => {
		history.pushState({ [key]: true }, '');
		onTop = true;
	};

	return {
		open: push,
		onPopState() {
			// Not ours to handle: our entry already went (a second quick Back reaching App's own), or
			// we landed on it because something above it went away.
			if (!onTop || isOurs(history.state)) return;
			onTop = false;
			if (handOff) {
				const next = handOff;
				handOff = null;
				// After App's own listener has applied the entry we landed on, so the next window's entry
				// goes on top of that and not under it. An ordering, not a wait.
				options.afterThisEvent(next);
				return;
			}
			const target = options.target();
			if (target?.disabled) {
				push();
				return;
			}
			(target ? target.onBack : options.fallback)();
		},
		close() {
			if (onTop && !handOff && isOurs(history.state)) history.back();
			onTop = false;
		},
		leaveThen(next) {
			if (onTop && !handOff && isOurs(history.state)) {
				handOff = next;
				history.back();
				return;
			}
			if (handOff) return; // already leaving: the first hand-over wins
			next();
		},
	};
}

/** Whether this device keeps App's layers in history at all (touch screens), as App does. */
function usesBackButtonLayers(): boolean {
	return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
}

type TargetRef = React.MutableRefObject<BackTarget | null>;
const BackButtonTargetContext = React.createContext<TargetRef | null>(null);

/**
 * One history entry under `key` while `open`. Returns the ref screens register on (hand it to
 * `BackButtonTargetProvider`) and `leaveThen` for handing over to another window.
 */
export function useBackButtonLayer(key: string, open: boolean, fallback: () => void): { targetRef: TargetRef; leaveThen: (next: () => void) => void } {
	const targetRef = React.useRef<BackTarget | null>(null);
	const layerRef = React.useRef<BackButtonLayer | null>(null);
	const fallbackRef = React.useRef(fallback);
	fallbackRef.current = fallback;

	React.useEffect(() => {
		if (!open || !usesBackButtonLayers()) return;
		const layer = createBackButtonLayer({
			key,
			history: window.history,
			afterThisEvent: (run) => window.setTimeout(run, 0),
			target: () => targetRef.current,
			fallback: () => fallbackRef.current(),
		});
		layerRef.current = layer;
		layer.open();
		const onPopState = () => layer.onPopState();
		window.addEventListener('popstate', onPopState);
		return () => {
			window.removeEventListener('popstate', onPopState);
			layer.close();
			if (layerRef.current === layer) layerRef.current = null;
		};
	}, [key, open]);

	const leaveThen = React.useCallback((next: () => void) => {
		const layer = layerRef.current;
		if (layer) layer.leaveThen(next);
		else next();
	}, []);

	return { targetRef, leaveThen };
}

export function BackButtonTargetProvider(props: { value: TargetRef; children?: React.ReactNode }): React.JSX.Element {
	return React.createElement(BackButtonTargetContext.Provider, { value: props.value }, props.children);
}

/**
 * Says what Back does while this screen shows. `onBack` null: this screen doesn't say (a screen
 * inside it does). The last to register wins, and React runs a child's layout effects before its
 * parent's, so a parent must pass null while a child screen of its own is showing.
 */
export function useBackButtonTarget(onBack: (() => void) | null, disabled = false, ref?: TargetRef): void {
	const fromContext = React.useContext(BackButtonTargetContext);
	const targetRef = ref ?? fromContext;
	React.useLayoutEffect(() => {
		if (!targetRef || !onBack) return;
		const target: BackTarget = { onBack, disabled };
		targetRef.current = target;
		return () => {
			if (targetRef.current === target) targetRef.current = null;
		};
	}, [targetRef, onBack, disabled]);
}
