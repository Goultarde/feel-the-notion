import { App, editorLivePreviewField, MarkdownPostProcessorContext, setIcon } from "obsidian";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { isInsideCodeFence } from "./codeFence";
import type NotionBlock from "./main";
import { pageLinkIn } from "./pageLink";

/** Draws a link to a note, alone on its line, as Notion's page block: an icon and a title. */

function isNote(app: App, target: string, sourcePath: string): boolean {
	return app.metadataCache.getFirstLinkpathDest(target, sourcePath)?.extension === "md";
}

function pageIcon(doc: Document): HTMLElement {
	const el = doc.createElement("span");
	el.className = "ftn-page-icon";
	el.setAttribute("aria-hidden", "true");
	setIcon(el, "file-text");
	return el;
}

class PageIconWidget extends WidgetType {
	eq(): boolean {
		return true;
	}

	toDOM(view: EditorView): HTMLElement {
		return pageIcon(view.dom.ownerDocument);
	}
}

const pageLine = Decoration.line({ class: "ftn-page-link" });
const icon = Decoration.widget({ widget: new PageIconWidget(), side: -1 });

export function pageLinkExtension(plugin: NotionBlock) {
	const build = (view: EditorView): DecorationSet => {
		const { state } = view;
		if (!plugin.settings.enabled || state.field(editorLivePreviewField, false) !== true) return Decoration.none;
		const sourcePath = plugin.app.workspace.getActiveFile()?.path ?? "";
		const builder = new RangeSetBuilder<Decoration>();
		let next = 0;
		for (const { from, to } of view.visibleRanges) {
			for (let pos = Math.max(from, next); pos <= to; ) {
				const line = state.doc.lineAt(pos);
				const link = pageLinkIn(line.text);
				if (link && !isInsideCodeFence(state.doc, line.number) && isNote(plugin.app, link.target, sourcePath)) {
					builder.add(line.from, line.from, pageLine);
					builder.add(line.from + link.at, line.from + link.at, icon);
				}
				pos = next = line.to + 1;
			}
		}
		return builder.finish();
	};

	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = build(view);
			}

			update(update: ViewUpdate) {
				const isLive = (state: typeof update.state) => state.field(editorLivePreviewField, false);
				if (!update.docChanged && !update.viewportChanged && isLive(update.state) === isLive(update.startState)) return;
				this.decorations = build(update.view);
			}
		},
		{ decorations: (value) => value.decorations }
	);
}

/** The same in reading view, and in the callouts Live Preview renders. */
export function renderPageLinks(plugin: NotionBlock, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
	if (!plugin.settings.enabled) return;
	const edge = (node: Node | null, step: "previousSibling" | "nextSibling"): boolean => {
		while (node?.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) node = node[step];
		return node === null || node.nodeName === "BR";
	};
	el.querySelectorAll<HTMLElement>("p > a.internal-link").forEach((link) => {
		const target = link.dataset.href ?? "";
		if (target.includes("#") || !edge(link.previousSibling, "previousSibling") || !edge(link.nextSibling, "nextSibling")) return;
		if (!isNote(plugin.app, target, ctx.sourcePath)) return;
		link.addClass("ftn-page-title");
		link.before(pageIcon(link.ownerDocument));
	});
}
