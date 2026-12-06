// What an approved `add_to_library` card is asking for, and what to report back
// once Paperly has acted on it.
//
// Until this file existed, allowing that card did nothing at all: the service
// only acted on `run_experiment` and `write_file`, and no agent in the tree has
// a tool that can put an item in the library (`mcp__paperly__*` reads it and
// adds notes, nothing more). So a digest could score a paper, the user could
// say yes, and the paper stayed outside -- which also meant `reader` could
// never read it, no keynote was ever written for it, and `/ideate` kept working
// from the handful of papers `/new-project` had read. The whole chain hung on
// this one missing step.
//
// Only the two ends of that step are here: reading the card's payload, and
// writing the sentence the Coordinator reports. What actually lands in the
// library is libraryPlan.ts (the identity, the item, the note) and library.ts
// (the Zotero calls) -- the same path the All papers button goes through, so a
// paper added by a gate and a paper added by a click are the same item.
//
// Pure on purpose -- no Zotero global (test/research/libraryAdd.test.mjs
// imports this file directly), so only erasable TypeScript here.

export interface AddOutcome {
  paperId: string;
  title: string;
  /** The Zotero item key, when something was saved. */
  itemKey: string;
  /** How it got there, for the report. */
  how: "lookup" | "metadata" | "already" | "failed";
  /** Whether a file is attached -- the difference between readable and not. */
  hasFile: boolean;
  /** Whether that file has pages: a PDF or an EPUB, not a web snapshot. */
  hasPdf: boolean;
  /** Why it failed, when it did. */
  problem: string;
}

/**
 * The paper ids an approved card is asking for.
 *
 * The card's payload is whatever the Coordinator wrote, so this accepts the
 * shapes it actually uses -- `paper_id`, `paper_ids`, or a `papers` array of
 * objects -- and ignores everything else. An empty list is an answer, not an
 * error: the service reports that the card named no paper it could act on,
 * which is far better than guessing one.
 */
export function paperIdsFrom(payload: Record<string, unknown> | undefined | null): string[] {
  const found: string[] = [];
  const push = (value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (text && !found.includes(text)) {
      found.push(text);
    }
  };
  const source = payload ?? {};
  push(source.paper_id);
  push(source.paperId);
  for (const key of ["paper_ids", "paperIds", "papers"]) {
    const value = source[key];
    if (!Array.isArray(value)) {
      continue;
    }
    for (const entry of value) {
      if (entry && typeof entry === "object") {
        const row = entry as Record<string, unknown>;
        push(row.paper_id ?? row.paperId ?? row.id);
      } else {
        push(entry);
      }
    }
  }
  return found;
}

/** The sentence the Coordinator reports, built only from what happened. */
export function summarize(outcomes: AddOutcome[]): string {
  if (!outcomes.length) {
    return (
      "The card named no paper id Paperly could act on, so nothing was added. " +
      "Ask again with `paper_ids` holding the ids upsert_paper or get_candidates returned."
    );
  }
  const saved = outcomes.filter((row) => row.how === "lookup" || row.how === "metadata");
  const already = outcomes.filter((row) => row.how === "already");
  const failed = outcomes.filter((row) => row.how === "failed");
  const withFile = saved.filter((row) => row.hasPdf);
  const lines: string[] = [];
  if (saved.length) {
    lines.push(
      `Added ${saved.length} paper${saved.length === 1 ? "" : "s"} to the library` +
        `, ${withFile.length} with the PDF attached` +
        `: ${saved.map((row) => `${row.title} (${row.itemKey})`).join("; ")}.`,
    );
  }
  if (already.length) {
    lines.push(`Already in the library: ${already.map((row) => `${row.title} (${row.itemKey})`).join("; ")}.`);
  }
  // Said for every item that landed, however it got there: an item with no
  // file is not a paper that can be read, and the whole chain downstream
  // treats a keynote as "this one has been read".
  const landed = [...saved, ...already];
  const noFile = landed.filter((row) => !row.hasFile);
  if (noFile.length) {
    lines.push(
      `No file for ${noFile.map((row) => row.itemKey).join(", ")} -- the metadata is there, but ` +
        "`reader` cannot read pages that were never downloaded. Say so rather than reading it.",
    );
  }
  // Told apart from "no file" because it reads differently rather than not at
  // all: `read_pages` hands out sections of the saved page, and a landing page
  // is mostly the abstract. A keynote written from one would look like a
  // keynote and be worth less than none.
  const snapshotOnly = landed.filter((row) => row.hasFile && !row.hasPdf);
  if (snapshotOnly.length) {
    lines.push(
      `Only a web snapshot for ${snapshotOnly.map((row) => row.itemKey).join(", ")} -- no PDF was ` +
        "available, so `read_pages` gives sections of a saved page rather than the paper's own " +
        "pages. Check it is the paper before writing a keynote from it.",
    );
  }
  if (failed.length) {
    lines.push(
      `Could not add ${failed.length}: ${failed.map((row) => `${row.title} -- ${row.problem}`).join("; ")}.`,
    );
  }
  return lines.join(" ");
}
