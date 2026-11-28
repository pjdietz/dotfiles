// @ts-nocheck -- pi resolves @earendil-works/* through its own runtime aliases;
// these imports only type-check inside pi's install tree, not in this dotfiles repo.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CompactionSummaryMessageComponent, type ExtensionAPI, getAgentDir, ToolExecutionComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { HStack, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";
import { type FooterStyle, isFooterStyle, registerFooter } from "./footer.ts";
import { preparePromptPanel } from "./prompt-panel.ts";

const DEFAULT_PAD = 5;
// Never squeeze the content column below this; padding shrinks first.
const MIN_CONTENT_COLUMNS = 40;
const MAX_PAD = 40;
const ENV_VAR = "PI_CONTENT_PADDING";
const FLAG = "padding";
const CONFIG_FILE = "custom-ui.json";
const DEFAULT_BOX_PAD = 2;
const MAX_BOX_PAD = 3;
const TOOL_BOX_PAD_ENV = "PI_TOOL_BOX_PADDING";

const OSC133_PREFIX = /^(?:\x1b\]133;[ABC](?:\x07|\x1b\\))+/;

// Prototypes survive extension reloads, so state and the patched markers live on
// globalThis/symbols. Reloading then reuses the installed hooks instead of
// stacking a second layer of padding on top of the first. Keep the old keys
// so a session that loaded the extension before the rename can still reload.
const STATE_KEY = Symbol.for("pi-content-padding/state");
const PATCHED_KEY = Symbol.for("pi-content-padding/patched");
const TOOL_BOX_PATCHED_KEY = Symbol.for("custom-ui/tool-box-padding/patched");
const USER_BOX_PATCHED_KEY = Symbol.for("custom-ui/user-box-padding/patched");
const COMPACTION_BOX_PATCHED_KEY = Symbol.for("custom-ui/compaction-box-padding/patched");

const state = (globalThis[STATE_KEY] ??= { pad: DEFAULT_PAD, boxPad: DEFAULT_BOX_PAD });
const getPromptTheme = () => state.getPromptTheme?.();

function isPadding(value: unknown, min: number, max: number): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function loadConfig() {
	const config = { gutterPadding: DEFAULT_PAD, boxPadding: DEFAULT_BOX_PAD, promptStyle: "default", footerStyle: "default" as FooterStyle };
	const warnings: string[] = [];
	try {
		const raw: unknown = JSON.parse(readFileSync(join(getAgentDir(), CONFIG_FILE), "utf8"));
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			throw new Error("expected a JSON object");
		}
		for (const [key, min, max] of [["gutterPadding", 0, MAX_PAD], ["boxPadding", 1, MAX_BOX_PAD]] as const) {
			if (!(key in raw)) continue;
			const value = (raw as Record<string, unknown>)[key];
			if (isPadding(value, min, max)) config[key] = value;
			else warnings.push(`${CONFIG_FILE}: ${key} must be an integer from ${min} to ${max}.`);
		}
		if ("promptStyle" in raw) {
			if (raw.promptStyle === "panel" || raw.promptStyle === "default") config.promptStyle = raw.promptStyle;
			else warnings.push(`${CONFIG_FILE}: promptStyle must be "panel" or "default".`);
		}
		if ("footerStyle" in raw) {
			if (isFooterStyle(raw.footerStyle)) config.footerStyle = raw.footerStyle;
			else warnings.push(`${CONFIG_FILE}: footerStyle must be "compact", "hidden", or "default".`);
		}
	} catch (error) {
		if (error.code !== "ENOENT") warnings.push(`Could not load ${CONFIG_FILE}: ${error.message}`);
	}
	return { ...config, warnings };
}

function readEnvPad(fallback: number): number {
	const raw = process.env[ENV_VAR];
	if (!raw) return fallback;
	const value = Number(raw);
	if (!Number.isFinite(value) || value < 0) return fallback;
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
		if (state.getPromptTheme) preparePromptPanel(this.children, getPromptTheme);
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
		if (state.getPromptTheme) preparePromptPanel(this.children, getPromptTheme);
		const pad = padFor(width);
		if (pad === 0) return original.call(this, width);

		const lines = original.call(this, Math.max(1, width - pad * 2));
		const gutter = " ".repeat(pad);
		return lines.map((line: string) => gutter + line.replace(OSC133_PREFIX, ""));
	};
	proto[PATCHED_KEY] = true;
	return true;
}

function patchBoxPadding(
	component: typeof ToolExecutionComponent | typeof UserMessageComponent,
	method: "updateDisplay" | "rebuild",
	patchedKey: symbol,
): boolean {
	const proto = component?.prototype;
	const original = proto?.[method];
	if (typeof original !== "function") return false;
	if (proto[patchedKey]) return true;

	// Keep Pi's 0/1 setting intact. Only the box builder sees the larger value.
	proto[method] = function () {
		const originalPad = this.outputPad;
		if (originalPad !== 1) return original.call(this);
		this.outputPad = state.boxPad;
		try {
			return original.call(this);
		} finally {
			this.outputPad = originalPad;
		}
	};
	proto[patchedKey] = true;
	return true;
}

function patchCompactionBoxPadding(): boolean {
	const proto = CompactionSummaryMessageComponent?.prototype;
	if (proto?.[COMPACTION_BOX_PATCHED_KEY]) return true;
	const updateDisplay = proto?.updateDisplay;
	const setOutputPad = proto?.setOutputPad;
	if (typeof updateDisplay !== "function" || typeof setOutputPad !== "function") return false;

	// The constructor sets Box padding directly; settings changes use setOutputPad.
	proto.updateDisplay = function () {
		if (this.paddingX === 1) this.setOutputPad(1);
		return updateDisplay.call(this);
	};
	proto.setOutputPad = function (padding: number) {
		return setOutputPad.call(this, padding === 1 ? state.boxPad : padding);
	};
	proto[COMPACTION_BOX_PATCHED_KEY] = true;
	return true;
}

export default function (pi: ExtensionAPI) {
	const config = loadConfig();
	state.pad = readEnvPad(config.gutterPadding);
	const envBoxPad = Number(process.env[TOOL_BOX_PAD_ENV]);
	state.boxPad = isPadding(envBoxPad, 1, MAX_BOX_PAD) ? envBoxPad : config.boxPadding;
	state.getPromptTheme = undefined;

	pi.registerFlag(FLAG, {
		description: `Horizontal content padding in columns (default ${state.pad})`,
		type: "string",
	});

	const patchedFullscreen = patchAltScreen();
	const patchedRegular = patchMainScreen();
	const patchedToolBoxes = patchBoxPadding(ToolExecutionComponent, "updateDisplay", TOOL_BOX_PATCHED_KEY);
	const patchedUserBoxes = patchBoxPadding(UserMessageComponent, "rebuild", USER_BOX_PATCHED_KEY);
	const patchedCompactionBoxes = patchCompactionBoxPadding();

	pi.on("session_start", async (_event, ctx) => {
		const flagged = pi.getFlag(FLAG);
		if (typeof flagged === "string" && flagged.trim()) {
			const value = Number(flagged);
			if (Number.isFinite(value) && value >= 0) state.pad = Math.min(MAX_PAD, Math.floor(value));
		}

		if (!patchedFullscreen && !patchedRegular) {
			ctx.ui.notify("custom-ui: could not hook the TUI renderer", "error");
		}
		if (ctx.mode === "tui") {
			const ui = ctx.ui;
			// Read the live theme without retaining the session-bound context.
			if (config.promptStyle === "panel") state.getPromptTheme = () => ui.theme;
			for (const warning of config.warnings) ui.notify(`custom-ui: ${warning}`, "warning");
			if (!patchedToolBoxes) ui.notify("custom-ui: could not increase tool box padding", "warning");
			if (!patchedUserBoxes) ui.notify("custom-ui: could not increase sent prompt padding", "warning");
			if (!patchedCompactionBoxes) ui.notify("custom-ui: could not increase compaction box padding", "warning");
		}
	});

	pi.on("session_shutdown", () => {
		state.getPromptTheme = undefined;
	});

	registerFooter(pi, config.footerStyle);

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
