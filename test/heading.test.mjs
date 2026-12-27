/**
 * Tests for headings with hidden markers: which lines count, and that the
 * caret and Delete never break a marker nobody can see.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { headingAt, headingsIn, planHeadingJoin, skipHeadingMarker } from "./.build/heading.js";

const docOf = (...lines) => Text.of(lines);
const all = (doc) => headingsIn(doc, Array.from({ length: doc.lines }, (_, i) => i + 1));

test("a heading reports its level, marker and whether it has a title", () => {
	const doc = docOf("# One", "### ", "###### six");
	assert.deepEqual(all(doc).map((h) => [h.level, h.to - h.from, h.isEmpty]), [[1, 2, false], [3, 4, true], [6, 7, false]]);
});

test("things that only look like headings are left alone", () => {
	assert.deepEqual(all(docOf("#tag", "#", "####### seven", "text # no")), []);
	assert.deepEqual(all(docOf("```bash", "# comment", "```")), [], "code");
	assert.equal(all(docOf("---", "# yaml comment", "---", "# Real")).length, 1, "frontmatter");
	assert.equal(all(docOf("---", "# Real")).length, 1, "a rule, not frontmatter");
});

test("a caret in the marker moves to the title", () => {
	const doc = docOf("a", "## Title");
	for (const pos of [2, 3, 4]) assert.equal(skipHeadingMarker(doc, pos), 5);
	assert.equal(skipHeadingMarker(doc, 5), null);
	assert.equal(skipHeadingMarker(doc, 1), null);
});

test("Delete above a heading takes the marker with the line break", () => {
	const doc = docOf("text", "## Title", "", "# Next");
	const plan = planHeadingJoin(doc, 4);
	assert.equal(doc.replace(plan.change.from, plan.change.to, Text.empty).line(1).text, "textTitle");
	assert.equal(planHeadingJoin(doc, 2), null, "mid-line");
	assert.equal(planHeadingJoin(doc, doc.length), null, "end of the note");
});

test("Delete on an empty line above a heading keeps the heading", () => {
	const doc = docOf("a", "", "# Next");
	const plan = planHeadingJoin(doc, 2);
	const after = doc.replace(plan.change.from, plan.change.to, Text.empty);
	assert.equal(after.toString(), "a\n# Next");
	assert.equal(plan.anchor, headingAt(after, 2).to);
});
