// What an approved add_to_library card asks for, and what Paperly reports back.
//
// The identity rules and the PDF look-up live in libraryPlan.ts and are tested
// there: this file is the two ends of the gate, which is where a card that
// named nothing used to go silently nowhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { paperIdsFrom, summarize } from "../../src/modules/research/libraryAdd.ts";

/* ---------------------------------------------------------------- payload */

test("the card's paper ids are read from every shape the coordinator uses", () => {
  assert.deepEqual(paperIdsFrom({ paper_id: "pap_1" }), ["pap_1"]);
  assert.deepEqual(paperIdsFrom({ paper_ids: ["pap_1", "pap_2"] }), ["pap_1", "pap_2"]);
  assert.deepEqual(paperIdsFrom({ papers: [{ paper_id: "pap_3" }, { id: "pap_4" }] }), ["pap_3", "pap_4"]);
});

test("a paper named twice is added once", () => {
  assert.deepEqual(paperIdsFrom({ paper_id: "pap_1", paper_ids: ["pap_1", "pap_2"] }), ["pap_1", "pap_2"]);
});

test("a card that names no paper asks for nothing, rather than guessing one", () => {
  assert.deepEqual(paperIdsFrom({}), []);
  assert.deepEqual(paperIdsFrom(null), []);
  assert.deepEqual(paperIdsFrom({ title: "A paper about agents" }), []);
});

/* ----------------------------------------------------------------- report */

const outcome = (patch = {}) => ({
  paperId: "pap_1",
  title: "A paper about agents",
  itemKey: "ABCD1234",
  how: "lookup",
  hasFile: true,
  hasPdf: true,
  problem: "",
  ...patch,
});

test("the report names the item keys, because that is what reader is given", () => {
  const text = summarize([outcome()]);
  assert.match(text, /ABCD1234/);
  assert.match(text, /1 with the PDF attached/);
});

test("a paper saved without a file is called out, not counted as readable", () => {
  const text = summarize([outcome({ hasFile: false, hasPdf: false })]);
  assert.match(text, /No file for ABCD1234/);
  assert.match(text, /cannot read pages/);
  assert.match(text, /0 with the PDF attached/);
});

test("a snapshot is not counted as the paper", () => {
  // The lookup saves the publisher's landing page when it can find no PDF.
  // Calling that "the PDF attached" would send `reader` at an abstract and
  // get back a keynote that looks like every other keynote.
  const text = summarize([outcome({ hasFile: true, hasPdf: false })]);
  assert.match(text, /0 with the PDF attached/);
  assert.match(text, /Only a web snapshot for ABCD1234/);
  assert.doesNotMatch(text, /No file for/);
});

test("a paper already in the library is reported as already there", () => {
  assert.match(summarize([outcome({ how: "already" })]), /Already in the library/);
});

test("an item with no file is called out however it got there", () => {
  // A paper added on an earlier run, whose item the user has since deleted,
  // is "already added" and not readable. Both have to be said, or `reader` is
  // sent at pages that do not exist.
  const text = summarize([outcome({ how: "already", hasFile: false, hasPdf: false })]);
  assert.match(text, /Already in the library/);
  assert.match(text, /No file for ABCD1234/);
});

test("a failure carries its reason", () => {
  const text = summarize([
    outcome({ how: "failed", itemKey: "", hasFile: false, hasPdf: false, problem: "the lookup found nothing" }),
  ]);
  assert.match(text, /Could not add 1/);
  assert.match(text, /the lookup found nothing/);
});

test("an empty card says what the coordinator should send instead", () => {
  assert.match(summarize([]), /paper_ids/);
});
