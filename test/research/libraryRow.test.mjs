// The button on one paper row, and what filing that one paper means.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  entriesToFile,
  marksKept,
  rowLibraryState,
} from "../../src/modules/research/libraryRow.ts";

const entry = (patch = {}) => ({
  kept: true,
  paper: { id: "pa1", title: "Scalaris", addedToLibrary: 0, itemKey: "", ...(patch.paper || {}) },
  ...Object.fromEntries(Object.entries(patch).filter(([key]) => key !== "paper")),
});

/* ------------------------------------------------- which one the row shows */

test("a paper the project does not hold offers the button", () => {
  assert.equal(rowLibraryState(entry(), null), "offer");
});

test("a paper in the collection shows the marker and no button", () => {
  assert.equal(rowLibraryState(entry({ paper: { addedToLibrary: 1 } }), null), "filed");
});

test("the row being filed says so, and only that row", () => {
  assert.equal(rowLibraryState(entry(), "pa1"), "busy");
  assert.equal(rowLibraryState(entry({ paper: { id: "pa2" } }), "pa1"), "offer");
});

test("filed beats busy, so a landed filing never also says it is working", () => {
  // The order these are read in is the whole point: the service clears
  // `paperId` and sets `addedToLibrary` in one reload, and in between a row
  // that preferred "busy" would flicker back to working after it was done.
  assert.equal(rowLibraryState(entry({ paper: { addedToLibrary: 1 } }), "pa1"), "filed");
});

test("a paper the user said no to is not invited into the library", () => {
  assert.equal(rowLibraryState(entry({ kept: false }), null), "none");
  assert.equal(rowLibraryState(entry({ kept: false }), "pa1"), "busy");
});

test("an undecided paper does get the button", () => {
  // Pointing at one row is a clearer signal than a verdict nobody has given.
  assert.equal(rowLibraryState(entry({ kept: null }), null), "offer");
});

test("the marker and the button are never both drawn, for any row", () => {
  for (const kept of [true, false, null]) {
    for (const addedToLibrary of [0, 1]) {
      for (const filingId of [null, "pa1", "pa2"]) {
        const state = rowLibraryState(entry({ kept, paper: { addedToLibrary } }), filingId);
        assert.equal(state === "filed", addedToLibrary === 1, `${kept} ${addedToLibrary}`);
        assert.ok(["filed", "busy", "offer", "none"].includes(state));
      }
    }
  }
});

/* ------------------------------------------------------ what filing means */

test("filing an undecided paper records the verdict it implies", () => {
  assert.equal(marksKept(entry({ kept: null })), true);
  assert.equal(marksKept(entry({ kept: true })), false);
});

/* --------------------------------------------- what an explicit ask files */

test("only the papers asked for are filed", () => {
  const entries = [entry(), entry({ paper: { id: "pa2" } }), entry({ paper: { id: "pa3" } })];
  assert.deepEqual(
    entriesToFile(entries, ["pa2"]).map((row) => row.paper.id),
    ["pa2"],
  );
});

test("a paper already in the collection is not filed twice", () => {
  const entries = [entry({ paper: { id: "pa1", addedToLibrary: 1 } })];
  assert.deepEqual(entriesToFile(entries, ["pa1"]), []);
});

test("an explicit ask still will not file a paper the user said no to", () => {
  const entries = [entry({ kept: false })];
  assert.deepEqual(entriesToFile(entries, ["pa1"]), []);
});

test("an undecided paper is filed when it is asked for by id", () => {
  const entries = [entry({ kept: null })];
  assert.deepEqual(
    entriesToFile(entries, ["pa1"]).map((row) => row.paper.id),
    ["pa1"],
  );
});

test("an id with no row behind it files nothing", () => {
  assert.deepEqual(entriesToFile([entry()], ["nope"]), []);
  assert.deepEqual(entriesToFile([], ["pa1"]), []);
});

test("the same id twice files the paper once", () => {
  assert.deepEqual(entriesToFile([entry()], ["pa1", "pa1"]).length, 1);
});
