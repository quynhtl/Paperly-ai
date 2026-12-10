// Finding a paper's open-access copy when the only thing naming it is its
// title -- and, far more importantly, refusing to find the wrong one.
//
// The rules are pure, so the whole of them is testable here with no network and
// no app: two recorded answers (arXiv's Atom feed and Semantic Scholar's
// title-match record, shaped like the live ones) in, one identifier or nothing
// out. The requests are in library.ts, which needs Zotero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseArxivAtom } from "../../src/modules/research/mcp/scholarSearchTools.ts";
import {
  MIN_TITLE_CHARS,
  arxivCandidates,
  arxivIdFromDoi,
  arxivTitleUrl,
  authorsAgree,
  certainMatch,
  filesForMatch,
  isCertainMatch,
  normalizeTitle,
  s2MatchCandidates,
  s2MatchUrl,
  searchableTitle,
  surnamesOf,
  titlesAgree,
} from "../../src/modules/research/titleLookup.ts";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (name) => readFileSync(join(fixtures, name), "utf8");

/** The row a conference sweep writes: a title, authors, a venue page. */
const SWEEP_ROW = {
  title: "What Do Agents Learn from Trajectory-SFT: Semantics or Interfaces?",
  authors: ["Haoyu Huang", "Mei-Ling Chen", "Tomás Ferreira"],
};

const candidate = (patch = {}) => ({
  title: SWEEP_ROW.title,
  authors: [...SWEEP_ROW.authors],
  arxivId: "2602.01611",
  doi: null,
  pdfUrl: null,
  ...patch,
});

/* ------------------------------------------------------------ normalising */

test("a title is reduced to the letters and digits in it", () => {
  assert.equal(
    normalizeTitle("What Do Agents Learn from Trajectory-SFT: Semantics or Interfaces?"),
    "what do agents learn from trajectory sft semantics or interfaces",
  );
  // The differences that say nothing about which paper it is: a program page
  // hyphenates, arXiv does not, a publisher adds a subtitle colon.
  assert.equal(normalizeTitle("Chain-of-Thought Prompting"), normalizeTitle("Chain of Thought\nPrompting"));
  assert.equal(normalizeTitle("Schrödinger Bridges"), normalizeTitle("Schrodinger  bridges"));
  // NFKD unpacks the superscript onto the word, so "Transformer²" and
  // "Transformer 2" stay different titles. That is the safe direction: it can
  // only refuse a match, never invent one.
  assert.equal(normalizeTitle("Transformer² at Scale"), "transformer2 at scale");
});

test("letters that are not Latin stay distinct, so two papers do not merge", () => {
  // The whole reason the filter is \p{L} and not a-z: dropping non-ASCII would
  // make these one title, and attaching one paper's PDF to the other.
  assert.notEqual(normalizeTitle("α-divergence estimators"), normalizeTitle("β-divergence estimators"));
  assert.equal(normalizeTitle("α-divergence estimators"), "α divergence estimators");
});

test("titles agree only when they are equal once normalised", () => {
  assert.equal(titlesAgree(SWEEP_ROW.title, "What do agents learn from trajectory SFT: semantics or interfaces?"), true);
  // Not a substring, not a prefix, not "close enough". This is a different
  // paper, and it is the shape a reply or an extended version comes in.
  assert.equal(titlesAgree(SWEEP_ROW.title, `${SWEEP_ROW.title} A Reply`), false);
  assert.equal(titlesAgree(SWEEP_ROW.title, "What Do Agents Learn from Trajectory-SFT?"), false);
  assert.equal(titlesAgree("PlugMem", "PlugMem: A Task-Agnostic Plugin Memory Module"), false);
});

test("a title too short to be an identity is no evidence at all", () => {
  // Acronyms get reused. With nothing but the name to go on, Paperly refuses.
  assert.equal(titlesAgree("BERT", "BERT"), false);
  assert.equal(searchableTitle("RAGEN"), false);
  assert.equal(searchableTitle(""), false);
  assert.equal(searchableTitle("RAGEN-2: Reasoning Collapse in Agentic RL"), true);
  assert.equal(normalizeTitle("BERT").length < MIN_TITLE_CHARS, true);
});

/* ---------------------------------------------------------------- authors */

test("a surname is the part Zotero would sort on", () => {
  assert.deepEqual(surnamesOf(["Haoyu Huang"]), ["huang"]);
  assert.deepEqual(surnamesOf(["Huang, Haoyu"]), ["huang"]);
  assert.deepEqual(surnamesOf(["Tomás Ferreira"]), ["ferreira"]);
  assert.deepEqual(surnamesOf(["A. Okonkwo", "Okonkwo, A."]), ["okonkwo"]);
  // A mononym is its own surname rather than half a name.
  assert.deepEqual(surnamesOf(["Plato"]), ["plato"]);
  assert.deepEqual(surnamesOf(["", "   "]), []);
});

test("authors agree on one surname in common, and not on none", () => {
  assert.equal(authorsAgree(["Haoyu Huang", "Mei-Ling Chen"], ["H. Huang", "T. Ferreira"]), true);
  assert.equal(authorsAgree(["Haoyu Huang"], ["Pavel Mihaylov", "K. Adeyemi"]), false);
  // "This source did not say" is not "nobody wrote it": a program page often
  // lists no authors, and the title equality still has to hold.
  assert.equal(authorsAgree([], ["Pavel Mihaylov"]), true);
  assert.equal(authorsAgree(["Haoyu Huang"], []), true);
});

/* ------------------------------------------------------------- the rule */

test("the same title by different people is not the same paper", () => {
  assert.equal(isCertainMatch(SWEEP_ROW, candidate()), true);
  assert.equal(
    isCertainMatch(SWEEP_ROW, candidate({ authors: ["Pavel Mihaylov", "K. Adeyemi"] })),
    false,
  );
});

test("a candidate that names no id and no file is passed over", () => {
  assert.equal(certainMatch(SWEEP_ROW, [candidate({ arxivId: null })]), null);
  assert.deepEqual(certainMatch(SWEEP_ROW, [candidate({ arxivId: null }), candidate()]), candidate());
});

test("arXiv's feed: the reply and the namesake are refused, the paper is taken", () => {
  const entries = parseArxivAtom(fixture("arxiv-title-match.atom"));
  const candidates = arxivCandidates(entries);
  assert.equal(candidates.length, 3);
  // The two halves of the rule, one each, and both hits come before the real
  // paper in the feed -- so the rule has to reject them rather than take the
  // first thing arXiv ranked highest.
  //
  // Entry 1 is "... ? A Reply": a longer title, and it shares an author with
  // the row, so only title equality can refuse it.
  assert.equal(authorsAgree(SWEEP_ROW.authors, candidates[0].authors), true);
  assert.equal(isCertainMatch(SWEEP_ROW, candidates[0]), false);
  // Entry 2 carries this paper's title character for character and none of its
  // authors, so only the author rule can refuse it.
  assert.equal(titlesAgree(SWEEP_ROW.title, candidates[1].title), true);
  assert.equal(isCertainMatch(SWEEP_ROW, candidates[1]), false);
  const match = certainMatch(SWEEP_ROW, candidates);
  assert.equal(match?.arxivId, "2602.01611");
  // Versionless: the bare id resolves to the newest version, and the feed's
  // "2602.01611v1" would pin an older PDF than the link a person would follow.
  assert.deepEqual(filesForMatch(match), [
    { url: "https://arxiv.org/pdf/2602.01611", title: "Preprint PDF" },
  ]);
});

test("a paper nobody has a copy of comes back as no match", () => {
  const candidates = arxivCandidates(parseArxivAtom(fixture("arxiv-title-match.atom")));
  assert.equal(certainMatch({ title: "PlugMem: A Task-Agnostic Plugin Memory Module for LLM Agents", authors: [] }, candidates), null);
  assert.deepEqual(arxivCandidates(parseArxivAtom("")), []);
});

/* -------------------------------------------------- Semantic Scholar's answer */

test("the title-match record is read for its ids, not its open-access link", () => {
  const candidates = s2MatchCandidates(JSON.parse(fixture("s2-title-match.json")));
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].arxivId, "2603.03296");
  // Measured on the live endpoint: the record is right and openAccessPdf is
  // empty. externalIds is what carries this step.
  assert.equal(candidates[0].pdfUrl, null);
  const wanted = {
    title: "PlugMem: A Task-Agnostic Plugin Memory Module for LLM Agents",
    authors: ["Zhong-Wei Xie", "Haoyu Huang"],
  };
  assert.equal(certainMatch(wanted, candidates)?.arxivId, "2603.03296");
  assert.deepEqual(filesForMatch(candidates[0]), [
    { url: "https://arxiv.org/pdf/2603.03296", title: "Preprint PDF" },
  ]);
});

test("an answer shape Paperly does not recognise is no match, never a match", () => {
  assert.deepEqual(s2MatchCandidates({ error: "Title match not found" }), []);
  assert.deepEqual(s2MatchCandidates(null), []);
  assert.deepEqual(s2MatchCandidates("<html>maintenance</html>"), []);
  assert.deepEqual(s2MatchCandidates({ data: {} }), []);
  // A row with nothing in it is read as a row with nothing in it, and the rule
  // throws it away rather than matching an empty title against an empty title.
  const empty = s2MatchCandidates({ data: [{}] });
  assert.deepEqual(empty, [{ title: "", authors: [], arxivId: null, doi: null, pdfUrl: null }]);
  assert.equal(certainMatch(SWEEP_ROW, empty), null);
});

/* ----------------------------------------------------------- what to fetch */

test("a match with only a publisher's DOI yields no file, by design", () => {
  // Nothing here can turn a bare DOI into a PDF without writing the DOI onto
  // the user's item, and this surface only ever adds attachments.
  assert.deepEqual(filesForMatch(candidate({ arxivId: null, doi: "10.1145/3712345.3712399" })), []);
  assert.equal(arxivIdFromDoi("10.1145/3712345.3712399"), null);
  assert.equal(arxivIdFromDoi("10.1016/j.aei.2026.105454"), null);
  assert.equal(arxivIdFromDoi(""), null);
  assert.deepEqual(
    s2MatchCandidates({ data: [{ title: "x", externalIds: { DOI: "10.1016/j.aei.2026.105454" } }] })[0].arxivId,
    null,
  );
});

test("an arXiv DOI is an arXiv id spelled out, and is read as one", () => {
  // The real shape of the one row of five that this step would otherwise have
  // left with no file (ProcMEM, 2026-12-10): no hit on arXiv's title search, a
  // certain match at Semantic Scholar, and no `ArXiv` key -- the id is only in
  // the DOI, under arXiv's own DataCite prefix. Reading it is not guessing
  // where a publisher keeps its files; the id is there.
  const candidates = s2MatchCandidates(JSON.parse(fixture("s2-title-match-doi-only.json")));
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].arxivId, "2602.01869");
  assert.equal(candidates[0].doi, "10.48550/arXiv.2602.01869");
  assert.equal(candidates[0].pdfUrl, null);
  const wanted = {
    title: "ProcMEM: Learning Reusable Procedural Memory from Experience via Non-Parametric PPO for LLM Agents",
    authors: ["Haoyu Huang", "Zhong-Wei Xie"],
  };
  assert.equal(certainMatch(wanted, candidates)?.arxivId, "2602.01869");
  assert.deepEqual(filesForMatch(candidates[0]), [
    { url: "https://arxiv.org/pdf/2602.01869", title: "Preprint PDF" },
  ]);
  // The prefix is written both ways in the wild, and a version suffix comes off
  // here like everywhere else in this file.
  assert.equal(arxivIdFromDoi("10.48550/ARXIV.2602.01869"), "2602.01869");
  assert.equal(arxivIdFromDoi("10.48550/arxiv.2602.01869v2"), "2602.01869");
  assert.equal(arxivIdFromDoi("  10.48550/arXiv.cs.CL/0112017  "), "cs.CL/0112017");
  // An `ArXiv` key, when there is one, still wins: it needs no reading at all.
  assert.equal(
    s2MatchCandidates({ data: [{ externalIds: { ArXiv: "2603.03296v1", DOI: "10.48550/arXiv.2602.01869" } }] })[0]
      .arxivId,
    "2603.03296",
  );
});

test("an open-access link the source named is tried after arXiv's own", () => {
  const pdfUrl = "https://aclanthology.org/2026.acl-long.17.pdf";
  assert.deepEqual(filesForMatch(candidate({ pdfUrl })), [
    { url: "https://arxiv.org/pdf/2602.01611", title: "Preprint PDF" },
    { url: pdfUrl, title: "Open-access PDF" },
  ]);
  assert.deepEqual(filesForMatch(candidate({ arxivId: null, pdfUrl })), [
    { url: pdfUrl, title: "Open-access PDF" },
  ]);
});

/* ------------------------------------------------------------- the queries */

test("the queries ask each service the question it is built for", () => {
  // arXiv: a phrase search on the normalised title, because the punctuation is
  // exactly what differs between a program page and arXiv's metadata.
  assert.equal(
    arxivTitleUrl(SWEEP_ROW.title),
    "https://export.arxiv.org/api/query?search_query=" +
      encodeURIComponent('ti:"what do agents learn from trajectory sft semantics or interfaces"') +
      "&start=0&max_results=5",
  );
  // Semantic Scholar: the title as written, to the endpoint whose whole job is
  // this one question, asking for the fields the rule and the file paths need.
  const url = s2MatchUrl("  PlugMem:  A Task-Agnostic  Plugin Memory Module ");
  assert.equal(
    url,
    "https://api.semanticscholar.org/graph/v1/paper/search/match?query=" +
      encodeURIComponent("PlugMem: A Task-Agnostic Plugin Memory Module") +
      "&fields=title,authors,externalIds,openAccessPdf",
  );
});
