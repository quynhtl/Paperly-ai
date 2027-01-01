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
  parsePmlrProgram,
  pmlrVolumeUrl,
  resolveVenue,
  selectVenueRows,
  venueChoices,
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

test("rows this project already holds are hidden, and a changed label is not", () => {
  const program = parseMiniconfProgram(fixture("venue-program.json"), icml);
  const all = { match: [], only: "all", limit: 10 };

  // Nothing to compare against: the answer is exactly what it always was.
  assert.equal(selectVenueRows(program, all).hidden, 0);
  assert.equal(selectVenueRows(program, { ...all, held: new Map() }).hidden, 0);
  // A label with no `held`, and a `held` with no label, both hide nothing: the
  // comparison needs both halves and must never half-run.
  assert.equal(selectVenueRows(program, { ...all, label: "ICML 2026" }).hidden, 0);
  assert.equal(
    selectVenueRows(program, { ...all, held: new Map([["icml-2026-66328", "oral@ICML 2026"]]) }).hidden,
    0,
  );

  const held = new Map([
    ["icml-2026-66328", "oral@ICML 2026"],
    ["icml-2026-66333", "spotlight@ICML 2026"],
    // The venue promoted this one since the last sweep: stored as a poster,
    // the program now calls it a spotlight. This is the verdict arriving, and
    // it is the most valuable thing a second sweep can find.
    ["icml-2026-66341", "poster@ICML 2026"],
  ]);
  const second = selectVenueRows(program, { ...all, held, label: "ICML 2026" });
  // `matched` stays a fact about the venue, hidden rows included.
  assert.equal(second.matched, 6);
  assert.equal(second.hidden, 2);
  assert.deepEqual(second.rows.map((row) => row.id), [
    "icml-2026-66351",
    "icml-2026-66341",
    "icml-2026-66340",
    "icml-2026-66342",
  ]);
});

test("hiding happens before the limit, so a capped answer is all new rows", () => {
  const program = parseMiniconfProgram(fixture("venue-program.json"), icml);
  // Two of the six are already held; a limit of 3 must still return 3 new
  // rows. Filtering after the cut would have returned one.
  const held = new Map([
    ["icml-2026-66328", "oral@ICML 2026"],
    ["icml-2026-66351", "oral@ICML 2026"],
  ]);
  const selection = selectVenueRows(program, { match: [], only: "all", limit: 3, held, label: "ICML 2026" });
  assert.equal(selection.rows.length, 3);
  assert.equal(selection.hidden, 2);
  assert.ok(selection.rows.every((row) => !held.has(row.id)));
});

test("a venue whose every matching row is held reports nothing left, not nothing found", () => {
  const program = parseMiniconfProgram(fixture("venue-program.json"), icml);
  const withAbstracts = { ...program, rows: attachAbstracts(program.rows, fixture("venue-abstracts.json")) };
  const held = new Map(
    selectVenueRows(withAbstracts, { match: ["agent"], only: "all", limit: 10 }).rows.map((row) => [
      row.id,
      venueLabel(row, icml),
    ]),
  );
  const again = selectVenueRows(withAbstracts, { match: ["agent"], only: "all", limit: 10, held, label: "ICML 2026" });
  // Three matched and three were hidden: the words are spent, which is a
  // different answer from "no paper in this venue is about agents".
  assert.equal(again.matched, 3);
  assert.equal(again.hidden, 3);
  assert.equal(again.rows.length, 0);
});

/* ----------------------------------------------------------------- PMLR */

const uai = resolveVenue("UAI 2026");

test("UAI resolves to PMLR's volume index, not to a volume", () => {
  assert.equal(uai.kind, "pmlr");
  assert.equal(uai.label, "UAI 2026");
  assert.equal(uai.programUrl, "https://proceedings.mlr.press/");
  assert.equal(uai.volumeName, "UAI");
  // No abstracts file exists, so nothing must go looking for one.
  assert.equal(uai.abstractsUrl, "");
});

test("the volume for a year is read from the index, and a workshop is not it", () => {
  const index = fixture("venue-pmlr-index.html");
  assert.equal(pmlrVolumeUrl(index, uai), "https://proceedings.mlr.press/v337/");
  assert.equal(pmlrVolumeUrl(index, resolveVenue("UAI 2025")), "https://proceedings.mlr.press/v286/");

  // "TerraBytes at ICML 2025" is a workshop held at ICML. The index holds no
  // proceedings for ICML 2025, so the lookup has to come back empty rather
  // than hand a sweep a workshop's papers under the conference's name.
  const icmlVenue = (year) => ({ ...uai, label: `ICML ${year}`, year, volumeName: "ICML" });
  const workshopYear = pmlrVolumeUrl(index, icmlVenue(2025));
  assert.ok(isFailure(workshopYear), `matched ${workshopYear}`);
  assert.equal(pmlrVolumeUrl(index, icmlVenue(2026)), "https://proceedings.mlr.press/v306/");
});

test("a year PMLR has no volume for says so, and says why", () => {
  const missing = pmlrVolumeUrl(fixture("venue-pmlr-index.html"), resolveVenue("UAI 2027"));
  assert.ok(isFailure(missing));
  assert.match(missing.error, /no "Proceedings of UAI 2027" volume/);
  assert.match(missing.error, /after the conference has happened/);
  assert.match(missing.error, /do not sweep a different venue instead/i);
});

test("a PMLR volume gives titles and authors, and claims no decision", () => {
  const program = parsePmlrProgram(
    fixture("venue-pmlr-volume.html"),
    uai,
    "https://proceedings.mlr.press/v337/",
  );
  assert.ok(!isFailure(program));
  assert.equal(program.total, 3);
  assert.equal(program.rows.length, 3);

  const first = program.rows[0];
  assert.equal(first.title, "Distilling Safe LLM Systems via Soft Prompts for On Device Settings");
  // &nbsp; separates the names on the page; left alone it welds them together.
  assert.deepEqual(first.authors, [
    "Motasem Alfarra",
    "Cristina Pinneri",
    "Dana Kianfar",
    "Mohammed Almousa",
    "Christos Louizos",
  ]);
  assert.equal(first.key, "alfarra26a");
  // The venue and year go in front: "alfarra26a" is unique inside one volume
  // and meaningless in a corpus that files every venue under one source.
  assert.equal(first.id, "uai-2026-alfarra26a");
  assert.equal(first.link, "https://proceedings.mlr.press/v337/alfarra26a.html");
  assert.equal(first.decision, "accepted");
  assert.equal(first.rawDecision, "");
  assert.equal(first.abstract, "");
  assert.equal(venueLabel(first, uai), "accepted@UAI 2026");

  // One bucket holding everything: the headline must not say 3 twice.
  assert.equal(countsLine(program), "3 accepted papers");

  // Ids stay apart across the volume.
  assert.equal(new Set(program.rows.map((row) => row.id)).size, 3);
});

test("a PMLR page with no papers is a failure that names the volume", () => {
  const empty = parsePmlrProgram("<main></main>", uai, "https://proceedings.mlr.press/v337/");
  assert.ok(isFailure(empty));
  assert.match(empty.error, /v337/);
});

test("matching a PMLR volume reads the title, because that is all there is", () => {
  const program = parsePmlrProgram(
    fixture("venue-pmlr-volume.html"),
    uai,
    "https://proceedings.mlr.press/v337/",
  );
  assert.equal(selectVenueRows(program, { match: ["conformal"], only: "all", limit: 5 }).matched, 1);
  assert.equal(selectVenueRows(program, { match: ["soft prompts"], only: "all", limit: 5 }).matched, 1);
  // PMLR carries no decision, so asking only for talks asks for nothing.
  assert.equal(selectVenueRows(program, { match: [], only: "oral+spotlight", limit: 5 }).matched, 0);
});

test("UAI is sweepable now, and the venues that are not say why", () => {
  const choices = venueChoices();
  const named = (name) => choices.find((choice) => choice.name === name);

  assert.equal(named("UAI").kind, "pmlr");
  assert.equal(named("UAI").reason, "");
  assert.equal(named("ICML").kind, "miniconf");
  assert.equal(named("ACL").kind, "anthology");

  // Every blocked venue carries its reason, and no sweepable one does.
  for (const choice of choices) {
    assert.equal(choice.reason === "", choice.kind !== "blocked", `${choice.name} ${choice.kind}`);
  }
  assert.match(named("CVPR").reason, /200 of its 5163/);
  assert.match(named("AAAI").reason, /Anubis|not a bot/);
  assert.match(named("COLM").reason, /OpenReview/);

  // The chips are exactly what resolveVenue accepts: no name that a click
  // would turn into "Paperly has no accepted-paper source for that".
  for (const choice of choices.filter((entry) => entry.kind !== "blocked")) {
    const source = resolveVenue(`${choice.name} 2026`);
    assert.ok(!isFailure(source), `${choice.name}: ${source.error ?? ""}`);
    assert.equal(source.label, `${choice.name} 2026`);
  }
});

test("a venue with no source names the measurement, not a shrug", () => {
  const aaai = resolveVenue("AAAI 2026");
  assert.ok(isFailure(aaai));
  assert.match(aaai.error, /Anubis/);
  // UAI used to be on that list and is not any more.
  assert.match(aaai.error, /UAI \(titles only/);
});
