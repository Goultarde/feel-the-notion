import { Text } from "@codemirror/state";
import type { MarkerEdit } from "./codeBlock";
import { findFencedLines } from "./codeFence";

/**
 * The rules behind headings that never show their # markers.
 *
 * As with code blocks, a marker nobody can see must not be reachable by the
 * caret or joined to other text, so those rules sit beside the lookup.
 *
 * Pure. See test/heading.test.mjs.
 */

const HEADING = /^(#{1,6})[ \t]+/;

export interface Heading {
	level: number;
	/** The marker, trailing space included. */
	from: number;
	to: number;
	isEmpty: boolean;
}

/** The heading on a line, or null. Reads the line alone, so code can look like one. */
function readHeading(doc: Text, lineNo: number): Heading | null {
	const line = doc.line(lineNo);
	const match = HEADING.exec(line.text);
	if (!match) return null;
	const to = line.from + match[0].length;
	return { level: match[1].length, from: line.from, to, isEmpty: to === line.to };
}

/** Last line of the frontmatter, or 0. */
function frontmatterEnd(doc: Text): number {
	if (doc.line(1).text.trimEnd() !== "---") return 0;
	for (let n = 2; n <= doc.lines; n++) {
		if (doc.line(n).text.trimEnd() === "---") return n;
	}
	return 0;
}

/** Headings among `lines`, skipping code and frontmatter, where # is a comment. */
export function headingsIn(doc: Text, lines: Iterable<number>): Heading[] {
	const found: Heading[] = [];
	let fenced: Set<number> | null = null;
	let frontmatter = 0;
	for (const n of lines) {
		const heading = readHeading(doc, n);
		if (!heading) continue;
		// Scanned only once a candidate turns up, as this runs on every keystroke.
		if (!fenced) {
			fenced = findFencedLines(doc);
			frontmatter = frontmatterEnd(doc);
		}
		if (n > frontmatter && !fenced.has(n)) found.push(heading);
	}
	return found;
}

export function headingAt(doc: Text, lineNo: number): Heading | null {
	return headingsIn(doc, [lineNo])[0] ?? null;
}

/** Where a caret inside a hidden marker belongs: at the start of the title. */
export function skipHeadingMarker(doc: Text, pos: number): number | null {
	const heading = headingAt(doc, doc.lineAt(pos).number);
	return heading && pos < heading.to ? heading.to : null;
}

/** Delete at the end of a line above a heading: the marker goes with the line break. */
export function planHeadingJoin(doc: Text, pos: number): MarkerEdit | null {
	const line = doc.lineAt(pos);
	if (pos !== line.to || line.number === doc.lines) return null;
	const next = headingAt(doc, line.number + 1);
	if (!next) return null;
	// From an empty line there is nothing to merge: the heading just moves up.
	if (line.length === 0) return { change: { from: pos, to: next.from }, anchor: pos + next.to - next.from };
	return { change: { from: pos, to: next.to }, anchor: pos };
}
