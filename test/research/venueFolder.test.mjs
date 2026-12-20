// Which folder a scored paper belongs in, when the folder is a conference.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanVenueName,
  venueFolderName,
  venueFromLabel,
} from "../../src/modules/research/venueFolder.ts";

/** A paper as the state holds it, with only the fields this decision reads. */
const paper = (patch = {}) => ({
  source: "venue",
  venue: "ICML 2026",
  label: "oral@ICML 2026",
  ...patch,
});

test("a swept paper is filed under the venue the program named", () => {
  assert.equal(venueFolderName(paper()), "ICML 2026");
});

test("a preprint belongs to no venue folder, whatever its venue field says", () => {
  // The one that matters: arXiv rows carry the venue a paper is *aiming* at,
  // and filing those under ICML 2026 would put papers in a conference's folder
  // that the conference never accepted.
  assert.equal(venueFolderName(paper({ source: "arxiv" })), null);
  assert.equal(venueFolderName(paper({ source: "s2", venue: "ICML 2026" })), null);
  assert.equal(venueFolderName(paper({ source: "hf" })), null);
  assert.equal(venueFolderName(paper({ source: "library" })), null);
});

test("the label carries the venue when the venue field was never written", () => {
  assert.equal(venueFolderName(paper({ venue: "" })), "ICML 2026");
  assert.equal(
    venueFolderName(paper({ venue: "  ", label: "long@ACL 2026" })),
    "ACL 2026",
  );
});

test("a row older than papers.label falls back to the candidate's label", () => {
  assert.equal(
    venueFolderName(paper({ venue: "", label: "" }), { label: "spotlight@NeurIPS 2026" }),
    "NeurIPS 2026",
  );
});

test("a venue nobody recorded is no folder at all, not an empty one", () => {
  assert.equal(venueFolderName(paper({ venue: "", label: "" })), null);
  assert.equal(venueFolderName(paper({ venue: "", label: "preprint" })), null);
  assert.equal(venueFolderName(paper({ venue: "   ", label: "" }), { label: "" }), null);
});

test("venueFromLabel takes the half after the @, and nothing when there is none", () => {
  assert.equal(venueFromLabel("oral@ICML 2026"), "ICML 2026");
  assert.equal(venueFromLabel("preprint"), "");
  assert.equal(venueFromLabel(""), "");
  // A label with two @ keeps everything after the first: the decision is one
  // word and the venue is the rest.
  assert.equal(venueFromLabel("oral@ICML 2026@x"), "ICML 2026@x");
});

test("a name that would become a collection is rebuilt, not trusted", () => {
  // A slash would read as another level of the path in the window's sentence
  // "Research Studio / Agent gaps / ...".
  assert.equal(cleanVenueName("ICML/2026"), "ICML 2026");
  assert.equal(cleanVenueName("ICML\\2026"), "ICML 2026");
  assert.equal(cleanVenueName("  ICML   2026  "), "ICML 2026");
  assert.equal(cleanVenueName("ICML\n2026\t"), "ICML 2026");
  assert.equal(cleanVenueName(""), null);
  assert.equal(cleanVenueName("   "), null);
});

test("an absurd name is cut, and still ends up usable", () => {
  const long = cleanVenueName(`ICML ${"x".repeat(200)}`);
  assert.ok(long);
  assert.ok(long.length <= 60);
  // Cut, then trimmed again: a name may not end in the space the cut left.
  assert.equal(long, long.trim());
});
