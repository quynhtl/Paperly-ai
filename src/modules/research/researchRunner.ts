// One flow = one run of the user's own `claude`, in project mode.
//
// This is the second runner, beside src/modules/agent/runner.ts, and the
// reasons are in docs/RESEARCH-STUDIO.md: the reader chat is boxed on purpose
// (an empty work folder, one MCP server, no subagents, silent refusal) and the
// Coordinator needs the opposite of each. Rather than make one runner mean two
// things, there are two, and nothing of the first is changed.
//
// What is still true of both: the safety boundary is the command line, checked
// again on the CLI's own account of what it got (the init line). No shell, no
// file tools, no MCP servers but Paperly's three, no settings or hooks from the
// user's own setup -- `--setting-sources project` loads the workspace Paperly
// wrote, and a workspace holds prompts and nothing executable.
//
// The difference that matters most: `--permission-mode default`, not
// `dontAsk`. Everything that leaves the research state waits on a click
// instead of being refused in silence (researchStateTools.request_approval).

import { Subprocess, childEnvironment } from "../agent/cli";
import type { SubprocessHandle, SubprocessPipe } from "../agent/cli";
import { createClaudeMapper, createLineSplitter } from "../agent/streamParser";
import { errorMessage, randomHex } from "../agent/util";
import { createStageMapper, isResearchToolAllowed } from "./coordinatorStream";
import type { CoordinatorEvent } from "./coordinatorStream";
import { flowStdin, researchArguments, researchMcpConfig } from "./researchFlags";
import type { ResearchMcpTargets } from "./researchFlags";
import { researchDirectory } from "./workspace";

export {
  RESEARCH_ALLOWED_TOOLS,
  RESEARCH_BUILTINS,
  flowCommand,
  researchArguments,
} from "./researchFlags";
export type { ResearchMcpTargets } from "./researchFlags";

const STDERR_LIMIT = 16 * 1024;

export interface ResearchTurnRequest {
  cliPath: string;
  /** The materialized workspace; also the CLI's working directory. */
  workspace: string;
  projectId: string;
  /** What goes in on stdin: "/daily-digest", "/conference-sweep ICLR 2027". */
  command: string;
  /** Resume this session; otherwise start one with `newSessionId`. */
  sessionId?: string;
  newSessionId?: string;
  model?: string;
  /** Identifies this flow to the MCP servers, so an approval can find it. */
  turnId: string;
  mcp: ResearchMcpTargets;
  onEvent: (event: CoordinatorEvent) => void;
}

export interface ResearchTurnOutcome {
  exitCode: number | null;
  stderr: string;
  stopped: boolean;
  aborted: boolean;
  /** The CLI's final `result` line arrived. */
  finished: boolean;
}

export interface RunningFlow {
  stop(): void;
  outcome: Promise<ResearchTurnOutcome>;
}

async function writeMcpConfig(request: ResearchTurnRequest): Promise<string> {
  const directory = researchDirectory("run");
  await IOUtils.makeDirectory(directory, { createAncestors: true, ignoreExisting: true });
  const path = PathUtils.join(directory, `${request.turnId.slice(0, 16)}-${randomHex(4)}.json`);
  // Holds two tokens: readable by this user only, removed after the turn.
  await IOUtils.writeUTF8(path, researchMcpConfig(request));
  await IOUtils.setPermissions(path, 0o600);
  return path;
}

/** Starts a flow. Events arrive through `onEvent`; `outcome` settles at exit. */
export async function startFlow(request: ResearchTurnRequest): Promise<RunningFlow> {
  const mcpConfigPathValue = await writeMcpConfig(request);
  let mcpConfigPath: string | null = mcpConfigPathValue;
  const args = researchArguments(request, mcpConfigPathValue);
  const environment = childEnvironment(request.cliPath);
  // Slash commands are the way a flow is started here, the opposite of the
  // reader chat, where Paperly takes care never to send one.
  const stdinText = flowStdin(request.command);

  const removeConfig = async () => {
    if (mcpConfigPath) {
      const path = mcpConfigPath;
      mcpConfigPath = null;
      await IOUtils.remove(path, { ignoreAbsent: true }).catch(() => undefined);
    }
  };

  let proc: SubprocessHandle;
  try {
    proc = await Subprocess().call({
      command: request.cliPath,
      arguments: args,
      environment,
      workdir: request.workspace,
      stderr: "pipe",
    });
  } catch (error) {
    await removeConfig();
    throw new Error(`Could not start ${request.cliPath}: ${errorMessage(error)}`);
  }

  let stopped = false;
  let aborted = false;
  let finished = false;
  let stderr = "";

  const stop = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    void proc.kill(500).catch(() => undefined);
  };

  const emit = (event: CoordinatorEvent) => {
    if (event.type === "done") {
      finished = true;
    }
    try {
      request.onEvent(event);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  };
  // The delegation traffic first; everything else goes to the reader chat's
  // own mapper, which already understands it.
  const stages = createStageMapper(emit);
  const chat = createClaudeMapper(emit, { isToolAllowed: isResearchToolAllowed });
  const splitter = createLineSplitter((line) => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // claude never should, but a stray notice must not stop a flow
    }
    const verdict = stages(message);
    if (verdict === "abort" || (verdict === "pass" && chat(message) === "abort")) {
      aborted = true;
      stop();
    }
  });

  const drainStderr = async (pipe: SubprocessPipe | null) => {
    if (!pipe) {
      return;
    }
    try {
      let chunk: string;
      while ((chunk = await pipe.readString())) {
        if (stderr.length < STDERR_LIMIT) {
          stderr += chunk;
        }
      }
    } catch {
      // closed by a kill
    }
  };

  const outcome = (async (): Promise<ResearchTurnOutcome> => {
    const stderrDone = drainStderr(proc.stderr);
    try {
      await proc.stdin.write(stdinText);
    } catch {
      // A CLI that failed at once has closed its stdin; its exit says why.
    }
    await proc.stdin.close().catch(() => undefined);
    try {
      let chunk: string;
      while ((chunk = await proc.stdout.readString())) {
        splitter.push(chunk);
      }
    } catch {
      // closed by a kill
    }
    splitter.flush();
    await stderrDone;
    let exitCode: number | null = null;
    try {
      exitCode = (await proc.wait()).exitCode;
    } catch {
      exitCode = null;
    }
    await removeConfig();
    return { exitCode, stderr: stderr.trim(), stopped, aborted, finished };
  })();

  return { stop, outcome };
}
