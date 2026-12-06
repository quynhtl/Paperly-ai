// Which scored rows the window draws, out of everything a project has scored.
//
// Pure: it is a choice about rows, and the choice is worth testing without a
// database or a window.

import type { CandidateRecord } from "./types";

/**
 * What Paperly recorded about one run of a scoring flow, as this module needs
 * it. The full record is `ScoringRun` in types.ts.
 */
export interface RunMark {
  flow: string;
  runAt: number;
  /** Only a run that finished speaks for its flow. See `newestRunPerFlow`. */
  status: string;
}

/**
 * The newest scoring run of each flow, and nothing else.
 *
 * Before this, the window drew `runAt === max(runAt)` across the whole project,
 * so Daily digest, Weekly citations and Conference sweep all showed whichever
 * run had happened last. Three flows that look for different things -- what
 * appeared today, who cited the core papers, what a venue accepted -- showed
 * one list between them, and the two that had not run were showing someone
 * else's answer.
 *
 * `runs` is what Paperly recorded when it *started* each run, and it is what
 * makes an empty run visible. A run whose rows were all dropped by the noise
 * gate -- or that found nothing at all -- leaves no candidate behind, so
 * without this the newest run of that flow would still be the run before it,
 * and the window would draw yesterday's digest while the Coordinator said "no
 * papers today". Measured on a real project: a 12:54 run wrote two rows,
 * dropped both, and the window went on showing the one paper from 12:35.
 *
 * Only a run that finished counts. A run that failed or was stopped did not
 * reach an answer, and letting it replace the last good digest with an empty
 * pane would turn one bad run into a day with no digest. A failure is reported
 * in the run pane, loudly; the digest goes on showing the last run that had
 * something to say.
 *
 * A row with no flow belongs to no run of any flow and is left out. Those are
 * rows written before Paperly recorded which flow wrote them; putting them
 * under a flow would be a guess, and a guess here reads exactly like a fact.
 * They are still in the state, `get_candidates` still returns them, and the
 * window's All papers view shows them, so nothing is lost by leaving them out
 * of a flow's digest.
 */
export function newestRunPerFlow(
  candidates: CandidateRecord[],
  runs: RunMark[] = [],
): CandidateRecord[] {
  const newest = new Map<string, number>();
  const note = (flow: string, runAt: number) => {
    if (!flow) {
      return;
    }
    const seen = newest.get(flow);
    if (seen === undefined || runAt > seen) {
      newest.set(flow, runAt);
    }
  };
  for (const candidate of candidates) {
    note(candidate.flow, candidate.runAt);
  }
  for (const mark of runs) {
    if (mark.status === "done") {
      note(mark.flow, mark.runAt);
    }
  }
  return candidates.filter(
    (candidate) => Boolean(candidate.flow) && newest.get(candidate.flow) === candidate.runAt,
  );
}

/** One paper in the project's corpus: its latest score, and how often it was scored. */
export interface CorpusRow {
  /** The most recent scoring of this paper, whichever flow did it. */
  candidate: CandidateRecord;
  /** How many runs have scored it. More than one means it kept coming back. */
  times: number;
}

/**
 * Every paper the project has ever scored, once each, newest scoring first.
 *
 * The digest is deliberately one run: what is new since the last one. That
 * makes it useless as a place to find a paper again -- the next run replaces
 * it, and a row written before Paperly recorded flows shows in no digest at
 * all. This is the other view: the whole corpus, in the order it was found,
 * with no run and no flow filtering it.
 *
 * One row per paper rather than per scoring, because the user is looking for
 * the paper; `times` is what is left of the repeats.
 */
export function latestPerPaper(candidates: CandidateRecord[]): CorpusRow[] {
  const rows = new Map<string, CorpusRow>();
  for (const candidate of candidates) {
    const seen = rows.get(candidate.paperId);
    if (!seen) {
      rows.set(candidate.paperId, { candidate, times: 1 });
      continue;
    }
    seen.times += 1;
    if (candidate.runAt > seen.candidate.runAt) {
      seen.candidate = candidate;
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.candidate.runAt - a.candidate.runAt || b.candidate.score - a.candidate.score,
  );
}

/* --------------------------------------------- what the user said about it */

/**
 * A paper's verdict, read from the two sets of ids the feedback table keeps.
 *
 * Three answers, not two. A paper nobody has judged is **undecided**, and that
 * is a state the window can get back to: Undo deletes the feedback row rather
 * than writing `kept = 0`, because "I was wrong to keep this" and "this is not
 * for me" are different answers and only the second one should train the next
 * recommendation. Turning an undo into a drop would quietly teach the opposite
 * of what the user meant.
 *
 * A keep outranks a drop if both are somehow recorded: the store writes one row
 * per paper, so that can only come of two ids colliding, and the kinder reading
 * of a collision is the one that keeps the paper on screen.
 */
export function verdictFor(
  sourceId: string,
  positives: ReadonlySet<string>,
  negatives: ReadonlySet<string>,
): boolean | null {
  if (positives.has(sourceId)) {
    return true;
  }
  if (negatives.has(sourceId)) {
    return false;
  }
  return null;
}

/**
 * Writes a verdict into a list of rows the window is already drawing.
 *
 * Shared because there are two lists -- this flow's digest and the whole
 * corpus -- and the same paper can be sitting in both. `recordDigestFeedback`
 * updated only the digest, so a Keep pressed in the All papers view changed
 * nothing on screen, and the batch card went on offering a count from the last
 * time the corpus was rebuilt. Both lists, every time, or the two disagree.
 *
 * `kept: null` is an undo. Rows carrying a `times` count keep it: the verdict
 * is not a scoring.
 */
export function applyVerdict<Row extends { paper: { id: string }; kept: boolean | null }>(
  rows: Row[],
  paperId: string,
  kept: boolean | null,
): Row[] {
  return rows.map((row) => (row.paper.id === paperId ? { ...row, kept } : row));
}
