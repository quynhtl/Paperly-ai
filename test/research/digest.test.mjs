// Which scored rows the window draws.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyVerdict,
  latestPerPaper,
  newestRunPerFlow,
  verdictFor,
} from "../../src/modules/research/digest.ts";

const row = (flow, runAt, id, paperId = `pa${id}`) => ({
  id,
  projectId: "p1",
  paperId,
  score: 0.5,
  relevance: 0.5,
  quality: 0.5,
  signal: 0,
  reason: "",
  label: "preprint",
  flow,
  runAt,
});

test("each flow gets its own newest run, not the project's", () => {
  // The bug: the window drew runAt === max(runAt) across the whole project, so
  // a daily digest at 10:00 replaced what the venue sweep had shown since 09:00
  // in the venue sweep's own tab.
  const rows = [
    row("daily-digest", 1000, "d-old"),
    row("daily-digest", 2000, "d-new"),
    row("conference-sweep", 1500, "c-only"),
    row("weekly-citations", 500, "w-only"),
  ];
  const kept = newestRunPerFlow(rows).map((entry) => entry.id).sort();
  assert.deepEqual(kept, ["c-only", "d-new", "w-only"]);
});

test("a run's rows all survive together", () => {
  const rows = [
    row("daily-digest", 2000, "a"),
    row("daily-digest", 2000, "b"),
    row("daily-digest", 2000, "c"),
    row("daily-digest", 1000, "old"),
  ];
  assert.deepEqual(newestRunPerFlow(rows).map((entry) => entry.id), ["a", "b", "c"]);
});

test("a row written before Paperly recorded the flow is shown under none", () => {
  // Putting it under a flow would be a guess, and a guess here reads as a fact.
  // It stays in the state, so dedup still sees it -- only the window does not.
  const rows = [row("", 3000, "legacy"), row("daily-digest", 1000, "real")];
  assert.deepEqual(newestRunPerFlow(rows).map((entry) => entry.id), ["real"]);
  // Even when it is the only thing there.
  assert.deepEqual(newestRunPerFlow([row("", 3000, "legacy")]), []);
});

test("nothing scored is not an error", () => {
  assert.deepEqual(newestRunPerFlow([]), []);
});

test("the order the rows came in is kept, so the caller still sorts by score", () => {
  const rows = [row("daily-digest", 2000, "first"), row("daily-digest", 2000, "second")];
  assert.deepEqual(newestRunPerFlow(rows).map((entry) => entry.id), ["first", "second"]);
});

/* ------------------------- a run that scored nothing is still a run */

const mark = (flow, runAt, status = "done") => ({ flow, runAt, status });

test("a finished run with no rows left hides the run before it", () => {
  // The bug this exists for: a digest wrote two rows at 12:54, the noise gate
  // dropped both, and the window went on drawing the single paper from 12:35 as
  // if it were today's -- while the coordinator's own report said "no papers
  // today". Candidates alone cannot say that a run happened.
  const rows = [row("daily-digest", 1000, "yesterday")];
  assert.deepEqual(newestRunPerFlow(rows, [mark("daily-digest", 2000)]), []);
});

test("an unfinished run does not blank the last good digest", () => {
  // A failed or stopped run reached no answer. Replacing the last digest with
  // an empty pane would turn one bad run into a day with no digest, and the run
  // pane already says, loudly, that it failed.
  const rows = [row("daily-digest", 1000, "yesterday")];
  for (const status of ["error", "stopped", "running"]) {
    assert.deepEqual(
      newestRunPerFlow(rows, [mark("daily-digest", 2000, status)]).map((entry) => entry.id),
      ["yesterday"],
      status,
    );
  }
});

test("a run mark only speaks for its own flow", () => {
  const rows = [row("daily-digest", 1000, "d"), row("conference-sweep", 1000, "c")];
  assert.deepEqual(
    newestRunPerFlow(rows, [mark("daily-digest", 3000)]).map((entry) => entry.id),
    ["c"],
  );
});

test("the rows of the newest run win over a mark for the same run", () => {
  // The ordinary case: the run recorded itself and then wrote rows.
  const rows = [row("daily-digest", 2000, "new"), row("daily-digest", 1000, "old")];
  assert.deepEqual(
    newestRunPerFlow(rows, [mark("daily-digest", 2000)]).map((entry) => entry.id),
    ["new"],
  );
});

/* ------------------------------------------- every paper, once each */

test("the corpus keeps one row per paper, the most recent scoring", () => {
  const rows = [
    row("daily-digest", 1000, "first", "pa1"),
    row("daily-digest", 3000, "again", "pa1"),
    row("", 2000, "legacy", "pa2"),
  ];
  const corpus = latestPerPaper(rows);
  assert.deepEqual(
    corpus.map((entry) => [entry.candidate.id, entry.times]),
    [
      ["again", 2],
      ["legacy", 1],
    ],
  );
});

test("the corpus shows what no digest can: the rows written before flows", () => {
  // These belong to no flow, so newestRunPerFlow leaves them out of every tab.
  // They are still the project's history, and this is where it can be read.
  const rows = [row("", 1000, "legacy")];
  assert.deepEqual(newestRunPerFlow(rows), []);
  assert.equal(latestPerPaper(rows).length, 1);
});

test("the corpus is newest first, and ties break on score", () => {
  const high = { ...row("daily-digest", 1000, "high", "pa-high"), score: 0.9 };
  const low = { ...row("daily-digest", 1000, "low", "pa-low"), score: 0.1 };
  const newer = row("daily-digest", 5000, "newer", "pa-newer");
  assert.deepEqual(
    latestPerPaper([low, high, newer]).map((entry) => entry.candidate.id),
    ["newer", "high", "low"],
  );
});

/* ------------------------------------------- taking a verdict back */

test("a paper nobody has judged is undecided, not dropped", () => {
  assert.equal(verdictFor("arxiv:1", new Set(), new Set()), null);
});

test("undo returns a paper to undecided, which is not the same as not-for-me", () => {
  // The whole point of deleting the feedback row instead of writing kept = 0:
  // after an undo this function must say null, because a dropped paper is a
  // negative example for the next recommendation and an undone keep is not.
  const kept = new Set(["arxiv:1"]);
  assert.equal(verdictFor("arxiv:1", kept, new Set()), true);
  kept.delete("arxiv:1");
  assert.equal(verdictFor("arxiv:1", kept, new Set()), null);
  assert.notEqual(verdictFor("arxiv:1", kept, new Set()), false);
});

test("a drop reads as a drop, and a keep wins a collision", () => {
  assert.equal(verdictFor("arxiv:1", new Set(), new Set(["arxiv:1"])), false);
  assert.equal(verdictFor("arxiv:1", new Set(["arxiv:1"]), new Set(["arxiv:1"])), true);
});

test("a verdict reaches both lists, and the corpus keeps its count", () => {
  // The bug: Keep updated the digest only. Pressing it in the All papers view
  // -- which draws the corpus -- left the row showing Keep / Not for me, and
  // the batch card went on offering the count from the last rebuild. That is
  // how the window came to say "8 kept" with nine rows in the table.
  const entry = (id, kept = null) => ({ paper: { id }, kept });
  const corpusRow = { ...entry("pa1"), times: 3 };
  assert.deepEqual(applyVerdict([entry("pa1"), entry("pa2")], "pa1", true), [
    entry("pa1", true),
    entry("pa2"),
  ]);
  assert.deepEqual(applyVerdict([corpusRow], "pa1", true), [
    { paper: { id: "pa1" }, kept: true, times: 3 },
  ]);
  // An undo is the same write with null, so the two paths cannot drift apart.
  assert.deepEqual(applyVerdict([entry("pa1", true)], "pa1", null), [entry("pa1")]);
  // A paper in neither list is not invented.
  assert.deepEqual(applyVerdict([entry("pa1")], "missing", true), [entry("pa1")]);
});
