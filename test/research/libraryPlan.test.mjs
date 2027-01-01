// What a kept paper becomes in the user's own library.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KEPT_TAG,
  collectionTreeIds,
  creatorFor,
  fieldsFor,
  heldByProject,
  itemTypeFor,
  landingPageFor,
  lookupIdentifier,
  noteDate,
  paperIdentity,
  pdfUrlsFor,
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

test("an arXiv id handed back with its prefix is still an arXiv id", () => {
  // The real failure this is here for: the scholar tools answer
  // "arXiv:2612.01503" whatever found the paper, so a Hugging Face or Semantic
  // Scholar row carries an arXiv id in its own source_id while its link points
  // somewhere else. Reading only `source === "arxiv"` missed every one of
  // those -- the paper could neither be matched against the library nor looked
  // up, and so could never be read.
  assert.deepEqual(paperIdentity("hf", "arXiv:2612.01503v2", "https://huggingface.co/papers/2612.01503"), {
    doi: null,
    arxivId: "2612.01503",
  });
  assert.deepEqual(paperIdentity("s2", "arXiv:cs.CL/0112017", ""), {
    doi: null,
    arxivId: "cs.CL/0112017",
  });
});

/* -------------------------------------------------------- the look-up */

test("a paper with an arXiv id is looked up by it, which is what gets the PDF", () => {
  assert.deepEqual(lookupIdentifier(paper()), { arXiv: "2611.02612" });
});

test("a DOI is the look-up when there is no arXiv id", () => {
  assert.deepEqual(
    lookupIdentifier(paper({ source: "s2", sourceId: "s2:149e8e", url: "https://doi.org/10.5555/1234567" })),
    { DOI: "10.5555/1234567" },
  );
});

test("a paper named by nothing the outside world knows gets no look-up", () => {
  // Null is the answer that sends it down the metadata path, which is a thin
  // item rather than a wrong one.
  assert.equal(lookupIdentifier(paper({ source: "manual", sourceId: "notes-from-a-talk", url: "" })), null);
});

test("an arXiv paper always has a PDF to fall back on", () => {
  assert.deepEqual(pdfUrlsFor(paper()), ["https://arxiv.org/pdf/2611.02612"]);
});

test("an arXiv row keeps no prefix, whatever shape the tool wrote it in", () => {
  // Found in the app: the lookup asked `id_list=arXiv%3A2612.03276` and got
  // nothing, the PDF link became `/pdf/arXiv:2612.03276`, and the item's
  // archiveID read "arXiv:arXiv:2612.03276". One unstripped prefix, three
  // wrong answers.
  for (const sourceId of ["2612.03276", "arXiv:2612.03276", "arXiv:2612.03276v2", "2612.03276v3"]) {
    const row = paper({ source: "arxiv", sourceId, url: "" });
    assert.equal(paperIdentity(row.source, row.sourceId, row.url).arxivId, "2612.03276", sourceId);
    assert.deepEqual(lookupIdentifier(row), { arXiv: "2612.03276" }, sourceId);
    assert.deepEqual(pdfUrlsFor(row), ["https://arxiv.org/pdf/2612.03276"], sourceId);
    assert.equal(fieldsFor(row).archiveID, "arXiv:2612.03276", sourceId);
  }
});

test("an arXiv id written the way every scholar tool writes it still resolves", () => {
  // "arXiv:2612.01503v2" is what the tools hand back whatever found the paper,
  // and a row of that shape could neither be matched nor fetched before.
  assert.deepEqual(pdfUrlsFor(paper({ source: "s2", sourceId: "arXiv:2612.01503v2", url: "" })), [
    "https://arxiv.org/pdf/2612.01503",
  ]);
});

test("an OpenReview forum link resolves to its PDF", () => {
  assert.deepEqual(
    pdfUrlsFor(paper({ source: "openreview", sourceId: "xYz123", url: "https://openreview.net/forum?id=xYz123" })),
    ["https://openreview.net/pdf?id=xYz123"],
  );
});

test("a direct PDF link is used as it is", () => {
  assert.deepEqual(
    pdfUrlsFor(paper({ source: "manual", sourceId: "m1", url: "https://example.org/papers/thing.pdf" })),
    ["https://example.org/papers/thing.pdf"],
  );
});

test("a PDF link with a query is still a PDF link", () => {
  assert.deepEqual(
    pdfUrlsFor(paper({ source: "manual", sourceId: "m1", url: "https://example.org/get.pdf?id=7" })),
    ["https://example.org/get.pdf?id=7"],
  );
});

test("a landing page is not passed off as a PDF", () => {
  // Fetching one would attach an HTML page saved as a PDF, which is worse than
  // no file: `reader` would read it and report on it.
  assert.deepEqual(
    pdfUrlsFor(paper({ source: "manual", sourceId: "m1", url: "https://example.org/papers/thing" })),
    [],
  );
});

test("a DOI-only paper names no link, which is what sends it to the resolver", () => {
  // Nothing here can guess a publisher's file name. An empty list is the
  // signal for library.ts to fall back to Paperly's own Find Available PDF,
  // which is the only step that reaches a paper like this one -- measured on
  // an Elsevier DOI whose item landed with no file at all.
  assert.deepEqual(
    pdfUrlsFor(
      paper({
        source: "s2",
        sourceId: "DOI:10.1016/j.aei.2026.105454",
        url: "https://doi.org/10.1016/j.aei.2026.105454",
      }),
    ),
    [],
  );
});

test("an arXiv paper with a PDF link of its own gets both, best first", () => {
  // One failing says nothing about the other: arXiv throttles bursts, and a
  // mirror can be down while the canonical copy is there.
  assert.deepEqual(
    pdfUrlsFor(paper({ url: "https://example.org/mirror/2611.02612.pdf" })),
    ["https://arxiv.org/pdf/2611.02612", "https://example.org/mirror/2611.02612.pdf"],
  );
});

/* ------------------------------------------------------- landing page */

test("the page to snapshot is a page, never the PDF link that just failed", () => {
  // The five rows this was built for: a conference sweep saves the venue's own
  // page, which is not a PDF and not a DOI, and is the only readable thing
  // Paperly can get for the paper.
  assert.equal(
    landingPageFor(
      paper({
        source: "openreview",
        sourceId: "s1",
        url: "https://icml.cc/virtual/2026/poster/61062",
      }),
    ),
    "https://icml.cc/virtual/2026/poster/61062",
  );
  // OpenReview answers 403 to `pdf?id=` for every id (measured 2026-12-10), so
  // saving that URL would store the "please log in" page under the paper's
  // item. The forum page is what a person would have opened.
  assert.equal(
    landingPageFor(paper({ source: "openreview", sourceId: "xYz123", url: "https://openreview.net/pdf?id=xYz123" })),
    "https://openreview.net/forum?id=xYz123",
  );
  assert.equal(
    landingPageFor(paper({ source: "openreview", sourceId: "xYz123", url: "https://openreview.net/forum?id=xYz123" })),
    "https://openreview.net/forum?id=xYz123",
  );
});

test("an arXiv paper falls back to its abstract page, and a nameless one to nothing", () => {
  assert.equal(landingPageFor(paper()), "http://arxiv.org/abs/2611.02612");
  // A `.pdf` URL is the one thing that is not a landing page: it has already
  // been tried as a PDF by the time this is asked.
  assert.equal(
    landingPageFor(paper({ url: "https://example.org/mirror/2611.02612.pdf" })),
    "https://arxiv.org/abs/2611.02612",
  );
  assert.equal(
    landingPageFor(paper({ source: "manual", sourceId: "m1", url: "https://example.org/papers/thing.pdf" })),
    "",
  );
  assert.equal(landingPageFor(paper({ source: "manual", sourceId: "m1", url: "" })), "");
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

/* --------------------------------------------- how far a project reaches */

/**
 * A collection tree as Zotero would answer it: `Research Studio` (1) holding
 * `Agent gaps` (2), which holds `ICML 2026` (3) and `NeurIPS 2026` (4).
 */
const children = { 1: [2], 2: [3, 4], 3: [], 4: [] };
const childrenOf = (id) => children[id] ?? [];

test("a project reaches its own collection and the venue folders under it", () => {
  assert.deepEqual([...collectionTreeIds(2, childrenOf)].sort(), [2, 3, 4]);
});

test("a project with no venue folder yet reaches only itself", () => {
  assert.deepEqual([...collectionTreeIds(3, childrenOf)], [3]);
});

test("a swept paper in a venue folder is still held by the project", () => {
  // The regression this guards: filing into `<project> / ICML 2026` while the
  // rule read only the project's own id made every swept paper look as if the
  // user had dragged it out of the project. 16 rows lost their marker at once.
  const tree = collectionTreeIds(2, childrenOf);
  assert.equal(heldByProject([3], tree), true);
  assert.equal(heldByProject([4], tree), true);
  assert.equal(heldByProject([2], tree), true);
});

test("a paper dragged out of the project's tree is not held any more", () => {
  // The rule that has to survive: leaving the tree is still how the user says
  // "this is not part of this project".
  const tree = collectionTreeIds(2, childrenOf);
  assert.equal(heldByProject([1], tree), false, "the parent shelf is not the project");
  assert.equal(heldByProject([9], tree), false);
  assert.equal(heldByProject([], tree), false);
});

test("an item filed in several collections needs only one of them to count", () => {
  const tree = collectionTreeIds(2, childrenOf);
  assert.equal(heldByProject([9, 7, 3], tree), true);
});

test("a tree that points at itself still ends", () => {
  // Zotero does not make cycles, but this walk is fed by a lookup, and a walk
  // that cannot end is a frozen window.
  const loop = (id) => (id === 2 ? [3] : id === 3 ? [2, 5] : []);
  assert.deepEqual([...collectionTreeIds(2, loop)].sort(), [2, 3, 5]);
});

test("a lookup that answers nothing at all is not a crash", () => {
  assert.deepEqual([...collectionTreeIds(2, () => undefined)], [2]);
});
