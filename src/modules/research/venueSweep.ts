// What a project knows about a conference it has swept, and how one more
// sweep changes it.
//
// A sweep sees a slice. `venue_program` filters on `match` words and has no
// cursor, so ICML 2026's 6644 accepted papers arrive a few dozen at a time,
// and the same words always bring back the same slice. Two things follow, and
// both are decided here: the venue's own totals are a fact about the
// conference, so the newest reading wins; the words are a record of ground
// already covered, so they add up instead.
//
// Pure, and in its own file, because this merge is the part that can be wrong
// in a way nobody notices -- a count quietly reset to zero, a word list that
// forgets -- and the store it runs in needs a database that the tests have no
// way to open.

import type { CandidateRecord, PaperRecord, VenueSweepRecord } from "./types";
import { venueFolderName } from "./venueFolder.ts";

/** What one sweep reports about the venue it just read. */
export interface VenueSweepInput {
  accepted?: number;
  oral?: number;
  spotlight?: number;
  poster?: number;
  /** The `match` words this sweep spent. */
  words?: string[];
  at?: number;
}

/**
 * A count from this sweep, or the one already stored.
 *
 * Zero and nothing mean the same thing here: "this sweep did not say". A run
 * that could not read `venue_program`'s first line -- the source was slow, the
 * answer was cut -- would otherwise overwrite 6644 with 0, and the window
 * would go from "33 of 6644" to "33", which reads as if the venue were tiny
 * rather than as if the number were missing.
 */
function keepCount(fresh: number | undefined, stored: number): number {
  return typeof fresh === "number" && Number.isFinite(fresh) && fresh > 0 ? Math.round(fresh) : stored;
}

/**
 * The words tried on this venue, in the order they were first tried, with no
 * word twice.
 *
 * Case folded for the comparison and not for the storing: "agent" and "Agent"
 * are the same ground, and a list holding both tells the next sweep nothing it
 * did not already know. The first spelling is the one kept, because that is
 * the one somebody actually typed.
 */
export function mergeWords(held: readonly string[], fresh: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const word of [...held, ...fresh]) {
    const tidy = String(word ?? "").trim();
    if (tidy && !seen.has(tidy.toLowerCase())) {
      seen.set(tidy.toLowerCase(), tidy);
    }
  }
  return [...seen.values()];
}

/**
 * The record this venue should hold after one more sweep of it.
 *
 * `held` is null the first time a project sweeps a venue. `now` is passed in
 * rather than read, so a test can hold the clock still.
 */
export function mergeVenueSweep(
  projectId: string,
  venue: string,
  held: VenueSweepRecord | null,
  input: VenueSweepInput,
  now: number,
): VenueSweepRecord {
  return {
    projectId,
    venue,
    accepted: keepCount(input.accepted, held?.accepted ?? 0),
    oral: keepCount(input.oral, held?.oral ?? 0),
    spotlight: keepCount(input.spotlight, held?.spotlight ?? 0),
    poster: keepCount(input.poster, held?.poster ?? 0),
    words: mergeWords(held?.words ?? [], input.words ?? []),
    // Counting sweeps rather than counting rows: a sweep that scored nothing
    // still spent its words, and that is what the next one needs to know.
    sweeps: (held?.sweeps ?? 0) + 1,
    lastAt: typeof input.at === "number" && Number.isFinite(input.at) && input.at > 0 ? input.at : now,
  };
}

/**
 * How much of a venue this project has actually scored, as a fraction, or null
 * when the venue's own total is not known.
 *
 * Deliberately a fraction of the venue and not of what the words matched: the
 * question the user asked is "did it get everything?", and the honest
 * denominator for that is every paper the conference accepted.
 */
export function sweptFraction(scored: number, accepted: number): number | null {
  if (!accepted || accepted <= 0) {
    return null;
  }
  return Math.min(1, Math.max(0, scored / accepted));
}

/* --------------------------------------------------- how far it has got */

/**
 * What one project has covered of one venue, for the line above the Run
 * button.
 *
 * The numbers existed before this did -- the venue folder in All papers has
 * shown "of 6644 accepted · 1 sweep" since venue folders arrived -- but they
 * were in the wrong place. The question "should I run this again, and with
 * which words?" is asked at the Run button, and the answer was three clicks
 * away in another tab with the word list hidden in a tooltip.
 */
export interface SweepProgress {
  /** The venue as the program spells it: "EMNLP 2026". */
  venue: string;
  /** How many of this venue's papers this project has scored. */
  scored: number;
  /** What the venue itself said it accepted. 0 when no sweep ever read it. */
  accepted: number;
  /** `scored / accepted`, or null when the venue's own total is not known. */
  fraction: number | null;
  /** How many sweeps have run. 0 means this venue has never been swept. */
  sweeps: number;
  /** Every `match` word already spent on it, oldest first. */
  words: string[];
}

/** What `sweepProgress` needs of a scored row: only enough to place it. */
export interface SweepEntry {
  paper: Pick<PaperRecord, "source" | "venue" | "label">;
  candidate: Pick<CandidateRecord, "label">;
}

/**
 * How far this project has got with this venue.
 *
 * `venue` is the venue's own label, not what the user typed, so
 * "emnlp 2026" in the box finds the record written as "EMNLP 2026" -- the
 * caller resolves the text first and passes the label through.
 *
 * Counting is the same rule the venue folder uses (`venueFolderName`): only a
 * row a conference's own program produced. An arXiv row carries a `venue`
 * field too, often the conference it is *hoping* for, and counting those would
 * report a project as further through a conference than it is.
 */
export function sweepProgress(
  venue: string,
  sweeps: readonly VenueSweepRecord[],
  entries: readonly SweepEntry[],
): SweepProgress {
  const wanted = venueKey(venue);
  const held = sweeps.find((sweep) => venueKey(sweep.venue) === wanted) ?? null;
  const scored = entries.filter(
    (entry) => venueKey(venueFolderName(entry.paper, entry.candidate) ?? "") === wanted,
  ).length;
  const accepted = held?.accepted ?? 0;
  return {
    venue: held?.venue || venue.trim(),
    scored,
    accepted,
    fraction: sweptFraction(scored, accepted),
    sweeps: held?.sweeps ?? 0,
    words: held?.words ?? [],
  };
}

/**
 * Case and spacing are the user's business, as they are for the venue chips:
 * "emnlp  2026" is EMNLP 2026. The venue's own label is what normally arrives
 * here, already canonical, but the box is still a box somebody can type in.
 */
function venueKey(venue: string): string {
  return venue.replace(/\s+/g, " ").trim().toLowerCase();
}
