/** Quotes and callouts with hidden markers: where the caret goes, what the keys do. */

import test from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { applyChanges } from "./.build/planMove.js";
import { planFold, planQuoteBackspace, planQuoteJoin, positionAfter, quoteAt, skipQuoteMarker } from "./.build/quote.js";

/** "|" is the caret. */
function at(text) {
	const pos = text.indexOf("|");
	return { doc: Text.of(text.replace("|", "").split("\n")), pos };
}

function edit(plan, text) {
	const { doc, pos } = at(text);
	const result = plan(doc, pos);
	if (!result) return null;
	const out = applyChanges(doc.toString(), [result.change]);
	return out.slice(0, result.anchor) + "|" + out.slice(result.anchor);
}

test("a quote is found from any of its lines, but not in code", () => {
	const doc = Text.of("a\n> [!TIP]- t\n> b\n\n> c\n```\n> d\n```".split("\n"));
	assert.deepEqual(quoteAt(doc, 3), { firstLine: 2, lastLine: 3, callout: "tip", fold: "-" });
	assert.equal(quoteAt(doc, 5).callout, null);
	assert.equal(quoteAt(doc, 1), null);
	assert.equal(quoteAt(doc, 7), null);
});

test("the caret never rests in a hidden marker", () => {
	const skip = (text) => {
		const { doc, pos } = at(text);
		return skipQuoteMarker(doc, pos);
	};
	assert.equal(skip("|> a"), 2);
	assert.equal(skip("> |a"), null);
	assert.equal(skip("|> [!note] a"), 10);
	assert.equal(skip("> [!note] a\n>| - b"), 16);
	assert.equal(skip("> a\n>| - b"), 6, "a plain quote shows its dash");
	assert.equal(skip("> [!note]|"), null);
	assert.equal(skip("|a"), null);
});

test("Backspace: bullet, then the line above, then the whole block", () => {
	assert.equal(edit(planQuoteBackspace, "> [!note] a\n> - |b"), "> [!note] a\n> |b");
	assert.equal(edit(planQuoteBackspace, "> [!note] a\n> |b"), "> [!note] a|b");
	assert.equal(edit(planQuoteBackspace, "> [!note] |a\n> - b\n\nc"), "|a\n- b\n\nc");
	assert.equal(edit(planQuoteBackspace, "> |a\n> b"), "|a\nb");
	assert.equal(edit(planQuoteBackspace, "> a|"), null);
});

test("Delete at the end of a line takes the next marker with it", () => {
	assert.equal(edit(planQuoteJoin, "> a|\n> b"), "> a|b");
	assert.equal(edit(planQuoteJoin, "a|\n> b"), "a|b");
	assert.equal(edit(planQuoteJoin, "|\n> b"), null);
	assert.equal(edit(planQuoteJoin, "> a|\nb"), null);
});

test("a click is placed by the characters shown before it", () => {
	const doc = Text.of("> [!note] Hors cours\n> - `UB(x)` renvoie\n> - VBA **limite** une\n> 1. fin".split("\n"));
	const block = quoteAt(doc, 1);
	const after = (text) => {
		const pos = positionAfter(doc, block, text.replace(/\s/g, "").length, /(^|\s)$/.test(text));
		return doc.sliceString(doc.lineAt(pos).from, pos);
	};
	assert.equal(after(""), "> [!note] ");
	assert.equal(after("Hors"), "> [!note] Hors");
	assert.equal(after("Hors "), "> [!note] Hors ");
	assert.equal(after("Hors cours "), "> - `");
	assert.equal(after("Hors cours UB"), "> - `UB");
	assert.equal(after("Hors cours UB(x) renvoie VBA lim"), "> - VBA **lim");
	assert.equal(after("Hors cours UB(x) renvoie VBA limite une f"), "> 1. f");
	assert.equal(after("x".repeat(500)), "> 1. fin");
});

test("the arrow swaps the sign, and only where a callout can fold", () => {
	const fold = (text) => {
		const doc = Text.of(text.split("\n"));
		const change = planFold(doc, quoteAt(doc, 1));
		return change && applyChanges(text, [change]);
	};
	assert.equal(fold("> [!note]- T\n> b"), "> [!note]+ T\n> b");
	assert.equal(fold("> [!note]+ T"), "> [!note]- T");
	assert.equal(fold("> [!toggle] T"), "> [!toggle]- T");
	assert.equal(fold("> [!note] T"), null);
	assert.equal(fold("> plain"), null);
});
