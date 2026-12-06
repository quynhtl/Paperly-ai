// When an unattended flow is due.
//
// Pure: a question about clocks and stamps, with no timer, no database and no
// window in it, so the awkward cases -- the hour that has not come round yet
// today, the app that was off when it did, the run that happened by hand an
// hour ago -- are decided here and tested here.
//
// Local time throughout. `dailyHour` is an hour on the user's own clock and
// `weeklyDay` is `Date.getDay()`'s numbering, because what the user set is
// "eight in the morning", not an offset from UTC. Every step walks the calendar
// with `setDate`/`setHours` rather than adding 86_400_000, so a day across a
// daylight-saving boundary is still one day and the run still lands at eight.

import type { FlowId } from "./types";

/** The only two flows a timer may start. See specs/research-scheduler.md. */
export type ScheduledFlow = Extract<FlowId, "daily-digest" | "weekly-citations">;

/** Daily first: if both are due, the cheaper and more time-sensitive one runs. */
export const SCHEDULED_FLOWS: ScheduledFlow[] = ["daily-digest", "weekly-citations"];

export interface SchedulePrefs {
  enabled: boolean;
  /** 0-23, on the user's clock. */
  dailyHour: number;
  /** 0-6, `Date.getDay()`: 0 is Sunday. */
  weeklyDay: number;
  /**
   * When the schedule was switched on. It is a floor under every stamp, so
   * turning the schedule on at two in the afternoon does not fire the eight
   * o'clock digest that it missed before it existed.
   */
  since: number;
}

/** What the flows themselves recorded, from the project's watch profile. */
export interface ScheduleStamps {
  lastDaily: number | null;
  lastWeekly: number | null;
}

/**
 * When the service last *started* an unattended run, held in memory for the
 * session. This is the loop guard: the stamps above are written by the
 * Coordinator calling `set_last_run`, and a Coordinator that dies, or forgets,
 * leaves them untouched -- which without this would make the same run due again
 * at the next tick, and the one after that.
 */
export interface ScheduleAttempts {
  daily: number;
  weekly: number;
}

/**
 * A millisecond timestamp out of whatever a pref holds.
 *
 * `since` is kept as a **string** pref because a pref integer is 32-bit and
 * `Date.now()` is not: storing it as a number wrapped 1796533200000 to
 * 1236870272, a date in 1970. A floor in 1970 is no floor at all -- it let
 * through exactly the run it exists to hold back -- and nothing failed while it
 * did, because the window went on drawing a plausible next run from the stamps.
 * Measured in the running app; no test of this module could have seen it, which
 * is why the parse lives here now and has one of its own.
 */
export function stampFromPref(raw: unknown): number {
  const value = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

const DEFAULT_HOUR = 8;
const DEFAULT_DAY = 1;

/** An hour a `Date` will accept, whatever was in the pref. */
export function normalizeHour(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_HOUR;
  }
  return Math.min(23, Math.max(0, Math.trunc(value)));
}

/** A weekday a `Date` will accept, whatever was in the pref. */
export function normalizeDay(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_DAY;
  }
  return Math.min(6, Math.max(0, Math.trunc(value)));
}

/**
 * The most recent instant this flow was scheduled for, at or before `now`.
 *
 * Everything else is a comparison against this. Asking "has the scheduled
 * moment passed, and was the last run before it" rather than "has it been more
 * than 24 hours" means a run by hand at lunchtime does not push tomorrow's
 * digest to lunchtime, and a clock change does not drift the hour.
 */
export function lastDueAt(flow: ScheduledFlow, prefs: SchedulePrefs, now: number): number {
  const hour = normalizeHour(prefs.dailyHour);
  const at = new Date(now);
  if (flow === "weekly-citations") {
    const back = (at.getDay() - normalizeDay(prefs.weeklyDay) + 7) % 7;
    at.setDate(at.getDate() - back);
    at.setHours(hour, 0, 0, 0);
    if (at.getTime() > now) {
      at.setDate(at.getDate() - 7);
      at.setHours(hour, 0, 0, 0);
    }
    return at.getTime();
  }
  at.setHours(hour, 0, 0, 0);
  if (at.getTime() > now) {
    at.setDate(at.getDate() - 1);
    at.setHours(hour, 0, 0, 0);
  }
  return at.getTime();
}

/** The next instant this flow is scheduled for, strictly after `now`. */
export function nextDueAt(flow: ScheduledFlow, prefs: SchedulePrefs, now: number): number {
  const hour = normalizeHour(prefs.dailyHour);
  const at = new Date(lastDueAt(flow, prefs, now));
  at.setDate(at.getDate() + (flow === "weekly-citations" ? 7 : 1));
  at.setHours(hour, 0, 0, 0);
  return at.getTime();
}

/**
 * The latest of everything that counts as "this flow has already happened":
 * what the flow recorded, when the schedule was switched on, and when the
 * service last started one. A run is due only for an instant later than this.
 */
export function baselineFor(
  flow: ScheduledFlow,
  prefs: SchedulePrefs,
  stamps: ScheduleStamps,
  attempts: ScheduleAttempts,
): number {
  const stamp = flow === "weekly-citations" ? stamps.lastWeekly : stamps.lastDaily;
  const attempt = flow === "weekly-citations" ? attempts.weekly : attempts.daily;
  return Math.max(stamp ?? 0, prefs.since, attempt, 0);
}

export function isDue(
  flow: ScheduledFlow,
  prefs: SchedulePrefs,
  stamps: ScheduleStamps,
  attempts: ScheduleAttempts,
  now: number,
): boolean {
  // `since` of 0 means nobody has switched the schedule on, whatever `enabled`
  // says. Without that floor every stamp would be 0 too and every flow would
  // be due at once, which is the one behaviour a scheduler must not have.
  if (!prefs.enabled || prefs.since <= 0) {
    return false;
  }
  return baselineFor(flow, prefs, stamps, attempts) < lastDueAt(flow, prefs, now);
}

/** The one flow to start now, or nothing. */
export function dueFlow(
  prefs: SchedulePrefs,
  stamps: ScheduleStamps,
  attempts: ScheduleAttempts,
  now: number,
): ScheduledFlow | null {
  for (const flow of SCHEDULED_FLOWS) {
    if (isDue(flow, prefs, stamps, attempts, now)) {
      return flow;
    }
  }
  return null;
}

/**
 * What the window says is coming: the soonest flow and when. A flow that is
 * already due is reported at `now` -- the tick that runs it has not come round
 * yet, and saying "in 5 minutes" would be a guess about the timer.
 */
export function nextRun(
  prefs: SchedulePrefs,
  stamps: ScheduleStamps,
  attempts: ScheduleAttempts,
  now: number,
): { flow: ScheduledFlow; at: number } | null {
  if (!prefs.enabled || prefs.since <= 0) {
    return null;
  }
  let soonest: { flow: ScheduledFlow; at: number } | null = null;
  for (const flow of SCHEDULED_FLOWS) {
    const at = isDue(flow, prefs, stamps, attempts, now) ? now : nextDueAt(flow, prefs, now);
    if (!soonest || at < soonest.at) {
      soonest = { flow, at };
    }
  }
  return soonest;
}
