// Which scored rows the window draws, out of everything a project has scored.
//
// Pure: it is a choice about rows, and the choice is worth testing without a
// database or a window.

import type { CandidateRecord } from "./types";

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
 * A row with no flow belongs to no run of any flow and is left out. Those are
 * rows written before Paperly recorded which flow wrote them; putting them
 * under a flow would be a guess, and a guess here reads exactly like a fact.
 * They are still in the state, and `get_candidates` still returns them, so
 * nothing stops being deduplicated against.
 */
export function newestRunPerFlow(candidates: CandidateRecord[]): CandidateRecord[] {
  const newest = new Map<string, number>();
  for (const candidate of candidates) {
    if (!candidate.flow) {
      continue;
    }
    const seen = newest.get(candidate.flow);
    if (seen === undefined || candidate.runAt > seen) {
      newest.set(candidate.flow, candidate.runAt);
    }
  }
  return candidates.filter(
    (candidate) => Boolean(candidate.flow) && newest.get(candidate.flow) === candidate.runAt,
  );
}
