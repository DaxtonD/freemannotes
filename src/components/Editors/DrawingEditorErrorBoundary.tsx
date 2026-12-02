import React from 'react';

// If the drawing editor throws, show the fallback instead of taking the whole app down with it.
// Moved out of App.tsx unchanged.

export class DrawingEditorErrorBoundary extends React.Component<
	{ children: React.ReactNode; fallback: React.ReactNode },
	{ hasError: boolean }
> {
	constructor(props: { children: React.ReactNode; fallback: React.ReactNode }) {
		super(props);
		this.state = { hasError: false };
	}
	static getDerivedStateFromError(): { hasError: boolean } {
		return { hasError: true };
	}
	override render(): React.ReactNode {
		if (this.state.hasError) return this.props.fallback;
		return this.props.children;
	}
}
