// All papers, as folders: every project, and inside it the venues it swept and
// the days its other runs scored something.
//
// The flat list was right while All papers meant "this project's corpus": one
// row per paper, newest scoring first. It stopped being right at a hundred and
// twenty-five rows across four projects, where "what came in on the sixth" and
// "what is in the other project" are both questions a flat list answers by
// scrolling. The user asked for folders, by project and by a named day.
//
// A day, not a run. Two flows running the same morning are one morning to the
// person reading, and a folder per run makes three folders out of one day's
// work. The flow a row came from is still on the row.
//
// A conference is not a day either. `venue_program` has no cursor, so one
// venue is read a few dozen papers at a time over several runs with different
// `match` words; by day, ICML 2026 ends up scattered across the calendar in
// pieces nobody can count. By venue, the pieces add up, which is the whole
// reason to sweep a second time. Venue folders and day folders sit side by
// side, ordered by the same clock: whichever ran most recently is on top.
//
// Pure: no React, no Zotero, no Intl. The grouping and the order are decided
// here where a test can hold them still; the view formats the labels, because
// how a date is written is the user's machine's business.

import type { CorpusEntry } from "./types";
import { venueFolderName } from "./venueFolder.ts";

/** One folder inside a project: a venue it swept, or a day it scored on. */
export interface FolderGroup {
  kind: "venue" | "day";
  /**
   * The venue's name for a venue folder; `2026-12-06` in local time for a day,
   * or `""` when the run's time was never recorded.
   */
  key: string;
  /** The newest run in the group, for ordering and for a day's label. 0 if undated. */
  at: number;
  entries: CorpusEntry[];
  kept: number;
}

/** One project, and its folders. */
export interface ProjectGroup {
  projectId: string;
  /** The project's name, or `""` when the state has a row for a project it no longer lists. */
  name: string;
  folders: FolderGroup[];
  papers: number;
  kept: number;
  /** The newest run anywhere in the project, which is what the project is sorted by. */
  at: number;
}

/**
 * The day a run belongs to, in the reader's own time zone.
 *
 * Local, deliberately: a run at eleven at night is that night's run to the
 * person who started it, whatever UTC calls it. `""` for a row with no
 * recorded time -- those predate Paperly recording one, and the view gathers
 * them under their own heading rather than guessing a date for them.
 */
export function dayKey(at: number): string {
  if (!at || !Number.isFinite(at)) {
    return "";
  }
  const date = new Date(at);
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The key a folder is held under inside its project, which is also what keeps
 * a venue and a day apart.
 *
 * Prefixed rather than trusted to differ: nothing stops a conference from
 * being called "2026-12-06", and two folders sharing a key would merge one
 * into the other silently.
 */
export function folderKey(group: Pick<FolderGroup, "kind" | "key">): string {
  return group.kind === "venue" ? `venue:${group.key}` : group.key;
}

/** The id a folder's open/closed state is remembered under, while the window is up. */
export function folderId(projectId: string, folder?: string): string {
  return folder === undefined ? projectId : `${projectId}/${folder}`;
}

/**
 * The tree the view draws.
 *
 * Ordering is the whole point of the grouping, so it is fixed here:
 *
 * - Projects by their newest run, newest first. Not alphabetically: the
 *   project that ran this morning is the one being watched, and it should not
 *   sit below one that has not run since October because of its name.
 * - Venue folders and day folders mixed together, newest run first, and the
 *   undated group last because it is a remainder rather than a date. Mixed,
 *   not venues-then-days: the user asked for one rule, and "what I ran last is
 *   at the top" is the rule the project list already follows. A venue swept
 *   again today rises back to the top, which is what a second sweep is for.
 * - Papers inside a folder by score, highest first -- the same order the flat
 *   list used within one run.
 *
 * A project the state has rows for but `projects` no longer names still gets a
 * folder, with an empty name for the view to label: losing a project record
 * should not make its papers unreachable.
 */
export function groupCorpus(
  entries: readonly CorpusEntry[],
  names: ReadonlyMap<string, string>,
): ProjectGroup[] {
  const byProject = new Map<string, Map<string, FolderGroup>>();
  for (const entry of entries) {
    const projectId = entry.candidate.projectId;
    let folders = byProject.get(projectId);
    if (!folders) {
      folders = new Map();
      byProject.set(projectId, folders);
    }
    const venue = venueFolderName(entry.paper, entry.candidate);
    const kind: FolderGroup["kind"] = venue ? "venue" : "day";
    const key = venue ?? dayKey(entry.candidate.runAt);
    // A venue folder is dated by its runs like any other, so a venue swept
    // again today sorts to the top; it just does not lose its name when it is.
    const at = kind === "venue" || key ? entry.candidate.runAt : 0;
    const id = folderKey({ kind, key });
    const folder = folders.get(id);
    if (!folder) {
      folders.set(id, {
        kind,
        key,
        at,
        entries: [entry],
        kept: entry.kept === true ? 1 : 0,
      });
      continue;
    }
    folder.entries.push(entry);
    folder.at = Math.max(folder.at, at);
    folder.kept += entry.kept === true ? 1 : 0;
  }

  const groups: ProjectGroup[] = [];
  for (const [projectId, folders] of byProject) {
    const ordered = [...folders.values()].sort((a, b) => {
      // The undated day is the only group with no clock, and it goes last
      // whatever it holds.
      const aDated = a.kind === "venue" || Boolean(a.key);
      const bDated = b.kind === "venue" || Boolean(b.key);
      if (aDated !== bDated) {
        return aDated ? -1 : 1;
      }
      if (a.at !== b.at) {
        return b.at - a.at;
      }
      // One sweep can write both kinds in the same moment: the venue it was
      // asked for, and the preprints it met on the way. The venue is what the
      // user asked for, so it goes first.
      if (a.kind !== b.kind) {
        return a.kind === "venue" ? -1 : 1;
      }
      return a.key.localeCompare(b.key);
    });
    for (const folder of ordered) {
      folder.entries.sort((a, b) => b.candidate.score - a.candidate.score);
    }
    groups.push({
      projectId,
      name: names.get(projectId) ?? "",
      folders: ordered,
      papers: ordered.reduce((count, folder) => count + folder.entries.length, 0),
      kept: ordered.reduce((count, folder) => count + folder.kept, 0),
      at: ordered.reduce((newest, folder) => Math.max(newest, folder.at), 0),
    });
  }
  return groups.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

/** Every paper in the tree, and how many of them the user kept. */
export function treeTotals(groups: readonly ProjectGroup[]): { papers: number; kept: number } {
  return {
    papers: groups.reduce((count, group) => count + group.papers, 0),
    kept: groups.reduce((count, group) => count + group.kept, 0),
  };
}
