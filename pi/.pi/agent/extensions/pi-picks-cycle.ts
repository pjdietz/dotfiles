import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

const modelRef = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

export default function (pi: ExtensionAPI) {
	async function cycle(ctx: ExtensionContext, direction: 1 | -1) {
		let favorites: unknown;
		try {
			const settings = JSON.parse(readFileSync(join(getAgentDir(), "settings.json"), "utf8"));
			favorites = settings?.["pi-picks"]?.favorites;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
				ctx.ui.notify("Could not read pi-picks favorites from settings.json", "error");
				return;
			}
		}

		const refs = new Set<string>();
		if (Array.isArray(favorites)) {
			for (const ref of favorites) {
				if (typeof ref === "string" && ref) refs.add(ref.toLowerCase());
			}
		}
		if (refs.size === 0) {
			ctx.ui.notify("No pi-picks favorites saved. Use Ctrl+F on a model in /models to add one.", "warning");
			return;
		}

		const available = new Map(ctx.modelRegistry.getAvailable().map((model) => [modelRef(model).toLowerCase(), model]));
		const models = [...refs].flatMap((ref) => {
			const model = available.get(ref);
			return model ? [model] : [];
		});
		if (models.length === 0) {
			ctx.ui.notify("None of your pi-picks favorites are currently available", "warning");
			return;
		}

		const activeRef = ctx.model && modelRef(ctx.model).toLowerCase();
		const current = models.findIndex((model) => modelRef(model).toLowerCase() === activeRef);
		let index = direction === 1 ? 0 : models.length - 1;
		if (current !== -1) index = (current + direction + models.length) % models.length;
		const model = models[index];
		if (index !== current && !(await pi.setModel(model))) {
			ctx.ui.notify(`Could not switch to ${modelRef(model)}: authentication unavailable`, "warning");
			return;
		}
		ctx.ui.notify(`Favorite ${index + 1}/${models.length}: ${modelRef(model)}`, "info");
	}

	pi.registerCommand("models-next-favorite", {
		description: "Switch to the next pi-picks favorite model",
		handler: (_args, ctx) => cycle(ctx, 1),
	});
	pi.registerCommand("models-prev-favorite", {
		description: "Switch to the previous pi-picks favorite model",
		handler: (_args, ctx) => cycle(ctx, -1),
	});
}
