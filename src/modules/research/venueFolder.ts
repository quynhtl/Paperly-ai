// Which folder a scored paper belongs in, when the folder is a conference.
//
// A conference sweep can only ever see a slice of a venue: `venue_program`
// takes `match` words and has no cursor, so ICML 2026's 6644 papers are read a
// few dozen at a time, over several runs with different words. Grouping those
// runs by the day they happened scatters one conference across the calendar.
// Grouping them by the venue gathers them, and the venue is the thing the user
// went looking for.
//
// Nothing here invents a venue. ADR-0010 put the venue's own label on the
// paper itself -- `oral@ICML 2026` -- precisely so it would outlive the run
// that found it, and this reads that rather than guessing from a title or a
// URL. A paper with no venue belongs to no venue folder, and says so by
// answering null.
//
// Pure: no Zotero, no React. The name decided here is used twice, once for a
// folder in All papers and once for a collection in the user's own library,
// and those two must never drift apart.

import type { CandidateRecord, PaperRecord } from "./types";

/** The `source` a row from `venue_program` carries. */
export const VENUE_SOURCE = "venue";

/**
 * The longest a venue folder's name may be.
 *
 * Only a sanity bound: these are "ICML 2026", not sentences. A name longer
 * than this did not come from a conference program, and it would become a
 * collection in the user's library, where a paragraph for a name is a mess
 * they have to clean up by hand.
 */
const MAX_NAME = 60;

/** What `venueFolderName` needs from a paper. Deliberately less than a `PaperRecord`. */
export type VenuePaper = Pick<PaperRecord, "source" | "venue" | "label">;
/** What it needs from a candidate: only the label, and only as a last resort. */
export type VenueCandidate = Pick<CandidateRecord, "label">;

/**
 * The venue half of a label: `oral@ICML 2026` -> `ICML 2026`.
 *
 * The scout is told to carry the label through unchanged, and Paperly keeps it
 * on the paper. A row that lost its `venue` field on the way in -- an older row,
 * or one a tool wrote without it -- still carries the venue here, so this is a
 * second chance rather than a guess. The candidate's own label is the third
 * chance, for rows written before `papers.label` existed.
 */
export function venueFromLabel(label: string): string {
  const at = (label || "").indexOf("@");
  return at === -1 ? "" : label.slice(at + 1);
}

/**
 * A venue string turned into a name a folder and a collection can both carry,
 * or null when nothing usable is left.
 *
 * Rebuilt from what is allowed rather than filtered for what is not: this name
 * becomes a collection in the user's own library, and a rule that only rejects
 * has to be right about every bad case, while one that only keeps has to be
 * right about the alphabet. Slashes go because a reader seeing
 * `Research Studio / Agent gaps / ICML/2026` cannot tell the folder from the
 * path.
 */
export function cleanVenueName(venue: string): string | null {
  const kept = (venue || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
  return kept || null;
}

/**
 * The venue folder this scored paper belongs in, or null for one that belongs
 * in a day folder instead.
 *
 * Only a row that came from a venue program counts. A preprint that a daily
 * digest found on arXiv has a `venue` field too -- often the journal it was
 * submitted to, sometimes the conference it is *hoping* for -- and filing that
 * under `ICML 2026` would put papers in a conference's folder that the
 * conference never accepted. The source is what makes the difference, and the
 * source is written by the tool that read the program.
 */
export function venueFolderName(paper: VenuePaper, candidate?: VenueCandidate): string | null {
  if (paper.source !== VENUE_SOURCE) {
    return null;
  }
  return (
    cleanVenueName(paper.venue) ??
    cleanVenueName(venueFromLabel(paper.label)) ??
    cleanVenueName(venueFromLabel(candidate?.label ?? ""))
  );
}
