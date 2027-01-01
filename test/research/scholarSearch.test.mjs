// The scholar-search MCP server with no network and no clock: recorded bodies
// in, text for a model out. The fixtures beside this file are shaped like the
// real answers (arXiv's Atom feed, Semantic Scholar's graph and
// recommendations, OpenReview's API2 notes, Hugging Face's daily list).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  ARXIV_MIN_INTERVAL_MS,
  SCHOLAR_SEARCH_TOOLS,
  callScholarSearchTool,
  createScholarSearchHost,
  createThrottle,
  ARXIV_BACKOFF_BASE_MS,
  ARXIV_BACKOFF_MAX_MS,
  arxivBackoffMs,
  arxivFailure,
  arxivGet,
  openreviewFailure,
  clearVenueCache,
  VENUE_CACHE_MS,
  retryAfterMs,
  parseArxivAtom,
  qualityFromLabel,
  scoreCandidate,
} from "../../src/modules/research/mcp/scholarSearchTools.ts";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (name) => readFileSync(join(fixtures, name), "utf8");

/** A clock that only moves when something sleeps, so waits are provable. */
function fakeClock() {
  const sleeps = [];
  let at = 1_000_000;
  return {
    sleeps,
    now: () => at,
    sleep: async (ms) => {
      sleeps.push(ms);
      at += ms;
    },
    advance: (ms) => {
      at += ms;
    },
  };
}

/**
 * A fake GET. `routes` maps a substring of the URL to a body, a status, or a
 * thrown error; every call is recorded.
 */
function fakeFetch(routes) {
  const calls = [];
  return {
    calls,
    async fetchText(url, headers, options) {
      calls.push({ url, headers, options });
      for (const [match, answer] of Object.entries(routes)) {
        if (url.includes(match)) {
          if (typeof answer === "function") {
            return answer(url);
          }
          return answer;
        }
      }
      return { status: 404, text: "not found" };
    },
  };
}

function deps(routes, { key = "", clock = fakeClock() } = {}) {
  const http = fakeFetch(routes);
  return {
    fetchText: http.fetchText,
    s2ApiKey: () => key,
    now: clock.now,
    sleep: clock.sleep,
    version: "0.9.40",
    // test-only handles
    calls: http.calls,
    clock,
  };
}

/* ------------------------------------------------------------- throttle */

test("the arXiv throttle waits three seconds between calls and keeps order", async () => {
  const clock = fakeClock();
  const throttle = createThrottle(clock, ARXIV_MIN_INTERVAL_MS);
  const order = [];
  const starts = [];
  const task = (name) => async () => {
    order.push(`start ${name}`);
    starts.push(clock.now());
    order.push(`end ${name}`);
    return name;
  };

  const first = await throttle.run(task("a"));
  const second = await throttle.run(task("b"));
  assert.deepEqual([first, second], ["a", "b"]);
  assert.deepEqual(clock.sleeps, [ARXIV_MIN_INTERVAL_MS], "the second call waited out the interval");
  assert.equal(starts[1] - starts[0], ARXIV_MIN_INTERVAL_MS);
});

test("overlapping throttled calls do not interleave", async () => {
  const clock = fakeClock();
  const throttle = createThrottle(clock, ARXIV_MIN_INTERVAL_MS);
  const order = [];
  const task = (name) => async () => {
    order.push(`start ${name}`);
    await Promise.resolve();
    await Promise.resolve();
    order.push(`end ${name}`);
    return name;
  };

  const results = await Promise.all([
    throttle.run(task("a")),
    throttle.run(task("b")),
    throttle.run(task("c")),
  ]);
  assert.deepEqual(results, ["a", "b", "c"], "order is preserved");
  assert.deepEqual(order, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  assert.deepEqual(clock.sleeps, [ARXIV_MIN_INTERVAL_MS, ARXIV_MIN_INTERVAL_MS]);
});

test("a throttled failure does not block the calls behind it", async () => {
  const clock = fakeClock();
  const throttle = createThrottle(clock, 3000);
  const failed = throttle.run(async () => {
    throw new Error("arXiv hung up");
  });
  const after = throttle.run(async () => "fine");
  await assert.rejects(failed, /hung up/);
  assert.equal(await after, "fine");
});

test("time already spent counts towards the interval", async () => {
  const clock = fakeClock();
  const throttle = createThrottle(clock, 3000);
  await throttle.run(async () => {
    clock.advance(2500);
  });
  await throttle.run(async () => undefined);
  assert.deepEqual(clock.sleeps, [500]);
});

/* ------------------------------------------------------------ arXiv Atom */

test("the Atom reader pulls what a digest needs out of a recorded feed", () => {
  const entries = parseArxivAtom(fixture("arxiv-query.atom"));
  assert.equal(entries.length, 3);
  const [first, second] = entries;
  assert.equal(first.id, "http://arxiv.org/abs/2612.01844v1");
  assert.equal(first.arxivId, "2612.01844v1");
  assert.equal(
    first.title,
    "Draft & Verify at Scale: Speculative Decoding for Long-Context Reasoning",
    "entities decoded, wrapped titles collapsed",
  );
  assert.match(first.summary, /staged verifier recovers 2\.3x/);
  assert.equal(first.published, "2026-12-03T18:02:11Z");
  assert.equal(first.updated, "2026-12-03T18:02:11Z");
  assert.deepEqual(first.authors, ["Mei-Ling Chen", "Tomás Ferreira", "A. Okonkwo"]);
  assert.equal(first.primaryCategory, "cs.LG");
  assert.deepEqual(first.categories, ["cs.LG", "cs.CL"]);
  assert.equal(second.primaryCategory, "cs.CL");
  assert.match(second.summary, /counterexample for <4B/, "numeric entities decoded");
});

test("the Atom reader is tolerant: junk, no entries, an unclosed entry", () => {
  assert.deepEqual(parseArxivAtom(""), []);
  assert.deepEqual(parseArxivAtom("<html><body>502 Bad Gateway</body></html>"), []);
  assert.deepEqual(parseArxivAtom('<feed><entrypoint>x</entrypoint></feed>'), []);
  const cut = parseArxivAtom("<feed><entry><id>http://arxiv.org/abs/1</id><title>Half an entry</title>");
  assert.equal(cut.length, 1);
  assert.equal(cut[0].title, "Half an entry");
});

test("arxiv_query: the URL, the throttle, the since filter", async () => {
  const d = deps({ "export.arxiv.org": { status: 200, text: fixture("arxiv-query.atom") } });
  const result = await callScholarSearchTool(
    "arxiv_query",
    { categories: ["cs.LG", "cs.CL"], keywords: ['speculative "decoding"'], since: "2026-11-01", limit: 10 },
    d,
  );
  assert.equal(result.isError, undefined);
  const { url, headers } = d.calls[0];
  // https: arXiv 301s plain http to exactly this URL over TLS.
  assert.ok(url.startsWith("https://export.arxiv.org/api/query?search_query="), url);
  assert.equal(
    decodeURIComponent(/search_query=([^&]*)/.exec(url)[1]),
    '(cat:cs.LG OR cat:cs.CL) AND (all:"speculative decoding")',
  );
  assert.match(url, /&sortBy=submittedDate&sortOrder=descending$/);
  assert.match(url, /&start=0&max_results=20/, "asks for more than the limit, to survive the since cut");
  assert.equal(headers.Accept, "application/atom+xml");

  assert.match(result.text, /Draft & Verify at Scale/);
  assert.match(result.text, /arXiv:2612\.01844v1/);
  assert.match(result.text, /submitted 2026-12-03/);
  assert.match(result.text, /1 older than 2026-11-01 were dropped/);
  assert.doesNotMatch(result.text, /An Older Survey/);

  await callScholarSearchTool("arxiv_query", { categories: ["cs.LG"] }, d);
  assert.deepEqual(d.clock.sleeps, [ARXIV_MIN_INTERVAL_MS], "a second arXiv call waits its turn");
});

test("arxiv_query needs something to search for, and reports arXiv's failures", async () => {
  const empty = await callScholarSearchTool("arxiv_query", { categories: [], keywords: [] }, deps({}));
  assert.equal(empty.isError, true);
  assert.match(empty.text, /at least one category or keyword/);

  const badDate = await callScholarSearchTool(
    "arxiv_query",
    { categories: ["cs.LG"], since: "last Tuesday" },
    deps({ "export.arxiv.org": { status: 200, text: fixture("arxiv-query.atom") } }),
  );
  assert.equal(badDate.isError, true);
  assert.match(badDate.text, /not a date/);

  const down = await callScholarSearchTool(
    "arxiv_query",
    { categories: ["cs.LG"] },
    deps({ "export.arxiv.org": { status: 503, text: "" } }),
  );
  assert.equal(down.isError, true);
  assert.match(down.text, /HTTP 503/);

  const html = await callScholarSearchTool(
    "arxiv_query",
    { categories: ["cs.LG"] },
    deps({ "export.arxiv.org": { status: 200, text: "<html>maintenance</html>" } }),
  );
  assert.equal(html.isError, true);
  assert.match(html.text, /did not return an Atom feed/);

  const offline = await callScholarSearchTool(
    "arxiv_query",
    { categories: ["cs.LG"] },
    deps({
      "export.arxiv.org": () => {
        throw new Error("NS_ERROR_OFFLINE");
      },
    }),
  );
  assert.equal(offline.isError, true);
  assert.match(offline.text, /NS_ERROR_OFFLINE/);
});

/* -------------------------------------------------------- Semantic Scholar */

test("s2_forpaper: URL, fields, and the no-key notice", async () => {
  const d = deps({ "recommendations/v1/papers/forpaper": { status: 200, text: fixture("s2-forpaper.json") } });
  const result = await callScholarSearchTool("s2_forpaper", { id: "arXiv:2612.01844", limit: 5 }, d);
  assert.equal(result.isError, undefined);
  assert.equal(
    d.calls[0].url,
    "https://api.semanticscholar.org/recommendations/v1/papers/forpaper/arXiv%3A2612.01844" +
      "?fields=title,year,publicationDate,venue,authors,externalIds,citationCount&limit=5",
  );
  assert.equal(d.calls[0].headers["x-api-key"], undefined);
  assert.match(result.text, /1\. Staged Verification for Long-Context Drafts \(2026, ICLR\)/);
  assert.match(result.text, /arXiv:2603\.11119 — https:\/\/arxiv\.org\/abs\/2603\.11119 — 12 citations/);
  assert.match(result.text, /2\. Rejection Sampling Without a Draft Model \(2025\)/);
  assert.match(result.text, /DOI:10\.1145\/3712345\.3712399/);
  assert.match(result.text, /No Semantic Scholar API key is set/);
  assert.match(result.text, /Paperly's settings/);
});

test("a key is sent as a header and silences the notice", async () => {
  const d = deps(
    { "recommendations/v1/papers/forpaper": { status: 200, text: fixture("s2-forpaper.json") } },
    { key: "s2-secret" },
  );
  const result = await callScholarSearchTool("s2_forpaper", { id: "CorpusId:7" }, d);
  assert.equal(d.calls[0].headers["x-api-key"], "s2-secret");
  assert.match(d.calls[0].url, /limit=20$/, "the default limit");
  assert.doesNotMatch(result.text, /API key is set/);
});

test("s2_recommend falls back to forpaper and says what it dropped", async () => {
  const d = deps({ "forpaper": { status: 200, text: fixture("s2-forpaper.json") } });
  const withNegatives = await callScholarSearchTool(
    "s2_recommend",
    { positiveIds: ["arXiv:2612.01844", "arXiv:2611.20007"], negativeIds: ["DOI:10.1/x"] },
    d,
  );
  assert.equal(withNegatives.isError, undefined);
  assert.match(d.calls[0].url, /forpaper\/arXiv%3A2612\.01844/);
  assert.match(withNegatives.text, /1 negative example\(s\) were ignored/);
  assert.match(withNegatives.text, /POST endpoint/);

  const manyPositives = await callScholarSearchTool(
    "s2_recommend",
    { positiveIds: ["arXiv:1", "arXiv:2"] },
    d,
  );
  assert.match(manyPositives.text, /Only the first of the 2 positive ids was used/);

  const none = await callScholarSearchTool("s2_recommend", { positiveIds: [] }, d);
  assert.equal(none.isError, true);
  assert.match(none.text, /at least one positive paper id/);
});

test("s2_citations: contexts, intents and influence come through", async () => {
  const d = deps({ "/citations": { status: 200, text: fixture("s2-citations.json") } });
  const result = await callScholarSearchTool("s2_citations", { id: "arXiv:2612.01844", limit: 3 }, d);
  assert.equal(
    d.calls[0].url,
    "https://api.semanticscholar.org/graph/v1/paper/arXiv%3A2612.01844/citations" +
      "?fields=title,year,publicationDate,venue,authors,externalIds,contexts,intents,isInfluential&limit=3",
  );
  assert.match(result.text, /Papers citing arXiv:2612\.01844/);
  assert.match(result.text, /influential/);
  assert.match(result.text, /intent: methodology, background/);
  assert.match(result.text, /cites it as: "Our staged verifier follows/);
  assert.match(result.text, /L\. Moreau, S\. Adeyemi, H\. Park, D\. Novak, et al\./, "author lists are cut");
});

test("s2_author_papers reads the graph endpoint", async () => {
  const d = deps({ "/author/": { status: 200, text: fixture("s2-author-papers.json") } });
  const result = await callScholarSearchTool("s2_author_papers", { authorId: "1741101" }, d);
  assert.equal(
    d.calls[0].url,
    "https://api.semanticscholar.org/graph/v1/author/1741101/papers" +
      "?fields=title,year,publicationDate,venue,externalIds,citationCount&limit=20",
  );
  assert.match(result.text, /Papers by author 1741101/);
  assert.match(result.text, /On Tokeniser Mismatch \(2024, EMNLP\)/);
  assert.match(result.text, /authors unknown/, "this endpoint returns no authors");
});

test("429 says plainly that a key fixes it; other failures say what to try", async () => {
  const limited = await callScholarSearchTool(
    "s2_citations",
    { id: "arXiv:1" },
    deps({ "/citations": { status: 429, text: "Too Many Requests" } }),
  );
  assert.equal(limited.isError, true);
  assert.match(limited.text, /rate limiting Paperly \(HTTP 429\)/);
  assert.match(limited.text, /An API key fixes this|an API key fixes this/);

  const limitedWithKey = await callScholarSearchTool(
    "s2_citations",
    { id: "arXiv:1" },
    deps({ "/citations": { status: 429, text: "" } }, { key: "k" }),
  );
  assert.match(limitedWithKey.text, /Even with a key/);

  const missing = await callScholarSearchTool(
    "s2_forpaper",
    { id: "arXiv:nope" },
    deps({ "forpaper": { status: 404, text: "" } }),
  );
  assert.equal(missing.isError, true);
  assert.match(missing.text, /does not know that id/);

  const broken = await callScholarSearchTool(
    "s2_forpaper",
    { id: "arXiv:1" },
    deps({ "forpaper": { status: 200, text: "<html>maintenance</html>" } }),
  );
  assert.equal(broken.isError, true);
  assert.match(broken.text, /was not JSON/);

  const serverError = await callScholarSearchTool(
    "s2_author_papers",
    { authorId: "1" },
    deps({ "/author/": { status: 500, text: "" } }),
  );
  assert.equal(serverError.isError, true);
  assert.match(serverError.text, /HTTP 500/);
});

test("an empty answer is not an error", async () => {
  const d = deps({ "forpaper": { status: 200, text: '{"recommendedPapers": []}' } });
  const result = await callScholarSearchTool("s2_forpaper", { id: "arXiv:1" }, d);
  assert.equal(result.isError, undefined);
  assert.match(result.text, /recommends nothing from arXiv:1/);
  assert.match(result.text, /No Semantic Scholar API key is set/);
});

/* ------------------------------------------------------------ OpenReview */

test("openreview_venue: decisions, replies and the forum link", async () => {
  const d = deps({ "api2.openreview.net": { status: 200, text: fixture("openreview-notes.json") } });
  const result = await callScholarSearchTool(
    "openreview_venue",
    { venueId: "ICLR.cc/2026/Conference", withReplies: true },
    d,
  );
  assert.equal(
    d.calls[0].url,
    "https://api2.openreview.net/notes?content.venueid=ICLR.cc%2F2026%2FConference&limit=50&details=replies",
  );
  assert.match(result.text, /Staged Verification for Long-Context Drafts \(2026, ICLR\.cc\/2026\/Conference\)/);
  assert.match(result.text, /decision: ICLR 2026 oral/);
  assert.match(result.text, /https:\/\/openreview\.net\/forum\?id=Qx7LmN2pZa/);
  assert.match(result.text, /speculative decoding, long context, inference/);
  assert.match(result.text, /decision not published yet/, "the second note has none");

  const plain = await callScholarSearchTool("openreview_venue", { venueId: "x" }, d);
  assert.equal(plain.isError, undefined);
  assert.doesNotMatch(d.calls[1].url, /details=replies/);
});

test("openreview_venue reports a bad venue id and a bad body", async () => {
  const notFound = await callScholarSearchTool(
    "openreview_venue",
    { venueId: "ICRL.cc/2026" },
    deps({ "api2.openreview.net": { status: 400, text: "" } }),
  );
  assert.equal(notFound.isError, true);
  assert.match(notFound.text, /HTTP 400 for venue "ICRL.cc\/2026"/);
  assert.doesNotMatch(notFound.text, /Check the venue id/);

  const garbage = await callScholarSearchTool(
    "openreview_venue",
    { venueId: "x" },
    deps({ "api2.openreview.net": { status: 200, text: "not json" } }),
  );
  assert.equal(garbage.isError, true);
  assert.match(garbage.text, /was not JSON/);

  const none = await callScholarSearchTool(
    "openreview_venue",
    { venueId: "x" },
    deps({ "api2.openreview.net": { status: 200, text: '{"notes": []}' } }),
  );
  assert.equal(none.isError, undefined);
  assert.match(none.text, /no submissions under venue id "x"/);
});

/* ---------------------------------------------------------- Hugging Face */

test("hf_daily sorts by upvotes", async () => {
  const d = deps({ "daily_papers": { status: 200, text: fixture("hf-daily.json") } });
  const result = await callScholarSearchTool("hf_daily", {}, d);
  assert.equal(d.calls[0].url, "https://huggingface.co/api/daily_papers");
  assert.match(result.text, /1\. Draft & Verify at Scale: Speculative Decoding/);
  assert.match(result.text, /112 upvotes/);
  assert.match(result.text, /2\. Tree Drafting Is All You Need\? \(2026/);
  assert.match(result.text, /41 upvotes/);
  assert.match(result.text, /popularity only/);
});

test("hf_daily never breaks a digest", async () => {
  for (const routes of [
    { daily_papers: { status: 500, text: "" } },
    { daily_papers: { status: 200, text: "<html>nope</html>" } },
    {
      daily_papers: () => {
        throw new Error("DNS failed");
      },
    },
  ]) {
    const result = await callScholarSearchTool("hf_daily", {}, deps(routes));
    assert.equal(result.isError, undefined, `${JSON.stringify(Object.keys(routes))} must not be an error`);
    assert.match(result.text, /secondary signal/);
    assert.match(result.text, /unavailable/);
  }

  const empty = await callScholarSearchTool("hf_daily", {}, deps({ daily_papers: { status: 200, text: "[]" } }));
  assert.equal(empty.isError, undefined);
  assert.match(empty.text, /empty today/);
});

/* -------------------------------------------------------- venue program */

const venueRoutes = {
  "orals-posters.json": { status: 200, text: fixture("venue-program.json") },
  "abstracts.json": { status: 200, text: fixture("venue-abstracts.json") },
  "2026.acl.xml": { status: 200, text: fixture("venue-anthology.xml") },
};

test("a venue sweep answers with the venue's own decision on every row", async () => {
  clearVenueCache();
  const http = deps(venueRoutes);
  const result = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http);
  assert.equal(result.isError, undefined);
  // The headline a sweep reports: the whole venue, counted.
  assert.match(result.text, /ICML 2026 — 6 accepted papers: 2 oral, 2 spotlight, 2 poster/);
  assert.match(result.text, /label: oral@ICML 2026/);
  assert.match(result.text, /label: spotlight@ICML 2026/);
  assert.match(result.text, /the venue said: Accept \(spotlight\)/);
  assert.match(result.text, /venue:icml-2026-66328/);
  assert.match(result.text, /memory survives a long run/);
  assert.match(result.text, /3 of 6 papers match/);
  // The sweep has to be told to carry the label, or it will summarise it away.
  assert.match(result.text, /label` copied exactly/);
  assert.ok(!result.text.includes("Veda"), "a paper that matches nothing is not shown");
});

test("the program is fetched once per venue, with a timeout the big ones need", async () => {
  clearVenueCache();
  const http = deps(venueRoutes);
  await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http);
  const first = http.calls.length;
  assert.equal(first, 2, "the program and its abstracts");
  assert.ok(
    http.calls.every((call) => call.options?.timeoutMs >= 120000),
    "a 22.7 MB program does not arrive in 30 seconds",
  );

  // A second question about the same venue is answered from what was read.
  const again = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["diffusion"] }, http);
  assert.equal(http.calls.length, first, "no second fetch");
  assert.match(again.text, /Veda: Scalable Video Diffusion/);

  // Six hours later it is read again: a venue adds papers after it announces.
  http.clock.advance(VENUE_CACHE_MS + 1);
  await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http);
  assert.equal(http.calls.length, first + 2);
});

test("a sweep still runs when the abstracts file is the thing that failed", async () => {
  clearVenueCache();
  const http = deps({ ...venueRoutes, "abstracts.json": { status: 503, text: "busy" } });
  const result = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http);
  assert.equal(result.isError, undefined);
  assert.match(result.text, /abstracts file answered HTTP 503/);
  assert.match(result.text, /titles and keywords only/);
  assert.match(result.text, /label: oral@ICML 2026/);
});

/* ----------------------------------------------- what a project has read */

/** The one thing scholar_search may ask about a project (ADR-0012). */
function project(rows, { id = "proj_1", fail = false } = {}) {
  const asked = [];
  return {
    asked,
    projectId: id,
    heldVenueRows: async (venue) => {
      asked.push(venue);
      if (fail) {
        throw new Error("state.sqlite is locked");
      }
      return rows;
    },
  };
}

test("a second sweep is not handed the slice the first one read", async () => {
  clearVenueCache();
  const held = project([
    { sourceId: "icml-2026-66328", label: "oral@ICML 2026" },
    { sourceId: "icml-2026-66333", label: "spotlight@ICML 2026" },
  ]);
  const result = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["agent"] },
    deps(venueRoutes),
    held,
  );
  assert.deepEqual(held.asked, ["ICML 2026"], "asked about this venue and nothing else");
  assert.equal(result.isError, undefined);
  // The venue's own numbers are untouched: three papers do match "agent".
  assert.match(result.text, /3 of 6 papers match, 2 of them already scored by this project and left out; 1 shown/);
  assert.match(result.text, /2 row\(s\) left out were scored by an earlier sweep/);
  assert.ok(!result.text.includes("venue:icml-2026-66328"), "the row it already scored is gone");
  assert.match(result.text, /venue:icml-2026-66341/, "and the one it has not is still here");
});

test("a row whose label changed comes back, because that is the verdict arriving", async () => {
  clearVenueCache();
  const held = project([
    // Stored as a poster; the program now calls this one a spotlight.
    { sourceId: "icml-2026-66341", label: "poster@ICML 2026" },
    { sourceId: "icml-2026-66333", label: "spotlight@ICML 2026" },
  ]);
  const result = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["agent"] },
    deps(venueRoutes),
    held,
  );
  assert.match(result.text, /venue:icml-2026-66341/);
  assert.match(result.text, /label: spotlight@ICML 2026/);
  assert.match(result.text, /1 of them already scored/);
  assert.match(result.text, /never left out/);
});

test("words with nothing new behind them say so, and say where the spent words are", async () => {
  clearVenueCache();
  const http = deps(venueRoutes);
  const first = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http);
  // What the answer showed, read back out of it: id and label per row, in the
  // shape write_candidates would have stored them.
  const rows = [...first.text.matchAll(/venue:(icml-\S+)[\s\S]*?label: (\S+@ICML 2026)/g)].map((hit) => ({
    sourceId: hit[1],
    label: hit[2],
  }));
  assert.equal(rows.length, 3);
  const held = project(rows);

  const again = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http, held);
  assert.equal(again.isError, undefined);
  assert.match(again.text, /All 3 rows matching \[agent\] were already scored by this project/);
  // One row reads as one row: "All 1 rows" was in the first live answer.
  const one = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: [rows[0].sourceId.includes("66328") ? "Omni-Perception" : "agent"] },
    http,
    project([rows.find((row) => row.sourceId.includes("66328"))]),
  );
  assert.match(one.text, /The one row matching \[Omni-Perception\] was already scored/);
  assert.match(again.text, /get_venue_sweeps/);
  assert.match(again.text, /no cursor/);
  // Not the other miss: the venue does have papers about agents.
  assert.ok(!again.text.includes("None of them match"));
  assert.ok(!again.text.includes("Widen the words"));
});

test("a state that cannot be read hides nothing and says it hid nothing", async () => {
  clearVenueCache();
  const broken = project([], { fail: true });
  const result = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["agent"] },
    deps(venueRoutes),
    broken,
  );
  assert.equal(result.isError, undefined);
  assert.match(result.text, /could not read which rows this project already scored/);
  assert.match(result.text, /state\.sqlite is locked/);
  assert.match(result.text, /3 of 6 papers match; 3 shown/, "nothing hidden");
});

test("a call that names no project is answered, and told that nothing was hidden", async () => {
  clearVenueCache();
  const result = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, deps(venueRoutes));
  assert.match(result.text, /named no project/);
  assert.match(result.text, /3 of 6 papers match; 3 shown/);
  // The same, when a project is passed but the header did not name one.
  const anonymous = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["agent"] },
    deps(venueRoutes),
    project([{ sourceId: "icml-2026-66328", label: "oral@ICML 2026" }], { id: null }),
  );
  assert.match(anonymous.text, /named no project/);
  assert.match(anonymous.text, /venue:icml-2026-66328/);
});

test("no other tool is given anything about the project", async () => {
  clearVenueCache();
  const held = project([{ sourceId: "icml-2026-66328", label: "oral@ICML 2026" }]);
  const http = deps({
    ...venueRoutes,
    "export.arxiv.org": { status: 200, text: fixture("arxiv-query.atom") },
    "api.semanticscholar.org": { status: 200, text: JSON.stringify({ data: [], recommendedPapers: [] }) },
    "huggingface.co": { status: 200, text: "[]" },
  });
  for (const [name, args] of [
    ["arxiv_query", { categories: ["cs.AI"], keywords: ["memory"] }],
    ["s2_recommend", { positiveIds: ["arXiv:2601.00001"] }],
    ["s2_forpaper", { paperId: "arXiv:2601.00001" }],
    ["s2_citations", { paperId: "arXiv:2601.00001" }],
    ["s2_author_papers", { authorId: "1741101" }],
    ["hf_daily", {}],
  ]) {
    await callScholarSearchTool(name, args, http, held);
  }
  // The port exists for one tool. If another ever reaches for it, this fails
  // before the boundary ADR-0012 drew quietly moves.
  assert.deepEqual(held.asked, []);
});

test("the cache holds the venue, never one project's view of it", async () => {
  clearVenueCache();
  const http = deps(venueRoutes);
  const mine = project([{ sourceId: "icml-2026-66328", label: "oral@ICML 2026" }], { id: "proj_mine" });
  const yours = project([], { id: "proj_yours" });

  const first = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http, mine);
  assert.ok(!first.text.includes("venue:icml-2026-66328"));
  const fetches = http.calls.length;

  // Same venue, same words, a different project: the program is served from
  // the cache, and the row the other project had scored is here.
  const second = await callScholarSearchTool("venue_program", { venue: "ICML 2026", match: ["agent"] }, http, yours);
  assert.equal(http.calls.length, fetches, "no second fetch");
  assert.match(second.text, /venue:icml-2026-66328/);
  assert.match(second.text, /3 of 6 papers match; 3 shown/);
});

test("the Anthology's rows say they are volumes, not talks", async () => {
  clearVenueCache();
  const result = await callScholarSearchTool("venue_program", { venue: "ACL 2026", match: ["agent"] }, deps(venueRoutes));
  assert.match(result.text, /label: long@ACL 2026/);
  assert.match(result.text, /ACL publishes no oral\/poster decision/);
  // One file, with the abstracts already in it.
  assert.match(result.text, /searches for proofs/);
});

test("titles for every match beat abstracts for a handful", async () => {
  // The first in-app sweep asked for 100 rows and got seven, because an
  // abstract and a keyword list cost more than the rest of a row together and
  // the answer is capped at 4000 characters. The scout read the cut as the
  // tool refusing to answer and called it eight times with different words.
  clearVenueCache();
  const many = {
    count: 40,
    next: null,
    previous: null,
    results: Array.from({ length: 40 }, (unused, index) => ({
      id: 70000 + index,
      name: `Agentic memory, paper number ${index + 1} of a long program`,
      eventtype: index === 0 ? "Oral" : "Poster",
      decision: "Accept (regular)",
      keywords: ["agents", "memory", "tool use", "planning"],
      virtualsite_url: `/virtual/2026/poster/${70000 + index}`,
      authors: [{ fullname: "Ada Lovelace" }, { fullname: "Alan Turing" }],
    })),
  };
  const abstracts = Object.fromEntries(
    many.results.map((row) => [String(row.id), "What an agent remembers, and for how long. ".repeat(6)]),
  );
  const http = deps({
    "orals-posters.json": { status: 200, text: JSON.stringify(many) },
    "abstracts.json": { status: 200, text: JSON.stringify(abstracts) },
  });

  const all = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["agentic memory"], limit: 40 },
    http,
  );
  assert.ok(!all.text.includes("What an agent remembers"), "the abstracts gave way to the titles");
  assert.match(all.text, /Abstracts and keywords are left out/);
  assert.match(all.text, /only: "oral\+spotlight"/);
  // The rows are held to RESULT_LIMIT; the notes under them are short and sit
  // outside that budget, as they do for every tool here.
  assert.ok(all.text.length <= 5000, `one answer, not ${all.text.length} characters`);

  // 4000 characters is the cap on an MCP answer, so a venue of thousands is
  // never listed whole. What matters is that the answer counts the rows it
  // prints, and the live sweep's did not: it said "40 shown" over 13 rows.
  const titles = all.text.match(/label: /g).length;
  assert.ok(titles >= 15, `${titles} titles fit`);
  assert.match(all.text, new RegExp(`40 of 40 papers match; ${titles} shown`));
  assert.match(all.text, new RegExp(`${40 - titles} more rows matched than this answer has room for`));
  assert.match(all.text, /a smaller `limit` shows you fewer of the venue, not more of it/);
  assert.ok(!all.text.includes("were cut to keep this answer short"), "counted once, not twice");

  // Narrow it and the abstracts come back whole.
  const few = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["paper number 7 of"], limit: 40 },
    http,
  );
  assert.match(few.text, /What an agent remembers/);
  assert.match(few.text, /keywords: agents, memory/);
  assert.ok(!few.text.includes("Abstracts and keywords are left out"));
  assert.ok(!few.text.includes("cut short"));

  // In between: eleven rows, which is too many for a full abstract each and
  // too few to be worth stripping to titles. They get the room that is left.
  const some = await callScholarSearchTool(
    "venue_program",
    { venue: "ICML 2026", match: ["number 1"], limit: 40 },
    http,
  );
  assert.match(some.text, /11 of 40 papers match; 11 shown/);
  assert.match(some.text, /What an agent remembers/);
  assert.match(some.text, /The abstracts are cut short/);
  assert.ok(!some.text.includes("keywords: agents"), "the keywords paid for the abstracts");
  assert.ok(some.text.length <= 5000, `one answer, not ${some.text.length} characters`);

});

test("a venue nobody can read is reported, and nothing is swept in its place", async () => {
  clearVenueCache();
  const aaai = await callScholarSearchTool("venue_program", { venue: "AAAI 2026" }, deps(venueRoutes));
  assert.equal(aaai.isError, true);
  assert.match(aaai.text, /403/);

  // The year that has not happened: a 404 on the program, not an empty sweep.
  const missing = await callScholarSearchTool("venue_program", { venue: "ICML 2031" }, deps({}));
  assert.equal(missing.isError, true);
  assert.match(missing.text, /Check the year/);
  assert.match(missing.text, /Do not sweep a different venue/i);
});

/* -------------------------------------------------------------- dispatch */

test("every declared tool is dispatched, and nothing else is", async () => {
  const routes = {
    "export.arxiv.org": { status: 200, text: fixture("arxiv-query.atom") },
    "forpaper": { status: 200, text: fixture("s2-forpaper.json") },
    "/citations": { status: 200, text: fixture("s2-citations.json") },
    "/author/": { status: 200, text: fixture("s2-author-papers.json") },
    "api2.openreview.net": { status: 200, text: fixture("openreview-notes.json") },
    "daily_papers": { status: 200, text: fixture("hf-daily.json") },
    "orals-posters.json": { status: 200, text: fixture("venue-program.json") },
    "abstracts.json": { status: 200, text: fixture("venue-abstracts.json") },
  };
  const args = {
    arxiv_query: { categories: ["cs.LG"] },
    s2_recommend: { positiveIds: ["arXiv:1"] },
    s2_forpaper: { id: "arXiv:1" },
    s2_citations: { id: "arXiv:1" },
    s2_author_papers: { authorId: "1" },
    openreview_venue: { venueId: "ICLR.cc/2026/Conference" },
    venue_program: { venue: "ICML 2026" },
    hf_daily: {},
  };
  assert.deepEqual(
    SCHOLAR_SEARCH_TOOLS.map((tool) => tool.name).sort(),
    Object.keys(args).sort(),
    "the declared list and the dispatcher agree",
  );
  for (const tool of SCHOLAR_SEARCH_TOOLS) {
    const result = await callScholarSearchTool(tool.name, args[tool.name], deps(routes));
    assert.equal(result.isError, undefined, `${tool.name}: ${result.text}`);
    assert.ok(result.text.length > 0 && result.text.length < 4600, `${tool.name} answer stays small`);
  }

  const unknown = await callScholarSearchTool("rm_rf", {}, deps(routes));
  assert.equal(unknown.isError, true);
  assert.match(unknown.text, /Unknown tool rm_rf/);
  assert.match(unknown.text, /arxiv_query/);
});

test("every tool declares no PDF, and the schemas are the shape mcpProtocol checks", () => {
  for (const tool of SCHOLAR_SEARCH_TOOLS) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.match(tool.description, /never downloads the PDF|never fetched or stored/, tool.name);
    for (const name of tool.inputSchema.required || []) {
      assert.ok(tool.inputSchema.properties[name], `${tool.name} requires undeclared ${name}`);
    }
  }
});

test("a long list is cut and says so", async () => {
  const many = {
    recommendedPapers: Array.from({ length: 60 }, (unused, index) => ({
      paperId: `p${index}`,
      title: `A Rather Long Title About Speculative Decoding, Number ${index}`,
      year: 2026,
      venue: "Proceedings of Somewhere Quite Long Indeed",
      citationCount: index,
      externalIds: { ArXiv: `2612.0${1000 + index}` },
      authors: [{ name: "A. Author" }, { name: "B. Author" }],
    })),
  };
  const result = await callScholarSearchTool(
    "s2_forpaper",
    { id: "arXiv:1", limit: 60 },
    deps({ "forpaper": { status: 200, text: JSON.stringify(many) } }, { key: "k" }),
  );
  assert.equal(result.isError, undefined);
  assert.match(result.text, /of 60 results were cut to keep this answer short/);
  assert.ok(result.text.length < 4600, `too long: ${result.text.length}`);
});

/* ----------------------------------------------------------------- host */

test("the host answers as scholar-search and states the rules", () => {
  const host = createScholarSearchHost(deps({}));
  assert.deepEqual(host.serverInfo, {
    name: "scholar_search",
    title: "Scholar search",
    version: "0.9.40",
  });
  assert.equal(host.tools(), SCHOLAR_SEARCH_TOOLS);
  assert.match(host.instructions, /three seconds/);
  assert.match(host.instructions, /No PDF is ever fetched/);
  assert.match(host.instructions, /secondary popularity signal/);
});

test("the host dispatches through its own dependencies", async () => {
  const d = deps({ "daily_papers": { status: 200, text: fixture("hf-daily.json") } });
  const host = createScholarSearchHost(d);
  const result = await host.call("hf_daily", {});
  assert.match(result.text, /112 upvotes/);
  assert.equal(d.calls.length, 1);
});

/* --------------------------------------------------------------- scoring */

test("scoreCandidate weighs 0.60/0.25/0.15, clamps and rounds", () => {
  assert.equal(scoreCandidate({ relevance: 1, quality: 1, signal: 1 }), 1);
  assert.equal(scoreCandidate({ relevance: 0, quality: 0, signal: 0 }), 0);
  assert.equal(scoreCandidate({ relevance: 0.5, quality: 0, signal: 0 }), 0.3);
  assert.equal(scoreCandidate({ relevance: 0.8, quality: 1, signal: 0.2 }), 0.76);
  assert.equal(scoreCandidate({ relevance: 2, quality: -1, signal: 5 }), 0.75, "parts are clamped to 0..1");
  assert.equal(scoreCandidate({ relevance: NaN, quality: 1, signal: 0 }), 0.25);
  assert.equal(scoreCandidate({ relevance: 1 / 3, quality: 1 / 3, signal: 1 / 3 }), 0.333);
});

test("qualityFromLabel reads an acceptance decision out of a venue label", () => {
  assert.equal(qualityFromLabel("oral@NeurIPS 2026"), 1);
  assert.equal(qualityFromLabel("ICLR 2026 Spotlight"), 0.85);
  assert.equal(qualityFromLabel("poster@ICML 2026"), 0.7);
  assert.equal(qualityFromLabel("accepted@ICLR 2027"), 0.4, "the default preprint score");
  assert.equal(qualityFromLabel("preprint", 0.25), 0.25, "the caller's own preprint score");
  assert.equal(qualityFromLabel("", 2), 1, "which is clamped too");
  assert.equal(qualityFromLabel("Accept (oral)"), 1);
});

/* ------------------------- what OpenReview's refusal actually means */

const CHALLENGE = JSON.stringify({
  name: "ChallengeRequiredError",
  message: "Challenge verification required (2026-12-06-2029659)",
  status: 403,
  details: { challengeUrl: "https://openreview.net/challenge?redirect=x" },
});

test("a challenge is not a wrong venue id, and does not ask to be retried", () => {
  const text = openreviewFailure(403, CHALLENGE, "ICLR.cc/2027/Conference");
  assert.match(text, /challenge/i);
  // The old wording sent a scout chasing the id for two runs. It cannot come back.
  assert.doesNotMatch(text, /Check the venue id/);
  assert.match(text, /is not the problem/);
  assert.match(text, /do not retry/);
  assert.match(text, /do not sweep a different venue/);
  assert.match(text, /openreview\.net\/challenge/);
});

test("a challenge is recognised even when only the body says so", () => {
  assert.match(openreviewFailure(403, "challenge required", "x"), /challenge/i);
});

test("the other failures each say their own thing", () => {
  assert.match(openreviewFailure(0, "connection refused", "x"), /could not be reached/);
  assert.match(openreviewFailure(429, "", "x"), /rate-limiting/);
  // 404 is the one status where the id really could be wrong, so that is the
  // only place the advice to check it belongs.
  assert.match(openreviewFailure(404, "", "ICRL.cc/2026"), /no venue "ICRL\.cc\/2026"/);
  assert.match(openreviewFailure(404, "", "x"), /check the year/);
  assert.match(openreviewFailure(500, "", "x"), /HTTP 500/);
  assert.doesNotMatch(openreviewFailure(500, "", "x"), /check the year/);
});

test("a body that is not JSON does not throw on the way to the message", () => {
  assert.match(openreviewFailure(403, "<html>nope</html>", "x"), /HTTP 403/);
});

/* ----------------------------- going slower when arXiv says no */

test("Retry-After is read in both shapes servers send", () => {
  const now = Date.parse("2026-12-06T05:00:00Z");
  assert.equal(retryAfterMs("30", now), 30000);
  assert.equal(retryAfterMs(" 120 ", now), 120000);
  assert.equal(retryAfterMs("Sun, 06 Dec 2026 05:01:00 GMT", now), 60000);
  // A date already past is not an answer, and neither is nonsense.
  assert.equal(retryAfterMs("Sun, 06 Dec 2026 04:59:00 GMT", now), null);
  assert.equal(retryAfterMs("soon", now), null);
  assert.equal(retryAfterMs("", now), null);
});

test("the wait doubles while arXiv keeps refusing, and is capped", () => {
  const now = 0;
  assert.equal(arxivBackoffMs("", 1, now), ARXIV_BACKOFF_BASE_MS);
  assert.equal(arxivBackoffMs("", 2, now), ARXIV_BACKOFF_BASE_MS * 2);
  assert.equal(arxivBackoffMs("", 3, now), ARXIV_BACKOFF_BASE_MS * 4);
  assert.equal(arxivBackoffMs("", 40, now), ARXIV_BACKOFF_MAX_MS);
  // What the server asked for wins over the guess, up to the same cap.
  assert.equal(arxivBackoffMs("45", 1, now), 45000);
  assert.equal(arxivBackoffMs("99999", 1, now), ARXIV_BACKOFF_MAX_MS);
});

test("a refusal tells the model not to do the thing that cannot help", () => {
  const text = arxivFailure(429, 15000);
  assert.match(text, /HTTP 429/);
  assert.match(text, /15 seconds/);
  assert.match(text, /do not\s+need to wait yourself/);
  // The old message said "try one simpler query" for every status, so a
  // throttled model simplified and asked again, twice.
  assert.match(text, /simplifying the query will not help/);
  // A dropped connection is arXiv refusing too, and reads as one.
  assert.match(arxivFailure(0, 30000), /dropped the connection/);
  assert.match(arxivFailure(0, 30000), /30 seconds/);
  // A malformed query is the one case where the query really is the problem.
  assert.match(arxivFailure(400, 0), /simpler query/);
  assert.doesNotMatch(arxivFailure(400, 0), /holding the next/);
  assert.match(arxivFailure(503, 0), /HTTP 503/);
});

test("a 429 makes the next arXiv call wait, without the model asking it to", async () => {
  const clock = fakeClock();
  const answers = [{ status: 429, text: "", retryAfter: "40" }, { status: 200, text: fixture("arxiv-query.atom") }];
  let call = 0;
  const d = {
    fetchText: async () => answers[Math.min(call++, answers.length - 1)],
    s2ApiKey: () => "",
    now: clock.now,
    sleep: clock.sleep,
    version: "0.9.40",
  };

  const refused = await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  assert.equal(refused.isError, true);
  assert.match(refused.text, /40 seconds/);

  const sleptBefore = clock.sleeps.reduce((a, b) => a + b, 0);
  await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  const sleptAfter = clock.sleeps.reduce((a, b) => a + b, 0);
  // The second call really waited: the penalty is the throttle's, not advice.
  assert.ok(
    sleptAfter - sleptBefore >= 40000,
    `second call waited ${sleptAfter - sleptBefore}ms, expected at least 40000`,
  );
});

test("filing a paper and running a flow stand in the same arXiv queue", async () => {
  // library.ts looks a paper up by title while filing it, through arxivGet.
  // arXiv's limit is per machine, not per feature, so a 429 collected by the
  // filing has to slow a flow's own query down, and the interval has to be
  // kept across the two. A second throttle would honour three seconds twice
  // and still be a burst from arXiv's side.
  const clock = fakeClock();
  const answers = [{ status: 429, text: "", retryAfter: "60" }, { status: 200, text: fixture("arxiv-query.atom") }];
  let call = 0;
  const d = {
    fetchText: async () => answers[Math.min(call++, answers.length - 1)],
    s2ApiKey: () => "",
    now: clock.now,
    sleep: clock.sleep,
    version: "0.9.40",
  };

  const refused = await arxivGet("https://export.arxiv.org/api/query?search_query=ti%3A%22x%22", d);
  assert.equal(refused.status, 429);
  // The caller is told what the throttle was given, so it can say so.
  assert.equal(refused.waitMs, 60000);

  const sleptBefore = clock.sleeps.reduce((a, b) => a + b, 0);
  const answered = await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  const sleptAfter = clock.sleeps.reduce((a, b) => a + b, 0);
  assert.equal(answered.isError, undefined);
  assert.ok(
    sleptAfter - sleptBefore >= 60000,
    `the flow's query waited ${sleptAfter - sleptBefore}ms for the filing's refusal, expected at least 60000`,
  );
  // And the answer cleared the strikes for both of them.
  assert.equal((await arxivGet("https://export.arxiv.org/api/query?x", d)).waitMs, 0);
});

test("an answer clears the strikes, so a later refusal starts over", async () => {
  const clock = fakeClock();
  const answers = [
    { status: 429, text: "" },
    { status: 429, text: "" },
    { status: 200, text: fixture("arxiv-query.atom") },
    { status: 429, text: "" },
  ];
  let call = 0;
  const d = {
    fetchText: async () => answers[Math.min(call++, answers.length - 1)],
    s2ApiKey: () => "",
    now: clock.now,
    sleep: clock.sleep,
    version: "0.9.40",
  };
  const first = await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  assert.match(first.text, new RegExp(`${ARXIV_BACKOFF_BASE_MS / 1000} seconds`));
  const second = await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  assert.match(second.text, new RegExp(`${(ARXIV_BACKOFF_BASE_MS * 2) / 1000} seconds`));
  await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  const fourth = await callScholarSearchTool("arxiv_query", { categories: ["cs.CL"] }, d);
  assert.match(fourth.text, new RegExp(`${ARXIV_BACKOFF_BASE_MS / 1000} seconds`));
});

test("penalize holds a call that was already queued", async () => {
  const clock = fakeClock();
  const throttle = createThrottle(clock, 0);
  throttle.penalize(5000);
  await throttle.run(async () => "done");
  assert.ok(clock.sleeps.includes(5000), `slept ${JSON.stringify(clock.sleeps)}`);
});
