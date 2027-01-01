// Shapes shared by Research Studio's service, runner, MCP servers and window.
//
// Paperly Research Studio is the second, separate agent surface: a Coordinator
// running in the user's own `claude` with subagents of its own, a research
// state of its own, and a window of its own. It shares nothing mutable with
// Paperly Agent (src/modules/agent/**), which stays a single-turn reader chat.
//
// Kept free of runtime code so the pure modules (researchStateTools,
// scholarSearchTools, coordinatorStream) can import it with `import type` and
// still run under plain Node for their tests. Only erasable TypeScript here:
// no enum, no namespace, no parameter properties.

/* ------------------------------------------------------------------ flows */

/** One flow = one `claude -p "/<command>"` run. The ids are the command names. */
export type FlowId =
  | "new-project"
  | "daily-digest"
  | "weekly-citations"
  | "conference-sweep"
  | "read"
  | "related-work"
  | "ideate"
  | "experiment"
  | "draft";

/**
 * The flows that score papers into the digest. Paperly records a run of one of
 * these whether or not it scored anything, so "it ran and found nothing" can be
 * told apart from "it has not run".
 */
export const SCORING_FLOWS: FlowId[] = ["daily-digest", "weekly-citations", "conference-sweep"];

export const FLOW_IDS: FlowId[] = [
  "new-project",
  "daily-digest",
  "weekly-citations",
  "conference-sweep",
  // Between the flows that find papers and the flows that reason about them:
  // reading is what turns a scored row into something `/ideate` can use.
  "read",
  "related-work",
  "ideate",
  "experiment",
  "draft",
];

/**
 * The four stages the rail groups the flows under.
 *
 * Nine equal entries in a column is a list, not an order, and the order is the
 * thing a new user most needs: a paper has to be found before it can be read,
 * and read before anything can be thought about it. The groups say that much
 * without a word of explanation.
 *
 * It lives here rather than in the window so that a new flow cannot be added
 * to `FLOW_IDS` and quietly fail to appear: `FLOW_GROUPS` is checked against
 * `FLOW_IDS` by a test.
 */
export type FlowGroupId = "setup" | "find" | "understand" | "produce";

export const FLOW_GROUPS: { id: FlowGroupId; flows: FlowId[] }[] = [
  { id: "setup", flows: ["new-project"] },
  { id: "find", flows: ["daily-digest", "weekly-citations", "conference-sweep"] },
  // Reading, and the two flows that can only reason about what has been read.
  { id: "understand", flows: ["read", "related-work", "ideate"] },
  { id: "produce", flows: ["experiment", "draft"] },
];

/* ----------------------------------------------------------------- state */

export type ClaimStatus = "proposed" | "verified" | "flagged";
export type IdeaStatus = "proposed" | "chosen" | "dead";
export type ExperimentStatus = "planned" | "running" | "done" | "failed";
export type PaperSource = "arxiv" | "s2" | "openreview" | "venue" | "hf" | "library" | "manual";

export interface ProjectBudget {
  /** Soft ceiling per flow, in thousands of tokens; 0 means no ceiling. */
  tokensPerFlowK: number;
  /** How many papers one digest may score. */
  digestPapers: number;
  /** How many ideas the debate council is run for. */
  councilIdeas: number;
}

export interface ProjectScope {
  /** What the project is about, in the user's own words. */
  question: string;
  include: string[];
  exclude: string[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  question: string;
  scope: ProjectScope;
  budget: ProjectBudget;
  createdAt: number;
  /** What each flow did last, by flow id. */
  lastRun: Record<string, { at: number; summary: string }>;
}

export interface WatchProfile {
  projectId: string;
  keywords: string[];
  arxivCategories: string[];
  seedPapers: string[];
  corePapers: string[];
  followedAuthors: string[];
  venues: string[];
  lastDaily: number | null;
  lastWeekly: number | null;
}

export interface PaperRecord {
  id: string;
  projectId: string;
  source: PaperSource;
  sourceId: string;
  title: string;
  authors: string[];
  /** Where it appeared: "arXiv", "ICLR 2027", "NeurIPS 2026 Datasets"… */
  venue: string;
  /**
   * How the venue itself presented it: "oral@ICML 2026", "spotlight@NeurIPS
   * 2026", "long@ACL 2026". Empty for anything that was not swept from a
   * venue's own program.
   *
   * It lives on the paper and not only on the candidate row because a
   * candidate belongs to one scoring run: once the run is over, a paper the
   * user kept would otherwise be a title with no sign that a venue gave it a
   * talk. Paperly never writes this into the user's Zotero item -- it stays in
   * the research state, where the window draws it.
   */
  label: string;
  year: number | null;
  /**
   * When it was published, as far as the source said: "2026-11-29", "2026-11"
   * or "2026". Empty when the source gave nothing. `year` stays because it is
   * what sorting and scoring use; this is what a person reads.
   */
  published: string;
  /**
   * The Zotero item key this paper became, once it was added. Empty until
   * then, and the only thing that lets a flow ask `reader` to read it.
   */
  itemKey: string;
  /** 1 once the user approved adding it to the Paperly library. */
  addedToLibrary: number;
  url: string;
}

export interface KeynoteRecord {
  id: string;
  paperId: string;
  contributions: string;
  method: string;
  experiments: string;
  assumptions: string;
  limitations: string;
  pages: number[];
  /** When it was written, in milliseconds. 0 for keynotes written before this
   * was recorded -- so "since" questions treat them as having always been there. */
  writtenAt: number;
}

export interface ClaimRecord {
  id: string;
  projectId: string;
  text: string;
  status: ClaimStatus;
  section: string;
}

export interface EvidenceRecord {
  id: string;
  claimId: string;
  paperId: string;
  quote: string;
  page: number | null;
  locator: string;
}

export interface GapRecord {
  id: string;
  projectId: string;
  text: string;
  evidence: string[];
  confidence: number;
}

export interface IdeaRecord {
  id: string;
  projectId: string;
  text: string;
  status: IdeaStatus;
  createdAt: number;
}

export interface DeadEndRecord {
  id: string;
  projectId: string;
  ideaId: string;
  reason: string;
  createdAt: number;
}

export interface CandidateRecord {
  id: string;
  projectId: string;
  paperId: string;
  score: number;
  relevance: number;
  quality: number;
  signal: number;
  reason: string;
  /** "preprint", "accepted@ICLR 2027", "oral@NeurIPS 2026"… */
  label: string;
  /**
   * The flow whose run wrote this row: "daily-digest", "weekly-citations",
   * "conference-sweep". Empty on a row written before Paperly recorded it,
   * which is why the window can only show it under no flow at all.
   *
   * Paperly fills this from the run it started, not from anything the model
   * says, so a row cannot claim to come from a flow that did not write it.
   */
  flow: string;
  runAt: number;
}

/**
 * One run of a scoring flow, as Paperly recorded it when it started the run.
 *
 * Candidates alone cannot say that a flow ran: a run that found nothing, or
 * whose rows the noise gate all dropped, leaves no row behind, and the window
 * would go on drawing the run before it. This is the record that an empty run
 * happened, and when.
 *
 * Written by Paperly, never by the model: it is the same belonging that
 * `CandidateRecord.flow` carries, from the same source -- the run Paperly
 * started.
 */
export interface ScoringRun {
  projectId: string;
  flow: string;
  /** The run's own timestamp. Its candidates carry this as their `runAt`. */
  runAt: number;
  endedAt: number | null;
  status: FlowStatus;
}

/**
 * What came of filing the kept papers, for the window to say out loud.
 *
 * Counted rather than worded, because the sentence is written in the window's
 * own language and the service does not know which one that is.
 */
export interface FilingReport {
  /** "Research Studio / Agent gaps". */
  collectionPath: string;
  /** Papers that were not in the library and now are. */
  created: number;
  /** Papers that were already there and were filed and tagged. */
  existing: number;
  /** One line per paper that could not be filed, naming it. */
  failures: string[];
}

/** A digest row as the window draws it: the candidate with its paper. */
export interface DigestEntry {
  candidate: CandidateRecord;
  paper: PaperRecord;
  /** The user's own verdict, when they have given one. */
  kept: boolean | null;
}

/**
 * A paper in the All papers view: its most recent scoring, and how many runs
 * have scored it. Unlike a digest row it belongs to no run and no flow, which
 * is what lets it show the rows written before Paperly recorded flows.
 */
export interface CorpusEntry extends DigestEntry {
  times: number;
}

/**
 * What one project knows about one conference it has swept.
 *
 * It exists because a sweep can only ever see a slice. `venue_program` filters
 * on `match` words and has no cursor, so ICML 2026's 6644 papers arrive a few
 * dozen at a time, and nothing anywhere said how much of the venue had been
 * looked at or which words had already been spent. Without that, a second
 * sweep is a guess, and the honest answer to "did it get everything?" is
 * unavailable rather than no.
 */
export interface VenueSweepRecord {
  projectId: string;
  /** As the venue folder spells it: "ICML 2026". */
  venue: string;
  /** The venue's own counts, from `venue_program`'s first line. 0 when unknown. */
  accepted: number;
  oral: number;
  spotlight: number;
  poster: number;
  /** Every `match` word any sweep of this venue has already used, deduplicated. */
  words: string[];
  /** How many sweeps of this venue have run. */
  sweeps: number;
  /** When the most recent one ran. */
  lastAt: number;
}

export interface ForumPost {
  id: string;
  projectId: string;
  ideaId: string;
  round: number;
  role: string;
  body: string;
  evidence: string[];
  at: number;
}

export interface ExperimentRecord {
  id: string;
  projectId: string;
  ideaId: string;
  config: Record<string, unknown>;
  seed: number;
  metric: Record<string, unknown>;
  tracePath: string;
  status: ExperimentStatus;
}

export interface DecisionRecord {
  id: string;
  projectId: string;
  kind: string;
  payload: Record<string, unknown>;
  decidedBy: "user" | "coordinator";
  decidedAt: number;
}

/* -------------------------------------------------------------- approvals */

/**
 * What a Coordinator may ask the user for. Everything that reaches outside the
 * research state is on this list; nothing on it happens without a click.
 */
export type ApprovalKind =
  | "scope"
  | "budget"
  | "add_to_library"
  | "add_note"
  | "choose_idea"
  | "run_experiment"
  | "write_file"
  | "submit";

export const APPROVAL_KINDS: ApprovalKind[] = [
  "scope",
  "budget",
  "add_to_library",
  "add_note",
  "choose_idea",
  "run_experiment",
  "write_file",
  "submit",
];

export type ApprovalStatus = "pending" | "allowed" | "denied" | "expired" | "queued";

export interface ApprovalRequest {
  id: string;
  projectId: string;
  /** The flow run this belongs to, or null for a queued, unattended one. */
  turnId: string | null;
  kind: ApprovalKind;
  title: string;
  /** What the Coordinator wants to do, in the user's language, as markdown. */
  detail: string;
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  askedAt: number;
  /** What the user chose to change before allowing, when the card offers it. */
  answer?: Record<string, unknown>;
}

export type ApprovalAnswer = "allowed" | "denied" | "expired" | "no_turn" | "queued";

/* ----------------------------------------------------------------- stages */

/** A Coordinator subagent run, as the window draws it. */
export interface StageRun {
  /** The CLI's own task id. */
  id: string;
  toolUseId: string;
  agent: string;
  description: string;
  status: "running" | "done" | "failed" | "stopped";
  startedAt: number;
  endedAt?: number;
  summary?: string;
  tokens?: number;
  toolCalls?: number;
}

/** A tool the Coordinator itself called, outside any subagent. */
export interface FlowTool {
  id: string;
  name: string;
  input?: Record<string, unknown>;
  status: "running" | "ok" | "error";
  output?: string;
}

export type FlowStatus = "idle" | "running" | "done" | "stopped" | "error";

export interface FlowRun {
  id: string;
  projectId: string;
  flow: FlowId;
  argument: string;
  status: FlowStatus;
  startedAt: number;
  endedAt?: number;
  sessionId?: string;
  /** The Coordinator's own narration, newest last. */
  text: string;
  stages: StageRun[];
  tools: FlowTool[];
  approvals: ApprovalRequest[];
  notices: string[];
  error?: { kind: string; message: string };
  tokens?: { input: number; output: number };
  costUsd?: number;
}

/* --------------------------------------------------------------- snapshot */

/** Everything the window draws, rebuilt on every change. */
export interface ResearchSnapshot {
  ready: boolean
  projects: ProjectRecord[];
  projectId: string | null;
  watch: WatchProfile | null;
  run: FlowRun | null;
  digest: DigestEntry[];
  /**
   * The newest recorded run of each scoring flow, empty ones included. The
   * window needs it to say "ran at 12:54, no papers" instead of silently
   * drawing an older run.
   */
  runs: ScoringRun[];
  /** Every paper this project has scored, once each, newest scoring first. */
  corpus: CorpusEntry[];
  /**
   * What each project knows about the venues it has swept: the venue's own
   * totals and the words already spent. A venue folder reads it to say how
   * much of the conference has been scored.
   */
  venueSweeps: VenueSweepRecord[];
  /** Adding kept papers to the library: the one write this surface makes outside its own state. */
  /**
   * The library write in flight, if any. `paperId` is set only when the user
   * pressed the button on one row, which is what lets that row -- and only
   * that row -- say it is working.
   */
  filing: { busy: boolean; paperId: string | null; report: FilingReport | null };
  /** Approvals waiting with no flow attached (an unattended scheduler run). */
  queued: ApprovalRequest[];
  cli: {
    checking: boolean;
    installed: boolean;
    signedIn: boolean | null;
    version: string | null;
    method?: string;
    plan?: string;
    problem?: string;
  };
  /**
   * The scheduler (Phase 6): what the user set, and the soonest unattended run
   * it will start for the selected project. `next.at` of now means one is due
   * and the next tick will take it.
   */
  schedule: {
    enabled: boolean;
    dailyHour: number;
    weeklyDay: number;
    next: { flow: FlowId; at: number } | null;
  };
  /** A failure the window should say out loud rather than swallow. */
  problem: string | null;
}
