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
// a collection, two tags, one child note -- and nothing is ever deleted,
// including when the user later says "not for me".
//
// The decisions about what an item looks like are in libraryPlan.ts, where a
// test can hold them still. What is left here is the part that needs the app.

import { markdownToNoteHtml } from "../agent/markdown";
import { errorMessage, later, setLibrary } from "../agent/util";
import {
  LIBRARY_PARENT,
  NOTE_TITLE,
  creatorFor,
  fieldsFor,
  itemTypeFor,
  lookupIdentifier,
  noteDate,
  paperIdentity,
  pdfUrlFor,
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
  /** How the metadata was got, for the report: a lookup, or the digest's row. */
  how: "lookup" | "metadata" | "already";
}

export interface FilingResult {
  /** "Research Studio / Agent gaps", for the sentence the window shows. */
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

/** True when the item has a file a reader could open. */
export function hasReadableFile(item: Zotero.Item): boolean {
  try {
    for (const id of (item.getAttachments() as number[]) || []) {
      const attachment = Zotero.Items.get(id) as Zotero.Item | false;
      if (attachment && attachment.isFileAttachment?.()) {
        return true;
      }
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }
  return false;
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

/** One open-access PDF, for an item built from the digest's own metadata. */
async function attachPdf(item: Zotero.Item, paper: KeptPaper["paper"], libraryID: number): Promise<void> {
  const url = pdfUrlFor(paper);
  if (!url) {
    return;
  }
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
      LOOKUP_TIMEOUT_MS,
      "The PDF download",
    );
  } catch (error) {
    // The item is worth keeping without the file; the report says which ones
    // have no pages to read.
    Zotero.logError(error as Error);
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
  const result: FilingResult = {
    collectionPath: `${LIBRARY_PARENT} / ${collection.name}`,
    filed: [],
    failures: [],
  };

  for (const { paper, candidate } of papers) {
    try {
      const flowName = flowNames[candidate.flow] || "";
      const tags = tagsFor(flowName);
      let item = await alreadyInLibrary(libraryID, paper);
      let how: FiledPaper["how"] = item ? "already" : "metadata";
      let fetchFile = false;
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
        fetchFile = true;
      }
      const created = how !== "already";
      for (const tag of tags) {
        item.addTag(tag);
      }
      item.addToCollection(collection.id);
      await item.saveTx();
      if (fetchFile) {
        await attachPdf(item, paper, libraryID);
      }
      const note = provenanceNote(paper, candidate, flowName, noteDate(candidate.runAt));
      await attachNote(item, libraryID, note.markdown);
      result.filed.push({
        paperId: paper.id,
        title: paper.title,
        itemKey: item.key,
        created,
        how,
        hasFile: hasReadableFile(item),
      });
    } catch (error) {
      result.failures.push({
        paperId: paper.id,
        title: paper.title,
        message: errorMessage(error),
      });
    }
  }
  return result;
}
