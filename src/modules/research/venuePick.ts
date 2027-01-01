// What a click on a venue chip does to the text already in the box.
//
// The box is one field holding two things a sweep needs -- which conference
// and which edition of it -- and the user types neither reliably: a misspelt
// name is only found out after a flow has started, which is the whole reason
// the chips exist. So the chips write the name, and the year stays the user's
// to pick, and neither click may destroy the other's half.
//
// Pure: no React, no Zotero. The rules are small enough to read and exactly
// the kind that go wrong at the edges (a year typed first, a name clicked
// twice, a box holding something that is neither).

/** The two halves of "ICML 2026", either of which may be missing. */
export interface VenueText {
  name: string;
  /** Kept as text, not a number: "" means the user has not said yet. */
  year: string;
}

/**
 * The year is any four digits starting 20 -- the same rule `resolveVenue`
 * reads the text with, so what the chips show and what the sweep resolves
 * never disagree -- and the name is everything else.
 */
export function splitVenueText(text: string): VenueText {
  const held = String(text ?? "");
  const year = /\b(20\d\d)\b/.exec(held)?.[1] ?? "";
  const name = (year ? held.replace(year, " ") : held).replace(/\s+/g, " ").trim();
  return { name, year };
}

/**
 * Clicking a conference keeps whatever year is in the box, so going from
 * "ICML 2026" to "NeurIPS 2026" is one click rather than a retype.
 *
 * With no year yet the text ends in a space: the caret lands where the year
 * goes, and the user types four characters instead of the whole thing.
 */
export function withVenueName(text: string, name: string): string {
  const { year } = splitVenueText(text);
  const tidy = String(name ?? "").trim();
  if (!tidy) {
    return year;
  }
  return year ? `${tidy} ${year}` : `${tidy} `;
}

/** Clicking a year keeps the conference, for the same reason. */
export function withVenueYear(text: string, year: number | string): string {
  const { name } = splitVenueText(text);
  const tidy = String(year ?? "").trim();
  if (!tidy) {
    return name;
  }
  return name ? `${name} ${tidy}` : tidy;
}

/** Whether a chip should read as the one in the box. Case and spacing are the
 *  user's business: "neurips 2026" is NeurIPS 2026. */
export function isVenueName(text: string, name: string): boolean {
  const held = splitVenueText(text).name.toLowerCase().replace(/\s+/g, "");
  return !!held && held === String(name ?? "").toLowerCase().replace(/\s+/g, "");
}

/**
 * The years worth offering: this one and the two before it.
 *
 * This year is first even in January, when no conference has met yet and its
 * program cannot exist. Offering it is not a promise that it is there -- the
 * sweep answers that, and says so in a sentence -- and leaving it out would be
 * wrong for every month after the first.
 *
 * `now` is passed in rather than read, so a test can hold the clock still.
 */
export function venueYearChoices(now: number): number[] {
  const year = new Date(now).getFullYear();
  return [year, year - 1, year - 2];
}
