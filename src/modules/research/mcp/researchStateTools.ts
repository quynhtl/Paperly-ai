// The `research-state` MCP server: the Coordinator's memory, and its one gate.
//
// Everything a flow learns is written here and read back by the next flow, so a
// digest does not re-score what yesterday scored and a draft cites only claims
// something verified. None of it touches the user's library -- which is why
// these writes need no permission -- and anything that does leave the state goes
// through `request_approval`, which blocks until the user answers in the studio
// window, exactly as `add_note` does in the reader chat.
//
// No Zotero here: the tests load this file straight into Node and drive it
// against a fake store, so only erasable TypeScript, and the one value import
// is a pure module that reaches nothing either (`paperIdentity`, shared with
// the half that files a paper in the library, so the two cannot disagree about
// what a paper's arXiv id or DOI is).

import { paperIdentity } from "../libraryPlan";
import type {
  ApprovalKind,
  ClaimStatus,
  ExperimentStatus,
  IdeaStatus,
  PaperRecord,
  PaperSource,
} from "../types";
import type { McpHost, McpTool, McpToolResult } from "../../agent/mcpProtocol";
import type {
  CandidateInput,
  Cluster,
  EvidenceInput,
  ResearchStateStore,
  ResearchToolContext,
  ResearchToolDependencies,
} from "./storeApi";

/** A result the CLI has to read back to a model: short enough to be read. */
const RESULT_LIMIT = 4000;

/**
 * One experiment plan, read before running it, is the exception to
 * RESULT_LIMIT: it is a contract, not a summary. Shortening it does not cost
 * the model a detail, it costs the run its design.
 */
const PLAN_LIMIT = 12000;

/**
 * The other exception: the list a scout reads to find out what it has already
 * judged. Cut that one and nothing says so where it matters -- the scout simply
 * does not see the older papers, scores them again, and the digest repeats
 * itself. Measured on the second daily run of a real project: RESULT_LIMIT left
 * room for ten rows out of twenty-nine, and the scout reported it could not
 * tell whether its thirteen were repeats.
 *
 * Long for a tool result, still small against a flow: 16000 characters is about
 * 4k tokens out of the 400k a flow is given.
 */
const DEDUP_LIMIT = 16000;

/**
 * The lists in types.ts, repeated rather than imported: importing them would
 * give this file a runtime, which is what keeps it testable under Node. The
 * annotations are the guard -- dropping a kind or a status upstream fails the
 * build here.
 */
const APPROVAL_KIND_NAMES: ApprovalKind[] = [
  "scope",
  "budget",
  "add_to_library",
  "add_note",
  "choose_idea",
  "run_experiment",
  "write_file",
  "submit",
];
const CLAIM_STATUS_NAMES: ClaimStatus[] = ["proposed", "verified", "flagged"];
const IDEA_STATUS_NAMES: IdeaStatus[] = ["proposed", "chosen", "dead"];
const EXPERIMENT_STATUS_NAMES: ExperimentStatus[] = ["planned", "running", "done", "failed"];
const PAPER_SOURCE_NAMES: PaperSource[] = ["arxiv", "s2", "openreview", "venue", "hf", "library", "manual"];

/* ------------------------------------------------------------- arguments */

/**
 * Every bad argument leaves through here. The dispatcher turns it into
 * `{isError: true}` with this text, because a model can act on a sentence and
 * cannot act on a stack trace.
 */
function fail(message: string): never {
  throw new Error(message);
}

function reasonOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function requiredText(args: Record<string, unknown>, name: string): string {
  const value = trimmed(args[name]);
  if (!value) {
    fail(`"${name}" is required and must be a non-empty string.`);
  }
  return value;
}

/**
 * A string kept exactly as it came. Every other accessor trims, which is right
 * for a title or an id and wrong for a file: a script's leading indentation and
 * its final newline are part of it, and trimming them writes a different file
 * from the one the model sent.
 */
function requiredBody(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || !value.trim()) {
    fail(`"${name}" is required and must be a non-empty string.`);
  }
  return value as string;
}

function optionalText(args: Record<string, unknown>, name: string): string | undefined {
  const value = trimmed(args[name]);
  return value || undefined;
}

function optionalNumber(args: Record<string, unknown>, name: string): number | undefined {
  const value = args[name];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(`"${name}" must be a number.`);
  }
  return value;
}

/**
 * checkToolArguments only checks strings, numbers and booleans, so arrays and
 * objects arrive unexamined: these four do the rest of the work.
 */
function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) {
    fail(`"${what}" must be an array.`);
  }
  return value;
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`"${what}" must be an object with named fields.`);
  }
  return value as Record<string, unknown>;
}

function asStringList(value: unknown, what: string): string[] {
  return asArray(value, what).map((entry, index) => {
    if (typeof entry !== "string") {
      fail(`"${what}[${index}]" must be a string.`);
    }
    return entry.trim();
  });
}

function asNumberList(value: unknown, what: string): number[] {
  return asArray(value, what).map((entry, index) => {
    if (typeof entry !== "number" || !Number.isFinite(entry)) {
      fail(`"${what}[${index}]" must be a number.`);
    }
    return entry;
  });
}

function optionalStringList(args: Record<string, unknown>, name: string): string[] | undefined {
  return args[name] === undefined || args[name] === null ? undefined : asStringList(args[name], name);
}

function oneOf<T extends string>(value: unknown, allowed: T[], what: string): T {
  const text = trimmed(value);
  if (!allowed.includes(text as T)) {
    fail(`"${what}" must be one of: ${allowed.join(", ")}.`);
  }
  return text as T;
}

function fieldText(source: Record<string, unknown>, key: string, what: string): string {
  const value = trimmed(source[key]);
  if (!value) {
    fail(`"${what}.${key}" is required and must be a non-empty string.`);
  }
  return value;
}

function fieldNumber(source: Record<string, unknown>, key: string, what: string): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(`"${what}.${key}" is required and must be a number.`);
  }
  return value;
}

/**
 * A publication date kept only when it is one, and always in the same shape.
 *
 * Sources disagree: arXiv gives a full timestamp, Semantic Scholar a date or
 * nothing, Hugging Face a day, OpenReview milliseconds. A model passing any of
 * them on would put four spellings of the same thing in one column, and a
 * digest would show them side by side. Anything that is not a year, a month or
 * a day is dropped rather than stored, because a date nobody can parse is worse
 * in a column than an empty one.
 */
export function normalizePublished(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Milliseconds since the epoch, which is what OpenReview reports.
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  }
  if (typeof value !== "string") {
    return "";
  }
  const text = value.trim().replace(/\//g, "-");
  const match = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(text);
  if (!match) {
    return "";
  }
  const [, year, month, day] = match;
  const yearNumber = Number(year);
  if (yearNumber < 1800 || yearNumber > 2200) {
    return "";
  }
  if (!month) {
    return year;
  }
  const monthNumber = Number(month);
  if (monthNumber < 1 || monthNumber > 12) {
    return year;
  }
  const padded = `${year}-${String(monthNumber).padStart(2, "0")}`;
  if (!day) {
    return padded;
  }
  const dayNumber = Number(day);
  if (dayNumber < 1 || dayNumber > 31) {
    return padded;
  }
  return `${padded}-${String(dayNumber).padStart(2, "0")}`;
}

/** The flat paper fields the paper-shaped tools share. */
function paperFrom(source: Record<string, unknown>, what: string) {
  const year = source.year;
  const published = normalizePublished(source.published);
  return {
    source: oneOf(source.source, PAPER_SOURCE_NAMES, `${what}.source`),
    sourceId: fieldText(source, "source_id", what),
    title: fieldText(source, "title", what),
    authors: source.authors === undefined || source.authors === null ? [] : asStringList(source.authors, `${what}.authors`),
    venue: trimmed(source.venue),
    // The same `label` the candidate row carries ("oral@ICML 2026"), kept on
    // the paper as well. A candidate belongs to one run; the paper outlives it,
    // and a venue's decision is the paper's, not the run's.
    label: trimmed(source.label),
    // A date carries the year, so a model that gives one need not give both.
    year:
      typeof year === "number" && Number.isFinite(year)
        ? year
        : published
          ? Number(published.slice(0, 4))
          : null,
    published,
    url: trimmed(source.url),
  };
}

/**
 * The project a call is about: the argument the model passed, then the project
 * the flow was started for, then whatever the window has selected.
 */
function projectOf(
  args: Record<string, unknown>,
  context: ResearchToolContext,
  deps: ResearchToolDependencies,
): string {
  const explicit = trimmed(args.project_id);
  if (explicit) {
    return explicit;
  }
  if (context.projectId) {
    return context.projectId;
  }
  const current = deps.currentProjectId();
  if (current) {
    return current;
  }
  fail(
    "No project to work in. Call list_projects and pass the id you want as project_id, " +
      "or create one with create_project.",
  );
}

/* --------------------------------------------------------------- results */

/** One list, cut at the budget with the count of what was left out. */
function listResult(
  header: string,
  entries: string[],
  empty: string,
  limit = RESULT_LIMIT,
): McpToolResult {
  if (!entries.length) {
    return { text: empty };
  }
  const shown: string[] = [];
  let used = header.length + 1;
  for (const entry of entries) {
    if (used + entry.length + 1 > limit - 140) {
      break;
    }
    shown.push(entry);
    used += entry.length + 1;
  }
  const cut = entries.length - shown.length;
  const lines = header ? [header, ...shown] : [...shown];
  if (cut) {
    lines.push(`(${cut} more not shown: ask for them with a narrower filter, or in batches.)`);
  }
  return { text: lines.join("\n") };
}

function cap(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}… (cut)` : text;
}

/**
 * Which watch-profile timestamp a finished flow moves, if any.
 *
 * There were two records of when a flow last ran, and they never met:
 * `project.lastRun[flow]`, which `set_last_run` wrote, and the watch profile's
 * `lastDaily` / `lastWeekly`, which only `update_watch_profile` wrote with an
 * explicit argument. Every flow file tells the coordinator to finish with
 * `set_last_run`; it did, and `get_watch_profile` -- the first thing a watching
 * flow reads, and what decides the `since` window -- still answered "never" on
 * the second daily run of the same project.
 *
 * Spelling is taken loosely on purpose. The flow name arrives as free text from
 * a model, and a near-miss here costs the next run its starting point without
 * anything failing.
 */
export function watchStampFor(flow: string): "lastDaily" | "lastWeekly" | null {
  const name = flow.trim().toLowerCase().replace(/^\//, "").replace(/_/g, "-");
  if (name === "daily-digest" || name === "daily") {
    return "lastDaily";
  }
  if (name === "weekly-citations" || name === "weekly") {
    return "lastWeekly";
  }
  return null;
}

/**
 * The form of a paper's id that the scholar tools understand, or null when this
 * paper has none.
 *
 * The watch profile holds seed and core papers as ids of *this* state, because
 * that is what every other state tool takes. Semantic Scholar has never heard
 * of them: a real run passed them straight through and got "Semantic Scholar
 * does not know that id" with nothing to try next, because no tool turns one
 * into the other. `get_watch_profile` now prints both.
 */
/**
 * The id Semantic Scholar would take for this paper, or null if there is none.
 *
 * `url` is the second place to look, and on a real project it is often the only
 * one. A paper imported from the user's own library is keyed by its Zotero item
 * key -- the id every other tool in this state takes -- which Semantic Scholar
 * has never heard of; a scout handing one to `s2_recommend` gets "does not know
 * that id" three stages into a digest. The link the library row carries is
 * usually an arXiv or DOI link, and that is an id S2 does know.
 *
 * Only derived from a link that names the paper. A publisher's landing page
 * says nothing S2 can use, and guessing would be worse than the honest null:
 * the caller prints the null, and a scout that reads "no id the scholar tools
 * take" stops instead of searching for a paper it cannot name.
 */
export function scholarIdFor(source: PaperSource, sourceId: string, url = ""): string | null {
  const id = sourceId.trim();
  if (source === "s2" && id) {
    return /^\d+$/.test(id) ? `CorpusId:${id}` : id;
  }
  const { doi, arxivId } = paperIdentity(source, sourceId, url);
  // A DOI written as the source id is the paper's own name for itself, and
  // beats an arXiv id that only a link mentions.
  if (doi && /^10\./.test(id)) {
    return `DOI:${doi}`;
  }
  if (arxivId) {
    return `arXiv:${arxivId}`;
  }
  return doi ? `DOI:${doi}` : null;
}

function brief(value: unknown, limit = 800): string {
  let text: string;
  try {
    text = JSON.stringify(value ?? null) ?? "null";
  } catch {
    text = String(value);
  }
  return cap(text, limit);
}

/* ----------------------------------------------------------- the schemas */

const PROJECT_ID = {
  type: "string",
  description: "Which project. Leave it out to use the project this flow is running for.",
};
const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
const PAPER_FIELDS = {
  source: {
    type: "string",
    enum: PAPER_SOURCE_NAMES,
    description: "Where the paper was found: arxiv, s2, openreview, venue (a conference's own program), hf, library or manual.",
  },
  source_id: { type: "string", description: "That source's own id, e.g. an arXiv id or an S2 paper id." },
  title: { type: "string", description: "The paper's title." },
  authors: { type: "array", description: "Author names, an array of strings." },
  venue: {
    type: "string",
    description:
      'Where it appeared, as a person would name it: "ICLR 2027", "NeurIPS 2026 Datasets", "TMLR", "arXiv". ' +
      "Fill it whenever the source says; the digest shows it next to the paper.",
  },
  year: { type: "integer", description: "Year of publication. Not needed when you pass published." },
  published: {
    type: "string",
    description:
      'When it was published, as far as the source said: "2026-11-29", "2026-11" or "2026". ' +
      "Pass what the source gave rather than guessing a day.",
  },
  url: { type: "string", description: "A link back to the paper at its source." },
};

export const RESEARCH_STATE_TOOLS: McpTool[] = [
  {
    name: "create_project",
    title: "Create a project",
    description:
      "Starts a research project: the question it is about, and what is in and out of scope. Everything else in this " +
      "server hangs off a project id, so call this once at the start of /new-project and use the id it returns. " +
      "Scope here is a working note, not a promise to the user -- ask for scope through request_approval before acting on it.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "A short name the user will see in the studio window." },
        question: { type: "string", description: "The research question, in the user's own words where you have them." },
        include: { type: "array", description: "Topics, methods or venues that count as in scope (array of strings)." },
        exclude: { type: "array", description: "What to leave out (array of strings)." },
        tokens_per_flow_k: { type: "integer", description: "Soft ceiling per flow in thousands of tokens; 0 means none." },
        digest_papers: { type: "integer", description: "How many papers one digest may score." },
        council_ideas: { type: "integer", description: "How many ideas the debate council is run for." },
      },
      required: ["name", "question"],
      additionalProperties: false,
    },
  },
  {
    name: "get_project",
    title: "Project details",
    description:
      "The project's question, scope, budget and what each flow did last. Read it before you plan a flow: the last-run " +
      "summaries tell you what has already been covered, and the budget tells you how much work the user is paying for.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "list_projects",
    title: "List projects",
    description:
      "Every project in this Paperly, newest first, with its id, name and question. Call it when you have no project id " +
      "and need one.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "update_watch_profile",
    title: "Update the watch profile",
    description:
      "Writes the project's standing query: the keywords, arXiv categories, seed and core papers, followed authors and " +
      "venues that the daily and weekly flows search with. Only the fields you pass change. Call it at the end of " +
      "/new-project, and whenever the user's feedback shows the profile is pointing at the wrong literature.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        keywords: { type: "array", description: "Search phrases (array of strings)." },
        arxiv_categories: { type: "array", description: "arXiv categories such as cs.CL (array of strings)." },
        seed_papers: {
          type: "array",
          description:
            "Paper ids from this state that define the topic (array of strings) — the ids upsert_paper returned, not " +
            "arXiv or Semantic Scholar ids. get_watch_profile prints each one next to the id the scholar tools take.",
        },
        core_papers: {
          type: "array",
          description:
            "The papers whose citations the weekly flow follows (array of strings), as ids from this state, like seed_papers.",
        },
        followed_authors: { type: "array", description: "Author names worth following (array of strings)." },
        venues: { type: "array", description: "Venues worth sweeping (array of strings)." },
        last_daily: { type: "integer", description: "When the daily flow last ran, in milliseconds since the epoch." },
        last_weekly: { type: "integer", description: "When the weekly flow last ran, in milliseconds since the epoch." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_watch_profile",
    title: "The watch profile",
    description:
      "The project's standing query and when the daily and weekly flows last ran. Read it first in any watching flow: " +
      "the last-run timestamps are what keeps a digest from scoring the same week twice.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "set_last_run",
    title: "Record what a flow did",
    description:
      "Notes that a flow finished and what it found, in one or two sentences. Call it as the last step of every flow: " +
      "the next run reads these summaries instead of starting from nothing.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        flow: { type: "string", description: "The flow's command name, e.g. daily-digest or related-work." },
        summary: { type: "string", description: "What this run did, in a sentence or two." },
      },
      required: ["flow", "summary"],
      additionalProperties: false,
    },
  },
  {
    name: "get_venue_sweeps",
    title: "Which venues were swept, and with which words",
    description:
      "Every venue this project has swept: the venue's own totals, how many sweeps have run, and every match word " +
      "already spent on it. Read it before a conference sweep. venue_program has no cursor, so repeating a word " +
      "returns the slice that word already returned; the words here are the ground that is covered, and new ground " +
      "needs words that are not on the list.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "record_venue_sweep",
    title: "Record how much of a venue was swept",
    description:
      "What a conference sweep learned about a venue: the venue's own totals, straight from venue_program's first " +
      "line, and the match words this sweep spent. Call it once per sweep, after scoring. A venue is read a slice " +
      "at a time -- venue_program filters on words and has no cursor -- so this is the only record of how much of " +
      "the conference has been looked at and which ground is already covered. The counts overwrite; the words add up.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        venue: { type: "string", description: 'The venue as the program named it: "ICML 2026".' },
        accepted: { type: "number", description: "Accepted papers in the whole venue, e.g. 6644." },
        oral: { type: "number", description: "How many of them were orals." },
        spotlight: { type: "number", description: "How many were spotlights." },
        poster: { type: "number", description: "How many were posters." },
        words: {
          type: "array",
          description: "The match words this sweep used. They are added to the words earlier sweeps used.",
        },
      },
      required: ["venue"],
      additionalProperties: false,
    },
  },
  {
    name: "upsert_paper",
    title: "Record a paper",
    description:
      "Puts a paper into the project's corpus and returns its id, which the claim, keynote, candidate and feedback tools " +
      "take. Identity is (source, source_id), so calling it twice for the same paper updates the one row rather than " +
      "adding another. This records metadata only -- putting the paper in the user's Paperly library needs " +
      "request_approval with kind add_to_library.",
    inputSchema: {
      type: "object",
      properties: { project_id: PROJECT_ID, ...PAPER_FIELDS },
      required: ["source", "source_id", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "fix_paper",
    title: "Correct a paper",
    description:
      "Changes a paper already in the corpus, its identity included. Use it when a paper was recorded with the wrong " +
      "source id, the wrong venue, or no date -- upsert_paper keys on (source, source_id), so writing it again with a " +
      "corrected id makes a second paper and leaves the wrong one behind. Only the fields you pass change. If the " +
      "corrected identity is already another paper in this project, nothing is changed and you are told which paper " +
      "that is.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        paper_id: { type: "string", description: "The paper's id in this state." },
        ...PAPER_FIELDS,
      },
      required: ["paper_id"],
      additionalProperties: false,
    },
  },
  {
    name: "put_keynote",
    title: "Save a paper's keynote",
    description:
      "Saves the structured reading of one paper -- contributions, method, experiments, assumptions, limitations -- and " +
      "records the paper if it is new. This is what a reader subagent hands back, and what the clusterer, the gap finder " +
      "and the draft all read instead of the PDF. One keynote per paper: calling it again replaces the old one.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        ...PAPER_FIELDS,
        contributions: { type: "string", description: "What the paper claims to contribute." },
        method: { type: "string", description: "How it works, concretely enough to compare with its neighbours." },
        experiments: { type: "string", description: "What was measured, on what, against what." },
        assumptions: { type: "string", description: "What has to hold for the result to mean anything." },
        limitations: { type: "string", description: "What the authors admit, and what they skip over." },
        pages: { type: "array", description: "Pages the keynote came from (array of numbers)." },
      },
      required: ["source", "source_id", "title", "contributions", "method", "experiments", "assumptions", "limitations"],
      additionalProperties: false,
    },
  },
  {
    name: "get_keynotes",
    title: "Read keynotes",
    description:
      "The keynotes already saved for this project, optionally only for the paper ids you name. Read before you ask a " +
      "subagent to read a paper: a keynote that is already here must not be derived twice. Pass `since` -- the `at` of " +
      "this flow's own last run, from get_project's lastRun -- to ask the question a second run actually has: has " +
      "anything been read since I last looked?",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        paper_ids: { type: "array", description: "Only these papers (array of paper ids)." },
        since: {
          type: "integer",
          description: "Only keynotes written at or after this time, in milliseconds since the epoch.",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_clusters",
    title: "Read the corpus map",
    description:
      "The clustering of the project's corpus as it was last written: each cluster's label, theme and papers. It is the " +
      "map of what the project already knows; read it before mapping the corpus again.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "put_clusters",
    title: "Save the corpus map",
    description:
      "Stores a clustering of the corpus you worked out yourself -- this server does no clustering. Pass the whole set; " +
      "it replaces whatever was there.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        clusters: {
          type: "array",
          description:
            "An array of objects: {label, theme, paper_ids: [...], titles: [...]}. label and theme are strings, the two lists are arrays of strings.",
        },
      },
      required: ["clusters"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_claim",
    title: "Propose a claim",
    description:
      "Records a sentence you intend to write, before it has been checked, and returns its claim id. Every sentence of a " +
      "related-work section or a draft starts here; a verifier then calls mark_claim with the quotes that back it. " +
      "Nothing is written to the user's library by this.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        text: { type: "string", description: "The claim, as one sentence you would publish." },
        section: { type: "string", description: "Where it belongs, e.g. related-work or intro." },
      },
      required: ["text", "section"],
      additionalProperties: false,
    },
  },
  {
    name: "mark_claim",
    title: "Verify or flag a claim",
    description:
      "Sets a claim to verified or flagged and saves the quotes that decided it. Pass evidence whenever you have it: a " +
      "verified claim with no quote is worth nothing to the draft, which only uses claims that carry one. Flag rather " +
      "than delete when the sources disagree.",
    inputSchema: {
      type: "object",
      properties: {
        claim_id: { type: "string", description: "The id propose_claim returned." },
        status: { type: "string", enum: CLAIM_STATUS_NAMES, description: "proposed, verified or flagged." },
        evidence: {
          type: "array",
          description:
            "An array of objects: {quote, paper_id} or {quote, source, source_id}, each optionally with page (number) and locator (string).",
        },
      },
      required: ["claim_id", "status"],
      additionalProperties: false,
    },
  },
  {
    name: "get_claims",
    title: "Read claims",
    description:
      "The project's claims, optionally only those with one status. Read the verified ones before drafting, and the " +
      "flagged ones before repeating a claim the project has already doubted.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        status: { type: "string", enum: CLAIM_STATUS_NAMES, description: "Only claims with this status." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_evidence",
    title: "Read a claim's evidence",
    description: "The quotes saved against one claim, with their pages. Use it to cite, and to check before re-verifying.",
    inputSchema: {
      type: "object",
      properties: { claim_id: { type: "string", description: "The claim's id." } },
      required: ["claim_id"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "write_candidates",
    title: "Write a digest's scores",
    description:
      "Saves one scoring run: for each paper a total score, its relevance, quality and signal parts, the reason in one " +
      "sentence, and a label such as \"preprint\", \"accepted@ICLR 2027\" or \"oral@ICML 2026\". The label is kept on the " +
      "paper too, so a venue's decision survives the run that found it. Papers that are new are recorded as you go. " +
      "This is what the digest in the studio window draws; write every paper you scored, not only the winners. " +
      "A row this project scored in an earlier run is written all the same and marked as such in the answer: scoring " +
      "again is allowed, but it spends a slot out of budget.digestPapers that a paper nobody has seen was waiting for.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        items: {
          type: "array",
          description:
            "An array of objects: {source, source_id, title, score, relevance, quality, signal, reason, label}, each optionally " +
            "with authors (array), venue, published (\"2026-11-29\"), year and url. Pass venue and published whenever the " +
            "search tool reported them: the digest shows both next to the paper.",
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  },
  {
    name: "get_candidates",
    title: "Read scored papers",
    description:
      "Papers this project has already scored, newest run first, with their scores and the paper's title. Read it before " +
      "scoring: a paper that appears here has been judged and should not be judged again. The default answer is one short " +
      "line per paper so the whole history fits; ask for detail \"full\" only when you need the scores broken out and the " +
      "reason each was given, and expect that answer to be cut.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        since: { type: "integer", description: "Only runs at or after this time, in milliseconds since the epoch." },
        detail: {
          type: "string",
          enum: ["brief", "full"],
          description: "\"brief\" (the default): id, score and title. \"full\": the score parts, the label and the reason.",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "drop_candidate",
    title: "Take a paper out of this digest",
    description:
      "Removes one paper's row from the scoring run just written, for the noise gate: a paper that matches the keywords " +
      "but is not worth the user's attention, a near-duplicate of one they already have, or a row that falls outside " +
      "digestPapers. Only the newest run can be changed -- older runs are the record of what was thought then. " +
      "Say why in `reason`; it goes in the answer, not in the state.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        paper_id: { type: "string", description: "The paper's id in this state, as get_candidates lists it." },
        reason: { type: "string", description: "Why it is being dropped, in a few words." },
      },
      required: ["paper_id"],
      additionalProperties: false,
    },
  },
  {
    name: "fix_candidate",
    title: "Correct a scored row",
    description:
      "Changes the score, its parts, the label or the reason on a row in the scoring run just written -- for when a " +
      "reason is not one a human could check, or a score was given on data that turned out to be wrong. Only the fields " +
      "you pass change, and only the newest run can be changed. This cannot change which paper the row is about: for " +
      "that, drop the row and write it again.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        paper_id: { type: "string", description: "The paper's id in this state, as get_candidates lists it." },
        score: { type: "number", description: "The total score, 0 to 1." },
        relevance: { type: "number", description: "The relevance part, 0 to 1." },
        quality: { type: "number", description: "The quality part, 0 to 1." },
        signal: { type: "number", description: "The signal part, 0 to 1." },
        reason: { type: "string", description: "One sentence a human can check." },
        label: { type: "string", description: 'Such as "preprint" or "accepted@ICLR 2027".' },
      },
      required: ["paper_id"],
      additionalProperties: false,
    },
  },
  {
    name: "record_feedback",
    title: "Record the user's verdict",
    description:
      "Notes that the user kept or dropped a paper from a digest. The kept ones are positive examples for the next " +
      "search, the dropped ones negative; record both as soon as you learn them.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        paper_id: { type: "string", description: "The paper's id in this state." },
        kept: { type: "boolean", description: "True if the user kept it, false if they dropped it." },
      },
      required: ["paper_id", "kept"],
      additionalProperties: false,
    },
  },
  {
    name: "get_negative_ids",
    title: "Papers the user dropped",
    description:
      "Source ids of papers the user has dropped. Pass them to a recommender as negative examples, and do not offer " +
      "these papers again.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "get_positive_ids",
    title: "Papers the user kept",
    description: "Source ids of papers the user kept: the positive examples a recommender should search from.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "put_gaps",
    title: "Save gaps",
    description:
      "Saves the gaps you found in the literature: what nobody has done, with the paper ids that show it and how sure " +
      "you are. Ideas are expected to cite a gap, so write these before ideating.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        gaps: {
          type: "array",
          description:
            "An array of objects: {text}, each optionally with evidence (array of paper ids) and confidence (0 to 1).",
        },
      },
      required: ["gaps"],
      additionalProperties: false,
    },
  },
  {
    name: "get_gaps",
    title: "Read gaps",
    description: "The gaps already recorded, most confident first. Read before looking for gaps, and before ideating.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "put_idea",
    title: "Save an idea",
    description:
      "Records one research idea and returns its id, which the council, the Elo ranking and the experiment tools take. " +
      "Choosing an idea to act on is the user's decision: ask through request_approval with kind choose_idea.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        text: { type: "string", description: "The idea: what to try, and why this project's gaps make it worth trying." },
        status: { type: "string", enum: IDEA_STATUS_NAMES, description: "Defaults to proposed." },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "get_ideas",
    title: "Read ideas",
    description:
      "The project's ideas with their ids and status, optionally only those with one status. Read before proposing: an " +
      "idea already here, and especially one already dead, must not be proposed again. The list shortens each idea to " +
      "keep a long project readable, so pass idea_id to read one idea exactly as it was written -- do that before " +
      "planning or experimenting on it, and never infer the end of a sentence the list cut off.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "One idea, returned whole instead of the shortened list." },
        status: { type: "string", enum: IDEA_STATUS_NAMES, description: "Only ideas with this status." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "set_idea_status",
    title: "Set an idea's status",
    description:
      "Moves one idea to proposed, chosen or dead. Use add_dead_end instead when you can say why it died -- the reason " +
      "is what stops it coming back.",
    inputSchema: {
      type: "object",
      properties: {
        idea_id: { type: "string", description: "The idea's id." },
        status: { type: "string", enum: IDEA_STATUS_NAMES, description: "proposed, chosen or dead." },
      },
      required: ["idea_id", "status"],
      additionalProperties: false,
    },
  },
  {
    name: "add_dead_end",
    title: "Record a dead end",
    description:
      "Records why an idea does not work and marks it dead. This is the project's memory of its own mistakes: write one " +
      "whenever the council or an experiment kills an idea, so no later round spends tokens on it again.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "The idea that died." },
        reason: { type: "string", description: "Why it does not work, concretely enough to recognise it again." },
      },
      required: ["idea_id", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "get_dead_ends",
    title: "Read dead ends",
    description:
      "Ideas this project has already ruled out, with the reason. Read it before ideating and before planning an " +
      "experiment.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "post_forum",
    title: "Post to the council",
    description:
      "Adds one critic's turn in the debate over an idea: which round, which role (proponent, sceptic, methodologist, " +
      "and so on), the argument, and the paper ids it rests on. Each critic posts its own turn; the ranking is then set " +
      "with set_elo.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "The idea being debated." },
        round: { type: "integer", description: "Which round this is, from 1." },
        role: { type: "string", description: "Who is speaking, e.g. proponent or sceptic." },
        body: { type: "string", description: "The argument." },
        evidence: { type: "array", description: "Paper ids the argument rests on (array of strings)." },
      },
      required: ["idea_id", "round", "role", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "get_forum",
    title: "Read the council",
    description:
      "The debate so far, in round order, for the whole project or one idea. Read the earlier rounds before writing a " +
      "later one: a critic that repeats itself adds nothing.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "Only this idea's posts." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "set_elo",
    title: "Set an idea's rating",
    description:
      "Stores the Elo rating you worked out for one idea after the debate. Ideas with no rating count as 1500. Rate every " +
      "idea you debated, so the ranking is comparable.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "The idea's id." },
        rating: { type: "number", description: "The rating, around 1500." },
      },
      required: ["idea_id", "rating"],
      additionalProperties: false,
    },
  },
  {
    name: "get_ranking",
    title: "Read the ranking",
    description:
      "The project's ideas by rating, best first, with their status. This is what you show the user when you ask them to " +
      "choose an idea.",
    inputSchema: { type: "object", properties: { project_id: PROJECT_ID }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "put_plan",
    title: "Plan an experiment",
    description:
      "Records the plan for a small experiment on one idea -- its configuration and its random seed -- and returns an " +
      "experiment id. Planning is free; running it touches the user's machine, so it needs request_approval with kind " +
      "run_experiment first.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "The idea being tested." },
        config: { type: "object", description: "The configuration, as an object: dataset, model, sizes, whatever matters." },
        seed: { type: "integer", description: "The random seed, so the run can be repeated." },
      },
      required: ["idea_id", "config", "seed"],
      additionalProperties: false,
    },
  },
  {
    name: "log_experiment",
    title: "Log an experiment",
    description:
      "Updates a planned experiment with what happened: its measurements, where its trace was written, and its status. " +
      "Metrics merge into what is already there, so partial results can be logged as they arrive.",
    inputSchema: {
      type: "object",
      properties: {
        experiment_id: { type: "string", description: "The id put_plan returned." },
        metric: { type: "object", description: "Measurements, as an object of named numbers or strings." },
        trace_path: { type: "string", description: "Where the run's log or trace was written." },
        status: { type: "string", enum: EXPERIMENT_STATUS_NAMES, description: "planned, running, done or failed." },
      },
      required: ["experiment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_experiments",
    title: "Read experiments",
    description:
      "Every experiment planned or run for this project, with its configuration, seed, measurements and status. Read it " +
      "before planning another: a configuration already tried does not need trying again. Give experiment_id to read one " +
      "of them in full -- the list is shortened to stay readable, and a plan you are about to run has to arrive whole.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        experiment_id: { type: "string", description: "One experiment, returned in full rather than shortened." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "set_champion",
    title: "Set the champion idea",
    description:
      "Marks one idea as the project's champion; any previous champion goes back to proposed. Call it only after the " +
      "user has allowed choose_idea through request_approval.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        idea_id: { type: "string", description: "The idea the user chose." },
      },
      required: ["idea_id"],
      additionalProperties: false,
    },
  },
  {
    name: "record_decision",
    title: "Record a decision",
    description:
      "Writes down a decision and who made it, so a later flow can see why the project went this way. Record the user's " +
      "answers to approvals as decided_by user, and your own as coordinator.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        kind: { type: "string", description: "What was decided about, e.g. scope, idea or experiment." },
        payload: { type: "object", description: "The decision itself, as an object." },
        decided_by: { type: "string", enum: ["user", "coordinator"], description: "Defaults to coordinator." },
      },
      required: ["kind", "payload"],
      additionalProperties: false,
    },
  },
  {
    name: "request_approval",
    title: "Ask the user",
    description:
      "Asks the user to allow something that reaches outside the research state, and waits for their answer. This is the " +
      "only way to add a paper to their Paperly library, save a note, run an experiment, write a file, submit anything, " +
      "or settle the scope or the budget. Paperly shows a card in the studio window; this call returns when they answer. " +
      "If they decline, say so and do not try again or find another route. Everything else in this server writes only to " +
      "Paperly's own research state and needs no approval.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: PROJECT_ID,
        kind: {
          type: "string",
          enum: APPROVAL_KIND_NAMES,
          description:
            "What kind of permission: scope, budget, add_to_library, add_note, choose_idea, run_experiment, write_file or submit.",
        },
        title: { type: "string", description: "One line the user will read on the card." },
        detail: { type: "string", description: "What you want to do and why, in the user's language, as Markdown." },
        payload: {
          type: "object",
          description:
            "The thing itself, as an object: the note, the paper, the scope, the plan. The user may edit it before allowing. " +
            "For add_to_library give `paper_ids`, the ids upsert_paper or get_candidates returned -- Paperly looks each one " +
            "up by its arXiv id or DOI, saves the item with its PDF, and answers with `added`, each entry holding the " +
            "paper_id and the `item_key` to hand `reader`. For write_file give `name` (a plain file name with an extension) " +
            "and `contents` (the whole text): Paperly writes that file itself once the user allows, and answers with " +
            "`written_to`, the path to report. For run_experiment the answer carries `run_directory`, the only place the " +
            "flow may run commands.",
        },
      },
      required: ["kind", "title", "detail"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "write_run_file",
    title: "Write a file for the experiment",
    description:
      "Writes one file into the approved experiment's run directory -- a script, a config, a small input. This is the only " +
      "way to create a file: the session has no file tools, and a shell command is one line, so a script cannot be written " +
      "with a heredoc. It needs no approval, because a file in that directory does nothing until a command runs it, and " +
      "every command is approved separately. Fails unless a run_experiment plan has already been allowed in this flow.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "A plain file name with an extension, such as train.py. No directories; the run directory is flat.",
        },
        contents: { type: "string", description: "The whole file. It replaces any file of that name." },
      },
      required: ["name", "contents"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "approve_tool",
    title: "Paperly's permission gate",
    description:
      "Paperly's own permission handler. Claude Code calls this before a tool call that needs permission; you never " +
      "call it yourself, and calling it directly does nothing but return a refusal. It exists so that a shell command " +
      "a research flow wants to run becomes a card the user reads before it runs.",
    inputSchema: {
      type: "object",
      properties: {
        tool_name: { type: "string", description: "The tool the session wants to use." },
        input: { type: "object", description: "That tool's arguments, as the session built them." },
        tool_use_id: { type: "string", description: "The call this answer belongs to." },
      },
      required: ["tool_name"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

const HOST_INSTRUCTIONS =
  "This server is the project's memory, shared by you and every subagent you delegate to.\n" +
  "- Read before you re-derive. get_project, get_watch_profile, get_keynotes, get_candidates, get_claims, get_gaps, " +
  "get_ideas, get_dead_ends and get_experiments tell you what this project already knows; work already here must not " +
  "be paid for twice.\n" +
  "- Write what you learn, as you learn it. A keynote, a score, a claim, a gap, an idea or a dead end that stays in " +
  "your context is lost when the flow ends.\n" +
  "- Ids are the currency: upsert_paper, propose_claim, put_idea and put_plan return the id the next tool wants.\n" +
  "- Writing here is free and touches nothing of the user's. Everything that leaves this state -- their library, their " +
  "notes, their files, their machine -- goes through request_approval and waits for their answer. If they decline, stop " +
  "and tell them; do not look for another way round.\n" +
  "- Finish every flow with set_last_run, so the next one starts where this one stopped.";

/* ---------------------------------------------------------------- claims */

function evidenceList(value: unknown): EvidenceInput[] {
  return asArray(value, "evidence").map((entry, index) => {
    const row = asRecord(entry, `evidence[${index}]`);
    const paperId = trimmed(row.paper_id);
    const source = trimmed(row.source);
    const sourceId = trimmed(row.source_id);
    if (!paperId && !(source && sourceId)) {
      fail(`"evidence[${index}]" needs either paper_id, or both source and source_id.`);
    }
    return {
      paperId: paperId || undefined,
      paperSource: source ? oneOf(source, PAPER_SOURCE_NAMES, `evidence[${index}].source`) : undefined,
      paperSourceId: sourceId || undefined,
      quote: fieldText(row, "quote", `evidence[${index}]`),
      page: typeof row.page === "number" && Number.isFinite(row.page) ? row.page : null,
      locator: trimmed(row.locator),
    };
  });
}

function candidateList(value: unknown): CandidateInput[] {
  const items = asArray(value, "items");
  if (!items.length) {
    fail(`"items" must hold at least one scored paper.`);
  }
  return items.map((entry, index) => {
    const row = asRecord(entry, `items[${index}]`);
    const what = `items[${index}]`;
    return {
      paper: paperFrom(row, what),
      score: fieldNumber(row, "score", what),
      relevance: fieldNumber(row, "relevance", what),
      quality: fieldNumber(row, "quality", what),
      signal: fieldNumber(row, "signal", what),
      reason: fieldText(row, "reason", what),
      label: trimmed(row.label),
    };
  });
}

function clusterList(value: unknown): Cluster[] {
  return asArray(value, "clusters").map((entry, index) => {
    const row = asRecord(entry, `clusters[${index}]`);
    return {
      label: fieldText(row, "label", `clusters[${index}]`),
      paperIds: row.paper_ids === undefined ? [] : asStringList(row.paper_ids, `clusters[${index}].paper_ids`),
      titles: row.titles === undefined ? [] : asStringList(row.titles, `clusters[${index}].titles`),
      theme: trimmed(row.theme),
    };
  });
}

function gapList(value: unknown): Array<{ text: string; evidence?: string[]; confidence?: number }> {
  const gaps = asArray(value, "gaps");
  if (!gaps.length) {
    fail(`"gaps" must hold at least one gap.`);
  }
  return gaps.map((entry, index) => {
    const row = asRecord(entry, `gaps[${index}]`);
    return {
      text: fieldText(row, "text", `gaps[${index}]`),
      evidence: row.evidence === undefined ? undefined : asStringList(row.evidence, `gaps[${index}].evidence`),
      confidence: typeof row.confidence === "number" && Number.isFinite(row.confidence) ? row.confidence : undefined,
    };
  });
}

/* -------------------------------------------------------------- approvals */

async function requestApproval(
  args: Record<string, unknown>,
  context: ResearchToolContext,
  deps: ResearchToolDependencies,
): Promise<McpToolResult> {
  const projectId = projectOf(args, context, deps);
  const kind = oneOf(args.kind, APPROVAL_KIND_NAMES, "kind");
  const title = requiredText(args, "title");
  const detail = requiredText(args, "detail");
  const payload = args.payload === undefined || args.payload === null ? {} : asRecord(args.payload, "payload");

  // The turn id can be empty: the gate answers "no_turn" rather than block, and
  // an unattended run has its approval queued instead.
  const answer = await deps.requestApproval({
    turnId: context.turnId ?? "",
    projectId,
    kind,
    title,
    detail,
    payload,
  });
  switch (answer.answer) {
    case "allowed":
      return {
        text:
          `The user allowed "${title}" (${kind}). Go ahead, using exactly this payload — they may have edited it:\n` +
          brief(answer.payload ?? payload, 2000),
      };
    case "denied":
      return { text: "The user declined. Nothing was done. Tell them, and do not ask again for the same thing." };
    case "expired":
      return { text: "The user did not answer, so nothing was done." };
    case "queued":
      return {
        text:
          "Saved for the user; it will be asked when they open the studio. Do not do it now. " +
          "Carry on with the work that needs no permission.",
      };
    case "no_turn":
      return { text: "This flow has ended, so nothing was done and nobody can be asked.", isError: true };
    default:
      return { text: `Paperly returned an answer it does not know: ${String(answer.answer)}.`, isError: true };
  }
}

/* ----------------------------------------------------------- the shell gate */

/**
 * The answer shape Claude Code expects from a `--permission-prompt-tool`:
 * one text block holding this object. Measured against 2.1.321 -- an `allow`
 * must carry the input the tool should run with, because the handler is
 * allowed to change it.
 */
function permissionAnswer(
  decision: { behavior: "allow"; updatedInput: Record<string, unknown> } | { behavior: "deny"; message: string },
): McpToolResult {
  return { text: JSON.stringify(decision) };
}

function deny(message: string): McpToolResult {
  return permissionAnswer({ behavior: "deny", message });
}

/**
 * Whether one tool call may proceed. Claude Code asks this before every call
 * that is not in `--allowedTools`, which is how a shell command reaches the
 * user (researchFlags.ts, PERMISSION_PROMPT_TOOL).
 *
 * The order of the checks is the design:
 *
 *  1. Only `Bash` is gated here. Anything else arriving means the command line
 *    and this file disagree about what the session has, and the safe reading of
 *    a disagreement is no.
 *  2. No shell at all unless the service says this turn has a run directory,
 *    which it only does after a `run_experiment` card for a real plan came back
 *    `allowed`. Before that there is nothing for the user to weigh, so they are
 *    not asked.
 *  3. shellPolicy.ts refuses the obvious without asking.
 *  4. Then, and only then, the user reads the command and decides.
 */
async function approveTool(
  args: Record<string, unknown>,
  context: ResearchToolContext,
  deps: ResearchToolDependencies,
): Promise<McpToolResult> {
  const toolName = typeof args.tool_name === "string" ? args.tool_name.trim() : "";
  if (toolName !== "Bash") {
    return deny(
      `Paperly's gate does not cover ${toolName || "that tool"}, so it cannot be allowed. ` +
        "Only a shell command for an approved experiment is gated here.",
    );
  }
  if (!deps.shell) {
    return deny("This Paperly build runs no shell commands.");
  }
  const input = args.input === undefined || args.input === null ? {} : asRecord(args.input, "input");
  const command = typeof input.command === "string" ? input.command : "";
  const turnId = context.turnId ?? "";
  if (!turnId) {
    return deny("There is no flow to run this in.");
  }

  const review = deps.shell.reviewCommand(turnId, command);
  if (!review.runDirectory) {
    return deny(
      "No experiment has been approved in this flow, so there is nowhere to run anything. Put the plan " +
        "through request_approval with kind run_experiment first; the answer names the run directory.",
    );
  }
  if (review.verdict === "refuse") {
    return deny(review.reason);
  }

  // Deliberately not `projectOf`, which throws: a thrown error leaves this
  // function as `{isError: true}` with a sentence in it, and a sentence is not
  // a permission decision. The CLI would have to guess, and a gate nobody can
  // parse is the one kind of gate that must not exist.
  const projectId = context.projectId ?? deps.currentProjectId() ?? "";
  if (!projectId) {
    return deny("Paperly does not know which project this flow is for, so it cannot run anything.");
  }
  const answer = await deps.requestApproval({
    turnId,
    projectId,
    kind: "run_experiment",
    title: "Run a command",
    detail:
      `Paperly would run this in \`${review.runDirectory}\`:\n\n` +
      "```sh\n" +
      `${command}\n` +
      "```\n\n" +
      "It runs on this machine, as you. Read it before allowing: an approved experiment may run many " +
      "commands, and each one is asked separately.",
    payload: { command, runDirectory: review.runDirectory, toolUseId: args.tool_use_id ?? null },
    gatesCommand: true,
  });
  if (answer.answer === "allowed") {
    // The card may hand back an edited command: the user correcting a path is
    // the cheapest fix there is, and `updatedInput` is how the CLI takes it.
    const edited = answer.payload && typeof answer.payload.command === "string" ? answer.payload.command : command;
    return permissionAnswer({ behavior: "allow", updatedInput: { ...input, command: edited } });
  }
  switch (answer.answer) {
    case "denied":
      return deny("The user declined this command. Do not run it, reword it, or try another route to the same effect.");
    case "expired":
      return deny("Nobody answered, so the command was not run. Report it as not run.");
    case "queued":
    case "no_turn":
      return deny("Nobody is watching this flow, so no command runs in it. Report the commands instead of running them.");
    default:
      return deny(`Paperly returned an answer it does not know: ${String(answer.answer)}.`);
  }
}

/* ------------------------------------------------------------- dispatch */

async function run(
  name: string,
  args: Record<string, unknown>,
  context: ResearchToolContext,
  deps: ResearchToolDependencies,
): Promise<McpToolResult> {
  const store: ResearchStateStore = deps.store;
  const project = () => projectOf(args, context, deps);
  /**
   * The run this call is part of, for the tools that may only touch the run
   * they belong to. Undefined outside a flow, which leaves the store its old
   * fallback: the project's newest run.
   */
  const runOf = (where: ResearchToolContext): number | undefined =>
    (where.turnId && deps.runOf?.(where.turnId)?.runAt) || undefined;

  switch (name) {
    /* -------------------------------------------------------- projects */

    case "create_project": {
      const scope = {
        question: requiredText(args, "question"),
        include: optionalStringList(args, "include") ?? [],
        exclude: optionalStringList(args, "exclude") ?? [],
      };
      const budget: Record<string, number> = {};
      const tokens = optionalNumber(args, "tokens_per_flow_k");
      const digest = optionalNumber(args, "digest_papers");
      const council = optionalNumber(args, "council_ideas");
      if (tokens !== undefined) budget.tokensPerFlowK = tokens;
      if (digest !== undefined) budget.digestPapers = digest;
      if (council !== undefined) budget.councilIdeas = council;
      const created = await store.createProject({
        name: requiredText(args, "name"),
        question: scope.question,
        scope,
        budget,
      });
      return {
        text:
          `Created project ${created.id} — ${created.name}\n` +
          `Question: ${created.question}\n` +
          `In scope: ${created.scope.include.join(", ") || "(not said)"}\n` +
          `Out of scope: ${created.scope.exclude.join(", ") || "(not said)"}\n` +
          "Pass this id as project_id, and ask the user to confirm the scope with request_approval (kind scope).",
      };
    }

    case "get_project": {
      const id = project();
      const found = await store.getProject(id);
      if (!found) {
        return { text: `No project with id ${id}. Call list_projects.`, isError: true };
      }
      const runs = Object.entries(found.lastRun).map(
        ([flow, entry]) => `  ${flow}: ${new Date(entry.at).toISOString().slice(0, 16).replace("T", " ")} — ${entry.summary}`,
      );
      return {
        text: cap(
          [
            `${found.id} — ${found.name}`,
            `Question: ${found.question}`,
            `In scope: ${found.scope.include.join(", ") || "(not said)"}`,
            `Out of scope: ${found.scope.exclude.join(", ") || "(not said)"}`,
            `Budget: ${found.budget.tokensPerFlowK}k tokens per flow, ${found.budget.digestPapers} papers per digest, ${found.budget.councilIdeas} ideas per council`,
            runs.length ? `Last runs:\n${runs.join("\n")}` : "Last runs: none yet",
          ].join("\n"),
          RESULT_LIMIT,
        ),
      };
    }

    case "list_projects": {
      const projects = await store.listProjects();
      return listResult(
        `${projects.length} project(s):`,
        projects.map((entry) => `${entry.id} — ${entry.name}: ${cap(entry.question, 200)}`),
        "No projects yet. Create one with create_project.",
      );
    }

    case "update_watch_profile": {
      const id = project();
      const patch: Record<string, unknown> = {};
      const keywords = optionalStringList(args, "keywords");
      const categories = optionalStringList(args, "arxiv_categories");
      const seeds = optionalStringList(args, "seed_papers");
      const core = optionalStringList(args, "core_papers");
      const authors = optionalStringList(args, "followed_authors");
      const venues = optionalStringList(args, "venues");
      const lastDaily = optionalNumber(args, "last_daily");
      const lastWeekly = optionalNumber(args, "last_weekly");
      if (keywords) patch.keywords = keywords;
      if (categories) patch.arxivCategories = categories;
      if (seeds) patch.seedPapers = seeds;
      if (core) patch.corePapers = core;
      if (authors) patch.followedAuthors = authors;
      if (venues) patch.venues = venues;
      if (lastDaily !== undefined) patch.lastDaily = lastDaily;
      if (lastWeekly !== undefined) patch.lastWeekly = lastWeekly;
      if (!Object.keys(patch).length) {
        return { text: "Nothing to change: pass at least one field.", isError: true };
      }
      const profile = await store.updateWatchProfile(id, patch);
      return {
        text:
          `Watch profile for ${id} saved.\n` +
          `Keywords: ${profile.keywords.join(", ") || "(none)"}\n` +
          `arXiv categories: ${profile.arxivCategories.join(", ") || "(none)"}\n` +
          `Core papers: ${profile.corePapers.length}, seeds: ${profile.seedPapers.length}, ` +
          `authors: ${profile.followedAuthors.length}, venues: ${profile.venues.length}`,
      };
    }

    case "get_watch_profile": {
      const id = project();
      const profile = await store.getWatchProfile(id);
      if (!profile) {
        return { text: `Project ${id} has no watch profile yet. Write one with update_watch_profile.` };
      }
      const when = (value: number | null) => (value ? new Date(value).toISOString().slice(0, 16).replace("T", " ") : "never");

      // Each seed and core paper with the id the scholar tools take, next to
      // the state id every other tool takes. One run lost its recommendations
      // by passing a state id to Semantic Scholar; there was no tool that could
      // have told it the other form.
      const papers = new Map((await store.getPapers(id)).map((paper) => [paper.id, paper]));
      const withSource = (ids: string[]) => {
        if (!ids.length) {
          return "(none)";
        }
        return ids
          .map((paperId) => {
            const paper = papers.get(paperId);
            if (!paper) {
              return `${paperId} (not a paper in this project)`;
            }
            const outside = scholarIdFor(paper.source, paper.sourceId, paper.url);
            return `${paperId} (${outside ?? `${paper.source}, no id the scholar tools take`})`;
          })
          .join(", ");
      };

      return {
        text: cap(
          [
            `Watch profile for ${id}`,
            `Keywords: ${profile.keywords.join(", ") || "(none)"}`,
            `arXiv categories: ${profile.arxivCategories.join(", ") || "(none)"}`,
            `Seed papers: ${withSource(profile.seedPapers)}`,
            `Core papers: ${withSource(profile.corePapers)}`,
            `Followed authors: ${profile.followedAuthors.join(", ") || "(none)"}`,
            `Venues: ${profile.venues.join(", ") || "(none)"}`,
            `Last daily: ${when(profile.lastDaily)}; last weekly: ${when(profile.lastWeekly)}`,
            "",
            "The id in brackets is the one the scholar tools take; the bare id is this state's. " +
              "A paper with no bracketed id cannot be sent to Semantic Scholar at all.",
          ].join("\n"),
          RESULT_LIMIT,
        ),
      };
    }

    case "set_last_run": {
      const id = project();
      const flow = requiredText(args, "flow");
      await store.setLastRun(id, flow, requiredText(args, "summary"));

      // And the watch profile, which is the copy the next run actually reads.
      // See watchStampFor: writing only the project row left every digest
      // starting from "never".
      const stamp = watchStampFor(flow);
      if (stamp) {
        const profile = await store.getWatchProfile(id);
        if (profile) {
          const at = Date.now();
          await store.updateWatchProfile(id, stamp === "lastDaily" ? { lastDaily: at } : { lastWeekly: at });
          return {
            text:
              `Recorded this run of ${flow} on project ${id}, and moved the watch profile's ` +
              `${stamp === "lastDaily" ? "last daily" : "last weekly"} time to now. ` +
              `The next ${stamp === "lastDaily" ? "daily" : "weekly"} run starts from there.`,
          };
        }
      }
      return { text: `Recorded this run of ${flow} on project ${id}.` };
    }

    case "get_venue_sweeps": {
      const id = project();
      const sweeps = await store.getVenueSweeps(id);
      if (!sweeps.length) {
        return {
          text:
            `Project ${id} has swept no venue yet. A first sweep may use any words; ` +
            `record it with record_venue_sweep so the next one knows what this one covered.`,
        };
      }
      return {
        text: sweeps
          .map(
            (sweep) =>
              `${sweep.venue} — ${sweep.sweeps} ${sweep.sweeps === 1 ? "sweep" : "sweeps"}` +
              `${
                sweep.accepted
                  ? `, venue accepted ${sweep.accepted} (${sweep.oral} oral, ${sweep.spotlight} spotlight, ${sweep.poster} poster)`
                  : ", venue totals not recorded"
              }\n  words already spent: ${sweep.words.length ? sweep.words.join(", ") : "none recorded"}`,
          )
          .join("\n"),
      };
    }

    case "record_venue_sweep": {
      const id = project();
      const venue = requiredText(args, "venue");
      const record = await store.recordVenueSweep(id, venue, {
        accepted: optionalNumber(args, "accepted"),
        oral: optionalNumber(args, "oral"),
        spotlight: optionalNumber(args, "spotlight"),
        poster: optionalNumber(args, "poster"),
        words: args.words === undefined ? undefined : asStringList(args.words, "words"),
      });
      if (!record) {
        fail('"venue" is required and must name a venue.');
      }
      const scored = await store.getCandidates(id);
      return {
        text:
          `${record.venue}: sweep ${record.sweeps} on project ${id}.\n` +
          `${
            record.accepted
              ? `The venue accepted ${record.accepted} papers (${record.oral} oral, ${record.spotlight} spotlight, ${record.poster} poster).`
              : "The venue's own totals are not recorded yet."
          }\n` +
          `Words spent on this venue so far: ${record.words.length ? record.words.join(", ") : "none recorded"}.\n` +
          `The project has ${scored.length} scored rows in all. Pick words outside that list next time: ` +
          `venue_program has no cursor, so the same words return the same slice.`,
      };
    }

    /* ---------------------------------------------------------- papers */

    case "upsert_paper": {
      const id = project();
      const paper = await store.upsertPaper(id, paperFrom(args, "paper"));
      return {
        text:
          `Paper ${paper.id} — ${paper.title}${paper.year ? ` (${paper.year})` : ""}\n` +
          `Source: ${paper.source}:${paper.sourceId}${paper.venue ? `, ${paper.venue}` : ""}` +
          `${paper.label ? ` [${paper.label}]` : ""}\n` +
          `${
            paper.addedToLibrary
              ? `Already in the user's library${paper.itemKey ? ` as item ${paper.itemKey}` : ""}.`
              : "Not in the user's library; that needs request_approval (kind add_to_library, payload paper_ids)."
          }`,
      };
    }

    case "fix_paper": {
      const id = project();
      const paperId = requiredText(args, "paper_id");
      const patch: Record<string, unknown> = {};
      if (args.source !== undefined) {
        patch.source = oneOf(args.source, PAPER_SOURCE_NAMES, "source");
      }
      for (const [name, field] of [
        ["source_id", "sourceId"],
        ["title", "title"],
        ["venue", "venue"],
        ["url", "url"],
      ] as const) {
        const value = optionalText(args, name);
        if (value !== undefined) {
          patch[field] = value;
        }
      }
      if (args.authors !== undefined && args.authors !== null) {
        patch.authors = asStringList(args.authors, "authors");
      }
      const year = optionalNumber(args, "year");
      if (year !== undefined) {
        patch.year = year;
      }
      if (args.published !== undefined) {
        const published = normalizePublished(args.published);
        if (!published) {
          return {
            text: `"${String(args.published)}" is not a date Paperly can store. Use 2026-11-29, 2026-11 or 2026.`,
            isError: true,
          };
        }
        patch.published = published;
        if (year === undefined) {
          patch.year = Number(published.slice(0, 4));
        }
      }
      if (!Object.keys(patch).length) {
        return { text: "fix_paper was given nothing to change.", isError: true };
      }

      const answer = await store.fixPaper(id, paperId, patch);
      if (answer.ok) {
        const paper = answer.paper;
        return {
          text:
            `${paper.id} is now ${paper.source}:${paper.sourceId}${paper.label ? ` [${paper.label}]` : ""} — ${cap(paper.title, 160)}` +
            `${paper.venue ? ` (${paper.venue}` : ""}${paper.venue && paper.published ? `, ${paper.published}` : ""}` +
            `${paper.venue ? ")" : paper.published ? ` (${paper.published})` : ""}`,
        };
      }
      if (answer.reason === "conflict") {
        return {
          text:
            `Paper ${answer.otherId} in this project is already ${trimmed(args.source) || "that source"}:` +
            `${optionalText(args, "source_id") ?? "that id"}, so ${paperId} cannot be given the same identity. ` +
            "Nothing was changed. Drop the candidate that points at the wrong paper instead, or correct a different field.",
          isError: true,
        };
      }
      return { text: `This project has no paper ${paperId}.`, isError: true };
    }

    case "put_keynote": {
      const id = project();
      const keynote = await store.putKeynote(id, {
        paper: paperFrom(args, "paper"),
        contributions: requiredText(args, "contributions"),
        method: requiredText(args, "method"),
        experiments: requiredText(args, "experiments"),
        assumptions: requiredText(args, "assumptions"),
        limitations: requiredText(args, "limitations"),
        pages: args.pages === undefined || args.pages === null ? [] : asNumberList(args.pages, "pages"),
      });
      return { text: `Keynote ${keynote.id} saved for paper ${keynote.paperId}.` };
    }

    case "get_keynotes": {
      const id = project();
      const paperIds = optionalStringList(args, "paper_ids");
      const since = optionalNumber(args, "since");
      const keynotes = await store.getKeynotes(id, paperIds, since);
      return listResult(
        `${keynotes.length} keynote(s)${since ? " written in that window" : ""}:`,
        keynotes.map((entry) =>
          [
            `${entry.paperId} (keynote ${entry.id})`,
            `  contributions: ${cap(entry.contributions, 400)}`,
            `  method: ${cap(entry.method, 300)}`,
            `  limitations: ${cap(entry.limitations, 300)}`,
          ].join("\n"),
        ),
        paperIds?.length
          ? "No keynotes for those papers yet."
          : since
            ? "No paper has been read since then. /read is the flow that changes that."
            : "No keynotes for this project yet.",
      );
    }

    case "get_clusters": {
      const clusters = await store.getClusters(project());
      return listResult(
        `${clusters.length} cluster(s):`,
        clusters.map(
          (entry) =>
            `${entry.label} (${entry.paperIds.length} papers): ${cap(entry.theme, 300)}\n  ${entry.paperIds.join(", ")}`,
        ),
        "No corpus map yet. Work one out and save it with put_clusters.",
      );
    }

    case "put_clusters": {
      const id = project();
      const clusters = clusterList(args.clusters);
      await store.putClusters(id, clusters);
      return { text: `Saved ${clusters.length} cluster(s) for project ${id}.` };
    }

    /* ---------------------------------------------------------- claims */

    case "propose_claim": {
      const id = project();
      const claim = await store.proposeClaim(id, requiredText(args, "text"), requiredText(args, "section"));
      return { text: `Claim ${claim.id} proposed in ${claim.section}. Verify it with mark_claim and a quote.` };
    }

    case "mark_claim": {
      const claimId = requiredText(args, "claim_id");
      const status = oneOf(args.status, CLAIM_STATUS_NAMES, "status");
      const evidence = args.evidence === undefined || args.evidence === null ? [] : evidenceList(args.evidence);
      const result = await store.markClaim(claimId, status, evidence);
      const lines = result.evidence.map(
        (entry) => `  ${entry.paperId || "(no paper)"}${entry.page ? ` p.${entry.page}` : ""}: "${cap(entry.quote, 300)}"`,
      );
      return listResult(
        `Claim ${claimId} is now ${status}, with ${result.evidence.length} quote(s).` +
          (status === "verified" && !result.evidence.length
            ? " No quote was saved, so the draft will not use it: call mark_claim again with evidence."
            : ""),
        lines,
        `Claim ${claimId} is now ${status}, with no evidence saved.` +
          (status === "verified"
            ? " The draft only uses claims that carry a quote: call mark_claim again with evidence."
            : ""),
      );
    }

    case "get_claims": {
      const id = project();
      const status = args.status === undefined || args.status === null ? undefined : oneOf(args.status, CLAIM_STATUS_NAMES, "status");
      const claims = await store.getClaims(id, status);
      return listResult(
        `${claims.length} claim(s)${status ? ` (${status})` : ""}:`,
        claims.map((entry) => `${entry.id} [${entry.status}] (${entry.section}) ${cap(entry.text, 300)}`),
        status ? `No ${status} claims in this project.` : "No claims in this project yet.",
      );
    }

    case "get_evidence": {
      const claimId = requiredText(args, "claim_id");
      const evidence = await store.getEvidence(claimId);
      return listResult(
        `${evidence.length} quote(s) for claim ${claimId}:`,
        evidence.map(
          (entry) =>
            `${entry.paperId || "(no paper)"}${entry.page ? ` p.${entry.page}` : ""}${entry.locator ? ` [${entry.locator}]` : ""}: "${cap(entry.quote, 500)}"`,
        ),
        `No evidence saved for claim ${claimId}.`,
      );
    }

    /* ------------------------------------------------------- watching */

    case "write_candidates": {
      const id = project();
      const items = candidateList(args.items);
      // Both of these are Paperly's answer, not the model's: which flow this
      // run belongs to, and the one stamp every row of it carries. See
      // ResearchToolDependencies.runOf.
      const inRun = (context.turnId && deps.runOf?.(context.turnId)) || null;
      const runAt = inRun?.runAt ?? Date.now();
      const flow = inRun?.flow ?? "";
      // Read before writing, so "earlier" means earlier than this call. A row
      // that was already scored is still written -- candidates is a history,
      // and a later run is allowed to think again -- but it is never written
      // silently: `digestPapers` caps what one run may score, so a slot spent
      // on last week's paper is a paper this week never looks at, and a run
      // that leaks them has no other way of finding out. venue_program hides
      // the venue rows this would catch; arXiv and Semantic Scholar have no
      // such filter, and this is how a leak from those shows up.
      const before = new Map<string, number>();
      for (const entry of await store.getCandidates(id)) {
        before.set(entry.paperId, (before.get(entry.paperId) ?? 0) + 1);
      }
      const written = await store.writeCandidates(id, runAt, items, flow);
      const again = written.filter((entry) => before.has(entry.paperId)).length;
      return listResult(
        `Wrote ${written.length} scored paper(s) for project ${id}` +
          (again ? `, ${again} of them scored before this run:` : ":"),
        written.map((entry, index) => {
          const runs = before.get(entry.paperId) ?? 0;
          return (
            `${entry.paperId} score ${entry.score} — ${cap(items[index]?.paper.title ?? "", 160)}` +
            (runs ? ` [already scored in ${runs} earlier run${runs === 1 ? "" : "s"}]` : "")
          );
        }),
        `Wrote nothing: items was empty.`,
      );
    }

    case "get_candidates": {
      const id = project();
      const since = optionalNumber(args, "since");
      const full = optionalText(args, "detail") === "full";
      const candidates = await store.getCandidates(id, since);
      const titles = new Map((await store.getPapers(id)).map((paper) => [paper.id, paper]));
      const header = `${candidates.length} scored paper(s)${since ? " in that window" : ""}:`;
      const empty = "Nothing has been scored for this project yet.";

      // The default is the short form, because the question this tool is asked
      // is almost always "have I judged this one already?". At roughly 400
      // characters a row the long form fitted ten papers into one answer, and a
      // scout that reads ten of twenty-nine has no way to know it is repeating
      // itself.
      // The item key is on the line because it is what `reader` is given. A
      // paper the user has allowed into the library is readable *now*, and a
      // flow that cannot see which ones those are cannot ask for a reading.
      const libraryMark = (paper: PaperRecord | undefined): string =>
        paper?.itemKey ? ` [library ${paper.itemKey}]` : paper?.addedToLibrary ? " [library]" : "";

      if (!full) {
        return listResult(
          header,
          candidates.map(
            (entry) =>
              `${entry.paperId} ${entry.score} — ${cap(titles.get(entry.paperId)?.title ?? "(title not recorded)", 120)}` +
              libraryMark(titles.get(entry.paperId)),
          ),
          empty,
          DEDUP_LIMIT,
        );
      }

      return listResult(
        header,
        candidates.map((entry) => {
          const paper = titles.get(entry.paperId);
          return (
            `${entry.paperId} score ${entry.score} (rel ${entry.relevance}/qual ${entry.quality}/sig ${entry.signal})` +
            `${entry.label ? ` [${entry.label}]` : ""} — ${cap(paper?.title ?? "(title not recorded)", 160)}` +
            `${libraryMark(paper)}\n` +
            `  ${cap(entry.reason, 240)}`
          );
        }),
        empty,
      );
    }

    case "drop_candidate": {
      const id = project();
      const paperId = requiredText(args, "paper_id");
      const why = optionalText(args, "reason");
      const gone = await store.dropCandidate(id, paperId, runOf(context));
      if (!gone) {
        return {
          text:
            `Paper ${paperId} has no row in this run's own scoring, so there is nothing to drop. ` +
            "get_candidates lists what is there; a row from an older run cannot be removed.",
          isError: true,
        };
      }
      return { text: `Dropped ${paperId} from this digest${why ? `: ${why}` : "."}` };
    }

    case "fix_candidate": {
      const id = project();
      const paperId = requiredText(args, "paper_id");
      const patch: Record<string, unknown> = {};
      for (const field of ["score", "relevance", "quality", "signal"] as const) {
        const value = optionalNumber(args, field);
        if (value !== undefined) {
          patch[field] = value;
        }
      }
      for (const field of ["reason", "label"] as const) {
        const value = optionalText(args, field);
        if (value !== undefined) {
          patch[field] = value;
        }
      }
      if (!Object.keys(patch).length) {
        return { text: "fix_candidate was given nothing to change.", isError: true };
      }
      const fixed = await store.updateCandidate(id, paperId, patch, runOf(context));
      if (!fixed) {
        return {
          text:
            `Paper ${paperId} has no row in this run's own scoring, so there is nothing to fix. ` +
            "get_candidates lists what is there.",
          isError: true,
        };
      }
      return {
        text: `${paperId} is now score ${fixed.score} (rel ${fixed.relevance}/qual ${fixed.quality}/sig ${fixed.signal})${fixed.label ? ` [${fixed.label}]` : ""} — ${cap(fixed.reason, 240)}`,
      };
    }

    case "record_feedback": {
      const id = project();
      const paperId = requiredText(args, "paper_id");
      if (typeof args.kept !== "boolean") {
        return { text: `"kept" must be true or false.`, isError: true };
      }
      await store.recordFeedback(id, paperId, args.kept);
      return { text: `Recorded that the user ${args.kept ? "kept" : "dropped"} paper ${paperId}.` };
    }

    case "get_negative_ids": {
      const ids = await store.getNegativeIds(project());
      return listResult(`${ids.length} paper(s) the user dropped:`, ids, "The user has not dropped any paper yet.");
    }

    case "get_positive_ids": {
      const ids = await store.getPositiveIds(project());
      return listResult(`${ids.length} paper(s) the user kept:`, ids, "The user has not kept any paper yet.");
    }

    /* --------------------------------------------------- gaps, ideas */

    case "put_gaps": {
      const id = project();
      const written = await store.putGaps(id, gapList(args.gaps));
      return listResult(
        `Saved ${written.length} gap(s):`,
        written.map((entry) => `${entry.id} (confidence ${entry.confidence}) ${cap(entry.text, 300)}`),
        "Saved nothing.",
      );
    }

    case "get_gaps": {
      const gaps = await store.getGaps(project());
      return listResult(
        `${gaps.length} gap(s):`,
        gaps.map(
          (entry) =>
            `${entry.id} (confidence ${entry.confidence}) ${cap(entry.text, 300)}` +
            `${entry.evidence.length ? `\n  evidence: ${entry.evidence.join(", ")}` : ""}`,
        ),
        "No gaps recorded yet.",
      );
    }

    case "put_idea": {
      const id = project();
      const status = args.status === undefined || args.status === null ? undefined : oneOf(args.status, IDEA_STATUS_NAMES, "status");
      const idea = await store.putIdea(id, requiredText(args, "text"), status);
      return { text: `Idea ${idea.id} saved as ${idea.status}.` };
    }

    case "get_ideas": {
      const id = project();
      const status = args.status === undefined || args.status === null ? undefined : oneOf(args.status, IDEA_STATUS_NAMES, "status");
      const ideas = await store.getIdeas(id, status);
      const wantedIdea = optionalText(args, "idea_id");
      if (wantedIdea) {
        // One idea, whole, for the same reason get_experiments does it: the
        // list caps each entry at 300 characters, and an idea that says what
        // to hold fixed runs past that. Measured: the planner was handed an
        // idea cut off mid-sentence, guessed the rest, and put the guess on
        // the user's approval card as an assumption to check.
        const found = ideas.find((entry) => entry.id === wantedIdea);
        if (!found) {
          return {
            text: `There is no idea ${wantedIdea} in this project. get_ideas with no id lists the ones there are.`,
            isError: true,
          };
        }
        return { text: `${found.id} [${found.status}]\n${brief(found.text, PLAN_LIMIT)}` };
      }
      return listResult(
        `${ideas.length} idea(s)${status ? ` (${status})` : ""}:`,
        ideas.map((entry) => `${entry.id} [${entry.status}] ${cap(entry.text, 300)}`),
        status ? `No ${status} ideas in this project.` : "No ideas in this project yet.",
      );
    }

    case "set_idea_status": {
      const ideaId = requiredText(args, "idea_id");
      const status = oneOf(args.status, IDEA_STATUS_NAMES, "status");
      await store.setIdeaStatus(ideaId, status);
      return { text: `Idea ${ideaId} is now ${status}.` };
    }

    case "add_dead_end": {
      const id = project();
      const record = await store.addDeadEnd(id, requiredText(args, "idea_id"), requiredText(args, "reason"));
      return { text: `Dead end ${record.id} recorded; idea ${record.ideaId} is now dead and should not be proposed again.` };
    }

    case "get_dead_ends": {
      const ends = await store.getDeadEnds(project());
      return listResult(
        `${ends.length} dead end(s):`,
        ends.map((entry) => `${entry.ideaId}: ${cap(entry.reason, 400)}`),
        "No dead ends recorded yet.",
      );
    }

    /* -------------------------------------------------------- council */

    case "post_forum": {
      const id = project();
      const round = optionalNumber(args, "round");
      if (round === undefined) {
        return { text: `"round" is required and must be a whole number.`, isError: true };
      }
      const post = await store.postForum(id, {
        ideaId: requiredText(args, "idea_id"),
        round,
        role: requiredText(args, "role"),
        body: requiredText(args, "body"),
        evidence: optionalStringList(args, "evidence"),
      });
      return { text: `Post ${post.id} added: round ${post.round}, ${post.role}, on idea ${post.ideaId}.` };
    }

    case "get_forum": {
      const id = project();
      const ideaId = optionalText(args, "idea_id");
      const posts = await store.getForum(id, ideaId);
      return listResult(
        `${posts.length} post(s)${ideaId ? ` on idea ${ideaId}` : ""}:`,
        posts.map(
          (entry) =>
            `round ${entry.round} · ${entry.role} · idea ${entry.ideaId}\n  ${cap(entry.body, 600)}` +
            `${entry.evidence.length ? `\n  evidence: ${entry.evidence.join(", ")}` : ""}`,
        ),
        ideaId ? `Nothing has been said about idea ${ideaId} yet.` : "The council has not met yet.",
      );
    }

    case "set_elo": {
      const id = project();
      const rating = optionalNumber(args, "rating");
      if (rating === undefined) {
        return { text: `"rating" is required and must be a number.`, isError: true };
      }
      const ideaId = requiredText(args, "idea_id");
      await store.setElo(id, ideaId, rating);
      return { text: `Idea ${ideaId} is rated ${rating}.` };
    }

    case "get_ranking": {
      const ranking = await store.getRanking(project());
      return listResult(
        `${ranking.length} idea(s), best first:`,
        ranking.map((entry) => `${entry.rating} · ${entry.ideaId} [${entry.status}] ${cap(entry.text, 240)}`),
        "No ideas to rank yet.",
      );
    }

    /* ---------------------------------------------------- experiments */

    case "put_plan": {
      const id = project();
      const seed = optionalNumber(args, "seed");
      if (seed === undefined) {
        return { text: `"seed" is required and must be a whole number.`, isError: true };
      }
      const experiment = await store.putPlan(id, requiredText(args, "idea_id"), asRecord(args.config, "config"), seed);
      return {
        text:
          `Experiment ${experiment.id} planned for idea ${experiment.ideaId}, seed ${experiment.seed}.\n` +
          "Running it needs request_approval (kind run_experiment) first.",
      };
    }

    case "log_experiment": {
      const experimentId = requiredText(args, "experiment_id");
      const status = args.status === undefined || args.status === null ? undefined : oneOf(args.status, EXPERIMENT_STATUS_NAMES, "status");
      // The runner knows where it ran and still left this empty, so the state
      // pointed at nothing. Default it to the flow's own run directory: that
      // folder holds the script and whatever the run wrote, which is what
      // anyone following the trace is looking for.
      const tracePath =
        optionalText(args, "trace_path") ?? deps.shell?.runDirectory(context.turnId ?? "") ?? undefined;
      await deps.store.logExperiment(experimentId, {
        metric: args.metric === undefined || args.metric === null ? undefined : asRecord(args.metric, "metric"),
        tracePath,
        status,
      });
      return { text: `Experiment ${experimentId} updated${status ? ` (${status})` : ""}.` };
    }

    case "get_experiments": {
      const experiments = await store.getExperiments(project());
      const wanted = optionalText(args, "experiment_id");
      if (wanted) {
        // One experiment, whole. The list below shortens `config` and `metric`
        // to keep a long project readable, but the agent that is about to run
        // an experiment needs the plan exactly as it was written: a truncated
        // config is a run that measures something else, or -- measured -- a
        // runner that stops and says the plan is cut off.
        const found = experiments.find((entry) => entry.id === wanted);
        if (!found) {
          return {
            text: `There is no experiment ${wanted} in this project. get_experiments with no id lists the ones there are.`,
            isError: true,
          };
        }
        return {
          text:
            `${found.id} [${found.status}] idea ${found.ideaId}, seed ${found.seed}\n` +
            `config: ${brief(found.config, PLAN_LIMIT)}\n` +
            `metric: ${brief(found.metric, PLAN_LIMIT)}` +
            `${found.tracePath ? `\ntrace: ${found.tracePath}` : ""}`,
        };
      }
      return listResult(
        `${experiments.length} experiment(s):`,
        experiments.map(
          (entry) =>
            `${entry.id} [${entry.status}] idea ${entry.ideaId}, seed ${entry.seed}\n` +
            `  config: ${brief(entry.config, 300)}\n  metric: ${brief(entry.metric, 300)}` +
            `${entry.tracePath ? `\n  trace: ${entry.tracePath}` : ""}`,
        ),
        "No experiments planned for this project yet.",
      );
    }

    case "set_champion": {
      const id = project();
      const ideaId = requiredText(args, "idea_id");
      await store.setChampion(id, ideaId);
      return { text: `Idea ${ideaId} is the project's champion; any earlier champion is back to proposed.` };
    }

    /* ------------------------------------------------------ decisions */

    case "record_decision": {
      const id = project();
      const decidedBy = args.decided_by === undefined || args.decided_by === null
        ? "coordinator"
        : oneOf(args.decided_by, ["user", "coordinator"], "decided_by");
      const decision = await store.recordDecision(
        id,
        requiredText(args, "kind"),
        asRecord(args.payload, "payload"),
        decidedBy,
      );
      return { text: `Decision ${decision.id} recorded (${decision.kind}, decided by ${decision.decidedBy}).` };
    }

    /* ------------------------------------------------------- approval */

    case "request_approval":
      return requestApproval(args, context, deps);

    case "write_run_file": {
      if (!deps.shell) {
        return { text: "This Paperly build runs no experiments, so there is nowhere to write a file.", isError: true };
      }
      const written = await deps.shell.writeRunFile(
        context.turnId ?? "",
        requiredText(args, "name"),
        requiredBody(args, "contents"),
      );
      if ("error" in written) {
        return { text: written.error, isError: true };
      }
      return { text: `Written: ${written.path}. Run it with \`cd <run directory> && …\`.` };
    }

    case "approve_tool":
      return approveTool(args, context, deps);

    default:
      return {
        text: `There is no tool called ${name} on the research state. Call tools/list to see what there is.`,
        isError: true,
      };
  }
}

/**
 * One tool call. Nothing here throws: a bad argument, a missing project and a
 * store that failed all come back as text the model can act on, because a
 * thrown error reaches the CLI as a transport failure instead of an answer.
 */
export async function callResearchStateTool(
  name: string,
  args: Record<string, unknown>,
  context: ResearchToolContext,
  deps: ResearchToolDependencies,
): Promise<McpToolResult> {
  try {
    return await run(name, args || {}, context, deps);
  } catch (error) {
    return { text: reasonOf(error), isError: true };
  }
}

export function createResearchStateHost(
  context: ResearchToolContext,
  deps: ResearchToolDependencies,
): McpHost {
  return {
    serverInfo: { name: "research_state", title: "Paperly research state", version: deps.version },
    instructions: HOST_INSTRUCTIONS,
    tools: () => RESEARCH_STATE_TOOLS,
    call: (name, args) => callResearchStateTool(name, args, context, deps),
  };
}
