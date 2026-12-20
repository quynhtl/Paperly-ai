// All papers as folders: which project, which venue or day, in what order.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dayKey,
  folderId,
  folderKey,
  groupCorpus,
  treeTotals,
} from "../../src/modules/research/corpusTree.ts";

/** A corpus row, named by title so the assertions read like the window. */
const row = (title, projectId, at, patch = {}) => ({
  paper: {
    id: title,
    title,
    addedToLibrary: 0,
    itemKey: "",
    source: patch.source ?? "arxiv",
    venue: patch.venue ?? "",
    label: patch.label ?? "",
  },
  candidate: {
    projectId,
    paperId: title,
    runAt: at,
    score: patch.score ?? 0.5,
    flow: patch.flow ?? "daily-digest",
    label: patch.label ?? "",
  },
  kept: patch.kept ?? null,
  times: 1,
});

/** Local time, so the expectation does not depend on the machine's zone. */
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

const names = new Map([
  ["p1", "Agent gaps"],
  ["p2", "Chunk overlap"],
]);

/* ------------------------------------------------------------- the day key */

test("a run is filed under the day it happened, where the reader is", () => {
  assert.equal(dayKey(at(2026, 12, 6, 14, 13)), "2026-12-06");
  // Late at night is still that night, whatever UTC calls it.
  assert.equal(dayKey(at(2026, 12, 6, 23, 59)), "2026-12-06");
  assert.equal(dayKey(at(2026, 1, 9, 0, 1)), "2026-01-09");
});

test("a row with no recorded time has no day", () => {
  assert.equal(dayKey(0), "");
  assert.equal(dayKey(Number.NaN), "");
});

/* ------------------------------------------------------------ the grouping */

test("papers gather under their project and their day", () => {
  const tree = groupCorpus(
    [
      row("A", "p1", at(2026, 12, 6, 14, 13)),
      row("B", "p1", at(2026, 12, 6, 9, 2)),
      row("C", "p1", at(2026, 12, 3)),
      row("D", "p2", at(2026, 12, 2)),
    ],
    names,
  );
  assert.deepEqual(
    tree.map((group) => [group.name, group.folders.map((folder) => [folder.key, folder.entries.length])]),
    [
      [
        "Agent gaps",
        [
          ["2026-12-06", 2],
          ["2026-12-03", 1],
        ],
      ],
      ["Chunk overlap", [["2026-12-02", 1]]],
    ],
  );
});

test("the project that ran most recently is first, whatever it is called", () => {
  // Alphabetically this is the other way round, which is the point.
  const tree = groupCorpus(
    [row("A", "p1", at(2026, 10, 1)), row("B", "p2", at(2026, 12, 6))],
    names,
  );
  assert.deepEqual(
    tree.map((group) => group.name),
    ["Chunk overlap", "Agent gaps"],
  );
});

test("two projects that have never run are ordered by name, not by chance", () => {
  const tree = groupCorpus([row("A", "p2", 0), row("B", "p1", 0)], names);
  assert.deepEqual(
    tree.map((group) => group.name),
    ["Agent gaps", "Chunk overlap"],
  );
});

test("within a day the highest score is on top", () => {
  const day = at(2026, 12, 6);
  const tree = groupCorpus(
    [
      row("low", "p1", day, { score: 0.1 }),
      row("high", "p1", day, { score: 0.9 }),
      row("middle", "p1", day, { score: 0.5 }),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders[0].entries.map((entry) => entry.paper.title),
    ["high", "middle", "low"],
  );
});

test("undated rows get their own folder, and it sits at the bottom", () => {
  const tree = groupCorpus(
    [
      row("old", "p1", 0),
      row("new", "p1", at(2026, 12, 6)),
      row("older", "p1", at(2026, 11, 1)),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders.map((folder) => folder.key),
    ["2026-12-06", "2026-11-01", ""],
  );
});

test("a day keeps the newest run in it, which is what it is sorted by", () => {
  const tree = groupCorpus(
    [row("morning", "p1", at(2026, 12, 6, 9)), row("evening", "p1", at(2026, 12, 6, 19))],
    names,
  );
  assert.equal(tree[0].folders[0].at, at(2026, 12, 6, 19));
});

/* ----------------------------------------------------------- venue folders */

/** A row as a conference sweep writes it: source `venue`, with the venue's label. */
const swept = (title, projectId, at, venue, patch = {}) =>
  row(title, projectId, at, {
    ...patch,
    source: "venue",
    venue,
    label: patch.label ?? `oral@${venue}`,
    flow: patch.flow ?? "conference-sweep",
  });

test("swept papers gather under the venue, not under the day they were swept", () => {
  const tree = groupCorpus(
    [
      swept("A", "p1", at(2026, 12, 7), "ICML 2026"),
      swept("B", "p1", at(2026, 12, 7), "ICML 2026"),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders.map((folder) => [folder.kind, folder.key, folder.entries.length]),
    [["venue", "ICML 2026", 2]],
  );
});

test("sweeping the same venue again adds to its folder instead of making a second one", () => {
  // The reason the folder exists: venue_program has no cursor, so one venue is
  // read over several runs with different words, and those runs have to add up.
  const tree = groupCorpus(
    [
      swept("first pass", "p1", at(2026, 12, 7), "ICML 2026"),
      swept("second pass", "p1", at(2026, 12, 19), "ICML 2026"),
      swept("third pass", "p1", at(2026, 12, 19), "ICML 2026"),
    ],
    names,
  );
  assert.equal(tree[0].folders.length, 1);
  assert.equal(tree[0].folders[0].entries.length, 3);
  // Dated by its newest run, so a venue swept again today comes back to the top.
  assert.equal(tree[0].folders[0].at, at(2026, 12, 19));
});

test("two venues are two folders, newest sweep first", () => {
  const tree = groupCorpus(
    [
      swept("A", "p1", at(2026, 12, 7), "ICML 2026"),
      swept("B", "p1", at(2026, 12, 17), "NeurIPS 2026"),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders.map((folder) => folder.key),
    ["NeurIPS 2026", "ICML 2026"],
  );
});

test("venue folders and day folders are mixed, by whichever ran last", () => {
  // The rule the user chose: one clock for both kinds, newest on top.
  const tree = groupCorpus(
    [
      row("digest today", "p1", at(2026, 12, 19)),
      swept("swept on the 7th", "p1", at(2026, 12, 7), "ICML 2026"),
      row("digest on the 10th", "p1", at(2026, 12, 10)),
      swept("swept yesterday", "p1", at(2026, 12, 18), "NeurIPS 2026"),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders.map((folder) => [folder.kind, folder.key]),
    [
      ["day", "2026-12-19"],
      ["venue", "NeurIPS 2026"],
      ["day", "2026-12-10"],
      ["venue", "ICML 2026"],
    ],
  );
});

test("a preprint found by the same sweep stays in the day folder", () => {
  // A sweep can score an arXiv row too, and the conference never accepted it.
  const day = at(2026, 12, 7);
  const tree = groupCorpus(
    [
      swept("accepted", "p1", day, "ICML 2026"),
      row("hoping", "p1", day, { venue: "ICML 2026", flow: "conference-sweep" }),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders.map((folder) => [folder.kind, folder.key, folder.entries.length]),
    [
      ["venue", "ICML 2026", 1],
      ["day", "2026-12-07", 1],
    ],
  );
});

test("the undated folder is last even when a venue sits above it", () => {
  const tree = groupCorpus(
    [row("old", "p1", 0), swept("swept", "p1", at(2026, 12, 7), "ICML 2026")],
    names,
  );
  assert.deepEqual(
    tree[0].folders.map((folder) => folder.key),
    ["ICML 2026", ""],
  );
});

test("a venue's papers are ordered by score like any other folder", () => {
  const day = at(2026, 12, 7);
  const tree = groupCorpus(
    [
      swept("low", "p1", day, "ICML 2026", { score: 0.2 }),
      swept("high", "p1", day, "ICML 2026", { score: 0.8 }),
    ],
    names,
  );
  assert.deepEqual(
    tree[0].folders[0].entries.map((entry) => entry.paper.title),
    ["high", "low"],
  );
});

/* ---------------------------------------------------------------- counting */

test("a folder says how many papers and how many of them were kept", () => {
  const day = at(2026, 12, 6);
  const tree = groupCorpus(
    [
      row("a", "p1", day, { kept: true }),
      row("b", "p1", day, { kept: false }),
      row("c", "p1", day, { kept: null }),
      row("d", "p1", at(2026, 12, 3), { kept: true }),
    ],
    names,
  );
  assert.equal(tree[0].papers, 4);
  assert.equal(tree[0].kept, 2);
  assert.equal(tree[0].folders[0].kept, 1);
  assert.deepEqual(treeTotals(tree), { papers: 4, kept: 2 });
});

test("nothing scored is an empty tree, not a tree of empty folders", () => {
  assert.deepEqual(groupCorpus([], names), []);
  assert.deepEqual(treeTotals([]), { papers: 0, kept: 0 });
});

/* ------------------------------------------------------- a project that went */

test("papers of a project nobody lists any more are still reachable", () => {
  const tree = groupCorpus([row("A", "ghost", at(2026, 12, 6))], names);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].projectId, "ghost");
  assert.equal(tree[0].name, "");
});

/* --------------------------------------------------------------- folder ids */

test("a project folder and a day folder cannot collide", () => {
  assert.equal(folderId("p1"), "p1");
  assert.equal(folderId("p1", "2026-12-06"), "p1/2026-12-06");
  assert.notEqual(folderId("p1", ""), folderId("p1"));
});

test("a venue named like a date is still a different folder from that date", () => {
  // Nothing stops a conference from calling itself 2026-12-06, and two
  // folders sharing a key would silently merge one into the other.
  assert.notEqual(
    folderKey({ kind: "venue", key: "2026-12-06" }),
    folderKey({ kind: "day", key: "2026-12-06" }),
  );
  assert.equal(folderKey({ kind: "day", key: "2026-12-06" }), "2026-12-06");
  assert.equal(folderKey({ kind: "venue", key: "ICML 2026" }), "venue:ICML 2026");
});
