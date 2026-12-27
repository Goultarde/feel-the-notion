/** Which blocks the selection rectangle takes, from the lines it touches. */

import test from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { marqueeRange } from "./.build/marqueeSelection.js";

function taken(text, first, last) {
	const doc = Text.of(text.split("\n"));
	const { from, to } = marqueeRange(doc, first, last);
	return doc.sliceString(from, to);
}

test("plain lines are taken whole", () => {
	assert.equal(taken("one\ntwo\nthree", 1, 2), "one\ntwo");
	assert.equal(taken("one\n\n\ntwo", 2, 3), "\n");
});

test("touching part of a code block or a table takes all of it", () => {
	assert.equal(taken("a\n```js\nx\ny\n```\nb", 1, 3), "a\n```js\nx\ny\n```");
	assert.equal(taken("a\n```js\nx\ny\n```\nb", 4, 6), "```js\nx\ny\n```\nb");
	assert.equal(taken("| a |\n| - |\n| 1 |\n\nb", 3, 5), "| a |\n| - |\n| 1 |\n\nb");
});

test("a list item brings its children, even past the last line touched", () => {
	assert.equal(taken("- a\n\t- b\n\t- c\n- d", 1, 1), "- a\n\t- b\n\t- c");
	assert.equal(taken("- a\n\t- b\n\t- c\n- d", 1, 2), "- a\n\t- b\n\t- c");
	assert.equal(taken("- a\n\t- b\n\t- c\n- d", 2, 2), "\t- b");
});
