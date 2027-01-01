// The research state's tools, driven against a fake store and a fake gate.
//
// No Zotero here: researchStateTools.ts is pure on purpose, so what is tested
// is exactly what the Coordinator talks to -- the dispatch, the argument
// checking the MCP layer does not do, and every answer the approval gate can
// give.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// The tools file imports one pure helper by a path with no extension, which is
// how TypeScript writes it and not something Node's type stripping puts back.
// The same hook researchStateStore.test.mjs uses. Nothing in the chain reaches
// a Zotero global.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return nextResolve(`${specifier}.ts`, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

import { checkToolArguments } from "../../src/modules/agent/mcpProtocol.ts";

// Imported after the hook, because a static import is resolved before any of
// this file's code runs.
const {
  RESEARCH_STATE_TOOLS,
  callResearchStateTool,
  createResearchStateHost,
  normalizePublished,
  scholarIdFor,
  watchStampFor,
} = await import("../../src/modules/research/mcp/researchStateTools.ts");

const TOOLS_SOURCE = new URL("../../src/modules/research/mcp/researchStateTools.ts", import.meta.url);

function fakeStore(overrides = {}) {
  const calls = [];
  const record = (name, result) => (...args) => {
    calls.push([name, ...args]);
    return Promise.resolve(result);
  };
  const store = {
    calls,
    createProject: record("createProject", {
      id: "p1",
      name: "Scaling laws",
      question: "Do they hold?",
      scope: { question: "Do they hold?", include: ["cs.LG"], exclude: [] },
      budget: { tokensPerFlowK: 400, digestPapers: 40, councilIdeas: 3 },
      createdAt: 1,
      lastRun: {},
    }),
    getProject: record("getProject", {
      id: "p1",
      name: "Scaling laws",
      question: "Do they hold?",
      scope: { question: "Do they hold?", include: [], exclude: [] },
      budget: { tokensPerFlowK: 400, digestPapers: 40, councilIdeas: 3 },
      createdAt: 1,
      lastRun: { "daily-digest": { at: 1700000000000, summary: "Scored 12 papers." } },
    }),
    listProjects: record("listProjects", []),
    setLastRun: record("setLastRun", undefined),
    setBudget: record("setBudget", undefined),
    setScope: record("setScope", undefined),
    getWatchProfile: record("getWatchProfile", null),
    updateWatchProfile: record("updateWatchProfile", {
      projectId: "p1",
      keywords: ["scaling"],
      arxivCategories: [],
      seedPapers: [],
      corePapers: [],
      followedAuthors: [],
      venues: [],
      lastDaily: null,
      lastWeekly: null,
    }),
    fixPaper: record("fixPaper", {
      ok: true,
      paper: {
        id: "pa1",
        projectId: "p1",
        source: "arxiv",
        sourceId: "2601.14192",
        title: "A paper",
        authors: [],
        venue: "ICLR 2027",
        year: 2026,
        published: "2026-11-29",
        addedToLibrary: 0,
        url: "",
      },
    }),
    upsertPaper: record("upsertPaper", {
      id: "pa1",
      projectId: "p1",
      source: "arxiv",
      sourceId: "2501.00001",
      title: "A paper",
      authors: [],
      venue: "arXiv",
      year: 2025,
      addedToLibrary: 0,
      url: "",
    }),
    getPapers: record("getPapers", []),
    markAddedToLibrary: record("markAddedToLibrary", undefined),
    putKeynote: record("putKeynote", { id: "k1", paperId: "pa1", contributions: "", method: "", experiments: "", assumptions: "", limitations: "", pages: [] }),
    getKeynotes: record("getKeynotes", []),
    getClusters: record("getClusters", []),
    putClusters: record("putClusters", undefined),
    proposeClaim: record("proposeClaim", { id: "c1", projectId: "p1", text: "t", status: "proposed", section: "related-work" }),
    markClaim: record("markClaim", { claim: {}, evidence: [] }),
    getClaims: record("getClaims", []),
    getEvidence: record("getEvidence", []),
    writeCandidates: record("writeCandidates", []),
    getCandidates: record("getCandidates", []),
    recordVenueSweep: record("recordVenueSweep", {
      projectId: "p1",
      venue: "ICML 2026",
      accepted: 6644,
      oral: 169,
      spotlight: 421,
      poster: 6054,
      words: ["agent", "memory"],
      sweeps: 2,
      lastAt: 1766000000000,
    }),
    getVenueSweeps: record("getVenueSweeps", []),
    dropCandidate: record("dropCandidate", true),
    updateCandidate: record("updateCandidate", {
      id: "c1",
      projectId: "p1",
      paperId: "pa1",
      score: 0.2,
      relevance: 0.3,
      quality: 0.1,
      signal: 0,
      reason: "A reason a human can check.",
      label: "preprint",
      flow: "daily-digest",
      runAt: 1,
    }),
    recordFeedback: record("recordFeedback", undefined),
    getNegativeIds: record("getNegativeIds", []),
    getPositiveIds: record("getPositiveIds", []),
    putGaps: record("putGaps", []),
    getGaps: record("getGaps", []),
    putIdea: record("putIdea", { id: "i1", projectId: "p1", text: "t", status: "proposed", createdAt: 1 }),
    getIdeas: record("getIdeas", []),
    setIdeaStatus: record("setIdeaStatus", undefined),
    addDeadEnd: record("addDeadEnd", { id: "d1", projectId: "p1", ideaId: "i1", reason: "r", createdAt: 1 }),
    getDeadEnds: record("getDeadEnds", []),
    postForum: record("postForum", { id: "f1", projectId: "p1", ideaId: "i1", round: 1, role: "sceptic", body: "b", evidence: [], at: 1 }),
    getForum: record("getForum", []),
    setElo: record("setElo", undefined),
    getRanking: record("getRanking", []),
    putPlan: record("putPlan", { id: "e1", projectId: "p1", ideaId: "i1", config: {}, seed: 7, metric: {}, tracePath: "", status: "planned" }),
    logExperiment: record("logExperiment", undefined),
    getExperiments: record("getExperiments", []),
    setChampion: record("setChampion", undefined),
    recordDecision: record("recordDecision", { id: "de1", projectId: "p1", kind: "scope", payload: {}, decidedBy: "user", decidedAt: 1 }),
    getDecisions: record("getDecisions", []),
    putEmbedding: record("putEmbedding", undefined),
    getEmbeddings: record("getEmbeddings", []),
    nearest: record("nearest", []),
    close: record("close", undefined),
  };
  return Object.assign(store, overrides);
}

function deps(options = {}) {
  const asked = [];
  return {
    asked,
    store: options.store || fakeStore(),
    version: "0.9.40",
    currentProjectId: options.currentProjectId || (() => null),
    // Paperly's answer about the run this call belongs to. The real service
    // takes it from the flow it started; a call outside a flow has none.
    runOf: options.runOf === undefined ? () => ({ flow: "daily-digest", runAt: 1700000000000 }) : options.runOf,
    async requestApproval(request) {
      asked.push(request);
      return options.answer || { answer: "allowed" };
    },
  };
}

const inFlow = { turnId: "turn-1", projectId: "p1" };

function call(name, args, context = inFlow, dependencies = deps()) {
  return callResearchStateTool(name, args, context, dependencies);
}

/* ------------------------------------------------------------ the gate */

test("request_approval waits for the user and reports every answer", async () => {
  for (const [answer, expected] of [
    ["allowed", /allowed "Add three papers"/],
    ["denied", /declined\. Nothing was done\./],
    ["expired", /did not answer, so nothing was done/],
    ["queued", /Saved for the user.*Do not do it now/s],
  ]) {
    const dependencies = deps({ answer: { answer } });
    const result = await call(
      "request_approval",
      { kind: "add_to_library", title: "Add three papers", detail: "They answer the question.", payload: { ids: ["pa1"] } },
      inFlow,
      dependencies,
    );
    assert.match(result.text, expected, answer);
    assert.equal(result.isError, undefined, `${answer} is an answer, not a failure`);
    assert.deepEqual(dependencies.asked, [
      {
        turnId: "turn-1",
        projectId: "p1",
        kind: "add_to_library",
        title: "Add three papers",
        detail: "They answer the question.",
        payload: { ids: ["pa1"] },
      },
    ]);
  }
});

test("an allowed approval hands back the payload the user may have edited", async () => {
  const dependencies = deps({ answer: { answer: "allowed", payload: { ids: ["pa2"] } } });
  const result = await call(
    "request_approval",
    { kind: "add_to_library", title: "Add three papers", detail: "…", payload: { ids: ["pa1", "pa2"] } },
    inFlow,
    dependencies,
  );
  assert.match(result.text, /\{"ids":\["pa2"\]\}/);
});

test("no_turn is the one approval answer that is an error", async () => {
  const result = await call(
    "request_approval",
    { kind: "submit", title: "Submit", detail: "…" },
    { turnId: null, projectId: "p1" },
    deps({ answer: { answer: "no_turn" } }),
  );
  assert.equal(result.isError, true);
  assert.match(result.text, /flow has ended/);
});

test("an approval kind that is not on the list never reaches the gate", async () => {
  const dependencies = deps();
  const result = await call("request_approval", { kind: "delete_library", title: "t", detail: "d" }, inFlow, dependencies);
  assert.equal(result.isError, true);
  assert.match(result.text, /must be one of: scope, budget, add_to_library/);
  assert.deepEqual(dependencies.asked, [], "the user is not asked about a kind Paperly does not know");
});

/* ------------------------------------------------- project resolution */

test("the project comes from the argument, then the flow, then the window", async () => {
  const fromArgument = deps();
  await call("get_gaps", { project_id: "explicit" }, { turnId: "t", projectId: "from-context" }, fromArgument);
  assert.deepEqual(fromArgument.store.calls, [["getGaps", "explicit"]]);

  const fromContext = deps();
  await call("get_gaps", {}, { turnId: "t", projectId: "from-context" }, fromContext);
  assert.deepEqual(fromContext.store.calls, [["getGaps", "from-context"]]);

  const fromWindow = deps({ currentProjectId: () => "from-window" });
  await call("get_gaps", {}, { turnId: "t", projectId: null }, fromWindow);
  assert.deepEqual(fromWindow.store.calls, [["getGaps", "from-window"]]);
});

test("with no project anywhere, the tool says what to do about it", async () => {
  const dependencies = deps();
  const result = await call("get_gaps", {}, { turnId: null, projectId: null }, dependencies);
  assert.equal(result.isError, true);
  assert.match(result.text, /No project/);
  assert.match(result.text, /list_projects/);
  assert.match(result.text, /create_project/);
  assert.deepEqual(dependencies.store.calls, []);
});

/* ------------------------------------------------ argument validation */

test("arrays and objects, which the MCP layer waves through, are checked here", async () => {
  const gaps = RESEARCH_STATE_TOOLS.find((tool) => tool.name === "put_gaps");
  assert.equal(checkToolArguments(gaps, { gaps: "a gap" }), null, "the MCP layer does not look at arrays");
  const notAnArray = await call("put_gaps", { gaps: "a gap" });
  assert.equal(notAnArray.isError, true);
  assert.match(notAnArray.text, /"gaps" must be an array/);

  const emptyArray = await call("put_gaps", { gaps: [] });
  assert.match(emptyArray.text, /at least one gap/);

  const badEntry = await call("put_gaps", { gaps: [{ text: "ok" }, "nope"] });
  assert.match(badEntry.text, /"gaps\[1\]" must be an object/);

  const missingField = await call("put_gaps", { gaps: [{ confidence: 0.5 }] });
  assert.match(missingField.text, /"gaps\[0\]\.text" is required/);

  const plan = RESEARCH_STATE_TOOLS.find((tool) => tool.name === "put_plan");
  assert.equal(checkToolArguments(plan, { idea_id: "i1", config: "small", seed: 7 }), null);
  const notAnObject = await call("put_plan", { idea_id: "i1", config: "small", seed: 7 });
  assert.equal(notAnObject.isError, true);
  assert.match(notAnObject.text, /"config" must be an object/);

  const list = await call("update_watch_profile", { keywords: [1, 2] });
  assert.match(list.text, /"keywords\[0\]" must be a string/);
});

test("a tool nobody has is answered, not thrown", async () => {
  const result = await call("drop_the_database", {});
  assert.equal(result.isError, true);
  assert.match(result.text, /no tool called drop_the_database/);
  assert.match(result.text, /tools\/list/);
});

test("a store that fails comes back as text, not as an exception", async () => {
  const store = fakeStore({
    getGaps: () => Promise.reject(new Error("database is locked")),
  });
  const result = await call("get_gaps", {}, inFlow, deps({ store }));
  assert.equal(result.isError, true);
  assert.match(result.text, /database is locked/);
});

/* ------------------------------------------------------------- writes */

test("mark_claim saves the quotes and says what the draft will do with them", async () => {
  const store = fakeStore({
    markClaim: (claimId, status, evidence) => {
      store.calls.push(["markClaim", claimId, status, evidence]);
      return Promise.resolve({
        claim: { id: claimId, projectId: "p1", text: "t", status, section: "related-work" },
        evidence: evidence.map((entry, index) => ({
          id: `ev${index}`,
          claimId,
          paperId: entry.paperId || "pa9",
          quote: entry.quote,
          page: entry.page,
          locator: entry.locator,
        })),
      });
    },
  });
  const dependencies = deps({ store });
  const result = await call(
    "mark_claim",
    {
      claim_id: "c1",
      status: "verified",
      evidence: [
        { paper_id: "pa1", quote: "Loss follows a power law.", page: 4 },
        { source: "arxiv", source_id: "2501.00002", quote: "We see the same break.", locator: "§3.2" },
      ],
    },
    inFlow,
    dependencies,
  );
  assert.equal(result.isError, undefined);
  assert.match(result.text, /Claim c1 is now verified, with 2 quote\(s\)/);
  assert.match(result.text, /pa1 p\.4: "Loss follows a power law\."/);
  const [, claimId, status, evidence] = store.calls.find((entry) => entry[0] === "markClaim");
  assert.equal(claimId, "c1");
  assert.equal(status, "verified");
  assert.deepEqual(evidence[1], {
    paperId: undefined,
    paperSource: "arxiv",
    paperSourceId: "2501.00002",
    quote: "We see the same break.",
    page: null,
    locator: "§3.2",
  });

  const noQuote = await call("mark_claim", { claim_id: "c1", status: "verified" }, inFlow, deps());
  assert.match(noQuote.text, /only uses claims that carry a quote/);

  const unusable = await call("mark_claim", { claim_id: "c1", status: "verified", evidence: [{ quote: "x" }] });
  assert.match(unusable.text, /needs either paper_id, or both source and source_id/);
});

test("write_candidates takes a whole run and reports each paper's id", async () => {
  const store = fakeStore({
    writeCandidates: (projectId, runAt, items) => {
      store.calls.push(["writeCandidates", projectId, runAt, items]);
      return Promise.resolve(
        items.map((item, index) => ({
          id: `ca${index}`,
          projectId,
          paperId: `pa${index}`,
          score: item.score,
          relevance: item.relevance,
          quality: item.quality,
          signal: item.signal,
          reason: item.reason,
          label: item.label,
          runAt,
        })),
      );
    },
  });
  const items = [0, 1, 2].map((index) => ({
    source: "arxiv",
    source_id: `2501.0000${index}`,
    title: `Paper ${index}`,
    authors: ["A. Author"],
    year: 2025,
    score: 9 - index,
    relevance: 0.9,
    quality: 0.8,
    signal: 0.7,
    reason: "It answers the question.",
    label: "preprint",
  }));
  // No run_at argument: the stamp is the run's, which the deps helper answers.
  const result = await call("write_candidates", { items }, inFlow, deps({ store }));
  assert.match(result.text, /Wrote 3 scored paper\(s\) for project p1/);
  assert.match(result.text, /pa0 score 9 — Paper 0/);
  assert.match(result.text, /pa2 score 7 — Paper 2/);
  const [, projectId, runAt, written] = store.calls.find((entry) => entry[0] === "writeCandidates");
  assert.equal(projectId, "p1");
  assert.equal(runAt, 1700000000000);
  assert.equal(written.length, 3);
  assert.deepEqual(written[0].paper, {
    source: "arxiv",
    sourceId: "2501.00000",
    title: "Paper 0",
    // The row's label is the paper's too: a run ends, the paper stays.
    label: "preprint",
    authors: ["A. Author"],
    venue: "",
    year: 2025,
    published: "",
    url: "",
  });

  const badSource = await call("write_candidates", { items: [{ ...items[0], source: "google" }] });
  assert.match(badSource.text, /"items\[0\]\.source" must be one of: arxiv, s2/);

  const noScore = await call("write_candidates", { items: [{ ...items[0], score: "high" }] });
  assert.match(noScore.text, /"items\[0\]\.score" is required and must be a number/);
});

test("write_candidates says which rows this project had already scored", async () => {
  // Two runs of the same paper, one of another: the read happens before the
  // write, so "earlier" cannot include this call's own rows.
  const store = fakeStore({
    getCandidates: () =>
      Promise.resolve([
        { paperId: "pa0", score: 8, runAt: 1600000000000 },
        { paperId: "pa0", score: 7, runAt: 1500000000000 },
        { paperId: "pa2", score: 6, runAt: 1500000000000 },
      ]),
    writeCandidates: (projectId, runAt, items) => {
      store.calls.push(["writeCandidates", projectId, runAt, items]);
      return Promise.resolve(
        items.map((item, index) => ({
          id: `ca${index}`,
          projectId,
          paperId: `pa${index}`,
          score: item.score,
          relevance: item.relevance,
          quality: item.quality,
          signal: item.signal,
          reason: item.reason,
          label: item.label,
          runAt,
        })),
      );
    },
  });
  const items = [0, 1, 2].map((index) => ({
    source: "arxiv",
    source_id: `2501.0000${index}`,
    title: `Paper ${index}`,
    score: 9 - index,
    relevance: 0.9,
    quality: 0.8,
    signal: 0.7,
    reason: "It answers the question.",
    label: "preprint",
  }));
  const result = await call("write_candidates", { items }, inFlow, deps({ store }));

  assert.match(result.text, /Wrote 3 scored paper\(s\) for project p1, 2 of them scored before this run:/);
  assert.match(result.text, /pa0 score 9 — Paper 0 \[already scored in 2 earlier runs\]/);
  assert.match(result.text, /pa2 score 7 — Paper 2 \[already scored in 1 earlier run\]/);
  // The new one says nothing, and every row is still written: candidates is a
  // history, and a later run is allowed to think again.
  assert.match(result.text, /pa1 score 8 — Paper 1$/m);
  assert.equal(store.calls.filter((entry) => entry[0] === "writeCandidates").length, 1);
});

test("a run with nothing scored before it reads exactly as it always did", async () => {
  const store = fakeStore({
    getCandidates: () => Promise.resolve([]),
    writeCandidates: (projectId, runAt, items) =>
      Promise.resolve(
        items.map((item, index) => ({
          id: `ca${index}`,
          projectId,
          paperId: `pa${index}`,
          score: item.score,
          relevance: 0,
          quality: 0,
          signal: 0,
          reason: item.reason,
          label: item.label,
          runAt,
        })),
      ),
  });
  const result = await call(
    "write_candidates",
    {
      items: [
        {
          source: "arxiv",
          source_id: "2501.00000",
          title: "Paper 0",
          score: 9,
          relevance: 0.9,
          quality: 0.8,
          signal: 0.7,
          reason: "New.",
          label: "preprint",
        },
      ],
    },
    inFlow,
    deps({ store }),
  );
  assert.match(result.text, /Wrote 1 scored paper\(s\) for project p1:/);
  assert.ok(!result.text.includes("already scored"));
});

test("a long list is cut, and says so", async () => {
  const claims = Array.from({ length: 200 }, (unused, index) => ({
    id: `c${index}`,
    projectId: "p1",
    text: `Claim number ${index} about something at length, ${"x".repeat(80)}`,
    status: "verified",
    section: "related-work",
  }));
  const result = await call("get_claims", {}, inFlow, deps({ store: fakeStore({ getClaims: () => Promise.resolve(claims) }) }));
  assert.match(result.text, /^200 claim\(s\):/m);
  assert.match(result.text, /more not shown/);
  assert.ok(result.text.length <= 4000, `result was ${result.text.length} characters`);
  assert.ok(result.text.includes("c0 ["), "the first rows are the ones kept");
});

/* ----------------------------------------------------- the tool list */

test("every tool is described, shaped and dispatched", async () => {
  assert.ok(RESEARCH_STATE_TOOLS.length >= 39);
  const names = new Set();
  for (const tool of RESEARCH_STATE_TOOLS) {
    assert.match(tool.name, /^[a-z][a-z_]*$/, `${tool.name} is not a tool name`);
    assert.ok(!names.has(tool.name), `${tool.name} is declared twice`);
    names.add(tool.name);
    assert.ok(tool.description && tool.description.length > 60, `${tool.name} needs a description a model can use`);
    assert.equal(tool.inputSchema.type, "object", tool.name);
    assert.equal(typeof tool.inputSchema.properties, "object", tool.name);
    if (tool.name === "approve_tool") {
      // The one tool whose arguments a model does not write: Claude Code does,
      // as the --permission-prompt-tool. Refusing an argument a newer CLI adds
      // would turn every command into a denied one, so this schema is open on
      // purpose and the handler reads only the fields it knows.
      assert.equal(tool.inputSchema.additionalProperties, undefined, "approve_tool takes what the CLI sends");
    } else {
      assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} must refuse unknown arguments`);
    }
    for (const required of tool.inputSchema.required || []) {
      assert.ok(tool.inputSchema.properties[required], `${tool.name} requires ${required} but does not declare it`);
    }
    for (const [property, schema] of Object.entries(tool.inputSchema.properties)) {
      assert.ok(schema.description, `${tool.name}.${property} needs a description`);
    }
  }
  assert.ok(names.has("request_approval"), "the gate is a tool like any other");

  // The read-only ones are marked, so a client can tell them apart.
  for (const tool of RESEARCH_STATE_TOOLS) {
    if (tool.name.startsWith("get_") || tool.name === "list_projects") {
      assert.deepEqual(tool.annotations, { readOnlyHint: true, openWorldHint: false }, tool.name);
    }
  }

  // Both ways round: the switch handles exactly what the list declares.
  const source = readFileSync(TOOLS_SOURCE, "utf8");
  const dispatcher = source.slice(
    source.indexOf("async function run("),
    source.indexOf("export async function callResearchStateTool"),
  );
  const handled = new Set(Array.from(dispatcher.matchAll(/case "([a-z_]+)":/g), (match) => match[1]));
  assert.deepEqual([...handled].sort(), [...names].sort());

  // And nothing in the list falls through to the unknown-tool answer.
  for (const tool of RESEARCH_STATE_TOOLS) {
    const result = await call(tool.name, {}, inFlow, deps());
    assert.ok(!/no tool called/.test(result.text), `${tool.name} is not dispatched`);
  }
});

test("the host is what the MCP layer expects", async () => {
  const dependencies = deps();
  const host = createResearchStateHost(inFlow, dependencies);
  assert.deepEqual(host.serverInfo, { name: "research_state", title: "Paperly research state", version: "0.9.40" });
  assert.match(host.instructions, /request_approval/);
  assert.match(host.instructions, /Read before you re-derive/);
  assert.equal(host.tools(), RESEARCH_STATE_TOOLS);
  const result = await host.call("get_gaps", {});
  assert.deepEqual(dependencies.store.calls, [["getGaps", "p1"]]);
  assert.equal(result.isError, undefined);
});

/* ------------------------------------------------- the shell gate (phase 5) */

// `approve_tool` is what Claude Code calls before a Bash call, because Bash is
// deliberately absent from --allowedTools. Its answer is a wire format the CLI
// parses, so the tests check the bytes and not just the intent.

const RUN_DIR = "/profile/paperly-research/p1/runs/turn-1";

/** deps with a shell that allows everything, so the ordering is what is tested. */
function shellDeps(options = {}) {
  const dependencies = deps(options);
  dependencies.reviewed = [];
  dependencies.wrote = [];
  dependencies.shell = options.shell || {
    reviewCommand(turnId, command) {
      dependencies.reviewed.push([turnId, command]);
      return { verdict: "ask", reason: "", runDirectory: RUN_DIR };
    },
    async writeRunFile(turnId, name, contents) {
      dependencies.wrote.push([turnId, name, contents]);
      return options.writeFails ? { error: "no run directory" } : { path: `${RUN_DIR}/${name}` };
    },
  };
  return dependencies;
}

const decisionOf = (result) => JSON.parse(result.text);

test("the shell gate answers in the shape Claude Code parses", async () => {
  const dependencies = shellDeps();
  const result = await call(
    "approve_tool",
    { tool_name: "Bash", input: { command: "python3 -V", description: "version" }, tool_use_id: "toolu_1" },
    inFlow,
    dependencies,
  );
  assert.equal(result.isError, undefined);
  assert.deepEqual(decisionOf(result), {
    behavior: "allow",
    // The whole input comes back, not just the command: the CLI runs
    // `updatedInput`, so dropping a field would drop it from the call.
    updatedInput: { command: "python3 -V", description: "version" },
  });
  assert.deepEqual(dependencies.reviewed, [["turn-1", "python3 -V"]]);
});

test("the shell gate puts the command, and where it runs, on the card", async () => {
  const dependencies = shellDeps();
  await call("approve_tool", { tool_name: "Bash", input: { command: "python3 run.py" } }, inFlow, dependencies);
  const [card] = dependencies.asked;
  assert.equal(card.kind, "run_experiment");
  assert.equal(card.gatesCommand, true, "a command card must not be mistaken for a plan card");
  assert.ok(card.detail.includes("python3 run.py"), "the user has to read the command as it will run");
  assert.ok(card.detail.includes(RUN_DIR), "and where it will run");
  assert.equal(card.payload.command, "python3 run.py");
});

test("only Bash is gated here, and anything else is declined", async () => {
  for (const name of ["Write", "Edit", "Read", "WebFetch", ""]) {
    const result = await call("approve_tool", { tool_name: name, input: {} }, inFlow, shellDeps());
    assert.equal(decisionOf(result).behavior, "deny", `${name || "(empty)"} must not be allowed`);
  }
});

test("a build with no shell runs nothing", async () => {
  const dependencies = deps();
  const result = await call("approve_tool", { tool_name: "Bash", input: { command: "python3 -V" } }, inFlow, dependencies);
  assert.equal(decisionOf(result).behavior, "deny");
  assert.equal(dependencies.asked.length, 0, "and nobody is asked");
});

test("no command runs before a plan has been approved in this flow", async () => {
  // This is the invariant that keeps the shell shut for seven of the eight
  // flows: no run directory means no plan was allowed, so there is nothing for
  // the user to weigh and they are not interrupted.
  const dependencies = shellDeps({
    shell: { reviewCommand: () => ({ verdict: "ask", reason: "", runDirectory: null }) },
  });
  const result = await call("approve_tool", { tool_name: "Bash", input: { command: "python3 -V" } }, inFlow, dependencies);
  const decision = decisionOf(result);
  assert.equal(decision.behavior, "deny");
  assert.match(decision.message, /run_experiment/, "the refusal has to say what to do first");
  assert.equal(dependencies.asked.length, 0, "and nobody is asked");
});

test("what Paperly refuses never reaches the user", async () => {
  const dependencies = shellDeps({
    shell: {
      reviewCommand: () => ({ verdict: "refuse", reason: "Paperly will not run `curl`: no network.", runDirectory: RUN_DIR }),
    },
  });
  const result = await call("approve_tool", { tool_name: "Bash", input: { command: "curl x" } }, inFlow, dependencies);
  assert.equal(decisionOf(result).message, "Paperly will not run `curl`: no network.");
  assert.equal(dependencies.asked.length, 0);
});

test("a flow with no turn runs nothing", async () => {
  const dependencies = shellDeps();
  const result = await call(
    "approve_tool",
    { tool_name: "Bash", input: { command: "python3 -V" } },
    { turnId: null, projectId: "p1" },
    dependencies,
  );
  assert.equal(decisionOf(result).behavior, "deny");
  assert.equal(dependencies.asked.length, 0);
});

test("every answer the user can give becomes a decision the CLI understands", async () => {
  const cases = [
    ["allowed", "allow"],
    ["denied", "deny"],
    ["expired", "deny"],
    ["queued", "deny"],
    ["no_turn", "deny"],
  ];
  for (const [answer, behavior] of cases) {
    const result = await call(
      "approve_tool",
      { tool_name: "Bash", input: { command: "python3 -V" } },
      inFlow,
      shellDeps({ answer: { answer } }),
    );
    assert.equal(decisionOf(result).behavior, behavior, `${answer} should be ${behavior}`);
  }
});

test("a command the user edited on the card is the command that runs", async () => {
  const dependencies = shellDeps({
    answer: { answer: "allowed", payload: { command: "python3 run.py --seed 11" } },
  });
  const result = await call(
    "approve_tool",
    { tool_name: "Bash", input: { command: "python3 run.py --seed 7", description: "run" } },
    inFlow,
    dependencies,
  );
  assert.deepEqual(decisionOf(result).updatedInput, {
    command: "python3 run.py --seed 11",
    description: "run",
  });
});

test("the gate always answers in the decision format, even when it cannot", async () => {
  // A thrown error would leave approve_tool as `{isError: true}` carrying a
  // sentence, and a sentence is not a decision the CLI can parse. Every exit
  // from this tool has to be parseable, including the ones that go wrong.
  const dependencies = shellDeps();
  const result = await call(
    "approve_tool",
    { tool_name: "Bash", input: { command: "python3 -V" } },
    { turnId: "turn-1", projectId: null },
    dependencies,
  );
  assert.equal(decisionOf(result).behavior, "deny");
  assert.equal(dependencies.asked.length, 0);
});

test("the gate is a tool the CLI can find, and it is described as not for the model", () => {
  const tool = RESEARCH_STATE_TOOLS.find((entry) => entry.name === "approve_tool");
  assert.ok(tool, "the --permission-prompt-tool has to exist, or every command is denied");
  assert.match(tool.description, /never call it yourself|you never call it/i);
});

test("one experiment plan is read whole, because it is what gets run", async () => {
  // Measured: with only the shortened list, experiment-runner stopped and
  // reported "the plan is cut off" -- correctly, and the stage was wasted.
  const config = { note: "c".repeat(5000), dataset: "synthetic", split: "held-out" };
  const metric = { note: "m".repeat(2000), primary: "precision at equal recall" };
  const store = fakeStore({
    getExperiments: () =>
      Promise.resolve([
        { id: "exp_1", projectId: "p1", ideaId: "idea_1", config, seed: 7, metric, tracePath: "", status: "planned" },
        { id: "exp_2", projectId: "p1", ideaId: "idea_2", config: {}, seed: 1, metric: {}, tracePath: "", status: "done" },
      ]),
  });
  const whole = await call("get_experiments", { experiment_id: "exp_1" }, inFlow, deps({ store }));
  assert.equal(whole.isError, undefined);
  assert.ok(whole.text.includes("c".repeat(4000)), "the config has to arrive, not a summary of it");
  assert.ok(whole.text.includes("primary"), "and so does the metric");
  assert.ok(!whole.text.includes("exp_2"), "one experiment means one");

  const listed = await call("get_experiments", {}, inFlow, deps({ store }));
  assert.ok(listed.text.includes("exp_2"), "the list still lists them all");
  assert.ok(listed.text.length <= 4000, "and the list is still short enough to read");

  const missing = await call("get_experiments", { experiment_id: "exp_9" }, inFlow, deps({ store }));
  assert.equal(missing.isError, true);
  assert.match(missing.text, /exp_9/);
});

test("a script reaches the run directory without a gate, because it cannot act", async () => {
  // The split phase 5 rests on: Paperly writes files, the shell only runs them.
  // Writing needs no card -- a file in an empty throwaway directory does
  // nothing until a command runs it, and that command is a card.
  const dependencies = shellDeps();
  const result = await call(
    "write_run_file",
    { name: "train.py", contents: "print(1)\n" },
    inFlow,
    dependencies,
  );
  assert.equal(result.isError, undefined);
  assert.match(result.text, /train\.py/);
  assert.deepEqual(dependencies.wrote, [["turn-1", "train.py", "print(1)\n"]]);
  assert.equal(dependencies.asked.length, 0, "writing a script is not a gate");
});

test("a file's contents are written exactly, not trimmed", async () => {
  // Every other string argument is trimmed, which is right for a title and
  // wrong for a file: indentation and the final newline are part of a script.
  const dependencies = shellDeps();
  const body = "  import sys\n\nprint(sys.version)\n";
  await call("write_run_file", { name: "a.py", contents: body }, inFlow, dependencies);
  assert.equal(dependencies.wrote[0][2], body);
});

test("write_run_file fails as text when there is nowhere to write", async () => {
  const dependencies = shellDeps({ writeFails: true });
  const result = await call("write_run_file", { name: "a.py", contents: "x" }, inFlow, dependencies);
  assert.equal(result.isError, true);
  assert.match(result.text, /no run directory/);

  const noShell = await call("write_run_file", { name: "a.py", contents: "x" }, inFlow, deps());
  assert.equal(noShell.isError, true);
});

/* --------------------------------- what a long idea and a trace cost us */

test("one idea is read whole, because a plan is written from it", async () => {
  // Measured in the app: the list caps an idea at 300 characters,
  // experiment-planner was handed one cut off at "fewer distinct ...", guessed
  // how the sentence ended, and put the guess on the user's approval card as
  // an assumption for them to check. The user should not have to proof-read a
  // truncation.
  const text =
    "At a fixed total indexed-token budget, overlap does not beat non-overlapping chunks. " +
    "x".repeat(4000) +
    " Falsifier: some overlap beats 0% by at least +0.02 recall@5 in all five seeds.";
  const store = fakeStore({
    getIdeas: () =>
      Promise.resolve([
        { id: "idea_1", projectId: "p1", text, status: "chosen" },
        { id: "idea_2", projectId: "p1", text: "another", status: "proposed" },
      ]),
  });

  const whole = await call("get_ideas", { idea_id: "idea_1" }, inFlow, deps({ store }));
  assert.equal(whole.isError, undefined);
  assert.ok(whole.text.includes("Falsifier:"), "the falsifier is the point of reading it whole");
  assert.ok(whole.text.includes("x".repeat(3000)), "and the body arrives, not a summary");
  assert.ok(!whole.text.includes("idea_2"), "one idea means one");

  const listed = await call("get_ideas", {}, inFlow, deps({ store }));
  assert.ok(listed.text.includes("idea_2"), "the list still lists them all");
  assert.ok(listed.text.length <= 4000, "and stays short enough to read");

  const missing = await call("get_ideas", { idea_id: "idea_9" }, inFlow, deps({ store }));
  assert.equal(missing.isError, true);
  assert.match(missing.text, /idea_9/);
});

test("an experiment's trace points at the run directory when nobody names one", async () => {
  // The runner knows where it ran and still left trace_path empty, so the
  // state pointed at nothing and the artefacts were unfindable from it.
  const dependencies = shellDeps();
  dependencies.shell.runDirectory = (turnId) => (turnId === "turn-1" ? RUN_DIR : null);

  await call("log_experiment", { experiment_id: "exp_1", status: "failed" }, inFlow, dependencies);
  const [, , patch] = dependencies.store.calls.find((entry) => entry[0] === "logExperiment");
  assert.equal(patch.tracePath, RUN_DIR);

  // An explicit path still wins: the runner may have written the trace itself.
  const named = shellDeps();
  named.shell.runDirectory = () => RUN_DIR;
  await call(
    "log_experiment",
    { experiment_id: "exp_1", trace_path: `${RUN_DIR}/results.json` },
    inFlow,
    named,
  );
  const [, , explicit] = named.store.calls.find((entry) => entry[0] === "logExperiment");
  assert.equal(explicit.tracePath, `${RUN_DIR}/results.json`);
});

test("outside a flow the trace is left empty rather than pointed somewhere wrong", async () => {
  const dependencies = shellDeps();
  dependencies.shell.runDirectory = () => null;
  await call("log_experiment", { experiment_id: "exp_1" }, inFlow, dependencies);
  const [, , patch] = dependencies.store.calls.find((entry) => entry[0] === "logExperiment");
  assert.equal(patch.tracePath, undefined);
});

/* ---------------------------- one record of when a flow last ran */

test("a flow name maps to the watch stamp it moves, spelled loosely", () => {
  assert.equal(watchStampFor("daily-digest"), "lastDaily");
  assert.equal(watchStampFor("/daily-digest"), "lastDaily");
  assert.equal(watchStampFor("daily_digest"), "lastDaily");
  assert.equal(watchStampFor(" Daily "), "lastDaily");
  assert.equal(watchStampFor("weekly-citations"), "lastWeekly");
  assert.equal(watchStampFor("weekly"), "lastWeekly");
  // A flow that does not watch moves nothing.
  assert.equal(watchStampFor("related-work"), null);
  assert.equal(watchStampFor("experiment"), null);
  assert.equal(watchStampFor(""), null);
});

test("set_last_run moves the timestamp the next digest actually reads", async () => {
  const store = fakeStore({
    getWatchProfile: () =>
      Promise.resolve({
        projectId: "p1",
        keywords: [],
        arxivCategories: [],
        seedPapers: [],
        corePapers: [],
        followedAuthors: [],
        venues: [],
        lastDaily: null,
        lastWeekly: null,
      }),
  });
  const dependencies = deps({ store });
  const before = Date.now();
  const result = await call("set_last_run", { flow: "daily-digest", summary: "13 rows." }, inFlow, dependencies);

  // Both records, not just the project row: the split between them is what
  // left every digest starting from "never".
  assert.ok(store.calls.some((entry) => entry[0] === "setLastRun"));
  const update = store.calls.find((entry) => entry[0] === "updateWatchProfile");
  assert.ok(update, "the watch profile has to be stamped too");
  assert.ok(update[2].lastDaily >= before);
  assert.equal(update[2].lastWeekly, undefined, "a daily run does not touch the weekly stamp");
  assert.match(result.text, /last daily/);
});

test("a flow that does not watch leaves the watch profile alone", async () => {
  const dependencies = deps();
  await call("set_last_run", { flow: "related-work", summary: "Done." }, inFlow, dependencies);
  assert.ok(!dependencies.store.calls.some((entry) => entry[0] === "updateWatchProfile"));
});

test("a project with no watch profile is not given an empty one by a finished flow", async () => {
  // getWatchProfile answers null in the default fake.
  const dependencies = deps();
  const result = await call("set_last_run", { flow: "daily-digest", summary: "Done." }, inFlow, dependencies);
  assert.ok(!dependencies.store.calls.some((entry) => entry[0] === "updateWatchProfile"));
  assert.match(result.text, /Recorded this run/);
});

/* ------------------------------- the id Semantic Scholar understands */

test("a paper's outside id is built only when there is one", () => {
  assert.equal(scholarIdFor("arxiv", "2601.14192"), "arXiv:2601.14192");
  // The version suffix is ours to drop: S2 rejects it.
  assert.equal(scholarIdFor("arxiv", "2601.14192v2"), "arXiv:2601.14192");
  assert.equal(scholarIdFor("s2", "123456"), "CorpusId:123456");
  assert.equal(scholarIdFor("s2", "649def34f8be52c8b66281af98ae884c09aef38b"), "649def34f8be52c8b66281af98ae884c09aef38b");
  assert.equal(scholarIdFor("library", "ABCD1234"), null);
  assert.equal(scholarIdFor("manual", ""), null);
});

test("a paper imported from the library is named by its link", () => {
  // Measured on a real project: all four seed papers were library items, keyed
  // by Zotero item key, and the scout got "Semantic Scholar does not know that
  // id" three stages into a digest. Every one of them carried an arXiv link.
  assert.equal(
    scholarIdFor("library", "R8SLWE8F", "http://arxiv.org/abs/2601.14192"),
    "arXiv:2601.14192",
  );
  assert.equal(
    scholarIdFor("library", "JRRM5MED", "https://arxiv.org/pdf/2607.14777v2"),
    "arXiv:2607.14777",
  );
  assert.equal(
    scholarIdFor("library", "ABCD1234", "https://doi.org/10.1007/s11135-026-03247-2"),
    "DOI:10.1007/s11135-026-03247-2",
  );
  // A DOI kept as the source id itself, which is how a manual row often reads.
  assert.equal(scholarIdFor("manual", "10.1109/ACCESS.2026.123456"), "DOI:10.1109/ACCESS.2026.123456");
});

test("a link that does not name the paper still answers null", () => {
  // The honest null is what makes a scout stop. A publisher's landing page is
  // not an id, and guessing one sends it looking for a paper it cannot name.
  assert.equal(scholarIdFor("library", "ABCD1234", "https://openreview.net/forum?id=abc"), null);
  assert.equal(scholarIdFor("library", "ABCD1234", "https://example.org/papers/7"), null);
  assert.equal(scholarIdFor("library", "ABCD1234", ""), null);
  // An arXiv paper keeps its own id even when the link says something else.
  assert.equal(scholarIdFor("arxiv", "2601.1", "https://example.org/x"), "arXiv:2601.1");
});

test("the watch profile prints the id a search tool takes next to the id the state takes", async () => {
  const store = fakeStore({
    getWatchProfile: () =>
      Promise.resolve({
        projectId: "p1",
        keywords: ["agent memory"],
        arxivCategories: ["cs.CL"],
        seedPapers: ["pa1", "pa2", "gone"],
        corePapers: [],
        followedAuthors: [],
        venues: [],
        lastDaily: 1700000000000,
        lastWeekly: null,
      }),
    getPapers: () =>
      Promise.resolve([
        { id: "pa1", projectId: "p1", source: "arxiv", sourceId: "2601.14192", title: "A", authors: [], venue: "", year: null, addedToLibrary: 0, url: "" },
        { id: "pa2", projectId: "p1", source: "library", sourceId: "ZOT1", title: "B", authors: [], venue: "", year: null, addedToLibrary: 1, url: "" },
      ]),
  });
  const result = await call("get_watch_profile", {}, inFlow, deps({ store }));

  assert.match(result.text, /pa1 \(arXiv:2601\.14192\)/);
  // A paper the scholar tools cannot be given says so rather than looking usable.
  assert.match(result.text, /pa2 \(library, no id the scholar tools take\)/);
  assert.match(result.text, /gone \(not a paper in this project\)/);
  assert.match(result.text, /Last daily: 2023-11-14/);
});

/* -------------------------------------- the read that must not be cut */

function scored(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    projectId: "p1",
    paperId: `pa${index}`,
    score: 0.4,
    relevance: 0.5,
    quality: 0.3,
    signal: 0.2,
    reason: "R".repeat(240),
    label: "preprint",
    runAt: 1,
  }));
}

function titled(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `pa${index}`,
    projectId: "p1",
    source: "arxiv",
    sourceId: `2601.${index}`,
    title: `Paper number ${index} with a title of an ordinary length`,
    authors: [],
    venue: "",
    year: 2026,
    addedToLibrary: 0,
    url: "",
  }));
}

test("the dedup read holds a whole project's history, where the long form held ten", async () => {
  const store = fakeStore({
    getCandidates: () => Promise.resolve(scored(60)),
    getPapers: () => Promise.resolve(titled(60)),
  });

  const brief = await call("get_candidates", {}, inFlow, deps({ store }));
  const shownBrief = brief.text.split("\n").filter((line) => /^pa\d+ /.test(line)).length;
  assert.equal(shownBrief, 60, "every scored paper has to be in the answer, or dedup is a guess");
  assert.ok(!/not shown/.test(brief.text));

  const full = await call("get_candidates", { detail: "full" }, inFlow, deps({ store }));
  const shownFull = full.text.split("\n").filter((line) => /^pa\d+ score /.test(line)).length;
  assert.ok(shownFull < 15, `the long form is still capped (showed ${shownFull})`);
  assert.match(full.text, /more not shown/);
  assert.match(full.text, /rel 0\.5\/qual 0\.3/);
});

test("the short form still carries what a scout needs to recognise a paper", async () => {
  const store = fakeStore({
    getCandidates: () => Promise.resolve(scored(1)),
    getPapers: () => Promise.resolve(titled(1)),
  });
  const result = await call("get_candidates", {}, inFlow, deps({ store }));
  assert.match(result.text, /pa0 0\.4 — Paper number 0 with a title/);
});

test("a candidate already in the library carries the item key reader is given", async () => {
  // Without this mark, a flow can see that a paper was scored but not that it
  // can be read right now, which is the whole difference /read turns on.
  const papers = titled(2);
  papers[0].addedToLibrary = 1;
  papers[0].itemKey = "ABCD1234";
  const store = fakeStore({
    getCandidates: () => Promise.resolve(scored(2)),
    getPapers: () => Promise.resolve(papers),
  });

  const brief = await call("get_candidates", {}, inFlow, deps({ store }));
  assert.match(brief.text, /pa0 .*\[library ABCD1234\]/);
  assert.ok(!/pa1 .*\[library/.test(brief.text), "a paper nobody added must not look added");

  const full = await call("get_candidates", { detail: "full" }, inFlow, deps({ store }));
  assert.match(full.text, /\[library ABCD1234\]/);
});

test("keynotes can be asked for by when they were written", async () => {
  let asked = null;
  const store = fakeStore({
    getKeynotes: (projectId, paperIds, since) => {
      asked = { projectId, paperIds, since };
      return Promise.resolve([]);
    },
  });
  const result = await call("get_keynotes", { since: 1700000000000 }, inFlow, deps({ store }));
  assert.equal(asked.paperIds, undefined);
  assert.equal(asked.since, 1700000000000, "the window has to reach the store, or every run looks new");
  assert.match(result.text, /\/read is the flow that changes that/);
});

/* --------------------------- the gate that could only ever add rows */

test("the noise gate can finally take a row out", async () => {
  const dependencies = deps();
  const result = await call(
    "drop_candidate",
    { paper_id: "pa1", reason: "a near-duplicate of one they already have" },
    inFlow,
    dependencies,
  );
  assert.equal(result.isError, undefined);
  assert.deepEqual(
    dependencies.store.calls.find((entry) => entry[0] === "dropCandidate"),
    // The run this flow started, not whatever ran last in the project.
    ["dropCandidate", "p1", "pa1", 1700000000000],
  );
  // The reason is for the person reading the answer, not another row of state.
  assert.match(result.text, /near-duplicate/);
});

test("dropping a row that is not in the newest run says so rather than passing", async () => {
  const store = fakeStore({ dropCandidate: () => Promise.resolve(false) });
  const result = await call("drop_candidate", { paper_id: "pa9" }, inFlow, deps({ store }));
  assert.equal(result.isError, true);
  assert.match(result.text, /nothing to drop/);
  assert.match(result.text, /older run cannot be removed/);
});

test("fix_candidate changes only the fields it was given", async () => {
  const dependencies = deps();
  const result = await call(
    "fix_candidate",
    { paper_id: "pa1", reason: "Scored from the title alone.", score: 0.2 },
    inFlow,
    dependencies,
  );
  const [, , , patch] = dependencies.store.calls.find((entry) => entry[0] === "updateCandidate");
  assert.deepEqual(patch, { score: 0.2, reason: "Scored from the title alone." });
  assert.match(result.text, /pa1 is now score 0\.2/);
});

test("fix_candidate with nothing to change is an error, not a silent write", async () => {
  const dependencies = deps();
  const result = await call("fix_candidate", { paper_id: "pa1" }, inFlow, dependencies);
  assert.equal(result.isError, true);
  assert.ok(!dependencies.store.calls.some((entry) => entry[0] === "updateCandidate"));
});

test("fix_candidate on a row that is not there is an error", async () => {
  const store = fakeStore({ updateCandidate: () => Promise.resolve(null) });
  const result = await call("fix_candidate", { paper_id: "pa9", score: 0.5 }, inFlow, deps({ store }));
  assert.equal(result.isError, true);
  assert.match(result.text, /nothing to fix/);
});

test("a zero is a score, not a missing argument", async () => {
  // signal: 0 is what an unchecked signal part actually is, and `||` would have
  // dropped it from the patch.
  const dependencies = deps();
  await call("fix_candidate", { paper_id: "pa1", signal: 0 }, inFlow, dependencies);
  const [, , , patch] = dependencies.store.calls.find((entry) => entry[0] === "updateCandidate");
  assert.deepEqual(patch, { signal: 0 });
});

test("both new tools are declared, and neither needs the user's permission", () => {
  for (const name of ["drop_candidate", "fix_candidate"]) {
    const tool = RESEARCH_STATE_TOOLS.find((entry) => entry.name === name);
    assert.ok(tool, `${name} has to be declared or no model can call it`);
    assert.equal(checkToolArguments(tool, { paper_id: "pa1" }), null);
    // Writing Paperly's own state is not a gate: nothing here leaves it.
    assert.ok(!tool.annotations?.readOnlyHint);
  }
});

/* ----------------------------- a paper recorded as the wrong paper */

test("a date is kept only when it is one, and always in one shape", () => {
  assert.equal(normalizePublished("2026-11-29"), "2026-11-29");
  assert.equal(normalizePublished("2026/11/29"), "2026-11-29");
  assert.equal(normalizePublished("2026-1-5"), "2026-01-05");
  assert.equal(normalizePublished("2026-11"), "2026-11");
  assert.equal(normalizePublished("2026"), "2026");
  // arXiv hands over a whole timestamp; the day is the part worth keeping.
  assert.equal(normalizePublished("2026-11-29T18:00:02Z"), "2026-11-29");
  // OpenReview counts in milliseconds.
  assert.equal(normalizePublished(1796533109139), "2026-12-06");
  // A month that is not a month loses the month, not the year.
  assert.equal(normalizePublished("2026-13-01"), "2026");
  assert.equal(normalizePublished("2026-11-45"), "2026-11");
  // And anything that is not a date at all is dropped rather than stored.
  for (const junk of ["", "   ", "last spring", "n.d.", "1066", "3000-01-01", null, undefined, {}]) {
    assert.equal(normalizePublished(junk), "", JSON.stringify(junk));
  }
});

test("fix_paper changes identity, which upsert_paper cannot", async () => {
  const dependencies = deps();
  const result = await call(
    "fix_paper",
    { paper_id: "pa1", source_id: "2601.14192", venue: "ICLR 2027", published: "2026-11-29" },
    inFlow,
    dependencies,
  );
  const [, , , patch] = dependencies.store.calls.find((entry) => entry[0] === "fixPaper");
  assert.deepEqual(patch, {
    sourceId: "2601.14192",
    venue: "ICLR 2027",
    published: "2026-11-29",
    // The year comes free with the date rather than having to be passed twice.
    year: 2026,
  });
  assert.match(result.text, /pa1 is now arxiv:2601\.14192/);
  assert.match(result.text, /ICLR 2027, 2026-11-29/);
});

test("fix_paper refuses an identity another paper already has, and changes nothing", async () => {
  const store = fakeStore({
    fixPaper: () => Promise.resolve({ ok: false, reason: "conflict", otherId: "pa7" }),
  });
  const result = await call(
    "fix_paper",
    { paper_id: "pa1", source: "arxiv", source_id: "2601.99999" },
    inFlow,
    deps({ store }),
  );
  assert.equal(result.isError, true);
  assert.match(result.text, /pa7/);
  assert.match(result.text, /Nothing was changed/);
  // Merging two papers is not a correction: candidates, keynotes, claims and
  // evidence all point at a paper id.
  assert.doesNotMatch(result.text, /merge/i);
});

test("fix_paper on a paper that is not there, and with nothing to change", async () => {
  const missing = fakeStore({ fixPaper: () => Promise.resolve({ ok: false, reason: "not-found" }) });
  const gone = await call("fix_paper", { paper_id: "pa9", title: "x" }, inFlow, deps({ store: missing }));
  assert.equal(gone.isError, true);
  assert.match(gone.text, /no paper pa9/);

  const dependencies = deps();
  const empty = await call("fix_paper", { paper_id: "pa1" }, inFlow, dependencies);
  assert.equal(empty.isError, true);
  assert.ok(!dependencies.store.calls.some((entry) => entry[0] === "fixPaper"));
});

test("fix_paper rejects a date it cannot store rather than storing nothing quietly", async () => {
  const dependencies = deps();
  const result = await call(
    "fix_paper",
    { paper_id: "pa1", published: "sometime in the spring" },
    inFlow,
    dependencies,
  );
  assert.equal(result.isError, true);
  assert.match(result.text, /not a date Paperly can store/);
  assert.ok(!dependencies.store.calls.some((entry) => entry[0] === "fixPaper"));
});

test("every paper-shaped tool takes a published date", () => {
  for (const name of ["upsert_paper", "fix_paper", "put_keynote"]) {
    const tool = RESEARCH_STATE_TOOLS.find((entry) => entry.name === name);
    assert.ok(tool.inputSchema.properties.published, `${name} needs it`);
  }
});

/* ------------------------- which flow a scored row belongs to */

test("Paperly decides which flow wrote a run, not the model", async () => {
  const dependencies = deps();
  dependencies.runOf = () => ({ flow: "conference-sweep", runAt: 1700000000000 });
  await call(
    "write_candidates",
    {
      // A model naming a flow has nowhere to put it: there is no such argument.
      items: [{ source: "arxiv", source_id: "2601.1", title: "A", score: 0.5, relevance: 0.5, quality: 0.5, signal: 0, reason: "r", label: "oral@ICLR 2027" }],
    },
    inFlow,
    dependencies,
  );
  const [, , , , flow] = dependencies.store.calls.find((entry) => entry[0] === "writeCandidates");
  assert.equal(flow, "conference-sweep");
});

test("a run with no flow behind it writes rows that belong to no tab", async () => {
  // An endpoint call outside a flow: the row is still worth keeping for dedup,
  // and still must not claim a flow it did not come from.
  const dependencies = deps({ runOf: () => null });
  await call(
    "write_candidates",
    { items: [{ source: "arxiv", source_id: "2601.1", title: "A", score: 0.5, relevance: 0.5, quality: 0.5, signal: 0, reason: "r", label: "preprint" }] },
    { turnId: null, projectId: "p1" },
    dependencies,
  );
  const [, , , , flow] = dependencies.store.calls.find((entry) => entry[0] === "writeCandidates");
  assert.equal(flow, "");
});

test("write_candidates takes no flow argument at all", () => {
  const tool = RESEARCH_STATE_TOOLS.find((entry) => entry.name === "write_candidates");
  assert.equal(tool.inputSchema.properties.flow, undefined);
  assert.equal(tool.inputSchema.additionalProperties, false);
});

/* --------------------------------------------------------- venue sweeps */

test("record_venue_sweep passes the venue's own counts and this run's words through", async () => {
  const store = fakeStore();
  const result = await call("record_venue_sweep", {
    project_id: "p1",
    venue: "ICML 2026",
    accepted: 6644,
    oral: 169,
    spotlight: 421,
    poster: 6054,
    words: ["agent", "memory"],
  }, inFlow, deps({ store }));
  const recorded = store.calls.find(([name]) => name === "recordVenueSweep");
  assert.deepEqual(recorded.slice(1), [
    "p1",
    "ICML 2026",
    { accepted: 6644, oral: 169, spotlight: 421, poster: 6054, words: ["agent", "memory"] },
  ]);
  assert.match(result.text, /6644 papers/);
  assert.match(result.text, /agent, memory/);
  // The advice that matters: the same words bring back the same slice.
  assert.match(result.text, /no cursor/);
});

test("a sweep that could not read the totals still records its words", async () => {
  const store = fakeStore();
  await call("record_venue_sweep", { project_id: "p1", venue: "ICML 2026", words: ["RL"] }, inFlow, deps({ store }));
  const recorded = store.calls.find(([name]) => name === "recordVenueSweep");
  assert.deepEqual(recorded[3], {
    accepted: undefined,
    oral: undefined,
    spotlight: undefined,
    poster: undefined,
    words: ["RL"],
  });
});

test("record_venue_sweep needs a venue to record anything against", async () => {
  const store = fakeStore();
  const result = await call("record_venue_sweep", { project_id: "p1", venue: "  " }, inFlow, deps({ store }));
  assert.match(result.text, /venue/i);
  assert.equal(
    store.calls.some(([name]) => name === "recordVenueSweep"),
    false,
  );
});

test("get_venue_sweeps tells a first sweep that any words are free", async () => {
  const store = fakeStore();
  const result = await call("get_venue_sweeps", { project_id: "p1" }, inFlow, deps({ store }));
  assert.match(result.text, /swept no venue yet/);
});

test("get_venue_sweeps lists the words already spent on each venue", async () => {
  const store = fakeStore({
    getVenueSweeps: () =>
      Promise.resolve([
        {
          projectId: "p1",
          venue: "ICML 2026",
          accepted: 6644,
          oral: 169,
          spotlight: 421,
          poster: 6054,
          words: ["agent", "memory"],
          sweeps: 2,
          lastAt: 1766000000000,
        },
        {
          projectId: "p1",
          venue: "ACL 2026",
          accepted: 0,
          oral: 0,
          spotlight: 0,
          poster: 0,
          words: [],
          sweeps: 1,
          lastAt: 1765000000000,
        },
      ]),
  });
  const result = await call("get_venue_sweeps", { project_id: "p1" }, inFlow, deps({ store }));
  assert.match(result.text, /ICML 2026 — 2 sweeps/);
  assert.match(result.text, /words already spent: agent, memory/);
  // A venue whose totals nobody could read says so rather than showing 0.
  assert.match(result.text, /ACL 2026 — 1 sweep, venue totals not recorded/);
  assert.match(result.text, /words already spent: none recorded/);
});
