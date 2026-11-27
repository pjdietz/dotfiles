// @ts-nocheck -- pi resolves @earendil-works/* through its own runtime aliases;
// these imports only type-check inside pi's install tree, not in this dotfiles repo.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	getAgentDir,
	type ExtensionAPI,
	type ExtensionContext,
	isToolCallEventType,
} from "@earendil-works/pi-coding-agent";
import { isReadOnlyCommand } from "./read-only.ts";

const STATUS_KEY = "safe-mode";
const STATE_KEY = "safe-mode";
const SAFE_FLAG = "safe";
const TOGGLE_BINDING = "pi-safe-mode.toggle";
const DEFAULT_TOGGLE_KEYS = ["tab", "ctrl+alt+s"];

// Fail closed: only these tools run in safe mode. Anything else is blocked,
// unless the tool declares annotations.readOnlyHint. Add your own read-only
// tools here if they are safe when writes are not allowed.
const READ_ONLY_TOOLS = new Set([
	"read",
	"grep",
	"find",
	"ls",
	"lens_diagnostics",
	"lsp_navigation",
	"symbol_search",
	"read_symbol",
	"read_enclosing",
	"module_report",
	"project_report",
	"effective_config",
	"ast_grep_search",
	"ast_grep_outline",
	"web_search",
	"fetch_content",
	"get_search_content",
	"source_check",
	"question",
	"questionnaire",
]);

let enabled = false;
let toolsBefore: string[] | undefined;

// Pi has no API for extension-defined named keybindings, but its loader keeps
// unknown ids whose value is a valid key. Read our id from the same file so it
// is edited like any built-in binding. Missing id -> defaults; [] -> disabled.
function loadToggleKeys(): string[] {
	try {
		const raw = JSON.parse(
			readFileSync(join(getAgentDir(), "keybindings.json"), "utf8").replace(/^\uFEFF/, ""),
		) as Record<string, unknown>;
		const value = raw[TOGGLE_BINDING];
		if (typeof value === "string" && value.length > 0) return [value];
		if (Array.isArray(value)) {
			return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
		}
	} catch {
		// Missing or malformed keybindings.json falls back to the defaults.
	}
	return DEFAULT_TOGGLE_KEYS;
}

function isReadOnlyTool(pi: ExtensionAPI, toolName: string): boolean {
	if (READ_ONLY_TOOLS.has(toolName)) return true;
	const tool = pi.getAllTools().find((candidate) => candidate.name === toolName);
	return tool?.annotations?.readOnlyHint === true;
}

function applySafeTools(pi: ExtensionAPI): void {
	const active = pi.getActiveTools();
	if (!toolsBefore) toolsBefore = active;
	pi.setActiveTools(active.filter((name) => name === "bash" || isReadOnlyTool(pi, name)));
}

function restoreTools(pi: ExtensionAPI): void {
	if (toolsBefore) pi.setActiveTools(toolsBefore);
	toolsBefore = undefined;
}

function updateStatus(ctx: ExtensionContext): void {
	ctx.ui.setStatus(STATUS_KEY, enabled ? ctx.ui.theme.fg("warning", "🔒 safe") : undefined);
}

function persist(pi: ExtensionAPI): void {
	pi.appendEntry(STATE_KEY, { enabled, toolsBefore: toolsBefore ?? null });
}

function toggleSafeMode(pi: ExtensionAPI, ctx: ExtensionContext): void {
	enabled = !enabled;
	if (enabled) {
		applySafeTools(pi);
		ctx.ui.notify(
			"Safe mode ON — writes and destructive commands are blocked.\nPress Tab, or run /safe, to disable.",
			"warning",
		);
	} else {
		restoreTools(pi);
		ctx.ui.notify("Safe mode OFF — writes and destructive commands are allowed again.", "info");
	}
	updateStatus(ctx);
	persist(pi);
}

function blockReason(toolName: string, command?: string): string {
	const toggleHint = "Ask the user to disable safe mode (Tab, or /safe) to allow it.";
	if (toolName === "bash" && command) {
		return `Safe mode is ON: this command is not on the read-only allowlist, so it was blocked. No changes were made.\nCommand: ${command}\n${toggleHint}`;
	}
	return `Safe mode is ON: the "${toolName}" tool is not read-only, so it was blocked. No changes were made. ${toggleHint}`;
}

export default function (pi: ExtensionAPI) {
	pi.registerFlag(SAFE_FLAG, {
		description: "Start with safe mode enabled (block writes and destructive commands)",
		type: "boolean",
		default: false,
	});

	pi.registerCommand("safe", {
		description: "Toggle safe mode (block writes and destructive commands)",
		handler: async (_args, ctx) => toggleSafeMode(pi, ctx),
	});

	for (const key of new Set(loadToggleKeys())) {
		pi.registerShortcut(key, {
			description: "Toggle safe mode",
			handler: async (ctx) => toggleSafeMode(pi, ctx),
		});
	}

	pi.on("session_start", async (_event, ctx) => {
		const entries = ctx.sessionManager.getEntries();
		let state: { enabled?: boolean; toolsBefore?: string[] } | undefined;
		for (let index = entries.length - 1; index >= 0; index--) {
			const entry = entries[index];
			if (entry?.type === "custom" && entry.customType === STATE_KEY) {
				state = entry.data as { enabled?: boolean; toolsBefore?: string[] };
				break;
			}
		}

		enabled = Boolean(state?.enabled) || pi.getFlag(SAFE_FLAG) === true;
		toolsBefore = Array.isArray(state?.toolsBefore) ? state.toolsBefore : undefined;

		if (enabled) {
			applySafeTools(pi);
			persist(pi);
		}
		updateStatus(ctx);
	});

	pi.on("before_agent_start", async (event) => {
		if (!enabled) return;
		const marker = "Safe mode is ON:";
		const guidelines = event.systemPromptOptions.promptGuidelines;
		if (guidelines.some((line) => line.includes(marker))) return;
		guidelines.push(
			`${marker} do not modify files, install packages, or run destructive shell commands. Only read-only tools and allowlisted read-only bash commands execute; anything else is blocked. If a change is required, explain it and ask the user to disable safe mode (Tab, or /safe).`,
		);
	});

	pi.on("tool_call", async (event) => {
		if (!enabled) return;

		if (isReadOnlyTool(pi, event.toolName)) return;

		if (isToolCallEventType("bash", event) && isReadOnlyCommand(event.input.command)) return;
		if (isToolCallEventType("powershell", event) && isReadOnlyCommand(event.input.command)) return;

		const command = isToolCallEventType("bash", event) ? event.input.command : undefined;
		return { block: true, reason: blockReason(event.toolName, command) };
	});

	pi.on("user_bash", async (event) => {
		if (!enabled || isReadOnlyCommand(event.command)) return;
		return {
			result: {
				output: `Safe mode: command blocked (not read-only).\nCommand: ${event.command}`,
				exitCode: 1,
				cancelled: false,
				truncated: false,
			},
		};
	});
}
