// @ts-nocheck -- Pi resolves these imports through its runtime aliases.
import { CustomEditor, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Container, truncateToWidth } from "@earendil-works/pi-tui";

const PANEL_INSTALLED = Symbol.for("custom-ui/prompt-panel/installed");
const LEFT_INSET = 2;
const RIGHT_INSET = 1;
const MIN_WIDTH = 8;
const BAR = "▎";
const BACKGROUND_RESET = /\x1b\[(?:0|49)?m/g;

export function preparePromptPanel(children: readonly Component[], getTheme: () => Theme | undefined): void {
	for (const child of children) {
		if (!(child instanceof Container) || child.children.length !== 1) continue;
		const editor = child.children[0];
		if (!(editor instanceof CustomEditor)) continue;
		if (!editor[PANEL_INSTALLED]) installPromptPanel(editor, getTheme);
		return;
	}
}

function installPromptPanel(editor: CustomEditor, getTheme: () => Theme | undefined): void {
	const render = editor.render.bind(editor);
	const handleMouse = editor.handleMouse.bind(editor);

	editor.render = (width) => {
		const theme = getTheme();
		if (!theme || width < MIN_WIDTH) return render(width);

		const innerWidth = width - LEFT_INSET - RIGHT_INSET;
		const lines = render(innerWidth);
		// Keep the border rows as panel padding: scroll hints, status, and Vim
		// labels still live there, and the original mouse row offsets stay valid.
		const bottom = editor.renderedVisibleLineCount + 1;
		if (!(bottom >= 2 && bottom < lines.length)) return render(width);

		const background = theme.getBgAnsi("userMessageBg");
		const border = editor.borderColor(BAR);
		const bar = border === theme.fg("thinkingOff", BAR) || border === theme.fg("borderMuted", BAR)
			? theme.fg("accent", BAR)
			: border;
		return lines.map((line, row) => {
			if (row > bottom) return " ".repeat(LEFT_INSET) + truncateToWidth(line, innerWidth, "");
			const content = row === 0 || row === bottom ? line.replaceAll("─", " ") : line;
			const fitted = truncateToWidth(content, innerWidth, "", true);
			const painted = fitted.replace(BACKGROUND_RESET, (reset) => reset + background);
			return background + bar + " " + painted + " ".repeat(RIGHT_INSET) + "\x1b[49m";
		});
	};

	editor.handleMouse = (event) => {
		if (!getTheme() || event.width < MIN_WIDTH) return handleMouse(event);
		const width = event.width - LEFT_INSET - RIGHT_INSET;
		return handleMouse({ ...event, x: Math.max(0, Math.min(event.x - LEFT_INSET, width - 1)), width });
	};
	editor[PANEL_INSTALLED] = true;
}
