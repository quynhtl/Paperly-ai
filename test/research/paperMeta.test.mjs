// The line under a paper's title in the digest.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  labelDecision,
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
  label: "",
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

test("the decision survives when the label repeats the venue", () => {
  // The first in-app sweep wrote "spotlight@ICML 2026" on 33 rows and the
  // window showed "... · ICML 2026" on every one of them: the whole label was
  // dropped for repeating the venue, decision included. Only the repeated half
  // goes.
  assert.equal(labelDecision("oral@ICML 2026", "ICML 2026"), "oral");
  assert.equal(labelDecision("accepted@ICLR 2027", "ICLR 2027"), "accepted");
  assert.equal(labelDecision("long@ACL 2026", "ACL 2026"), "long");
  // Nothing but the venue is still nothing to say.
  assert.equal(labelDecision("ICML 2026", "ICML 2026"), "");
  assert.equal(labelDecision("@ICML 2026", "ICML 2026"), "");
  // A label about something else is printed as it is.
  assert.equal(labelDecision("preprint", "arXiv"), "preprint");
  assert.equal(labelDecision("oral@ICML 2026", ""), "oral@ICML 2026");
  assert.equal(labelDecision("oral@ICML 2026", "NeurIPS 2026"), "oral@ICML 2026");

  assert.equal(
    paperMeta(
      paper({ authors: ["Ada Lovelace"], published: "", year: 2026, venue: "ICML 2026" }),
      candidate({ label: "spotlight@ICML 2026" }),
    ),
    // CORE's grade sits between the venue and what the venue decided.
    "Ada Lovelace · 2026 · ICML 2026 · A* · spotlight",
  );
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

test("a paper keeps its own label when the run that rescored it had none", () => {
  // A sweep writes the label on both the row and the paper. A later digest
  // scores the same paper without one, and the venue's decision has to survive
  // that: it is a fact about the paper, not about either run.
  const line = paperMeta(
    paper({ venue: "ICML 2026", label: "oral@ICML 2026" }),
    candidate({ label: "" }),
  );
  assert.match(line, /ICML 2026 · A\* · oral$/);
  assert.equal(line.match(/ICML 2026/g).length, 1, line);

  // The run's own label still wins while it has one.
  assert.match(
    paperMeta(paper({ venue: "arXiv", label: "oral@ICML 2026" }), candidate({ label: "preprint" })),
    /preprint$/,
  );
});

test("three authors are named, a fourth becomes et al.", () => {
  assert.match(paperMeta(paper(), candidate()), /Grace Hopper et al\./);
  assert.doesNotMatch(paperMeta(paper({ authors: ["Ada Lovelace"] }), candidate()), /et al\./);
});

/* ------------------------------------------------------ the venue's rank */

test("a conference CORE ranks wears its rank, between venue and decision", () => {
  assert.equal(
    paperMeta(
      paper({ source: "venue", authors: ["Ada Lovelace"], published: "", venue: "EMNLP 2026", label: "main@EMNLP 2026" }),
      candidate({ label: "main@EMNLP 2026" }),
    ),
    "Ada Lovelace · 2026 · EMNLP 2026 · A* · main",
  );
  assert.match(
    paperMeta(
      paper({ source: "venue", venue: "UAI 2026", label: "accepted@UAI 2026" }),
      candidate({ label: "accepted@UAI 2026" }),
    ),
    /UAI 2026 · A · accepted$/,
  );
});

test("a conference CORE2023 does not rank changes nothing about the line", () => {
  // COLM is not in CORE2023. The line is exactly what it was before ranks
  // existed -- no placeholder, no empty separator.
  assert.equal(
    paperMeta(
      paper({ source: "venue", authors: ["Ada Lovelace"], published: "", venue: "COLM 2026", label: "accepted@COLM 2026" }),
      candidate({ label: "accepted@COLM 2026" }),
    ),
    "Ada Lovelace · 2026 · COLM 2026 · accepted",
  );
  // And an ordinary journal row is untouched.
  assert.equal(
    paperMeta(
      paper({ source: "s2", authors: ["Ada Lovelace"], published: "", venue: "Knowledge-Based Systems" }),
      candidate({ label: "journal" }),
    ),
    "Ada Lovelace · 2026 · Knowledge-Based Systems · journal",
  );
});

test("a preprint hoping for a conference is not dressed up as an acceptance", () => {
  // arXiv fills `venue` with the conference a paper is aiming at. An A* here
  // would claim an acceptance the conference never granted.
  const line = paperMeta(
    paper({ authors: ["Ada Lovelace"], published: "", venue: "ICML 2026" }),
    candidate({ label: "preprint" }),
  );
  assert.equal(line, "Ada Lovelace · 2026 · ICML 2026 · preprint");
  assert.ok(!line.includes("A*"));
});
