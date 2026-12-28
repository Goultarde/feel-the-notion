import { EditorSelection, EditorState, Extension, Prec, RangeSetBuilder, Transaction } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, keymap, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { editorLivePreviewField, setIcon } from "obsidian";
import type { MarkerEdit } from "./codeBlock";
import { indentWidth } from "./dragRange";
import { findMarkerRanges } from "./markerRanges";
import { t } from "./locale/helpers";
import { isFoldable, planFold, planQuoteBackspace, planQuoteJoin, positionAfter, QuoteBlock, quoteAt, readQuoteLine, skipQuoteMarker } from "./quote";
import { isToggle } from "./turnInto";
import type NotionBlock from "./main";

/**
 * Quotes and callouts that keep their look while they are edited.
 *
 * Obsidian shows a callout as a widget, and swaps it for its markdown as soon
 * as the selection touches it. Those lines are dressed here to look the same.
 */

const hiddenMarker = Decoration.replace({});

class IconWidget extends WidgetType {
	constructor(private readonly icon: string) {
		super();
	}

	eq(other: IconWidget): boolean {
		return other.icon === this.icon;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = view.dom.ownerDocument.createElement("span");
		el.className = "ftn-callout-icon";
		setIcon(el, this.icon);
		return el;
	}
}

/** The arrow of a callout that folds. */
class FoldWidget extends WidgetType {
	constructor(private readonly isFolded: boolean, private readonly cls: string) {
		super();
	}

	eq(other: FoldWidget): boolean {
		return other.isFolded === this.isFolded && other.cls === this.cls;
	}

	ignoreEvent(): boolean {
		return true;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = view.dom.ownerDocument.createElement("span");
		el.className = `ftn-fold-arrow ${this.cls}${this.isFolded ? " is-folded" : ""}`;
		el.setAttribute("role", "button");
		el.setAttribute("aria-label", t("handles.toggle"));
		setIcon(el, this.cls === "ftn-callout-icon" ? "play" : "chevron-down");
		// Keeps the caret where it is.
		el.addEventListener("mousedown", (event) => event.preventDefault());
		el.addEventListener("click", (event) => {
			event.preventDefault();
			toggleFold(view, view.posAtDOM(el));
		});
		return el;
	}
}

/** Folds or unfolds the callout at `pos`. Not an edit of the text, so undo skips it. */
function toggleFold(view: EditorView, pos: number): boolean {
	const { doc, selection } = view.state;
	const block = quoteAt(doc, doc.lineAt(pos).number);
	const change = block && planFold(doc, block);
	if (!block || !change || view.state.readOnly) return false;
	// Inside what is being hidden, the caret goes back to the title.
	const title = doc.line(block.firstLine);
	const { head } = selection.main;
	const isHidden = change.insert === "-" && head > title.to && head <= doc.line(block.lastLine).to;
	view.dispatch({
		changes: change,
		selection: isHidden ? EditorSelection.cursor(title.to + change.insert.length - (change.to - change.from)) : undefined,
		annotations: Transaction.addToHistory.of(false),
		userEvent: "input.fold",
	});
	return true;
}

class TextWidget extends WidgetType {
	constructor(private readonly text: string, private readonly cls: string) {
		super();
	}

	eq(other: TextWidget): boolean {
		return other.text === this.text && other.cls === this.cls;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = view.dom.ownerDocument.createElement("span");
		el.className = this.cls;
		el.textContent = this.text;
		return el;
	}
}

const bulletMarker = Decoration.replace({ widget: new TextWidget("•", "ftn-callout-bullet") });

interface CalloutLook {
	style: string;
	icon: string;
}

/**
 * A callout's colours, icon and spacing, read off a real one: themes restyle
 * callouts freely, so nothing but the rendered element knows them.
 */
function measureCallout(view: EditorView, type: string): CalloutLook {
	const probe = view.dom.createDiv({ cls: "cm-callout ftn-callout-probe" });
	const callout = probe.createDiv({ cls: "markdown-rendered" }).createDiv({ cls: "callout", attr: { "data-callout": type } });
	const title = callout.createDiv({ cls: "callout-title" });
	const box = getComputedStyle(callout);
	const icon = box.getPropertyValue("--callout-icon").trim() || "lucide-pencil";
	const iconEl = title.createDiv({ cls: "callout-icon" });
	setIcon(iconEl, icon);
	const name = title.createDiv({ cls: "callout-title-inner", text: "x" });
	const content = callout.createDiv({ cls: "callout-content" });
	const text = content.createEl("p", { text: "x" });
	const item = content.createEl("ul").createEl("li", { text: "x" });

	const outer = callout.getBoundingClientRect();
	const at = (el: HTMLElement) => el.getBoundingClientRect();
	const border = parseFloat(box.borderLeftWidth) || 0;
	const px = {
		"icon-x": at(iconEl).left - outer.left - border,
		"icon-width": at(name).left - at(iconEl).left,
		"icon-size": at(iconEl).width,
		"text-x": at(text).left - outer.left - border,
		"item-x": at(item).left - outer.left - border,
		"end-x": outer.right - at(text).right,
		top: at(name).top - outer.top,
		"title-height": at(name).height,
		gap: at(text).top - at(name).bottom,
	};
	const style = [
		`--ftn-callout-bg: ${box.backgroundColor}`,
		`--ftn-callout-border: ${box.borderLeftWidth} ${box.borderLeftStyle} ${box.borderLeftColor}`,
		`--ftn-callout-radius: ${box.borderTopLeftRadius}`,
		`--ftn-callout-title: ${getComputedStyle(name).color}`,
		`--ftn-callout-weight: ${getComputedStyle(name).fontWeight}`,
		`--ftn-callout-title-size: ${getComputedStyle(name).fontSize}`,
		`--ftn-callout-title-font: ${getComputedStyle(name).fontFamily}`,
		`--ftn-callout-title-spacing: ${getComputedStyle(name).letterSpacing}`,
		...Object.entries(px).map(([key, value]) => `--ftn-callout-${key}: ${Math.max(0, value)}px`),
	].join("; ");
	probe.remove();
	return { style, icon };
}

export function quoteExtension(plugin: NotionBlock): Extension {
	const isActive = (state: EditorState) =>
		plugin.settings.enabled && plugin.settings.quotes && state.field(editorLivePreviewField, false) === true;

	/** The caret, when there is exactly one and the feature applies. */
	const caretOf = ({ state }: EditorView): number | null =>
		isActive(state) && !state.readOnly && state.selection.ranges.length === 1 && state.selection.main.empty
			? state.selection.main.head
			: null;

	const run = (plan: MarkerEdit | null, view: EditorView, userEvent: string): boolean => {
		if (!plan) return false;
		view.dispatch({
			changes: plan.change,
			selection: EditorSelection.cursor(plan.anchor),
			scrollIntoView: true,
			userEvent,
		});
		return true;
	};

	const deleteBackward = (view: EditorView): boolean => {
		const pos = caretOf(view);
		return pos !== null && run(planQuoteBackspace(view.state.doc, pos), view, "delete.backward");
	};

	const deleteForward = (view: EditorView): boolean => {
		const pos = caretOf(view);
		return pos !== null && run(planQuoteJoin(view.state.doc, pos), view, "delete.forward");
	};

	// The marker is skipped to its right, so stepping left has to go around it.
	const stepLeft = (view: EditorView): boolean => {
		const pos = caretOf(view);
		if (pos === null) return false;
		const { doc } = view.state;
		const line = doc.lineAt(pos);
		const block = quoteAt(doc, line.number);
		if (!block || pos !== readQuoteLine(doc, block, line.number).start) return false;
		if (line.from > 0) {
			view.dispatch({ selection: EditorSelection.cursor(line.from - 1), scrollIntoView: true, userEvent: "select" });
		}
		return true;
	};

	const looks = ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			private active: boolean;
			private looks = new Map<string, CalloutLook>();
			private readonly cssRef;

			constructor(view: EditorView) {
				this.active = isActive(view.state);
				this.decorations = this.active ? this.build(view) : Decoration.none;
				this.cssRef = plugin.app.workspace.on("css-change", () => this.looks.clear());
			}

			update(update: ViewUpdate) {
				const active = isActive(update.state);
				if (active === this.active && !update.docChanged && !update.viewportChanged && !update.selectionSet) return;
				this.active = active;
				this.decorations = active ? this.build(update.view) : Decoration.none;
			}

			destroy() {
				plugin.app.workspace.offref(this.cssRef);
			}

			private look(view: EditorView, type: string): CalloutLook {
				let look = this.looks.get(type);
				if (!look) this.looks.set(type, (look = measureCallout(view, type)));
				return look;
			}

			private build(view: EditorView): DecorationSet {
				const builder = new RangeSetBuilder<Decoration>();
				const { doc, selection } = view.state;
				let done = 0;
				for (const { from, to } of view.visibleRanges) {
					const last = doc.lineAt(to).number;
					for (let n = Math.max(done + 1, doc.lineAt(from).number); n <= last; n++) {
						const block = quoteAt(doc, n);
						if (!block) continue;
						const end = Math.min(block.lastLine, last);
						const blockFrom = doc.line(block.firstLine).from;
						const blockTo = doc.line(block.lastLine).to;
						// Untouched, a callout is still Obsidian's own widget.
						const touched = selection.ranges.some((r) => r.from <= blockTo && r.to >= blockFrom);
						if (block.callout === null) {
							for (let i = n; i <= end; i++) builder.add(doc.line(i).from, doc.line(i).from, quoteLine);
						} else if (touched) {
							// Folded, it opens for a caret or selection that goes inside.
							const titleTo = doc.line(block.firstLine).to;
							const isFolded = block.fold === "-" && !selection.ranges.some(
								(r) => r.to > titleTo && r.from <= blockTo && !(r.from <= blockFrom && r.to >= blockTo)
							);
							for (let i = n; i <= end; i++) {
								if (isFolded && i > block.firstLine) builder.add(doc.line(i).from, doc.line(i).from, foldedLine);
								else this.dress(view, builder, block, block.callout, i, isFolded);
							}
						}
						n = end;
					}
					done = Math.max(done, last);
				}
				return builder.finish();
			}

			private dress(view: EditorView, builder: RangeSetBuilder<Decoration>, block: QuoteBlock, type: string, lineNo: number, isFolded: boolean) {
				const { doc, selection } = view.state;
				const line = doc.line(lineNo);
				const { start, bullet, indent, isHeader } = readQuoteLine(doc, block, lineNo);

				const look = this.look(view, type);
				const cls = ["ftn-callout"];
				if (isHeader) cls.push("ftn-callout-title");
				if (bullet !== null) cls.push("ftn-callout-item");
				if (lineNo === block.lastLine || isFolded) cls.push("ftn-callout-last");
				const depth = Math.floor(indentWidth(indent) / (indent.includes("\t") ? 4 : 2));
				const style = `${look.style}; --ftn-callout-depth: ${depth}`;
				builder.add(line.from, line.from, Decoration.line({ class: cls.join(" "), attributes: { style } }));

				// Never hide a marker the caret is in, as while it is being typed.
				const isTyping = selection.ranges.some((r) => r.empty && r.head >= line.from && r.head < start);
				if (isTyping) return;

				let arrow: Decoration | null = null;

				if (isHeader) {
					// A toggle is its arrow. Another callout has its icon first, and the arrow after the title.
					const icon = isToggle(type) ? new FoldWidget(isFolded, "ftn-callout-icon") : new IconWidget(look.icon);
					builder.add(line.from, start, Decoration.replace({ widget: icon }));
					if (!isToggle(type) && isFoldable(block)) {
						arrow = Decoration.widget({ widget: new FoldWidget(isFolded, "ftn-callout-fold"), side: 2 });
					}
					if (start === line.to) {
						// Untitled, a callout is titled after its type.
						const level = /^toggle-h(\d)$/.exec(type)?.[1];
						const name = level ? t(`menu.toggleH${level}`) : type.charAt(0).toUpperCase() + type.slice(1);
						const widget = new TextWidget(name, "ftn-heading-placeholder");
						builder.add(start, start, Decoration.widget({ widget, side: 1 }));
					}
				} else if (bullet !== null) {
					builder.add(line.from, bullet, hiddenMarker);
					builder.add(bullet, start, bulletMarker);
				} else if (start > line.from) {
					builder.add(line.from, start, hiddenMarker);
				}

				// Selecting the block would bring out every ** and ` in it.
				if (!selection.main.empty) {
					for (const range of findMarkerRanges(line.text.slice(start - line.from), start)) {
						builder.add(range.from, range.to, hiddenMarker);
					}
				}
				if (arrow) builder.add(line.to, line.to, arrow);
			}
		},
		{ decorations: (value) => value.decorations }
	);

	/**
	 * A click on a rendered callout puts the caret where it landed. Obsidian's
	 * own handler, which this one runs before, selects the whole callout.
	 */
	const onClick = (event: MouseEvent, view: EditorView): boolean => {
		const target = event.target as HTMLElement;
		const callout = target.closest<HTMLElement>(".cm-callout .callout");
		if (!callout || !isActive(view.state) || view.state.readOnly || event.button !== 0) return false;
		if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
		// The arrow, and the title where that folds too, change the note so that
		// it opens next time as it was left. A toggle's title is there to be edited.
		const isArrowTitle = isToggle(callout.dataset.callout ?? null);
		const isOuter = target.closest(".callout") === callout && !callout.parentElement?.closest(".callout");
		const arrow = isArrowTitle ? ".callout-icon, .callout-fold" : ".callout-fold, .is-collapsible > .callout-title";
		if (isOuter && target.closest(arrow) && !target.closest("a") && toggleFold(view, view.posAtDOM(callout))) {
			event.preventDefault();
			event.stopImmediatePropagation();
			return true;
		}

		// Anything that has an action of its own keeps it.
		if (target.closest("a, button, input, img, video, audio, iframe, summary, .callout .callout, .internal-embed")) return false;
		if (!isArrowTitle && target.closest(".is-collapsible > .callout-title")) return false;
		const doc = view.dom.ownerDocument;
		if (doc.getSelection()?.isCollapsed === false) return false;

		const block = quoteAt(view.state.doc, view.state.doc.lineAt(view.posAtDOM(callout)).number);
		const caret = doc.caretRangeFromPoint(event.clientX, event.clientY);
		if (!block || !caret || !callout.contains(caret.startContainer)) return false;

		const before = doc.createRange();
		// Without a title of its own, the one shown is not in the source.
		const { start } = readQuoteLine(view.state.doc, block, block.firstLine);
		const hasTitle = start < view.state.doc.line(block.firstLine).to;
		const content = callout.querySelector(".callout-content");
		before.setStart(hasTitle || !content ? callout : content, 0);
		before.setEnd(caret.startContainer, caret.startOffset);
		const count = before.collapsed ? 0 : before.toString().replace(/\s/g, "").length;
		const atWordStart = /(^|\s)$/.test((caret.startContainer.textContent ?? "").slice(0, caret.startOffset));

		event.preventDefault();
		event.stopImmediatePropagation();
		view.focus();
		view.dispatch({
			selection: EditorSelection.cursor(positionAfter(view.state.doc, block, count, atWordStart)),
			userEvent: "select.pointer",
		});
		return true;
	};

	return [
		looks,

		ViewPlugin.define((view) => {
			const listener = (event: MouseEvent) => void onClick(event, view);
			view.contentDOM.addEventListener("click", listener, true);
			return { destroy: () => view.contentDOM.removeEventListener("click", listener, true) };
		}),

		EditorState.transactionFilter.of((tr) => {
			if ((!tr.selection && !tr.docChanged) || !isActive(tr.startState)) return tr;
			// Typed by hand, "> [!t" is already "> [!t]": brackets close themselves.
			if (tr.docChanged && tr.isUserEvent("input.type")) return tr;
			const { ranges, main } = tr.newSelection;
			if (ranges.length !== 1 || !main.empty) return tr;
			const target = skipQuoteMarker(tr.newDoc, main.head);
			return target === null ? tr : [tr, { selection: EditorSelection.cursor(target), sequential: true }];
		}),

		Prec.highest(
			keymap.of([
				{ key: "Backspace", run: deleteBackward },
				{ key: "Delete", run: deleteForward },
				{ key: "ArrowLeft", run: stepLeft },
			])
		),
	];
}

const quoteLine = Decoration.line({ class: "ftn-quote" });
const foldedLine = Decoration.line({ class: "ftn-callout-folded" });
