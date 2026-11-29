// @ts-nocheck -- Pi resolves these imports through its runtime aliases.
import { basename } from "node:path";
import type { ContextUsage, ExtensionAPI, ExtensionContext, ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export type FooterStyle = "default" | "compact" | "hidden";

export function isFooterStyle(value: unknown): value is FooterStyle {
	return value === "default" || value === "compact" || value === "hidden";
}

const SEPARATOR = " · ";
const GAP = 2;
const numberFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function formatContext(usage: ContextUsage | undefined): string {
	if (usage?.tokens == null || usage.percent == null) return "—";
	return `${numberFormat.format(usage.tokens)} (${usage.percent.toFixed(0)}%)`;
}

function compactFooter(ctx: ExtensionContext, data: ReadonlyFooterDataProvider) {
	const project = basename(ctx.cwd) || ctx.cwd;
	let cached: { entryCount: number; leafId: string | null; model: ExtensionContext["model"]; context: string } | undefined;

	return (width: number) => {
		const model = ctx.model;
		const leafId = ctx.sessionManager.getLeafId();
		const entryCount = ctx.sessionManager.getEntryCount();
		if (!cached || cached.entryCount !== entryCount || cached.leafId !== leafId || cached.model !== model) {
			cached = { entryCount, leafId, model, context: formatContext(ctx.getContextUsage()) };
		}

		const context = cached.context;
		const modelRoom = width - visibleWidth(context) - SEPARATOR.length;
		if (modelRoom <= 0) return truncateToWidth(context, width, "…");
		const modelName = model?.id ?? "no model";
		const thinking = model?.reasoning ? ctx.thinkingLevel : undefined;
		const detail = thinking ? modelName + SEPARATOR + thinking : modelName;
		const modelText = visibleWidth(detail) <= modelRoom ? detail : truncateToWidth(modelName, modelRoom, "…");
		const right = modelText + SEPARATOR + context;
		const rightWidth = visibleWidth(right);

		const statuses = [...data.getExtensionStatuses()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([, text]) => stripTerminalSequences(text).replace(/\s+/g, " ").trim())
			.filter(Boolean);
		const branch = data.getGitBranch();
		const leftRoom = Math.max(0, width - rightWidth - GAP);
		const location = branch ? `${project}  ${branch}` : project;
		const withBranch = [location, ...statuses].join(SEPARATOR);
		const left = visibleWidth(withBranch) <= leftRoom
			? withBranch
			: truncateToWidth([project, ...statuses].join(SEPARATOR), leftRoom, "…");
		return left + " ".repeat(Math.max(0, width - rightWidth - visibleWidth(left))) + right;
	};
}

export function registerFooter(pi: ExtensionAPI, style: FooterStyle): void {
	let visible = style !== "hidden";

	const apply = (ctx: ExtensionContext) => {
		if (!visible) {
			ctx.ui.setFooter(() => ({ render: () => [], invalidate() {} }));
		} else if (style === "default") {
			ctx.ui.setFooter(undefined);
		} else {
			ctx.ui.setFooter((tui, _theme, data) => {
				const render = compactFooter(ctx, data);
				return {
					render: (width) => ["", ctx.ui.theme.fg("dim", render(width))],
					invalidate() {},
					dispose: data.onBranchChange(() => tui.requestRender()),
				};
			});
		}
	};

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode === "tui" && (!visible || style !== "default")) apply(ctx);
	});
	pi.registerCommand("footer", {
		description: "Toggle the footer on or off",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			visible = !visible;
			apply(ctx);
		},
	});
}
