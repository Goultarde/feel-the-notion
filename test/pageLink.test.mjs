/** Which lines are a page block: a link to a note and nothing else. */

import test from "node:test";
import assert from "node:assert/strict";
import { pageLinkIn } from "./.build/pageLink.js";

test("a link alone on its line, in both link styles", () => {
	assert.deepEqual(pageLinkIn("[[Ma page]]"), { at: 0, target: "Ma page" });
	assert.deepEqual(pageLinkIn("  [[dir/Ma page|Titre]] "), { at: 2, target: "dir/Ma page" });
	assert.deepEqual(pageLinkIn("> [[a]]"), { at: 2, target: "a" });
	assert.deepEqual(pageLinkIn("[Titre](Ma%20page.md)"), { at: 0, target: "Ma page.md" });
	assert.deepEqual(pageLinkIn("[Titre](<Ma page.md>)"), { at: 0, target: "Ma page.md" });
});

test("not a page block", () => {
	for (const line of ["", "voir [[a]]", "[[a]] fin", "[[a]] [[b]]", "- [[a]]", "![[a]]", "[[a#titre]]", "[[#titre]]", "[a](%E0%A4%A)", "[a](b.md#c)"]) {
		assert.equal(pageLinkIn(line), null, line);
	}
});
