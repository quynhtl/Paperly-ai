// /paperly/research-state and /paperly/scholar-search on Paperly's own local
// server: where the Coordinator and its subagents reach the research state and
// the paper sources.
//
// The same protections as /paperly/mcp (src/modules/agent/endpoint.ts), which
// is left untouched: Zotero's server already drops what a web page could send
// -- a Host other than localhost, a Mozilla user agent, an Origin header --
// and on top of that these endpoints want this surface's own token, compared
// in constant time. A GET is answered 405 rather than opened as an event
// stream, because Zotero's server cannot stream.
//
// Two paths rather than one so the CLI sees two MCP servers with two tool
// lists: a subagent granted only `mcp__scholar_search__*` then genuinely
// cannot read or write the research state.

import { handleMcpMessage, sameSecret } from "../../agent/mcpProtocol";
import type { McpHost } from "../../agent/mcpProtocol";
import { errorMessage } from "../../agent/util";
import type { ResearchToolContext } from "./storeApi";

export const RESEARCH_STATE_PATH = "/paperly/research-state";
export const SCHOLAR_SEARCH_PATH = "/paperly/scholar-search";

export type ResearchHostFactory = (context: ResearchToolContext) => McpHost;

interface RequestData {
  method: string;
  headers: Record<string, string | undefined>;
  data: unknown;
}

type Reply = [number, string | Record<string, string>, string];

interface Registration {
  factory: ResearchHostFactory;
  token: () => string;
}

const registered = new Map<string, Registration>();
/** The endpoint classes this module put on the server, so teardown is exact. */
const installed = new Map<string, unknown>();

function jsonReply(status: number, body: unknown): Reply {
  return [status, { "Content-Type": "application/json" }, JSON.stringify(body)];
}

async function answer(path: string, request: RequestData): Promise<Reply> {
  if (request.method !== "POST") {
    return [405, { "Content-Type": "text/plain", Allow: "POST" }, "Method Not Allowed\n"];
  }
  const headers = request.headers || {};
  if (headers.origin) {
    return [403, "text/plain", "Forbidden\n"];
  }
  const entry = registered.get(path);
  if (!entry || !sameSecret(headers["x-paperly-token"], entry.token())) {
    return [401, "text/plain", "Unauthorized\n"];
  }
  const turnId = typeof headers["x-paperly-turn"] === "string" ? headers["x-paperly-turn"]! : null;
  const projectId =
    typeof headers["x-paperly-project"] === "string" ? headers["x-paperly-project"]! : null;
  const host = entry.factory({ turnId, projectId });
  try {
    const reply = await handleMcpMessage(request.data, host);
    if (!reply) {
      return [202, "text/plain", ""];
    }
    return jsonReply(200, reply);
  } catch (error) {
    // A thrown init() would reach the CLI as an empty 500; say what happened.
    const id = (request.data as { id?: unknown } | null)?.id;
    return jsonReply(200, {
      jsonrpc: "2.0",
      id: typeof id === "string" || typeof id === "number" ? id : null,
      error: { code: -32603, message: `Paperly: ${errorMessage(error)}` },
    });
  }
}

/**
 * Zotero's server picks its calling convention from `init.length`, and only a
 * length of 1 gets the request object -- so each path needs its own class with
 * a one-parameter `init`, and the path has to be closed over rather than
 * passed in.
 */
function endpointClass(path: string) {
  return class ResearchEndpoint {
    supportedMethods = ["POST", "GET"];
    supportedDataTypes = ["application/json"];

    init(requestData: RequestData): Promise<Reply> {
      return answer(path, requestData);
    }
  };
}

function register(path: string, factory: ResearchHostFactory, token: () => string): void {
  registered.set(path, { factory, token });
  const endpoints = (Zotero.Server as any).Endpoints;
  const existing = installed.get(path);
  if (existing && endpoints[path] === existing) {
    return;
  }
  const created = endpointClass(path);
  installed.set(path, created);
  endpoints[path] = created;
}

export function registerResearchEndpoints(options: {
  state: ResearchHostFactory;
  scholar: ResearchHostFactory;
  token: () => string;
}): void {
  register(RESEARCH_STATE_PATH, options.state, options.token);
  register(SCHOLAR_SEARCH_PATH, options.scholar, options.token);
}

export function unregisterResearchEndpoints(): void {
  const endpoints = (Zotero.Server as any)?.Endpoints;
  for (const [path, created] of installed) {
    if (endpoints && endpoints[path] === created) {
      delete endpoints[path];
    }
  }
  installed.clear();
  registered.clear();
}

function serverPort(): number | null {
  if (Zotero.Prefs.get("httpServer.enabled") === false) {
    return null;
  }
  return Number(Zotero.Prefs.get("httpServer.port")) || 23119;
}

/** The three URLs the runner puts in --mcp-config, or null when the server is off. */
export function researchEndpointURLs(): { state: string; scholar: string } | null {
  const port = serverPort();
  if (!port) {
    return null;
  }
  return {
    state: `http://127.0.0.1:${port}${RESEARCH_STATE_PATH}`,
    scholar: `http://127.0.0.1:${port}${SCHOLAR_SEARCH_PATH}`,
  };
}
