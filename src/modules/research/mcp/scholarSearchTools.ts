// The scholar-search MCP server: where Research Studio's candidates come from.
//
// arXiv, Semantic Scholar, OpenReview and Hugging Face's daily list, all read
// through one injected `fetchText`, so this file stays pure: its test loads it
// straight into Node and feeds it recorded bodies, a fake clock and a fake
// sleep. Only erasable TypeScript and `import type` here, like the rest of the
// pure research modules.
//
// Two rules in here are load-bearing rather than tidy:
//
//  * arXiv's terms of use allow one request every three seconds from one
//    caller, and no parallel bursts. Every arXiv call goes through the throttle
//    below; a digest that wants fifty papers waits rather than hammers.
//  * No PDF is ever fetched. Paperly keeps metadata and a link back to the
//    source, so no publisher's file is copied onto the user's machine by this
//    surface or re-served from it.
//
// Hugging Face's daily list is a popularity signal, not a source of record, so
// it is the one tool here that never fails: a broken day would otherwise take
// the whole digest with it.

import type { McpHost, McpTool, McpToolResult } from "../../agent/mcpProtocol";
import type { VenueFailure, VenueProgram, VenueRow, VenueSource } from "../venueProgram.ts";
import {
  attachAbstracts,
  countsLine,
  isFailure,
  parseAnthologyProgram,
  parseMiniconfProgram,
  parsePmlrProgram,
  pmlrVolumeUrl,
  resolveVenue,
  selectVenueRows,
  venueLabel,
} from "../venueProgram.ts";

/** arXiv's published rate limit, in milliseconds. Not a tuning knob. */
export const ARXIV_MIN_INTERVAL_MS = 3000;
/**
 * Where the wait starts when arXiv refuses and does not say for how long, and
 * how far it is allowed to grow.
 *
 * One request every three seconds is arXiv's published rate, and Paperly has
 * always honoured it -- yet a real digest still collected `429, 429, HTTP 0`
 * from three calls in a row. The interval is a floor, not a promise: arXiv
 * answers for its own reasons, and when it refuses the only correct response is
 * to go slower, not to rephrase the query. Three seconds later is not slower in
 * any way arXiv would notice.
 */
export const ARXIV_BACKOFF_BASE_MS = 15000;
export const ARXIV_BACKOFF_MAX_MS = 300000;

/** Results are read by a model in a long flow: keep each answer small. */
const RESULT_LIMIT = 4000;

const SUMMARY_LIMIT = 160;
const CONTEXT_LIMIT = 220;
/**
 * An abstract shorter than this says less than the title it sits under. One
 * sentence of a real abstract is about this long, and a live sweep of ten rows
 * had room for 112 characters each, so the bar sits below that.
 */
const MIN_ABSTRACT = 100;

export interface ScholarDependencies {
  /** One HTTP GET. The real one is Zotero.HTTP.request; the test fakes it. */
  fetchText(
    url: string,
    headers?: Record<string, string>,
    options?: {
      /**
       * How long to wait, when 30 seconds is not enough. A venue program is
       * one file of tens of megabytes -- NeurIPS 2026 measured 22.7 MB and 36
       * seconds on 2026-12-07 -- so the default timeout fails the biggest
       * venues and only the biggest venues.
       */
      timeoutMs?: number;
    },
  ): Promise<{
    status: number;
    text: string;
    /** The `Retry-After` header when the server sent one, raw. */
    retryAfter?: string;
  }>;
  /** The Semantic Scholar key from the pref agent.research.s2ApiKey, or "". */
  s2ApiKey(): string;
  now(): number;
  sleep(ms: number): Promise<void>;
  version: string;
}

/**
 * The one thing this server is allowed to know about the project a flow is
 * running for (ADR-0012). Separate from `ScholarDependencies` on purpose: the
 * dependencies are shared across a whole flow, because that is what makes the
 * arXiv throttle one caller, while this is per request, because the project is
 * whatever `X-Paperly-Project` said on that request.
 *
 * Only `venue_program` reads it. Every other tool here takes every id and
 * keyword explicitly and is handed nothing, and a test holds that.
 */
export interface ScholarProject {
  /** From `X-Paperly-Project`, or null when the caller named no project. */
  projectId: string | null;
  /** The rows of one venue the project already holds: source_id -> label. */
  heldVenueRows(venue: string): Promise<{ sourceId: string; label: string }[]>;
}

/* -------------------------------------------------------------- throttle */

export interface Throttle {
  /**
   * Hold every later call back by at least this long, on top of the usual
   * interval. This is how a refusal reaches the *next* request: a model told
   * "wait a few seconds" does not wait, it asks again, and arXiv answers 429
   * again. Making the wait the throttle's job rather than the model's is what
   * turns three refusals into one.
   */
  penalize(ms: number): void;
  run<T>(task: () => Promise<T>): Promise<T>;
}

/**
 * Serialises tasks and keeps at least `minIntervalMs` between the moments they
 * start. Measuring from the start, not the end, is what arXiv asks for: one
 * request every three seconds, whatever each request costs.
 *
 * Pure, so the test can prove the waits with a counted clock instead of really
 * waiting nine seconds for three calls.
 */
export function createThrottle(
  deps: { now(): number; sleep(ms: number): Promise<void> },
  minIntervalMs: number,
): Throttle {
  // The tail of the queue. Failures are swallowed here only so that one bad
  // request does not stop the ones behind it; the caller still sees its own.
  let queue: Promise<unknown> = Promise.resolve();
  let startedLast: number | null = null;
  /** Set by penalize: no call starts before this moment. */
  let notBefore = 0;

  function run<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(async () => {
      if (startedLast !== null) {
        const remaining = minIntervalMs - (deps.now() - startedLast);
        if (remaining > 0) {
          await deps.sleep(remaining);
        }
      }
      // Read after the interval wait, not before: a penalty handed out while
      // this call was queued still applies to it.
      const held = notBefore - deps.now();
      if (held > 0) {
        await deps.sleep(held);
      }
      startedLast = deps.now();
      return task();
    });
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function penalize(ms: number): void {
    if (ms > 0) {
      notBefore = Math.max(notBefore, deps.now() + ms);
    }
  }

  return { run, penalize };
}

/**
 * How long a `Retry-After` header asks for, in milliseconds, or null.
 *
 * The header comes in two shapes and servers use both: a number of seconds, and
 * an HTTP date. A date in the past, or one we cannot read, is not an answer.
 */
export function retryAfterMs(header: string, now: number): number | null {
  const text = String(header || "").trim();
  if (!text) {
    return null;
  }
  if (/^\d+$/.test(text)) {
    return Number(text) * 1000;
  }
  const at = Date.parse(text);
  if (Number.isNaN(at)) {
    return null;
  }
  const wait = at - now;
  return wait > 0 ? wait : null;
}

/**
 * How long to hold arXiv off after it refuses.
 *
 * What the server asked for, if it asked; otherwise doubling from the base, so
 * a flow that keeps being refused keeps giving more room instead of knocking at
 * the same rate. `strikes` counts refusals in a row: it is reset by the first
 * answer that comes back.
 */
export function arxivBackoffMs(header: string, strikes: number, now: number): number {
  const asked = retryAfterMs(header, now);
  if (asked !== null) {
    return Math.min(asked, ARXIV_BACKOFF_MAX_MS);
  }
  const doubled = ARXIV_BACKOFF_BASE_MS * 2 ** Math.max(0, strikes - 1);
  return Math.min(doubled, ARXIV_BACKOFF_MAX_MS);
}

/**
 * What to tell a model when arXiv will not answer.
 *
 * The old message -- "It rejects malformed queries and throttles callers; wait
 * a few seconds and try one simpler query" -- was given for every status, so a
 * throttled model did the one thing that cannot help: it simplified the query
 * and asked again, immediately, twice. A refusal and a bad query are different
 * problems and only one of them is the caller's fault.
 */
export function arxivFailure(status: number, waitMs: number): string {
  const seconds = Math.round(waitMs / 1000);
  if (status === 429 || status === 0) {
    const what =
      status === 429
        ? "arXiv is refusing requests from this machine for now (HTTP 429)"
        : "arXiv dropped the connection without answering, which is how it refuses when it is busy";
    return (
      `${what}. Paperly is already holding the next arXiv call back by about ${seconds} seconds, so you do not ` +
      "need to wait yourself, and simplifying the query will not help -- it is the rate, not the query. Ask once " +
      "more if arXiv matters to this flow; if it refuses again, score on the other sources and say in your report " +
      "that arXiv was out for this run."
    );
  }
  if (status === 400) {
    return "arXiv rejected the query as malformed (HTTP 400). Try one simpler query: fewer terms, one category.";
  }
  return `arXiv answered HTTP ${status}. Report it and score on the other sources.`;
}

const throttles = new WeakMap<ScholarDependencies, Throttle>();
/** Refusals in a row, per dependency set: reset by the first real answer. */
const arxivStrikes = new WeakMap<ScholarDependencies, number>();

/** One throttle per dependency object, so it spans calls within a flow. */
function arxivThrottle(deps: ScholarDependencies): Throttle {
  let throttle = throttles.get(deps);
  if (!throttle) {
    throttle = createThrottle(deps, ARXIV_MIN_INTERVAL_MS);
    throttles.set(deps, throttle);
  }
  return throttle;
}

/** What arXiv said, and how long Paperly is now holding it off for. */
export interface ArxivAnswer {
  status: number;
  text: string;
  /** Zero unless arXiv refused: then the back-off the throttle was given. */
  waitMs: number;
}

/**
 * One arXiv GET, through the one queue, with the refusal book-keeping.
 *
 * Exported because arXiv is asked from outside this server too: library.ts
 * looks a paper up by title while filing it. That call has to go through *this*
 * function rather than its own copy, because arXiv's limit is per caller, not
 * per feature -- a filing request racing a digest's query is the burst arXiv
 * answers 429 to, and a 429 collected by one of them has to slow the other
 * down. The throttle and the strike count are keyed on the dependency object,
 * and researchService hands out one of those for the whole app.
 */
export async function arxivGet(url: string, deps: ScholarDependencies): Promise<ArxivAnswer> {
  const throttle = arxivThrottle(deps);
  const answer = await throttle.run(() => deps.fetchText(url, { Accept: "application/atom+xml" }));
  if (answer.status < 200 || answer.status >= 300) {
    let waitMs = 0;
    if (answer.status === 429 || answer.status === 0) {
      const strikes = (arxivStrikes.get(deps) ?? 0) + 1;
      arxivStrikes.set(deps, strikes);
      waitMs = arxivBackoffMs(answer.retryAfter ?? "", strikes, deps.now());
      throttle.penalize(waitMs);
    }
    return { status: answer.status, text: answer.text, waitMs };
  }
  // An answer clears the slate: the next refusal starts the back-off over.
  arxivStrikes.delete(deps);
  return { status: answer.status, text: answer.text, waitMs: 0 };
}

/* --------------------------------------------------------------- scoring */

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * The digest's one ranking rule, written down once so the Coordinator and the
 * window cannot drift apart: relevance carries it, acceptance is worth a
 * quarter, and the noisy signals (upvotes, citation velocity) a sixth.
 */
export function scoreCandidate(parts: { relevance: number; quality: number; signal: number }): number {
  const raw =
    0.6 * clamp01(parts.relevance) + 0.25 * clamp01(parts.quality) + 0.15 * clamp01(parts.signal);
  return Math.round(raw * 1000) / 1000;
}

/**
 * Quality from a venue label such as "oral@NeurIPS 2026". Anything that is not
 * an acceptance decision scores whatever the caller thinks a preprint is worth,
 * which is a judgement about the project, not about the paper.
 */
export function qualityFromLabel(label: string, preprintScore = 0.4): number {
  const text = String(label || "").toLowerCase();
  if (text.includes("spotlight")) {
    return 0.85;
  }
  if (text.includes("oral")) {
    return 1;
  }
  if (text.includes("poster")) {
    return 0.7;
  }
  return clamp01(preprintScore);
}

/* ----------------------------------------------------------------- text */

function failureMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function trim(text: string, limit: number): string {
  const flat = collapse(text);
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

function toStringArray(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? // Models hand a list over as "cs.LG, cs.CL" often enough to accept it.
        value.split(",")
      : [];
  return raw.map((entry) => String(entry ?? "").trim()).filter(Boolean);
}

function toLimit(value: unknown, fallback: number, most: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) {
    return fallback;
  }
  return Math.min(most, Math.floor(number));
}

interface ScholarPaper {
  title: string;
  year: string;
  /** "2026-11-29", "2026-11" or "": what the source said, nothing inferred. */
  published: string;
  venue: string;
  authors: string[];
  id: string;
  link: string;
  /** What this tool is about: contexts, upvotes, a decision, a category. */
  extra: string[];
}

function paperLine(index: number, paper: ScholarPaper): string {
  // The date when the source gave one, the year otherwise: a model can only
  // pass on what it was shown, and `published` is what the digest draws.
  const where = [paper.published || paper.year, paper.venue].filter(Boolean).join(", ");
  const authors =
    paper.authors.length > 4
      ? `${paper.authors.slice(0, 4).join(", ")}, et al.`
      : paper.authors.join(", ");
  const parts = [`${index}. ${paper.title || "(untitled)"}${where ? ` (${where})` : ""}`];
  parts.push(authors || "authors unknown");
  parts.push(paper.id || "no id");
  if (paper.link) {
    parts.push(paper.link);
  }
  for (const field of paper.extra) {
    if (field) {
      parts.push(field);
    }
  }
  return parts.join(" — ");
}

/** How long an answer with all of these rows would be. */
function listLength(header: string, papers: ScholarPaper[]): number {
  return papers.reduce((used, paper, index) => used + paperLine(index + 1, paper).length + 1, header.length);
}

/**
 * How many of these rows fit under this header, within the result limit.
 *
 * A handler that reports "40 shown" and then hands listResult 40 rows it cuts
 * to 13 has told the model something false, and the first live sweep was told
 * exactly that. Count first, then say the number you are going to print.
 */
function fitCount(header: string, papers: ScholarPaper[]): number {
  let used = header.length;
  let kept = 0;
  for (const [index, paper] of papers.entries()) {
    const line = paperLine(index + 1, paper).length + 1;
    if (kept && used + line > RESULT_LIMIT) {
      break;
    }
    kept += 1;
    used += line;
  }
  return kept;
}

/** Numbered list under a header, cut to the result limit and saying so. */
function listResult(header: string, papers: ScholarPaper[], notes: string[]): McpToolResult {
  const lines = papers.map((paper, index) => paperLine(index + 1, paper));
  const tail = notes.filter(Boolean);
  const kept = lines.slice(0, fitCount(header, papers));
  if (kept.length < lines.length) {
    tail.push(
      `(${lines.length - kept.length} of ${lines.length} results were cut to keep this answer short; ask again with a smaller limit or a narrower query.)`,
    );
  }
  return { text: [header, kept.join("\n"), tail.join("\n")].filter(Boolean).join("\n\n") };
}

/* ----------------------------------------------------------- arXiv parsing */

export interface ArxivEntry {
  /** The abs URL arXiv gives as the entry id. */
  id: string;
  /** Just the identifier, version included: "2405.01234v2". */
  arxivId: string;
  title: string;
  summary: string;
  published: string;
  updated: string;
  authors: string[];
  primaryCategory: string;
  categories: string[];
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.charAt(0) === "#") {
      const code =
        body.charAt(1) === "x" || body.charAt(1) === "X"
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : whole;
    }
    const named = ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

/** The bodies of the <entry> elements, without needing them to be well-formed. */
function entryBlocks(xml: string): string[] {
  const blocks: string[] = [];
  let at = 0;
  for (;;) {
    const open = xml.indexOf("<entry", at);
    if (open < 0) {
      break;
    }
    const after = xml.charAt(open + 6);
    const head = xml.indexOf(">", open);
    if (head < 0) {
      break;
    }
    if (after !== ">" && !/\s/.test(after)) {
      at = head + 1;
      continue;
    }
    const close = xml.indexOf("</entry>", head);
    const end = close < 0 ? xml.length : close;
    blocks.push(xml.slice(head + 1, end));
    at = close < 0 ? xml.length : close + 8;
  }
  return blocks;
}

function tagText(block: string, name: string): string {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(block);
  return match ? decodeEntities(collapse(match[1])) : "";
}

function attributeValues(block: string, tag: string, attribute: string): string[] {
  const found: string[] = [];
  const pattern = new RegExp(`<${tag}(\\s[^>]*)?/?>`, "g");
  for (;;) {
    const match = pattern.exec(block);
    if (!match) {
      break;
    }
    const value = new RegExp(`\\b${attribute}\\s*=\\s*"([^"]*)"`).exec(match[1] || "");
    if (value) {
      found.push(decodeEntities(value[1]));
    }
  }
  return found;
}

/**
 * A tolerant reader for arXiv's Atom feed. There is no DOM parser in a plugin
 * sandbox worth reaching for here, and none at all in the Node process that
 * runs this file's test, so the feed is read as text: entry by entry, tag by
 * tag, ignoring whatever else arXiv puts in the document.
 */
export function parseArxivAtom(xml: string): ArxivEntry[] {
  const entries: ArxivEntry[] = [];
  for (const block of entryBlocks(String(xml || ""))) {
    const id = tagText(block, "id");
    const authors: string[] = [];
    const authorPattern = /<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/g;
    for (;;) {
      const match = authorPattern.exec(block);
      if (!match) {
        break;
      }
      const name = tagText(match[1], "name");
      if (name) {
        authors.push(name);
      }
    }
    const categories = attributeValues(block, "category", "term");
    const primary = attributeValues(block, "arxiv:primary_category", "term");
    const title = tagText(block, "title");
    if (!id && !title) {
      continue;
    }
    entries.push({
      id,
      arxivId: /\/abs\/(.+)$/.exec(id)?.[1] || id,
      title,
      summary: tagText(block, "summary"),
      published: tagText(block, "published"),
      updated: tagText(block, "updated"),
      authors,
      primaryCategory: primary[0] || categories[0] || "",
      categories,
    });
  }
  return entries;
}

/* ------------------------------------------------------------------ tools */

const NO_PDF = "Metadata and a link only: Paperly never downloads the PDF.";

export const SCHOLAR_SEARCH_TOOLS: McpTool[] = [
  {
    name: "arxiv_query",
    title: "arXiv query",
    description:
      `New arXiv submissions in given categories matching given keywords, newest first. ${NO_PDF} ` +
      "arXiv allows one request every three seconds, so several calls in a row take seconds each: ask for one wide query rather than many narrow ones.",
    inputSchema: {
      type: "object",
      properties: {
        categories: {
          type: "array",
          description: 'arXiv categories, e.g. ["cs.LG", "cs.CL"]. At least one of categories or keywords.',
        },
        keywords: {
          type: "array",
          description: 'Phrases to match anywhere in the record, e.g. ["chain of thought"].',
        },
        since: {
          type: "string",
          description: "ISO date (2026-11-01); entries submitted before it are dropped.",
        },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "At most this many (default 15)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "s2_recommend",
    title: "Semantic Scholar recommendations",
    description:
      "Papers Semantic Scholar recommends from papers the project keeps (positive) and papers the user has dropped (negative). " +
      "Paperly can only reach the single-paper form of this endpoint, so the first positive id is used and negatives are ignored; " +
      `drop what you do not want yourself. ${NO_PDF}`,
    inputSchema: {
      type: "object",
      properties: {
        positiveIds: {
          type: "array",
          description: 'Paper ids Semantic Scholar understands, e.g. ["arXiv:2405.01234", "DOI:10.1145/3442188"].',
        },
        negativeIds: { type: "array", description: "Ids to steer away from, when the endpoint supports it." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "At most this many (default 20)." },
      },
      required: ["positiveIds"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "s2_forpaper",
    title: "Recommendations for one paper",
    description: `Papers Semantic Scholar recommends from one paper. ${NO_PDF}`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: 'A Semantic Scholar paper id, "arXiv:2405.01234", "DOI:…" or "CorpusId:…".' },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "At most this many (default 20)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "s2_citations",
    title: "Citations of a paper",
    description:
      "Papers that cite a paper, with the sentence each one cites it in and whether the citation is influential. " +
      `Use it to see what a core paper has set off since. ${NO_PDF}`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: 'A Semantic Scholar paper id, "arXiv:2405.01234" or "DOI:…".' },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "At most this many (default 20)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "s2_author_papers",
    title: "An author's papers",
    description: `Papers by one Semantic Scholar author id, for following a group's output. ${NO_PDF}`,
    inputSchema: {
      type: "object",
      properties: {
        authorId: { type: "string", description: "A Semantic Scholar author id, e.g. 1741101." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "At most this many (default 20)." },
      },
      required: ["authorId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "venue_program",
    title: "A venue's accepted papers",
    description:
      "Every paper a conference accepted, read from the program the conference itself publishes, with the venue's own " +
      "decision where it publishes one: oral, spotlight or poster. This is what a conference sweep runs on. ICML, ICLR, " +
      "NeurIPS, ECCV, ICCV and AISTATS carry decisions; ACL, EMNLP and Findings carry only which volume a paper is in, " +
      "because ACL publishes no decision. A venue with no readable program says so and says what was tried, rather than " +
      "scoring a part of it. Filter with `match`: a venue has thousands of papers and this answer is short. Rows this " +
      "project already scored in an earlier sweep are left out and counted, so a second sweep sees new papers rather " +
      "than the slice the first one read; a row whose label has changed since is never left out, because that is the " +
      `venue's verdict arriving. ${NO_PDF}`,
    inputSchema: {
      type: "object",
      properties: {
        venue: { type: "string", description: 'The venue and its year: "ICML 2026", "ACL 2026", "NeurIPS 2026".' },
        match: {
          type: "array",
          description:
            "Words to look for in the title, the keywords and the abstract. A row has to carry at least one. Leave it " +
            "out only to count the venue, never to read it: without it the answer is the first few rows of thousands.",
        },
        only: {
          type: "string",
          enum: ["all", "oral", "oral+spotlight"],
          description: '"all" (the default), or narrow it to the talks the venue chose.',
        },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "At most this many rows (default 25)." },
        withAbstracts: {
          type: "boolean",
          description:
            "Read abstracts too (the default). They are a second file of several megabytes, fetched once per venue.",
        },
      },
      required: ["venue"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "openreview_venue",
    title: "OpenReview venue",
    description:
      "Submissions to an OpenReview venue. OpenReview has put a browser challenge in front of anonymous reads since " +
      "2026-12-06, so this answers 403 for every venue; it is kept for the day that lifts. For a conference sweep use " +
      `venue_program, which reads the conference's own program. ${NO_PDF}`,
    inputSchema: {
      type: "object",
      properties: {
        venueId: { type: "string", description: 'A venue id, e.g. "ICLR.cc/2026/Conference".' },
        withReplies: {
          type: "boolean",
          description: "Also read each submission's replies, where decisions usually live. Slower.",
        },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "At most this many (default 50)." },
      },
      required: ["venueId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "hf_daily",
    title: "Hugging Face daily papers",
    description:
      "Today's Hugging Face daily papers with their upvotes. A popularity signal only, and never an error: " +
      `if the list is unavailable this says so and the digest carries on without it. ${NO_PDF}`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

const HOST_INSTRUCTIONS =
  "scholar-search reads arXiv, Semantic Scholar, the conferences' own programs and Hugging Face. " +
  "venue_program leaves out the rows this project already scored, so reading a venue twice with the same words is " +
  "answered honestly rather than repeated; everything else here knows nothing about the user's project. " +
  "A conference sweep runs on venue_program: OpenReview put a browser challenge in front of anonymous reads on " +
  "2026-12-06 and openreview_venue has answered 403 for every venue since, so it is kept only for the day that lifts. " +
  "arXiv is throttled to one request every three seconds, one at a time, as its terms of use require: expect arxiv_query to take seconds and batch your categories into one call. " +
  "No PDF is ever fetched or stored; you get metadata and a link to the source, and a paper's text only once the user has added it to their library. " +
  "Hugging Face's daily list is a secondary popularity signal: it never fails the flow, so treat a missing list as no news. " +
  "Score candidates as 0.60 relevance + 0.25 quality + 0.15 signal.";

/* ------------------------------------------------------------------ arXiv */

function searchQuery(categories: string[], keywords: string[]): string {
  const groups: string[] = [];
  if (categories.length) {
    groups.push(`(${categories.map((category) => `cat:${category}`).join(" OR ")})`);
  }
  if (keywords.length) {
    groups.push(
      `(${keywords.map((keyword) => `all:"${keyword.replace(/"/g, "")}"`).join(" OR ")})`,
    );
  }
  return groups.join(" AND ");
}

async function arxivQuery(args: Record<string, unknown>, deps: ScholarDependencies): Promise<McpToolResult> {
  const categories = toStringArray(args.categories);
  const keywords = toStringArray(args.keywords);
  if (!categories.length && !keywords.length) {
    return {
      text: "arxiv_query needs at least one category or keyword. Categories look like cs.LG; keywords are phrases such as \"speculative decoding\".",
      isError: true,
    };
  }
  const limit = toLimit(args.limit, 15, 50);
  const since = args.since === undefined || args.since === null ? "" : String(args.since).trim();
  let sinceAt = 0;
  if (since) {
    sinceAt = Date.parse(since.length === 10 ? `${since}T00:00:00Z` : since);
    if (!Number.isFinite(sinceAt)) {
      return { text: `"${since}" is not a date Paperly could read; use 2026-11-01.`, isError: true };
    }
  }
  // Asking for more than the limit leaves room for the `since` cut below.
  const wanted = Math.min(100, sinceAt ? limit * 2 : limit);
  // https, not http: arXiv answers plain http with a 301 to exactly this URL
  // over TLS, so every query was paying for a redirect, and a cross-scheme
  // redirect is one more thing that can go wrong inside Gecko between Paperly
  // and an answer.
  const url =
    "https://export.arxiv.org/api/query?search_query=" +
    encodeURIComponent(searchQuery(categories, keywords)) +
    `&start=0&max_results=${wanted}&sortBy=submittedDate&sortOrder=descending`;

  const answer = await arxivGet(url, deps);
  if (answer.status < 200 || answer.status >= 300) {
    return { text: arxivFailure(answer.status, answer.waitMs), isError: true };
  }
  const entries = parseArxivAtom(answer.text);
  if (!entries.length) {
    if (!/<feed[\s>]/.test(answer.text)) {
      return {
        text: "arXiv did not return an Atom feed. Its API was probably down or behind an error page; try again in a minute.",
        isError: true,
      };
    }
    return { text: `No arXiv submissions match ${searchQuery(categories, keywords)}.` };
  }
  const fresh = sinceAt
    ? entries.filter((entry) => {
        const at = Date.parse(entry.published || entry.updated);
        return !Number.isFinite(at) || at >= sinceAt;
      })
    : entries;
  const notes: string[] = [];
  if (sinceAt && fresh.length < entries.length) {
    notes.push(`(${entries.length - fresh.length} older than ${since} were dropped.)`);
  }
  const papers: ScholarPaper[] = fresh.slice(0, limit).map((entry) => ({
    title: entry.title,
    year: (entry.published || entry.updated).slice(0, 4),
    published: (entry.published || entry.updated).slice(0, 10),
    venue: "arXiv",
    authors: entry.authors,
    id: `arXiv:${entry.arxivId}`,
    link: entry.id,
    extra: [
      entry.primaryCategory,
      entry.published ? `submitted ${entry.published.slice(0, 10)}` : "",
      trim(entry.summary, SUMMARY_LIMIT),
    ],
  }));
  if (!papers.length) {
    return { text: `All ${entries.length} arXiv matches were submitted before ${since}.` };
  }
  return listResult(
    `arXiv, newest first — ${searchQuery(categories, keywords)}`,
    papers,
    notes,
  );
}

/* -------------------------------------------------------- Semantic Scholar */

const KEY_NOTICE =
  "No Semantic Scholar API key is set, so Paperly is sharing the public pool and may be rate limited. You can add one in Paperly's settings, under Research Studio.";

interface S2Answer {
  data?: unknown;
  failure?: McpToolResult;
}

async function s2Json(url: string, deps: ScholarDependencies): Promise<S2Answer> {
  const key = deps.s2ApiKey();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) {
    headers["x-api-key"] = key;
  }
  const answer = await deps.fetchText(url, headers);
  if (answer.status === 429) {
    return {
      failure: {
        text:
          "Semantic Scholar is rate limiting Paperly (HTTP 429). " +
          (key
            ? "Even with a key the per-second limit is low: wait a few seconds and ask for fewer papers."
            : "The shared pool allows very few requests; an API key fixes this. Add one in Paperly's settings, under Research Studio, then try again."),
        isError: true,
      },
    };
  }
  if (answer.status === 404) {
    return {
      failure: {
        text: "Semantic Scholar does not know that id. Try another form of it: arXiv:2405.01234, DOI:10.1145/3442188 or CorpusId:12345.",
        isError: true,
      },
    };
  }
  if (answer.status < 200 || answer.status >= 300) {
    return {
      failure: {
        text: `Semantic Scholar answered HTTP ${answer.status}. Try again in a moment; if it keeps happening, carry on without it and say so.`,
        isError: true,
      },
    };
  }
  try {
    return { data: JSON.parse(answer.text) };
  } catch (error) {
    return {
      failure: {
        text: `Semantic Scholar's answer was not JSON (${failureMessage(error)}). That is usually a maintenance page; try again in a minute.`,
        isError: true,
      },
    };
  }
}

function withKeyNotice(notes: string[], deps: ScholarDependencies): string[] {
  return deps.s2ApiKey() ? notes : [...notes, KEY_NOTICE];
}

function authorNames(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .map((author) =>
          author && typeof author === "object"
            ? String((author as { name?: unknown }).name ?? "")
            : String(author ?? ""),
        )
        .map((name) => name.trim())
        .filter(Boolean)
    : [];
}

function externalId(paper: Record<string, unknown>): { id: string; link: string } {
  const external = (paper.externalIds || {}) as Record<string, unknown>;
  const arxiv = external.ArXiv ? String(external.ArXiv) : "";
  const doi = external.DOI ? String(external.DOI) : "";
  const paperId = paper.paperId ? String(paper.paperId) : "";
  if (arxiv) {
    return { id: `arXiv:${arxiv}`, link: `https://arxiv.org/abs/${arxiv}` };
  }
  if (doi) {
    return { id: `DOI:${doi}`, link: `https://doi.org/${doi}` };
  }
  if (paperId) {
    return { id: `S2:${paperId}`, link: `https://www.semanticscholar.org/paper/${paperId}` };
  }
  return { id: "", link: "" };
}

function s2Paper(raw: unknown, extra: string[] = []): ScholarPaper {
  const paper = (raw || {}) as Record<string, unknown>;
  const { id, link } = externalId(paper);
  const citations = Number(paper.citationCount);
  return {
    title: collapse(String(paper.title ?? "")),
    year: paper.year ? String(paper.year) : "",
    // S2 answers with publicationDate only when it knows one, and for a lot of
    // preprints it does not; the year is still there.
    published: /^\d{4}(-\d{2}){0,2}$/.test(String(paper.publicationDate ?? ""))
      ? String(paper.publicationDate)
      : "",
    venue: collapse(String(paper.venue ?? "")),
    authors: authorNames(paper.authors),
    id,
    link,
    extra: [...extra, Number.isFinite(citations) ? `${citations} citations` : ""],
  };
}

function arrayOf(data: unknown, name: string): unknown[] {
  const value = data && typeof data === "object" ? (data as Record<string, unknown>)[name] : null;
  return Array.isArray(value) ? value : [];
}

async function s2ForPaper(
  id: string,
  limit: number,
  deps: ScholarDependencies,
  notes: string[],
): Promise<McpToolResult> {
  const url =
    `https://api.semanticscholar.org/recommendations/v1/papers/forpaper/${encodeURIComponent(id)}` +
    `?fields=title,year,publicationDate,venue,authors,externalIds,citationCount&limit=${limit}`;
  const answer = await s2Json(url, deps);
  if (answer.failure) {
    return answer.failure;
  }
  const papers = arrayOf(answer.data, "recommendedPapers").map((paper) => s2Paper(paper));
  if (!papers.length) {
    return {
      text: [`Semantic Scholar recommends nothing from ${id}.`, ...withKeyNotice(notes, deps)]
        .filter(Boolean)
        .join("\n\n"),
    };
  }
  return listResult(`Recommended from ${id}`, papers, withKeyNotice(notes, deps));
}

async function s2Recommend(args: Record<string, unknown>, deps: ScholarDependencies): Promise<McpToolResult> {
  const positive = toStringArray(args.positiveIds);
  const negative = toStringArray(args.negativeIds);
  if (!positive.length) {
    return {
      text: "s2_recommend needs at least one positive paper id, such as arXiv:2405.01234. Take them from the project's core papers.",
      isError: true,
    };
  }
  const limit = toLimit(args.limit, 20, 100);
  const notes: string[] = [];
  // The set form of this endpoint is a POST, and Paperly's HTTP helper for this
  // surface is deliberately GET-only, so the recommendation is for one paper.
  if (negative.length) {
    notes.push(
      `Semantic Scholar only takes positive and negative examples together on a POST endpoint, which this read-only surface cannot call, so the ${negative.length} negative example(s) were ignored and the recommendation is from ${positive[0]} alone. Drop what the user has already rejected yourself.`,
    );
  } else if (positive.length > 1) {
    notes.push(
      `Only the first of the ${positive.length} positive ids was used (${positive[0]}): the multi-paper form is a POST this surface cannot call. Call s2_forpaper for the others.`,
    );
  }
  return s2ForPaper(positive[0], limit, deps, notes);
}

async function s2Forpaper(args: Record<string, unknown>, deps: ScholarDependencies): Promise<McpToolResult> {
  return s2ForPaper(String(args.id || "").trim(), toLimit(args.limit, 20, 100), deps, []);
}

async function s2Citations(args: Record<string, unknown>, deps: ScholarDependencies): Promise<McpToolResult> {
  const id = String(args.id || "").trim();
  const limit = toLimit(args.limit, 20, 100);
  const url =
    `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}/citations` +
    `?fields=title,year,publicationDate,venue,authors,externalIds,contexts,intents,isInfluential&limit=${limit}`;
  const answer = await s2Json(url, deps);
  if (answer.failure) {
    return answer.failure;
  }
  const papers = arrayOf(answer.data, "data").map((raw) => {
    const row = (raw || {}) as Record<string, unknown>;
    const contexts = Array.isArray(row.contexts) ? row.contexts.map((context) => String(context)) : [];
    const intents = Array.isArray(row.intents) ? row.intents.map((intent) => String(intent)) : [];
    return s2Paper(row.citingPaper, [
      row.isInfluential ? "influential" : "",
      intents.length ? `intent: ${intents.join(", ")}` : "",
      contexts.length ? `cites it as: "${trim(contexts[0], CONTEXT_LIMIT)}"` : "",
    ]);
  });
  if (!papers.length) {
    return {
      text: [`Semantic Scholar has no citations of ${id} yet.`, ...withKeyNotice([], deps)]
        .filter(Boolean)
        .join("\n\n"),
    };
  }
  return listResult(`Papers citing ${id}`, papers, withKeyNotice([], deps));
}

async function s2AuthorPapers(args: Record<string, unknown>, deps: ScholarDependencies): Promise<McpToolResult> {
  const authorId = String(args.authorId || "").trim();
  const limit = toLimit(args.limit, 20, 100);
  const url =
    `https://api.semanticscholar.org/graph/v1/author/${encodeURIComponent(authorId)}/papers` +
    `?fields=title,year,publicationDate,venue,externalIds,citationCount&limit=${limit}`;
  const answer = await s2Json(url, deps);
  if (answer.failure) {
    return answer.failure;
  }
  const papers = arrayOf(answer.data, "data").map((paper) => s2Paper(paper));
  if (!papers.length) {
    return {
      text: [`Semantic Scholar lists no papers for author ${authorId}.`, ...withKeyNotice([], deps)]
        .filter(Boolean)
        .join("\n\n"),
    };
  }
  return listResult(`Papers by author ${authorId}`, papers, withKeyNotice([], deps));
}

/* ---------------------------------------------------------- venue program */

/**
 * A venue's program, once per venue per six hours.
 *
 * The program is one file of tens of megabytes and a sweep reads it several
 * times -- once to count the venue, once per set of words it filters on -- so
 * fetching it again per call would spend a minute of a flow's budget on bytes
 * it already has. The cache holds the parsed rows, not the JSON text, and the
 * abstracts are trimmed as they are attached.
 */
interface CachedProgram {
  at: number;
  program: VenueProgram;
  /** Whether the abstracts file has been folded in yet. */
  abstracts: boolean;
}

const venuePrograms = new Map<string, CachedProgram>();

export const VENUE_CACHE_MS = 6 * 60 * 60 * 1000;

/**
 * A venue program is tens of megabytes: NeurIPS 2026 measured 22.7 MB and 36
 * seconds on 2026-12-07, which the usual 30-second timeout would have cut off
 * mid-file. Three minutes covers it on a slow line without hanging a flow.
 */
export const VENUE_TIMEOUT_MS = 180000;

/** For the tests, and for a run that wants the venue read again. */
export function clearVenueCache(): void {
  venuePrograms.clear();
}

function venueFetchFailure(status: number, body: string, source: VenueSource, url: string): string {
  if (status === 0) {
    return (
      `${source.label}'s program could not be reached at all (${collapse(body).slice(0, 200)}). ` +
      "Report it and move on; the machine may be offline."
    );
  }
  if (status === 404) {
    return (
      `There is no program for ${source.label} at ${url}. ` +
      "Check the year: a venue has no accepted papers to sweep until it announces them, and a year that has not " +
      "happened yet never will have. Do not sweep a different venue instead."
    );
  }
  return `${source.label}'s program answered HTTP ${status}. Report the status and move on.`;
}

async function venueProgram(
  args: Record<string, unknown>,
  deps: ScholarDependencies,
  project?: ScholarProject,
): Promise<McpToolResult> {
  const source = resolveVenue(String(args.venue ?? args.venueId ?? ""));
  if (isFailure(source)) {
    return { text: source.error, isError: true };
  }
  const notes: string[] = [];
  // Keyed by label, not by url: a PMLR source's url is the volume index, which
  // every venue and every year on PMLR shares, so UAI 2025 would be served
  // UAI 2026's rows out of the cache.
  const cached = venuePrograms.get(source.label);
  const fresh = cached && deps.now() - cached.at < VENUE_CACHE_MS ? cached : undefined;
  let program = fresh?.program;
  let abstracts = fresh ? fresh.abstracts : source.kind === "anthology";

  if (!program) {
    const accept = source.kind === "miniconf" ? "application/json" : "text/html, application/xml";
    const answer = await deps.fetchText(source.programUrl, { Accept: accept }, { timeoutMs: VENUE_TIMEOUT_MS });
    if (answer.status < 200 || answer.status >= 300) {
      return { text: venueFetchFailure(answer.status, answer.text, source, source.programUrl), isError: true };
    }
    let parsed: VenueProgram | VenueFailure;
    if (source.kind === "pmlr") {
      // The first answer is the volume index, which says where this year is.
      const volumeUrl = pmlrVolumeUrl(answer.text, source);
      if (isFailure(volumeUrl)) {
        return { text: volumeUrl.error, isError: true };
      }
      const volume = await deps.fetchText(volumeUrl, { Accept: "text/html" }, { timeoutMs: VENUE_TIMEOUT_MS });
      if (volume.status < 200 || volume.status >= 300) {
        return { text: venueFetchFailure(volume.status, volume.text, source, volumeUrl), isError: true };
      }
      parsed = parsePmlrProgram(volume.text, source, volumeUrl);
    } else if (source.kind === "miniconf") {
      parsed = parseMiniconfProgram(answer.text, source);
    } else {
      parsed = parseAnthologyProgram(answer.text, source);
    }
    if (isFailure(parsed)) {
      return { text: parsed.error, isError: true };
    }
    program = parsed;
    abstracts = source.kind === "anthology";
  }

  if (args.withAbstracts !== false && !abstracts && source.abstractsUrl) {
    const answer = await deps.fetchText(source.abstractsUrl, { Accept: "application/json" }, { timeoutMs: VENUE_TIMEOUT_MS });
    if (answer.status >= 200 && answer.status < 300) {
      program = { ...program, rows: attachAbstracts(program.rows, answer.text) };
      abstracts = true;
    } else {
      // Titles and keywords still filter; say the sweep is reading less.
      notes.push(
        `${source.label}'s abstracts file answered HTTP ${answer.status}, so these rows are titles and keywords only.`,
      );
    }
  }

  venuePrograms.set(source.label, { at: deps.now(), program, abstracts });

  const match = toStringArray(args.match);
  const only = String(args.only ?? "all");
  const limit = toLimit(args.limit, 25, 100);

  // What this project has already read of this venue, so the same words cannot
  // hand back the same slice twice (ADR-0012). A state that cannot be read
  // hides nothing and says so: a filter that quietly turns itself off is worse
  // than no filter, because nobody finds out.
  let held: Map<string, string> | undefined;
  if (project?.projectId) {
    try {
      held = new Map((await project.heldVenueRows(source.label)).map((row) => [row.sourceId, row.label]));
    } catch (error) {
      held = undefined;
      notes.push(
        `Paperly could not read which rows this project already scored (${failureMessage(error)}), so none are hidden ` +
          "here: check get_candidates before you spend a scoring slot.",
      );
    }
  } else {
    notes.push(
      "This call named no project, so Paperly cannot tell which of these rows have been scored before and none are hidden.",
    );
  }

  const selection = selectVenueRows(program, { match, only, limit, held, label: source.label });
  if (!selection.matched) {
    return {
      text:
        `${source.label}: ${countsLine(program)}. None of them match ${match.length ? `[${match.join(", ")}]` : "that filter"}. ` +
        "Widen the words rather than dropping them: this is the whole venue, so a miss here is a real answer about the venue.",
    };
  }
  // Every match is ground this project has already covered. That is a
  // different answer from "nothing matches", and the difference is the whole
  // feature: the words are spent, not the venue.
  if (!selection.rows.length) {
    return {
      text:
        `${source.label}: ${countsLine(program)}. ` +
        `${selection.matched === 1 ? "The one row" : `All ${selection.matched} rows`} matching ` +
        `${match.length ? `[${match.join(", ")}]` : "that filter"} ` +
        `${selection.matched === 1 ? "was" : "were"} already scored by this project in an earlier ` +
        "sweep, so these words have nothing new behind them. venue_program has no cursor -- the same words always " +
        "return the same slice -- so read get_venue_sweeps for the words this venue has already been swept with, and " +
        "pick words that are not on that list.",
    };
  }

  // An abstract and a keyword list cost more than the rest of a row together,
  // so with them a 4000-character answer holds seven rows out of hundreds that
  // matched -- which is what the first live sweep got, and it read the cut as
  // the tool refusing to answer. Titles for every match beat abstracts for a
  // handful: the row says where to look, and a narrower `match` brings the
  // abstracts back.
  const venueRow = (row: VenueRow, abstractChars: number, withKeywords: boolean): ScholarPaper => ({
    title: row.title,
    year: String(source.year),
    published: "",
    venue: source.label,
    authors: row.authors,
    id: `venue:${row.id}`,
    link: row.link,
    extra: [
      `label: ${venueLabel(row, source)}`,
      row.rawDecision ? `the venue said: ${row.rawDecision}` : "",
      withKeywords && row.keywords.length ? `keywords: ${trim(row.keywords.join(", "), SUMMARY_LIMIT)}` : "",
      abstractChars > 0 && row.abstract ? trim(row.abstract, abstractChars) : "",
    ],
  });

  // Three ways to spend 4000 characters, and the widest one that fits wins:
  // abstract and keywords on every row; a shorter abstract on every row,
  // sized to what is left after the titles; or titles alone. The live sweep
  // got the first one or nothing, so a broad search showed seven rows out of
  // 1241 and the scout called the tool eight times trying to see the rest.
  const header = `${source.label} — ${countsLine(program)}`;
  const full = selection.rows.map((row) => venueRow(row, CONTEXT_LIMIT, true));
  const plain = selection.rows.map((row) => venueRow(row, 0, false));
  let papers = full;
  let detail: "full" | "short" | "none" = "full";
  if (fitCount(header, full) !== full.length) {
    // Less the separator an extra field costs and the ellipsis a trim adds:
    // without that the budget is spent exactly and the rows miss by a hair.
    const perRow = Math.floor((RESULT_LIMIT - listLength(header, plain)) / plain.length) - 8;
    const short =
      perRow >= MIN_ABSTRACT ? selection.rows.map((row) => venueRow(row, perRow, false)) : [];
    if (short.length && fitCount(header, short) === short.length) {
      papers = short;
      detail = "short";
    } else {
      papers = plain;
      detail = "none";
    }
  }
  // Printed rows only: what the answer says it shows is what the answer shows.
  const shown = fitCount(header, papers);
  papers = papers.slice(0, shown);

  notes.push(
    selection.hidden
      ? `${selection.matched} of ${program.total} papers match, ${selection.hidden} of them already scored by this ` +
        `project and left out; ${shown} shown, strongest decision first.`
      : `${selection.matched} of ${program.total} papers match; ${shown} shown, strongest decision first.`,
    'Write each row into write_candidates with source "venue", its source_id as given after "venue:", and `label` ' +
      "copied exactly: Paperly keeps the label on the paper, so the venue's decision outlives this run.",
  );
  if (selection.hidden) {
    notes.push(
      `The ${selection.hidden} row(s) left out were scored by an earlier sweep of this venue, so no scoring slot is ` +
        "spent on them twice. A row whose label has changed since -- the venue promoting a poster to an oral -- is " +
        "never left out: that is the verdict arriving, and it is the news a second sweep exists to find.",
    );
  }
  if (detail === "short") {
    notes.push(
      "The abstracts are cut short, and the keywords left out, so that every matching row fits in one answer. " +
        "Narrower `match` words buy longer ones.",
    );
  }
  if (detail === "none") {
    notes.push(
      "Abstracts and keywords are left out of these rows, so that more of the matching titles fit in one answer. " +
        "To read them, ask again with narrower `match` words, or with `only: \"oral+spotlight\"`.",
    );
  }
  if (shown < selection.rows.length) {
    notes.push(
      `${selection.rows.length - shown} more rows matched than this answer has room for. Narrow \`match\`, or set ` +
        '`only: "oral+spotlight"` -- a smaller `limit` shows you fewer of the venue, not more of it.',
    );
  }
  if (source.kind === "anthology") {
    notes.push(
      "ACL publishes no oral/poster decision, so these labels name the volume. Do not score quality as if a volume were a talk.",
    );
  }
  if (source.kind === "pmlr") {
    notes.push(
      "PMLR publishes proceedings, not decisions, so every label here is \"accepted\" and says nothing about quality. " +
        "It keeps each abstract on a page of its own, so these rows are titles and authors only: `match` words are " +
        "read against the title alone, and a word that would only appear in an abstract will find nothing here.",
    );
  }
  return listResult(header, papers, notes);
}

/* ------------------------------------------------------------ OpenReview */

/** API2 wraps every content field as {value: …}; older notes do not. */
function noteValue(content: unknown, name: string): unknown {
  if (!content || typeof content !== "object") {
    return undefined;
  }
  const field = (content as Record<string, unknown>)[name];
  if (field && typeof field === "object" && !Array.isArray(field) && "value" in field) {
    return (field as { value: unknown }).value;
  }
  return field;
}

/** OpenReview reports times as milliseconds since the epoch, or not at all. */
function openreviewDate(value: unknown): string {
  const at = Number(value);
  if (!Number.isFinite(at) || at <= 0) {
    return "";
  }
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function decisionOf(note: Record<string, unknown>): string {
  // `venue` is where a published decision lands ("ICLR 2026 oral"); `venueid`
  // is only the venue's name, so it would answer every time and say nothing.
  for (const name of ["decision", "venue", "recommendation"]) {
    const value = noteValue(note.content, name);
    if (typeof value === "string" && value.trim()) {
      return collapse(value);
    }
  }
  const replies = (note.details as Record<string, unknown> | undefined)?.replies;
  for (const reply of Array.isArray(replies) ? replies : []) {
    const value = noteValue((reply as Record<string, unknown>).content, "decision");
    if (typeof value === "string" && value.trim()) {
      return collapse(value);
    }
  }
  return "";
}

/**
 * What to say when OpenReview refuses, which is not always the same thing.
 *
 * The message used to read "Check the venue id (it looks like
 * ICLR.cc/2026/Conference) and try again" for every failure. OpenReview put a
 * challenge in front of anonymous reads of /notes, and a scout spent two runs
 * on that sentence: it checked the id, found it well formed, tried again,
 * reported the id as the likely problem. The id was fine. Measured from this
 * machine on 2026-12-06: /notes answers 403 ChallengeRequiredError for every
 * venue on both api.openreview.net and api2.openreview.net, while /groups on
 * the same host answers 200, and the rate-limit headers show 175 of 180
 * requests left -- so it is neither the id nor throttling.
 *
 * A wrong id is a real failure too, and OpenReview reports that as an empty
 * list rather than an error, so the advice only belongs on a status that could
 * actually mean it.
 */
export function openreviewFailure(status: number, body: string, venueId: string): string {
  let name = "";
  let challengeUrl = "";
  try {
    const parsed = JSON.parse(body) as { name?: unknown; details?: { challengeUrl?: unknown } };
    name = typeof parsed.name === "string" ? parsed.name : "";
    const url = parsed.details?.challengeUrl;
    challengeUrl = typeof url === "string" ? url : "";
  } catch {
    // Not JSON: fall through to the status-only wording.
  }

  if (name === "ChallengeRequiredError" || (status === 403 && /challenge/i.test(body))) {
    return (
      "OpenReview is asking for a challenge that only a person in a browser can answer, so it will not serve this " +
      `request. The venue id "${venueId}" is not the problem, and neither is the rate limit: every venue gets the same ` +
      "answer. Nothing can be swept from OpenReview until that changes" +
      (challengeUrl ? `; the challenge is at ${challengeUrl}` : "") +
      ". Report this and move on -- do not retry, and do not sweep a different venue instead."
    );
  }
  if (status === 0) {
    return `OpenReview could not be reached at all (${collapse(body).slice(0, 200)}). Report it and move on.`;
  }
  if (status === 429) {
    return "OpenReview is rate-limiting this machine. Report it and move on; another request now will not work either.";
  }
  if (status === 404) {
    return `OpenReview has no venue "${venueId}". Venue ids look like ICLR.cc/2026/Conference; check the year and try once more.`;
  }
  return `OpenReview answered HTTP ${status} for venue "${venueId}". Report the status and move on.`;
}

async function openreviewVenue(args: Record<string, unknown>, deps: ScholarDependencies): Promise<McpToolResult> {
  const venueId = String(args.venueId || "").trim();
  const limit = toLimit(args.limit, 50, 200);
  const url =
    `https://api2.openreview.net/notes?content.venueid=${encodeURIComponent(venueId)}&limit=${limit}` +
    (args.withReplies ? "&details=replies" : "");
  const answer = await deps.fetchText(url, { Accept: "application/json" });
  if (answer.status < 200 || answer.status >= 300) {
    return { text: openreviewFailure(answer.status, answer.text, venueId), isError: true };
  }
  let data: unknown;
  try {
    data = JSON.parse(answer.text);
  } catch (error) {
    return {
      text: `OpenReview's answer was not JSON (${failureMessage(error)}). Try again in a minute.`,
      isError: true,
    };
  }
  const notes = arrayOf(data, "notes");
  if (!notes.length) {
    return { text: `OpenReview lists no submissions under venue id "${venueId}".` };
  }
  const papers: ScholarPaper[] = notes.map((raw) => {
    const note = (raw || {}) as Record<string, unknown>;
    const id = String(note.id ?? note.forum ?? "");
    const decision = decisionOf(note);
    const authors = noteValue(note.content, "authors");
    const title = noteValue(note.content, "title");
    const keywords = noteValue(note.content, "keywords");
    return {
      title: collapse(String(title ?? "")),
      year: /\b(20\d\d)\b/.exec(venueId)?.[1] || "",
      // `pdate` is when it was published, `cdate` when the record was created;
      // either is better than a year read out of the venue's name.
      published: openreviewDate(note.pdate ?? note.cdate),
      venue: venueId,
      authors: authorNames(authors),
      id: id ? `OpenReview:${id}` : "",
      link: id ? `https://openreview.net/forum?id=${id}` : "",
      extra: [
        decision ? `decision: ${decision}` : "decision not published yet",
        Array.isArray(keywords) ? trim(keywords.join(", "), SUMMARY_LIMIT) : "",
      ],
    };
  });
  return listResult(`OpenReview submissions to ${venueId}`, papers, []);
}

/* ---------------------------------------------------------- Hugging Face */

async function hfDaily(deps: ScholarDependencies): Promise<McpToolResult> {
  const unavailable = (why: string): McpToolResult => ({
    // Never isError: a missing popularity signal must not break a digest.
    text: `Hugging Face's daily papers were unavailable (${why}). This is a secondary signal, so carry on without it and say so in the digest.`,
  });
  try {
    const answer = await deps.fetchText("https://huggingface.co/api/daily_papers", {
      Accept: "application/json",
    });
    if (answer.status < 200 || answer.status >= 300) {
      return unavailable(`HTTP ${answer.status}`);
    }
    const data = JSON.parse(answer.text);
    const rows = Array.isArray(data) ? data : arrayOf(data, "dailyPapers");
    if (!rows.length) {
      return { text: "Hugging Face's daily papers list is empty today." };
    }
    const papers: ScholarPaper[] = rows
      .map((raw) => {
        const row = (raw || {}) as Record<string, unknown>;
        const paper = (row.paper || {}) as Record<string, unknown>;
        const arxivId = String(paper.id ?? row.id ?? "");
        const upvotes = Number(paper.upvotes ?? row.upvotes);
        const at = String(paper.publishedAt ?? row.publishedAt ?? "");
        return {
          upvotes: Number.isFinite(upvotes) ? upvotes : -1,
          title: collapse(String(paper.title ?? row.title ?? "")),
          year: at.slice(0, 4),
          published: at.slice(0, 10),
          venue: "arXiv via Hugging Face",
          authors: authorNames(paper.authors),
          id: arxivId ? `arXiv:${arxivId}` : "",
          link: arxivId ? `https://huggingface.co/papers/${arxivId}` : "",
        };
      })
      // Upvotes are the whole point of this list, so lead with the loudest.
      .sort((a, b) => b.upvotes - a.upvotes)
      .map((row) => ({
        title: row.title,
        year: row.year,
        published: row.published,
        venue: row.venue,
        authors: row.authors,
        id: row.id,
        link: row.link,
        extra: [row.upvotes >= 0 ? `${row.upvotes} upvotes` : ""],
      }));
    return listResult("Hugging Face daily papers (popularity only)", papers, []);
  } catch (error) {
    return unavailable(failureMessage(error));
  }
}

/* --------------------------------------------------------------- dispatch */

export async function callScholarSearchTool(
  name: string,
  args: Record<string, unknown>,
  deps: ScholarDependencies,
  project?: ScholarProject,
): Promise<McpToolResult> {
  if (!SCHOLAR_SEARCH_TOOLS.some((tool) => tool.name === name)) {
    return {
      text: `Unknown tool ${name}. scholar-search offers: ${SCHOLAR_SEARCH_TOOLS.map((tool) => tool.name).join(", ")}.`,
      isError: true,
    };
  }
  try {
    switch (name) {
      case "arxiv_query":
        return await arxivQuery(args, deps);
      case "s2_recommend":
        return await s2Recommend(args, deps);
      case "s2_forpaper":
        return await s2Forpaper(args, deps);
      case "s2_citations":
        return await s2Citations(args, deps);
      case "s2_author_papers":
        return await s2AuthorPapers(args, deps);
      case "venue_program":
        // The only tool here handed the project. Everything else takes every
        // id and keyword explicitly and is given nothing about the user.
        return await venueProgram(args, deps, project);
      case "openreview_venue":
        return await openreviewVenue(args, deps);
      case "hf_daily":
        return await hfDaily(deps);
      default:
        return { text: `${name} is declared but not implemented.`, isError: true };
    }
  } catch (error) {
    return {
      text: `${name} could not be run: ${failureMessage(error)}. The machine may be offline; tell the user rather than retrying in a loop.`,
      isError: true,
    };
  }
}

/**
 * `project` is this request's, `deps` are the whole flow's. Keeping them apart
 * is what lets `venue_program` know which rows a project has read without
 * breaking the arXiv throttle, which is held against the identity of `deps`.
 */
export function createScholarSearchHost(deps: ScholarDependencies, project?: ScholarProject): McpHost {
  return {
    serverInfo: { name: "scholar_search", title: "Scholar search", version: deps.version },
    instructions: HOST_INSTRUCTIONS,
    tools: () => SCHOLAR_SEARCH_TOOLS,
    call: (name, args) => callScholarSearchTool(name, args, deps, project),
  };
}
