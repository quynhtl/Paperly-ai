// Keeping "In My Library" true.
//
// The research state records, per paper, that it was filed and which Zotero
// item it became. Nothing told it when the user later took that item away, so
// the record outlived the filing: the digest went on drawing "In My Library"
// next to a paper that was no longer there, `get_candidates` went on telling a
// Coordinator the paper was already filed, and `reader` was handed an item key
// that resolves to nothing or to an item the project no longer holds.
//
// **Filed means in the project's collection.** Not merely somewhere in the
// library: the user's decision, taken after removing papers from
// `Research Studio / <project>` and finding the studio still claiming them.
// Dragging a paper out of that collection is how you say "this is not part of
// this project any more", and the marker has to hear it.
//
// The library is the truth here, not the state file, so the state is corrected
// from it rather than the other way round -- and a correction only ever
// *removes* Paperly's own bookkeeping, never anything in the user's library.
//
// Pure, and separate from library.ts, which is the half that asks Zotero.

import type { PaperRecord } from "./types";

/** What a paper has to say about itself for any of this to be decidable. */
export type LibraryLink = Pick<PaperRecord, "id" | "addedToLibrary" | "itemKey">;

/**
 * What the library answered about one paper: the key of the item it found in
 * the project's collection, or null for "the project does not hold this".
 */
export type LibraryVerdict = string | null;

export interface Reconciled<T> {
  /** The papers, with dead links taken off and healed links written on. */
  papers: T[];
  /** Paper ids whose link should be dropped from the state. */
  clear: string[];
  /** Papers that were filed without a key, and the key the library found. */
  relink: Array<{ id: string; itemKey: string }>;
}

/** The papers that claim to be filed: the only ones worth asking about. */
export function filedPapers<T extends LibraryLink>(papers: readonly T[]): T[] {
  return papers.filter((paper) => Boolean(paper.addedToLibrary));
}

/**
 * The state as the library says it should be.
 *
 * `verdicts` is keyed by paper id. A paper the caller did not ask about is
 * absent from it and is left exactly as it was -- which is what happens when
 * the library cannot be asked at all, because then there are no verdicts and
 * nothing changes. An empty set of verdicts never means "the user deleted
 * everything": only an explicit null does, per paper.
 *
 * Two kinds of correction come out of one pass:
 *
 * - **clear** -- the project no longer holds the paper. Both columns go, which
 *   is what puts it back into "Add N kept papers to My Library". The user's
 *   decision, on the grounds that a removal is as often a slip as a decision,
 *   and that adding it back still takes a click on a card that names it.
 * - **relink** -- the paper was filed before the state had an `item_key`
 *   column, and the library found it anyway, by DOI, arXiv id or title. Those
 *   rows used to be unanswerable forever; writing the key down once makes
 *   every later check a cache lookup instead of a search.
 */
export function reconcileLinks<T extends LibraryLink>(
  papers: readonly T[],
  verdicts: ReadonlyMap<string, LibraryVerdict>,
): Reconciled<T> {
  const clear: string[] = [];
  const relink: Array<{ id: string; itemKey: string }> = [];
  const next = papers.map((paper) => {
    if (!verdicts.has(paper.id)) {
      return paper;
    }
    const key = verdicts.get(paper.id) ?? null;
    if (!key) {
      clear.push(paper.id);
      return { ...paper, addedToLibrary: 0, itemKey: "" };
    }
    if (key === paper.itemKey) {
      return paper;
    }
    relink.push({ id: paper.id, itemKey: key });
    return { ...paper, addedToLibrary: 1, itemKey: key };
  });
  return { papers: next, clear, relink };
}
