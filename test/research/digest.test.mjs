// Which scored rows the window draws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newestRunPerFlow } from "../../src/modules/research/digest.ts";

const row = (flow, runAt, id) => ({
  id,
  projectId: "p1",
  paperId: `pa${id}`,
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
