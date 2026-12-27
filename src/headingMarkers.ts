import { EditorSelection, EditorState, Extension, Prec, RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, keymap, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { editorLivePreviewField } from "obsidian";
import { headingAt, headingsIn, planHeadingJoin, skipHeadingMarker } from "./heading";
import { t } from "./locale/helpers";
import type NotionBlock from "./main";

/** Notion's headings: no # in sight, and the level in grey while there is no title. */

const hiddenMarker = Decoration.replace({});

class PlaceholderWidget extends WidgetType {
	constructor(private readonly level: number) {
		super();
	}

	eq(other: PlaceholderWidget): boolean {
		return other.level === this.level;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = view.dom.ownerDocument.createElement("span");
		el.className = "ftn-heading-placeholder";
		el.textContent = t(`menu.h${this.level}`);
		return el;
	}
}

function* visibleLines(view: EditorView): Iterable<number> {
	const { doc } = view.state;
	let previous = 0;
	for (const { from, to } of view.visibleRanges) {
		const last = doc.lineAt(to).number;
		for (let n = Math.max(previous + 1, doc.lineAt(from).number); n <= last; n++) yield n;
		previous = Math.max(previous, last);
	}
}

function buildDecorations(view: EditorView): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	for (const heading of headingsIn(view.state.doc, visibleLines(view))) {
		// Never hide a marker the caret could type into. The handlers below keep
		// the caret out, so this is for whatever placed it without them.
		const caretBefore = view.hasFocus && view.state.selection.ranges.some(
			(r) => r.empty && r.head >= heading.from && r.head < heading.to
		);
		if (caretBefore) continue;
		builder.add(heading.from, heading.to, hiddenMarker);
		if (heading.isEmpty) {
			// side 1: the caret sits before the placeholder, as in Notion.
			const widget = new PlaceholderWidget(heading.level);
			builder.add(heading.to, heading.to, Decoration.widget({ widget, side: 1 }));
		}
	}
	return builder.finish();
}

export function headingExtension(plugin: NotionBlock): Extension {
	const isActive = (state: EditorState) =>
		plugin.settings.enabled && plugin.settings.headings && state.field(editorLivePreviewField, false) === true;

	/** The caret, when there is exactly one and the feature applies. */
	const caretOf = ({ state }: EditorView): number | null =>
		isActive(state) && !state.readOnly && state.selection.ranges.length === 1 && state.selection.main.empty
			? state.selection.main.head
			: null;

	const deleteForward = (view: EditorView): boolean => {
		const pos = caretOf(view);
		const plan = pos === null ? null : planHeadingJoin(view.state.doc, pos);
		if (!plan) return false;
		view.dispatch({
			changes: plan.change,
			selection: EditorSelection.cursor(plan.anchor),
			scrollIntoView: true,
			userEvent: "delete.forward",
		});
		return true;
	};

	/** The heading whose title starts at the caret. */
	const atTitleStart = (view: EditorView) => {
		const pos = caretOf(view);
		if (pos === null) return null;
		const heading = headingAt(view.state.doc, view.state.doc.lineAt(pos).number);
		return heading && pos === heading.to ? heading : null;
	};

	// The marker is skipped to its right, so stepping left has to go around it.
	const stepLeft = (view: EditorView): boolean => {
		const heading = atTitleStart(view);
		if (!heading) return false;
		if (heading.from > 0) {
			view.dispatch({
				selection: EditorSelection.cursor(heading.from - 1),
				scrollIntoView: true,
				userEvent: "select",
			});
		}
		return true;
	};

	// Splitting there would leave the marker behind and turn the title into text.
	const openLineAbove = (view: EditorView): boolean => {
		const heading = atTitleStart(view);
		if (!heading || heading.isEmpty) return false;
		view.dispatch({ changes: { from: heading.from, insert: "\n" }, scrollIntoView: true, userEvent: "input" });
		return true;
	};

	const markers = ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			private active: boolean;

			constructor(view: EditorView) {
				this.active = isActive(view.state);
				this.decorations = this.active ? buildDecorations(view) : Decoration.none;
			}

			update(update: ViewUpdate) {
				const active = isActive(update.state);
				if (active === this.active && !update.docChanged && !update.viewportChanged && !update.selectionSet && !update.focusChanged) return;
				this.active = active;
				this.decorations = active ? buildDecorations(update.view) : Decoration.none;
			}
		},
		{ decorations: (value) => value.decorations }
	);

	return [
		markers,

		EditorState.transactionFilter.of((tr) => {
			if ((!tr.selection && !tr.docChanged) || !isActive(tr.startState)) return tr;
			const { ranges, main } = tr.newSelection;
			if (ranges.length !== 1 || !main.empty) return tr;
			const target = skipHeadingMarker(tr.newDoc, main.head);
			return target === null ? tr : [tr, { selection: EditorSelection.cursor(target), sequential: true }];
		}),

		// A note opens with the caret at 0, before the marker of a leading heading.
		EditorView.domEventHandlers({
			focus: (_event, view) => {
				// Deferred: the view is still handling its own focus change.
				queueMicrotask(() => {
					const pos = caretOf(view);
					const target = pos === null ? null : skipHeadingMarker(view.state.doc, pos);
					if (target !== null) view.dispatch({ selection: EditorSelection.cursor(target) });
				});
			},
		}),

		Prec.highest(
			keymap.of([
				{ key: "Delete", run: deleteForward },
				{ key: "ArrowLeft", run: stepLeft },
				{ key: "Enter", run: openLineAbove },
			])
		),
	];
}
