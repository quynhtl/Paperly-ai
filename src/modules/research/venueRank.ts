// What CORE says a conference is worth, for the line under a paper's title and
// for the chips above the sweep box.
//
// A table, copied by hand, carrying its own source and the day it was read. No
// network at run time, on purpose: a ranking is a slow-moving fact published
// once every few years, and fetching it would buy nothing but a reason for the
// digest to be slow or wrong when a portal is down. It goes out of date through
// a commit, and the tooltip says when it was last right.
//
// Pure: no React, no Zotero. The parsing is shared with the venue chips so that
// what the picker offers and what carries a rank can never disagree.

import type { CandidateRecord, PaperRecord } from "./types";
import { splitVenueText } from "./venuePick.ts";
import { VENUE_SOURCE, venueFromLabel } from "./venueFolder.ts";

/** The only two CORE grades any venue Paperly knows about holds. */
export type VenueRank = "A*" | "A";

/** Where the table came from, and when -- shown to the user, not just kept here. */
export const CORE_SOURCE = {
  ranking: "CORE2023",
  url: "https://portal.core.edu.au/conf-ranks/",
  /** Every row below was read on this day, one acronym at a time. */
  measuredAt: "2027-01-01",
} as const;

/**
 * CORE2023, read from portal.core.edu.au on 2027-01-01, one query per acronym
 * (`?search=<acronym>&by=acronym&source=CORE2023`), taking column 2 as the
 * acronym and column 4 as the rank.
 *
 * **COLM is not in CORE2023 and is deliberately absent**, as is Findings, which
 * CORE ranks no separately from ACL. A venue that is not here has no rank, and
 * that is an answer -- not a gap to fill by guessing from a neighbouring
 * conference.
 */
const CORE2023: Record<string, VenueRank> = {
  ICML: "A*",
  ICLR: "A*",
  NEURIPS: "A*",
  CVPR: "A*",
  ECCV: "A*",
  ICCV: "A*",
  ACL: "A*",
  EMNLP: "A*",
  AAAI: "A*",
  KDD: "A*",
  AISTATS: "A",
  NAACL: "A",
  UAI: "A",
};

/**
 * The acronym a venue string names, in the shape the table is keyed by.
 *
 * `splitVenueText` is the venue chips' own parser, so "EMNLP 2026", "emnlp
 * 2026" and a bare "EMNLP" all reduce the same way here as they do there.
 * Spacing and punctuation go, because "NeurIPS" and "neurips" are one
 * conference and a table that cared would be a second place to get it wrong.
 */
function acronym(venue: string): string {
  return splitVenueText(String(venue ?? ""))
    .name.replace(/[^a-z0-9]/gi, "")
    .toUpperCase();
}

/**
 * What CORE2023 grades this venue, or null when it does not grade it.
 *
 * Null covers three different things on purpose -- a conference CORE has not
 * ranked (COLM), a venue that is not a conference at all (a journal name out of
 * Semantic Scholar), and anything unparseable -- because the line shows nothing
 * for all three, and inventing three different ways to say nothing would put a
 * judgement where there is none.
 */
export function venueRank(venue: string): VenueRank | null {
  return CORE2023[acronym(venue)] ?? null;
}

/**
 * The venue a paper was actually **accepted** at, or null.
 *
 * A rank belongs to a paper the conference took, never to one that is hoping.
 * An arXiv row carries a `venue` field too, and for a preprint aiming at ICML
 * that field may well read "ICML 2026" -- putting an A* beside it would dress a
 * submission up as an acceptance, which is the one thing this line must never
 * do.
 *
 * So acceptance has to be evidenced, in the order the rest of the studio reads
 * it:
 *
 * 1. `source === "venue"` -- the row came out of the conference's own program,
 *    so the conference itself says it is in (ADR-0010).
 * 2. A label of the form `<decision>@<venue>` whose venue half matches the
 *    paper's venue: the model asserting this paper was accepted there.
 * 3. Otherwise nothing. `preprint` next to a venue of "ICML 2026" is a paper
 *    that has not been accepted by anybody.
 *
 * Measured on the dev profile on 2027-01-01: of 359 papers from arXiv,
 * Semantic Scholar and Hugging Face, **none** names a ranked conference in
 * either field, so today this rule changes nothing. It is the guard for the day
 * one of those sources starts filling `venue` in hopefully -- the same mistake
 * venue folders had to be stopped from making.
 */
export function acceptedVenue(
  paper: Pick<PaperRecord, "source" | "venue" | "label">,
  candidate?: Pick<CandidateRecord, "label">,
): string | null {
  const venue = String(paper.venue ?? "").trim();
  if (paper.source === VENUE_SOURCE) {
    return venue || venueFromLabel(String(paper.label ?? "")).trim() || null;
  }
  if (!venue) {
    return null;
  }
  for (const label of [paper.label, candidate?.label]) {
    const named = venueFromLabel(String(label ?? "")).trim();
    if (named && acronym(named) === acronym(venue) && acronym(venue)) {
      return venue;
    }
  }
  return null;
}

/** The rank to show beside this paper's venue, or null for no rank at all. */
export function paperRank(
  paper: Pick<PaperRecord, "source" | "venue" | "label">,
  candidate?: Pick<CandidateRecord, "label">,
): VenueRank | null {
  const venue = acceptedVenue(paper, candidate);
  return venue ? venueRank(venue) : null;
}
