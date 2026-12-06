// The one line under a paper's title in the digest.
//
// Pure on purpose: it is all string judgement -- what to show, in what order,
// and what not to repeat -- and that is worth testing without a window.

import type { CandidateRecord, PaperRecord } from "./types";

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
 * Authors, date, venue, label -- whichever of them there are.
 *
 * The venue used to be shown only when there was no label (`label || venue`),
 * and nearly every paper a scout finds is labelled "preprint", so the digest
 * almost never said where anything appeared. Both are shown now, because they
 * answer different questions: the venue is where it was published, the label is
 * what happened to it there.
 */
export function paperMeta(paper: PaperRecord, candidate: CandidateRecord): string {
  const authors =
    paper.authors.slice(0, 3).join(", ") + (paper.authors.length > 3 ? " et al." : "");
  const label = candidate.label.trim();
  const venue = paper.venue.trim();
  return [
    authors,
    readableDate(paper.published, paper.year),
    venue,
    labelRepeatsVenue(label, venue) ? "" : label,
  ]
    .filter(Boolean)
    .join(" · ");
}
