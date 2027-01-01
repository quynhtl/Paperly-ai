// The research state's interface, as every caller sees it.
//
// Type-only on purpose, and the merge contract of this feature: the tools
// (researchStateTools.ts, pure, tested against a fake) and the real store
// (researchStateStore.ts, over Zotero's SQLite) are written against this, and
// so are the service and the endpoints. Nothing here imports anything with a
// runtime.

import type {
  ApprovalKind,
  ApprovalRequest,
  CandidateRecord,
  ClaimRecord,
  ClaimStatus,
  DeadEndRecord,
  DecisionRecord,
  EvidenceRecord,
  ExperimentRecord,
  ExperimentStatus,
  ForumPost,
  GapRecord,
  IdeaRecord,
  IdeaStatus,
  KeynoteRecord,
  PaperRecord,
  PaperSource,
  ProjectBudget,
  ProjectRecord,
  ProjectScope,
  ScoringRun,
  VenueSweepRecord,
  WatchProfile,
} from "../types";

/* ------------------------------------------------------------- arguments */

export interface NewProject {
  name: string;
  question: string;
  scope?: Partial<ProjectScope>;
  budget?: Partial<ProjectBudget>;
}

/** A paper as a source gave it. Identity is (source, sourceId). */
export interface PaperInput {
  source: PaperSource;
  sourceId: string;
  title: string;
  authors?: string[];
  venue?: string;
  /** "oral@ICML 2026": what the venue called it. Empty off a venue sweep. */
  label?: string;
  year?: number | null;
  /** "2026-11-29", "2026-11" or "2026". Left out, an existing date is kept. */
  published?: string;
  url?: string;
}

/** What fix_paper may change. `source` and `sourceId` change its identity. */
export interface PaperFix {
  source?: PaperSource;
  sourceId?: string;
  title?: string;
  authors?: string[];
  venue?: string;
  label?: string;
  year?: number | null;
  published?: string;
  url?: string;
}

export type PaperFixResult =
  | { ok: true; paper: PaperRecord }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "conflict"; otherId: string };

export interface KeynoteInput {
  paper: PaperInput;
  contributions: string;
  method: string;
  experiments: string;
  assumptions: string;
  limitations: string;
  pages?: number[];
}

export interface CandidateInput {
  paper: PaperInput;
  score: number;
  relevance: number;
  quality: number;
  signal: number;
  reason: string;
  label: string;
}

export interface EvidenceInput {
  paperSource?: PaperSource;
  paperSourceId?: string;
  paperId?: string;
  quote: string;
  page?: number | null;
  locator?: string;
}

/** One cluster of a project's corpus, by keynote similarity. */
export interface Cluster {
  label: string;
  paperIds: string[];
  titles: string[];
  /** What the papers in it share, when the clusterer could say. */
  theme: string;
}

export interface Ranking {
  ideaId: string;
  text: string;
  rating: number;
  status: IdeaStatus;
}

export interface EmbeddingRow {
  refType: string;
  refId: string;
  vector: number[];
}

export interface Neighbour {
  refId: string;
  similarity: number;
}

/* ----------------------------------------------------------------- store */

/**
 * Every read and write the research state offers. All async: the store is
 * SQLite behind Zotero's async DB layer, and the tools are called from an HTTP
 * handler where blocking is not an option.
 */
export interface ResearchStateStore {
  /* projects */
  createProject(input: NewProject): Promise<ProjectRecord>;
  getProject(projectId: string): Promise<ProjectRecord | null>;
  listProjects(): Promise<ProjectRecord[]>;
  setLastRun(projectId: string, flow: string, summary: string): Promise<void>;
  setBudget(projectId: string, budget: Partial<ProjectBudget>): Promise<void>;
  setScope(projectId: string, scope: Partial<ProjectScope>): Promise<void>;

  /* watch profile */
  getWatchProfile(projectId: string): Promise<WatchProfile | null>;
  updateWatchProfile(projectId: string, patch: Partial<WatchProfile>): Promise<WatchProfile>;

  /* papers and keynotes */
  upsertPaper(projectId: string, paper: PaperInput): Promise<PaperRecord>;
  getPapers(projectId: string): Promise<PaperRecord[]>;
  getPaper(paperId: string): Promise<PaperRecord | null>;
  /** Records that the paper is in the library, and which item it became. */
  markAddedToLibrary(paperId: string, itemKey?: string): Promise<void>;
  /**
   * Forgets that, because the item is no longer in the user's library. Only
   * Paperly's own bookkeeping is dropped; nothing in the library is touched.
   */
  clearLibraryLink(paperId: string): Promise<void>;
  putKeynote(projectId: string, input: KeynoteInput): Promise<KeynoteRecord>;
  getKeynotes(projectId: string, paperIds?: string[], since?: number): Promise<KeynoteRecord[]>;
  getClusters(projectId: string): Promise<Cluster[]>;
  putClusters(projectId: string, clusters: Cluster[]): Promise<void>;

  /* claims and evidence */
  proposeClaim(projectId: string, text: string, section: string): Promise<ClaimRecord>;
  markClaim(
    claimId: string,
    status: ClaimStatus,
    evidence: EvidenceInput[],
  ): Promise<{ claim: ClaimRecord; evidence: EvidenceRecord[] }>;
  getClaims(projectId: string, status?: ClaimStatus): Promise<ClaimRecord[]>;
  getEvidence(claimId: string): Promise<EvidenceRecord[]>;

  /* the watching flows */
  /**
   * `flow` is the flow Paperly started this run for, not anything the model
   * said: the window shows each watching flow its own newest run, and a row
   * that could name its own flow could put itself in the wrong tab.
   */
  writeCandidates(
    projectId: string,
    runAt: number,
    items: CandidateInput[],
    flow: string,
  ): Promise<CandidateRecord[]>;
  getCandidates(projectId: string, since?: number): Promise<CandidateRecord[]>;
  /**
   * What a sweep learned about a venue: its own totals, and the `match` words
   * that sweep spent. Counts overwrite, words accumulate, so the next sweep
   * can pick ground nobody has covered.
   */
  recordVenueSweep(
    projectId: string,
    venue: string,
    input: {
      accepted?: number;
      oral?: number;
      spotlight?: number;
      poster?: number;
      words?: string[];
      at?: number;
    },
  ): Promise<VenueSweepRecord | null>;
  getVenueSweeps(projectId: string): Promise<VenueSweepRecord[]>;
  /**
   * Which rows of one venue this project already holds, and the label each is
   * held under: `icml-2026-61062` -> `poster@ICML 2026`.
   *
   * This is the one thing scholar_search is allowed to know about a project
   * (ADR-0012), and it is deliberately this shape: one venue per call, nothing
   * but ids and labels, no scores, no reasons, no other source. `venue_program`
   * reads it so a second sweep of a conference cannot hand back the slice the
   * first one already read.
   *
   * A row counts as held once it is in `papers`, whether or not a score
   * survived: `drop_candidate` takes the score row away and the scoring slot
   * was spent all the same.
   */
  heldVenueRows(projectId: string, venue: string): Promise<{ sourceId: string; label: string }[]>;
  /**
   * Takes a paper's row out of the newest scoring run, and answers whether
   * there was one. The noise gate reads the rows back and throws some away; it
   * had nothing to throw them away with, so a digest could only ever grow.
   */
  dropCandidate(projectId: string, paperId: string, inRun?: number): Promise<boolean>;
  /**
   * Corrects a paper in place, identity included.
   *
   * upsertPaper keys on (project, source, source_id), so a row written with the
   * wrong source id is a wrong *paper*, not a wrong field: writing it again
   * with the right id makes a second paper and leaves the first behind, and
   * dropping its candidate does not remove it either. This is the only way
   * back. A change that would collide with a paper already in the project is
   * refused rather than merged -- candidates, keynotes, claims and evidence all
   * point at a paper id, and merging them is not a correction.
   */
  fixPaper(projectId: string, paperId: string, patch: PaperFix): Promise<PaperFixResult>;
  /** Corrects a scored row in place. Returns the row as it now stands, or null. */
  updateCandidate(
    projectId: string,
    paperId: string,
    patch: Partial<Pick<CandidateRecord, "score" | "relevance" | "quality" | "signal" | "reason" | "label">>,
    inRun?: number,
  ): Promise<CandidateRecord | null>;
  /**
   * Records that a scoring flow started, so an empty run is still a run.
   * Paperly calls this, not the model: the run belongs to whoever started it.
   */
  startScoringRun(projectId: string, flow: string, runAt: number): Promise<void>;
  endScoringRun(
    projectId: string,
    flow: string,
    runAt: number,
    status: ScoringRun["status"],
    endedAt: number,
  ): Promise<void>;
  /** Every recorded run of this project's scoring flows, newest first. */
  getScoringRuns(projectId: string): Promise<ScoringRun[]>;
  recordFeedback(projectId: string, paperId: string, kept: boolean): Promise<void>;
  /** Takes a verdict back to undecided. The user's own undo, not a new verdict. */
  clearFeedback(projectId: string, paperId: string): Promise<void>;
  /** Source ids of papers the user has dropped: S2's negative examples. */
  getNegativeIds(projectId: string): Promise<string[]>;
  getPositiveIds(projectId: string): Promise<string[]>;

  /* gaps and ideas */
  putGaps(projectId: string, gaps: Array<{ text: string; evidence?: string[]; confidence?: number }>): Promise<GapRecord[]>;
  getGaps(projectId: string): Promise<GapRecord[]>;
  putIdea(projectId: string, text: string, status?: IdeaStatus): Promise<IdeaRecord>;
  getIdeas(projectId: string, status?: IdeaStatus): Promise<IdeaRecord[]>;
  setIdeaStatus(ideaId: string, status: IdeaStatus): Promise<void>;
  addDeadEnd(projectId: string, ideaId: string, reason: string): Promise<DeadEndRecord>;
  getDeadEnds(projectId: string): Promise<DeadEndRecord[]>;

  /* the council */
  postForum(
    projectId: string,
    post: { ideaId: string; round: number; role: string; body: string; evidence?: string[] },
  ): Promise<ForumPost>;
  getForum(projectId: string, ideaId?: string): Promise<ForumPost[]>;
  setElo(projectId: string, ideaId: string, rating: number): Promise<void>;
  getRanking(projectId: string): Promise<Ranking[]>;

  /* experiments (phase 5) */
  putPlan(projectId: string, ideaId: string, config: Record<string, unknown>, seed: number): Promise<ExperimentRecord>;
  logExperiment(
    experimentId: string,
    patch: { metric?: Record<string, unknown>; tracePath?: string; status?: ExperimentStatus },
  ): Promise<void>;
  getExperiments(projectId: string): Promise<ExperimentRecord[]>;
  setChampion(projectId: string, ideaId: string): Promise<void>;

  /* decisions */
  recordDecision(
    projectId: string,
    kind: string,
    payload: Record<string, unknown>,
    decidedBy: "user" | "coordinator",
  ): Promise<DecisionRecord>;
  getDecisions(projectId: string): Promise<DecisionRecord[]>;

  /* embeddings: a plain table plus cosine in JS, see docs/RESEARCH-STUDIO.md */
  putEmbedding(row: EmbeddingRow): Promise<void>;
  getEmbeddings(refType: string, refIds?: string[]): Promise<EmbeddingRow[]>;
  nearest(refType: string, vector: number[], limit: number): Promise<Neighbour[]>;

  /* lifecycle */
  close(): Promise<void>;
}

/* --------------------------------------------------------------- gateway */

/**
 * What a tool call needs from the running flow: who is asking, and the gate.
 *
 * `requestApproval` is the whole safety story of this surface. It must not
 * resolve until the user has answered in the window, and it must answer
 * "no_turn" rather than block when there is no flow to answer it.
 */
export interface ResearchToolContext {
  /** The flow run, from the X-Paperly-Turn header; null outside a flow. */
  turnId: string | null;
  /** The project the flow is for, from X-Paperly-Project. */
  projectId: string | null;
}

export interface ResearchToolDependencies {
  store: ResearchStateStore;
  version: string;
  /**
   * Which flow Paperly started this run for, and when, from the run id. The
   * window shows each watching flow its own newest scoring run, and this is
   * where that belonging is decided -- by Paperly, which started the run,
   * rather than by the model, which could put a row in any tab it liked.
   *
   * `runAt` is the same stamp for every row the run writes, and the same stamp
   * the run itself was recorded under, so a scout that writes its scores in
   * two batches still writes one run. Before this the stamp was taken at each
   * call, and the second batch quietly became a newer run that hid the first.
   */
  runOf?(turnId: string): { flow: string; runAt: number } | null;
  requestApproval(request: {
    turnId: string;
    projectId: string;
    kind: ApprovalKind;
    title: string;
    detail: string;
    payload: Record<string, unknown>;
    /**
     * Set by `approve_tool` for one shell command, so the service can tell it
     * apart from the `run_experiment` card that approves a *plan*. Only the
     * latter opens the flow's run directory; without this flag the first
     * command would approve itself.
     */
    gatesCommand?: boolean;
  }): Promise<{ answer: ApprovalRequest["status"] | "no_turn"; payload?: Record<string, unknown> }>;
  /** The project a flow is running for, when the header did not carry it. */
  currentProjectId(): string | null;
  /**
   * Paperly's own answer about one shell command, before the user is asked
   * (phase 5). Absent in a build with no shell, in which case `approve_tool`
   * declines every command.
   *
   * The decision lives here rather than in the tools file for two reasons: the
   * policy needs the flow's run directory, which only the service knows, and
   * the tools file stays free of runtime imports so its test can load it under
   * Node. shellPolicy.ts holds the rules.
   */
  shell?: {
    reviewCommand(
      turnId: string,
      command: string,
    ): {
      verdict: "ask" | "refuse";
      /** Why Paperly refuses, for the model and the card. */
      reason: string;
      /** Where the command would run; null when no plan has been approved yet. */
      runDirectory: string | null;
    };
    /**
     * Where this flow's commands run, or null before a plan was approved.
     * `log_experiment` uses it so an experiment's trace can be found again:
     * the runner knows the path, but it was leaving the field empty and the
     * state then pointed at nothing.
     */
    runDirectory(turnId: string): string | null;
    /**
     * Writes one file into the flow's run directory. Needs no approval: the
     * run directory only exists once a plan was allowed, and a file there does
     * nothing until a command runs it -- and that command is a card.
     */
    writeRunFile(
      turnId: string,
      name: string,
      contents: string,
    ): Promise<{ path: string } | { error: string }>;
  };
}
