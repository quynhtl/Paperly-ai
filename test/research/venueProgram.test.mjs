// Where a conference sweep's papers come from, with no network: the recorded
// shape of a virtual-site dump and of the ACL Anthology's XML in, rows with the
// venue's own decision out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  attachAbstracts,
  countsLine,
  isFailure,
  miniconfDecision,
  parseAnthologyProgram,
  parseMiniconfProgram,
  resolveVenue,
  selectVenueRows,
  venueLabel,
} from "../../src/modules/research/venueProgram.ts";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (name) => readFileSync(join(fixtures, name), "utf8");

const icml = resolveVenue("ICML 2026");
const acl = resolveVenue("ACL 2026");

test("a venue is resolved however the flow spells it", () => {
  assert.equal(icml.kind, "miniconf");
  assert.equal(icml.label, "ICML 2026");
  assert.match(icml.programUrl, /icml\.cc\/static\/virtual\/data\/icml-2026-orals-posters\.json$/);
  // The flow's own command still talks in OpenReview venue ids.
  assert.equal(resolveVenue("ICML.cc/2026/Conference").label, "ICML 2026");
  assert.equal(resolveVenue("neurips 2026").label, "NeurIPS 2026");
  assert.equal(resolveVenue("NIPS 2026").label, "NeurIPS 2026");
  assert.equal(acl.kind, "anthology");
  assert.match(acl.programUrl, /2026\.acl\.xml$/);
});

test("a venue with no readable program says which one it is and why", () => {
  const aaai = resolveVenue("AAAI 2026");
  assert.ok(isFailure(aaai));
  // The scout spent two runs on "check the venue id" once. Never again: the
  // message has to carry the measurement, not a guess.
  assert.match(aaai.error, /OJS/);
  assert.match(aaai.error, /403/);
  assert.match(aaai.error, /ICML, ICLR, NeurIPS/);

  const colm = resolveVenue("COLM 2026");
  assert.ok(isFailure(colm));
  assert.match(colm.error, /OpenReview/);

  const nothing = resolveVenue("Workshop on Everything 2026");
  assert.ok(isFailure(nothing));
  assert.match(nothing.error, /do not sweep a different venue/i);

  const undated = resolveVenue("ICML");
  assert.ok(isFailure(undated));
  assert.match(undated.error, /year/);
});

test("the decision is read from the event type first, then from the words", () => {
  // ICML 2026: an oral whose decision still says spotlight. The talk wins.
  assert.equal(miniconfDecision("Oral", "Accept (spotlight)"), "oral");
  // ICML again: a spotlight that the schedule files under Poster.
  assert.equal(miniconfDecision("Poster", "Accept (spotlight)"), "spotlight");
  // ECCV's third event type, over a decision that says Poster.
  assert.equal(miniconfDecision("Spotlight", "Accept Poster"), "spotlight");
  // NeurIPS lowercases, ICLR capitalises.
  assert.equal(miniconfDecision("Poster", "Accept (oral)"), "oral");
  assert.equal(miniconfDecision("Poster", "Accept (Poster)"), "poster");
  assert.equal(miniconfDecision("Poster", "Accept (regular)"), "poster");
  assert.equal(miniconfDecision("", ""), "");
  // A venue that publishes a decision and no schedule at all is still accepted.
  assert.equal(miniconfDecision("", "Accepted"), "accepted");
});

test("a program becomes rows, counted by what the venue decided", () => {
  const program = parseMiniconfProgram(fixture("venue-program.json"), icml);
  assert.ok(!isFailure(program));
  assert.equal(program.total, 6, "seven events, six papers");
  // The fifth paper has no published decision, but the schedule still put it on
  // a poster board, and that is what the venue decided about it.
  assert.deepEqual(program.counts, { oral: 2, spotlight: 2, poster: 2 });
  assert.equal(countsLine(program), "6 accepted papers: 2 oral, 2 spotlight, 2 poster");

  const first = program.rows[0];
  // The id has to carry the venue: every row here is filed under one source.
  assert.equal(first.id, "icml-2026-66328");
  assert.equal(first.key, "66328");
  assert.deepEqual(first.authors, ["Zhiyuan Han", "Beier Zhu"]);
  assert.equal(first.link, "https://icml.cc/virtual/2026/oral/66328");
  assert.equal(venueLabel(first, icml), "oral@ICML 2026");
  assert.equal(venueLabel(program.rows[4], icml), "poster@ICML 2026");

  // The same paper scheduled as a poster and as a talk is one paper, and it is
  // the talk: NeurIPS 2026 does this to 139 of its papers.
  const twice = program.rows.filter((row) => row.title.startsWith("Twice Scheduled"));
  assert.equal(twice.length, 1);
  assert.equal(twice[0].decision, "oral");
  assert.equal(twice[0].id, "icml-2026-66351");
});

test("a venue that publishes only part of its program is not swept at all", () => {
  const program = parseMiniconfProgram(fixture("venue-truncated.json"), resolveVenue("CVPR 2026"));
  assert.ok(isFailure(program));
  assert.match(program.error, /only 2 of its 5163/);
  assert.match(program.error, /credentials/);
  assert.match(program.error, /do not sweep a different venue/i);
});

test("a program that arrived cut off is reported as that, not as an empty venue", () => {
  const half = fixture("venue-program.json").slice(0, 400);
  const program = parseMiniconfProgram(half, icml);
  assert.ok(isFailure(program));
  assert.match(program.error, /cut-off download/);
});

test("abstracts are joined on the source's own id and kept bounded", () => {
  const program = parseMiniconfProgram(fixture("venue-program.json"), icml);
  const rows = attachAbstracts(program.rows, fixture("venue-abstracts.json"));
  assert.match(rows[0].abstract, /memory survives a long run/);
  // The fifth paper has no abstract in the file, and that is not an error.
  assert.equal(rows[4].abstract, "");
  // A broken abstracts file leaves the rows as they were.
  assert.deepEqual(attachAbstracts(program.rows, "{not json"), program.rows);
});

test("the Anthology gives volumes, and says so by labelling them", () => {
  const program = parseAnthologyProgram(fixture("venue-anthology.xml"), acl);
  assert.ok(!isFailure(program));
  assert.equal(program.total, 4);
  assert.deepEqual(program.counts, { long: 2, short: 2 });
  const first = program.rows[0];
  // <fixed-case> and friends are markup inside the title, not words in it.
  assert.equal(first.title, "Discover and Prove: Agentic Theorem Proving in Lean 4");
  assert.equal(first.id, "2026.acl-long.3");
  assert.equal(first.link, "https://aclanthology.org/2026.acl-long.3/");
  assert.deepEqual(first.authors, ["Chengwu Liu", "Yichun Yin"]);
  assert.equal(venueLabel(first, acl), "long@ACL 2026");
  assert.match(first.abstract, /searches for proofs/);
  assert.equal(venueLabel(program.rows[2], acl), "short@ACL 2026");

  // A paper filed with a doi and no url still gets the Anthology's own id,
  // built from the collection, the volume and the paper's number.
  const byDoi = program.rows[3];
  assert.equal(byDoi.id, "2026.acl-short.12");
  assert.equal(byDoi.link, "https://aclanthology.org/2026.acl-short.12/");
});

test("a year the Anthology has not published yet is a clear miss", () => {
  const program = parseAnthologyProgram("<collection id='2027.acl'></collection>", resolveVenue("ACL 2027"));
  assert.ok(isFailure(program));
  assert.match(program.error, /no papers filed under ACL 2027/);
});

test("selecting reads title, keywords and abstract, and never cuts the orals off", () => {
  const program = parseMiniconfProgram(fixture("venue-program.json"), icml);
  const withAbstracts = { ...program, rows: attachAbstracts(program.rows, fixture("venue-abstracts.json")) };

  const agents = selectVenueRows(withAbstracts, { match: ["agent"], only: "all", limit: 10 });
  assert.equal(agents.matched, 3);
  assert.deepEqual(
    agents.rows.map((row) => row.decision),
    ["oral", "spotlight", "spotlight"],
  );

  // "planning" is only in the keywords of one row and the abstract of the same.
  const planning = selectVenueRows(withAbstracts, { match: ["planning"], only: "all", limit: 10 });
  assert.deepEqual(planning.rows.map((row) => row.title), ["Planning Horizons in Long-Running Agents"]);

  // A cap reports what it cut, and keeps the strongest decision.
  const capped = selectVenueRows(withAbstracts, { match: [], only: "all", limit: 2 });
  assert.equal(capped.matched, 6);
  assert.deepEqual(capped.rows.map((row) => row.decision), ["oral", "oral"]);

  const talks = selectVenueRows(withAbstracts, { match: [], only: "oral+spotlight", limit: 10 });
  assert.equal(talks.matched, 4);
  assert.equal(selectVenueRows(withAbstracts, { match: [], only: "oral", limit: 10 }).matched, 2);
  assert.equal(selectVenueRows(withAbstracts, { match: ["nothing here"], only: "all", limit: 10 }).matched, 0);
});
