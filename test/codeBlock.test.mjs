/**
 * Tests for code blocks with hidden markers.
 *
 * What is being protected: a marker nobody can see must not be reachable by the
 * caret, nor joined to another line by Backspace or Delete.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import {
	CODE_LANGUAGES,
	codeBlockAt,
	codeText,
	findCodeBlocks,
	findLanguage,
	matchLanguages,
	planMarkerDelete,
	skipMarker,
} from "./.build/codeBlock.js";

const docOf = (...lines) => Text.of(lines);
const DOC = docOf("before", "```bash", "echo one", "ls", "```", "after");
const at = (line, column = 0, doc = DOC) => doc.line(line).from + column;
const apply = (doc, { change }) => (change ? doc.replace(change.from, change.to, Text.empty) : doc).toString();

test("a block reports its language and code", () => {
	const [block] = findCodeBlocks(DOC);
	assert.equal(block.lang, "bash");
	assert.equal(DOC.sliceString(block.langFrom, block.langTo), "bash");
	assert.equal(codeText(DOC, block), "echo one\nls");
});

test("the rest of the info string is not part of the language", () => {
	const doc = docOf('  ~~~ js title="a"', "x", "  ~~~");
	const block = codeBlockAt(doc, 1);
	assert.equal(doc.sliceString(block.langFrom, block.langTo), "js");
});

test("markers stay visible when hiding them would be unsafe", () => {
	assert.deepEqual(findCodeBlocks(docOf("```js", "x")), [], "unclosed");
	assert.deepEqual(findCodeBlocks(docOf("```js", "```")), [], "no line of code");
	assert.deepEqual(findCodeBlocks(docOf("```a``` b", "x", "```c``` d")), [], "inline code");
	assert.deepEqual(findCodeBlocks(docOf("````md", "x", "```", "y", "````")), [], "shorter inner fence");
});

test("the caret steps over markers in both directions, keeping its column", () => {
	assert.equal(skipMarker(DOC, at(1, 3), at(2, 3), false), at(3, 3));
	assert.equal(skipMarker(DOC, at(4, 1), at(5, 1), false), at(6, 1));
	assert.equal(skipMarker(DOC, at(6, 5), at(5, 3), false), at(4, 2), "clamped to a shorter line");
	assert.equal(skipMarker(DOC, at(3, 2), at(2, 2), false), at(1, 2));
	assert.equal(skipMarker(DOC, at(1), at(3), false), null, "not a marker");
});

test("a sideways step lands on the near edge", () => {
	assert.equal(skipMarker(DOC, at(4, 2), at(5), false), at(6));
	assert.equal(skipMarker(DOC, at(3), at(2, 7), false), at(1, 6));
});

test("a click on a marker goes into the code", () => {
	assert.equal(skipMarker(DOC, at(6), at(2, 2), true), at(3, 2));
	assert.equal(skipMarker(DOC, at(1), at(5), true), at(4));
});

test("a marker at the edge of the note can still be reached", () => {
	const doc = docOf("```", "x", "```");
	assert.equal(skipMarker(doc, at(2, 0, doc), at(1, 0, doc), false), null);
	assert.equal(skipMarker(doc, at(2, 0, doc), at(3, 0, doc), false), null);
});

test("Backspace and Delete never join a line to a marker", () => {
	for (const [pos, forward] of [[at(3), false], [at(4, 2), true], [at(6), false], [at(1, 6), true]]) {
		const plan = planMarkerDelete(DOC, pos, forward);
		assert.equal(plan.change, undefined);
		const line = DOC.lineAt(plan.anchor).number;
		assert.ok(line === 3 || line === 4, "caret in the code");
	}
	assert.equal(planMarkerDelete(DOC, at(4), false), null, "joining two lines of code is ordinary");
	assert.equal(planMarkerDelete(DOC, at(3, 2), false), null, "mid-line is ordinary");
});

test("an empty line beside a block is removed whole", () => {
	const doc = docOf("a", "", "```", "x", "```", "", "b");
	const after = planMarkerDelete(doc, at(6, 0, doc), false);
	assert.equal(apply(doc, after), "a\n\n```\nx\n```\nb");
	assert.equal(after.anchor, at(4, 1, doc));
	const before = planMarkerDelete(doc, at(2, 0, doc), true);
	assert.equal(apply(doc, before), "a\n```\nx\n```\n\nb");
	assert.equal(before.anchor, at(4, 0, doc) - 1);
});

test("Backspace in an empty block removes the block", () => {
	const doc = docOf("a", "```js", "", "```", "b");
	assert.equal(apply(doc, planMarkerDelete(doc, at(3, 0, doc), false)), "a\n\nb");
	assert.equal(planMarkerDelete(doc, at(3, 0, doc), true).change, undefined, "Delete does not");
});

test("languages are found by name or alias, and unknown ones can be typed", () => {
	assert.equal(findLanguage("VBA").label, "Visual Basic");
	assert.equal(findLanguage("nope"), undefined);
	assert.equal(matchLanguages("").length, CODE_LANGUAGES.length);
	assert.equal(matchLanguages("c")[0].id, "c", "exact match first");
	assert.equal(matchLanguages("power")[0].id, "powershell");
	assert.deepEqual(matchLanguages("dataview"), [{ id: "dataview", label: "dataview" }]);
	assert.deepEqual(matchLanguages("a`b"), []);
});

test("no two languages share a name", () => {
	const names = CODE_LANGUAGES.flatMap((l) => [l.id, ...(l.aliases ?? [])]);
	assert.equal(new Set(names).size, names.length);
});
