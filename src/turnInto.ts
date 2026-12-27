import { Text } from "@codemirror/state";
import { codeFenceContent, findFenceSpans } from "./codeFence";
import { indentString, isBlank, resolveClickRange } from "./dragRange";

/**
 * "Turn into": rewriting whole blocks as another type.
 *
 * A block is first reduced to what it says, its own marker removed, then
 * written again as the target. Only its first line carries a marker: nested
 * items stay what they are, as in Notion.
 *
 * Pure. See test/turnInto.test.mjs.
 */

/** Exactly one marker, so the "1." of "# 1. Intro" stays: it is text. */
const MARKER = /^(?:#{1,6}|[-*+] \[.\]|[-*+]|\d+[.)])(?:[ \t]+|$)/;
const CALLOUT = /^\s*>\s*\[!([^\]|]+)[^\]]*\][+-]?[ \t]*/;

/** Notion's toggle list: a callout that folds, which styles.css draws without its box. */
export function toggleHeader(type: string): string {
	return `> [!${type}]+ `;
}

/** A callout type drawn as a toggle: "toggle", or "toggle-h1" to "toggle-h4" for toggle headings. */
export function isToggle(type: string | null): boolean {
	return type !== null && /^toggle(-h[1-4])?$/.test(type);
}

const PREFIX: Record<string, string> = {
	paragraph: "",
	h1: "# ",
	h2: "## ",
	h3: "### ",
	h4: "#### ",
	h5: "##### ",
	bullet: "- ",
	todo: "- [ ] ",
};

const LISTS = ["bullet", "numbered", "todo"];

interface Block {
	type: string;
	/** The block's lines, marker and outer indent removed. */
	lines: string[];
	indent: string;
	/** Lines that carry a marker of their own, as opposed to nested ones. */
	isFlat: boolean;
}

/** Same ids as the menu rows, "callout-<type>" and "table" included. */
export function blockType(doc: Text, lineNo: number): string {
	if (findFenceSpans(doc).has(lineNo)) return "code";
	const text = doc.line(lineNo).text.trim();
	if (text.startsWith("|")) return "table";
	if (text.startsWith(">")) {
		const callout = CALLOUT.exec(doc.line(resolveClickRange(doc, lineNo, "paragraph").firstLine).text);
		return callout ? `callout-${callout[1].trim().toLowerCase()}` : "blockquote";
	}
	const heading = /^(#{1,6})(?:\s|$)/.exec(text);
	if (heading) return `h${heading[1].length}`;
	if (/^[-*+] \[.\](?:\s|$)/.test(text)) return "todo";
	if (/^[-*+](?:\s|$)/.test(text)) return "bullet";
	if (/^\d+[.)](?:\s|$)/.test(text)) return "numbered";
	return "paragraph";
}

/** The type shared by every block between two lines, or null when they differ. */
export function commonType(doc: Text, firstLine: number, lastLine: number): string | null {
	const types = new Set(readBlocks(doc, firstLine, lastLine).map((block) => block?.type).filter(Boolean));
	return types.size === 1 ? ([...types][0] as string) : null;
}

/** The blocks between two lines. Null stands for a blank line. */
function readBlocks(doc: Text, firstLine: number, lastLine: number): (Block | null)[] {
	const blocks: (Block | null)[] = [];
	for (let n = firstLine; n <= lastLine; n++) {
		const range = resolveClickRange(doc, n, "paragraph");
		const first = n;
		n = Math.max(n, Math.min(range.lastLine, lastLine));
		if (isBlank(doc.line(first).text) && !range.isFence) {
			blocks.push(null);
			continue;
		}
		const type = blockType(doc, first);
		const indent = indentString(doc.line(first).text);
		blocks.push({ type, indent, ...content(doc, first, n, type, indent) });
	}
	return blocks;
}

function content(doc: Text, first: number, last: number, type: string, indent: string) {
	const dedent = (text: string) => (text.startsWith(indent) ? text.slice(indent.length) : text.trimStart());

	if (type === "code") {
		const code = codeFenceContent(doc, first);
		const text = code ? doc.sliceString(code.from, code.to) : "";
		return { lines: text.split("\n").map(dedent), isFlat: true };
	}

	const lines: string[] = [];
	for (let n = first; n <= last; n++) lines.push(dedent(doc.line(n).text));

	if (type === "table") return { lines, isFlat: true };
	if (type === "blockquote" || type.startsWith("callout-")) {
		if (type !== "blockquote") {
			lines[0] = lines[0].replace(CALLOUT, "> ");
			if (isBlank(lines[0].slice(1)) && lines.length > 1) lines.shift();
		}
		return { lines: lines.map((line) => line.replace(/^\s*> ?/, "")), isFlat: true };
	}
	lines[0] = lines[0].replace(MARKER, "");
	return { lines, isFlat: false };
}

/** Lines nested under a block that no longer nests anything come back to its level. */
function unnest(lines: string[]): string[] {
	const [head, ...rest] = lines;
	const indents = rest.filter((line) => !isBlank(line)).map((line) => indentString(line).length);
	const common = indents.length > 0 ? Math.min(...indents) : 0;
	return [head, ...rest.map((line) => line.slice(common))];
}

function asText(block: Block | null): string[] {
	if (!block) return [""];
	return block.isFlat ? block.lines : unnest(block.lines);
}

/** The text that replaces lines `firstLine` to `lastLine` to make them `target`. */
export function turnInto(doc: Text, firstLine: number, lastLine: number, target: string): string {
	const blocks = readBlocks(doc, firstLine, lastLine);

	// Each block is a toggle of its own. A blank line keeps two from merging.
	const callout = target.startsWith("callout-") ? target.slice("callout-".length) : null;
	if (callout && isToggle(callout)) {
		return blocks
			.filter((block): block is Block => block !== null)
			.map((block) => {
				// A table has no line that could be the title.
				const lines = block.type === "table" ? ["", ...block.lines] : asText(block);
				return wrap(lines, target).map((line) => block.indent + line).join("\n");
			})
			.join("\n\n") || toggleHeader(callout);
	}

	// One container around everything that was selected.
	if (["code", "math", "blockquote"].includes(target) || target.startsWith("callout-")) {
		const indent = blocks.find((block) => block)?.indent ?? "";
		return wrap(blocks.flatMap(asText), target)
			.map((line) => (line === "" ? line : indent + line))
			.join("\n");
	}

	let number = 0;
	const isList = LISTS.includes(target);
	return blocks
		.flatMap((block) => {
			// A blank line stays one, unless it is all there is.
			if (!block) return blocks.length === 1 ? [prefixFor(target, 1)] : [""];
			// A table has no text to put a marker on.
			if (block.type === target || block.type === "table") {
				number++;
				return original(block);
			}

			const lines = isList || block.isFlat ? block.lines : unnest(block.lines);
			// Each line of a quote or of code becomes an item, but only the
			// first can be the heading.
			const marksEveryLine = block.isFlat && isList;
			return lines.map((line, i) => {
				if (i > 0 && (!marksEveryLine || isBlank(line))) return line === "" ? line : block.indent + line;
				const inner = indentString(line);
				return block.indent + inner + prefixFor(target, ++number) + line.slice(inner.length);
			});
		})
		.join("\n");

	function original(block: Block): string[] {
		const marker = block.type === "table" ? "" : prefixFor(target, number);
		return block.lines.map((line, i) => block.indent + (i === 0 ? marker : "") + line);
	}
}

function prefixFor(target: string, number: number): string {
	return target === "numbered" ? `${number}. ` : (PREFIX[target] ?? "");
}

function wrap(lines: string[], target: string): string[] {
	if (target === "math") return ["$$", ...lines, "$$"];
	if (target === "code") {
		// Code that itself holds a ``` line would close the block early.
		const fence = lines.some((line) => /^\s*```/.test(line)) ? "~~~" : "```";
		return [fence, ...lines, fence];
	}
	const type = target.slice("callout-".length);
	if (target !== "blockquote" && isToggle(type)) {
		const [title, ...rest] = lines;
		return [toggleHeader(type) + title, ...rest.map((line) => (line === "" ? ">" : `> ${line}`))];
	}
	const quoted = lines.map((line) => (line === "" ? ">" : `> ${line}`));
	return target === "blockquote" ? quoted : [`> [!${type}]`, ...quoted];
}

/** What a block becomes as a page: its first line is the title, the rest the note. */
export function pageParts(doc: Text, firstLine: number, lastLine: number): { title: string; body: string } {
	const [head, ...rest] = readBlocks(doc, firstLine, lastLine).flatMap(asText);
	const title = head
		.replace(/\s\^[A-Za-z0-9-]+$/, "")
		.replace(/<[^>]*>/g, "")
		// Not allowed in a file name, or in the link to it.
		.replace(/[\\/:*?"<>|#^[\]`]/g, "")
		.replace(/\s+/g, " ")
		.replace(/^[.\s]+/, "")
		.trim()
		.slice(0, 100)
		.trim();
	return { title, body: rest.join("\n") };
}
