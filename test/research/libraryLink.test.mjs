// Keeping "In My Library" true when a paper leaves the project's collection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { filedPapers, reconcileLinks } from "../../src/modules/research/libraryLink.ts";

const paper = (patch = {}) => ({
  id: "pa1",
  addedToLibrary: 1,
  itemKey: "ABCD2345",
  ...patch,
});

test("only the papers that claim to be filed are worth asking about", () => {
  const asked = filedPapers([
    paper({ id: "filed" }),
    paper({ id: "never", addedToLibrary: 0, itemKey: "" }),
    // Written before the state had an item_key column: still a claim, and now
    // an answerable one -- the library is asked by identity instead.
    paper({ id: "keyless", itemKey: "" }),
    // A key the flag does not back is not a claim.
    paper({ id: "leftover", addedToLibrary: 0, itemKey: "BBBB2222" }),
  ]);
  assert.deepEqual(
    asked.map((row) => row.id),
    ["filed", "keyless"],
  );
});

test("a paper the collection no longer holds loses both columns", () => {
  const papers = [paper({ id: "here" }), paper({ id: "gone", itemKey: "BBBB2222" })];
  const result = reconcileLinks(
    papers,
    new Map([
      ["here", "ABCD2345"],
      ["gone", null],
    ]),
  );
  assert.deepEqual(result.clear, ["gone"]);
  assert.deepEqual(result.relink, []);
  assert.deepEqual(result.papers[0], { id: "here", addedToLibrary: 1, itemKey: "ABCD2345" });
  // Cleared, not only unkeyed: this is what puts the paper back into
  // "Add N kept papers to My Library".
  assert.deepEqual(result.papers[1], { id: "gone", addedToLibrary: 0, itemKey: "" });
});

test("a paper filed before item_key existed is relinked, not cleared", () => {
  const result = reconcileLinks(
    [paper({ id: "legacy", itemKey: "" })],
    new Map([["legacy", "CCCC3333"]]),
  );
  assert.deepEqual(result.clear, []);
  assert.deepEqual(result.relink, [{ id: "legacy", itemKey: "CCCC3333" }]);
  assert.deepEqual(result.papers[0], { id: "legacy", addedToLibrary: 1, itemKey: "CCCC3333" });
});

test("a legacy row the library cannot find is cleared like any other", () => {
  const result = reconcileLinks([paper({ id: "legacy", itemKey: "" })], new Map([["legacy", null]]));
  assert.deepEqual(result.clear, ["legacy"]);
  assert.equal(result.papers[0].addedToLibrary, 0);
});

test("an item that moved key is followed rather than dropped", () => {
  const result = reconcileLinks([paper({ id: "moved" })], new Map([["moved", "ZZZZ9999"]]));
  assert.deepEqual(result.clear, []);
  assert.deepEqual(result.relink, [{ id: "moved", itemKey: "ZZZZ9999" }]);
  assert.equal(result.papers[0].itemKey, "ZZZZ9999");
});

test("a paper nobody asked about is left exactly as it was", () => {
  const papers = [paper({ id: "asked" }), paper({ id: "unasked", itemKey: "BBBB2222" })];
  const result = reconcileLinks(papers, new Map([["asked", "ABCD2345"]]));
  assert.deepEqual(result.clear, []);
  assert.equal(result.papers[1], papers[1]);
});

test("no verdicts at all changes nothing -- it is not 'everything is gone'", () => {
  const papers = [paper({ id: "a" }), paper({ id: "b", itemKey: "BBBB2222" })];
  const result = reconcileLinks(papers, new Map());
  assert.deepEqual(result.clear, []);
  assert.deepEqual(result.relink, []);
  assert.deepEqual(result.papers, papers);
});

test("the rest of a paper's record survives the correction", () => {
  const result = reconcileLinks(
    [{ ...paper({ id: "gone" }), title: "Scalaris", year: 2026 }],
    new Map([["gone", null]]),
  );
  assert.equal(result.papers[0].title, "Scalaris");
  assert.equal(result.papers[0].year, 2026);
  assert.equal(result.papers[0].itemKey, "");
});

test("the records handed in are never edited in place", () => {
  const papers = [paper({ id: "gone" })];
  reconcileLinks(papers, new Map([["gone", null]]));
  assert.equal(papers[0].addedToLibrary, 1);
  assert.equal(papers[0].itemKey, "ABCD2345");
});
