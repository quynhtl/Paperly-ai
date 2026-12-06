// The Coordinator's stream on its own, as claude 2.1.321 prints it.
//
// coordinator-subagent.jsonl is recorded output: the spike in
// docs/RESEARCH-STUDIO.md, trimmed to the line types the mapper reads. It is
// one flow that delegated once, so it carries a real task_started /
// task_updated / task_notification triple and a real nested line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClaudeMapper } from "../../src/modules/agent/streamParser.ts";
import {
  NO_TOTALS,
  RESEARCH_MCP_SERVERS,
  createStageMapper,
  isResearchToolAllowed,
  mergeRunTotals,
  rateLimitNotice,
} from "../../src/modules/research/coordinatorStream.ts";

function recorded(name) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

/**
 * The two mappers chained exactly as researchRunner.ts chains them: the stage
 * mapper first, then the reader chat's own mapper for everything it passes.
 */
function run(messages, options) {
  const events = [];
  const emit = (event) => events.push(event);
  const stages = createStageMapper(emit, options);
  const chat = createClaudeMapper(emit, { isToolAllowed: isResearchToolAllowed });
  let aborted = false;
  for (const message of messages) {
    const verdict = stages(message);
    if (verdict === "abort" || (verdict === "pass" && chat(message) === "abort")) {
      aborted = true;
      break;
    }
  }
  return { events, aborted };
}

function ofType(events, type) {
  return events.filter((event) => event.type === type);
}

test("the research session's own tools are allowed, and nothing else", () => {
  for (const name of [
    "WebSearch",
    "Task",
    "Agent",
    "TodoWrite",
    "mcp__paperly__read_pages",
    "mcp__research_state__put_keynote",
    "mcp__scholar_search__arxiv_query",
    // Phase 5: the session really is given a shell, so seeing it on the init
    // line is not a disagreement. What decides whether a command runs is the
    // gate (researchFlags.ts, PERMISSION_PROMPT_TOOL), not this check.
    "Bash",
  ]) {
    assert.equal(isResearchToolAllowed(name), true, name);
  }
  for (const name of ["Edit", "Write", "Read", "mcp__other__thing", "NotebookEdit", ""]) {
    assert.equal(isResearchToolAllowed(name), false, name);
  }
});

test("a recorded delegation becomes one stage, start to finish", () => {
  const { events, aborted } = run(recorded("coordinator-subagent.jsonl"));
  assert.equal(aborted, false);

  const started = ofType(events, "stage_started");
  assert.equal(started.length, 1);
  assert.equal(started[0].agent, "general-purpose");
  assert.equal(started[0].description, "Run echo command");
  assert.equal(started[0].depth, 1);
  assert.match(started[0].prompt, /SPIKE-BASH-REACHED/);
  assert.ok(started[0].toolUseId.startsWith("toolu_"));

  const status = ofType(events, "stage_status");
  assert.equal(status.length, 1);
  assert.equal(status[0].status, "done");
  assert.equal(status[0].id, started[0].id);
  assert.equal(typeof status[0].endedAt, "number");

  const done = ofType(events, "stage_done");
  assert.equal(done.length, 1);
  assert.equal(done[0].id, started[0].id);
  assert.equal(done[0].status, "done");
  assert.match(done[0].summary, /Bash/);
  assert.equal(done[0].tokens, 4336);
  assert.equal(done[0].toolCalls, 0);
  assert.equal(done[0].durationMs, 2182);
});

test("the coordinator's own narration still comes through", () => {
  const { events } = run(recorded("coordinator-subagent.jsonl"));
  // The delegation itself is a tool call on the parent, and the reply after it
  // is the Coordinator's, not the subagent's.
  const tools = ofType(events, "tool_started");
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "Agent");
  const text = ofType(events, "text")
    .map((event) => event.delta)
    .join("");
  assert.match(text, /BASH_BLOCKED/);
  const finished = ofType(events, "done");
  assert.equal(finished.length, 1);
  assert.equal(finished[0].ok, true);
});

test("a nested line is logged against its stage, not the coordinator's reply", () => {
  const messages = [
    {
      type: "system",
      subtype: "task_started",
      task_id: "task-1",
      tool_use_id: "toolu_1",
      subagent_type: "reader",
      description: "Read three papers",
      spawn_depth: 1,
    },
    {
      type: "assistant",
      parent_tool_use_id: "toolu_1",
      agent_id: "task-1",
      subagent_type: "reader",
      message: {
        content: [
          { type: "tool_use", id: "t1", name: "mcp__paperly__read_pages", input: {} },
          { type: "text", text: "Pages 1-10 of ABCD1234 read." },
        ],
      },
    },
  ];
  const { events } = run(messages);
  const notes = ofType(events, "stage_note");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].id, "task-1");
  assert.equal(notes[0].agent, "reader");
  assert.match(notes[0].text, /ABCD1234/);

  const stageTools = ofType(events, "stage_tool");
  assert.equal(stageTools.length, 1);
  assert.equal(stageTools[0].name, "mcp__paperly__read_pages");
  assert.equal(stageTools[0].id, "task-1");

  // None of it leaked into the Coordinator's own stream.
  assert.equal(ofType(events, "text").length, 0);
  assert.equal(ofType(events, "tool_started").length, 0);
});

test("a nested line that arrives before its task_started still finds a stage", () => {
  const { events } = run([
    {
      type: "assistant",
      parent_tool_use_id: "toolu_9",
      agent_id: "task-9",
      subagent_type: "scout",
      message: { content: [{ type: "text", text: "Scoring 12 candidates." }] },
    },
  ]);
  const notes = ofType(events, "stage_note");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].id, "task-9");
  assert.equal(notes[0].agent, "scout");
});

test("an MCP server Paperly did not give it stops the flow", () => {
  const { events, aborted } = run([
    {
      type: "system",
      subtype: "init",
      session_id: "s1",
      tools: ["Task", "WebSearch"],
      mcp_servers: [
        { name: "research_state", status: "connected" },
        { name: "someone-elses", status: "connected" },
      ],
    },
  ]);
  assert.equal(aborted, true);
  const errors = ofType(events, "error");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].kind, "unsafe");
  assert.match(errors[0].message, /someone-elses/);
  assert.equal(ofType(events, "session").length, 0);
});

test("the three expected servers pass, and the session is announced", () => {
  const { events, aborted } = run([
    {
      type: "system",
      subtype: "init",
      session_id: "s2",
      model: "claude-opus-5-5",
      tools: ["Task", "WebSearch", "mcp__research_state__get_project"],
      mcp_servers: RESEARCH_MCP_SERVERS.map((name) => ({ name, status: "connected" })),
      agents: ["scout", "reader", "general-purpose", "Explore"],
    },
  ]);
  assert.equal(aborted, false);
  const sessions = ofType(events, "session");
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].sessionId, "s2");
  assert.equal(sessions[0].model, "claude-opus-5-5");
  // The agent list is not a boundary: the CLI lists the user's own and the
  // built-in agents whatever --setting-sources says, and none of them can
  // reach a tool the command line did not grant.
  assert.equal(ofType(events, "error").length, 0);
});

test("a tool the flow was not given stops it", () => {
  const { events, aborted } = run([
    {
      type: "system",
      subtype: "init",
      session_id: "s3",
      tools: ["Task", "WebSearch", "Edit"],
      mcp_servers: [],
    },
  ]);
  assert.equal(aborted, true);
  assert.match(ofType(events, "error")[0].message, /Edit/);
});

test("task lines with nothing to identify them are ignored", () => {
  const { events } = run([
    { type: "system", subtype: "task_started", description: "no id" },
    { type: "system", subtype: "task_updated", patch: { status: "completed" } },
    { type: "system", subtype: "task_notification", status: "completed" },
    { type: "system", subtype: "task_updated", task_id: "t", patch: {} },
  ]);
  assert.deepEqual(events, []);
});

test("every status the CLI reports maps to one of ours", () => {
  const cases = [
    ["completed", "done"],
    ["failed", "failed"],
    ["cancelled", "stopped"],
    ["in_progress", "running"],
    [undefined, "running"],
  ];
  for (const [reported, expected] of cases) {
    const { events } = run([
      { type: "system", subtype: "task_notification", task_id: "t", status: reported },
    ]);
    assert.equal(ofType(events, "stage_done")[0].status, expected, String(reported));
  }
});

test("a flow is several turns, and its totals are the sum of them", () => {
  // coordinator-background-turns.jsonl is recorded output from a flow that
  // delegated twice: three init lines and three result lines, because every
  // backgrounded subagent that finishes wakes the session for another turn.
  const { events } = run(recorded("coordinator-background-turns.jsonl"));
  const finished = ofType(events, "done");
  assert.equal(finished.length, 3, "three result lines, not one");

  let totals = NO_TOTALS;
  for (const event of finished) {
    totals = mergeRunTotals(totals, event);
  }
  assert.equal(totals.turns, 3);
  // Keeping only the last turn -- which is what overwriting on each `done`
  // did -- loses most of the flow. That is the bug this fixture pins.
  const last = finished[finished.length - 1];
  assert.ok(totals.input > last.inputTokens * 3, `${totals.input} against ${last.inputTokens}`);
  assert.ok(totals.output > last.outputTokens * 20, `${totals.output} against ${last.outputTokens}`);
  assert.equal(
    totals.input,
    finished.reduce((sum, event) => sum + event.inputTokens, 0),
  );
  // total_cost_usd is already cumulative, so the highest is the flow's cost.
  assert.equal(totals.costUsd, Math.max(...finished.map((event) => event.costUsd)));
});

test("the two subagents of that run are both drawn as stages", () => {
  const { events } = run(recorded("coordinator-background-turns.jsonl"));
  const started = ofType(events, "stage_started");
  assert.equal(started.length, 2);
  assert.deepEqual([...new Set(started.map((event) => event.agent))], ["counter"]);
  const done = ofType(events, "stage_done");
  assert.equal(done.length, 2);
  assert.deepEqual(done.map((event) => event.status), ["done", "done"]);
  // Each stage's own id, so the window never merges two subagents into one row.
  assert.equal(new Set(started.map((event) => event.id)).size, 2);
});

test("totals cope with a done event that reports nothing", () => {
  assert.deepEqual(mergeRunTotals(NO_TOTALS, { type: "done", ok: true }), {
    input: 0,
    output: 0,
    costUsd: undefined,
    turns: 1,
  });
  const once = mergeRunTotals(NO_TOTALS, { type: "done", ok: true, costUsd: 0.5 });
  assert.equal(mergeRunTotals(once, { type: "done", ok: true }).costUsd, 0.5);
});

/* ------------------------------------------ what a rate-limit event is worth */

test("the usual rate-limit event says nothing, because it is not news", () => {
  // Claude Code emits one of these nearly every turn. The studio printed
  // "Claude Code reports its rate limit is allowed" in warning yellow under a
  // running flow, which reads like something went wrong.
  assert.equal(rateLimitNotice({ status: "allowed", resetsAt: 1791051600, limitType: "five_hour" }), null);
});

test("a limit worth knowing about names the window and when it comes back", () => {
  const warned = rateLimitNotice({ status: "allowed_warning", resetsAt: 1791051600, limitType: "five_hour" });
  assert.match(warned, /Close to your 5-hour usage limit/);
  assert.match(warned, /It resets at /);

  const stopped = rateLimitNotice({ status: "rejected", resetsAt: 1791540000, limitType: "seven_day" });
  assert.match(stopped, /^Your weekly usage limit is reached, so the flow cannot go on\./);
  assert.match(stopped, /It resets at /);
});

test("an unknown status still reaches the user rather than being swallowed", () => {
  const odd = rateLimitNotice({ status: "something_new" });
  assert.match(odd, /something_new/);
  // No reset time to show, and no empty sentence about one either.
  assert.ok(!odd.includes("It resets at"));
});
