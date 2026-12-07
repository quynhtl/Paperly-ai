// What one paper row offers about the library, and what filing that one paper
// means.
//
// The row has four possible answers and they have to be mutually exclusive,
// because every pair of them that can show at once is a way for the window to
// contradict itself: a button saying "add this" beside a marker saying it is
// already there, or two rows both claiming to be the one being filed.
//
// The marker and the button are two faces of one fact -- the project's
// collection either holds this paper or it does not -- so they are decided
// here, together, from that one fact. Both directions matter: filing a paper
// turns the button into the marker, and taking the paper back out of the
// collection (libraryLink.ts, reconcileLinks) turns the marker back into the
// button, without the window being reopened.
//
// Pure: no Zotero, no React. The window draws what this returns.

import type { CorpusEntry, DigestEntry } from "./types";

/**
 * - `filed` -- the project's collection holds it. The marker, no button.
 * - `busy` -- this row's filing is in flight. The button, disabled, saying so.
 * - `offer` -- it can be added. The button.
 * - `none` -- nothing to offer: the user said "not for me" about this paper,
 *   and a button inviting them to file it argues with the verdict they just
 *   gave. Keep is not required, though: an undecided paper the user points at
 *   on purpose is a clearer signal than a verdict they have not got to.
 */
export type RowLibraryState = "filed" | "busy" | "offer" | "none";

export function rowLibraryState(
  entry: Pick<DigestEntry | CorpusEntry, "paper" | "kept">,
  filingPaperId: string | null,
): RowLibraryState {
  // Filed wins over busy, so the moment a filing lands the row stops saying
  // it is working and starts saying it is done -- in that order, never both.
  if (entry.paper.addedToLibrary) {
    return "filed";
  }
  if (filingPaperId && filingPaperId === entry.paper.id) {
    return "busy";
  }
  return entry.kept === false ? "none" : "offer";
}

/**
 * Filing a paper the user has not judged is a verdict in itself.
 *
 * Pointing at one row and saying "put this in my library" is a stronger signal
 * than Keep, so the paper is recorded as kept at the same time -- otherwise
 * the item would carry the `Paperly: kept` tag and a note headed *Why Research
 * Studio kept this* while the state said the user had never decided, and the
 * next scout would go on offering it.
 *
 * It is not a silent write: the card names it before anything happens. A paper
 * already kept needs nothing, and one marked "not for me" never reaches here.
 */
export function marksKept(entry: Pick<DigestEntry | CorpusEntry, "kept">): boolean {
  return entry.kept !== true;
}

/**
 * The papers an explicit "file these" request should actually file.
 *
 * Given ids rather than a verdict, because this is the one-row button, where
 * the user named the paper. Still filtered: a row whose paper is already in
 * the collection is dropped rather than filed twice, and an id with no scoring
 * row behind it has no tags, no reason and no note to file it with.
 */
export function entriesToFile<T extends Pick<CorpusEntry, "paper" | "kept">>(
  entries: readonly T[],
  paperIds: readonly string[],
): T[] {
  const wanted = new Set(paperIds);
  return entries.filter(
    (entry) => wanted.has(entry.paper.id) && !entry.paper.addedToLibrary && entry.kept !== false,
  );
}
