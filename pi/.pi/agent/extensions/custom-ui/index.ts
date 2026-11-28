// @ts-nocheck -- pi resolves @earendil-works/* through its own runtime aliases;
// these imports only type-check inside pi's install tree, not in this dotfiles repo.
import { type ExtensionAPI, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import { HStack, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";

const DEFAULT_PAD = 5;
// Never squeeze the content column below this; padding shrinks first.
const MIN_CONTENT_COLUMNS = 40;
const MAX_PAD = 40;
const ENV_VAR = "PI_CONTENT_PADDING";
const FLAG = "padding";
const DEFAULT_TOOL_BOX_PAD = 2;
const TOOL_BOX_PAD_ENV = "PI_TOOL_BOX_PADDING";

const OSC133_PREFIX = /^(?:\x1b\]133;[ABC](?:\x07|\x1b\\))+/;

// Prototypes survive extension reloads, so state and the patched markers live on
// globalThis/symbols. Reloading then reuses the installed hooks instead of
// stacking a second layer of padding on top of the first. Keep the old keys
// so a session that loaded the extension before the rename can still reload.
const STATE_KEY = Symbol.for("pi-content-padding/state");
const PATCHED_KEY = Symbol.for("pi-content-padding/patched");
const TOOL_BOX_PATCHED_KEY = Symbol.for("custom-ui/tool-box-padding/patched");

const state = (globalThis[STATE_KEY] ??= { pad: readEnvPad() });

function readEnvPad(): number {
	const raw = process.env[ENV_VAR];
	if (!raw) return DEFAULT_PAD;
	const value = Number(raw);
	if (!Number.isFinite(value) || value < 0) return DEFAULT_PAD;
	return Math.min(MAX_PAD, Math.floor(value));
}

/** Padding for a given frame width: the configured value, unless the frame is too narrow. */
function padFor(width: number): number {
	const room = Math.floor((width - MIN_CONTENT_COLUMNS) / 2);
	return Math.max(0, Math.min(state.pad, room));
}

/**
 * Zero-content component whose intrinsic width is the current padding.
 * The layout engine measures it at the full frame width, so the padding
 * follows terminal resizes without rebuilding the component tree.
 */
class PadSpacer {
	render(width: number): string[] {
		const pad = padFor(width);
		return [pad > 0 ? " ".repeat(pad) : ""];
	}

	invalidate(): void {}
}

const frames = new WeakMap<object, HStack>();

/** Wrap the real layout root in `[pad][root][pad]` once per root instance. */
function wrapRoot(inner: object): HStack {
	const cached = frames.get(inner);
	if (cached) return cached;

	const spacer = () => new PadSpacer();
	const frame = new HStack([
		{ component: spacer(), grow: 0, shrink: 0 },
		{ component: inner, grow: 1, shrink: 1 },
		{ component: spacer(), grow: 0, shrink: 0 },
	]);
	frames.set(inner, frame);
	return frame;
}

/**
 * Fullscreen: swap the layout root for the padded frame around each render.
 * Restoring the real root afterwards keeps invalidation and remounting working
 * on the component tree pi built, while `currentLayout` keeps the padded rects
 * that selection, scrolling and the scrollbar read back.
 */
function patchAltScreen(): boolean {
	const proto = TuiAltScreen?.prototype;
	const original = proto?.doRender;
	if (typeof original !== "function") return false;
	if (proto[PATCHED_KEY]) return true;

	proto.doRender = function () {
		const inner = this.layoutRoot;
		if (!inner) return original.call(this);

		const frame = wrapRoot(inner);
		this.layoutRoot = frame;
		try {
			return original.call(this);
		} finally {
			this.layoutRoot = inner;
		}
	};
	proto[PATCHED_KEY] = true;
	return true;
}

/**
 * Regular (inline) mode: render the tree into a narrower column and shift it
 * right. OSC 133 prompt markers are dropped here, exactly like the main screen
 * does after rendering, so they cannot end up mid-line.
 */
function patchMainScreen(): boolean {
	const proto = TuiMainScreen?.prototype;
	const original = proto?.render;
	if (typeof original !== "function") return false;
	if (proto[PATCHED_KEY]) return true;

	proto.render = function (width: number) {
		const pad = padFor(width);
		if (pad === 0) return original.call(this, width);

		const lines = original.call(this, Math.max(1, width - pad * 2));
		const gutter = " ".repeat(pad);
		return lines.map((line: string) => gutter + line.replace(OSC133_PREFIX, ""));
	};
	proto[PATCHED_KEY] = true;
	return true;
}

function patchToolBoxPadding(): boolean {
	const proto = ToolExecutionComponent?.prototype;
	const original = proto?.updateDisplay;
	if (typeof original !== "function") return false;
	if (proto[TOOL_BOX_PATCHED_KEY]) return true;

	const configured = Number(process.env[TOOL_BOX_PAD_ENV]);
	const padding = Number.isInteger(configured) && configured >= 1 && configured <= 3
		? configured
		: DEFAULT_TOOL_BOX_PAD;

	// Keep Pi's 0/1 setting intact. Only tool builders see the larger value,
	// including self-framed tools such as edit that read it from context.
	proto.updateDisplay = function () {
		const originalPad = this.outputPad;
		if (originalPad !== 1) return original.call(this);
		this.outputPad = padding;
		try {
			return original.call(this);
		} finally {
			this.outputPad = originalPad;
		}
	};
	proto[TOOL_BOX_PATCHED_KEY] = true;
	return true;
}

export default function (pi: ExtensionAPI) {
	pi.registerFlag(FLAG, {
		description: `Horizontal content padding in columns (default ${DEFAULT_PAD})`,
		type: "string",
	});

	const patchedFullscreen = patchAltScreen();
	const patchedRegular = patchMainScreen();
	const patchedToolBoxes = patchToolBoxPadding();

	pi.on("session_start", async (_event, ctx) => {
		const flagged = pi.getFlag(FLAG);
		if (typeof flagged === "string" && flagged.trim()) {
			const value = Number(flagged);
			if (Number.isFinite(value) && value >= 0) state.pad = Math.min(MAX_PAD, Math.floor(value));
		}

		if (!patchedFullscreen && !patchedRegular) {
			ctx.ui.notify("custom-ui: could not hook the TUI renderer", "error");
		}
		if (!patchedToolBoxes && ctx.mode === "tui") {
			ctx.ui.notify("custom-ui: could not increase tool box padding", "warning");
		}
	});

	pi.registerCommand("padding", {
		description: "Show or set horizontal content padding (columns)",
		handler: async (args, ctx) => {
			const arg = (args ?? "").trim();

			if (!arg) {
				ctx.ui.notify(`Content padding: ${state.pad} cols (min content ${MIN_CONTENT_COLUMNS})`, "info");
				return;
			}

			if (arg === "off") {
				state.pad = 0;
			} else {
				const value = Number(arg);
				if (!Number.isInteger(value) || value < 0 || value > MAX_PAD) {
					ctx.ui.notify(`Usage: /padding <0-${MAX_PAD}> or /padding off`, "error");
					return;
				}
				state.pad = value;
			}

			ctx.ui.notify(state.pad > 0 ? `Content padding: ${state.pad} cols` : "Content padding off", "info");
		},
	});
}
