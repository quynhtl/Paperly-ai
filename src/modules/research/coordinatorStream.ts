// What the Coordinator's CLI prints, turned into the events the studio draws.
//
// The reader chat's mapper (agent/streamParser.ts) already handles everything
// a single-agent turn prints, and it is reused here unchanged. What it does not
// handle -- because that session never has subagents -- is the delegation
// traffic, which is this file's whole job:
//
//   system/task_started       a subagent started (task_id, tool_use_id,
//                             subagent_type, description, prompt, spawn_depth)
//   system/task_updated       patch.status, patch.end_time
//   system/task_notification  status, summary, usage.{total_tokens,tool_uses,
//                             duration_ms}
//   assistant / user lines carrying parent_tool_use_id, agent_id,
//                             subagent_type and task_description -- the
//                             subagent's own turns, which the inner mapper
//                             drops on purpose so they do not interleave with
//                             the Coordinator's reply.
//
// Shapes recorded from claude 2.1.321; a line of any other shape is ignored
// rather than guessed at, as in agent/streamParser.ts.
//
// This file holds only the part that is new, and it answers "pass" for every
// line the reader chat's mapper already understands. researchRunner.ts is
// where the two are chained, which keeps this one free of runtime imports so
// the test can load it straight into Node.

import type { AgentEvent } from "../agent/streamParser";

/** Tool name prefixes the research session is allowed to come up with. */
export const RESEARCH_TOOL_PREFIXES = [
  "mcp__paperly__",
  "mcp__research_state__",
  "mcp__scholar_search__",
];

/**
 * Built-in tools the research session is allowed. `Task` is what the flags
 * call the subagent tool and `Agent` is what the stream calls it; both have to
 * pass or the init check stops a turn that is in fact exactly as configured.
 *
 * `Bash` joined the list in phase 5. Seeing it on the init line is expected;
 * what decides whether a command runs is the gate (researchFlags.ts,
 * PERMISSION_PROMPT_TOOL), not this check.
 */
export const RESEARCH_BUILTIN_TOOLS = ["WebSearch", "Task", "Agent", "TodoWrite", "Bash"];

/**
 * MCP servers the research runner hands over, by the name in --mcp-config.
 * Underscores, because that name becomes the first half of every tool name:
 * see researchFlags.ts, STATE_SERVER.
 */
export const RESEARCH_MCP_SERVERS = ["paperly", "research_state", "scholar_search"];

export function isResearchToolAllowed(name: string): boolean {
  return (
    RESEARCH_BUILTIN_TOOLS.includes(name) ||
    RESEARCH_TOOL_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

export type StageStatus = "running" | "done" | "failed" | "stopped";

export type CoordinatorEvent =
  | AgentEvent
  | {
      type: "stage_started";
      id: string;
      toolUseId: string;
      agent: string;
      description: string;
      prompt?: string;
      depth?: number;
    }
  | { type: "stage_status"; id: string; status: StageStatus; endedAt?: number }
  | {
      type: "stage_done";
      id: string;
      status: StageStatus;
      summary?: string;
      tokens?: number;
      toolCalls?: number;
      durationMs?: number;
    }
  /** Something the subagent said or did, for the stage's own log. */
  | { type: "stage_note"; id: string; agent?: string; text: string }
  | { type: "stage_tool"; id: string; agent?: string; name: string };

function stageStatus(value: unknown): StageStatus {
  switch (value) {
    case "completed":
    case "done":
      return "done";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "stopped":
      return "stopped";
    default:
      return "running";
  }
}

/** The text blocks of a message's content, joined. */
function contentText(content: unknown): string {
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((block) =>
      block && typeof block === "object" && (block as { type?: string }).type === "text"
        ? String((block as { text?: unknown }).text || "")
        : "",
    )
    .filter(Boolean)
    .join("\n")
    .trim();
}

export interface StageMapperOptions {
  /** MCP servers that may appear on the init line. */
  expectedServers?: string[];
}

/**
 * What a line turned out to be:
 *   "abort"   stop the flow, an event saying why has been emitted
 *   "handled" this file dealt with it; the chat mapper must not see it
 *   "pass"    not delegation traffic; hand it to the chat mapper
 */
export type StageVerdict = "abort" | "handled" | "pass";

/**
 * Feeds Claude Code stream-json objects in, emits stage events out, and says
 * for each line whether the chat mapper should see it too.
 *
 * It aborts on an MCP server Paperly did not give the session. The *tool*
 * check is the chat mapper's, on the same init line, with
 * `isResearchToolAllowed`.
 *
 * The *agents* on the init line are deliberately not checked. The CLI lists
 * the user's own and the built-in ones there whatever `--setting-sources` says,
 * and a subagent cannot reach a tool the command line did not grant (measured;
 * docs/RESEARCH-STUDIO.md, "The spike"), so the tool list is the boundary and
 * the agent list is noise.
 */
export function createStageMapper(
  emit: (event: CoordinatorEvent) => void,
  options: StageMapperOptions = {},
): (message: any) => StageVerdict {
  const expectedServers = options.expectedServers || RESEARCH_MCP_SERVERS;
  /** tool_use_id -> task_id, so a nested line can find its stage. */
  const stageOfToolUse = new Map<string, string>();
  /** task_id -> subagent name, for the stage log. */
  const agentOfStage = new Map<string, string>();

  return (message: any): StageVerdict => {
    if (!message || typeof message !== "object") {
      return "pass";
    }

    if (message.type === "system") {
      switch (message.subtype) {
        case "init": {
          const servers: string[] = Array.isArray(message.mcp_servers)
            ? message.mcp_servers
                .map((server: unknown) =>
                  typeof server === "string"
                    ? server
                    : String((server as { name?: unknown })?.name || ""),
                )
                .filter(Boolean)
            : [];
          const unexpected = servers.filter((server) => !expectedServers.includes(server));
          if (unexpected.length) {
            emit({
              type: "error",
              kind: "unsafe",
              message: `The coordinator started with MCP servers Paperly did not give it (${unexpected.join(", ")}), so the flow was stopped.`,
            });
            return "abort";
          }
          // The tool check, the session event and the model are the chat
          // mapper's, which already does exactly this.
          return "pass";
        }
        case "task_started": {
          const id = String(message.task_id || message.tool_use_id || "");
          if (!id) {
            return "handled";
          }
          const toolUseId = String(message.tool_use_id || "");
          const agent = String(message.subagent_type || "subagent");
          if (toolUseId) {
            stageOfToolUse.set(toolUseId, id);
          }
          agentOfStage.set(id, agent);
          emit({
            type: "stage_started",
            id,
            toolUseId,
            agent,
            description: String(message.description || ""),
            prompt: typeof message.prompt === "string" ? message.prompt : undefined,
            depth: typeof message.spawn_depth === "number" ? message.spawn_depth : undefined,
          });
          return "handled";
        }
        case "task_updated": {
          const id = String(message.task_id || "");
          const patch = message.patch || {};
          if (!id || patch.status === undefined) {
            return "handled";
          }
          emit({
            type: "stage_status",
            id,
            status: stageStatus(patch.status),
            endedAt: typeof patch.end_time === "number" ? patch.end_time : undefined,
          });
          return "handled";
        }
        case "task_notification": {
          const id = String(message.task_id || "");
          if (!id) {
            return "handled";
          }
          const usage = message.usage || {};
          emit({
            type: "stage_done",
            id,
            status: stageStatus(message.status),
            summary: typeof message.summary === "string" ? message.summary : undefined,
            tokens: typeof usage.total_tokens === "number" ? usage.total_tokens : undefined,
            toolCalls: typeof usage.tool_uses === "number" ? usage.tool_uses : undefined,
            durationMs: typeof usage.duration_ms === "number" ? usage.duration_ms : undefined,
          });
          return "handled";
        }
        default:
          // api_retry and the rest: the chat mapper's business.
          return "pass";
      }
    }

    // A subagent's own turn. The inner mapper drops these, so the detail would
    // be lost; here it becomes that stage's log instead of interleaving with
    // the Coordinator's reply.
    const parent = typeof message.parent_tool_use_id === "string" ? message.parent_tool_use_id : "";
    if (parent) {
      const id = stageOfToolUse.get(parent) || String(message.agent_id || "") || parent;
      const agent =
        (typeof message.subagent_type === "string" && message.subagent_type) ||
        agentOfStage.get(id);
      if (message.type === "assistant") {
        const content = message.message?.content;
        for (const block of Array.isArray(content) ? content : []) {
          if (block?.type === "tool_use" && typeof block.name === "string") {
            emit({ type: "stage_tool", id, agent, name: block.name });
          }
        }
        const text = contentText(content);
        if (text) {
          emit({ type: "stage_note", id, agent, text });
        }
      }
      // A nested `user` line is the prompt the Coordinator handed over, or a
      // tool result inside the subagent; task_notification carries the part
      // worth drawing, so neither is repeated here.
      return "handled";
    }

    return "pass";
  };
}

/* ---------------------------------------------------------------- totals */

export interface RunTotals {
  input: number;
  output: number;
  /** The CLI's own running total for the session, not a sum of turns. */
  costUsd?: number;
  /** How many `result` lines have arrived. */
  turns: number;
}

/**
 * What a rate-limit event is worth telling the user, or null for nothing.
 *
 * Claude Code emits one of these on nearly every turn, and almost always with
 * `status: "allowed"` -- which only means the request was permitted. Printing
 * it put a yellow line reading "Claude Code reports its rate limit is allowed"
 * under a running flow: it reads like a warning, it is not one, and it says
 * nothing anyone can act on. Only another status is worth a line, and then it
 * is worth a line that says which window and when it comes back.
 */
export function rateLimitNotice(event: {
  status: string;
  resetsAt?: number;
  limitType?: string;
}): string | null {
  if (event.status === "allowed") {
    return null;
  }
  const windowName =
    event.limitType === "five_hour"
      ? "5-hour"
      : event.limitType === "seven_day"
        ? "weekly"
        : null;
  // resetsAt comes in seconds, the way the CLI prints it.
  const resets =
    typeof event.resetsAt === "number" && Number.isFinite(event.resetsAt)
      ? new Date(event.resetsAt * 1000).toLocaleString()
      : null;
  const where = windowName ? `your ${windowName} usage limit` : "your usage limit";
  const when = resets ? ` It resets at ${resets}.` : "";

  if (event.status === "allowed_warning") {
    return `Close to ${where}.${when}`;
  }
  if (event.status === "rejected") {
    return `${where.charAt(0).toUpperCase()}${where.slice(1)} is reached, so the flow cannot go on.${when}`;
  }
  return `Claude Code reports its rate limit is ${event.status}.${when}`;
}

export const NO_TOTALS: RunTotals = { input: 0, output: 0, turns: 0 };

/**
 * Adds one `done` event to a flow's totals.
 *
 * A flow is not one turn. Subagents start in the background, and each one that
 * finishes wakes the session for another turn, which prints its own `init` and
 * its own `result` (measured: a flow that delegated twice printed three of
 * each, with `result_index` 0, 1, 2 and `origin.kind: "task-notification"` on
 * the later two). So the last `result` is not the flow's account of itself --
 * its usage covers only the final wake-up, which is usually a few tokens.
 * Overwriting on each `done` reported a 150k-token flow as a 4-token one.
 *
 * Tokens are therefore summed, and the cost is taken at its highest, because
 * `total_cost_usd` is already cumulative for the session.
 */
export function mergeRunTotals(
  current: RunTotals,
  event: Extract<AgentEvent, { type: "done" }>,
): RunTotals {
  return {
    input: current.input + (event.inputTokens ?? 0),
    output: current.output + (event.outputTokens ?? 0),
    costUsd:
      event.costUsd === undefined
        ? current.costUsd
        : Math.max(current.costUsd ?? 0, event.costUsd),
    turns: current.turns + 1,
  };
}
