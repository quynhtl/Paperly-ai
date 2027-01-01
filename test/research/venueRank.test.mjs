// What CORE says a conference is worth, and which papers are allowed to wear it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CORE_SOURCE,
  acceptedVenue,
  paperRank,
  venueRank,
} from "../../src/modules/research/venueRank.ts";
import { venueChoices } from "../../src/modules/research/venueProgram.ts";

test("the table is CORE2023, read on a day it can name", () => {
  assert.equal(CORE_SOURCE.ranking, "CORE2023");
  assert.match(CORE_SOURCE.url, /portal\.core\.edu\.au/);
  assert.match(CORE_SOURCE.measuredAt, /^\d{4}-\d{2}-\d{2}$/);
});

test("every rank read off the portal is the rank this answers", () => {
  for (const name of ["ICML", "ICLR", "NeurIPS", "CVPR", "ECCV", "ICCV", "ACL", "EMNLP", "AAAI", "KDD"]) {
    assert.equal(venueRank(`${name} 2026`), "A*", name);
  }
  for (const name of ["AISTATS", "NAACL", "UAI"]) {
    assert.equal(venueRank(`${name} 2026`), "A", name);
  }
});

test("a venue CORE2023 does not rank has no rank, and is not guessed at", () => {
  // COLM began after CORE2023 was published. "No rank" is the true answer
  // about the ranking, and the nearest conference's grade is not a stand-in.
  assert.equal(venueRank("COLM 2026"), null);
  // Findings is not ranked apart from ACL, and falls out of the same rule
  // without needing one of its own.
  assert.equal(venueRank("Findings 2026"), null);
  // A journal out of Semantic Scholar, and the junk around it.
  assert.equal(venueRank("Knowledge-Based Systems"), null);
  assert.equal(venueRank("arXiv"), null);
  assert.equal(venueRank(""), null);
});

test("how the venue is spelled is the user's business", () => {
  assert.equal(venueRank("neurips 2026"), "A*");
  assert.equal(venueRank("NeurIPS  2026"), "A*");
  assert.equal(venueRank("EMNLP"), "A*", "a year is not needed to know the conference");
  assert.equal(venueRank("  ICLR 2027  "), "A*");
});

/* ------------------------------------------- who is allowed to wear one */

const paper = (over = {}) => ({ source: "venue", venue: "EMNLP 2026", label: "main@EMNLP 2026", ...over });

test("a row from the conference's own program is accepted by definition", () => {
  assert.equal(acceptedVenue(paper()), "EMNLP 2026");
  assert.equal(paperRank(paper()), "A*");
  // A row that lost its venue field still carries the venue in its label.
  assert.equal(acceptedVenue(paper({ venue: "" })), "EMNLP 2026");
  assert.equal(paperRank(paper({ venue: "", label: "oral@ICML 2026" })), "A*");
});

test("a preprint aiming at a conference gets no rank", () => {
  // The failure this rule exists to prevent: arXiv fills `venue` with the
  // conference a paper is hoping for, and an A* beside it would read as an
  // acceptance the conference never granted.
  assert.equal(acceptedVenue({ source: "arxiv", venue: "ICML 2026", label: "preprint" }), null);
  assert.equal(paperRank({ source: "arxiv", venue: "ICML 2026", label: "preprint" }), null);
  assert.equal(paperRank({ source: "arxiv", venue: "ICML 2026", label: "" }), null);
  // Nor does the candidate's own label rescue it.
  assert.equal(
    paperRank({ source: "s2", venue: "NeurIPS 2026", label: "" }, { label: "preprint" }),
    null,
  );
});

test("a non-venue row whose label claims the acceptance does get one", () => {
  // Semantic Scholar knows a paper appeared at ICLR and the scout labelled it
  // so. That is an acceptance asserted, and it is allowed to carry the rank.
  assert.equal(paperRank({ source: "s2", venue: "ICLR 2027", label: "accepted@ICLR 2027" }), "A*");
  assert.equal(
    paperRank({ source: "s2", venue: "ICLR 2027", label: "" }, { label: "accepted@ICLR 2027" }),
    "A*",
  );
  // But only when the label names the venue the paper says it is in: a label
  // for a different conference says nothing about this one.
  assert.equal(paperRank({ source: "s2", venue: "ICLR 2027", label: "accepted@TMLR 2027" }), null);
});

test("an ordinary journal row is left alone", () => {
  assert.equal(paperRank({ source: "s2", venue: "Knowledge-Based Systems", label: "journal" }), null);
  assert.equal(paperRank({ source: "arxiv", venue: "arXiv", label: "preprint" }), null);
  assert.equal(paperRank({ source: "hf", venue: "arXiv via Hugging Face", label: "" }), null);
});

test("every sweepable chip that CORE ranks agrees with the table", () => {
  // The chips and the table are two hand-kept lists of the same conferences.
  // This does not demand that every chip has a rank -- Findings and COLM
  // genuinely have none -- only that the two never disagree about one.
  const ranked = venueChoices().filter((choice) => venueRank(choice.name));
  assert.ok(ranked.length >= 12, `${ranked.length} of the chips are ranked`);
  for (const choice of ranked) {
    assert.equal(
      venueRank(`${choice.name} 2026`),
      venueRank(choice.name),
      `${choice.name} reads the same with and without a year`,
    );
  }
  assert.equal(venueRank("COLM"), null);
  assert.equal(venueRank("Findings"), null);
});
