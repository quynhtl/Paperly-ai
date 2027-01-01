// The research state on disk: one SQLite file of Paperly's own.
//
// Opened with `new Zotero.DBConnection(<absolute path>)`, which makes it an
// "external" DB in Zotero's terms (db.js, `_externalDB`): no backup, no schema
// check, no integrity pass, and no reach into zotero.sqlite. That is what keeps
// ADR-0005 intact -- the client's userdata.sql is untouched -- while giving this
// surface a schema of its own instead of a dozen more plugin tables inside the
// user's library database.
//
// Everything a flow learns lands here, and nothing here reaches the user's
// library: that is why the tools over this store need no approval, and why the
// ones that do leave it go through request_approval instead.
//
// The schema and the two vector helpers are kept free of Zotero so the tests can
// read them under plain Node.

import type {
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
import type {
  CandidateInput,
  Cluster,
  EmbeddingRow,
  EvidenceInput,
  KeynoteInput,
  Neighbour,
  NewProject,
  PaperFix,
  PaperFixResult,
  PaperInput,
  Ranking,
  ResearchStateStore,
} from "./storeApi";
import { randomHex } from "../../agent/util";
import { mergeVenueSweep } from "../venueSweep.ts";
import { VENUE_SOURCE, venueFromLabel } from "../venueFolder.ts";

/* ---------------------------------------------------------------- schema */

/**
 * Every statement needed to bring an empty file up to date, idempotent so that
 * opening an existing state is the same code path as creating one. A plain array
 * of strings with no runtime behind it, so the tests can read it.
 *
 * JSON goes in TEXT columns rather than side tables: nothing in this state is
 * queried by the contents of a list, and a keynote's pages or a gap's evidence
 * are read back whole or not at all.
 */
/**
 * Changes to a table that may already exist, run after RESEARCH_SCHEMA.
 *
 * SQLite has no ADD COLUMN IF NOT EXISTS, and the schema above is a list of
 * CREATE TABLE IF NOT EXISTS, which does nothing to a table that is already
 * there. So a new column needs its own statement, and that statement fails on
 * every open after the first. `alreadyApplied` is what tells that harmless
 * failure apart from a real one; anything else still throws.
 */
export const RESEARCH_MIGRATIONS: string[] = [
  // The date a paper was published, as the source gave it. Before this, a
  // digest could only say the year.
  `ALTER TABLE papers ADD COLUMN published TEXT NOT NULL DEFAULT ''`,
  // Which flow's run scored this paper. Before this, every watching flow drew
  // the same newest run, whichever one had written it.
  `ALTER TABLE candidates ADD COLUMN flow TEXT NOT NULL DEFAULT ''`,
  // When a keynote was written. Before this, nothing could tell a flow which
  // papers had been read *since* its own last run, so "has anything new been
  // read?" had no answer and `/ideate` could only guess at it.
  `ALTER TABLE keynotes ADD COLUMN written_at INTEGER NOT NULL DEFAULT 0`,
  // The Zotero item this paper became when the user allowed add_to_library.
  // Before this, the corpus knew a paper was in the library but not which item
  // it was, so nothing could ask `reader` to read it.
  `ALTER TABLE papers ADD COLUMN item_key TEXT NOT NULL DEFAULT ''`,
  // How the venue presented the paper: "oral@ICML 2026". Before this, a sweep's
  // decision lived only on the candidate row, so it vanished from a kept paper
  // as soon as the next run scored something else.
  `ALTER TABLE papers ADD COLUMN label TEXT NOT NULL DEFAULT ''`,
];

export function alreadyApplied(message: string): boolean {
  return /duplicate column name/i.test(message);
}

export const RESEARCH_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    question TEXT NOT NULL,
    scope TEXT NOT NULL,
    budget TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_run TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS papers (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source TEXT NOT NULL,
    source_id TEXT NOT NULL,
    title TEXT NOT NULL,
    authors TEXT NOT NULL,
    venue TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    year INTEGER,
    published TEXT NOT NULL DEFAULT '',
    added_to_library INTEGER NOT NULL DEFAULT 0,
    item_key TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL
  )`,
  // What upsertPaper keys on: a paper is the same paper when the project and the
  // source's own id agree, however many digests scored it.
  `CREATE UNIQUE INDEX IF NOT EXISTS papers_identity ON papers (project_id, source, source_id)`,
  `CREATE TABLE IF NOT EXISTS keynotes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    paper_id TEXT NOT NULL,
    contributions TEXT NOT NULL,
    method TEXT NOT NULL,
    experiments TEXT NOT NULL,
    assumptions TEXT NOT NULL,
    limitations TEXT NOT NULL,
    pages TEXT NOT NULL,
    written_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS keynotes_paper ON keynotes (paper_id)`,
  `CREATE TABLE IF NOT EXISTS claims (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL,
    section TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS claims_project ON claims (project_id, status)`,
  `CREATE TABLE IF NOT EXISTS evidence (
    id TEXT PRIMARY KEY,
    claim_id TEXT NOT NULL,
    paper_id TEXT NOT NULL,
    quote TEXT NOT NULL,
    page INTEGER,
    locator TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS evidence_claim ON evidence (claim_id)`,
  `CREATE TABLE IF NOT EXISTS gaps (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    text TEXT NOT NULL,
    evidence TEXT NOT NULL,
    confidence REAL NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS gaps_project ON gaps (project_id)`,
  `CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ideas_project ON ideas (project_id, status)`,
  `CREATE TABLE IF NOT EXISTS dead_ends (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    idea_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS dead_ends_project ON dead_ends (project_id)`,
  `CREATE TABLE IF NOT EXISTS experiments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    idea_id TEXT NOT NULL,
    config TEXT NOT NULL,
    seed INTEGER NOT NULL,
    metric TEXT NOT NULL,
    trace_path TEXT NOT NULL,
    status TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS experiments_project ON experiments (project_id)`,
  `CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    decided_by TEXT NOT NULL,
    decided_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS decisions_project ON decisions (project_id, decided_at)`,
  // One row per project: the watch profile is the project's standing query.
  `CREATE TABLE IF NOT EXISTS watch_profile (
    project_id TEXT PRIMARY KEY,
    keywords TEXT NOT NULL,
    arxiv_categories TEXT NOT NULL,
    seed_papers TEXT NOT NULL,
    core_papers TEXT NOT NULL,
    followed_authors TEXT NOT NULL,
    venues TEXT NOT NULL,
    last_daily INTEGER,
    last_weekly INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    paper_id TEXT NOT NULL,
    score REAL NOT NULL,
    relevance REAL NOT NULL,
    quality REAL NOT NULL,
    signal REAL NOT NULL,
    reason TEXT NOT NULL,
    label TEXT NOT NULL,
    flow TEXT NOT NULL DEFAULT '',
    run_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS candidates_run ON candidates (project_id, run_at)`,
  // That a scoring flow ran, which is not the same as that it scored anything.
  // A run whose rows the noise gate dropped leaves no candidate behind, and
  // without this row the window would draw the run before it as if it were
  // today's -- which is exactly what it did until this table existed.
  `CREATE TABLE IF NOT EXISTS scoring_runs (
    project_id TEXT NOT NULL,
    flow TEXT NOT NULL,
    run_at INTEGER NOT NULL,
    ended_at INTEGER,
    status TEXT NOT NULL,
    PRIMARY KEY (project_id, flow, run_at)
  )`,
  `CREATE INDEX IF NOT EXISTS scoring_runs_project ON scoring_runs (project_id, run_at)`,
  // How much of a venue a project has seen, and with which words. A sweep
  // reads a slice of a conference -- `venue_program` filters on words and has
  // no cursor -- so without this the next sweep cannot tell which words are
  // already spent, and the window cannot say 33 of 6644.
  `CREATE TABLE IF NOT EXISTS venue_sweeps (
    project_id TEXT NOT NULL,
    venue TEXT NOT NULL,
    accepted INTEGER NOT NULL DEFAULT 0,
    oral INTEGER NOT NULL DEFAULT 0,
    spotlight INTEGER NOT NULL DEFAULT 0,
    poster INTEGER NOT NULL DEFAULT 0,
    words TEXT NOT NULL DEFAULT '[]',
    sweeps INTEGER NOT NULL DEFAULT 0,
    last_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, venue)
  )`,
  // The user's verdict on one paper, not a history: a later keep replaces an
  // earlier drop, and S2 wants the current answer.
  `CREATE TABLE IF NOT EXISTS feedback (
    project_id TEXT NOT NULL,
    paper_id TEXT NOT NULL,
    kept INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (project_id, paper_id)
  )`,
  `CREATE TABLE IF NOT EXISTS forum_posts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    idea_id TEXT NOT NULL,
    round INTEGER NOT NULL,
    role TEXT NOT NULL,
    body TEXT NOT NULL,
    evidence TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS forum_posts_idea ON forum_posts (project_id, idea_id, round)`,
  `CREATE TABLE IF NOT EXISTS elo (
    project_id TEXT NOT NULL,
    idea_id TEXT NOT NULL,
    rating REAL NOT NULL,
    PRIMARY KEY (project_id, idea_id)
  )`,
  // Whatever the clusterer wrote, as it wrote it. No clustering happens here.
  `CREATE TABLE IF NOT EXISTS clusters (
    project_id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // No sqlite-vec: a project holds hundreds of keynotes, so cosine in JS is
  // cheaper than loading a native extension into Gecko (docs/RESEARCH-STUDIO.md).
  `CREATE TABLE IF NOT EXISTS embeddings (
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    vec BLOB NOT NULL,
    PRIMARY KEY (ref_type, ref_id)
  )`,
  `CREATE INDEX IF NOT EXISTS embeddings_type ON embeddings (ref_type)`,
];

/** What a new idea is rated before it has won or lost a round. */
const DEFAULT_ELO = 1500;

/* --------------------------------------------------------------- vectors */

/**
 * A vector as it goes into the `vec` column.
 *
 * JSON text rather than packed floats: Zotero's parameter layer binds strings
 * and numbers, not typed arrays, and SQLite's BLOB affinity stores what it is
 * given without converting it, so the column declaration still says what the
 * value is for. The cost is a few bytes per dimension, which a corpus this size
 * does not notice.
 */
export function encodeVector(vector: number[]): string {
  return JSON.stringify(Array.from(vector, (value) => (Number.isFinite(value) ? value : 0)));
}

/** The inverse, defensively: a row written by an older build must not throw. */
export function decodeVector(stored: unknown): number[] {
  if (Array.isArray(stored)) {
    return stored.map((value) => (typeof value === "number" && Number.isFinite(value) ? value : 0));
  }
  if (typeof stored !== "string" || !stored) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.map((value) => (typeof value === "number" && Number.isFinite(value) ? value : 0));
  } catch {
    return [];
  }
}

/**
 * Cosine similarity, 0 when there is nothing to compare: a zero vector has no
 * direction, and two vectors of different widths come from different models.
 */
export function cosine(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  if (normA <= 0 || normB <= 0) {
    return 0;
  }
  return dot / Math.sqrt(normA * normB);
}

/** One venue's sweep record, with a corrupt word list read as none. */
function venueSweepFrom(row: Row): VenueSweepRecord {
  return {
    projectId: String(row.project_id),
    venue: String(row.venue),
    accepted: Number(row.accepted) || 0,
    oral: Number(row.oral) || 0,
    spotlight: Number(row.spotlight) || 0,
    poster: Number(row.poster) || 0,
    words: listFrom(row.words),
    sweeps: Number(row.sweeps) || 0,
    lastAt: Number(row.last_at) || 0,
  };
}

/* ------------------------------------------------------------------ json */

function toJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null) ?? "null";
  } catch {
    return "null";
  }
}

/** A corrupt row gives an empty array, never an exception. */
function listFrom(stored: unknown): string[] {
  if (Array.isArray(stored)) {
    return stored.filter((entry): entry is string => typeof entry === "string");
  }
  if (typeof stored !== "string" || !stored) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function numberListFrom(stored: unknown): number[] {
  if (typeof stored !== "string" || !stored) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is number => typeof entry === "number") : [];
  } catch {
    return [];
  }
}

function objectFrom(stored: unknown): Record<string, unknown> {
  if (typeof stored !== "string" || !stored) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function clustersFrom(stored: unknown): Cluster[] {
  if (typeof stored !== "string" || !stored) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
      .map((entry) => ({
        label: String(entry.label ?? ""),
        paperIds: listFrom(Array.isArray(entry.paperIds) ? entry.paperIds : []),
        titles: listFrom(Array.isArray(entry.titles) ? entry.titles : []),
        theme: String(entry.theme ?? ""),
      }));
  } catch {
    return [];
  }
}

/* ----------------------------------------------------------------- rows */

type Row = Record<string, any>;

function newId(): string {
  return randomHex(8);
}

function scopeFrom(row: Row): ProjectScope {
  const stored = objectFrom(row.scope);
  return {
    question: typeof stored.question === "string" ? stored.question : String(row.question ?? ""),
    include: listFrom(stored.include),
    exclude: listFrom(stored.exclude),
  };
}

function budgetFrom(row: Row): ProjectBudget {
  const stored = objectFrom(row.budget);
  const number = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return {
    tokensPerFlowK: number(stored.tokensPerFlowK, 0),
    digestPapers: number(stored.digestPapers, 0),
    councilIdeas: number(stored.councilIdeas, 0),
  };
}

function lastRunFrom(row: Row): ProjectRecord["lastRun"] {
  const stored = objectFrom(row.last_run);
  const runs: ProjectRecord["lastRun"] = {};
  for (const [flow, value] of Object.entries(stored)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const entry = value as Record<string, unknown>;
      runs[flow] = {
        at: typeof entry.at === "number" ? entry.at : 0,
        summary: typeof entry.summary === "string" ? entry.summary : "",
      };
    }
  }
  return runs;
}

function projectFrom(row: Row): ProjectRecord {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    question: String(row.question ?? ""),
    scope: scopeFrom(row),
    budget: budgetFrom(row),
    createdAt: Number(row.created_at) || 0,
    lastRun: lastRunFrom(row),
  };
}

function paperFrom(row: Row): PaperRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    source: String(row.source) as PaperSource,
    sourceId: String(row.source_id ?? ""),
    title: String(row.title ?? ""),
    authors: listFrom(row.authors),
    venue: String(row.venue ?? ""),
    label: String(row.label ?? ""),
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    published: String(row.published ?? ""),
    addedToLibrary: Number(row.added_to_library) || 0,
    itemKey: String(row.item_key ?? ""),
    url: String(row.url ?? ""),
  };
}

function keynoteFrom(row: Row): KeynoteRecord {
  return {
    id: String(row.id),
    paperId: String(row.paper_id),
    contributions: String(row.contributions ?? ""),
    method: String(row.method ?? ""),
    experiments: String(row.experiments ?? ""),
    assumptions: String(row.assumptions ?? ""),
    limitations: String(row.limitations ?? ""),
    pages: numberListFrom(row.pages),
    writtenAt: Number(row.written_at) || 0,
  };
}

function claimFrom(row: Row): ClaimRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    text: String(row.text ?? ""),
    status: String(row.status) as ClaimStatus,
    section: String(row.section ?? ""),
  };
}

function evidenceFrom(row: Row): EvidenceRecord {
  return {
    id: String(row.id),
    claimId: String(row.claim_id),
    paperId: String(row.paper_id ?? ""),
    quote: String(row.quote ?? ""),
    page: row.page === null || row.page === undefined ? null : Number(row.page),
    locator: String(row.locator ?? ""),
  };
}

function gapFrom(row: Row): GapRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    text: String(row.text ?? ""),
    evidence: listFrom(row.evidence),
    confidence: Number(row.confidence) || 0,
  };
}

function ideaFrom(row: Row): IdeaRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    text: String(row.text ?? ""),
    status: String(row.status) as IdeaStatus,
    createdAt: Number(row.created_at) || 0,
  };
}

function deadEndFrom(row: Row): DeadEndRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ideaId: String(row.idea_id ?? ""),
    reason: String(row.reason ?? ""),
    createdAt: Number(row.created_at) || 0,
  };
}

function candidateFrom(row: Row): CandidateRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    paperId: String(row.paper_id),
    score: Number(row.score) || 0,
    relevance: Number(row.relevance) || 0,
    quality: Number(row.quality) || 0,
    signal: Number(row.signal) || 0,
    reason: String(row.reason ?? ""),
    label: String(row.label ?? ""),
    flow: String(row.flow ?? ""),
    runAt: Number(row.run_at) || 0,
  };
}

function scoringRunFrom(row: Row): ScoringRun {
  return {
    projectId: String(row.project_id),
    flow: String(row.flow ?? ""),
    runAt: Number(row.run_at) || 0,
    endedAt: row.ended_at === null || row.ended_at === undefined ? null : Number(row.ended_at),
    status: String(row.status ?? "done") as ScoringRun["status"],
  };
}

function forumPostFrom(row: Row): ForumPost {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ideaId: String(row.idea_id),
    round: Number(row.round) || 0,
    role: String(row.role ?? ""),
    body: String(row.body ?? ""),
    evidence: listFrom(row.evidence),
    at: Number(row.at) || 0,
  };
}

function experimentFrom(row: Row): ExperimentRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ideaId: String(row.idea_id),
    config: objectFrom(row.config),
    seed: Number(row.seed) || 0,
    metric: objectFrom(row.metric),
    tracePath: String(row.trace_path ?? ""),
    status: String(row.status) as ExperimentStatus,
  };
}

function decisionFrom(row: Row): DecisionRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    kind: String(row.kind ?? ""),
    payload: objectFrom(row.payload),
    decidedBy: row.decided_by === "user" ? "user" : "coordinator",
    decidedAt: Number(row.decided_at) || 0,
  };
}

function watchProfileFrom(row: Row): WatchProfile {
  return {
    projectId: String(row.project_id),
    keywords: listFrom(row.keywords),
    arxivCategories: listFrom(row.arxiv_categories),
    seedPapers: listFrom(row.seed_papers),
    corePapers: listFrom(row.core_papers),
    followedAuthors: listFrom(row.followed_authors),
    venues: listFrom(row.venues),
    lastDaily: row.last_daily === null || row.last_daily === undefined ? null : Number(row.last_daily),
    lastWeekly: row.last_weekly === null || row.last_weekly === undefined ? null : Number(row.last_weekly),
  };
}

function emptyWatchProfile(projectId: string): WatchProfile {
  return {
    projectId,
    keywords: [],
    arxivCategories: [],
    seedPapers: [],
    corePapers: [],
    followedAuthors: [],
    venues: [],
    lastDaily: null,
    lastWeekly: null,
  };
}

/* ----------------------------------------------------------------- store */

/** `<profile>/paperly-research/state.sqlite`, absolute so Zotero treats it as external. */
export function researchStorePath(): string {
  return PathUtils.join(PathUtils.profileDir, "paperly-research", "state.sqlite");
}

function createStore(db: _ZoteroTypes.DB): ResearchStateStore {
  const rows = async (sql: string, params?: Array<string | number | null>): Promise<Row[]> => {
    const result = await db.queryAsync(sql, params);
    return Array.isArray(result) ? (result as Row[]) : [];
  };
  const one = async (sql: string, params?: Array<string | number | null>): Promise<Row | null> => {
    const found = await rows(sql, params);
    return found.length ? found[0] : null;
  };
  const run = async (sql: string, params?: Array<string | number | null>): Promise<void> => {
    await db.queryAsync(sql, params);
  };

  /**
   * The project's newest scoring run, counting runs that scored nothing. The
   * fallback for a call that arrives with no run of its own: an endpoint call
   * outside a flow, or a build before Paperly recorded runs.
   */
  const newestRunOf = async (projectId: string): Promise<number> => {
    const found = await one(
      `SELECT MAX(at) AS at FROM (
         SELECT MAX(run_at) AS at FROM candidates WHERE project_id=?
         UNION ALL
         SELECT MAX(run_at) AS at FROM scoring_runs WHERE project_id=?
       )`,
      [projectId, projectId],
    );
    return found ? Number(found.at ?? 0) || 0 : 0;
  };

  /** The row for (source, sourceId), inserted on first sight. */
  const upsertPaper = async (projectId: string, paper: PaperInput): Promise<PaperRecord> => {
    const existing = await one(
      `SELECT * FROM papers WHERE project_id=? AND source=? AND source_id=?`,
      [projectId, paper.source, paper.sourceId],
    );
    const id = existing ? String(existing.id) : newId();
    const year = paper.year === undefined || paper.year === null ? null : Number(paper.year);
    // A later run that does not know the date must not erase one an earlier run
    // did know: the sources differ in what they report about the same paper.
    const published = paper.published ?? (existing ? String(existing.published ?? "") : "");
    await run(
      `REPLACE INTO papers (id, project_id, source, source_id, title, authors, venue, label, year, published, added_to_library, item_key, url)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        projectId,
        paper.source,
        paper.sourceId,
        paper.title,
        toJson(paper.authors ?? []),
        paper.venue ?? "",
        // A rescore that knows nothing about the venue must not wipe a label an
        // earlier sweep wrote, exactly as it must not wipe the publication date.
        paper.label ?? (existing ? String(existing.label ?? "") : ""),
        year,
        published,
        existing ? Number(existing.added_to_library) || 0 : 0,
        // REPLACE rewrites the whole row, so anything the scout does not know
        // has to be carried over by hand or a rescore loses the library link.
        existing ? String(existing.item_key ?? "") : "",
        paper.url ?? "",
      ],
    );
    const saved = await one(`SELECT * FROM papers WHERE id=?`, [id]);
    return saved ? paperFrom(saved) : paperFrom({ id, project_id: projectId, ...paper });
  };

  const fixPaper = async (
    projectId: string,
    paperId: string,
    patch: PaperFix,
  ): Promise<PaperFixResult> => {
    const row = await one(`SELECT * FROM papers WHERE id=? AND project_id=?`, [paperId, projectId]);
    if (!row) {
      return { ok: false, reason: "not-found" };
    }
    const current = paperFrom(row);
    const next: PaperRecord = {
      ...current,
      ...patch,
      year: patch.year === undefined ? current.year : patch.year === null ? null : Number(patch.year),
    };

    // The unique index would throw on a collision, and a throw here reaches the
    // model as a tool crash rather than as something it can act on. Ask first.
    if (next.source !== current.source || next.sourceId !== current.sourceId) {
      const clash = await one(
        `SELECT id FROM papers WHERE project_id=? AND source=? AND source_id=? AND id<>?`,
        [projectId, next.source, next.sourceId, paperId],
      );
      if (clash) {
        return { ok: false, reason: "conflict", otherId: String(clash.id) };
      }
    }

    await run(
      `UPDATE papers SET source=?, source_id=?, title=?, authors=?, venue=?, year=?, published=?, url=? WHERE id=?`,
      [
        next.source,
        next.sourceId,
        next.title,
        toJson(next.authors),
        next.venue,
        next.year,
        next.published,
        next.url,
        paperId,
      ],
    );
    const saved = await one(`SELECT * FROM papers WHERE id=?`, [paperId]);
    return { ok: true, paper: saved ? paperFrom(saved) : next };
  };

  const getClaim = async (claimId: string): Promise<ClaimRecord | null> => {
    const row = await one(`SELECT * FROM claims WHERE id=?`, [claimId]);
    return row ? claimFrom(row) : null;
  };

  return {
    /* ------------------------------------------------------------ projects */

    async createProject(input: NewProject): Promise<ProjectRecord> {
      const id = newId();
      const scope: ProjectScope = {
        question: input.scope?.question ?? input.question,
        include: input.scope?.include ?? [],
        exclude: input.scope?.exclude ?? [],
      };
      const budget: ProjectBudget = {
        tokensPerFlowK: input.budget?.tokensPerFlowK ?? 0,
        digestPapers: input.budget?.digestPapers ?? 0,
        councilIdeas: input.budget?.councilIdeas ?? 0,
      };
      const createdAt = Date.now();
      await run(
        `INSERT INTO projects (id, name, question, scope, budget, created_at, last_run) VALUES (?,?,?,?,?,?,?)`,
        [id, input.name, input.question, toJson(scope), toJson(budget), createdAt, "{}"],
      );
      return { id, name: input.name, question: input.question, scope, budget, createdAt, lastRun: {} };
    },

    async getProject(projectId: string): Promise<ProjectRecord | null> {
      const row = await one(`SELECT * FROM projects WHERE id=?`, [projectId]);
      return row ? projectFrom(row) : null;
    },

    async listProjects(): Promise<ProjectRecord[]> {
      return (await rows(`SELECT * FROM projects ORDER BY created_at DESC`)).map(projectFrom);
    },

    async setLastRun(projectId: string, flow: string, summary: string): Promise<void> {
      const row = await one(`SELECT last_run FROM projects WHERE id=?`, [projectId]);
      if (!row) {
        return;
      }
      const runs = lastRunFrom(row);
      runs[flow] = { at: Date.now(), summary };
      await run(`UPDATE projects SET last_run=? WHERE id=?`, [toJson(runs), projectId]);
    },

    async setBudget(projectId: string, budget: Partial<ProjectBudget>): Promise<void> {
      const row = await one(`SELECT budget FROM projects WHERE id=?`, [projectId]);
      if (!row) {
        return;
      }
      await run(`UPDATE projects SET budget=? WHERE id=?`, [toJson({ ...budgetFrom(row), ...budget }), projectId]);
    },

    async setScope(projectId: string, scope: Partial<ProjectScope>): Promise<void> {
      const row = await one(`SELECT question, scope FROM projects WHERE id=?`, [projectId]);
      if (!row) {
        return;
      }
      await run(`UPDATE projects SET scope=? WHERE id=?`, [toJson({ ...scopeFrom(row), ...scope }), projectId]);
    },

    /* ------------------------------------------------------- watch profile */

    async getWatchProfile(projectId: string): Promise<WatchProfile | null> {
      const row = await one(`SELECT * FROM watch_profile WHERE project_id=?`, [projectId]);
      return row ? watchProfileFrom(row) : null;
    },

    async updateWatchProfile(projectId: string, patch: Partial<WatchProfile>): Promise<WatchProfile> {
      const row = await one(`SELECT * FROM watch_profile WHERE project_id=?`, [projectId]);
      const current = row ? watchProfileFrom(row) : emptyWatchProfile(projectId);
      const next: WatchProfile = { ...current, ...patch, projectId };
      await run(
        `REPLACE INTO watch_profile
           (project_id, keywords, arxiv_categories, seed_papers, core_papers, followed_authors, venues, last_daily, last_weekly)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          projectId,
          toJson(next.keywords),
          toJson(next.arxivCategories),
          toJson(next.seedPapers),
          toJson(next.corePapers),
          toJson(next.followedAuthors),
          toJson(next.venues),
          next.lastDaily,
          next.lastWeekly,
        ],
      );
      return next;
    },

    /* --------------------------------------------------- papers, keynotes */

    upsertPaper,
    fixPaper,

    async getPapers(projectId: string): Promise<PaperRecord[]> {
      return (await rows(`SELECT * FROM papers WHERE project_id=? ORDER BY title`, [projectId])).map(paperFrom);
    },

    async getPaper(paperId: string): Promise<PaperRecord | null> {
      const row = await one(`SELECT * FROM papers WHERE id=?`, [paperId]);
      return row ? paperFrom(row) : null;
    },

    async markAddedToLibrary(paperId: string, itemKey = ""): Promise<void> {
      await run(`UPDATE papers SET added_to_library=1, item_key=? WHERE id=?`, [itemKey, paperId]);
    },

    async clearLibraryLink(paperId: string): Promise<void> {
      await run(`UPDATE papers SET added_to_library=0, item_key='' WHERE id=?`, [paperId]);
    },

    async putKeynote(projectId: string, input: KeynoteInput): Promise<KeynoteRecord> {
      const paper = await upsertPaper(projectId, input.paper);
      const existing = await one(`SELECT id FROM keynotes WHERE paper_id=?`, [paper.id]);
      const id = existing ? String(existing.id) : newId();
      const record: KeynoteRecord = {
        id,
        paperId: paper.id,
        contributions: input.contributions,
        method: input.method,
        experiments: input.experiments,
        assumptions: input.assumptions,
        limitations: input.limitations,
        pages: input.pages ?? [],
        writtenAt: Date.now(),
      };
      await run(
        `REPLACE INTO keynotes
           (id, project_id, paper_id, contributions, method, experiments, assumptions, limitations, pages, written_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          projectId,
          paper.id,
          record.contributions,
          record.method,
          record.experiments,
          record.assumptions,
          record.limitations,
          toJson(record.pages),
          record.writtenAt,
        ],
      );
      return record;
    },

    async getKeynotes(projectId: string, paperIds?: string[], since?: number): Promise<KeynoteRecord[]> {
      const window = since && since > 0 ? since : 0;
      if (paperIds && paperIds.length) {
        const holes = paperIds.map(() => "?").join(",");
        return (
          await rows(`SELECT * FROM keynotes WHERE project_id=? AND paper_id IN (${holes}) AND written_at>=?`, [
            projectId,
            ...paperIds,
            window,
          ])
        ).map(keynoteFrom);
      }
      return (
        await rows(`SELECT * FROM keynotes WHERE project_id=? AND written_at>=?`, [projectId, window])
      ).map(keynoteFrom);
    },

    async getClusters(projectId: string): Promise<Cluster[]> {
      const row = await one(`SELECT json FROM clusters WHERE project_id=?`, [projectId]);
      return row ? clustersFrom(row.json) : [];
    },

    async putClusters(projectId: string, clusters: Cluster[]): Promise<void> {
      await run(`REPLACE INTO clusters (project_id, json, updated_at) VALUES (?,?,?)`, [
        projectId,
        toJson(clusters),
        Date.now(),
      ]);
    },

    /* ------------------------------------------------- claims, evidence */

    async proposeClaim(projectId: string, text: string, section: string): Promise<ClaimRecord> {
      const claim: ClaimRecord = { id: newId(), projectId, text, status: "proposed", section };
      await run(`INSERT INTO claims (id, project_id, text, status, section) VALUES (?,?,?,?,?)`, [
        claim.id,
        projectId,
        text,
        claim.status,
        section,
      ]);
      return claim;
    },

    async markClaim(
      claimId: string,
      status: ClaimStatus,
      evidence: EvidenceInput[],
    ): Promise<{ claim: ClaimRecord; evidence: EvidenceRecord[] }> {
      const claim = await getClaim(claimId);
      if (!claim) {
        throw new Error(`No claim with id ${claimId}.`);
      }
      const saved: EvidenceRecord[] = [];
      await db.executeTransaction(async () => {
        await run(`UPDATE claims SET status=? WHERE id=?`, [status, claimId]);
        for (const entry of evidence) {
          let paperId = entry.paperId ?? "";
          if (!paperId && entry.paperSource && entry.paperSourceId) {
            const row = await one(`SELECT id FROM papers WHERE project_id=? AND source=? AND source_id=?`, [
              claim.projectId,
              entry.paperSource,
              entry.paperSourceId,
            ]);
            paperId = row ? String(row.id) : "";
          }
          const record: EvidenceRecord = {
            id: newId(),
            claimId,
            paperId,
            quote: entry.quote,
            page: entry.page ?? null,
            locator: entry.locator ?? "",
          };
          await run(`INSERT INTO evidence (id, claim_id, paper_id, quote, page, locator) VALUES (?,?,?,?,?,?)`, [
            record.id,
            claimId,
            paperId,
            record.quote,
            record.page,
            record.locator,
          ]);
          saved.push(record);
        }
      });
      return { claim: { ...claim, status }, evidence: saved };
    },

    async getClaims(projectId: string, status?: ClaimStatus): Promise<ClaimRecord[]> {
      if (status) {
        return (await rows(`SELECT * FROM claims WHERE project_id=? AND status=?`, [projectId, status])).map(claimFrom);
      }
      return (await rows(`SELECT * FROM claims WHERE project_id=?`, [projectId])).map(claimFrom);
    },

    async getEvidence(claimId: string): Promise<EvidenceRecord[]> {
      return (await rows(`SELECT * FROM evidence WHERE claim_id=?`, [claimId])).map(evidenceFrom);
    },

    /* --------------------------------------------------- watching flows */

    async writeCandidates(
      projectId: string,
      runAt: number,
      items: CandidateInput[],
      flow: string,
    ): Promise<CandidateRecord[]> {
      const written: CandidateRecord[] = [];
      for (const item of items) {
        const paper = await upsertPaper(projectId, item.paper);
        const record: CandidateRecord = {
          id: newId(),
          projectId,
          paperId: paper.id,
          score: item.score,
          relevance: item.relevance,
          quality: item.quality,
          signal: item.signal,
          reason: item.reason,
          label: item.label,
          flow,
          runAt,
        };
        await run(
          `INSERT INTO candidates (id, project_id, paper_id, score, relevance, quality, signal, reason, label, flow, run_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [
            record.id,
            projectId,
            paper.id,
            record.score,
            record.relevance,
            record.quality,
            record.signal,
            record.reason,
            record.label,
            flow,
            runAt,
          ],
        );
        written.push(record);
      }
      return written;
    },

    /**
     * Every scored row, newest run first. No flow filter here on purpose: this
     * is what a scout reads to find out which papers it has already judged, and
     * a paper judged by the weekly flow is still judged. Only the window cares
     * which flow wrote a row.
     */
    async getCandidates(projectId: string, since?: number): Promise<CandidateRecord[]> {
      const sql = `SELECT * FROM candidates WHERE project_id=?${since ? " AND run_at>=?" : ""} ORDER BY run_at DESC, score DESC`;
      const params = since ? [projectId, since] : [projectId];
      return (await rows(sql, params)).map(candidateFrom);
    },

    /* ------------------------------------------------------ venue sweeps */

    /**
     * Records what a sweep learned about a venue: the venue's own totals, and
     * the words this sweep spent looking.
     *
     * The counts are overwritten and the words are added to. A venue's totals
     * are a fact about the conference, so the newest reading wins; the words
     * are a history of what has been tried, and a sweep that forgot the
     * earlier ones would send the next one over the same ground. Counts of 0
     * are taken as "this sweep did not say" and leave what is stored alone --
     * losing 6644 because one run could not read the first line is worse than
     * having no number at all.
     */
    async recordVenueSweep(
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
    ): Promise<VenueSweepRecord | null> {
      const name = venue.trim();
      if (!name) {
        return null;
      }
      const row = await one(`SELECT * FROM venue_sweeps WHERE project_id=? AND venue=?`, [projectId, name]);
      const held = row ? venueSweepFrom(row) : null;
      const record = mergeVenueSweep(projectId, name, held, input, Date.now());
      await run(
        `INSERT INTO venue_sweeps (project_id, venue, accepted, oral, spotlight, poster, words, sweeps, last_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT (project_id, venue) DO UPDATE SET
           accepted=excluded.accepted, oral=excluded.oral, spotlight=excluded.spotlight,
           poster=excluded.poster, words=excluded.words, sweeps=excluded.sweeps, last_at=excluded.last_at`,
        [
          projectId,
          record.venue,
          record.accepted,
          record.oral,
          record.spotlight,
          record.poster,
          toJson(record.words),
          record.sweeps,
          record.lastAt,
        ],
      );
      return record;
    },

    async getVenueSweeps(projectId: string): Promise<VenueSweepRecord[]> {
      return (await rows(`SELECT * FROM venue_sweeps WHERE project_id=? ORDER BY last_at DESC`, [projectId])).map(
        venueSweepFrom,
      );
    },

    /**
     * The rows of one venue this project already holds, by `source_id`.
     *
     * Only papers the venue's own program produced: `source = "venue"`. An
     * arXiv row carries a `venue` field too, often the conference it is
     * *hoping* for, and treating one of those as covered ground would hide a
     * paper the venue has just accepted -- the opposite of the point.
     *
     * Which venue a row belongs to is read the way `venueFolderName` reads it:
     * `papers.venue` first, then the venue half of the label ADR-0010 put on
     * the paper. The match is on the venue's full label, "ICML 2026", so one
     * year of a conference never hides another's.
     */
    async heldVenueRows(projectId: string, venue: string): Promise<{ sourceId: string; label: string }[]> {
      const wanted = venue.trim().toLowerCase();
      if (!wanted) {
        return [];
      }
      const held = await rows(`SELECT source_id, venue, label FROM papers WHERE project_id=? AND source=?`, [
        projectId,
        VENUE_SOURCE,
      ]);
      return held
        .filter((row) => {
          const label = String(row.label ?? "");
          const name = String(row.venue ?? "").trim() || venueFromLabel(label).trim();
          return name.toLowerCase() === wanted;
        })
        .map((row) => ({ sourceId: String(row.source_id ?? ""), label: String(row.label ?? "") }))
        .filter((row) => !!row.sourceId);
    },

    /**
     * One run only. A candidate is one paper's score in one scoring run, and
     * the gate that drops a row is judging the run that just happened; the
     * older runs are the record of what was thought then, and rewriting those
     * would make the history lie.
     *
     * `inRun` is the run Paperly started, passed down from the flow. Without
     * it this falls back to the project's newest run, which was the only
     * answer available before flows were recorded -- and which is wrong as
     * soon as two flows run close together, because the newest run of the
     * project need not belong to the flow whose gate is asking.
     */
    async dropCandidate(projectId: string, paperId: string, inRun?: number): Promise<boolean> {
      const runAt = inRun ?? (await newestRunOf(projectId));
      if (!runAt) {
        return false;
      }
      const row = await one(`SELECT id FROM candidates WHERE project_id=? AND paper_id=? AND run_at=?`, [
        projectId,
        paperId,
        runAt,
      ]);
      if (!row) {
        return false;
      }
      await run(`DELETE FROM candidates WHERE id=?`, [String(row.id)]);
      return true;
    },

    async updateCandidate(
      projectId: string,
      paperId: string,
      patch: Partial<Pick<CandidateRecord, "score" | "relevance" | "quality" | "signal" | "reason" | "label">>,
      inRun?: number,
    ): Promise<CandidateRecord | null> {
      const runAt = inRun ?? (await newestRunOf(projectId));
      if (!runAt) {
        return null;
      }
      const row = await one(`SELECT * FROM candidates WHERE project_id=? AND paper_id=? AND run_at=?`, [
        projectId,
        paperId,
        runAt,
      ]);
      if (!row) {
        return null;
      }
      const current = candidateFrom(row);
      const next: CandidateRecord = { ...current, ...patch };
      await run(
        `UPDATE candidates SET score=?, relevance=?, quality=?, signal=?, reason=?, label=? WHERE id=?`,
        [next.score, next.relevance, next.quality, next.signal, next.reason, next.label, next.id],
      );
      return next;
    },

    /* ------------------------------------------------------ scoring runs */

    async startScoringRun(projectId: string, flow: string, runAt: number): Promise<void> {
      await run(
        `REPLACE INTO scoring_runs (project_id, flow, run_at, ended_at, status) VALUES (?,?,?,?,?)`,
        [projectId, flow, runAt, null, "running"],
      );
    },

    async endScoringRun(
      projectId: string,
      flow: string,
      runAt: number,
      status: ScoringRun["status"],
      endedAt: number,
    ): Promise<void> {
      await run(
        `UPDATE scoring_runs SET status=?, ended_at=? WHERE project_id=? AND flow=? AND run_at=?`,
        [status, endedAt, projectId, flow, runAt],
      );
    },

    async getScoringRuns(projectId: string): Promise<ScoringRun[]> {
      return (
        await rows(`SELECT * FROM scoring_runs WHERE project_id=? ORDER BY run_at DESC`, [projectId])
      ).map(scoringRunFrom);
    },

    async recordFeedback(projectId: string, paperId: string, kept: boolean): Promise<void> {
      await run(`REPLACE INTO feedback (project_id, paper_id, kept, at) VALUES (?,?,?,?)`, [
        projectId,
        paperId,
        kept ? 1 : 0,
        Date.now(),
      ]);
    },

    /**
     * Takes the verdict back, rather than replacing it with the other one.
     *
     * "I kept this and I was wrong" and "this is not for me" are different
     * answers: the second is a negative example the next recommendation call
     * is trained on, and a mind changed about one paper should not quietly
     * become a standing instruction about papers like it. Undo returns the row
     * to undecided and puts both buttons back, so the user says what they now
     * mean rather than Paperly guessing.
     */
    async clearFeedback(projectId: string, paperId: string): Promise<void> {
      await run(`DELETE FROM feedback WHERE project_id=? AND paper_id=?`, [projectId, paperId]);
    },

    async getNegativeIds(projectId: string): Promise<string[]> {
      return (
        await rows(
          `SELECT papers.source_id AS source_id FROM feedback
             JOIN papers ON papers.id = feedback.paper_id
            WHERE feedback.project_id=? AND feedback.kept=0`,
          [projectId],
        )
      ).map((row) => String(row.source_id));
    },

    async getPositiveIds(projectId: string): Promise<string[]> {
      return (
        await rows(
          `SELECT papers.source_id AS source_id FROM feedback
             JOIN papers ON papers.id = feedback.paper_id
            WHERE feedback.project_id=? AND feedback.kept=1`,
          [projectId],
        )
      ).map((row) => String(row.source_id));
    },

    /* ------------------------------------------------------ gaps, ideas */

    async putGaps(
      projectId: string,
      gaps: Array<{ text: string; evidence?: string[]; confidence?: number }>,
    ): Promise<GapRecord[]> {
      const written: GapRecord[] = [];
      for (const gap of gaps) {
        const record: GapRecord = {
          id: newId(),
          projectId,
          text: gap.text,
          evidence: gap.evidence ?? [],
          confidence: gap.confidence ?? 0,
        };
        await run(`INSERT INTO gaps (id, project_id, text, evidence, confidence) VALUES (?,?,?,?,?)`, [
          record.id,
          projectId,
          record.text,
          toJson(record.evidence),
          record.confidence,
        ]);
        written.push(record);
      }
      return written;
    },

    async getGaps(projectId: string): Promise<GapRecord[]> {
      return (await rows(`SELECT * FROM gaps WHERE project_id=? ORDER BY confidence DESC`, [projectId])).map(gapFrom);
    },

    async putIdea(projectId: string, text: string, status?: IdeaStatus): Promise<IdeaRecord> {
      const idea: IdeaRecord = {
        id: newId(),
        projectId,
        text,
        status: status ?? "proposed",
        createdAt: Date.now(),
      };
      await run(`INSERT INTO ideas (id, project_id, text, status, created_at) VALUES (?,?,?,?,?)`, [
        idea.id,
        projectId,
        text,
        idea.status,
        idea.createdAt,
      ]);
      return idea;
    },

    async getIdeas(projectId: string, status?: IdeaStatus): Promise<IdeaRecord[]> {
      if (status) {
        return (
          await rows(`SELECT * FROM ideas WHERE project_id=? AND status=? ORDER BY created_at`, [projectId, status])
        ).map(ideaFrom);
      }
      return (await rows(`SELECT * FROM ideas WHERE project_id=? ORDER BY created_at`, [projectId])).map(ideaFrom);
    },

    async setIdeaStatus(ideaId: string, status: IdeaStatus): Promise<void> {
      await run(`UPDATE ideas SET status=? WHERE id=?`, [status, ideaId]);
    },

    async addDeadEnd(projectId: string, ideaId: string, reason: string): Promise<DeadEndRecord> {
      const record: DeadEndRecord = { id: newId(), projectId, ideaId, reason, createdAt: Date.now() };
      await db.executeTransaction(async () => {
        await run(`INSERT INTO dead_ends (id, project_id, idea_id, reason, created_at) VALUES (?,?,?,?,?)`, [
          record.id,
          projectId,
          ideaId,
          reason,
          record.createdAt,
        ]);
        // A dead end is the reason an idea is dead: recording one without
        // marking the idea would let the next round propose it again.
        await run(`UPDATE ideas SET status='dead' WHERE id=?`, [ideaId]);
      });
      return record;
    },

    async getDeadEnds(projectId: string): Promise<DeadEndRecord[]> {
      return (await rows(`SELECT * FROM dead_ends WHERE project_id=? ORDER BY created_at`, [projectId])).map(
        deadEndFrom,
      );
    },

    /* --------------------------------------------------------- council */

    async postForum(
      projectId: string,
      post: { ideaId: string; round: number; role: string; body: string; evidence?: string[] },
    ): Promise<ForumPost> {
      const record: ForumPost = {
        id: newId(),
        projectId,
        ideaId: post.ideaId,
        round: post.round,
        role: post.role,
        body: post.body,
        evidence: post.evidence ?? [],
        at: Date.now(),
      };
      await run(
        `INSERT INTO forum_posts (id, project_id, idea_id, round, role, body, evidence, at) VALUES (?,?,?,?,?,?,?,?)`,
        [record.id, projectId, record.ideaId, record.round, record.role, record.body, toJson(record.evidence), record.at],
      );
      return record;
    },

    async getForum(projectId: string, ideaId?: string): Promise<ForumPost[]> {
      if (ideaId) {
        return (
          await rows(`SELECT * FROM forum_posts WHERE project_id=? AND idea_id=? ORDER BY round, at`, [
            projectId,
            ideaId,
          ])
        ).map(forumPostFrom);
      }
      return (await rows(`SELECT * FROM forum_posts WHERE project_id=? ORDER BY round, at`, [projectId])).map(
        forumPostFrom,
      );
    },

    async setElo(projectId: string, ideaId: string, rating: number): Promise<void> {
      await run(`REPLACE INTO elo (project_id, idea_id, rating) VALUES (?,?,?)`, [projectId, ideaId, rating]);
    },

    async getRanking(projectId: string): Promise<Ranking[]> {
      const found = await rows(
        `SELECT ideas.id AS id, ideas.text AS text, ideas.status AS status, elo.rating AS rating
           FROM ideas LEFT JOIN elo ON elo.idea_id = ideas.id AND elo.project_id = ideas.project_id
          WHERE ideas.project_id=?`,
        [projectId],
      );
      return found
        .map((row) => ({
          ideaId: String(row.id),
          text: String(row.text ?? ""),
          rating: row.rating === null || row.rating === undefined ? DEFAULT_ELO : Number(row.rating),
          status: String(row.status) as IdeaStatus,
        }))
        .sort((a, b) => b.rating - a.rating);
    },

    /* ----------------------------------------------------- experiments */

    async putPlan(
      projectId: string,
      ideaId: string,
      config: Record<string, unknown>,
      seed: number,
    ): Promise<ExperimentRecord> {
      const record: ExperimentRecord = {
        id: newId(),
        projectId,
        ideaId,
        config,
        seed,
        metric: {},
        tracePath: "",
        status: "planned",
      };
      await run(
        `INSERT INTO experiments (id, project_id, idea_id, config, seed, metric, trace_path, status)
         VALUES (?,?,?,?,?,?,?,?)`,
        [record.id, projectId, ideaId, toJson(config), seed, "{}", "", record.status],
      );
      return record;
    },

    async logExperiment(
      experimentId: string,
      patch: { metric?: Record<string, unknown>; tracePath?: string; status?: ExperimentStatus },
    ): Promise<void> {
      const row = await one(`SELECT * FROM experiments WHERE id=?`, [experimentId]);
      if (!row) {
        throw new Error(`No experiment with id ${experimentId}.`);
      }
      const current = experimentFrom(row);
      await run(`UPDATE experiments SET metric=?, trace_path=?, status=? WHERE id=?`, [
        toJson(patch.metric ? { ...current.metric, ...patch.metric } : current.metric),
        patch.tracePath ?? current.tracePath,
        patch.status ?? current.status,
        experimentId,
      ]);
    },

    async getExperiments(projectId: string): Promise<ExperimentRecord[]> {
      return (await rows(`SELECT * FROM experiments WHERE project_id=?`, [projectId])).map(experimentFrom);
    },

    async setChampion(projectId: string, ideaId: string): Promise<void> {
      await db.executeTransaction(async () => {
        // One champion at a time: the previous one goes back to the pool rather
        // than staying "chosen" beside its successor.
        await run(`UPDATE ideas SET status='proposed' WHERE project_id=? AND status='chosen' AND id<>?`, [
          projectId,
          ideaId,
        ]);
        await run(`UPDATE ideas SET status='chosen' WHERE project_id=? AND id=?`, [projectId, ideaId]);
      });
    },

    /* ------------------------------------------------------- decisions */

    async recordDecision(
      projectId: string,
      kind: string,
      payload: Record<string, unknown>,
      decidedBy: "user" | "coordinator",
    ): Promise<DecisionRecord> {
      const record: DecisionRecord = { id: newId(), projectId, kind, payload, decidedBy, decidedAt: Date.now() };
      await run(
        `INSERT INTO decisions (id, project_id, kind, payload, decided_by, decided_at) VALUES (?,?,?,?,?,?)`,
        [record.id, projectId, kind, toJson(payload), decidedBy, record.decidedAt],
      );
      return record;
    },

    async getDecisions(projectId: string): Promise<DecisionRecord[]> {
      return (await rows(`SELECT * FROM decisions WHERE project_id=? ORDER BY decided_at DESC`, [projectId])).map(
        decisionFrom,
      );
    },

    /* ------------------------------------------------------ embeddings */

    async putEmbedding(row: EmbeddingRow): Promise<void> {
      await run(`REPLACE INTO embeddings (ref_type, ref_id, vec) VALUES (?,?,?)`, [
        row.refType,
        row.refId,
        encodeVector(row.vector),
      ]);
    },

    async getEmbeddings(refType: string, refIds?: string[]): Promise<EmbeddingRow[]> {
      const found = refIds?.length
        ? await rows(`SELECT * FROM embeddings WHERE ref_type=? AND ref_id IN (${refIds.map(() => "?").join(",")})`, [
            refType,
            ...refIds,
          ])
        : await rows(`SELECT * FROM embeddings WHERE ref_type=?`, [refType]);
      return found.map((row) => ({
        refType: String(row.ref_type),
        refId: String(row.ref_id),
        vector: decodeVector(row.vec),
      }));
    },

    async nearest(refType: string, vector: number[], limit: number): Promise<Neighbour[]> {
      const found = await rows(`SELECT ref_id, vec FROM embeddings WHERE ref_type=?`, [refType]);
      return found
        .map((row) => ({ refId: String(row.ref_id), similarity: cosine(vector, decodeVector(row.vec)) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, Math.max(0, limit));
    },

    /* -------------------------------------------------------- lifecycle */

    async close(): Promise<void> {
      opening = null;
      await db.closeDatabase(false);
    },
  };
}

/**
 * The one open connection, as a promise: two flows asking at once must not each
 * create the file and run the schema.
 */
let opening: Promise<ResearchStateStore> | null = null;

export async function openResearchStore(): Promise<ResearchStateStore> {
  if (!opening) {
    opening = (async () => {
      const path = researchStorePath();
      await IOUtils.makeDirectory(PathUtils.parent(path) as string, {
        createAncestors: true,
        ignoreExisting: true,
      });
      const db = new Zotero.DBConnection(path) as unknown as _ZoteroTypes.DB;
      for (const statement of RESEARCH_SCHEMA) {
        await db.queryAsync(statement);
      }
      for (const statement of RESEARCH_MIGRATIONS) {
        try {
          await db.queryAsync(statement);
        } catch (error) {
          if (!alreadyApplied(error instanceof Error ? error.message : String(error))) {
            throw error;
          }
        }
      }
      return createStore(db);
    })().catch((error) => {
      // A failed open must not be cached, or the studio stays broken until restart.
      opening = null;
      throw error;
    });
  }
  return opening;
}
