// The research runner's command line and MCP config, on their own.
//
// This is the safety boundary of the whole surface -- what the Coordinator and
// every subagent under it can reach -- so it is kept where a test can read it
// without a Zotero global in sight. researchRunner.ts starts the process;
// this decides what it is allowed to be.
//
// No runtime imports: the test loads this file straight into Node.

/**
 * Built-in tools the Coordinator and its subagents may use. `Task` is the
 * subagent tool; `TodoWrite` is how a long flow keeps its own place.
 *
 * `Bash` is here as of phase 5, so `experiment-runner` can run the experiment
 * it used to only describe. The file tools are still absent.
 *
 * The parent's list bounds the whole tree -- a subagent cannot reach a tool
 * that is not here -- and an agent file narrows it further: an agent whose
 * `tools:` list omits Bash has no Bash, measured (docs/RESEARCH-STUDIO.md,
 * "Giving one agent a shell"). Only `experiment-runner` lists it, so the other
 * eleven agents are where they were. The Coordinator itself cannot be narrowed
 * that way and does keep a shell; what holds it is the gate below, not a list.
 */
export const RESEARCH_BUILTINS = "WebSearch Task TodoWrite Bash";

/**
 * Paperly's three MCP servers, plus the built-ins above.
 *
 * **`Bash` is deliberately not here.** A tool left off this list is one the
 * CLI asks about before every call, and `PERMISSION_PROMPT_TOOL` is where it
 * asks: so every command a flow wants to run becomes a card the user reads.
 * Adding Bash here would turn the whole of phase 5 into an unattended shell.
 */
export const RESEARCH_ALLOWED_TOOLS = [
  "mcp__paperly__*",
  "mcp__research_state__*",
  "mcp__scholar_search__*",
  "WebSearch",
  "Task",
  "TodoWrite",
].join(",");

/**
 * The tool Claude Code calls to ask whether a tool call may proceed.
 *
 * Measured against 2.1.321: the CLI sends `tools/call` with
 * `{tool_name, input, tool_use_id}` and expects back one text block holding
 * `{"behavior":"allow","updatedInput":{…}}` or
 * `{"behavior":"deny","message":"…"}`. It really is consulted for a
 * *subagent's* call as well as the Coordinator's, which is what makes one gate
 * enough for the whole tree.
 *
 * Without this flag the CLI answers for itself: it auto-accepts what it reads
 * as safe (`echo`) and auto-denies the rest, so an experiment would never run
 * and nobody would be asked. That is the measurement that decided this design.
 */
export const PERMISSION_PROMPT_TOOL = "mcp__research_state__approve_tool";

/**
 * A tool waiting on the user's Allow must not be cut off at Claude Code's
 * default per-request limit (60 s) or its 5-minute idle limit.
 */
export const MCP_TIMEOUT_MS = 600000;

/**
 * The names the servers get in --mcp-config -- and the reason they are spelled
 * with underscores.
 *
 * Claude Code builds a tool's name out of the *config key*:
 * `mcp__<key>__<tool>`. A key of `research-state` therefore produces
 * `mcp__research-state__get_project`, which matches neither the
 * `mcp__research_state__*` pattern in --allowedTools nor the tool names every
 * agent file asks for, and the init check stops the flow (measured: it did).
 * The key is the tool name's first half, so it is spelled like one.
 */
export const PAPERLY_SERVER = "paperly";
export const STATE_SERVER = "research_state";
export const SCHOLAR_SERVER = "scholar_search";

export interface ResearchMcpTargets {
  /** /paperly/mcp: the library and reader tools that already exist. */
  paperlyUrl: string;
  /** Its token is the reader chat's, because the tools behind it are the same. */
  paperlyToken: string;
  /** /paperly/research-state. */
  stateUrl: string;
  /** /paperly/scholar-search. */
  scholarUrl: string;
  /** This surface's own token, not the reader chat's. */
  researchToken: string;
}

export interface ResearchFlagInput {
  workspace: string;
  projectId: string;
  turnId: string;
  mcp: ResearchMcpTargets;
  model?: string;
  sessionId?: string;
  newSessionId?: string;
}

/** The command a flow sends, with the leading slash that makes it one. */
export function flowCommand(flow: string, argument = ""): string {
  const name = flow.replace(/^\/+/, "").trim();
  const rest = argument.replace(/[\r\n]+/g, " ").trim();
  return rest ? `/${name} ${rest}` : `/${name}`;
}

/** What goes in on stdin: one stream-json user message. */
export function flowStdin(command: string): string {
  return `${JSON.stringify({ type: "user", message: { role: "user", content: command } })}\n`;
}

/**
 * The --mcp-config file's contents. Written 0600 and removed after the turn,
 * because it holds both tokens; never kept in the workspace.
 */
export function researchMcpConfig(input: ResearchFlagInput): string {
  const headers = (token: string) => ({
    "X-Paperly-Token": token,
    "X-Paperly-Turn": input.turnId,
    "X-Paperly-Project": input.projectId,
  });
  return JSON.stringify({
    mcpServers: {
      [PAPERLY_SERVER]: {
        type: "http",
        url: input.mcp.paperlyUrl,
        headers: headers(input.mcp.paperlyToken),
        timeout: MCP_TIMEOUT_MS,
      },
      [STATE_SERVER]: {
        type: "http",
        url: input.mcp.stateUrl,
        headers: headers(input.mcp.researchToken),
        timeout: MCP_TIMEOUT_MS,
      },
      [SCHOLAR_SERVER]: {
        type: "http",
        url: input.mcp.scholarUrl,
        headers: headers(input.mcp.researchToken),
        timeout: MCP_TIMEOUT_MS,
      },
    },
  });
}

/**
 * The CLI's arguments. Every difference from the reader chat's runner is
 * deliberate and written down in docs/RESEARCH-STUDIO.md, "Why a second
 * runner".
 */
export function researchArguments(input: ResearchFlagInput, mcpConfigPath: string): string[] {
  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools", RESEARCH_BUILTINS,
    "--strict-mcp-config",
    "--mcp-config", mcpConfigPath,
    "--allowedTools", RESEARCH_ALLOWED_TOOLS,
    // Not `dontAsk`: this surface has write actions, and they wait on the user
    // through request_approval rather than being refused in silence.
    "--permission-mode", "default",
    // Where "default" sends its questions. `host` is the CLI's own default, but
    // it is passed explicitly: if it ever changed to `none`, every command
    // would be denied in silence and the failure would look like a model that
    // would not run the experiment.
    "--permission-prompts", "host",
    "--permission-prompt-tool", PERMISSION_PROMPT_TOOL,
    // Loads the workspace Paperly wrote: CLAUDE.md, .claude/agents,
    // .claude/commands. None of the user's own settings or hooks come with it.
    "--setting-sources", "project",
  ];
  if (input.model) {
    args.push("--model", input.model);
  }
  if (input.sessionId) {
    args.push("--resume", input.sessionId);
  } else if (input.newSessionId) {
    args.push("--session-id", input.newSessionId);
  }
  return args;
}
