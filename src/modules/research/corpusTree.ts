// All papers, as folders: every project, and inside it the days its runs
// scored something.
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
// Pure: no React, no Zotero, no Intl. The grouping and the order are decided
// here where a test can hold them still; the view formats the labels, because
// how a date is written is the user's machine's business.

import type { CorpusEntry } from "./types";

/** One day's worth of one project's scored papers. */
export interface DayGroup {
  /** `2026-12-06`, local time, or `""` when the run's time was never recorded. */
  key: string;
  /** The newest run in the group, for ordering and for the label. 0 if undated. */
  at: number;
  entries: CorpusEntry[];
  kept: number;
}

/** One project, and its days. */
export interface ProjectGroup {
  projectId: string;
  /** The project's name, or `""` when the state has a row for a project it no longer lists. */
  name: string;
  days: DayGroup[];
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

/** The id a folder's open/closed state is remembered under, while the window is up. */
export function folderId(projectId: string, day?: string): string {
  return day === undefined ? projectId : `${projectId}/${day}`;
}

/**
 * The tree the view draws.
 *
 * Ordering is the whole point of the grouping, so it is fixed here:
 *
 * - Projects by their newest run, newest first. Not alphabetically: the
 *   project that ran this morning is the one being watched, and it should not
 *   sit below one that has not run since October because of its name.
 * - Days newest first, and the undated group last, because it is a remainder
 *   rather than a date.
 * - Papers inside a day by score, highest first -- the same order the flat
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
  const byProject = new Map<string, Map<string, DayGroup>>();
  for (const entry of entries) {
    const projectId = entry.candidate.projectId;
    let days = byProject.get(projectId);
    if (!days) {
      days = new Map();
      byProject.set(projectId, days);
    }
    const key = dayKey(entry.candidate.runAt);
    const day = days.get(key);
    if (!day) {
      days.set(key, {
        key,
        at: key ? entry.candidate.runAt : 0,
        entries: [entry],
        kept: entry.kept === true ? 1 : 0,
      });
      continue;
    }
    day.entries.push(entry);
    day.at = Math.max(day.at, key ? entry.candidate.runAt : 0);
    day.kept += entry.kept === true ? 1 : 0;
  }

  const groups: ProjectGroup[] = [];
  for (const [projectId, days] of byProject) {
    const ordered = [...days.values()].sort((a, b) => {
      if (!a.key !== !b.key) {
        return a.key ? -1 : 1;
      }
      return b.at - a.at;
    });
    for (const day of ordered) {
      day.entries.sort((a, b) => b.candidate.score - a.candidate.score);
    }
    groups.push({
      projectId,
      name: names.get(projectId) ?? "",
      days: ordered,
      papers: ordered.reduce((count, day) => count + day.entries.length, 0),
      kept: ordered.reduce((count, day) => count + day.kept, 0),
      at: ordered.reduce((newest, day) => Math.max(newest, day.at), 0),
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
