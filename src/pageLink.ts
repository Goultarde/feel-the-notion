/**
 * A line holding nothing but a link to a note: Notion's page block.
 *
 * Pure, and free of obsidian. See test/pageLink.test.mjs.
 */
export interface PageLink {
	/** Where the link starts in the line, after any indent or quote marker. */
	at: number;
	/** The note it names, before Obsidian resolves it. */
	target: string;
}

export function pageLinkIn(line: string): PageLink | null {
	const match = /^([\s>]*)(?:\[\[([^[\]|#]+)(?:\|[^[\]]*)?\]\]|\[[^[\]]+\]\(<?([^()<>#]+)>?\))\s*$/.exec(line);
	if (!match) return null;
	const [, before, wiki, path] = match;
	if (wiki) return { at: before.length, target: wiki.trim() };
	try {
		return { at: before.length, target: decodeURIComponent(path) };
	} catch {
		return null;
	}
}
