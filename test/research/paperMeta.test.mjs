// The line under a paper's title in the digest.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  labelRepeatsVenue,
  paperMeta,
  readableDate,
} from "../../src/modules/research/paperMeta.ts";

const paper = (patch = {}) => ({
  id: "pa1",
  projectId: "p1",
  source: "arxiv",
  sourceId: "2601.14192",
  title: "A paper",
  authors: ["Ada Lovelace", "Alan Turing", "Grace Hopper", "Edsger Dijkstra"],
  venue: "arXiv",
  year: 2026,
  published: "2026-11-29",
  addedToLibrary: 0,
  url: "",
  ...patch,
});

const candidate = (patch = {}) => ({
  id: "c1",
  projectId: "p1",
  paperId: "pa1",
  score: 0.5,
  relevance: 0.5,
  quality: 0.5,
  signal: 0,
  reason: "",
  label: "preprint",
  runAt: 1,
  ...patch,
});

test("a stored date is shown the way a person reads one", () => {
  assert.equal(readableDate("2026-11-29", 2026), "29 November 2026");
  assert.equal(readableDate("2026-11", 2026), "November 2026");
  assert.equal(readableDate("2026", 2026), "2026");
  // No date: the year is still better than nothing.
  assert.equal(readableDate("", 2026), "2026");
  assert.equal(readableDate("", null), "");
  // Junk in the column does not become junk on screen.
  assert.equal(readableDate("sometime last spring", 2026), "2026");
  assert.equal(readableDate("2026-13-01", 2026), "2026");
});

test("the venue is shown even when the paper is labelled", () => {
  // The old line was `label || venue`, and nearly every paper is "preprint",
  // so the venue was almost never on screen.
  const line = paperMeta(paper({ venue: "TMLR" }), candidate({ label: "preprint" }));
  assert.match(line, /TMLR/);
  assert.match(line, /preprint/);
  assert.equal(line, "Ada Lovelace, Alan Turing, Grace Hopper et al. · 29 November 2026 · TMLR · preprint");
});

test("a label that already names the venue is not printed twice", () => {
  assert.equal(labelRepeatsVenue("accepted@ICLR 2027", "ICLR 2027"), true);
  assert.equal(labelRepeatsVenue("oral@NeurIPS 2026", "NeurIPS 2026"), true);
  assert.equal(labelRepeatsVenue("preprint", "ICLR 2027"), false);
  assert.equal(labelRepeatsVenue("anything", ""), false);

  const line = paperMeta(paper({ venue: "ICLR 2027" }), candidate({ label: "accepted@ICLR 2027" }));
  assert.equal(line.match(/ICLR 2027/g).length, 1, line);
});

test("a paper with nothing but a title still produces a usable line", () => {
  const line = paperMeta(
    paper({ authors: [], venue: "", year: null, published: "" }),
    candidate({ label: "" }),
  );
  assert.equal(line, "");
  // And no stray separators when only one part is there.
  assert.equal(
    paperMeta(paper({ authors: [], venue: "", year: null, published: "" }), candidate({ label: "preprint" })),
    "preprint",
  );
});

test("three authors are named, a fourth becomes et al.", () => {
  assert.match(paperMeta(paper(), candidate()), /Grace Hopper et al\./);
  assert.doesNotMatch(paperMeta(paper({ authors: ["Ada Lovelace"] }), candidate()), /et al\./);
});
