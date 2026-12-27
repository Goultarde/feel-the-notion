import { Component, MarkdownRenderer } from "obsidian";
import { t } from "./locale/helpers";
import type NotionBlock from "./main";
import { placeSubmenu } from "./menuPosition";
import { isToggle } from "./turnInto";

/** Notion's card beside a block type: an example of it, and what it is for. */

const SAMPLES: Record<string, string> = {
	paragraph: "Just start writing with plain text.",
	h1: "# Heading",
	h2: "## Heading",
	h3: "### Heading",
	h4: "#### Heading",
	h5: "##### Heading",
	bullet: "- First\n- Second",
	numbered: "1. First\n2. Second",
	todo: "- [x] Done\n- [ ] To do",
	toggle: "> [!toggle]+ Toggle\n> Hidden or shown",
	blockquote: "> To be or not to be",
	code: "```js\nlet a = 1;\n```",
	math: "$$\\int_0^T f(t)\\,dt$$",
	mermaid: "```mermaid\ngraph LR\nA --> B\n```",
	table: "| A | B |\n| - | - |\n| 1 | 2 |",
	divider: "Above\n\n---\n\nBelow",
	callout: "> [!note]\n> Worth noting",
	toc: "- [[#One]]\n- [[#Two]]",
	page: "",
	image: "",
	attachment: "",
};

export class BlockPreview {
	private el: HTMLElement | null = null;
	private component: Component | null = null;

	constructor(private readonly plugin: NotionBlock) {}

	/** Shows the card for `id` beside a menu, level with the hovered row, or hides it when there is none. */
	show(id: string, row: HTMLElement, menu: HTMLElement): void {
		this.hide();
		const name = id.replace(/^callout-/, "");
		const type = isToggle(name) ? "toggle" : name !== id ? "callout" : id;
		if (!(type in SAMPLES)) return;
		const sample = type === "toggle" ? SAMPLES.toggle.replace("toggle", name) : type === id ? SAMPLES[type] : SAMPLES.callout.replace("note", id.slice("callout-".length));

		const el = (this.el = row.ownerDocument.body.createDiv({ cls: "ftn-block-preview" }));
		if (sample) {
			this.component = new Component();
			this.component.load();
			const box = el.createDiv({ cls: "ftn-block-preview-sample markdown-rendered" });
			void MarkdownRenderer.render(this.plugin.app, sample, box, "", this.component);
		}
		el.createDiv({ text: t(`preview.${type}`) });

		const parent = menu.getBoundingClientRect();
		const size = el.getBoundingClientRect();
		const win = row.ownerDocument.defaultView ?? activeWindow;
		const { top, left } = placeSubmenu({
			parentLeft: parent.left,
			parentRight: parent.right,
			parentTop: row.getBoundingClientRect().top,
			menuWidth: size.width,
			menuHeight: size.height,
			viewportWidth: win.innerWidth,
			viewportHeight: win.innerHeight,
		});
		el.setCssStyles({ top: `${top}px`, left: `${left}px` });
	}

	hide(): void {
		this.component?.unload();
		this.component = null;
		this.el?.remove();
		this.el = null;
	}
}
