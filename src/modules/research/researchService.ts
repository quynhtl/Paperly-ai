// Research Studio's state: the projects, the flow that is running, the stages
// inside it, the approvals waiting on the user, and the budget.
//
// The window subscribes and redraws from snapshots; everything that changes
// goes through here. Deliberately parallel to agentService.ts and sharing no
// mutable state with it: Paperly Agent stays a single-turn reader chat, this is
// a long-running, project-scoped, multi-agent surface.

import { version } from "../../../package.json";
import { getPref, setPref } from "../../utils/prefs";
import { ENGINE_LABELS, getCliStatus } from "../agent/cli";
import type { CliStatus } from "../agent/cli";
import { endpointURL } from "../agent/endpoint";
import { errorMessage, later, newUuid, randomHex } from "../agent/util";
import { NO_TOTALS, mergeRunTotals, rateLimitNotice } from "./coordinatorStream";
import { applyVerdict, latestPerPaper, newestRunPerFlow, verdictFor } from "./digest";
import { gateRoute } from "./gateRoute";
import {
  ensureItemFile,
  fileKeptPapers,
  filedItemVerdicts,
  hasFullTextFile,
  hasReadableFile,
  liveItem,
  setScholarDependencies,
} from "./library";
import { filedPapers, reconcileLinks } from "./libraryLink";
import { entriesToFile, marksKept } from "./libraryRow";
import { papersToFile } from "./libraryPlan";
import type { KeptPaper } from "./libraryPlan";
import { paperIdsFrom, summarize } from "./libraryAdd";
import type { AddOutcome } from "./libraryAdd";
import { dueFlow, nextRun, normalizeDay, normalizeHour, stampFromPref } from "./schedule";
import type { ScheduleAttempts, SchedulePrefs, ScheduledFlow } from "./schedule";
import type { CoordinatorEvent, RunTotals } from "./coordinatorStream";
import { flowCommand } from "./researchFlags";
import { startFlow } from "./researchRunner";
import type { RunningFlow } from "./researchRunner";
import { RUNS_FOLDER, reviewShellCommand, runFolderName, safeRunFileName } from "./shellPolicy";
import { materializeWorkspace } from "./workspace";
import { approvedFilePlan } from "./workspacePaths";
import {
  registerResearchEndpoints,
  researchEndpointURLs,
  unregisterResearchEndpoints,
} from "./mcp/researchEndpoints";
import { createResearchStateHost } from "./mcp/researchStateTools";
import { openResearchStore } from "./mcp/researchStateStore";
import { createScholarSearchHost } from "./mcp/scholarSearchTools";
import type { ScholarDependencies } from "./mcp/scholarSearchTools";
import type { ResearchStateStore } from "./mcp/storeApi";
import type {
  ApprovalKind,
  ApprovalRequest,
  CorpusEntry,
  DigestEntry,
  FilingReport,
  FlowId,
  FlowRun,
  PaperRecord,
  ProjectBudget,
  ProjectRecord,
  ResearchSnapshot,
  ScoringRun,
  StageRun,
  VenueSweepRecord,
  WatchProfile,
} from "./types";
import { FLOW_IDS, SCORING_FLOWS } from "./types";

/* -------------------------------------------------------------- settings */

export interface ResearchSettings {
  enabled: boolean;
  /** Semantic Scholar API key: the shared pool is throttled to uselessness. */
  s2ApiKey: string;
  budget: ProjectBudget;
}

export const DEFAULT_BUDGET: ProjectBudget = {
  tokensPerFlowK: 400,
  digestPapers: 40,
  councilIdeas: 3,
};

/** A flow that has said nothing for this long is reported as stalled. */
const STALL_MS = 4 * 60_000;
/** An approval nobody answers is declined rather than left blocking for ever. */
const APPROVAL_TIMEOUT_MS = 9 * 60_000;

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
 * surfaces hand their token to child processes with different tool lists, and
 * one leaking must not open the other.
 */
export function researchToken(): string {
  let token = stringPref("agent.research.token", "");
  if (!/^[0-9a-f]{64}$/.test(token)) {
    token = randomHex(32);
    setPref("agent.research.token", token);
  }
  return token;
}

/* -------------------------------------------------------------- schedule */

/** The first look after startup. The app has enough to do in its first minutes. */
const SCHEDULE_FIRST_TICK_MS = 2 * 60_000;
/** How often to look afterwards: five minutes of slack against the chosen hour. */
const SCHEDULE_TICK_MS = 5 * 60_000;

export function getResearchSchedule(): SchedulePrefs {
  return {
    enabled: getPref("agent.research.scheduleEnabled") === true,
    dailyHour: normalizeHour(numberPref("agent.research.scheduleDailyHour", 8)),
    weeklyDay: normalizeDay(numberPref("agent.research.scheduleWeeklyDay", 1)),
    since: stampFromPref(getPref("agent.research.scheduleSince")),
  };
}

/**
 * Changing any of this restarts the clock from now (`since`).
 *
 * Without that, moving the hour from eight to three in the afternoon at two
 * o'clock would make yesterday's three o'clock the most recent scheduled
 * instant, and a digest would start within minutes of the user touching a
 * dropdown. What they meant was "from now on, at three".
 */
export function setResearchSchedule(patch: {
  enabled?: boolean;
  dailyHour?: number;
  weeklyDay?: number;
}): void {
  const before = getResearchSchedule();
  if (patch.dailyHour !== undefined) {
    setPref("agent.research.scheduleDailyHour", normalizeHour(patch.dailyHour));
  }
  if (patch.weeklyDay !== undefined) {
    setPref("agent.research.scheduleWeeklyDay", normalizeDay(patch.weeklyDay));
  }
  if (patch.enabled !== undefined) {
    setPref("agent.research.scheduleEnabled", patch.enabled);
  }
  const after = getResearchSchedule();
  if (!after.enabled) {
    setPref("agent.research.scheduleSince", "0");
  } else if (
    !before.enabled ||
    before.since <= 0 ||
    after.dailyHour !== before.dailyHour ||
    after.weeklyDay !== before.weeklyDay
  ) {
    setPref("agent.research.scheduleSince", String(Date.now()));
  }
  if (getResearchSchedule().enabled) {
    startSchedule();
  } else {
    stopSchedule();
  }
  notify(true);
}

/**
 * When the service last *started* an unattended run, by project, for this
 * session only. The loop guard: `watch.lastDaily` is written by the Coordinator
 * calling `set_last_run`, and a Coordinator that died or forgot leaves it
 * untouched, which would make the same run due again at every tick.
 */
const scheduleAttempts = new Map<string, ScheduleAttempts>();

function attemptsFor(projectId: string): ScheduleAttempts {
  return scheduleAttempts.get(projectId) || { daily: 0, weekly: 0 };
}

/** For the one sentence the window says when a scheduled run loses its stamp. */
const SCHEDULED_LABELS: Record<ScheduledFlow, string> = {
  "daily-digest": "daily digest",
  "weekly-citations": "weekly citations",
};

let scheduleTimer: (() => void) | null = null;

function startSchedule(): void {
  if (scheduleTimer || !getResearchSchedule().enabled) {
    return;
  }
  const arm = (ms: number) => {
    scheduleTimer = later(() => {
      scheduleTimer = null;
      // A tick that starts a flow does not return until the flow ends, so the
      // next one is armed afterwards rather than on a fixed wall clock. Two
      // unattended runs can never overlap.
      void scheduleTick().finally(() => {
        if (getResearchSchedule().enabled) {
          arm(SCHEDULE_TICK_MS);
        }
      });
    }, ms);
  };
  arm(SCHEDULE_FIRST_TICK_MS);
}

function stopSchedule(): void {
  scheduleTimer?.();
  scheduleTimer = null;
}

async function scheduleTick(): Promise<void> {
  const prefs = getResearchSchedule();
  if (!prefs.enabled || prefs.since <= 0 || isFlowRunning()) {
    return;
  }
  try {
    await loadResearchState();
  } catch (error) {
    Zotero.logError(error as Error);
    return;
  }
  const projectId = currentProjectId();
  const profile = watch;
  if (!projectId || !profile || profile.projectId !== projectId) {
    return;
  }
  const due = dueFlow(prefs, profile, attemptsFor(projectId), Date.now());
  if (!due) {
    return;
  }
  // No CLI, nothing to run. Said nowhere: the window already says it, and a
  // timer is not the place to start complaining every five minutes.
  const status = await getCliStatus("claude");
  if (!status.path) {
    return;
  }
  const weekly = due === "weekly-citations";
  const stampBefore = weekly ? profile.lastWeekly : profile.lastDaily;
  const attempts = attemptsFor(projectId);
  scheduleAttempts.set(projectId, {
    daily: weekly ? attempts.daily : Date.now(),
    weekly: weekly ? Date.now() : attempts.weekly,
  });
  await runResearchFlow(due, "", { unattended: true });
  const stampAfter = weekly ? (watch?.lastWeekly ?? null) : (watch?.lastDaily ?? null);
  if (stampAfter === stampBefore) {
    setResearchProblem(
      `The scheduled ${SCHEDULED_LABELS[due]} run did not record itself, so Paperly will not start it ` +
        "again until the app restarts. Run it by hand to see what went wrong.",
    );
  }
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
function notify(immediate = false): void {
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

/* ----------------------------------------------------------------- state */

let store: ResearchStateStore | null = null;
let storeOpening: Promise<ResearchStateStore> | null = null;
let projects: ProjectRecord[] = [];
let watch: WatchProfile | null = null;
let digest: DigestEntry[] = [];
/** Every paper this project has scored, once each: the All papers view. */
let corpus: CorpusEntry[] = [];
/**
 * What every project knows about the venues it has swept, for the "33 of 6644"
 * on a venue folder. Read for every project, like the corpus itself, because
 * All papers is the one view that is not about the chosen project.
 */
let venueSweeps: VenueSweepRecord[] = [];
/** The newest recorded run of each scoring flow, the empty ones included. */
let runs: ScoringRun[] = [];
let filing: { busy: boolean; paperId: string | null; report: FilingReport | null } = {
  busy: false,
  paperId: null,
  report: null,
};
/**
 * How many library writes are in flight.
 *
 * A filing run passes through states the reconciler would read as the user
 * taking a paper away -- the item saved but not yet in the collection, the
 * collection joined but the flag not yet written -- and the library's own
 * change notifications arrive in the middle of them. Nothing is corrected
 * while this is above zero.
 */
let libraryWrites = 0;
let problem: string | null = null;

let cliChecking = false;
let cliStatus: CliStatus | null = null;

interface ActiveFlow {
  run: FlowRun;
  process: RunningFlow | null;
  stopRequested: boolean;
  /** Settles the MCP tool call that is waiting, by approval id. */
  approvals: Map<string, (answer: ApprovalRequest["status"] | "no_turn") => void>;
  /**
   * Started by the scheduler, with nobody watching. Every gate is answered
   * `queued` at once rather than left blocking until it expires, so the run
   * acts on nothing outside the research state and the user is asked when they
   * next open the window.
   */
  unattended: boolean;
  lastEventAt: number;
  /** Summed across the flow's turns, not taken from the last one. */
  totals: RunTotals;
  /** The CLI session for this project, so the next flow can resume it. */
  sessionId?: string;
  /** The materialized workspace, which is also the CLI's working directory. */
  workspace?: string;
  /**
   * Where this flow may run commands, once a `run_experiment` card for a plan
   * has been allowed. Absent means no shell: `approve_tool` declines every
   * command, and nobody is asked (shellPolicy.ts).
   */
  runDirectory?: string;
}

let active: ActiveFlow | null = null;
/** The project's CLI session, kept between flows. */
const sessions = new Map<string, string>();
/** What an unattended run wanted and could not ask for. */
let queued: ApprovalRequest[] = [];

export function setResearchProblem(text: string | null): void {
  problem = text;
  notify(true);
}

async function getStore(): Promise<ResearchStateStore> {
  if (store) {
    return store;
  }
  if (!storeOpening) {
    storeOpening = openResearchStore().then((opened) => {
      store = opened;
      storeOpening = null;
      return opened;
    });
    storeOpening.catch(() => {
      storeOpening = null;
    });
  }
  return storeOpening;
}

function currentProjectId(): string | null {
  const stored = stringPref("agent.research.projectId", "");
  if (stored && projects.some((project) => project.id === stored)) {
    return stored;
  }
  return projects[0]?.id ?? null;
}

/** Reads the projects, the chosen project's watch profile and its digest. */
export async function loadResearchState(): Promise<void> {
  try {
    const opened = await getStore();
    projects = await opened.listProjects();
    const projectId = currentProjectId();
    if (projectId) {
      watch = await opened.getWatchProfile(projectId);
      const built = await buildDigest(opened, projectId);
      digest = built.digest;
      runs = built.runs;
      // All papers is the one view that is not about the chosen project: it
      // is the folder tree over every project, so every project's rows are
      // read. The others are small next to the one being worked on, and the
      // alternative -- reading them when a folder is opened -- would mean the
      // counts on a closed folder were guesses.
      corpus = built.corpus;
      venueSweeps = await opened.getVenueSweeps(projectId);
      for (const project of projects) {
        if (project.id === projectId) {
          continue;
        }
        corpus = corpus.concat((await buildDigest(opened, project.id)).corpus);
        venueSweeps = venueSweeps.concat(await opened.getVenueSweeps(project.id));
      }
    } else {
      watch = null;
      digest = [];
      corpus = [];
      venueSweeps = [];
      runs = [];
    }
    problem = null;
  } catch (error) {
    problem = `The research state could not be opened: ${errorMessage(error)}`;
  }
  notify(true);
}

/**
 * What the window draws about scored papers: each watching flow's newest run,
 * the record of those runs, and the whole corpus.
 *
 * Every flow's rows, not just the one on screen: the window switches flows
 * without going back to the database, and three runs of a few dozen rows is
 * nothing to hold. `newestRunPerFlow` decides which rows; the window picks its
 * own.
 *
 * The corpus comes out of the same read. `getCandidates` already returns every
 * row -- the newest run is chosen from them in memory -- so the view that shows
 * all of them costs one pass over a list that was fetched anyway, and it is the
 * only place a row written before Paperly recorded flows can be seen.
 */
async function buildDigest(
  opened: ResearchStateStore,
  projectId: string,
): Promise<{ digest: DigestEntry[]; corpus: CorpusEntry[]; runs: ScoringRun[] }> {
  const recorded = await opened.getScoringRuns(projectId);
  const candidates = await opened.getCandidates(projectId);
  if (!candidates.length) {
    return { digest: [], corpus: [], runs: newestPerFlow(recorded) };
  }
  const papers = new Map(
    (await reconcileLibraryLinks(opened, projectId, await opened.getPapers(projectId))).map(
      (paper) => [paper.id, paper],
    ),
  );
  const dropped = new Set(await opened.getNegativeIds(projectId));
  const kept = new Set(await opened.getPositiveIds(projectId));
  const entry = (candidate: DigestEntry["candidate"]): DigestEntry | null => {
    const paper = papers.get(candidate.paperId);
    if (!paper) {
      return null;
    }
    return { candidate, paper, kept: verdictFor(paper.sourceId, kept, dropped) };
  };
  const digestRows = newestRunPerFlow(candidates, recorded)
    .sort((a, b) => b.score - a.score)
    .flatMap((candidate) => {
      const built = entry(candidate);
      return built ? [built] : [];
    });
  const corpusRows = latestPerPaper(candidates).flatMap((row) => {
    const built = entry(row.candidate);
    return built ? [{ ...built, times: row.times }] : [];
  });
  return { digest: digestRows, corpus: corpusRows, runs: newestPerFlow(recorded) };
}

/**
 * Papers the project's collection no longer holds, forgotten.
 *
 * On every read of the state, and on every change the library reports while
 * the window is open (`watchLibrary`). Not on one or the other: the removing
 * happens in the main window, often while this surface is closed and often
 * while Paperly is not running at all, so a listener alone would miss it and a
 * read alone would leave a stale marker on screen for as long as the window
 * stayed open. The read costs one cache lookup per filed paper.
 *
 * Skipped while Paperly is itself writing to the library, because a filing run
 * passes through states -- item saved, not yet in the collection, flag not yet
 * written -- that are not the user removing anything.
 *
 * The writes go to Paperly's own state file; the library is only read. A
 * failure to write is logged and the screen still shows the truth: the next
 * read does the correction again.
 */
async function reconcileLibraryLinks(
  opened: ResearchStateStore,
  projectId: string,
  papers: PaperRecord[],
): Promise<PaperRecord[]> {
  if (libraryWrites > 0) {
    return papers;
  }
  const projectName = projects.find((entry) => entry.id === projectId)?.name || "";
  const verdicts = await filedItemVerdicts(filedPapers(papers), projectName).catch((error) => {
    Zotero.logError(error as Error);
    return null;
  });
  if (!verdicts) {
    return papers;
  }
  const result = reconcileLinks(papers, verdicts);
  for (const paperId of result.clear) {
    await opened.clearLibraryLink(paperId).catch((error) => {
      Zotero.logError(error as Error);
    });
  }
  for (const { id, itemKey } of result.relink) {
    await opened.markAddedToLibrary(id, itemKey).catch((error) => {
      Zotero.logError(error as Error);
    });
  }
  return result.papers;
}

/* ------------------------------------------------ watching the library */

let libraryObserver: string | null = null;
let libraryRecheck: (() => void) | null = null;

/**
 * Re-read the state when the user changes their library, while the window is
 * open.
 *
 * Removing a paper from the project's collection happens in the *other*
 * window, and the studio has no reason to look again on its own: without this
 * the marker it drew minutes ago stays right until the window is reopened,
 * which is exactly the complaint this came from.
 *
 * `collection-item` is the event that matters -- a paper dragged out of
 * `Research Studio / <project>` is a collection membership change, not an item
 * change -- and `item` covers the Bin and a real delete. Coalesced, because
 * emptying the Bin fires once per item and the answer is the same for all of
 * them, and ignored entirely while Paperly is the one writing.
 */
export function watchLibrary(): void {
  if (libraryObserver) {
    return;
  }
  try {
    libraryObserver = Zotero.Notifier.registerObserver(
      {
        notify: (event: string, type: string) => {
          if (type !== "item" && type !== "collection-item") {
            return;
          }
          if (!["add", "remove", "delete", "trash", "modify"].includes(event)) {
            return;
          }
          if (libraryWrites > 0) {
            return;
          }
          libraryRecheck?.();
          libraryRecheck = later(() => {
            libraryRecheck = null;
            void loadResearchState();
          }, 600);
        },
      },
      ["item", "collection-item"],
      "paperly-research-library",
    ) as string;
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

/** Stops watching. Called when the studio window closes. */
export function unwatchLibrary(): void {
  libraryRecheck?.();
  libraryRecheck = null;
  if (!libraryObserver) {
    return;
  }
  try {
    Zotero.Notifier.unregisterObserver(libraryObserver);
  } catch (error) {
    Zotero.logError(error as Error);
  }
  libraryObserver = null;
}

/** The last run of each scoring flow: what the window says "ran at" about. */
function newestPerFlow(recorded: ScoringRun[]): ScoringRun[] {
  const newest = new Map<string, ScoringRun>();
  for (const run of recorded) {
    const seen = newest.get(run.flow);
    if (!seen || run.runAt > seen.runAt) {
      newest.set(run.flow, run);
    }
  }
  return [...newest.values()];
}

/* ------------------------------------------------------------ cli status */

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

/* -------------------------------------------------------------- projects */

export async function createResearchProject(name: string, question: string): Promise<void> {
  try {
    const opened = await getStore();
    const project = await opened.createProject({
      name,
      question,
      budget: getResearchSettings().budget,
    });
    setPref("agent.research.projectId", project.id);
    await loadResearchState();
  } catch (error) {
    setResearchProblem(`The project could not be created: ${errorMessage(error)}`);
  }
}

export function selectResearchProject(projectId: string): void {
  setPref("agent.research.projectId", projectId);
  void loadResearchState();
}

/* ------------------------------------------------------------- approvals */

function approvalCard(request: {
  turnId: string;
  projectId: string;
  kind: ApprovalKind;
  title: string;
  detail: string;
  payload: Record<string, unknown>;
}): ApprovalRequest {
  return {
    id: randomHex(8),
    projectId: request.projectId,
    turnId: request.turnId,
    kind: request.kind,
    title: request.title,
    detail: request.detail,
    payload: request.payload,
    status: "pending",
    askedAt: Date.now(),
  };
}

/** A card nobody can answer in this run: parked for the window to ask later. */
function queueApproval(request: {
  turnId: string;
  projectId: string;
  kind: ApprovalKind;
  title: string;
  detail: string;
  payload: Record<string, unknown>;
}): { answer: "queued" } {
  const card = approvalCard(request);
  card.status = "queued";
  card.turnId = null;
  queued = [...queued, card];
  notify(true);
  return { answer: "queued" };
}

/**
 * The gate, from the MCP tool's side. Resolves only once the user has answered
 * in the window -- or after APPROVAL_TIMEOUT_MS, which counts as no answer.
 */
async function requestApproval(request: {
  turnId: string;
  projectId: string;
  kind: ApprovalKind;
  title: string;
  detail: string;
  payload: Record<string, unknown>;
  gatesCommand?: boolean;
}): Promise<{ answer: ApprovalRequest["status"] | "no_turn"; payload?: Record<string, unknown> }> {
  const flow = active;
  // Where this goes is decided in gateRoute.ts, which has a test per case: a
  // run with nobody watching -- the flow has ended, or the scheduler started it
  // while the user was away -- gets its request kept for the next visit and an
  // answer that tells it not to act.
  const route = gateRoute(
    flow
      ? {
          turnId: flow.run.id,
          stopRequested: flow.stopRequested,
          unattended: flow.unattended,
        }
      : null,
    request.turnId,
  );
  if (route === "queue") {
    return Promise.resolve(queueApproval(request));
  }
  if (route === "no_turn" || !flow) {
    return Promise.resolve({ answer: "no_turn" });
  }
  const card = approvalCard(request);
  flow.run.approvals = [...flow.run.approvals, card];
  notify(true);
  const result = await new Promise<{
    answer: ApprovalRequest["status"] | "no_turn";
    payload?: Record<string, unknown>;
  }>((resolve) => {
    const settle = (answer: ApprovalRequest["status"] | "no_turn") => {
      cancel();
      flow.approvals.delete(card.id);
      card.status = answer === "no_turn" ? "expired" : answer;
      notify(true);
      resolve({ answer, payload: card.answer });
    };
    const cancel = later(() => settle("expired"), APPROVAL_TIMEOUT_MS);
    flow.approvals.set(card.id, settle);
  });

  // Allowing a *plan* is what gives the flow a shell. One click, once per
  // flow: every command after it is still asked about one at a time
  // (researchStateTools.ts, approveTool), and the directory goes back to the
  // Coordinator in the answer so it can tell the runner where to work.
  if (result.answer === "allowed" && request.kind === "run_experiment" && !request.gatesCommand) {
    const directory = await openRunDirectory(flow);
    if (!directory) {
      return {
        answer: result.answer,
        payload: {
          ...request.payload,
          ...(result.payload ?? {}),
          run_directory_error:
            "Paperly could not open a run directory, so nothing can be run in this flow. Report the commands instead.",
        },
      };
    }
    return {
      answer: result.answer,
      payload: { ...request.payload, ...(result.payload ?? {}), run_directory: directory },
    };
  }
  // A file is the one approved action Paperly carries out itself. No agent in
  // this tree has a file tool, and the shell cannot leave the run directory,
  // so `write_file` would be a card with no effect unless the service writes
  // it -- and doing it here means the bytes that land are the bytes the user
  // read on the card.
  if (result.answer === "allowed" && request.kind === "write_file") {
    const written = await writeApprovedFile(flow, { ...request.payload, ...(result.payload ?? {}) });
    return {
      answer: result.answer,
      payload: { ...request.payload, ...(result.payload ?? {}), ...written },
    };
  }
  // Adding a paper is the other thing Paperly has to carry out itself: no tool
  // in the tree can put an item in the library, so before this branch existed
  // an allowed card changed nothing and the paper stayed unread for ever.
  if (result.answer === "allowed" && request.kind === "add_to_library") {
    const added = await addApprovedPapers(flow, request.projectId, {
      ...request.payload,
      ...(result.payload ?? {}),
    });
    return {
      answer: result.answer,
      payload: { ...request.payload, ...(result.payload ?? {}), ...added },
    };
  }
  return result;
}

/**
 * Writes one approved file into the project's output folder, and answers with
 * either where it went or why it did not. The Coordinator reports that path to
 * the user, so it has to be the real one.
 */
async function writeApprovedFile(
  flow: ActiveFlow,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!flow.workspace) {
    return { write_file_error: "This flow has no workspace, so nothing was written." };
  }
  const plan = approvedFilePlan(payload);
  if ("error" in plan) {
    return { write_file_error: plan.error };
  }
  const path = PathUtils.join(flow.workspace, ...plan.parts);
  const directory = PathUtils.parent(path) ?? flow.workspace;
  try {
    await IOUtils.makeDirectory(directory, { createAncestors: true, ignoreExisting: true });
    await IOUtils.writeUTF8(path, plan.contents, { tmpPath: `${path}.tmp` });
  } catch (error) {
    Zotero.logError(error as Error);
    return { write_file_error: `Paperly could not write the file: ${errorMessage(error)}` };
  }
  flow.run.notices = [...flow.run.notices, `Saved ${plan.parts.join("/")} in ${flow.workspace}`];
  notify(true);
  return { written_to: path };
}

/* ------------------------------------------------- adding to the library */

/**
 * Carries out an allowed `add_to_library` card, and answers with the item keys.
 *
 * Before this existed the card was a click into the void: the service acted
 * only on `run_experiment` and `write_file`, and no tool in the tree can create
 * an item -- so a paper the user said yes to stayed outside the library, was
 * never read, and never became a keynote `/ideate` could think with.
 *
 * It goes through the **same** filing path as the All papers button
 * (`library.ts`): one collection per project, the tags, the provenance note,
 * the duplicate check, and the identifier lookup that brings the PDF. Two
 * routes in, one thing done, so a paper added by a gate and a paper added by
 * the user are the same item on the shelf.
 *
 * The answer matters as much as the adding: `reader` is given an item key, and
 * until this call there was no way for the state to produce one.
 */
async function addApprovedPapers(
  flow: ActiveFlow,
  projectId: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const paperIds = paperIdsFrom(payload);
  if (!paperIds.length) {
    return { add_to_library_error: summarize([]) };
  }
  const project = projects.find((entry) => entry.id === projectId);
  let state: ResearchStateStore;
  try {
    state = await getStore();
  } catch (error) {
    return { add_to_library_error: `Paperly could not open the research state: ${errorMessage(error)}` };
  }

  // Paperly is about to write to the library, so the reconciler stands down
  // until this is over: half-filed items are not the user taking papers away.
  libraryWrites += 1;
  try {
    return await fileApprovedPapers(flow, projectId, project, state, paperIds);
  } finally {
    libraryWrites -= 1;
    await loadResearchState();
  }
}

async function fileApprovedPapers(
  flow: ActiveFlow,
  projectId: string,
  project: ProjectRecord | undefined,
  state: ResearchStateStore,
  paperIds: string[],
): Promise<Record<string, unknown>> {
  // The corpus row is where the tags and the provenance note come from: which
  // flow found this paper, when, and what it was scored on.
  const byPaper = new Map(corpus.map((entry) => [entry.paper.id, entry]));
  const wanted: KeptPaper[] = [];
  const outcomes: AddOutcome[] = [];
  for (const paperId of paperIds) {
    const paper = await state.getPaper(paperId).catch(() => null);
    if (!paper || paper.projectId !== projectId) {
      outcomes.push({
        paperId,
        title: paperId,
        itemKey: "",
        how: "failed",
        hasFile: false,
        hasPdf: false,
        problem: "no paper with that id in this project",
      });
      continue;
    }
    let filed = paper;
    if (paper.addedToLibrary && paper.itemKey) {
      // Whether it has a file is read off the item, not assumed. "Already
      // added" and "already readable" are different answers, and `reader` is
      // told not to write a keynote for a paper with no pages.
      const existing = await liveItem(paper.itemKey);
      if (existing) {
        // A paper filed by an earlier run, before Paperly tried this hard for
        // a file, is the likeliest one to be unreadable -- and a card naming
        // it again is a flow saying it wants to read it now.
        await ensureItemFile(existing, paper).catch((error) => {
          Zotero.logError(error as Error);
        });
        outcomes.push({
          paperId,
          title: paper.title,
          itemKey: paper.itemKey,
          how: "already",
          hasFile: hasReadableFile(existing),
          hasPdf: hasFullTextFile(existing),
          problem: "",
        });
        continue;
      }
      // The item is gone from the library, so the record of it is wrong.
      // Reporting "already added" here would hand the flow a key that
      // resolves to nothing; forgetting the link and filing the paper again is
      // what the card the user approved says will happen.
      await state.clearLibraryLink(paperId).catch((error) => {
        Zotero.logError(error as Error);
      });
      filed = { ...paper, addedToLibrary: 0, itemKey: "" };
    }
    const entry = byPaper.get(paperId);
    if (!entry) {
      outcomes.push({
        paperId,
        title: paper.title,
        itemKey: "",
        how: "failed",
        hasFile: false,
        hasPdf: false,
        problem: "this paper has no scoring run, so there is nothing to file it under",
      });
      continue;
    }
    wanted.push({ paper: filed, candidate: entry.candidate });
  }

  if (wanted.length) {
    try {
      const flowNames = Object.fromEntries(FLOW_IDS.map((id) => [id, FLOW_LABELS[id]]));
      const result = await fileKeptPapers(project?.name || "Untitled project", wanted, flowNames);
      for (const filed of result.filed) {
        await state.markAddedToLibrary(filed.paperId, filed.itemKey).catch((error) => {
          Zotero.logError(error as Error);
        });
        outcomes.push({
          paperId: filed.paperId,
          title: filed.title,
          itemKey: filed.itemKey,
          how: filed.how,
          hasFile: filed.hasFile,
          hasPdf: filed.hasPdf,
          problem: "",
        });
      }
      for (const failure of result.failures) {
        outcomes.push({
          paperId: failure.paperId,
          title: failure.title,
          itemKey: "",
          how: "failed",
          hasFile: false,
          hasPdf: false,
          problem: failure.message,
        });
      }
      if (result.filed.length) {
        flow.run.notices = [
          ...flow.run.notices,
          `Filed in ${result.collectionPath}.`,
        ];
      }
    } catch (error) {
      return { add_to_library_error: `Paperly could not file those papers: ${errorMessage(error)}` };
    }
  }

  const report = summarize(outcomes);
  flow.run.notices = [...flow.run.notices, report];
  notify(true);
  return {
    added: outcomes.map((row) => ({
      paper_id: row.paperId,
      item_key: row.itemKey,
      title: row.title,
      how: row.how,
      has_file: row.hasFile,
      has_pdf: row.hasPdf,
      ...(row.problem ? { problem: row.problem } : {}),
    })),
    report,
  };
}

/**
 * Makes this flow's run directory and remembers it, which is what turns the
 * shell on for the rest of the flow. One directory per flow, inside the
 * project's own workspace, so the CLI's confinement to its working directory
 * covers it too.
 */
async function openRunDirectory(flow: ActiveFlow): Promise<string | null> {
  if (flow.runDirectory) {
    return flow.runDirectory;
  }
  const folder = runFolderName(flow.run.id);
  if (!flow.workspace || !folder) {
    return null;
  }
  const directory = PathUtils.join(flow.workspace, RUNS_FOLDER, folder);
  try {
    await IOUtils.makeDirectory(directory, { createAncestors: true, ignoreExisting: true });
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
  flow.runDirectory = directory;
  flow.run.notices = [
    ...flow.run.notices,
    `An experiment was approved. Commands run in ${directory}, and each one is asked about separately.`,
  ];
  notify(true);
  return directory;
}

/**
 * Paperly's answer about one command, for `approve_tool`. The flow has to be
 * the one asking, and it has to have a run directory already -- the plan's own
 * approval is what creates that.
 */
function reviewFlowCommand(
  turnId: string,
  command: string,
): { verdict: "ask" | "refuse"; reason: string; runDirectory: string | null } {
  const flow = active;
  if (!flow || flow.run.id !== turnId || flow.stopRequested || !flow.runDirectory) {
    return { verdict: "refuse", reason: "This flow may not run commands.", runDirectory: null };
  }
  const review = reviewShellCommand({ command, runDirectory: flow.runDirectory });
  return { ...review, runDirectory: flow.runDirectory };
}

/**
 * Which flow this run is, and the one stamp everything it scores carries.
 *
 * Paperly's answer rather than the model's, for both halves. The flow decides
 * which tab a row appears under; the stamp decides which rows belong to the
 * same run, and taking it once here is what keeps a scout that writes its
 * scores in two calls from writing two runs -- where the second one would hide
 * the first.
 */
function runOf(turnId: string): { flow: string; runAt: number } | null {
  const flow = active;
  return flow && flow.run.id === turnId
    ? { flow: flow.run.flow, runAt: flow.run.startedAt }
    : null;
}

/** Where this flow's commands run, for `log_experiment`'s trace path. */
function flowRunDirectory(turnId: string): string | null {
  const flow = active;
  return flow && flow.run.id === turnId ? (flow.runDirectory ?? null) : null;
}

/**
 * Writes one file into the flow's run directory, for `write_run_file`. The
 * shell cannot create a file -- no file tools, one line per command -- so this
 * is how a script gets there, and it is why the shell itself never needs to be
 * allowed to write.
 */
async function writeRunFile(
  turnId: string,
  name: string,
  contents: string,
): Promise<{ path: string } | { error: string }> {
  const flow = active;
  if (!flow || flow.run.id !== turnId || flow.stopRequested || !flow.runDirectory) {
    return {
      error:
        "There is no run directory in this flow, so there is nowhere to write. Put the plan through " +
        "request_approval with kind run_experiment first.",
    };
  }
  const safe = safeRunFileName(name);
  if (!safe) {
    return {
      error:
        `Paperly cannot use "${name}" as a file name here. Give a plain name with an extension, such as ` +
        "train.py -- no directories, and nothing starting with a dot.",
    };
  }
  const path = PathUtils.join(flow.runDirectory, safe);
  try {
    await IOUtils.writeUTF8(path, contents, { tmpPath: `${path}.tmp` });
  } catch (error) {
    Zotero.logError(error as Error);
    return { error: `Paperly could not write ${safe}: ${errorMessage(error)}` };
  }
  return { path };
}

export function answerResearchApproval(
  approvalId: string,
  allow: boolean,
  payload?: Record<string, unknown>,
): void {
  const flow = active;
  const settle = flow?.approvals.get(approvalId);
  if (settle) {
    const card = flow!.run.approvals.find((approval) => approval.id === approvalId);
    if (card && payload) {
      card.answer = payload;
    }
    settle(allow ? "allowed" : "denied");
    return;
  }
  // A queued card: there is no tool call to answer, so the answer is recorded
  // and the user is not asked again.
  const card = queued.find((approval) => approval.id === approvalId);
  if (!card) {
    return;
  }
  card.status = allow ? "allowed" : "denied";
  queued = queued.filter((approval) => approval.id !== approvalId);
  if (store && allow) {
    void store
      .recordDecision(card.projectId, card.kind, card.payload, "user")
      .catch((error) => Zotero.logError(error as Error));
  }
  notify(true);
}

/* ------------------------------------------------------------- the flows */

function emptyRun(projectId: string, flow: FlowId, argument: string): FlowRun {
  return {
    id: randomHex(16),
    projectId,
    flow,
    argument,
    status: "running",
    startedAt: Date.now(),
    text: "",
    stages: [],
    tools: [],
    approvals: [],
    notices: [],
  };
}

function stageOf(run: FlowRun, id: string): StageRun | undefined {
  return run.stages.find((stage) => stage.id === id);
}

function applyEvent(flow: ActiveFlow, event: CoordinatorEvent): void {
  const run = flow.run;
  flow.lastEventAt = Date.now();
  switch (event.type) {
    case "session":
      run.sessionId = event.sessionId;
      flow.sessionId = event.sessionId;
      sessions.set(run.projectId, event.sessionId);
      break;
    case "text":
      run.text += event.newBlock && run.text ? `\n\n${event.delta}` : event.delta;
      break;
    case "thinking":
      // The Coordinator's reasoning is not what the studio is for; the stages
      // and the state it writes are.
      break;
    case "tool_started": {
      const existing = run.tools.find((tool) => tool.id === event.id);
      if (existing) {
        existing.input = event.input ?? existing.input;
      } else {
        run.tools = [
          ...run.tools,
          { id: event.id, name: event.name, input: event.input, status: "running" },
        ];
      }
      break;
    }
    case "tool_done": {
      const tool = run.tools.find((entry) => entry.id === event.id);
      if (tool) {
        tool.status = event.ok ? "ok" : "error";
        tool.output = event.output;
      }
      break;
    }
    case "stage_started":
      if (!stageOf(run, event.id)) {
        run.stages = [
          ...run.stages,
          {
            id: event.id,
            toolUseId: event.toolUseId,
            agent: event.agent,
            description: event.description,
            status: "running",
            startedAt: Date.now(),
          },
        ];
      }
      break;
    case "stage_status": {
      const stage = stageOf(run, event.id);
      if (stage) {
        stage.status = event.status;
        if (event.status !== "running") {
          stage.endedAt = event.endedAt ?? Date.now();
        }
      }
      break;
    }
    case "stage_done": {
      const stage = stageOf(run, event.id);
      if (stage) {
        stage.status = event.status;
        stage.endedAt = stage.endedAt ?? Date.now();
        stage.summary = event.summary ?? stage.summary;
        stage.tokens = event.tokens ?? stage.tokens;
        stage.toolCalls = event.toolCalls ?? stage.toolCalls;
      }
      break;
    }
    case "stage_note":
    case "stage_tool":
      // Kept out of the snapshot on purpose: a subagent's own narration is
      // several times the volume of the stage summary and says less.
      break;
    case "retry":
      run.notices = [...run.notices, `Retrying (attempt ${event.attempt}).`];
      break;
    case "rate_limit": {
      const notice = rateLimitNotice(event);
      if (notice) {
        run.notices = [...run.notices, notice];
      }
      break;
    }
    case "error":
      run.error = { kind: event.kind, message: event.message };
      break;
    case "done":
      // Not the flow's last word: a backgrounded subagent finishing wakes the
      // session for another turn, and each turn prints its own `result`.
      flow.totals = mergeRunTotals(flow.totals, event);
      run.tokens = { input: flow.totals.input, output: flow.totals.output };
      run.costUsd = flow.totals.costUsd;
      if (!event.ok && !run.error) {
        run.error = { kind: event.errorKind || "api", message: event.message || "The flow stopped with an error." };
      }
      break;
    default:
      break;
  }
  notify();
}

/** Declines every card still waiting when a flow ends, rather than hanging. */
function closeApprovals(flow: ActiveFlow): void {
  for (const settle of [...flow.approvals.values()]) {
    settle("no_turn");
  }
  flow.approvals.clear();
}

export function isFlowRunning(): boolean {
  return Boolean(active && active.run.status === "running");
}

export async function runResearchFlow(
  flow: FlowId,
  argument = "",
  options: { unattended?: boolean } = {},
): Promise<void> {
  if (!FLOW_IDS.includes(flow) || isFlowRunning()) {
    return;
  }
  const projectId = currentProjectId();
  if (!projectId) {
    setResearchProblem("Make a project first: a flow is always about one question.");
    return;
  }
  const status = await getCliStatus("claude");
  if (!status.path) {
    setResearchProblem(`${ENGINE_LABELS.claude} is not installed on this computer.`);
    return;
  }
  const paperlyUrl = endpointURL();
  const urls = researchEndpointURLs();
  if (!paperlyUrl || !urls) {
    setResearchProblem(
      "Paperly's local server is off, so the coordinator has no tools. Turn it on in Settings → Advanced.",
    );
    return;
  }

  const run = emptyRun(projectId, flow, argument);
  const current: ActiveFlow = {
    run,
    process: null,
    stopRequested: false,
    approvals: new Map(),
    unattended: options.unattended === true,
    lastEventAt: Date.now(),
    totals: NO_TOTALS,
  };
  active = current;
  problem = null;
  notify(true);
  await markScoringRun(run, "running");

  try {
    // `force`: the flow can now write inside its own workspace, so the
    // Coordinator's instructions are laid down fresh at every start rather
    // than trusted because a stamp matched. A command that edited CLAUDE.md or
    // an agent file does not survive into the next flow.
    const workspace = await materializeWorkspace(projectId, { force: true });
    current.workspace = workspace.path;
    const resume = sessions.get(projectId);
    current.process = await startFlow({
      cliPath: status.path,
      workspace: workspace.path,
      projectId,
      command: flowCommand(flow, argument),
      turnId: run.id,
      ...(resume ? { sessionId: resume } : { newSessionId: newUuid() }),
      mcp: {
        paperlyUrl,
        paperlyToken: stringPref("agent.token", ""),
        stateUrl: urls.state,
        scholarUrl: urls.scholar,
        researchToken: researchToken(),
      },
      onEvent: (event) => applyEvent(current, event),
    });

    const stall = later(() => {
      if (active === current && Date.now() - current.lastEventAt > STALL_MS) {
        run.notices = [
          ...run.notices,
          "Nothing has happened for a few minutes. Stop the flow if it looks stuck.",
        ];
        notify(true);
      }
    }, STALL_MS);

    const outcome = await current.process.outcome;
    stall();
    run.endedAt = Date.now();
    run.status = outcome.stopped
      ? "stopped"
      : run.error || outcome.aborted || (!outcome.finished && outcome.exitCode !== 0)
        ? "error"
        : "done";
    if (run.status === "error" && !run.error) {
      run.error = {
        kind: "cli",
        message:
          outcome.stderr.slice(0, 500) ||
          `Claude Code stopped without finishing (exit ${String(outcome.exitCode)}).`,
      };
    }
    // A session that was lost is not worth resuming into the next flow.
    if (run.error?.kind === "session_lost") {
      sessions.delete(projectId);
    }
  } catch (error) {
    run.status = "error";
    run.endedAt = Date.now();
    run.error = { kind: "cli", message: errorMessage(error) };
  } finally {
    closeApprovals(current);
    await markScoringRun(run, run.status);
    notify(true);
    // What the flow wrote is what the window should now show.
    await loadResearchState();
  }
}

/**
 * Records that a scoring flow ran, before it has scored anything and again
 * when it ends.
 *
 * Without this a run that found nothing -- or whose rows the noise gate all
 * dropped -- left nothing behind at all, and the window went on drawing the
 * run before it. The user saw yesterday's digest under today's date while the
 * Coordinator's own report said "no papers today", and had no way to tell
 * which of the two was lying.
 *
 * It must never take a flow down: a state that cannot be written is already
 * reported by everything else the flow does, and losing the run because the
 * bookkeeping failed would be the worse trade.
 */
async function markScoringRun(run: FlowRun, status: FlowRun["status"]): Promise<void> {
  if (!SCORING_FLOWS.includes(run.flow)) {
    return;
  }
  try {
    const opened = await getStore();
    if (status === "running") {
      await opened.startScoringRun(run.projectId, run.flow, run.startedAt);
    } else {
      await opened.endScoringRun(run.projectId, run.flow, run.startedAt, status, Date.now());
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

export function stopResearchFlow(): void {
  const flow = active;
  if (!flow || flow.run.status !== "running") {
    return;
  }
  flow.stopRequested = true;
  closeApprovals(flow);
  flow.process?.stop();
  notify(true);
}

/* --------------------------------------------------------------- digest */

/**
 * The project a paper belongs to -- its own, not the one on screen.
 *
 * All papers draws every project's rows now, so a verdict pressed there is as
 * likely to be about another project as about the chosen one, and writing it
 * against `currentProjectId()` would record it in the wrong project: the row
 * would keep its old verdict and a project the user was not looking at would
 * gain one. A paper id is the state's primary key and names exactly one
 * project, so the row itself is the answer. The chosen project is the
 * fallback, for a paper the window has not read.
 */
function projectOf(paperId: string): string | null {
  const row =
    corpus.find((entry) => entry.paper.id === paperId) ??
    digest.find((entry) => entry.paper.id === paperId);
  return row?.candidate.projectId || currentProjectId();
}

/**
 * Keep or drop, from the digest. A drop is written straight into the state --
 * it is the state's own data and reaches nothing outside it -- and becomes a
 * negative example for the next recommendation. A keep is also recorded, but
 * adding the paper to the user's library is a separate, approved step.
 */
export async function recordDigestFeedback(paperId: string, kept: boolean): Promise<void> {
  const projectId = projectOf(paperId);
  if (!projectId) {
    return;
  }
  try {
    const opened = await getStore();
    await opened.recordFeedback(projectId, paperId, kept);
    digest = applyVerdict(digest, paperId, kept);
    corpus = applyVerdict(corpus, paperId, kept);
    notify(true);
  } catch (error) {
    setResearchProblem(`That could not be saved: ${errorMessage(error)}`);
  }
}

/* --------------------------------------------------------------- library */

/**
 * Adds the papers the user kept to their own Paperly library.
 *
 * The only write this surface makes outside its own state file, and the user's
 * own click starts it -- no flow, no subagent and no tool can reach it. What
 * Paperly then does is in library.ts, and it is additive throughout: a
 * collection, two tags and one note. Nothing is removed, now or when the user
 * later says "not for me".
 *
 * Two ways in, one path. Without `paperIds` it files every kept paper of that
 * project that is not in the collection, which is the button on the project's
 * folder. With `paperIds` it files exactly those, which is the button on a row
 * -- the user named the paper, so the verdict filter does not apply to it, and
 * an undecided paper filed this way is recorded as kept, because the item it
 * becomes carries the `Paperly: kept` tag and a note headed *Why Research
 * Studio kept this*, and those have to be true. The card says so before
 * anything is written.
 *
 * **The project is named by the caller, not read off the screen.** All papers
 * shows every project at once, and each one files into its own collection; a
 * row in one folder must not be written into the collection of whichever
 * project the header happens to have selected.
 *
 * `addedToLibrary` is what stops the second click adding a second copy, and it
 * is written per paper as each one lands, so a batch that fails half way
 * through does not re-file the half that worked.
 */
export async function fileKeptToLibrary(request: {
  projectId: string;
  paperIds?: string[];
}): Promise<void> {
  const { projectId, paperIds } = request;
  const project = projects.find((entry) => entry.id === projectId);
  // One filing at a time. Both buttons are disabled while one runs, but the
  // check lives here too: the guard that matters is the one next to the write.
  if (!projectId || !project || filing.busy) {
    return;
  }
  // Only this project's rows, whichever button was pressed: `paperIds` comes
  // from a folder the user opened, but the filter is what makes it true.
  const mine = corpus.filter((entry) => entry.candidate.projectId === projectId);
  const waiting = paperIds ? entriesToFile(mine, paperIds) : papersToFile(mine);
  if (!waiting.length) {
    return;
  }
  // Only the one-row button names a single paper, and only then does a row
  // have something to show about itself.
  const row = paperIds && waiting.length === 1 ? waiting[0].paper.id : null;
  filing = { busy: true, paperId: row, report: null };
  libraryWrites += 1;
  notify(true);
  try {
    const opened = await getStore();
    const flowNames = Object.fromEntries(FLOW_IDS.map((id) => [id, FLOW_LABELS[id]]));
    const result = await fileKeptPapers(
      project.name,
      waiting.map((entry) => ({ paper: entry.paper, candidate: entry.candidate })),
      flowNames,
    );
    for (const paper of result.filed) {
      // The item key is what `reader` is handed later, so it is stored with
      // the flag rather than only reported here.
      await opened.markAddedToLibrary(paper.paperId, paper.itemKey);
    }
    // Written after the filing, not before: a paper that could not be filed
    // has not been kept by this click either, and the verdict would be a
    // record of something that did not happen.
    for (const entry of waiting) {
      if (result.filed.some((paper) => paper.paperId === entry.paper.id) && marksKept(entry)) {
        await opened.recordFeedback(projectId, entry.paper.id, true);
      }
    }
    if (result.filed.length) {
      await opened.recordDecision(
        projectId,
        "add_to_library",
        {
          collection: result.collectionPath,
          papers: result.filed.map((paper) => ({ id: paper.paperId, item: paper.itemKey })),
        },
        "user",
      );
    }
    filing = {
      busy: false,
      paperId: null,
      report: {
        collectionPath: result.collectionPath,
        created: result.filed.filter((paper) => paper.created).length,
        existing: result.filed.filter((paper) => !paper.created).length,
        failures: result.failures.map((failure) => `${failure.title}: ${failure.message}`),
      },
    };
  } catch (error) {
    filing = { busy: false, paperId: null, report: null };
    setResearchProblem(`Those papers could not be added to the library: ${errorMessage(error)}`);
  } finally {
    libraryWrites -= 1;
  }
  await loadResearchState();
}

/** Clears the "filed N papers" line once the user has read it. */
export function dismissFilingReport(): void {
  filing = { busy: false, paperId: null, report: null };
  notify(true);
}

/**
 * The flow names the note in a filed item is written with. English, like
 * everything Paperly writes into a library item: a note is a document the user
 * keeps, and it should not change language with a preference.
 */
const FLOW_LABELS: Record<FlowId, string> = {
  "new-project": "new project",
  "daily-digest": "daily digest",
  "weekly-citations": "weekly citations",
  "conference-sweep": "conference sweep",
  read: "read",
  "related-work": "related work",
  ideate: "ideate",
  experiment: "experiment",
  draft: "draft",
};

/**
 * Takes a verdict back.
 *
 * The digest's two buttons used to be a one-way door: once a paper said "Kept"
 * or "Dropped" there was no way to say anything else about it, and a keep the
 * user thought better of stayed a positive example for ever.
 *
 * Undoing a keep does not touch the library. If the paper was already filed it
 * stays filed -- Paperly does not delete the user's items, and an undo of a
 * click in this window is not a request to throw away something they now own.
 * The card says so.
 */
export async function clearDigestFeedback(paperId: string): Promise<void> {
  const projectId = projectOf(paperId);
  if (!projectId) {
    return;
  }
  try {
    const opened = await getStore();
    await opened.clearFeedback(projectId, paperId);
    digest = applyVerdict(digest, paperId, null);
    corpus = applyVerdict(corpus, paperId, null);
    notify(true);
  } catch (error) {
    setResearchProblem(`That could not be undone: ${errorMessage(error)}`);
  }
}

/* -------------------------------------------------------------- snapshot */

export function getResearchSnapshot(): ResearchSnapshot {
  return {
    ready: Boolean(store),
    projects,
    projectId: currentProjectId(),
    watch,
    run: active?.run ?? null,
    digest,
    runs,
    corpus,
    venueSweeps,
    filing,
    queued,
    cli: cliSnapshot(),
    schedule: scheduleSnapshot(),
    problem,
  };
}

function scheduleSnapshot(): ResearchSnapshot["schedule"] {
  const prefs = getResearchSchedule();
  const projectId = currentProjectId();
  const profile = projectId && watch && watch.projectId === projectId ? watch : null;
  return {
    enabled: prefs.enabled,
    dailyHour: prefs.dailyHour,
    weeklyDay: prefs.weeklyDay,
    // No project, or a profile belonging to another one: nothing to say about a
    // next run rather than a guess from someone else's stamps.
    next: profile && projectId ? nextRun(prefs, profile, attemptsFor(projectId), Date.now()) : null,
  };
}

/* ------------------------------------------------------------- lifecycle */

let started = false;

/**
 * Called from onStartup. Puts the two research endpoints on Paperly's local
 * server; they answer only requests carrying this surface's own token, and
 * nothing behind them runs until a flow does. The store is opened lazily, so a
 * user who never opens the studio never gets a second database file.
 */
export function initResearch(): void {
  if (started || !getResearchSettings().enabled) {
    return;
  }
  started = true;
  // Filing a paper may have to look it up by title, which means asking arXiv --
  // and arXiv's rate limit is per machine, not per feature. Handing library.ts
  // this one dependency object puts its requests in the same queue as the
  // flows' own, which is the only arrangement arXiv counts as one caller.
  setScholarDependencies(scholarDependencies);
  registerResearchEndpoints({
    state: (context) =>
      createResearchStateHost(context, {
        store: lazyStore(),
        version,
        requestApproval,
        currentProjectId,
        // Phase 5: the shell. `approve_tool` asks this before a command, and
        // it answers "no" until a plan has been allowed in the same flow.
        runOf,
        shell: { reviewCommand: reviewFlowCommand, runDirectory: flowRunDirectory, writeRunFile },
      }),
    // Two lifetimes, deliberately. `scholarDependencies()` is one object for
    // the whole app: the arXiv throttle is held against its identity in a
    // WeakMap, so sharing it is what makes every call in a flow -- and filing a
    // paper besides -- count as one caller, which is what arXiv's terms ask
    // for. The project is the request's, because that is what the header says,
    // and `venue_program` is the one tool given it (ADR-0012): it leaves out
    // the rows this project already scored, so a second sweep of a conference
    // reads new papers instead of the slice the first one read.
    scholar: (context) =>
      createScholarSearchHost(scholarDependencies(), {
        projectId: context.projectId,
        heldVenueRows: (venue) =>
          context.projectId
            ? lazyStore().heldVenueRows(context.projectId, venue)
            : Promise.resolve([]),
      }),
    token: researchToken,
  });
  // Phase 6. Off unless the user switched it on, so a user who never asked for
  // an unattended run has no timer and no second database file.
  startSchedule();
}

let scholarDeps: ScholarDependencies | null = null;

function scholarDependencies(): ScholarDependencies {
  if (!scholarDeps) {
    scholarDeps = {
      fetchText,
      s2ApiKey: () => getResearchSettings().s2ApiKey,
      now: () => Date.now(),
      sleep: (ms: number) => new Promise<void>((resolve) => later(resolve, ms)),
      version,
    };
  }
  return scholarDeps;
}

/**
 * The store, for a tool call that arrived before the window opened it. Every
 * method opens it on demand and then delegates, so an endpoint is live from
 * startup without a database being created for a user who never runs a flow.
 */
function lazyStore(): ResearchStateStore {
  const target = {} as ResearchStateStore;
  return new Proxy(target, {
    get(_unused, property: string) {
      return (...args: unknown[]) =>
        getStore().then((opened) =>
          (opened[property as keyof ResearchStateStore] as (...rest: unknown[]) => unknown).apply(
            opened,
            args,
          ),
        );
    },
  });
}

/** One HTTP GET, for the scholar tools. Zotero's own stack, not fetch(). */
async function fetchText(
  url: string,
  headers: Record<string, string> = {},
  options: { timeoutMs?: number } = {},
): Promise<{ status: number; text: string; retryAfter?: string }> {
  try {
    const response = await Zotero.HTTP.request("GET", url, {
      headers,
      // Thirty seconds is right for an API answer and wrong for a venue's whole
      // program: NeurIPS 2026 is one 22.7 MB file that took 36 seconds to
      // arrive on 2026-12-07, so venue_program asks for longer.
      timeout: options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 30000,
      successCodes: false,
      responseType: "text",
    });
    // Read only when it could matter: getResponseHeader throws on some
    // responses, and a missing header is the normal case, not a failure.
    let retryAfter = "";
    try {
      retryAfter = response.getResponseHeader?.("Retry-After") || "";
    } catch {
      retryAfter = "";
    }
    return { status: response.status, text: response.responseText || "", retryAfter };
  } catch (error) {
    // A refused connection or a timeout: 0 says "no answer at all", which the
    // tools report rather than throwing into the JSON-RPC layer.
    return { status: 0, text: errorMessage(error) };
  }
}

export async function shutdownResearch(): Promise<void> {
  stopSchedule();
  scheduleAttempts.clear();
  stopResearchFlow();
  if (active) {
    closeApprovals(active);
  }
  active = null;
  unregisterResearchEndpoints();
  listeners.clear();
  try {
    await store?.close();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  store = null;
  storeOpening = null;
  projects = [];
  watch = null;
  digest = [];
  queued = [];
  scholarDeps = null;
  cliStatus = null;
  problem = null;
  started = false;
}
