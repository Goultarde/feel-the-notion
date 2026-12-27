import { EditorSelection, Text } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { resolveClickRange } from "./dragRange";
import type NotionBlock from "./main";

/**
 * Notion's selection rectangle: a drag that starts in the margin selects every
 * block the rectangle touches. A drag that starts in the text stays a text
 * selection.
 *
 * The rectangle lives in the scroller, in document coordinates, so its first
 * corner stays on the same block while the note scrolls.
 */

const THRESHOLD_PX = 4;
/** Distance from the top or bottom edge at which the note starts scrolling. */
const SCROLL_EDGE_PX = 40;

/** Whole blocks from one line to another: never half a code block or a table. */
export function marqueeRange(doc: Text, firstLine: number, lastLine: number): { from: number; to: number } {
	const first = resolveClickRange(doc, firstLine, "paragraph");
	const last = resolveClickRange(doc, lastLine, "paragraph");
	// A nested item can end before the parent the rectangle also touches.
	return { from: Math.min(first.from, last.from), to: Math.max(first.to, last.to) };
}

export const marqueeSelectionExtension = (plugin: NotionBlock) =>
	ViewPlugin.fromClass(
		class {
			private readonly doc: Document;
			private readonly win: Window;
			private rectEl: HTMLElement | null = null;
			private frame: number | null = null;
			/** Where the press began, in scroller coordinates. Null when idle. */
			private start: { x: number; y: number } | null = null;
			private pointer = { x: 0, y: 0 };
			private before = EditorSelection.single(0);

			constructor(private readonly view: EditorView) {
				this.doc = view.dom.ownerDocument;
				this.win = this.doc.defaultView ?? activeWindow;
				view.scrollDOM.addEventListener("mousedown", this.onDown);
			}

			update(update: ViewUpdate) {
				// The remembered positions describe a document that is gone.
				if (update.docChanged) this.stop();
			}

			destroy() {
				this.stop();
				this.view.scrollDOM.removeEventListener("mousedown", this.onDown);
			}

			private onDown = (event: MouseEvent) => {
				const scroller = this.view.scrollDOM;
				const box = scroller.getBoundingClientRect();
				if (event.button !== 0 || !plugin.settings.enabled) return;
				if (!(event.target as HTMLElement).matches(".cm-scroller, .cm-sizer, .cm-contentContainer")) return;
				// On the scrollbar.
				if (event.clientX >= box.left + scroller.clientWidth || event.clientY >= box.top + scroller.clientHeight) return;

				this.stop();
				this.pointer = { x: event.clientX, y: event.clientY };
				this.start = this.toScroller(this.pointer);
				this.before = this.view.state.selection;
				this.doc.addEventListener("mousemove", this.onMove);
				this.doc.addEventListener("mouseup", this.onUp);
				this.doc.addEventListener("selectstart", this.preventNative);
			};

			private onMove = (event: MouseEvent) => {
				// The button was released outside the window.
				if (!this.start || event.buttons === 0) {
					this.stop();
					return;
				}
				this.pointer = { x: event.clientX, y: event.clientY };
				if (this.rectEl) return;

				const at = this.toScroller(this.pointer);
				if (Math.hypot(at.x - this.start.x, at.y - this.start.y) < THRESHOLD_PX) return;
				this.rectEl = this.view.scrollDOM.createDiv({ cls: "ftn-marquee" });
				this.view.scrollDOM.classList.add("ftn-marquee-active");
				// So that Delete, Ctrl+C and the rest act on the blocks.
				this.view.focus();
				this.tick();
			};

			private onUp = () => {
				const { view } = this;
				const { main } = view.state.selection;
				const isClick = this.start !== null && this.rectEl === null;
				this.stop();
				// A plain click in the margin lets go of what was selected.
				if (isClick && !main.empty) view.dispatch({ selection: { anchor: main.head }, userEvent: "select.pointer" });
			};

			private preventNative = (event: Event) => event.preventDefault();

			private toScroller(point: { x: number; y: number }) {
				const scroller = this.view.scrollDOM;
				const box = scroller.getBoundingClientRect();
				// Held inside what is visible, or the rectangle would itself
				// make the note longer.
				return {
					x: Math.min(Math.max(point.x - box.left, 0), scroller.clientWidth) + scroller.scrollLeft,
					y: Math.min(Math.max(point.y - box.top, 0), scroller.clientHeight) + scroller.scrollTop,
				};
			}

			/** Runs every frame: near an edge the note scrolls with the pointer still. */
			private tick = () => {
				if (!this.start || !this.rectEl) return;
				const { view, start } = this;
				const scroller = view.scrollDOM;
				const box = scroller.getBoundingClientRect();

				const above = box.top + SCROLL_EDGE_PX - this.pointer.y;
				const below = this.pointer.y - (box.top + scroller.clientHeight - SCROLL_EDGE_PX);
				const speed = Math.min(Math.max(above, below, 0), 80) / 4;
				if (speed > 0) scroller.scrollTop += above > below ? -speed : speed;

				const end = this.toScroller(this.pointer);
				const left = Math.min(start.x, end.x);
				const right = Math.max(start.x, end.x);
				const top = Math.min(start.y, end.y);
				const bottom = Math.max(start.y, end.y);
				this.rectEl.setCssStyles({
					transform: `translate(${left}px, ${top}px)`,
					width: `${right - left}px`,
					height: `${bottom - top}px`,
				});

				const content = view.contentDOM.getBoundingClientRect();
				const contentLeft = content.left - box.left + scroller.scrollLeft;
				// From scroller coordinates to CodeMirror's, which start at the text.
				const offset = view.documentTop - box.top + scroller.scrollTop;
				const textBottom = view.lineBlockAt(view.state.doc.length).bottom;
				const touches =
					right > contentLeft &&
					left < contentLeft + content.width &&
					bottom > offset &&
					top < offset + textBottom;
				this.select(touches ? { top: top - offset, bottom: bottom - offset } : null, end.y < start.y);

				this.frame = this.win.requestAnimationFrame(this.tick);
			};

			private select(span: { top: number; bottom: number } | null, upwards: boolean) {
				const { view } = this;
				let selection = this.before;
				if (span) {
					const { doc } = view.state;
					const { from, to } = marqueeRange(
						doc,
						doc.lineAt(view.lineBlockAtHeight(span.top).from).number,
						doc.lineAt(view.lineBlockAtHeight(span.bottom).to).number
					);
					selection = upwards ? EditorSelection.single(to, from) : EditorSelection.single(from, to);
				}
				if (!selection.eq(view.state.selection)) view.dispatch({ selection, userEvent: "select.pointer" });
			}

			private stop = () => {
				if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
				this.frame = null;
				this.start = null;
				this.rectEl?.remove();
				this.rectEl = null;
				this.view.scrollDOM.classList.remove("ftn-marquee-active");
				this.doc.removeEventListener("mousemove", this.onMove);
				this.doc.removeEventListener("mouseup", this.onUp);
				this.doc.removeEventListener("selectstart", this.preventNative);
			};
		}
	);
