// Filing a kept paper in the user's own Paperly library.
//
// The only place this surface writes anything outside its own state file, and
// it runs for exactly one reason: the user looked at a list of papers they had
// kept, and pressed a button that said it would add them. No flow, no
// subagent and no tool can reach this -- `add_to_library` is a card a
// Coordinator may *ask* for, and even then the adding is the user's own click
// here.
//
// What the library gets:
//
//   My Library / Research Studio / <project name>
//
// One collection per project under one parent, because the project is the unit
// the whole surface is built on, and a Zotero item belongs to as many
// collections as the user likes -- so dragging a paper into their own shelves
// costs nothing and breaks nothing.
//
// A paper already in the library is *filed*, never copied: looked up by its
// Zotero key when it came from the library in the first place, then by DOI,
// then by arXiv id, then by exact title. Everything else here is additive --
// a collection, two tags, one child note, and a file when the item has none --
// and nothing is ever deleted, including when the user later says "not for me".
//
// That file is the only thing this writes onto an item the user already had,
// and it is here because a paper with no pages is not a paper to anything
// downstream: `reader` has nothing to read, no keynote is written, and
// `/ideate` goes on working from whatever `/new-project` found. See
// `ensureFile`.
//
// The decisions about what an item looks like are in libraryPlan.ts, where a
// test can hold them still. What is left here is the part that needs the app.

import { markdownToNoteHtml } from "../agent/markdown";
import { venueFolderName } from "./venueFolder.ts";
import { errorMessage, later, setLibrary } from "../agent/util";
import {
  LIBRARY_PARENT,
  NOTE_TITLE,
  collectionTreeIds,
  creatorFor,
  fieldsFor,
  heldByProject,
  itemTypeFor,
  lookupIdentifier,
  noteDate,
  paperIdentity,
  pdfUrlsFor,
  provenanceNote,
  tagsFor,
} from "./libraryPlan";
import type { KeptPaper } from "./libraryPlan";

export interface FiledPaper {
  paperId: string;
  title: string;
  itemKey: string;
  /** False when the paper was already in the library and was only filed. */
  created: boolean;
  /** True when a file is attached: the difference between readable and not. */
  hasFile: boolean;
  /** True when that file is a PDF or an EPUB, rather than a web snapshot. */
  hasPdf: boolean;
  /** How the metadata was got, for the report: a lookup, or the digest's row. */
  how: "lookup" | "metadata" | "already";
}

export interface FilingResult {
  /**
   * "Research Studio / Agent gaps", or "Research Studio / Agent gaps (ICML
   * 2026)" when some of the batch went into venue folders under it, for the
   * sentence the window shows.
   */
  collectionPath: string;
  filed: FiledPaper[];
  failures: Array<{ paperId: string; title: string; message: string }>;
}

type AnyCollection = Zotero.Collection & { id: number; name: string; libraryID: number };

function userLibraryId(): number {
  return (Zotero.Libraries as unknown as { userLibraryID: number }).userLibraryID;
}

/**
 * The collection, made if it is not there.
 *
 * Matched by name under the same parent, which is what the user sees and what
 * they would rename. A renamed collection means a new one is made rather than
 * the old one hijacked: Paperly does not own the user's shelves, and silently
 * refilling a collection they deliberately renamed would be worse than an
 * extra one they can see and merge.
 */
async function collectionNamed(
  libraryID: number,
  name: string,
  parent: AnyCollection | null,
): Promise<AnyCollection> {
  const siblings = (
    parent
      ? Zotero.Collections.getByParent(parent.id)
      : Zotero.Collections.getByLibrary(libraryID)
  ) as AnyCollection[];
  const found = (siblings || []).find((collection) => collection.name === name);
  if (found) {
    return found;
  }
  const collection = new Zotero.Collection() as AnyCollection;
  (collection as unknown as { libraryID: number }).libraryID = libraryID;
  collection.name = name;
  if (parent) {
    (collection as unknown as { parentID: number }).parentID = parent.id;
  }
  await collection.saveTx();
  return collection;
}

/** A top-level, undeleted, regular item, or null. */
function usable(item: Zotero.Item | false | null): Zotero.Item | null {
  if (!item || item.deleted || !item.isRegularItem()) {
    return null;
  }
  return item.isTopLevelItem() ? item : null;
}

/** The item that key names in that library, or false. */
const itemByKey = async (libraryID: number, key: string): Promise<Zotero.Item | false> =>
  (await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key)) as Zotero.Item | false;

/**
 * The item a recorded key names, if the user still has it.
 *
 * `usable` is the same rule the duplicate check uses, so "the user has this
 * item" means one thing across the feature: an item in the Bin is not on the
 * shelf, and neither is a key that resolves to nothing. Null when the lookup
 * cannot be made at all, which the caller treats as "do not correct anything".
 */
export async function liveItem(itemKey: string): Promise<Zotero.Item | null> {
  if (!itemKey.trim()) {
    return null;
  }
  try {
    return usable(await itemByKey(userLibraryId(), itemKey.trim()));
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
}

/** The collection at `Research Studio / <project>`, or null. Never made here. */
function filingCollection(libraryID: number, projectName: string): AnyCollection | null {
  const named = (siblings: AnyCollection[], name: string): AnyCollection | null =>
    (siblings || []).find((collection) => collection.name === name) ?? null;
  const parent = named(
    Zotero.Collections.getByLibrary(libraryID) as AnyCollection[],
    LIBRARY_PARENT,
  );
  if (!parent) {
    return null;
  }
  return named(
    Zotero.Collections.getByParent(parent.id) as AnyCollection[],
    projectName || "Untitled project",
  );
}

/**
 * Every collection id the project reaches: its own, and the venue folders
 * underneath it.
 *
 * Read once per call rather than per paper -- the tree is the same for all of
 * them, and `getByParent` is a cache lookup each time.
 */
function projectTreeIds(collection: AnyCollection): Set<number> {
  return collectionTreeIds(collection.id, (id) =>
    ((Zotero.Collections.getByParent(id) || []) as AnyCollection[]).map((child) => child.id),
  );
}

const inCollectionTree = (item: Zotero.Item, treeIds: ReadonlySet<number>): boolean =>
  heldByProject(item.getCollections() as number[], treeIds);

/**
 * What the library says about every paper the state claims to have filed:
 * the key of the item sitting in `Research Studio / <project>` or in one of
 * its venue folders, or null.
 *
 * Null for the whole call -- not an empty map -- when the library cannot be
 * addressed. The difference matters more than anything else here: an empty
 * answer would read as "the user deleted all of it" and erase the bookkeeping
 * for items that are sitting right there. The same care runs per paper: a
 * lookup that throws leaves that paper's link alone.
 *
 * A missing collection is a real answer, not a failure: if
 * `Research Studio / <project>` is not there, the project holds nothing. That
 * does mean renaming the collection in the library clears the project's
 * markers -- the papers stay exactly where they are, and the next "Add N kept
 * papers" files them into a collection with the old name again.
 *
 * A paper with no `item_key` is looked up by identity instead, the same way
 * filing looks for a duplicate. Those rows were written before the column
 * existed; found, the key is reported so the caller can write it down once and
 * never search for that paper again.
 */
export async function filedItemVerdicts(
  papers: readonly KeptPaper["paper"][],
  projectName: string,
): Promise<Map<string, string | null> | null> {
  if (!papers.length) {
    return new Map();
  }
  let libraryID: number;
  try {
    libraryID = userLibraryId();
  } catch {
    return null;
  }
  if (typeof libraryID !== "number") {
    return null;
  }
  let collection: AnyCollection | null;
  try {
    collection = filingCollection(libraryID, projectName);
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
  // A venue sweep files into `<project> / ICML 2026`, so the question is
  // whether the item is anywhere in the project's tree, not whether it is in
  // the one collection at the top of it.
  let treeIds: ReadonlySet<number> = new Set<number>();
  if (collection) {
    try {
      treeIds = projectTreeIds(collection);
    } catch (error) {
      Zotero.logError(error as Error);
      return null;
    }
  }
  const verdicts = new Map<string, string | null>();
  for (const paper of papers) {
    if (!collection) {
      verdicts.set(paper.id, null);
      continue;
    }
    try {
      const key = paper.itemKey.trim();
      const item = key
        ? usable(await itemByKey(libraryID, key))
        : await alreadyInLibrary(libraryID, paper);
      verdicts.set(paper.id, item && inCollectionTree(item, treeIds) ? item.key : null);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
  return verdicts;
}

/**
 * The paper, if the user already has it.
 *
 * In the order the answers can be trusted. The Zotero key is certain -- the
 * paper came out of this library, which is how every seed paper of a project
 * gets in. A DOI is an identifier. An arXiv id in `archiveID` or in the item's
 * URL is an identifier that a different importer may have put in a different
 * field. An exact title is the last resort and the only guess, and it is a
 * cheap one to get wrong in the safe direction: filing one item twice in the
 * same collection does nothing, while a missed match makes a duplicate.
 */
async function alreadyInLibrary(
  libraryID: number,
  paper: KeptPaper["paper"],
): Promise<Zotero.Item | null> {
  if (paper.source === "library" && paper.sourceId) {
    const byKey = usable(
      (await Zotero.Items.getByLibraryAndKeyAsync(libraryID, paper.sourceId)) as Zotero.Item | false,
    );
    if (byKey) {
      return byKey;
    }
  }
  const { doi, arxivId } = paperIdentity(paper.source, paper.sourceId, paper.url);
  const attempts: Array<[string, string, string]> = [];
  if (doi) {
    attempts.push(["DOI", "is", doi]);
  }
  if (arxivId) {
    attempts.push(["archiveID", "contains", arxivId]);
    attempts.push(["url", "contains", arxivId]);
  }
  if (paper.title) {
    attempts.push(["title", "is", paper.title]);
  }
  for (const [field, operator, value] of attempts) {
    try {
      const search = new Zotero.Search();
      (search as unknown as { libraryID: number }).libraryID = libraryID;
      // The typings enumerate the conditions and operators they knew about;
      // these are ordinary item fields, which the search layer takes by name.
      (search.addCondition as unknown as (c: string, o: string, v: string) => void)(
        field,
        operator,
        value,
      );
      const ids = (await search.search()) as number[];
      for (const item of (await Zotero.Items.getAsync(ids)) as Zotero.Item[]) {
        const top = usable(item);
        if (top) {
          return top;
        }
      }
    } catch (error) {
      // A field this build's search does not know is not a reason to stop
      // looking, or to refuse to file the paper.
      Zotero.debug(`Research Studio: lookup by ${field} failed: ${errorMessage(error)}`);
    }
  }
  return null;
}

/** True when this item already carries the note, so a second filing adds none. */
function hasProvenanceNote(item: Zotero.Item): boolean {
  const notes = (item.getNotes() || []) as number[];
  for (const id of notes) {
    const note = Zotero.Items.get(id) as Zotero.Item | false;
    if (note && String(note.getNoteTitle?.() ?? "").trim() === NOTE_TITLE) {
      return true;
    }
  }
  return false;
}

async function attachNote(item: Zotero.Item, libraryID: number, markdown: string): Promise<void> {
  if (hasProvenanceNote(item)) {
    return;
  }
  const note = new Zotero.Item("note");
  setLibrary(note, libraryID);
  note.parentID = item.id;
  note.setNote(markdownToNoteHtml(markdown, NOTE_TITLE));
  await note.saveTx();
}

/* ------------------------------------------------- the file, and the PDF */

/**
 * Zotero's "Add Item by Identifier", driven from here.
 *
 * `Zotero.Translate.Search` is untyped in zotero-types, so the shape this file
 * relies on is written out. `saveAttachments` is the whole point: the
 * translator brings the open-access file down with the metadata, which is how
 * the toolbar's own lookup ends up with a "Preprint PDF" under the item, and
 * the only way a paper this surface files can be read afterwards.
 */
interface TranslateSearch {
  setIdentifier(identifier: Record<string, string>): void;
  setTranslator(translators: unknown): void;
  getTranslators(): Promise<unknown>;
  translate(options: {
    libraryID: number;
    collections: number[] | false;
    saveAttachments: boolean;
  }): Promise<Array<{ id: number; key: string }>>;
}

/** Somebody else's service, inside a click the user is waiting on. */
const LOOKUP_TIMEOUT_MS = 120_000;

/**
 * How long one paper may spend getting a file, over all the tries together.
 *
 * Per-step caps alone are not enough: three steps at two minutes each, across
 * the handful of papers one card names, runs past the ten minutes the CLI
 * waits for a tool and takes the whole flow down with it -- the same shape as
 * the arXiv back-off that once hung `/read` for an hour. A paper that has cost
 * two minutes and produced no file is a paper to report, not to keep trying.
 */
const FILE_BUDGET_MS = 120_000;

async function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let cancel: (() => void) | null = null;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        cancel = later(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`)), ms);
      }),
    ]);
  } finally {
    (cancel as (() => void) | null)?.();
  }
}

/** Every attachment of the item, skipping the ids that no longer resolve. */
function attachmentsOf(item: Zotero.Item): Zotero.Item[] {
  try {
    const found: Zotero.Item[] = [];
    for (const id of (item.getAttachments() as number[]) || []) {
      const attachment = Zotero.Items.get(id) as Zotero.Item | false;
      if (attachment) {
        found.push(attachment);
      }
    }
    return found;
  } catch (error) {
    Zotero.logError(error as Error);
    return [];
  }
}

/** True when the item has a file a reader could open, snapshots included. */
export function hasReadableFile(item: Zotero.Item): boolean {
  return attachmentsOf(item).some((attachment) => attachment.isFileAttachment?.());
}

/**
 * True when the item has the kind of file `read_pages` can page through.
 *
 * A web snapshot is a file attachment and is not one of these. The difference
 * matters twice: the lookup often saves a snapshot and no PDF -- that is what
 * `saveAttachments` does with a publisher's landing page -- and asking only
 * "is there a file" then answers yes and stops Paperly fetching the PDF that
 * is sitting one link away. Measured on a real project: an Elsevier DOI
 * resolved, the item landed, and nothing readable came with it.
 */
export function hasFullTextFile(item: Zotero.Item): boolean {
  return attachmentsOf(item).some(
    (attachment) => attachment.isPDFAttachment?.() || attachment.isEPUBAttachment?.(),
  );
}

/** The item a lookup produced, or null when there was nothing to look up. */
async function importByIdentifier(
  paper: KeptPaper["paper"],
  libraryID: number,
): Promise<Zotero.Item | null> {
  const identifier = lookupIdentifier(paper);
  if (!identifier) {
    return null;
  }
  try {
    const global = Zotero as unknown as { Translate: { Search: new () => TranslateSearch } };
    const translate = new global.Translate.Search();
    translate.setIdentifier(identifier as unknown as Record<string, string>);
    // Lenient about translators, the way Zotero's own lookup is.
    translate.setTranslator(await translate.getTranslators());
    const saved = await withTimeout(
      translate.translate({ libraryID, collections: false, saveAttachments: true }),
      LOOKUP_TIMEOUT_MS,
      "The identifier lookup",
    );
    return saved.length ? ((Zotero.Items.get(saved[0].id) as Zotero.Item | false) || null) : null;
  } catch (error) {
    // A translator having a bad day is not a reason to file nothing: the
    // metadata path below still gets the paper onto the shelf.
    Zotero.logError(error as Error);
    return null;
  }
}

/** One PDF from a link Paperly can name. True when it landed. */
async function attachPdf(
  item: Zotero.Item,
  url: string,
  libraryID: number,
  timeoutMs: number,
): Promise<boolean> {
  try {
    await withTimeout(
      (
        Zotero.Attachments as unknown as {
          importFromURL(options: Record<string, unknown>): Promise<Zotero.Item>;
        }
      ).importFromURL({
        libraryID,
        url,
        parentItemID: item.id,
        contentType: "application/pdf",
        title: "Preprint PDF",
      }),
      timeoutMs,
      "The PDF download",
    );
    return true;
  } catch (error) {
    // The item is worth keeping without the file; the report says which ones
    // have no pages to read.
    Zotero.logError(error as Error);
    return false;
  }
}

/**
 * Paperly's own menu item, "Find Available PDF", driven from here.
 *
 * The last step, and the only one that can reach a paper whose publisher is
 * not a preprint server: the app walks the item's DOI and URL, then asks the
 * open-access index, and attaches the first file that really is a PDF or an
 * EPUB (`FIND_AVAILABLE_FILE_TYPES`). Nothing of the user's goes out with it
 * -- the request carries the paper's DOI and nothing else -- and it is the
 * same code path as the right-click the user would otherwise do by hand.
 *
 * `canFindFileForItem` is the app's own guard: no DOI and no URL means there
 * is nothing to resolve, and it also refuses an item that already has a file.
 */
async function findAvailableFile(item: Zotero.Item, timeoutMs: number): Promise<boolean> {
  const attachments = Zotero.Attachments as unknown as {
    canFindFileForItem?(item: Zotero.Item): boolean;
    addAvailableFile(item: Zotero.Item): Promise<Zotero.Item | false>;
  };
  try {
    if (attachments.canFindFileForItem && !attachments.canFindFileForItem(item)) {
      return false;
    }
    const saved = await withTimeout(
      attachments.addAvailableFile(item),
      timeoutMs,
      "Find Available PDF",
    );
    return Boolean(saved);
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/**
 * Makes sure the paper can actually be read, whichever way the item got here.
 *
 * This runs on every path, not just the one that builds an item from the
 * digest's metadata. That was the hole: a lookup that resolved the record but
 * brought no PDF left an item nothing downstream could use, and Paperly tried
 * nothing further -- no link, no resolver -- because the metadata path was the
 * only one that ever asked for a file. An item with no pages is not a paper
 * for `reader`, `/read` or `/ideate`; it is a row that looks like one.
 *
 * Additive, like everything else here: it adds an attachment and touches no
 * field, no tag and no file the user already had.
 *
 * Exported because the gate takes a second route to the same question: a card
 * that names a paper already filed never reaches `fileKeptPapers`, and that
 * paper is exactly the one a flow is about to ask `reader` to open.
 */
export async function ensureItemFile(item: Zotero.Item, paper: KeptPaper["paper"]): Promise<void> {
  if (hasFullTextFile(item)) {
    return;
  }
  const libraryID = (item as unknown as { libraryID: number }).libraryID;
  const until = Date.now() + FILE_BUDGET_MS;
  const left = () => until - Date.now();
  for (const url of pdfUrlsFor(paper)) {
    if (left() <= 0) {
      return;
    }
    if (await attachPdf(item, url, libraryID, left())) {
      return;
    }
  }
  if (left() > 0) {
    await findAvailableFile(item, left());
  }
}

/**
 * Files every paper, and keeps going when one of them fails.
 *
 * One bad row -- a field this Zotero build will not take, a title that matches
 * something strange -- must not cost the user the other six. What failed is
 * named in the result and said out loud in the window.
 */
export async function fileKeptPapers(
  projectName: string,
  papers: KeptPaper[],
  flowNames: Record<string, string>,
): Promise<FilingResult> {
  const libraryID = userLibraryId();
  const parent = await collectionNamed(libraryID, LIBRARY_PARENT, null);
  const collection = await collectionNamed(libraryID, projectName || "Untitled project", parent);
  const base = `${LIBRARY_PARENT} / ${collection.name}`;
  const result: FilingResult = { collectionPath: base, filed: [], failures: [] };

  // A conference is read over several sweeps, so its folder is found or made
  // once and reused: asking for it per paper would be a Zotero lookup each
  // time, and a creation race the first time.
  const venueCollections = new Map<string, AnyCollection>();
  const usedVenues = new Set<string>();
  const venueCollection = async (name: string): Promise<AnyCollection> => {
    const held = venueCollections.get(name);
    if (held) {
      return held;
    }
    const made = await collectionNamed(libraryID, name, collection);
    venueCollections.set(name, made);
    return made;
  };

  for (const { paper, candidate } of papers) {
    try {
      const flowName = flowNames[candidate.flow] || "";
      const tags = tagsFor(flowName);
      let item = await alreadyInLibrary(libraryID, paper);
      let how: FiledPaper["how"] = item ? "already" : "metadata";
      if (!item) {
        // The lookup first, because it is the only path that brings the PDF,
        // and a paper filed without one cannot be read by anything downstream.
        item = await importByIdentifier(paper, libraryID);
        how = item ? "lookup" : "metadata";
      }
      if (!item) {
        const fresh = new Zotero.Item(itemTypeFor(paper, candidate.label));
        setLibrary(fresh, libraryID);
        for (const [field, value] of Object.entries(fieldsFor(paper, candidate.label))) {
          try {
            fresh.setField(field, value);
          } catch (error) {
            // A field the chosen item type does not have is dropped, not fatal.
            Zotero.debug(`Research Studio: ${field} not set: ${errorMessage(error)}`);
          }
        }
        fresh.setCreators(paper.authors.map(creatorFor) as never);
        item = fresh;
      }
      const created = how !== "already";
      for (const tag of tags) {
        item.addTag(tag);
      }
      // A paper a venue accepted goes in that venue's folder; everything else
      // stays at the top of the project, where it has always gone.
      const venue = venueFolderName(paper, candidate);
      const target = venue ? await venueCollection(venue) : collection;
      if (venue) {
        usedVenues.add(venue);
      }
      item.addToCollection(target.id);
      await item.saveTx();
      // Including the paper the user already had: an item they saved for its
      // metadata is still an item `/read` cannot open, and the whole point of
      // filing it here is that a flow is about to try.
      await ensureItemFile(item, paper);
      const note = provenanceNote(paper, candidate, flowName, noteDate(candidate.runAt));
      await attachNote(item, libraryID, note.markdown);
      result.filed.push({
        paperId: paper.id,
        title: paper.title,
        itemKey: item.key,
        created,
        how,
        hasFile: hasReadableFile(item),
        hasPdf: hasFullTextFile(item),
      });
    } catch (error) {
      result.failures.push({
        paperId: paper.id,
        title: paper.title,
        message: errorMessage(error),
      });
    }
  }
  // Naming the venues is the difference between "it went in the project" and
  // "I can find it": the user who swept two conferences this week needs to
  // know which folder this batch landed in.
  if (usedVenues.size) {
    result.collectionPath = `${base} (${[...usedVenues].sort().join(", ")})`;
  }
  return result;
}
