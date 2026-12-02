import React from 'react';

// Text that scrolls sideways when it doesn't fit, and only while it is actually on screen.
// Moved out of App.tsx unchanged.

export function OverflowMarqueeText(props: {
	value: string;
	title?: string;
	titleClassName?: string;
	viewportClassName: string;
	trackClassName: string;
}): React.JSX.Element {
	const viewportRef = React.useRef<HTMLSpanElement | null>(null);
	const trackRef = React.useRef<HTMLSpanElement | null>(null);
	const [marqueeState, setMarqueeState] = React.useState<{ distancePx: number; durationSec: number } | null>(null);
	const [isVisible, setIsVisible] = React.useState(false);

	React.useLayoutEffect(() => {
		if (typeof window === 'undefined') return;
		const viewport = viewportRef.current;
		const track = trackRef.current;
		if (!viewport || !track) return;

		const evaluateVisibility = (): boolean => {
			const rect = viewport.getBoundingClientRect();
			if (rect.width <= 1 || rect.height <= 1) return false;
			if (viewport.closest('[aria-hidden="true"]')) return false;
			const computedStyle = window.getComputedStyle(viewport);
			if (computedStyle.display === 'none' || computedStyle.visibility === 'hidden') return false;
			return true;
		};

		const measure = (): void => {
			setIsVisible(evaluateVisibility());
			const viewportWidth = Math.round(viewport.clientWidth);
			const trackWidth = Math.round(track.scrollWidth);
			const overflowPx = Math.max(0, trackWidth - viewportWidth);
			if (overflowPx <= 4) {
				setMarqueeState((previous) => (previous === null ? previous : null));
				return;
			}
			const durationSec = Math.max(3.8, Math.min(14, overflowPx / 32 + 4.6));
			setMarqueeState((previous) => {
				if (previous && previous.distancePx === overflowPx && previous.durationSec === durationSec) return previous;
				return { distancePx: overflowPx, durationSec };
			});
		};

		measure();
		const rafId = window.requestAnimationFrame(measure);
		const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
		observer?.observe(viewport);
		observer?.observe(track);
		const intersectionObserver = typeof IntersectionObserver !== 'undefined'
			? new IntersectionObserver((entries) => {
				const nextEntry = entries[0];
				setIsVisible(Boolean(nextEntry?.isIntersecting) && evaluateVisibility());
			}, { threshold: 0.2 })
			: null;
		intersectionObserver?.observe(viewport);
		window.addEventListener('resize', measure);
		window.addEventListener('orientationchange', measure);
		return () => {
			window.cancelAnimationFrame(rafId);
			observer?.disconnect();
			intersectionObserver?.disconnect();
			window.removeEventListener('resize', measure);
			window.removeEventListener('orientationchange', measure);
		};
	}, [props.value, props.title]);

	const shouldAnimate = marqueeState !== null && isVisible;

	return (
		<>
			{props.title ? <span className={props.titleClassName}>{props.title}</span> : null}
			<span
				ref={viewportRef}
				className={`${props.viewportClassName}${shouldAnimate ? ' is-overflowing' : ''}`}
			>
				<span
					ref={trackRef}
					className={`${props.trackClassName}${shouldAnimate ? ' is-overflowing' : ''}`}
					style={marqueeState
						? {
							['--chip-marquee-distance' as any]: `${marqueeState.distancePx}px`,
							['--chip-marquee-duration' as any]: `${marqueeState.durationSec}s`,
						}
						: undefined}
				>
					{props.value}
				</span>
			</span>
		</>
	);
}

export function ScrollingScopeChipLabel(props: { title?: string; value: string }): React.JSX.Element {
	return (
		<OverflowMarqueeText
			value={props.value}
			title={props.title}
			titleClassName="note-grid-scope-label-static"
			viewportClassName="note-grid-scope-label-viewport"
			trackClassName="note-grid-scope-label"
		/>
	);
}
