import { Text } from "@codemirror/state";
import type { MarkerEdit } from "./codeBlock";
import { findFencedLines } from "./codeFence";
import { markedRun } from "./dragRange";
import { findMarkerRanges } from "./markerRanges";
import { isToggle, turnInto } from "./turnInto";

/**
 * The rules behind quotes and callouts that keep their look while edited.
 *
 * As with headings and code blocks, a marker nobody can see must not be
 * reachable by the caret or joined to other text.
 *
 * Pure. See test/quote.test.mjs.
 */

const QUOTE = /^\s*> ?/;
const HEADER = /^(\s*> ?\[!([^\]|]+)[^\]]*\])([+-]?)[ \t]?/;
/** Tasks keep their marker: there is no checkbox to show in its place. */
const BULLET = /^([ \t]*)[-*+] (?!\[.\])/;

export interface QuoteBlock {
	firstLine: number;
	lastLine: number;
	/** The callout's type, or null for a plain quote. */
	callout: string | null;
	/** The callout's sign: "-" opens the note folded, "+" unfolded, "" cannot fold. */
	fold: string;
}

export interface QuoteLine {
	/** Where the text starts, past everything hidden. */
	start: number;
	/** Where the bullet starts, when the line is a list item of a callout. */
	bullet: number | null;
	/** Nesting of that bullet. */
	indent: string;
	isHeader: boolean;
}

export function quoteAt(doc: Text, lineNo: number): QuoteBlock | null {
	// Cheap test first: the scan for code runs only on a candidate.
	if (!QUOTE.test(doc.line(lineNo).text) || findFencedLines(doc).has(lineNo)) return null;
	const { firstLine, lastLine } = markedRun(doc, lineNo);
	const header = HEADER.exec(doc.line(firstLine).text);
	return { firstLine, lastLine, callout: header ? header[2].trim().toLowerCase() : null, fold: header?.[3] ?? "" };
}

/** Whether it can be folded. A toggle always can, its sign lost or not. */
export function isFoldable(block: QuoteBlock): boolean {
	return block.fold !== "" || isToggle(block.callout);
}

/** Folds or unfolds a callout by changing its sign, so that the note remembers it. */
export function planFold(doc: Text, block: QuoteBlock): { from: number; to: number; insert: string } | null {
	const { from, text } = doc.line(block.firstLine);
	const header = HEADER.exec(text);
	if (!header || !isFoldable(block)) return null;
	const at = from + header[1].length;
	return { from: at, to: at + header[3].length, insert: block.fold === "-" ? "+" : "-" };
}

export function readQuoteLine(doc: Text, block: QuoteBlock, lineNo: number): QuoteLine {
	const { from, text } = doc.line(lineNo);
	const isHeader = block.callout !== null && lineNo === block.firstLine;
	const marker = (isHeader ? HEADER : QUOTE).exec(text)?.[0].length ?? 0;
	const bullet = block.callout !== null && !isHeader ? BULLET.exec(text.slice(marker)) : null;
	return {
		start: from + marker + (bullet?.[0].length ?? 0),
		bullet: bullet ? from + marker + bullet[1].length : null,
		indent: bullet?.[1] ?? "",
		isHeader,
	};
}

/** Where a caret inside a hidden marker belongs: at the start of the text. */
export function skipQuoteMarker(doc: Text, pos: number): number | null {
	const { number } = doc.lineAt(pos);
	const block = quoteAt(doc, number);
	if (!block) return null;
	const { start } = readQuoteLine(doc, block, number);
	return pos < start ? start : null;
}

/** Backspace at the start of a line: drops the bullet, joins the line above, or unquotes the block. */
export function planQuoteBackspace(doc: Text, pos: number): MarkerEdit | null {
	const line = doc.lineAt(pos);
	const block = quoteAt(doc, line.number);
	if (!block) return null;
	const { start, bullet } = readQuoteLine(doc, block, line.number);
	if (pos !== start) return null;
	if (bullet !== null) return { change: { from: bullet, to: start }, anchor: bullet };
	if (line.number > block.firstLine) return { change: { from: line.from - 1, to: start }, anchor: line.from - 1 };

	const from = line.from;
	const insert = turnInto(doc, block.firstLine, block.lastLine, "paragraph");
	return { change: { from, to: doc.line(block.lastLine).to, insert }, anchor: from };
}

/** Delete at the end of a line above a quoted one: the marker goes with the line break. */
export function planQuoteJoin(doc: Text, pos: number): MarkerEdit | null {
	const line = doc.lineAt(pos);
	// From an empty line there is nothing to merge: the quote just moves up.
	if (pos !== line.to || line.number === doc.lines || line.length === 0) return null;
	const block = quoteAt(doc, line.number + 1);
	return block && { change: { from: pos, to: readQuoteLine(doc, block, line.number + 1).start }, anchor: pos };
}

/**
 * The position after `count` visible characters of a callout, spaces aside.
 *
 * This is how a click on a rendered callout finds its place in the source: the
 * two are laid out differently, but say the same thing in the same order.
 * `atWordStart` tells the start of a word from the end of the one before.
 *
 * shortcut: text whose source differs from what it shows (an aliased link)
 * shifts the caret by the difference, until someone needs it exact.
 */
export function positionAfter(doc: Text, block: QuoteBlock, count: number, atWordStart: boolean): number {
	let left = count;
	let last = readQuoteLine(doc, block, block.firstLine).start;
	for (let n = block.firstLine; n <= block.lastLine; n++) {
		const line = doc.line(n);
		const { start } = readQuoteLine(doc, block, n);
		const text = line.text.slice(start - line.from);
		const ordered = /^\s*\d+[.)] /.exec(text)?.[0].length ?? 0;
		const hidden = findMarkerRanges(text, start);
		for (let pos = start + ordered; pos < line.to; pos++) {
			if (/\s/.test(line.text[pos - line.from]) || hidden.some((r) => pos >= r.from && pos < r.to)) continue;
			if (left === 0) return pos;
			left--;
			last = pos + 1;
			if (left === 0 && !atWordStart) return last;
		}
	}
	return last;
}
