// Finding one paper again, in a list of a hundred and twenty-five.
//
// All papers is the only view in the studio that is not a run, which makes it
// the only place a paper can be looked for a second time -- and at the size a
// real project reaches in a fortnight, scrolling is not looking. The project
// scopes the list already (the window reads `getCandidates(projectId)`), so
// this is not about separating projects; it is about the hundred rows that do
// belong here.
//
// What it searches is everything the row already shows: the title, the
// authors, the venue, the year, the one-line reason the scout wrote, and the
// flow that found it. The reason matters more than it looks -- "assumes a
// fixed memory budget" is how somebody remembers a paper whose title they
// never read.
//
// Pure, no Zotero global, only erasable TypeScript: test/research/
// corpusSearch.test.mjs imports this file directly.

import type { CorpusEntry } from "./types";

/**
 * Lower case, no diacritics, one space between words.
 *
 * Vietnamese is the reason the diacritics come off: a user typing on a layout
 * that is not giving them tone marks, or half-remembering an accented name,
 * should still find the row. Stripping both sides means "Nguyen" finds
 * "Nguyễn" and "Nguyễn" finds "Nguyen".
 */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // Vietnamese đ/Đ carries no combining mark, so NFD leaves it alone.
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** The words a query is asking for. Every one of them has to be found. */
export function queryTokens(query: string): string[] {
  const folded = fold(query);
  return folded ? folded.split(" ") : [];
}

/**
 * The text one row is searched in.
 *
 * Joined with a separator rather than a space so a token cannot match across
 * the seam between two fields: "gaps memory" should not be answered by a title
 * ending in "gaps" and an author beginning with "Memory".
 */
export function haystack(entry: CorpusEntry, flowName = ""): string {
  const { paper, candidate } = entry;
  return fold(
    [
      paper.title,
      paper.authors.join(" "),
      paper.venue,
      paper.year ? String(paper.year) : "",
      paper.published,
      candidate.reason,
      candidate.label,
      flowName,
    ]
      .filter(Boolean)
      .join(" ¶ "),
  );
}

/**
 * Whether a row answers the query. Every token has to appear somewhere in it.
 *
 * AND, not OR, and substring rather than whole word. Typing a second word in a
 * search box means "narrower"; and a list this size needs prefixes to work --
 * "mem" while still typing has to be already narrowing, or the box is a form
 * to fill in rather than a way to look.
 */
export function matchesQuery(entry: CorpusEntry, query: string, flowName = ""): boolean {
  const tokens = queryTokens(query);
  if (!tokens.length) {
    return true;
  }
  const text = haystack(entry, flowName);
  return tokens.every((token) => text.includes(token));
}
