// The research runner's command line and MCP config: the safety boundary of
// the whole surface, so it is asserted rather than trusted.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MCP_TIMEOUT_MS,
  RESEARCH_ALLOWED_TOOLS,
  PERMISSION_PROMPT_TOOL,
  RESEARCH_BUILTINS,
  SCHOLAR_SERVER,
  STATE_SERVER,
  flowCommand,
  flowStdin,
  researchArguments,
  researchMcpConfig,
} from "../../src/modules/research/researchFlags.ts";

const input = {
  workspace: "/profile/paperly-research/p1",
  projectId: "p1",
  turnId: "abcdef0123456789abcdef",
  mcp: {
    paperlyUrl: "http://127.0.0.1:23119/paperly/mcp",
    paperlyToken: "a".repeat(64),
    stateUrl: "http://127.0.0.1:23119/paperly/research-state",
    scholarUrl: "http://127.0.0.1:23119/paperly/scholar-search",
    researchToken: "b".repeat(64),
  },
};

/** The value of a flag, as the CLI would read it. */
function flag(args, name) {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
}

test("a shell, but no file tools, for the coordinator or anything under it", () => {
  const args = researchArguments(input, "/tmp/config.json");
  assert.equal(flag(args, "--tools"), "WebSearch Task TodoWrite Bash");
  // Exact names: "Write" is a substring of "TodoWrite", and a substring test
  // here would pass for the wrong reason.
  const builtins = RESEARCH_BUILTINS.split(" ");
  const allowed = RESEARCH_ALLOWED_TOOLS.split(",");
  for (const forbidden of ["BashOutput", "Edit", "Write", "Read", "NotebookEdit", "KillShell", "Glob", "Grep"]) {
    assert.equal(builtins.includes(forbidden), false, forbidden);
    assert.equal(allowed.includes(forbidden), false, forbidden);
  }
});

test("Bash is given to the session and withheld from --allowedTools", () => {
  // The whole of phase 5's safety rests on this asymmetry: in --tools so the
  // runner has a shell, out of --allowedTools so the CLI has to ask before
  // every single command. Putting Bash in both lists would turn the surface
  // into an unattended shell, and nothing else in the code would complain.
  const args = researchArguments(input, "/tmp/c.json");
  assert.ok(flag(args, "--tools").split(" ").includes("Bash"));
  assert.equal(flag(args, "--allowedTools").split(",").includes("Bash"), false);
  assert.equal(RESEARCH_ALLOWED_TOOLS.includes("Bash"), false);
});

test("the gate is wired to Paperly, not to the CLI's own judgement", () => {
  // Measured on 2.1.321: with no --permission-prompt-tool the CLI answers for
  // itself -- it auto-accepts what it reads as safe and auto-denies the rest,
  // so an experiment never runs and the user is never asked.
  const args = researchArguments(input, "/tmp/c.json");
  assert.equal(flag(args, "--permission-prompt-tool"), PERMISSION_PROMPT_TOOL);
  assert.equal(flag(args, "--permission-prompts"), "host");
  // The gate is reached through the research-state server, so it has to be
  // covered by --allowedTools or asking would itself need permission.
  assert.ok(PERMISSION_PROMPT_TOOL.startsWith("mcp__research_state__"));
  assert.ok(RESEARCH_ALLOWED_TOOLS.split(",").includes("mcp__research_state__*"));
});

test("the allowed tools are Paperly's three servers and nothing else", () => {
  const allowed = flag(researchArguments(input, "/tmp/c.json"), "--allowedTools").split(",");
  assert.deepEqual(allowed, [
    "mcp__paperly__*",
    "mcp__research_state__*",
    "mcp__scholar_search__*",
    "WebSearch",
    "Task",
    "TodoWrite",
  ]);
});

test("writes wait for the user rather than being refused in silence", () => {
  const args = researchArguments(input, "/tmp/c.json");
  assert.equal(flag(args, "--permission-mode"), "default");
  assert.equal(args.includes("dontAsk"), false);
});

test("no setting source but the workspace, and no other MCP server", () => {
  const args = researchArguments(input, "/tmp/c.json");
  assert.equal(flag(args, "--setting-sources"), "project");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.equal(flag(args, "--mcp-config"), "/tmp/c.json");
});

test("the stream is asked for in full, including partial messages", () => {
  const args = researchArguments(input, "/tmp/c.json");
  assert.equal(flag(args, "--input-format"), "stream-json");
  assert.equal(flag(args, "--output-format"), "stream-json");
  assert.ok(args.includes("--verbose"));
  assert.ok(args.includes("--include-partial-messages"));
  assert.ok(args.includes("-p"));
});

test("a session is started or resumed, never both", () => {
  const started = researchArguments({ ...input, newSessionId: "uuid-1" }, "/tmp/c.json");
  assert.equal(flag(started, "--session-id"), "uuid-1");
  assert.equal(started.includes("--resume"), false);

  const resumed = researchArguments(
    { ...input, sessionId: "uuid-0", newSessionId: "uuid-1" },
    "/tmp/c.json",
  );
  assert.equal(flag(resumed, "--resume"), "uuid-0");
  assert.equal(resumed.includes("--session-id"), false);

  const neither = researchArguments(input, "/tmp/c.json");
  assert.equal(neither.includes("--resume"), false);
  assert.equal(neither.includes("--session-id"), false);
});

test("a model is passed only when one was chosen", () => {
  assert.equal(researchArguments(input, "/c").includes("--model"), false);
  assert.equal(flag(researchArguments({ ...input, model: "opus" }, "/c"), "--model"), "opus");
});

test("each server gets its own token, and the research token is not the chat's", () => {
  const config = JSON.parse(researchMcpConfig(input));
  assert.deepEqual(Object.keys(config.mcpServers), ["paperly", "research_state", "scholar_search"]);
  assert.equal(config.mcpServers.paperly.headers["X-Paperly-Token"], input.mcp.paperlyToken);
  assert.equal(
    config.mcpServers[STATE_SERVER].headers["X-Paperly-Token"],
    input.mcp.researchToken,
  );
  assert.equal(
    config.mcpServers[SCHOLAR_SERVER].headers["X-Paperly-Token"],
    input.mcp.researchToken,
  );
  assert.notEqual(input.mcp.paperlyToken, input.mcp.researchToken);
});

test("every server carries the flow and the project, so an approval can find them", () => {
  const config = JSON.parse(researchMcpConfig(input));
  for (const server of Object.values(config.mcpServers)) {
    assert.equal(server.type, "http");
    assert.equal(server.headers["X-Paperly-Turn"], input.turnId);
    assert.equal(server.headers["X-Paperly-Project"], "p1");
    // A tool blocking on Allow outlives Claude Code's own 60 s request limit.
    assert.equal(server.timeout, MCP_TIMEOUT_MS);
    assert.ok(server.timeout >= 600000);
  }
});

test("the config names no file on disk, so no token is left in the workspace", () => {
  const text = researchMcpConfig(input);
  assert.equal(text.includes(input.workspace), false);
});

test("a flow is sent as a slash command", () => {
  assert.equal(flowCommand("daily-digest"), "/daily-digest");
  assert.equal(flowCommand("/daily-digest"), "/daily-digest");
  assert.equal(flowCommand("conference-sweep", "ICLR 2027"), "/conference-sweep ICLR 2027");
  assert.equal(flowCommand("related-work", "  method  "), "/related-work method");
  assert.equal(flowCommand("ideate", ""), "/ideate");
});

test("an argument cannot smuggle a second message in", () => {
  const command = flowCommand("related-work", "method\n/clear\nsomething else");
  assert.equal(command.includes("\n"), false);
  const line = flowStdin(command);
  assert.equal(line.split("\n").filter(Boolean).length, 1);
  assert.deepEqual(JSON.parse(line), {
    type: "user",
    message: { role: "user", content: "/related-work method /clear something else" },
  });
});

test("a server's config key is spelled like the tool names it produces", () => {
  // Claude Code names a tool mcp__<config key>__<tool>, so a key with a hyphen
  // produces mcp__research-state__get_project -- which the --allowedTools
  // pattern and every agent file miss, and the init check then stops the flow.
  // This was measured, not guessed; see docs/RESEARCH-STUDIO.md.
  for (const key of Object.keys(JSON.parse(researchMcpConfig(input)).mcpServers)) {
    assert.match(key, /^[a-z][a-z0-9_]*$/, key);
  }
  assert.ok(RESEARCH_ALLOWED_TOOLS.includes(`mcp__${STATE_SERVER}__*`));
  assert.ok(RESEARCH_ALLOWED_TOOLS.includes(`mcp__${SCHOLAR_SERVER}__*`));
});
