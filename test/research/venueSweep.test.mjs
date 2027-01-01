// What a project knows about a conference it has swept, after one more sweep.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeVenueSweep,
  mergeWords,
  sweepProgress,
  sweptFraction,
} from "../../src/modules/research/venueSweep.ts";

const NOW = 1_766_000_000_000;

const merge = (held, input, now = NOW) => mergeVenueSweep("p1", "ICML 2026", held, input, now);

test("the first sweep of a venue starts its record", () => {
  const record = merge(null, {
    accepted: 6644,
    oral: 169,
    spotlight: 421,
    poster: 6054,
    words: ["agent", "memory"],
  });
  assert.deepEqual(record, {
    projectId: "p1",
    venue: "ICML 2026",
    accepted: 6644,
    oral: 169,
    spotlight: 421,
    poster: 6054,
    words: ["agent", "memory"],
    sweeps: 1,
    lastAt: NOW,
  });
});

test("a second sweep adds its words to the first sweep's", () => {
  // The whole reason the record exists: venue_program has no cursor, so the
  // next sweep has to pick words nobody has spent yet.
  const first = merge(null, { accepted: 6644, words: ["agent", "memory"] });
  const second = merge(first, { accepted: 6644, words: ["tool use", "RL"] });
  assert.deepEqual(second.words, ["agent", "memory", "tool use", "RL"]);
  assert.equal(second.sweeps, 2);
});

test("the same word twice is one word, whatever case it was typed in", () => {
  const first = merge(null, { words: ["Agent", "memory"] });
  const second = merge(first, { words: ["agent", "AGENT", "  memory  ", "RL"] });
  // The spelling somebody actually typed first is the one kept.
  assert.deepEqual(second.words, ["Agent", "memory", "RL"]);
});

test("a sweep that could not read the venue's totals does not erase them", () => {
  // The failure this guards: a run whose first line was cut would overwrite
  // 6644 with 0, and "33 of 6644" would become "33" -- which reads as a tiny
  // conference rather than as a missing number.
  const first = merge(null, { accepted: 6644, oral: 169, spotlight: 421, poster: 6054 });
  const second = merge(first, { words: ["RL"] });
  assert.equal(second.accepted, 6644);
  assert.equal(second.oral, 169);
  assert.equal(second.spotlight, 421);
  assert.equal(second.poster, 6054);
  assert.equal(second.sweeps, 2);
});

test("an explicit zero is read as silence, not as a venue of no papers", () => {
  const first = merge(null, { accepted: 6644 });
  assert.equal(merge(first, { accepted: 0 }).accepted, 6644);
  assert.equal(merge(first, { accepted: Number.NaN }).accepted, 6644);
  assert.equal(merge(first, { accepted: -5 }).accepted, 6644);
});

test("a newer reading of the venue's own totals wins", () => {
  // Unlike the words, a count is a fact about the conference, and the
  // conference is allowed to have grown since the last sweep.
  const first = merge(null, { accepted: 6000 });
  assert.equal(merge(first, { accepted: 6644 }).accepted, 6644);
});

test("sweeps are counted even when the sweep scored nothing", () => {
  const first = merge(null, {});
  const second = merge(first, {});
  assert.equal(second.sweeps, 2);
  assert.deepEqual(second.words, []);
});

test("the time is the sweep's own when it gave one, and the clock otherwise", () => {
  assert.equal(merge(null, { at: 123 }).lastAt, 123);
  assert.equal(merge(null, { at: 0 }).lastAt, NOW);
  assert.equal(merge(null, {}).lastAt, NOW);
});

test("a word list of nothing but blanks is no words", () => {
  assert.deepEqual(mergeWords([], ["", "   ", "\t"]), []);
  assert.deepEqual(mergeWords(["agent"], []), ["agent"]);
});

test("how much of a venue has been scored, when the venue said how big it is", () => {
  assert.equal(sweptFraction(33, 6644), 33 / 6644);
  assert.equal(sweptFraction(0, 6644), 0);
  // No total, no fraction: the window must say nothing rather than guess.
  assert.equal(sweptFraction(33, 0), null);
  // More scored than accepted cannot be shown as more than all of it.
  assert.equal(sweptFraction(99, 10), 1);
});

/* --------------------------------------------------- how far it has got */

const sweep = (over = {}) => ({
  projectId: "p1",
  venue: "EMNLP 2026",
  accepted: 3066,
  oral: 0,
  spotlight: 0,
  poster: 0,
  words: ["agent memory", "tool use"],
  sweeps: 1,
  lastAt: NOW,
  ...over,
});

const row = (paper, label = "") => ({ paper: { label: "", ...paper }, candidate: { label } });

test("a venue's progress counts only the rows its own program produced", () => {
  const entries = [
    row({ source: "venue", venue: "EMNLP 2026", label: "main@EMNLP 2026" }),
    row({ source: "venue", venue: "EMNLP 2026", label: "main@EMNLP 2026" }),
    row({ source: "venue", venue: "ICML 2026", label: "oral@ICML 2026" }),
    // An arXiv preprint aiming at EMNLP. The conference never accepted it, and
    // counting it would report the project further through than it is.
    row({ source: "arxiv", venue: "EMNLP 2026", label: "preprint" }),
  ];
  const progress = sweepProgress("EMNLP 2026", [sweep()], entries);
  assert.equal(progress.venue, "EMNLP 2026");
  assert.equal(progress.scored, 2);
  assert.equal(progress.accepted, 3066);
  assert.equal(progress.sweeps, 1);
  assert.deepEqual(progress.words, ["agent memory", "tool use"]);
  assert.ok(progress.fraction > 0 && progress.fraction < 0.001);
});

test("what the user typed finds the record the program wrote", () => {
  // The box is the user's to type in, and the chips are not the only way in.
  const progress = sweepProgress("emnlp  2026", [sweep()], [
    row({ source: "venue", venue: "EMNLP 2026", label: "main@EMNLP 2026" }),
  ]);
  assert.equal(progress.scored, 1);
  assert.equal(progress.sweeps, 1);
  // The venue is spelled as the program spells it, not as it was typed.
  assert.equal(progress.venue, "EMNLP 2026");
});

test("a venue nobody has swept says nothing has been swept, not zero of zero", () => {
  const progress = sweepProgress("NAACL 2026", [sweep()], []);
  assert.equal(progress.sweeps, 0);
  assert.equal(progress.scored, 0);
  assert.equal(progress.accepted, 0);
  // null, not 0: "0% of the venue" and "nobody knows how big the venue is" are
  // different answers, and the line says different things about them.
  assert.equal(progress.fraction, null);
  assert.deepEqual(progress.words, []);
});

test("a sweep that never read the venue's total still reports its words", () => {
  const progress = sweepProgress("EMNLP 2026", [sweep({ accepted: 0 })], [
    row({ source: "venue", venue: "EMNLP 2026", label: "main@EMNLP 2026" }),
  ]);
  assert.equal(progress.scored, 1);
  assert.equal(progress.fraction, null);
  assert.equal(progress.sweeps, 1);
  assert.deepEqual(progress.words, ["agent memory", "tool use"]);
});

test("a row that lost its venue field is still placed by its label", () => {
  const progress = sweepProgress("EMNLP 2026", [sweep()], [
    row({ source: "venue", venue: "", label: "main@EMNLP 2026" }),
    row({ source: "venue", venue: "", label: "" }, "main@EMNLP 2026"),
  ]);
  assert.equal(progress.scored, 2);
});
