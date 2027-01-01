// The one line under a paper's title in the digest.
//
// Pure on purpose: it is all string judgement -- what to show, in what order,
// and what not to repeat -- and that is worth testing without a window.

import type { CandidateRecord, PaperRecord } from "./types";
import { paperRank } from "./venueRank.ts";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * A stored date as a person reads it: "29 November 2026", "November 2026",
 * "2026". The stored form is sortable, this one is not, and the digest wants
 * the second.
 */
export function readableDate(published: string, year: number | null): string {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(published.trim());
  if (!match) {
    return year ? String(year) : "";
  }
  const [, text, month, day] = match;
  if (!month) {
    return text;
  }
  const name = MONTHS[Number(month) - 1];
  if (!name) {
    return text;
  }
  return day ? `${Number(day)} ${name} ${text}` : `${name} ${text}`;
}

/**
 * Does the label already say what the venue says?
 *
 * A candidate's label is free text from a model: "preprint", "accepted@ICLR
 * 2027", "oral@NeurIPS 2026". When it names the venue, printing both gives
 * "ICLR 2027 · accepted@ICLR 2027", which reads like a bug.
 */
export function labelRepeatsVenue(label: string, venue: string): boolean {
  const clean = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const venueText = clean(venue);
  if (!venueText) {
    return false;
  }
  return clean(label).includes(venueText);
}

/**
 * What the label says that the venue line does not: "oral@ICML 2026" next to
 * venue "ICML 2026" is "oral".
 *
 * A venue sweep labels every row `<decision>@<venue>`, so the old rule -- drop
 * the label whole when it repeats the venue -- dropped the decision with it,
 * and a run that swept 33 ICML papers showed "ICML 2026" and not one oral.
 * Keeping the half that carries news is the whole point of the label.
 */
export function labelDecision(label: string, venue: string): string {
  const text = label.trim();
  if (!text || !venue.trim()) {
    return text;
  }
  const at = text.lastIndexOf("@");
  if (at > 0) {
    const decision = text.slice(0, at).trim();
    if (decision && labelRepeatsVenue(text.slice(at + 1), venue)) {
      return decision;
    }
  }
  return labelRepeatsVenue(text, venue) ? "" : text;
}

/**
 * Authors, date, venue, label -- whichever of them there are.
 *
 * The label is the candidate's, or the paper's when the candidate has none.
 * The venue used to be shown only when there was no label (`label || venue`),
 * and nearly every paper a scout finds is labelled "preprint", so the digest
 * almost never said where anything appeared. Both are shown now, because they
 * answer different questions: the venue is where it was published, the label is
 * what happened to it there.
 *
 * CORE's grade sits between them -- "EMNLP 2026 · A* · main" -- because it is a
 * fact about the venue and reads as one there, where next to the decision it
 * would look like part of what the conference said about this paper. Only a
 * paper the conference actually accepted gets one; `paperRank` is where that
 * is decided, and for everything else this adds nothing to the line.
 */
export function paperMeta(paper: PaperRecord, candidate: CandidateRecord): string {
  const authors =
    paper.authors.slice(0, 3).join(", ") + (paper.authors.length > 3 ? " et al." : "");
  // The row's label when this run gave one, the paper's own otherwise: a venue
  // sweep writes both, and a later run that rescores the paper without one must
  // not take "oral@ICML 2026" off the line.
  const label = candidate.label.trim() || paper.label.trim();
  const venue = paper.venue.trim();
  return [
    authors,
    readableDate(paper.published, paper.year),
    venue,
    paperRank(paper, candidate) ?? "",
    labelDecision(label, venue),
  ]
    .filter(Boolean)
    .join(" · ");
}
