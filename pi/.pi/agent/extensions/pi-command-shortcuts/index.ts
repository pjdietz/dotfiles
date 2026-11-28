// @ts-nocheck -- pi resolves @earendil-works/* through its own runtime aliases;
// these imports only type-check inside pi's install tree, not in this dotfiles repo.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	getAgentDir,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Pi only lets extensions register shortcuts programmatically, so this extension
// keeps the mapping in a JSON file next to keybindings.json and re-registers on
// /reload. Keys are slash commands, so prompt templates, skills, and extension
// commands all work without extra wiring.
const CONFIG_FILE = "command-shortcuts.json";

interface Mapping {
	command: string;
	keys: string[];
}

function toKeys(value: unknown): string[] {
	if (typeof value === "string") return value.length > 0 ? [value] : [];
	if (!Array.isArray(value)) return [];
	return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function loadMappings(agentDir: string): { mappings: Mapping[]; warnings: string[] } {
	const warnings: string[] = [];
	let text: string;
	try {
		text = readFileSync(join(agentDir, CONFIG_FILE), "utf8").replace(/^\uFEFF/, "");
	} catch {
		// Missing file is fine: no shortcuts, same as an empty mapping.
		return { mappings: [], warnings };
	}

	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { mappings: [], warnings: [`${CONFIG_FILE} is not valid JSON.`] };
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return {
			mappings: [],
			warnings: [`${CONFIG_FILE} must contain an object mapping slash commands to keys.`],
		};
	}

	const mappings: Mapping[] = [];
	const claimedBy = new Map<string, string>();
	for (const [rawCommand, value] of Object.entries(raw as Record<string, unknown>)) {
		const command = rawCommand.trim();
		if (!command.startsWith("/")) {
			warnings.push(`Skipping "${rawCommand}": map a slash command such as "/safe".`);
			continue;
		}

		const accepted: string[] = [];
		for (const key of toKeys(value)) {
			const normalized = key.toLowerCase();
			const owner = claimedBy.get(normalized);
			if (owner) {
				warnings.push(`Skipping ${key} for ${command}: already mapped to ${owner}.`);
				continue;
			}
			claimedBy.set(normalized, command);
			accepted.push(key);
		}
		if (accepted.length > 0) mappings.push({ command, keys: accepted });
	}
	return { mappings, warnings };
}

function commandName(command: string): string {
	return command.slice(1).split(/\s+/, 1)[0] ?? "";
}

// pi dispatches extension commands and expands prompt/skill commands when it is
// given "/name" text. Built-in commands (/new, /model, ...) are not part of that
// path: as text they would reach the model instead, so they are rejected here.
function commandKind(pi: ExtensionAPI, command: string): "extension" | "deferred" | "unsupported" {
	const name = commandName(command);
	if (!name) return "unsupported";
	const info = pi.getCommands().find((candidate) => candidate.name === name);
	if (!info) return "unsupported";
	return info.source === "extension" ? "extension" : "deferred";
}

function dispatch(pi: ExtensionAPI, ctx: ExtensionContext, command: string): void {
	switch (commandKind(pi, command)) {
		case "unsupported":
			ctx.ui.notify(
				`command-shortcuts: ${command} is not a slash command pi can dispatch; map built-in actions in keybindings.json instead`,
				"warning",
			);
			return;
		case "extension":
			// Extension commands execute immediately, even while the agent is streaming.
			pi.sendUserMessage(command, { expandPromptTemplates: true });
			return;
		case "deferred":
			if (ctx.isIdle()) {
				pi.sendUserMessage(command, { expandPromptTemplates: true });
				return;
			}
			// Templates and skills need a turn, so queue them instead of losing the press.
			pi.sendUserMessage(command, { deliverAs: "followUp", expandPromptTemplates: true });
			ctx.ui.notify(`Queued ${command} until the agent finishes`, "info");
	}
}

export default function (pi: ExtensionAPI) {
	const { mappings, warnings } = loadMappings(getAgentDir());

	for (const { command, keys } of mappings) {
		for (const key of keys) {
			pi.registerShortcut(key, {
				description: `Run ${command}`,
				handler: async (ctx) => dispatch(pi, ctx, command),
			});
		}
	}

	pi.on("session_start", async (_event, ctx) => {
		for (const warning of warnings) ctx.ui.notify(`command-shortcuts: ${warning}`, "warning");

		for (const { command } of mappings) {
			if (commandKind(pi, command) === "unsupported") {
				ctx.ui.notify(`command-shortcuts: ${command} is not a slash command pi can dispatch`, "warning");
			}
		}
	});
}
