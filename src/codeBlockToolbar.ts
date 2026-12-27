import { EditorSelection, EditorState, Extension, Prec, RangeSetBuilder } from "@codemirror/state";
import {
	Decoration,
	DecorationSet,
	EditorView,
	keymap,
	ViewPlugin,
	ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { editorLivePreviewField, Notice, setIcon } from "obsidian";
import {
	CodeBlock,
	codeBlockAt,
	codeText,
	findCodeBlocks,
	findLanguage,
	matchLanguages,
	planMarkerDelete,
	skipMarker,
} from "./codeBlock";
import { dispatchBlockEdit } from "./history";
import { t } from "./locale/helpers";
import type NotionBlock from "./main";
import { placeMenu } from "./menuPosition";

/**
 * Notion's code block: no ``` in sight, a language picker and a copy button in
 * the corner. Live Preview only; source mode is where the markers can be seen.
 */

const hiddenMarker = Decoration.replace({});

class ToolbarWidget extends WidgetType {
	constructor(private readonly lang: string) {
		super();
	}

	eq(other: ToolbarWidget): boolean {
		return other.lang === this.lang;
	}

	ignoreEvent(): boolean {
		return true;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = view.dom.ownerDocument.createElement("span");
		el.className = "ftn-code-toolbar";
		el.contentEditable = "false";
		// Keeps the caret, and the editor's focus, where they are.
		el.addEventListener("mousedown", (event) => event.preventDefault());

		const lang = el.createEl("button", { cls: "ftn-code-button", attr: { "aria-label": t("code.language") } });
		lang.createSpan({ text: findLanguage(this.lang)?.label ?? this.lang });
		setIcon(lang.createSpan({ cls: "ftn-code-icon" }), "chevron-down");
		// Read on click: the widget outlives edits above and inside its block.
		lang.addEventListener("click", () => openLanguagePicker(view, () => blockOf(view, el), lang));

		const copy = el.createEl("button", { cls: "ftn-code-button", attr: { "aria-label": t("code.copy") } });
		setIcon(copy.createSpan({ cls: "ftn-code-icon" }), "copy");
		copy.addEventListener("click", () => {
			const block = blockOf(view, el);
			if (block) copyCode(view, block);
		});
		return el;
	}
}

function blockOf(view: EditorView, el: HTMLElement) {
	return codeBlockAt(view.state.doc, view.state.doc.lineAt(view.posAtDOM(el)).number);
}

export function copyCode(view: EditorView, block: CodeBlock): void {
	view.dom.ownerDocument.defaultView?.navigator.clipboard
		.writeText(codeText(view.state.doc, block))
		.then(() => new Notice(t("notice.codeCopied")), () => new Notice(t("notice.codeCopyFailed")));
}

export function setCodeLanguage(view: EditorView, block: CodeBlock, lang: string): void {
	dispatchBlockEdit(view, {
		changes: { from: block.langFrom, to: block.langTo, insert: lang },
		userEvent: "input.code-language",
	});
}

let closePicker: (() => void) | null = null;

function openLanguagePicker(
	view: EditorView,
	getBlock: () => ReturnType<typeof codeBlockAt>,
	button: HTMLElement
): void {
	closePicker?.();
	const block = getBlock();
	if (!block) return;
	const doc = view.dom.ownerDocument;
	const win = doc.defaultView ?? activeWindow;
	const current = findLanguage(block.lang)?.id ?? block.lang;

	const root = doc.body.createDiv({ cls: "wk-nb-action-menu ftn-code-picker" });
	const input = root.createEl("input", { attr: { type: "text", placeholder: t("code.search") } });
	const list = root.createDiv({ cls: "wk-nb-action-menu-list" });
	let rows = matchLanguages("");
	let active = Math.max(0, rows.findIndex((row) => row.id === current));

	const close = () => {
		doc.removeEventListener("pointerdown", onPointerDown, true);
		root.remove();
		closePicker = null;
	};
	const onPointerDown = (event: PointerEvent) => {
		if (!root.contains(event.target as Node)) close();
	};
	const choose = (index: number) => {
		const row = rows[index];
		const target = getBlock();
		close();
		if (row && target && !view.state.readOnly && row.id !== current) {
			setCodeLanguage(view, target, row.id);
		}
		view.focus();
	};
	const setActive = (index: number) => {
		list.children[active]?.classList.remove("is-active");
		active = index;
		list.children[active]?.classList.add("is-active");
	};
	const render = () => {
		list.empty();
		rows.forEach((row, index) => {
			const el = list.createDiv({ cls: "wk-nb-action-menu-row" });
			el.createSpan({ cls: "wk-nb-action-menu-label", text: row.label });
			if (row.id === current) setIcon(el.createSpan({ cls: "ftn-code-icon" }), "check");
			el.addEventListener("mousemove", () => setActive(index));
			el.addEventListener("click", () => choose(index));
		});
		setActive(active);
		list.children[active]?.scrollIntoView({ block: "nearest" });
	};

	input.addEventListener("input", () => {
		rows = matchLanguages(input.value);
		active = 0;
		render();
	});
	root.addEventListener("keydown", (event) => {
		if (event.isComposing) return;
		if (event.key === "Escape") {
			close();
			view.focus();
		} else if (event.key === "Enter") {
			choose(active);
		} else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length) {
			setActive((active + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
			list.children[active]?.scrollIntoView({ block: "nearest" });
		} else {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	});

	render();
	const anchor = button.getBoundingClientRect();
	const size = root.getBoundingClientRect();
	const place = placeMenu({
		anchorX: anchor.right - size.width,
		anchorY: anchor.bottom + 4,
		avoidTop: anchor.top,
		menuWidth: size.width,
		menuHeight: size.height,
		viewportWidth: win.innerWidth,
		viewportHeight: win.innerHeight,
	});
	root.setCssStyles({
		top: `${place.top}px`,
		left: `${Math.max(8, place.left)}px`,
		// Fixed, so the list does not jump about as a search narrows it.
		height: `${Math.min(size.height, place.maxHeight)}px`,
	});
	list.children[active]?.scrollIntoView({ block: "nearest" });
	closePicker = close;
	doc.addEventListener("pointerdown", onPointerDown, true);
	input.focus();
}

function buildDecorations(view: EditorView): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const { doc, selection } = view.state;

	for (const block of findCodeBlocks(doc)) {
		const open = doc.line(block.firstLine);
		const close = doc.line(block.lastLine);
		if (!view.visibleRanges.some((r) => r.from <= close.to && r.to >= open.from)) continue;

		for (const line of [open, close]) {
			// Shown while the caret, or a selection, is confined to the marker:
			// typing ``` has to stay visible until the caret leaves the line.
			const editing = selection.ranges.some((r) => r.from >= line.from && r.to <= line.to);
			if (!editing) builder.add(line.from, line.to, hiddenMarker);
			if (line === open) {
				builder.add(open.to, open.to, Decoration.widget({ widget: new ToolbarWidget(block.lang), side: 1 }));
			}
		}
	}
	return builder.finish();
}

export function codeBlockExtension(plugin: NotionBlock): Extension {
	const isActive = (state: EditorState) =>
		plugin.settings.enabled && plugin.settings.codeBlocks && state.field(editorLivePreviewField, false) === true;

	const deleteKey = (forward: boolean) => (view: EditorView): boolean => {
		const { state } = view;
		if (!isActive(state) || state.readOnly) return false;
		if (state.selection.ranges.length !== 1 || !state.selection.main.empty) return false;
		const plan = planMarkerDelete(state.doc, state.selection.main.head, forward);
		if (!plan) return false;
		view.dispatch({
			changes: plan.change,
			selection: EditorSelection.cursor(plan.anchor),
			scrollIntoView: true,
			userEvent: forward ? "delete.forward" : "delete.backward",
		});
		return true;
	};

	return [
		ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;
				private active: boolean;

				constructor(view: EditorView) {
					this.active = isActive(view.state);
					this.decorations = this.active ? buildDecorations(view) : Decoration.none;
				}

				update(update: ViewUpdate) {
					const active = isActive(update.state);
					if (active === this.active && !update.docChanged && !update.viewportChanged && !update.selectionSet) return;
					this.active = active;
					this.decorations = active ? buildDecorations(update.view) : Decoration.none;
				}

				destroy() {
					closePicker?.();
				}
			},
			{ decorations: (value) => value.decorations }
		),

		// Caret moves only. An edit may leave the caret on a marker on purpose,
		// as typing ``` above another block does.
		EditorState.transactionFilter.of((tr) => {
			if (!tr.selection || tr.docChanged || !isActive(tr.startState)) return tr;
			const { ranges, main } = tr.selection;
			if (ranges.length !== 1 || !main.empty) return tr;
			const target = skipMarker(tr.newDoc, tr.startState.selection.main.head, main.head, tr.isUserEvent("select.pointer"));
			return target === null ? tr : [tr, { selection: EditorSelection.cursor(target), sequential: true }];
		}),

		Prec.highest(
			keymap.of([
				{ key: "Backspace", run: deleteKey(false) },
				{ key: "Delete", run: deleteKey(true) },
			])
		),
	];
}
