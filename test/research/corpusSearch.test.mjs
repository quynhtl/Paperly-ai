// Looking for one paper again in All papers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fold,
  haystack,
  matchesQuery,
  queryTokens,
} from "../../src/modules/research/corpusSearch.ts";

const entry = (patch = {}, candidatePatch = {}) => ({
  times: 1,
  kept: null,
  paper: {
    id: "pa1",
    projectId: "p1",
    source: "arxiv",
    sourceId: "arXiv:2611.02612",
    title: "Scalaris: memory inside the parameters",
    authors: ["Haoyu Huang", "Nguyễn Thị Lan"],
    venue: "arXiv",
    year: 2026,
    published: "2026-10-06",
    addedToLibrary: 0,
    itemKey: "",
    url: "http://arxiv.org/abs/2611.02612",
    ...patch,
  },
  candidate: {
    id: "ca1",
    projectId: "p1",
    paperId: "pa1",
    score: 0.42,
    relevance: 0.5,
    quality: 0.4,
    signal: 0.3,
    reason: "Assumes a fixed memory budget that nobody has tested.",
    label: "preprint",
    flow: "daily-digest",
    runAt: 1,
    ...candidatePatch,
  },
});

/* -------------------------------------------------------------- folding */

test("case and spacing are not part of what the user typed", () => {
  assert.equal(fold("  Memory   Lifecycle "), "memory lifecycle");
});

test("diacritics come off both sides, so either spelling finds the other", () => {
  // A user whose layout is not giving them tone marks still has to be able to
  // find a Vietnamese name, and the name still has to be findable when they
  // do type them.
  assert.equal(fold("Nguyễn"), "nguyen");
  assert.equal(fold("Đặng"), "dang");
  assert.equal(fold("Schölkopf"), "scholkopf");
});

test("an empty query asks for nothing", () => {
  assert.deepEqual(queryTokens("   "), []);
  assert.deepEqual(queryTokens("tool use"), ["tool", "use"]);
});

/* ------------------------------------------------------------- matching */

test("a row with no query is a row that matches", () => {
  // The box starts empty, and an empty box must not hide the list.
  assert.equal(matchesQuery(entry(), ""), true);
  assert.equal(matchesQuery(entry(), "   "), true);
});

test("the title is searched", () => {
  assert.equal(matchesQuery(entry(), "scalaris"), true);
  assert.equal(matchesQuery(entry(), "retrieval"), false);
});

test("a prefix narrows while it is still being typed", () => {
  assert.equal(matchesQuery(entry(), "mem"), true);
});

test("a second word narrows rather than widens", () => {
  // AND. "memory budget" must not be answered by a row that only has
  // "memory", or the box stops being a way to get from 125 rows to 3.
  assert.equal(matchesQuery(entry(), "memory budget"), true);
  assert.equal(matchesQuery(entry(), "memory planning"), false);
});

test("the words may be in any order and in different fields", () => {
  assert.equal(matchesQuery(entry(), "huang scalaris"), true);
});

test("authors are searched, with or without their tone marks", () => {
  assert.equal(matchesQuery(entry(), "nguyen"), true);
  assert.equal(matchesQuery(entry(), "Nguyễn"), true);
  assert.equal(matchesQuery(entry(), "huang"), true);
});

test("the venue and the year are searched", () => {
  assert.equal(matchesQuery(entry({ venue: "Neurocomputing" }), "neurocomputing"), true);
  assert.equal(matchesQuery(entry(), "2026"), true);
});

test("the reason is searched, because that is how a paper is remembered", () => {
  // The title of a paper somebody skimmed three weeks ago is often the one
  // thing they cannot recall; the sentence saying why it was kept is not.
  assert.equal(matchesQuery(entry(), "nobody has tested"), true);
});

test("the flow name is searched when the window passes one in", () => {
  assert.equal(matchesQuery(entry(), "conference", "Conference sweep"), true);
  assert.equal(matchesQuery(entry(), "conference"), false);
});

test("a token cannot match across the seam between two fields", () => {
  // Joined on a separator rather than a space: without it, a title ending in
  // "gaps" followed by an author starting with "Memory" would answer a search
  // for "gaps memory" as if the phrase were in the row.
  const row = entry({ title: "Closing the gaps", authors: ["Memory Chen"] });
  assert.equal(haystack(row).includes("gaps memory"), false);
  // Both words are still there, so the AND search finds it -- as it should.
  assert.equal(matchesQuery(row, "gaps memory"), true);
});

test("a paper with no year or venue is searched without crashing on them", () => {
  const bare = entry({ venue: "", year: 0, published: "", authors: [] });
  assert.equal(matchesQuery(bare, "scalaris"), true);
  assert.equal(matchesQuery(bare, "arxiv"), false);
});
