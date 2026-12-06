// How far back a watching flow is about to look.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COVERAGE_DAYS,
  coverageFor,
  isoDay,
  sinceArgument,
  watchingFlow,
} from "../../src/modules/research/coverage.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A fixed local noon, so the day arithmetic is readable wherever this runs.
const NOON = new Date(2026, 11, 6, 12, 0, 0).getTime();

test("only the two flows that read a window have one", () => {
  assert.equal(watchingFlow("daily-digest"), "daily-digest");
  assert.equal(watchingFlow("weekly-citations"), "weekly-citations");
  for (const flow of ["conference-sweep", "ideate", "new-project", "draft"]) {
    assert.equal(watchingFlow(flow), null, flow);
  }
  assert.equal(coverageFor("ideate", { lastDaily: NOON - HOUR, lastWeekly: null }, NOON), null);
});

test("a digest run twenty minutes after the last one is called short", () => {
  // The case that started this: six runs in ninety minutes, each one honestly
  // reporting that nothing had appeared since the one before it.
  const coverage = coverageFor("daily-digest", { lastDaily: NOON - 20 * 60_000, lastWeekly: null }, NOON);
  assert.equal(coverage.short, true);
  assert.equal(coverage.lastRunAt, NOON - 20 * 60_000);
  assert.equal(coverage.windowMs, 20 * 60_000);
  assert.deepEqual(
    coverage.choices.map((choice) => choice.days),
    COVERAGE_DAYS["daily-digest"],
  );
});

test("a digest run the next morning is not", () => {
  // arXiv announces once a day, so a day is the shortest window with anything
  // in it; the ordinary every-morning run must say nothing at all.
  const coverage = coverageFor("daily-digest", { lastDaily: NOON - 24 * HOUR, lastWeekly: null }, NOON);
  assert.equal(coverage.short, false);
  assert.deepEqual(coverage.choices, []);
  assert.equal(coverage.lastRunAt, NOON - 24 * HOUR);
});

test("citations move slower, so the threshold is wider", () => {
  const sameDay = coverageFor("weekly-citations", { lastDaily: null, lastWeekly: NOON - 24 * HOUR }, NOON);
  assert.equal(sameDay.short, true);
  const aWeek = coverageFor("weekly-citations", { lastDaily: null, lastWeekly: NOON - 7 * DAY }, NOON);
  assert.equal(aWeek.short, false);
});

test("a flow that has never run has nothing to warn about", () => {
  const never = coverageFor("daily-digest", { lastDaily: null, lastWeekly: null }, NOON);
  assert.deepEqual(never, {
    flow: "daily-digest",
    lastRunAt: null,
    windowMs: null,
    short: false,
    choices: [],
  });
  // No profile at all is the same answer, not a crash.
  assert.equal(coverageFor("daily-digest", null, NOON).lastRunAt, null);
});

test("a stamp from the future is treated as no stamp", () => {
  // Rather than a negative window, or a window of zero that reads as "nothing
  // has happened since" when the truth is that the clock moved.
  const ahead = coverageFor("daily-digest", { lastDaily: NOON + DAY, lastWeekly: null }, NOON);
  assert.equal(ahead.lastRunAt, null);
  assert.equal(ahead.short, false);
});

test("the argument names a date, because the flow passes it to a search tool", () => {
  assert.equal(sinceArgument(2, NOON), "since 2026-12-04");
  assert.equal(sinceArgument(30, NOON), "since 2026-11-06");
  // Local time: the day the user is in, not UTC's day.
  assert.equal(isoDay(new Date(2026, 0, 1, 23, 30).getTime()), "2026-01-01");
  assert.equal(isoDay(new Date(2026, 0, 1, 0, 30).getTime()), "2026-01-01");
});
