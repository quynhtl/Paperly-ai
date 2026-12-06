// How far back a watching flow is about to look, and whether that is worth a
// word to the user before they start it.
//
// Pure: a question about two timestamps and a calendar. No window, no store.
//
// The problem it answers. `/daily-digest` covers everything since `lastDaily`,
// and every run stamps `lastDaily` again. Run it twice in one morning and the
// second run honestly reports that nothing appeared in nineteen minutes -- but
// the window shows an empty digest, which reads as "the digest is broken"
// rather than "you already read this". arXiv announces once a day, so a window
// shorter than a day is usually a window with nothing in it.
//
// Nothing here blocks a run. A flow the user asked for is a flow they get; the
// most this does is say what the run will cover, and offer a longer window.

import type { FlowId } from "./types";

/** The flows that read a window out of the watch profile. The rest ignore this. */
export type WatchingFlow = Extract<FlowId, "daily-digest" | "weekly-citations">;

export function watchingFlow(flow: FlowId): WatchingFlow | null {
  return flow === "daily-digest" || flow === "weekly-citations" ? flow : null;
}

/**
 * Under this much time since the last run, the window is short enough to be
 * worth mentioning. A day for the digest, because that is arXiv's announcement
 * cycle; three days for citations, which move slower still.
 */
const SHORT_WINDOW_MS: Record<WatchingFlow, number> = {
  "daily-digest": 20 * 60 * 60_000,
  "weekly-citations": 3 * 24 * 60 * 60_000,
};

/** The longer windows offered when the default one is short. */
export const COVERAGE_DAYS: Record<WatchingFlow, number[]> = {
  "daily-digest": [2, 7, 30],
  "weekly-citations": [14, 30, 90],
};

export interface CoverageChoice {
  /** Days back from now. */
  days: number;
  /** What Paperly puts after the command, read by the flow file. */
  argument: string;
}

export interface Coverage {
  flow: WatchingFlow;
  /** When this flow last ran, as the watch profile recorded it. */
  lastRunAt: number | null;
  /** How long the default window would be. Null when the flow has never run. */
  windowMs: number | null;
  /** True when that window is short enough that the run will probably find nothing. */
  short: boolean;
  /** Longer windows to offer instead; empty unless `short`. */
  choices: CoverageChoice[];
}

/** `YYYY-MM-DD` on the user's own clock: what the flow file asks for. */
export function isoDay(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The argument that asks a flow to cover a fixed number of days back. Spelled
 * as a date rather than "7 days", because the flow passes it on to search tools
 * that take a date, and a model doing that arithmetic is a model that can get
 * it wrong.
 */
export function sinceArgument(days: number, now: number): string {
  return `since ${isoDay(now - days * 24 * 60 * 60_000)}`;
}

export function coverageFor(
  flow: FlowId,
  stamps: { lastDaily: number | null; lastWeekly: number | null } | null,
  now: number,
): Coverage | null {
  const watching = watchingFlow(flow);
  if (!watching) {
    return null;
  }
  const lastRunAt =
    (watching === "daily-digest" ? stamps?.lastDaily : stamps?.lastWeekly) ?? null;
  if (!lastRunAt || lastRunAt > now) {
    // Never run, or a stamp from the future: the flow's own default (seven days
    // for the digest) is the right window, and there is nothing to warn about.
    return { flow: watching, lastRunAt: null, windowMs: null, short: false, choices: [] };
  }
  const windowMs = Math.max(0, now - lastRunAt);
  const short = windowMs < SHORT_WINDOW_MS[watching];
  return {
    flow: watching,
    lastRunAt,
    windowMs,
    short,
    choices: short
      ? COVERAGE_DAYS[watching].map((days) => ({ days, argument: sinceArgument(days, now) }))
      : [],
  };
}
