// When an unattended flow is due.
//
// Every expected instant is built with the local `Date` constructor, the same
// way the module builds it, so these pass in any timezone rather than only in
// the one this was written in.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baselineFor,
  stampFromPref,
  dueFlow,
  isDue,
  lastDueAt,
  nextDueAt,
  nextRun,
  normalizeDay,
  normalizeHour,
} from "../../src/modules/research/schedule.ts";

/** Monday 2026-12-07, 14:00 local. getDay() === 1. */
const MONDAY_2PM = new Date(2026, 11, 7, 14, 0, 0, 0).getTime();
const at = (y, m, d, h) => new Date(y, m - 1, d, h, 0, 0, 0).getTime();

const prefs = (patch = {}) => ({
  enabled: true,
  dailyHour: 8,
  weeklyDay: 1,
  since: at(2026, 12, 1, 0),
  ...patch,
});
const stamps = (patch = {}) => ({ lastDaily: null, lastWeekly: null, ...patch });
const attempts = (patch = {}) => ({ daily: 0, weekly: 0, ...patch });

test("the day's hour has passed, so the last due instant is today", () => {
  assert.equal(lastDueAt("daily-digest", prefs(), MONDAY_2PM), at(2026, 12, 7, 8));
});

test("before the hour, the last due instant is yesterday", () => {
  const sixAm = at(2026, 12, 7, 6);
  assert.equal(lastDueAt("daily-digest", prefs(), sixAm), at(2026, 12, 6, 8));
});

test("exactly on the hour counts as passed", () => {
  const eightAm = at(2026, 12, 7, 8);
  assert.equal(lastDueAt("daily-digest", prefs(), eightAm), eightAm);
});

test("the weekly instant is this week's chosen day once it has passed", () => {
  // Monday 2pm, weekly day Monday: this morning.
  assert.equal(lastDueAt("weekly-citations", prefs(), MONDAY_2PM), at(2026, 12, 7, 8));
});

test("the weekly instant is last week's when this week's has not come", () => {
  // Monday 6am, weekly day Monday: 8am today is still ahead.
  const sixAm = at(2026, 12, 7, 6);
  assert.equal(lastDueAt("weekly-citations", prefs(), sixAm), at(2026, 11, 30, 8));
});

test("a weekly day later in the week looks back to the previous one", () => {
  // Monday, weekly day Friday (5): the most recent Friday was 2026-12-04.
  assert.equal(
    lastDueAt("weekly-citations", prefs({ weeklyDay: 5 }), MONDAY_2PM),
    at(2026, 12, 4, 8),
  );
});

test("the next instant is one day or one week on, at the same hour", () => {
  assert.equal(nextDueAt("daily-digest", prefs(), MONDAY_2PM), at(2026, 12, 8, 8));
  assert.equal(nextDueAt("weekly-citations", prefs(), MONDAY_2PM), at(2026, 12, 14, 8));
});

test("switching the schedule on at 2pm does not fire this morning's digest", () => {
  // The whole point of `since`: 8am today is in the past, but the schedule did
  // not exist then, so there is nothing to catch up on.
  const justOn = prefs({ since: MONDAY_2PM });
  assert.equal(isDue("daily-digest", justOn, stamps(), attempts(), MONDAY_2PM), false);
  assert.equal(dueFlow(justOn, stamps(), attempts(), MONDAY_2PM), null);
});

test("it fires at the hour on the following day", () => {
  const justOn = prefs({ since: MONDAY_2PM });
  const tomorrow = at(2026, 12, 8, 8);
  assert.equal(dueFlow(justOn, stamps(), attempts(), tomorrow), "daily-digest");
});

test("a missed hour is caught up once, not once per day missed", () => {
  // The app was off for four days. One run is due, and after it records a
  // stamp nothing else is.
  const lastWeek = at(2026, 12, 3, 8);
  const before = stamps({ lastDaily: lastWeek, lastWeekly: MONDAY_2PM });
  assert.equal(dueFlow(prefs(), before, attempts(), MONDAY_2PM), "daily-digest");
  const after = stamps({ lastDaily: MONDAY_2PM, lastWeekly: MONDAY_2PM });
  assert.equal(dueFlow(prefs(), after, attempts(), MONDAY_2PM), null);
});

test("a run started by the service blocks the next tick even with no stamp", () => {
  // The loop guard. The Coordinator never called set_last_run, so lastDaily is
  // still null, but the service remembers it started one.
  const started = attempts({ daily: MONDAY_2PM });
  const weeklySettled = stamps({ lastWeekly: MONDAY_2PM });
  assert.equal(dueFlow(prefs(), weeklySettled, started, MONDAY_2PM), null);
});

test("the baseline is the latest of stamp, since and attempt", () => {
  const value = baselineFor(
    "daily-digest",
    prefs({ since: at(2026, 12, 1, 0) }),
    stamps({ lastDaily: at(2026, 12, 5, 8) }),
    attempts({ daily: at(2026, 12, 6, 8) }),
  );
  assert.equal(value, at(2026, 12, 6, 8));
});

test("running a flow by hand at lunchtime does not move tomorrow's hour", () => {
  const byHand = stamps({ lastDaily: at(2026, 12, 7, 12), lastWeekly: MONDAY_2PM });
  assert.equal(dueFlow(prefs(), byHand, attempts(), MONDAY_2PM), null);
  // 8am tomorrow is still the instant, not noon tomorrow.
  const tomorrowEight = at(2026, 12, 8, 8);
  assert.equal(dueFlow(prefs(), byHand, attempts(), tomorrowEight), "daily-digest");
});

test("daily wins when both are due, and weekly follows once daily is stamped", () => {
  const old = stamps({ lastDaily: at(2026, 12, 1, 8), lastWeekly: at(2026, 11, 20, 8) });
  assert.equal(dueFlow(prefs(), old, attempts(), MONDAY_2PM), "daily-digest");
  const dailyDone = stamps({ lastDaily: MONDAY_2PM, lastWeekly: at(2026, 11, 20, 8) });
  assert.equal(dueFlow(prefs(), dailyDone, attempts(), MONDAY_2PM), "weekly-citations");
});

test("nothing is due while the schedule is off", () => {
  const off = prefs({ enabled: false });
  assert.equal(dueFlow(off, stamps(), attempts(), MONDAY_2PM), null);
  assert.equal(nextRun(off, stamps(), attempts(), MONDAY_2PM), null);
});

test("enabled with no since is treated as off, not as everything due", () => {
  const unset = prefs({ since: 0 });
  assert.equal(dueFlow(unset, stamps(), attempts(), MONDAY_2PM), null);
  assert.equal(nextRun(unset, stamps(), attempts(), MONDAY_2PM), null);
});

test("the next run is the soonest instant, and now when one is already due", () => {
  const settled = stamps({ lastDaily: MONDAY_2PM, lastWeekly: MONDAY_2PM });
  assert.deepEqual(nextRun(prefs(), settled, attempts(), MONDAY_2PM), {
    flow: "daily-digest",
    at: at(2026, 12, 8, 8),
  });
  const overdue = stamps({ lastDaily: at(2026, 12, 1, 8), lastWeekly: MONDAY_2PM });
  assert.deepEqual(nextRun(prefs(), overdue, attempts(), MONDAY_2PM), {
    flow: "daily-digest",
    at: MONDAY_2PM,
  });
});

test("a nonsense pref cannot produce an invalid date", () => {
  assert.equal(normalizeHour(Number.NaN), 8);
  assert.equal(normalizeHour(-3), 0);
  assert.equal(normalizeHour(99), 23);
  assert.equal(normalizeHour(7.9), 7);
  assert.equal(normalizeDay(Number.POSITIVE_INFINITY), 1);
  assert.equal(normalizeDay(-1), 0);
  assert.equal(normalizeDay(12), 6);
  const broken = prefs({ dailyHour: Number.NaN, weeklyDay: Number.NaN });
  assert.equal(Number.isFinite(lastDueAt("daily-digest", broken, MONDAY_2PM)), true);
  assert.equal(Number.isFinite(lastDueAt("weekly-citations", broken, MONDAY_2PM)), true);
});

test("a millisecond timestamp survives the pref it is stored in", () => {
  // The bug this exists for: `since` was an integer pref, pref integers are
  // 32-bit, and setting Date.now() wrapped 1796533200000 to 1236870272 -- a
  // floor in 1970, which holds nothing back. It is a string pref now.
  const now = 1796533200000;
  assert.equal(now > 2 ** 31 - 1, true);
  assert.equal(stampFromPref(String(now)), now);
  assert.equal(stampFromPref(now), now);
  // Anything that is not a usable stamp is no floor rather than a wrong one.
  assert.equal(stampFromPref("0"), 0);
  assert.equal(stampFromPref(""), 0);
  assert.equal(stampFromPref("not a number"), 0);
  assert.equal(stampFromPref(undefined), 0);
  assert.equal(stampFromPref(-5), 0);
  // And a schedule whose floor did not survive is treated as off, not as due.
  const unset = {
    enabled: true,
    dailyHour: 8,
    weeklyDay: 1,
    since: stampFromPref("not a number"),
  };
  assert.equal(
    dueFlow(unset, { lastDaily: null, lastWeekly: null }, { daily: 0, weekly: 0 }, MONDAY_2PM),
    null,
  );
});
