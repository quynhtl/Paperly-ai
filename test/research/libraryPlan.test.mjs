// What a kept paper becomes in the user's own library.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KEPT_TAG,
  creatorFor,
  fieldsFor,
  itemTypeFor,
  noteDate,
  paperIdentity,
  papersToFile,
  provenanceNote,
  tagsFor,
} from "../../src/modules/research/libraryPlan.ts";

const paper = (patch = {}) => ({
  id: "pa1",
  projectId: "p1",
  source: "arxiv",
  sourceId: "2611.02612",
  title: "Scalaris",
  authors: ["Haoyu Huang", "Zhong-Wei Xie"],
  venue: "arXiv",
  year: 2026,
  published: "2026-10-06",
  addedToLibrary: 0,
  url: "http://arxiv.org/abs/2611.02612",
  ...patch,
});

const candidate = (patch = {}) => ({
  id: "ca1",
  projectId: "p1",
  paperId: "pa1",
  score: 0.27,
  relevance: 0.33,
  quality: 0,
  signal: 0,
  reason: "Puts memory inside model parameters rather than an external store.",
  label: "preprint",
  flow: "daily-digest",
  runAt: new Date(2026, 11, 6, 12, 35).getTime(),
  ...patch,
});

/* ----------------------------------------------------------- identity */

test("a paper is named by its source id or by its link", () => {
  assert.deepEqual(paperIdentity("arxiv", "2601.14192v2", ""), {
    doi: null,
    arxivId: "2601.14192",
  });
  // The case that matters: a seed paper imported from the user's own library
  // carries a Zotero item key, which names it to nobody outside Paperly.
  assert.deepEqual(paperIdentity("library", "R8SLWE8F", "http://arxiv.org/abs/2601.14192"), {
    doi: null,
    arxivId: "2601.14192",
  });
  assert.deepEqual(
    paperIdentity("library", "ABCD1234", "https://doi.org/10.1007/s11135-026-03247-2"),
    { doi: "10.1007/s11135-026-03247-2", arxivId: null },
  );
  assert.deepEqual(paperIdentity("manual", "10.1109/ACCESS.2026.1", ""), {
    doi: "10.1109/ACCESS.2026.1",
    arxivId: null,
  });
  assert.deepEqual(paperIdentity("library", "ABCD1234", "https://example.org/papers/7"), {
    doi: null,
    arxivId: null,
  });
});

/* ---------------------------------------------------------- item type */

test("the label decides the item type, not the venue", () => {
  // Nearly every paper here has a venue, and for a preprint it is "arXiv". A
  // label saying a venue took the paper is the only evidence it is more.
  assert.equal(itemTypeFor(paper(), "preprint"), "preprint");
  assert.equal(itemTypeFor(paper(), "accepted@ICLR 2027"), "conferencePaper");
  assert.equal(itemTypeFor(paper(), "oral@NeurIPS 2026"), "conferencePaper");
  assert.equal(
    itemTypeFor(paper({ source: "s2", sourceId: "abc", url: "", venue: "TMLR" }), ""),
    "journalArticle",
  );
});

test("a conference paper carries the venue the label names", () => {
  const fields = fieldsFor(paper(), "accepted@ICLR 2027");
  assert.equal(fields.conferenceName, "ICLR 2027");
  assert.equal(fields.date, "2026-10-06");
  assert.equal(fields.title, "Scalaris");
});

test("a preprint carries its repository and its arXiv id", () => {
  const fields = fieldsFor(paper(), "preprint");
  assert.equal(fields.repository, "arXiv");
  assert.equal(fields.archiveID, "arXiv:2611.02612");
  assert.equal(fields.url, "http://arxiv.org/abs/2611.02612");
  assert.equal(fields.DOI, undefined);
});

test("a field the state does not have is left out, not filled in", () => {
  // An empty field in Zotero is visibly empty; a guessed one is not.
  const fields = fieldsFor(
    paper({ published: "", year: null, url: "", venue: "", source: "manual", sourceId: "x" }),
    "",
  );
  assert.deepEqual(Object.keys(fields), ["title"]);
});

test("the year is the fallback when no full date was recorded", () => {
  assert.equal(fieldsFor(paper({ published: "" }), "").date, "2026");
});

/* ----------------------------------------------------------- creators */

test("a name splits on its last space, and a mononym does not split", () => {
  assert.deepEqual(creatorFor("Haoyu Huang"), {
    creatorType: "author",
    firstName: "Haoyu",
    lastName: "Huang",
  });
  assert.deepEqual(creatorFor("Jean-Luc de la Fontaine"), {
    creatorType: "author",
    firstName: "Jean-Luc de la",
    lastName: "Fontaine",
  });
  assert.deepEqual(creatorFor("Huang, Haoyu"), {
    creatorType: "author",
    firstName: "Haoyu",
    lastName: "Huang",
  });
  // Split in half, a mononym is a wrong name rather than a tidy one.
  assert.deepEqual(creatorFor("Plato"), {
    creatorType: "author",
    name: "Plato",
    fieldMode: 1,
  });
});

/* --------------------------------------------------------------- tags */

test("every filed paper carries one tag, and the flow that found it", () => {
  assert.deepEqual(tagsFor("daily digest"), [KEPT_TAG, "Paperly: daily digest"]);
  // A row from before Paperly recorded flows gets no flow tag rather than a guess.
  assert.deepEqual(tagsFor(""), [KEPT_TAG]);
});

/* --------------------------------------------------------------- note */

test("the note says why the paper is there, in numbers a person reads", () => {
  const note = provenanceNote(paper(), candidate(), "daily digest", noteDate(candidate().runAt));
  assert.equal(note.title, "Why Research Studio kept this");
  assert.match(note.markdown, /Kept from the \*\*daily digest\*\* run on .*2026/);
  assert.match(note.markdown, /Score \*\*27\*\* — relevance 33, quality 0, for you 0\./);
  assert.match(note.markdown, /> Puts memory inside model parameters/);
  assert.match(note.markdown, /arXiv:2611\.02612/);
});

test("the note still reads when there was no flow and no reason", () => {
  const note = provenanceNote(paper(), candidate({ reason: "", flow: "" }), "", "");
  assert.match(note.markdown, /a run Paperly did not record the flow of/);
  assert.doesNotMatch(note.markdown, /^>/m);
});

/* ------------------------------------------------------- what to file */

test("only kept papers that are not in the library already", () => {
  const entries = [
    { paper: paper({ id: "a" }), kept: true },
    { paper: paper({ id: "b" }), kept: false },
    { paper: paper({ id: "c" }), kept: null },
    // Filed once already: a second click must not make a second copy.
    { paper: paper({ id: "d", addedToLibrary: 1 }), kept: true },
  ];
  assert.deepEqual(papersToFile(entries).map((entry) => entry.paper.id), ["a"]);
});
