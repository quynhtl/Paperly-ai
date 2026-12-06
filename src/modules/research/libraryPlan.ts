// What a kept paper becomes in the user's own library: its identity, its item
// type, its fields, its creators, its tags, and the note that says why it is
// there.
//
// Pure, and separate from library.ts, which is the half that calls Zotero. Every
// decision here is one a test can hold still -- "this venue makes it a
// conference paper", "this name splits here" -- while the half that cannot be
// tested outside the app stays as small as it can be: find or make a
// collection, look for a duplicate, save an item.
//
// Nothing here guesses at metadata. A field the research state does not have is
// left empty, because an empty field in Zotero is visibly empty and a wrong one
// is not.

import type { CandidateRecord, PaperRecord, PaperSource } from "./types";

/** The top-level collection every project's collection sits under. */
export const LIBRARY_PARENT = "Research Studio";
/** On every item this surface files, whatever project or flow found it. */
export const KEPT_TAG = "Paperly: kept";

/* --------------------------------------------------------------- identity */

/** An arXiv id as it appears in a link: 2601.14192, cs.CL/0112017, with or without a version. */
const ARXIV_IN_URL = /arxiv\.org\/(?:abs|pdf|html)\/([^\s?#]+?)(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i;
/** A DOI, in a doi.org link or on its own. */
const DOI_ANYWHERE = /\b(10\.\d{4,9}\/[^\s"'<>]+)/;

const tidyDoi = (doi: string): string => doi.replace(/[.,;)]+$/, "");

/**
 * The two ids the outside world knows this paper by, as far as the research
 * state can tell.
 *
 * Both halves of the feature need them: Semantic Scholar is asked with one, and
 * a paper already in the library is found by one. A paper imported from the
 * user's own library carries only a Zotero item key, which neither of those can
 * use -- but it almost always carries a link, and the link is an id.
 */
export function paperIdentity(
  source: PaperSource,
  sourceId: string,
  url = "",
): { doi: string | null; arxivId: string | null } {
  const id = sourceId.trim();
  const link = url.trim();
  const fromId = DOI_ANYWHERE.exec(id);
  const fromLink = DOI_ANYWHERE.exec(link);
  const arxivLink = ARXIV_IN_URL.exec(link);
  return {
    doi: fromId ? tidyDoi(fromId[1]) : fromLink ? tidyDoi(fromLink[1]) : null,
    arxivId:
      source === "arxiv" && id
        ? id.replace(/v\d+$/, "")
        : arxivLink
          ? arxivLink[1]
          : null,
  };
}

/* ------------------------------------------------------------- item shape */

export type ItemType = "preprint" | "conferencePaper" | "journalArticle";

/** A label the scout writes when a venue took the paper: "accepted@ICLR 2027". */
const ACCEPTED = /^(accepted|oral|poster|spotlight|findings)\b/i;

/**
 * Which Zotero item type this is.
 *
 * The label is the evidence, not the venue: almost every paper here has a
 * venue, and for a preprint that venue is "arXiv". A label saying a venue took
 * it is the only thing that says it is more than a preprint.
 */
export function itemTypeFor(paper: PaperRecord, label = ""): ItemType {
  if (ACCEPTED.test(label.trim())) {
    return "conferencePaper";
  }
  const { arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  if (arxivId || /^(arxiv|preprint)/i.test(paper.venue.trim())) {
    return "preprint";
  }
  return "journalArticle";
}

/**
 * A creator as Zotero stores one. Two fields when the name splits on a space,
 * because that is what the author column sorts on; one field when it does not,
 * because a mononym split in half is a wrong name rather than a tidy one.
 */
export function creatorFor(name: string): {
  creatorType: "author";
  firstName?: string;
  lastName?: string;
  name?: string;
  fieldMode?: number;
} {
  const text = name.trim().replace(/\s+/g, " ");
  const comma = /^([^,]+),\s*(.+)$/.exec(text);
  if (comma) {
    return { creatorType: "author", lastName: comma[1].trim(), firstName: comma[2].trim() };
  }
  const space = text.lastIndexOf(" ");
  if (space <= 0) {
    return { creatorType: "author", name: text, fieldMode: 1 };
  }
  return {
    creatorType: "author",
    firstName: text.slice(0, space),
    lastName: text.slice(space + 1),
  };
}

/** The fields to set, by Zotero field name. Empty values are left out. */
export function fieldsFor(paper: PaperRecord, label = ""): Record<string, string> {
  const type = itemTypeFor(paper, label);
  const { doi, arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  const date = paper.published || (paper.year ? String(paper.year) : "");
  const fields: Record<string, string> = { title: paper.title };
  if (date) {
    fields.date = date;
  }
  if (paper.url) {
    fields.url = paper.url;
  }
  if (doi) {
    fields.DOI = doi;
  }
  if (type === "preprint") {
    fields.repository = arxivId ? "arXiv" : paper.venue;
    if (arxivId) {
      fields.archiveID = `arXiv:${arxivId}`;
    }
  } else if (type === "conferencePaper") {
    // The label carries the venue when it says one took the paper
    // ("accepted@ICLR 2027"); the venue column is the fallback.
    const named = label.split("@")[1]?.trim();
    fields.conferenceName = named || paper.venue;
  } else if (paper.venue) {
    fields.publicationTitle = paper.venue;
  }
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

/** `Paperly: kept`, and which flow found it when Paperly recorded one. */
export function tagsFor(flowName: string): string[] {
  const flow = flowName.trim();
  return flow ? [KEPT_TAG, `Paperly: ${flow.toLowerCase()}`] : [KEPT_TAG];
}

/* ------------------------------------------------------------- the note */

export const NOTE_TITLE = "Why Research Studio kept this";

/** The run's date, written out, for a note somebody reads months later. */
export function noteDate(at: number): string {
  if (!at) {
    return "";
  }
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
}

const asPercent = (value: number): number => Math.round(Math.max(0, Math.min(1, value)) * 100);

/**
 * The note that travels with the item.
 *
 * It exists because the score and the one-line reason are the whole reason the
 * paper is in the library, and a month later they are the only thing that can
 * answer "why do I have this". Loose tags cannot hold a sentence, and the Extra
 * field is where things go to not be read.
 */
export function provenanceNote(
  paper: PaperRecord,
  candidate: Pick<CandidateRecord, "score" | "relevance" | "quality" | "signal" | "reason" | "label">,
  flowName: string,
  when: string,
): { title: string; markdown: string } {
  const { doi, arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  const found = flowName ? `the **${flowName}** run` : "a run Paperly did not record the flow of";
  const lines = [
    `Kept from ${found}${when ? ` on ${when}` : ""}.`,
    "",
    `Score **${asPercent(candidate.score)}** — relevance ${asPercent(candidate.relevance)}, ` +
      `quality ${asPercent(candidate.quality)}, for you ${asPercent(candidate.signal)}.`,
  ];
  if (candidate.reason) {
    lines.push("", `> ${candidate.reason}`);
  }
  const where = [
    candidate.label || paper.venue,
    arxivId ? `arXiv:${arxivId}` : "",
    doi ? `DOI ${doi}` : "",
  ].filter(Boolean);
  if (where.length) {
    lines.push("", where.join(" · "));
  }
  return { title: NOTE_TITLE, markdown: lines.join("\n") };
}

/* ------------------------------------------------------- what to file */

export interface KeptPaper {
  paper: PaperRecord;
  candidate: CandidateRecord;
}

/**
 * The kept papers that are not in the library yet.
 *
 * `addedToLibrary` is the only thing that stops a second click adding a second
 * copy; a paper the user kept, filed and then deleted from their library is not
 * offered again, which is the right answer -- they deleted it on purpose.
 */
export function papersToFile<T extends { paper: PaperRecord; kept: boolean | null }>(
  entries: T[],
): T[] {
  return entries.filter((entry) => entry.kept === true && !entry.paper.addedToLibrary);
}
