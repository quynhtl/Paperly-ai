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
/** "arXiv:2612.01503v2", the shape every scholar tool hands back. */
const ARXIV_PREFIX = /^arxiv:\s*(.+?)(?:v\d+)?$/i;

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
  // The scholar tools hand back "arXiv:2612.01503" whatever found it, so a
  // Hugging Face or Semantic Scholar row carries an arXiv id in its own
  // source_id while its link points at huggingface.co. Reading only
  // `source === "arxiv"` missed every one of those -- measured on a real
  // project, where the paper could neither be matched nor looked up.
  //
  // The prefix has to come off on the `arxiv` branch too. A row whose source
  // *is* arXiv carries whichever shape the tool that found it wrote, and that
  // is "arXiv:2612.03276" as often as "2612.03276". Left on, it rode into
  // every use of the id at once: Zotero's lookup asked
  // `id_list=arXiv%3A2612.03276` and got nothing back, so the item was built
  // from the digest's own metadata with no snapshot; the PDF link became
  // `arxiv.org/pdf/arXiv:2612.03276`, which only worked because arXiv is
  // lenient about it; and `archiveID` was written as "arXiv:arXiv:2612.03276"
  // in the user's library. Seen in the app on 2026-12-06.
  const bare = (value: string): string => {
    const withPrefix = ARXIV_PREFIX.exec(value);
    return (withPrefix ? withPrefix[1] : value).replace(/v\d+$/, "");
  };
  const prefixed = ARXIV_PREFIX.exec(id);
  return {
    doi: fromId ? tidyDoi(fromId[1]) : fromLink ? tidyDoi(fromLink[1]) : null,
    arxivId:
      source === "arxiv" && id
        ? bare(id)
        : prefixed
          ? prefixed[1]
          : arxivLink
            ? arxivLink[1]
            : null,
  };
}

/**
 * The identifier Zotero's own "Add Item by Identifier" takes.
 *
 * Handing the lookup an identifier rather than metadata is what gets the file:
 * the translator resolves the record *and* its open-access PDF, which is the
 * difference between an item `reader` can read and a row that only looks like
 * one. Null means there is nothing to look up and the item has to be built
 * from what the digest already knew.
 */
export function lookupIdentifier(paper: PaperRecord): { arXiv: string } | { DOI: string } | null {
  const { doi, arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  if (arxivId) {
    return { arXiv: arxivId };
  }
  return doi ? { DOI: doi } : null;
}

/**
 * Every PDF worth trying for this paper, best first.
 *
 * Only links that are a PDF or that are certain to redirect to one. A guess
 * here does not produce a thin item, it produces an item with an HTML page
 * saved as a PDF attachment, which is worse: `reader` would read it.
 *
 * A list rather than one link, because the first one can fail for reasons that
 * say nothing about the second -- arXiv throttling a burst, a publisher's
 * mirror being down -- and an item with no file is the one outcome that costs
 * the user the whole chain downstream. Empty is a real answer: a DOI-only
 * paper has no link anyone can name without asking a resolver, which is
 * library.ts's last step, not this one's.
 */
export function pdfUrlsFor(paper: PaperRecord): string[] {
  const urls: string[] = [];
  const add = (url: string) => {
    if (url && !urls.includes(url)) {
      urls.push(url);
    }
  };
  const { arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  if (arxivId) {
    add(`https://arxiv.org/pdf/${arxivId}`);
  }
  const url = (paper.url || "").trim();
  if (/^https?:\/\//i.test(url) && /\.pdf($|[?#])/i.test(url)) {
    add(url);
  }
  const forum = /openreview\.net\/(?:forum|pdf)\?id=([^\s&#]+)/i.exec(url);
  if (forum) {
    add(`https://openreview.net/pdf?id=${forum[1]}`);
  }
  return urls;
}

/**
 * The page a person would open to read about this paper, or "".
 *
 * The last thing Paperly tries when no PDF can be had is to save this page, so
 * that the item has *something* the reader in the app can open. Which means it
 * must be a page, not one of the PDF links above: saving the `pdf?id=` URL that
 * answered 403 a second ago would store the error page, titled as if it were
 * the paper. Hence the OpenReview link is turned back into its forum page, a
 * `.pdf` URL is not offered at all, and an arXiv id falls back to its abstract
 * page -- the three shapes a kept paper's URL actually comes in.
 *
 * Empty for a paper with no URL and no arXiv id, which is a real answer: there
 * is no page to save and the item stays as metadata.
 */
export function landingPageFor(paper: PaperRecord): string {
  const url = (paper.url || "").trim();
  const openreview = /openreview\.net\/(?:forum|pdf)\?id=([^\s&#]+)/i.exec(url);
  if (openreview) {
    return `https://openreview.net/forum?id=${openreview[1]}`;
  }
  if (/^https?:\/\//i.test(url) && !/\.pdf($|[?#])/i.test(url)) {
    return url;
  }
  const { arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  return arxivId ? `https://arxiv.org/abs/${arxivId}` : "";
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

/* ------------------------------------------------- where a project reaches */

/**
 * How deep a collection tree is walked before Paperly stops.
 *
 * A guard, not a limit anybody should reach: `Research Studio / <project> /
 * <venue>` is three. Zotero does not make cycles, but this walk is fed by a
 * lookup rather than by a tree it owns, and a walk that cannot end is a frozen
 * window rather than a wrong answer.
 */
const MAX_DEPTH = 32;

/**
 * Every collection id in a project's tree: the project's own collection and
 * everything filed underneath it.
 *
 * This exists because a swept paper no longer sits in the project's collection
 * itself -- it sits in `<project> / ICML 2026`. "Filed" has always meant "in
 * the project's collection" (libraryLink.ts), and reading that as the one
 * collection id would make every swept paper look as if the user had dragged
 * it out: the marker cleared, `added_to_library` reset, and the studio
 * offering to add papers it had just added. That failure has happened here
 * once already, on 16 rows at once, which is why the rule is widened before
 * anything is filed deeper.
 *
 * Taking the children through a lookup rather than calling Zotero keeps the
 * walk testable; the caller passes Zotero's own.
 */
export function collectionTreeIds(
  rootId: number,
  childrenOf: (id: number) => readonly number[],
): Set<number> {
  const ids = new Set<number>([rootId]);
  let frontier = [rootId];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length; depth += 1) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const child of childrenOf(id) || []) {
        // A child already seen is a cycle or a diamond; either way it has been
        // walked, and walking it again is the part that never ends.
        if (!ids.has(child)) {
          ids.add(child);
          next.push(child);
        }
      }
    }
    frontier = next;
  }
  return ids;
}

/**
 * Whether an item sitting in these collections is one this project holds.
 *
 * One collection in common is enough: an item may be filed in several, and the
 * user's other shelves are their own business.
 */
export function heldByProject(
  itemCollectionIds: readonly number[],
  projectTreeIds: ReadonlySet<number>,
): boolean {
  return (itemCollectionIds || []).some((id) => projectTreeIds.has(id));
}

/**
 * The kept papers that are not in the library yet.
 *
 * `addedToLibrary` is the only thing that stops a second click adding a second
 * copy. A paper the user kept, filed and then took back out of the project's
 * collection *is* offered again: the flag is cleared once the library says the
 * project no longer holds it (libraryLink.ts), because a removal is as often a
 * slip as a decision, and the old answer left the paper with no way back in.
 * Adding it again re-files the item that already exists; it never makes a
 * second one.
 */
export function papersToFile<T extends { paper: PaperRecord; kept: boolean | null }>(
  entries: T[],
): T[] {
  return entries.filter((entry) => entry.kept === true && !entry.paper.addedToLibrary);
}
