/** "Turn into", asserted on the resulting text of whole documents. */

import test from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { blockType, commonType, pageParts, turnInto } from "./.build/turnInto.js";

const docOf = (text) => Text.of(text.split("\n"));
const turn = (text, target) => {
	const doc = docOf(text);
	return turnInto(doc, 1, doc.lines, target);
};

test("one line, every simple target", () => {
	const expected = {
		paragraph: "x", h1: "# x", h2: "## x", h3: "### x", h4: "#### x", h5: "##### x",
		bullet: "- x", numbered: "1. x", todo: "- [ ] x", blockquote: "> x",
		code: "```\nx\n```", math: "$$\nx\n$$", "callout-tip": "> [!tip]\n> x",
	};
	for (const source of ["x", "### x", "* x", "- [x] x", "3. x", "> x", "```js\nx\n```", "> [!note]\n> x"]) {
		for (const [target, text] of Object.entries(expected)) {
			if (blockType(docOf(source), 1) === target) continue;
			assert.equal(turn(source, target), text, `${source} -> ${target}`);
		}
	}
});

test("only one marker goes: a numbered heading keeps its number", () => {
	assert.equal(turn("# 1. Intro", "h2"), "## 1. Intro");
	assert.equal(turn("- # tag", "paragraph"), "# tag");
	assert.equal(turn("#tag", "bullet"), "- #tag");
});

test("nested items stay nested in a list, and come back out of anything else", () => {
	assert.equal(turn("- a\n\t- b\n\t\t- c", "todo"), "- [ ] a\n\t- b\n\t\t- c");
	assert.equal(turn("- a\n\t- b\n\t\t- c", "h2"), "## a\n- b\n\t- c");
	assert.equal(turn("- a\n\t- b", "blockquote"), "> a\n> - b");
	const doc = docOf("- a\n\t- b\n- c");
	assert.equal(turnInto(doc, 2, 2, "todo"), "\t- [ ] b");
	assert.equal(turnInto(doc, 2, 2, "code"), "\t```\n\tb\n\t```");
});

test("quotes, callouts and code: items per line, one heading", () => {
	assert.equal(turn("> a\n> b", "bullet"), "- a\n- b");
	assert.equal(turn("> a\n> b", "h1"), "# a\nb");
	assert.equal(turn("> [!tip] Title\n> body", "paragraph"), "Title\nbody");
	assert.equal(turn("> [!tip]+\n> body", "blockquote"), "> body");
	assert.equal(turn("> a\n>\n> b", "code"), "```\na\n\nb\n```");
	assert.equal(turn("```py\nif x:\n    y\n```", "paragraph"), "if x:\n    y");
	assert.equal(turn("```\n```", "paragraph"), "");
});

test("several blocks: each line its own, or one container for all", () => {
	assert.equal(turn("a\n\n# b\n- c", "numbered"), "1. a\n\n2. b\n3. c");
	assert.equal(turn("a\n\n- b", "code"), "```\na\n\nb\n```");
	assert.equal(turn("a\n- b\nc", "bullet"), "- a\n- b\n- c");
	assert.equal(turn("a\n```js\nx\n```", "code"), "```\na\nx\n```");
});

test("a table is never broken into lines", () => {
	const table = "| a |\n| - |\n| 1 |";
	assert.equal(turn(`x\n\n${table}`, "h1"), `# x\n\n${table}`);
	assert.equal(turn(table, "blockquote"), "> | a |\n> | - |\n> | 1 |");
});

test("code holding a fence of its own gets the other kind of fence", () => {
	assert.equal(turn("> ```\n> x\n> ```", "code"), "~~~\n```\nx\n```\n~~~");
});

test("an empty block takes the marker", () => {
	assert.equal(turn("", "h1"), "# ");
	assert.equal(turn("# ", "bullet"), "- ");
	assert.equal(turn("", "code"), "```\n\n```");
});

test("the current type, for the check mark", () => {
	assert.equal(commonType(docOf("## a"), 1, 1), "h2");
	assert.equal(commonType(docOf("> [!TIP] a\n> b"), 1, 2), "callout-tip");
	assert.equal(commonType(docOf("- a\n\n- b"), 1, 3), "bullet");
	assert.equal(commonType(docOf("- a\nb"), 1, 2), null);
	assert.equal(commonType(docOf(""), 1, 1), null);
});

test("a page takes its title from the first line and keeps the rest", () => {
	assert.deepEqual(pageParts(docOf("- **My** [[page]]: a/b ^id1\n\t- child"), 1, 2), { title: "My page ab", body: "- child" });
	assert.deepEqual(pageParts(docOf("# ???"), 1, 1), { title: "", body: "" });
});

test("a toggle takes the first line as title and nests the rest", () => {
	assert.equal(turn("- a\n\t- b\n\t- c", "callout-toggle"), "> [!toggle]+ a\n> - b\n> - c");
	assert.equal(turn("a\n\n# b", "callout-toggle"), "> [!toggle]+ a\n\n> [!toggle]+ b");
	assert.equal(turn("| a |\n| - |", "callout-toggle"), "> [!toggle]+ \n> | a |\n> | - |");
	assert.equal(turn("", "callout-toggle"), "> [!toggle]+ ");
	assert.equal(turn("> [!toggle]- a\n> - b", "paragraph"), "a\n- b");
});

test("a toggle heading, from a heading and back", () => {
	assert.equal(turn("## a", "callout-toggle-h2"), "> [!toggle-h2]+ a");
	assert.equal(turn("> [!toggle]- a\n> b", "callout-toggle-h1"), "> [!toggle-h1]+ a\n> b");
	assert.equal(turn("> [!toggle-h2]+ a\n> b", "h2"), "## a\nb");
	assert.equal(blockType(docOf("> [!toggle-h3]- a"), 1), "callout-toggle-h3");
});
