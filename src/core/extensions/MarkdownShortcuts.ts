import { Extension, InputRule } from '@tiptap/core';

// Markdown typed as you go that the stock TipTap extensions don't turn into anything.
//
// Measured with e2e/markdown-shortcuts.spec.ts in the real editor before writing this: headings,
// all three bullet styles, numbered lists, quotes, "[ ] " / "[x] " tasks, bold, italic, strike,
// inline code and ==highlight== already worked. Two common ones didn't:
//
// - GitHub-style tasks, "- [ ] " / "- [x] " / "* [ ] ". The "- " turns the line into a bullet as
//   soon as it's typed, and TaskItem's own "[ ] " rule then wraps the line in a task list nested
//   INSIDE that bullet rather than turning the bullet into a task. So this converts the bullet.
// - Links, "[text](https://...)". The Link extension only autolinks bare URLs.

/** Only links that go somewhere safe to open: never javascript:, data: or a bare word. */
export function isSafeMarkdownHref(href: string): boolean {
	return /^(https?:\/\/|mailto:)/i.test(href);
}

/** "[ ]" or "[x]" and a space, at the very start of a line. */
const TASK_SHORTCUT = /^\s*\[([ xX])?\]\s$/;
/**
 * "[label](href)", firing on the closing bracket. The first group is whatever came before the
 * "[" so that image syntax ("![alt](src)") and an escaped "\[" are left alone without a
 * lookbehind, which older iPhones' Safari can't parse.
 */
const LINK_SHORTCUT = /(^|[^!\\])\[([^\]\n]+)\]\(([^()\s]+)\)$/;

export const MarkdownShortcuts = Extension.create<{ taskLists: boolean }>({
	name: 'markdownShortcuts',
	// Ahead of TaskItem's own "[ ] " rule, which would otherwise get the bullet case first and
	// nest a task list inside the bullet.
	priority: 1000,

	addOptions() {
		return { taskLists: true };
	},

	addInputRules() {
		const rules: InputRule[] = [];

		if (this.options.taskLists) {
			rules.push(new InputRule({
				find: TASK_SHORTCUT,
				handler: ({ state, range, match, chain }) => {
					// Only the first line of a bullet: anywhere else the stock rule (a plain line) or
					// nothing (already a task, numbered list) is right.
					const $from = state.doc.resolve(range.from);
					let inBulletItem = false;
					for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
						const node = $from.node(depth);
						if (node.type.name === 'taskItem') return null;
						if (node.type.name === 'listItem') {
							inBulletItem = $from.node(depth - 1).type.name === 'bulletList' && $from.index(depth) === 0;
							break;
						}
					}
					if (!inBulletItem) return null;
					const checked = (match[1] ?? '').toLowerCase() === 'x';
					chain().deleteRange(range).toggleTaskList().updateAttributes('taskItem', { checked }).run();
					return undefined;
				},
			}));
		}

		rules.push(new InputRule({
			find: LINK_SHORTCUT,
			handler: ({ state, range, match }) => {
				const [, before, label, href] = match;
				const linkType = state.schema.marks.link;
				if (!linkType || !label || !href || !isSafeMarkdownHref(href)) return null;
				// The typed ")" was never inserted (the rule consumed it), so the range ends at the
				// caret, and everything from the "[" up to it becomes the link text.
				const from = range.from + (before ?? '').length;
				const { tr } = state;
				tr.replaceWith(from, range.to, state.schema.text(label, [linkType.create({ href })]));
				// Typing on after the link shouldn't carry on inside it.
				tr.removeStoredMark(linkType);
				return undefined;
			},
		}));

		return rules;
	},
});
