import { Text } from "@codemirror/state";
import { findFenceSpans, FenceSpan } from "./codeFence";

/**
 * The rules behind code blocks that never show their ``` markers.
 *
 * Hiding a marker while the caret can still reach it is how a block gets broken
 * without anyone seeing it happen, so the caret and key rules live here next to
 * the lookup that decides what may be hidden at all.
 *
 * Pure. See test/codeBlock.test.mjs.
 */

/** Indent, marker, language, then whatever else the info string carries. */
const OPEN = /^(\s*)(`{3,}|~{3,})([ \t]*)([^\s`]*)[^`]*$/;
const CLOSE = /^\s*(`{3,}|~{3,})\s*$/;

export interface CodeBlock extends FenceSpan {
	/** Language as written, "" when there is none. */
	lang: string;
	langFrom: number;
	langTo: number;
}

/**
 * The block spanning `span`, or null when its markers must stay visible: it is
 * unclosed, has no line of code for the caret to go to, or is not a fence at
 * all (```inline``` at the start of a line looks like one to findFenceSpans).
 */
function readBlock(doc: Text, span: FenceSpan): CodeBlock | null {
	if (span.lastLine - span.firstLine < 2) return null;
	const first = doc.line(span.firstLine);
	const open = OPEN.exec(first.text);
	const close = CLOSE.exec(doc.line(span.lastLine).text);
	if (!open || !close || !close[1].startsWith(open[2])) return null;

	const langFrom = first.from + open[1].length + open[2].length + open[3].length;
	return { ...span, lang: open[4], langFrom, langTo: langFrom + open[4].length };
}

/** Every block whose markers can be hidden, in document order. */
export function findCodeBlocks(doc: Text): CodeBlock[] {
	return [...new Set(findFenceSpans(doc).values())]
		.map((span) => readBlock(doc, span))
		.filter((block): block is CodeBlock => block !== null);
}

export function codeBlockAt(doc: Text, lineNo: number): CodeBlock | null {
	const span = findFenceSpans(doc).get(lineNo);
	return span ? readBlock(doc, span) : null;
}

export function codeText(doc: Text, block: CodeBlock): string {
	return doc.sliceString(doc.line(block.firstLine + 1).from, doc.line(block.lastLine - 1).to);
}

/**
 * Where a caret landing on a hidden marker goes instead: on past it in the
 * direction it was moving, or into the code for a click.
 *
 * Returns null to leave it there. That includes a marker on the note's first or
 * last line, the only place left to stand outside such a block; the marker is
 * shown while the caret is on it.
 */
export function skipMarker(doc: Text, from: number, to: number, isPointer: boolean): number | null {
	const line = doc.lineAt(to);
	const block = codeBlockAt(doc, line.number);
	if (!block || (line.number !== block.firstLine && line.number !== block.lastLine)) return null;

	const down = isPointer ? line.number === block.firstLine : to > from;
	const target = line.number + (down ? 1 : -1);
	if (target < 1 || target > doc.lines) return null;

	const next = doc.line(target);
	// One step sideways off a line's end continues at the next line's near edge.
	if (!isPointer && Math.abs(to - from) === 1) return down ? next.from : next.to;
	const previous = doc.lineAt(from);
	const column = isPointer ? to - line.from : from - previous.from;
	return Math.min(next.from + column, next.to);
}

export interface MarkerEdit {
	change?: { from: number; to: number; insert?: string };
	anchor: number;
}

/**
 * Backspace or Delete next to a hidden marker, where joining the two lines
 * would break the block. Returns null when no marker is involved.
 */
export function planMarkerDelete(doc: Text, pos: number, forward: boolean): MarkerEdit | null {
	const line = doc.lineAt(pos);
	if (pos !== (forward ? line.to : line.from)) return null;
	const markerLine = line.number + (forward ? 1 : -1);
	if (markerLine < 1 || markerLine > doc.lines) return null;
	const block = codeBlockAt(doc, markerLine);
	if (!block) return null;
	const inside = line.number > block.firstLine && line.number < block.lastLine;

	if (inside) {
		if (markerLine !== block.firstLine && markerLine !== block.lastLine) return null;
		// Backspace in an empty block removes it. Anywhere else, nothing to join.
		const isEmpty = line.length === 0 && block.lastLine - block.firstLine === 2;
		if (forward || !isEmpty) return { anchor: pos };
		const from = doc.line(block.firstLine).from;
		return { change: { from, to: doc.line(block.lastLine).to }, anchor: from };
	}

	// Outside, touching the block: step into it, taking an empty line along.
	const target = forward ? doc.line(block.firstLine + 1).from : doc.line(block.lastLine - 1).to;
	if (line.length > 0) return { anchor: target };
	return forward
		? { change: { from: line.from, to: line.to + 1 }, anchor: target - 1 }
		: { change: { from: line.from - 1, to: line.to }, anchor: target };
}

export interface CodeLanguage {
	/** Written after the opening marker. */
	id: string;
	label: string;
	aliases?: string[];
}

/** Ids both Live Preview (CodeMirror) and reading view (Prism) highlight where possible. */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
	{ id: "", label: "Plain text", aliases: ["text", "txt", "plaintext"] },
	{ id: "asm", label: "Assembly", aliases: ["nasm"] },
	{ id: "bash", label: "Bash", aliases: ["zsh"] },
	{ id: "bat", label: "Batch", aliases: ["batch", "cmd"] },
	{ id: "c", label: "C", aliases: ["h"] },
	{ id: "csharp", label: "C#", aliases: ["cs", "c#", "dotnet"] },
	{ id: "cpp", label: "C++", aliases: ["c++", "hpp"] },
	{ id: "clojure", label: "Clojure", aliases: ["clj"] },
	{ id: "css", label: "CSS" },
	{ id: "dart", label: "Dart" },
	{ id: "diff", label: "Diff", aliases: ["patch"] },
	{ id: "dockerfile", label: "Docker", aliases: ["docker"] },
	{ id: "elixir", label: "Elixir" },
	{ id: "erlang", label: "Erlang" },
	{ id: "fsharp", label: "F#", aliases: ["fs", "f#"] },
	{ id: "go", label: "Go", aliases: ["golang"] },
	{ id: "graphql", label: "GraphQL" },
	{ id: "groovy", label: "Groovy" },
	{ id: "haskell", label: "Haskell", aliases: ["hs"] },
	{ id: "html", label: "HTML" },
	{ id: "http", label: "HTTP" },
	{ id: "ini", label: "INI" },
	{ id: "java", label: "Java" },
	{ id: "javascript", label: "JavaScript", aliases: ["js", "jsx"] },
	{ id: "json", label: "JSON" },
	{ id: "julia", label: "Julia" },
	{ id: "kotlin", label: "Kotlin", aliases: ["kt"] },
	{ id: "latex", label: "LaTeX", aliases: ["tex"] },
	{ id: "lua", label: "Lua" },
	{ id: "makefile", label: "Makefile", aliases: ["make"] },
	{ id: "markdown", label: "Markdown", aliases: ["md"] },
	{ id: "matlab", label: "MATLAB" },
	{ id: "mermaid", label: "Mermaid" },
	{ id: "nginx", label: "Nginx" },
	{ id: "objectivec", label: "Objective-C", aliases: ["objc"] },
	{ id: "pascal", label: "Pascal", aliases: ["delphi"] },
	{ id: "perl", label: "Perl", aliases: ["pl"] },
	{ id: "php", label: "PHP" },
	{ id: "powershell", label: "PowerShell", aliases: ["ps1", "pwsh", "ps"] },
	{ id: "python", label: "Python", aliases: ["py", "python3"] },
	{ id: "r", label: "R" },
	{ id: "ruby", label: "Ruby", aliases: ["rb"] },
	{ id: "rust", label: "Rust", aliases: ["rs"] },
	{ id: "scala", label: "Scala" },
	{ id: "scss", label: "SCSS", aliases: ["sass"] },
	{ id: "shell", label: "Shell", aliases: ["sh", "console"] },
	{ id: "sql", label: "SQL", aliases: ["mysql", "tsql", "mssql"] },
	{ id: "swift", label: "Swift" },
	{ id: "toml", label: "TOML" },
	{ id: "typescript", label: "TypeScript", aliases: ["ts", "tsx"] },
	{ id: "vb", label: "Visual Basic", aliases: ["vba", "vbnet", "vbs", "vbscript"] },
	{ id: "xml", label: "XML", aliases: ["svg"] },
	{ id: "yaml", label: "YAML", aliases: ["yml"] },
];

export function findLanguage(lang: string): CodeLanguage | undefined {
	const key = lang.toLowerCase();
	return CODE_LANGUAGES.find((l) => l.id === key || l.aliases?.includes(key));
}

/** Rows for a search: name and alias matches, then the query itself so any language can be used. */
export function matchLanguages(query: string): CodeLanguage[] {
	const q = query.trim().toLowerCase();
	if (!q) return [...CODE_LANGUAGES];
	const names = (l: CodeLanguage) => [l.label.toLowerCase(), l.id, ...(l.aliases ?? [])];
	const starts = CODE_LANGUAGES.filter((l) => names(l).some((n) => n.startsWith(q)));
	const contains = CODE_LANGUAGES.filter((l) => !starts.includes(l) && names(l).some((n) => n.includes(q)));
	const exact = starts.filter((l) => names(l).includes(q));
	const rows = [...exact, ...starts.filter((l) => !exact.includes(l)), ...contains];
	if (!exact.length && /^[^\s`]+$/.test(q)) rows.push({ id: q, label: q });
	return rows;
}
