// Research Studio's state: the projects, the flow that is running, the stages
// inside it, the approvals waiting on the user, and the token budget.
//
// The window subscribes and redraws from snapshots; everything that changes
// goes through here. Deliberately parallel to agentService.ts and sharing no
// mutable state with it: Paperly Agent stays a single-turn reader chat, this is
// a long-running, project-scoped, multi-agent surface.

import { getPref, setPref } from "../../utils/prefs";
import { getCliStatus } from "../agent/cli";
import type { CliStatus } from "../agent/cli";
import { errorMessage, later, randomHex } from "../agent/util";
import type { ProjectBudget, ResearchSnapshot } from "./types";

/* -------------------------------------------------------------- settings */

export interface ResearchSettings {
  enabled: boolean;
  /** Semantic Scholar API key; the shared pool is rate-limited to the point of uselessness. */
  s2ApiKey: string;
  budget: ProjectBudget;
}

export const DEFAULT_BUDGET: ProjectBudget = {
  tokensPerFlowK: 400,
  digestPapers: 40,
  councilIdeas: 3,
};

function stringPref(name: string, fallback: string): string {
  const value = getPref(name);
  return typeof value === "string" ? value : fallback;
}

function numberPref(name: string, fallback: number): number {
  const value = getPref(name);
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function getResearchSettings(): ResearchSettings {
  return {
    enabled: getPref("agent.research.enabled") !== false,
    s2ApiKey: stringPref("agent.research.s2ApiKey", ""),
    budget: {
      tokensPerFlowK: numberPref("agent.research.budgetTokensK", DEFAULT_BUDGET.tokensPerFlowK),
      digestPapers: numberPref("agent.research.budgetDigestPapers", DEFAULT_BUDGET.digestPapers),
      councilIdeas: numberPref("agent.research.budgetCouncilIdeas", DEFAULT_BUDGET.councilIdeas),
    },
  };
}

export function setResearchSettings(patch: Partial<ResearchSettings>): void {
  if (patch.enabled !== undefined) setPref("agent.research.enabled", patch.enabled);
  if (patch.s2ApiKey !== undefined) setPref("agent.research.s2ApiKey", patch.s2ApiKey);
  if (patch.budget) {
    setPref("agent.research.budgetTokensK", patch.budget.tokensPerFlowK);
    setPref("agent.research.budgetDigestPapers", patch.budget.digestPapers);
    setPref("agent.research.budgetCouncilIdeas", patch.budget.councilIdeas);
  }
  notify(true);
}

/**
 * The research endpoints' own secret, separate from `agent.token`: the two
 * surfaces hand their token to different child processes with different tool
 * lists, and one leaking must not open the other.
 */
export function researchToken(): string {
  let token = stringPref("agent.research.token", "");
  if (!/^[0-9a-f]{64}$/.test(token)) {
    token = randomHex(32);
    setPref("agent.research.token", token);
  }
  return token;
}

/* ------------------------------------------------------------- listeners */

const listeners = new Set<() => void>();
let notifyPending: (() => void) | null = null;

export function subscribeResearch(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Stage updates arrive in bursts; the window redraws at most ~25 times a second. */
export function notify(immediate = false): void {
  const run = () => {
    notifyPending = null;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  };
  if (immediate) {
    notifyPending?.();
    run();
    return;
  }
  if (!notifyPending) {
    notifyPending = later(run, 40);
  }
}

/* ------------------------------------------------------------ cli status */

let cliChecking = false;
let cliStatus: CliStatus | null = null;
let problem: string | null = null;

export function setResearchProblem(text: string | null): void {
  problem = text;
  notify(true);
}

/** Asks the CLI whether it is there and signed in; cached by agent/cli.ts. */
export function refreshResearchCli(force = false): void {
  if (cliChecking) {
    return;
  }
  cliChecking = true;
  notify(true);
  void getCliStatus("claude", force)
    .then((status) => {
      cliStatus = status;
    })
    .catch((error) => {
      problem = errorMessage(error);
    })
    .finally(() => {
      cliChecking = false;
      notify(true);
    });
}

function cliSnapshot(): ResearchSnapshot["cli"] {
  return {
    checking: cliChecking && !cliStatus,
    installed: Boolean(cliStatus?.path),
    signedIn: cliStatus ? cliStatus.signedIn : null,
    version: cliStatus?.version ?? null,
    method: cliStatus?.method,
    plan: cliStatus?.plan,
    problem: cliStatus?.problem,
  };
}

/* -------------------------------------------------------------- snapshot */

export function getResearchSnapshot(): ResearchSnapshot {
  return {
    ready: true,
    projects: [],
    projectId: null,
    watch: null,
    run: null,
    digest: [],
    queued: [],
    cli: cliSnapshot(),
    problem,
  };
}

/* ------------------------------------------------------------- lifecycle */

let started = false;

/**
 * Called from onStartup. Inert until the window is opened: it registers the
 * two research endpoints on Paperly's local server (they answer only requests
 * carrying this surface's own token) and nothing else.
 */
export function initResearch(): void {
  if (started) {
    return;
  }
  started = true;
}

export async function shutdownResearch(): Promise<void> {
  started = false;
  listeners.clear();
  cliStatus = null;
  problem = null;
}
