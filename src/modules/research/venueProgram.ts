// Where a conference sweep's accepted papers come from, now that OpenReview
// will not serve them.
//
// Measured from this machine on 2026-12-07, after a fifth failed sweep:
// api2.openreview.net/notes answers 403 ChallengeRequiredError for every venue,
// and the challenge it points at is a Cloudflare Turnstile widget -- a control
// that exists to require a person. Paperly does not try to satisfy it from a
// script. It reads the programs the conferences themselves publish instead.
//
// Two shapes of public program, both measured the same day:
//
//  * The virtual-site dump that ICML, ICLR, NeurIPS, ECCV, ICCV and AISTATS all
//    serve at /static/virtual/data/<slug>-<year>-orals-posters.json. It carries
//    the one thing arXiv and Semantic Scholar cannot give a sweep: the venue's
//    own decision, oral from spotlight from poster. The paginated API behind it
//    (/api/miniconf/events) answers 403 without credentials, so the whole dump
//    is the only way in: 22.7 MB and 36 seconds for NeurIPS 2026, which is why
//    `fetchText` had to learn a timeout.
//  * The ACL Anthology's XML, which carries abstracts inline (2648 of 2650
//    papers in 2026.acl.xml) but no oral/poster decision at all -- ACL does not
//    publish one. Its labels say which volume a paper is in, and nothing more.
//
// CVPR serves the dump but truncates it: 200 rows of 5163, with the rest only
// behind the authenticated API. That is not a sweep, so this module says so
// rather than scoring the first 200 papers as if they were the venue.
//
// Pure: no Zotero global, no DOM. The test loads it straight into Node.

export type VenueKind = "miniconf" | "anthology";

export interface VenueSource {
  kind: VenueKind;
  /** "ICML 2026": what a person calls it, and what every label ends with. */
  label: string;
  year: number;
  /** The accepted-paper list. */
  programUrl: string;
  /** Second file, fetched only when abstracts are asked for. "" when the
   *  program already carries them, as the Anthology's does. */
  abstractsUrl: string;
}

export interface VenueRow {
  /**
   * What the research state stores as `source_id`: "icml-2026-66328",
   * "2026.acl-long.3". A venue's own event id is only unique inside that
   * venue, and every row here is filed under the one source "venue", so the
   * venue and year have to be part of it.
   */
  id: string;
  /** The source's own id, which is what the abstracts file is keyed by. */
  key: string;
  title: string;
  authors: string[];
  /** "oral", "spotlight", "poster", "long", "short", "findings", "accepted". */
  decision: string;
  /** What the source actually said, kept so a sweep can quote it. */
  rawDecision: string;
  keywords: string[];
  link: string;
  abstract: string;
}

export interface VenueProgram {
  rows: VenueRow[];
  /** What the source says the venue has, which is not always rows.length. */
  total: number;
  /** How many rows carry each decision. */
  counts: Record<string, number>;
}

export interface VenueFailure {
  error: string;
}

export function isFailure(value: unknown): value is VenueFailure {
  return !!value && typeof value === "object" && typeof (value as VenueFailure).error === "string";
}

/* ----------------------------------------------------------- the venues */

interface MiniconfVenue {
  host: string;
  slug: string;
  name: string;
}

/** Every one of these was fetched on 2026-12-07 and answered with a complete
 *  dump, except CVPR, which is here so the failure can name itself. */
const MINICONF: Record<string, MiniconfVenue> = {
  icml: { host: "icml.cc", slug: "icml", name: "ICML" },
  iclr: { host: "iclr.cc", slug: "iclr", name: "ICLR" },
  neurips: { host: "neurips.cc", slug: "neurips", name: "NeurIPS" },
  eccv: { host: "eccv.ecva.net", slug: "eccv", name: "ECCV" },
  iccv: { host: "iccv.thecvf.com", slug: "iccv", name: "ICCV" },
  aistats: { host: "virtual.aistats.org", slug: "aistats", name: "AISTATS" },
  cvpr: { host: "cvpr.thecvf.com", slug: "cvpr", name: "CVPR" },
};

interface AnthologyVenue {
  /** The Anthology's own id: 2026.acl.xml, 2026.emnlp.xml. */
  slug: string;
  name: string;
}

const ANTHOLOGY: Record<string, AnthologyVenue> = {
  acl: { slug: "acl", name: "ACL" },
  emnlp: { slug: "emnlp", name: "EMNLP" },
  naacl: { slug: "naacl", name: "NAACL" },
  findings: { slug: "findings", name: "Findings" },
};

const ALIASES: Record<string, string> = {
  nips: "neurips",
  neurips: "neurips",
  "neural information processing systems": "neurips",
};

/**
 * Venues with no bulk list anyone can read, and what was tried. A sweep that
 * names one of these gets the reason, not a shrug: the next person to ask will
 * otherwise spend the same afternoon finding out.
 */
const NO_SOURCE: Record<string, string> = {
  aaai: "AAAI publishes through OJS, and ojs.aaai.org's API answered 403 on 2026-12-07; there is no bulk list of accepted papers, only one page per article",
  kdd: "KDD's site had no accepted-paper list at any path tried on 2026-12-07 (every one answered 404), and ACM's library is not open to a script",
  colm: "COLM runs on OpenReview, which is the wall this tool exists to go around",
  uai: "UAI has no public program dump; its proceedings are on PMLR, which lists papers but no decisions",
};

/** "ICML 2026", "icml2026", "ICML.cc/2026/Conference" all mean the same venue. */
export function resolveVenue(input: string): VenueSource | VenueFailure {
  const text = String(input || "").trim();
  if (!text) {
    return { error: "No venue was given. A venue looks like \"ICML 2026\" or \"ACL 2026\"." };
  }
  const year = Number(/\b(20\d\d)\b/.exec(text)?.[1] ?? "");
  // The name is whatever is left once the year and OpenReview's decoration go.
  const bare = text
    .replace(/\b20\d\d\b/g, " ")
    .replace(/\.cc|\/conference|\/|_/gi, " ")
    .replace(/[^a-z ]/gi, " ")
    .trim()
    .toLowerCase();
  const key = ALIASES[bare] ?? bare.replace(/\s+/g, "");
  if (!Number.isFinite(year) || year < 2000) {
    return { error: `"${text}" has no year in it. A venue looks like "ICML 2026": the year is what picks the edition.` };
  }

  const reason = NO_SOURCE[key];
  if (reason) {
    return {
      error:
        `Paperly cannot sweep ${text}: ${reason}. ` +
        `Sweepable venues are ${sweepableVenues()}.`,
    };
  }

  const mini = MINICONF[key];
  if (mini) {
    const label = `${mini.name} ${year}`;
    return {
      kind: "miniconf",
      label,
      year,
      programUrl: `https://${mini.host}/static/virtual/data/${mini.slug}-${year}-orals-posters.json`,
      abstractsUrl: `https://${mini.host}/static/virtual/data/${mini.slug}-${year}-abstracts.json`,
    };
  }

  const anthology = ANTHOLOGY[key];
  if (anthology) {
    return {
      kind: "anthology",
      label: `${anthology.name} ${year}`,
      year,
      programUrl: `https://raw.githubusercontent.com/acl-org/acl-anthology/master/data/xml/${year}.${anthology.slug}.xml`,
      abstractsUrl: "",
    };
  }

  return {
    error:
      `Paperly has no accepted-paper source for "${text}". Sweepable venues are ${sweepableVenues()}. ` +
      "Do not sweep a different venue instead: tell the user this one cannot be swept.",
  };
}

function sweepableVenues(): string {
  const mini = Object.values(MINICONF)
    .filter((venue) => venue.slug !== "cvpr")
    .map((venue) => venue.name);
  const acl = Object.values(ANTHOLOGY).map((venue) => venue.name);
  return `${mini.join(", ")} (with the venue's own oral/spotlight decision) and ${acl.join(", ")} (volume only, no decision)`;
}

/* ------------------------------------------------- the virtual-site dump */

/**
 * Which word a venue's own decision amounts to.
 *
 * The sources disagree on wording and agree on nothing: ICML 2026 says
 * "Accept (regular)" and "Accept (spotlight)" while its spotlights still sit
 * under eventtype Poster; ICLR says "Accept (Oral)"; NeurIPS says
 * "Accept (oral)" lowercase; ECCV carries a third eventtype, Spotlight, and a
 * decision of "Accept Poster" underneath it. The event type is the stronger
 * claim -- it is a talk that was actually scheduled -- so it wins, and the
 * decision text only speaks when the type says nothing but "poster".
 */
export function miniconfDecision(eventType: unknown, decision: unknown): string {
  const type = String(eventType ?? "").toLowerCase();
  const said = String(decision ?? "").toLowerCase();
  if (type.includes("oral")) {
    return "oral";
  }
  if (type.includes("spotlight")) {
    return "spotlight";
  }
  if (said.includes("oral")) {
    return "oral";
  }
  if (said.includes("spotlight")) {
    return "spotlight";
  }
  if (type.includes("poster") || said.includes("poster") || said.includes("regular")) {
    return "poster";
  }
  return said.includes("accept") ? "accepted" : "";
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => String(entry ?? "").trim()).filter(Boolean) : [];
}

function miniconfAuthors(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .map((author) =>
          author && typeof author === "object"
            ? String((author as { fullname?: unknown }).fullname ?? "")
            : String(author ?? ""),
        )
        .map((name) => name.trim())
        .filter(Boolean)
    : [];
}

export function parseMiniconfProgram(body: string, source: VenueSource): VenueProgram | VenueFailure {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch (error) {
    return {
      error:
        `${source.label}'s program did not arrive as JSON (${String((error as Error)?.message ?? error)}). ` +
        "The file is tens of megabytes; a cut-off download looks exactly like this. Report it and move on.",
    };
  }
  const held = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const results = Array.isArray(held.results) ? held.results : [];
  const total = Number(held.count);
  if (!results.length) {
    return {
      error: `${source.label} has no program at ${source.programUrl} yet. Check the year: a venue that has not announced its accepted papers has nothing to sweep.`,
    };
  }
  // CVPR 2026: count 5163, results 200. The rest is behind the API that wants
  // credentials, so there is no honest sweep to run on what is left.
  if (Number.isFinite(total) && total > results.length) {
    return {
      error:
        `${source.label} publishes only ${results.length} of its ${total} accepted papers in the file Paperly can read; ` +
        "the rest sit behind an API that requires credentials. Scoring the part would misrepresent the venue, so this " +
        "sweep cannot be run. Tell the user, and do not sweep a different venue instead.",
    };
  }

  const rows: VenueRow[] = [];
  for (const raw of results) {
    const row = (raw || {}) as Record<string, unknown>;
    const title = String(row.name ?? "").replace(/\s+/g, " ").trim();
    if (!title) {
      continue;
    }
    const decision = miniconfDecision(row.eventtype, row.decision) || "accepted";
    const site = String(row.virtualsite_url ?? "");
    const key = String(row.id ?? "");
    rows.push({
      id: `${slugOf(source.label)}-${key}`,
      key,
      title,
      authors: miniconfAuthors(row.authors),
      decision,
      rawDecision: String(row.decision ?? "").trim(),
      keywords: stringsOf(row.keywords),
      link: site ? absolute(site, source.programUrl) : String(row.paper_url ?? ""),
      abstract: "",
    });
  }
  // NeurIPS 2026 schedules 139 of its papers twice: an Oral event and a Poster
  // event for the same title, with different ids. A sweep that keeps both shows
  // the user the same paper twice and counts the venue wrong, so the stronger
  // event wins and the weaker one goes.
  const deduped = dedupeByTitle(rows);
  return { rows: deduped.rows, total: deduped.rows.length, counts: deduped.counts };
}

function dedupeByTitle(rows: VenueRow[]): { rows: VenueRow[]; counts: Record<string, number> } {
  const best = new Map<string, VenueRow>();
  const order: string[] = [];
  for (const row of rows) {
    const key = row.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const held = best.get(key);
    if (!held) {
      best.set(key, row);
      order.push(key);
      continue;
    }
    if (rankOf(row.decision) < rankOf(held.decision)) {
      best.set(key, row);
    }
  }
  const kept = order.map((key) => best.get(key) as VenueRow);
  const counts: Record<string, number> = {};
  for (const row of kept) {
    counts[row.decision] = (counts[row.decision] ?? 0) + 1;
  }
  return { rows: kept, counts };
}

/** "ICML 2026" -> "icml-2026". */
function slugOf(label: string): string {
  return label.toLowerCase().replace(/\s+/g, "-");
}

function absolute(path: string, near: string): string {
  if (/^https?:/i.test(path)) {
    return path;
  }
  const origin = /^(https?:\/\/[^/]+)/i.exec(near)?.[1] ?? "";
  return origin ? `${origin}${path.startsWith("/") ? "" : "/"}${path}` : path;
}

/**
 * The abstracts file, which is a plain map of event id to abstract. It is
 * 8.8 MB for ICML 2026, so it is fetched only when a sweep asks for abstracts,
 * and only its matching entries are kept.
 */
/** How much of an abstract is worth holding in the cache for a whole venue. */
const ABSTRACT_KEEP = 1200;

export function attachAbstracts(rows: VenueRow[], body: string): VenueRow[] {
  let map: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(body);
    map = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    // A missing abstract is a thinner sweep, not a failed one.
    return rows;
  }
  return rows.map((row) => {
    const value = map[row.key];
    if (typeof value !== "string" || !value.trim()) {
      return row;
    }
    const abstract = value.replace(/\s+/g, " ").trim();
    return { ...row, abstract: abstract.length > ABSTRACT_KEEP ? `${abstract.slice(0, ABSTRACT_KEEP)}…` : abstract };
  });
}

/* ------------------------------------------------------- ACL Anthology */

function unescapeXml(text: string): string {
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function tagText(block: string, tag: string): string {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(block);
  return match ? unescapeXml(match[1]) : "";
}

/**
 * The Anthology says which volume a paper is in and nothing about how it was
 * presented, because ACL does not publish that. A sweep that pretends otherwise
 * would be inventing the one number -- quality -- it exists to report, so the
 * decision here is the volume: "long", "short", "findings", "demo".
 */
export function parseAnthologyProgram(body: string, source: VenueSource): VenueProgram | VenueFailure {
  const counts: Record<string, number> = {};
  const rows: VenueRow[] = [];
  // Not every paper carries a <url>: some have only a <doi>. The id is the
  // collection, the volume and the paper's number, which every paper has.
  const collection = /<collection\s[^>]*id="([^"]+)"/.exec(body)?.[1] ?? `${source.year}`;
  const volumes = body.split(/<volume\s/).slice(1);
  for (const volume of volumes) {
    const id = /^[^>]*\bid="([^"]+)"/.exec(volume)?.[1] ?? "";
    const decision = id || "accepted";
    for (const match of volume.matchAll(/<paper\s[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/paper>/g)) {
      const block = match[2];
      const title = tagText(block, "title");
      if (!title) {
        continue;
      }
      const authors: string[] = [];
      for (const author of block.matchAll(/<author[^>]*>([\s\S]*?)<\/author>/g)) {
        const first = tagText(author[1], "first");
        const last = tagText(author[1], "last");
        const name = [first, last].filter(Boolean).join(" ");
        if (name) {
          authors.push(name);
        }
      }
      const url = tagText(block, "url");
      counts[decision] = (counts[decision] ?? 0) + 1;
      // The Anthology's own url is already "2026.acl-long.3": unique, and the
      // string a person would paste to find the paper again. Built the same way
      // when the paper only has a doi.
      const anthologyId = url || `${collection}-${id}.${match[1]}`;
      rows.push({
        id: anthologyId,
        key: anthologyId,
        title,
        authors,
        decision,
        rawDecision: id,
        keywords: [],
        link: `https://aclanthology.org/${anthologyId}/`,
        abstract: tagText(block, "abstract"),
      });
    }
  }
  if (!rows.length) {
    return {
      error:
        `The ACL Anthology has no papers filed under ${source.label} (${source.programUrl}). ` +
        "Check the year: the Anthology only gets a volume once the proceedings are published.",
    };
  }
  return { rows, total: rows.length, counts };
}

/* ------------------------------------------------------------ selecting */

export interface VenueQuery {
  /** Words to look for in the title, keywords and abstract. Empty: keep all. */
  match: string[];
  /** "all", "oral", or "oral+spotlight": what a sweep will even consider. */
  only: string;
  limit: number;
}

/** Strongest first, so a cap never cuts the orals off a venue. */
const RANK: Record<string, number> = { oral: 0, spotlight: 1, long: 2, main: 2, poster: 3, short: 4, findings: 5 };

function rankOf(decision: string): number {
  return RANK[decision] ?? 6;
}

export interface VenueSelection {
  rows: VenueRow[];
  /** How many rows matched before the limit cut them. */
  matched: number;
}

export function selectVenueRows(program: VenueProgram, query: VenueQuery): VenueSelection {
  const terms = query.match.map((term) => term.toLowerCase().trim()).filter(Boolean);
  const only = query.only === "oral" ? ["oral"] : query.only === "oral+spotlight" ? ["oral", "spotlight"] : [];
  const scored: { row: VenueRow; hits: number }[] = [];
  for (const row of program.rows) {
    if (only.length && !only.includes(row.decision)) {
      continue;
    }
    const haystack = `${row.title} ${row.keywords.join(" ")} ${row.abstract}`.toLowerCase();
    const hits = terms.filter((term) => haystack.includes(term)).length;
    if (terms.length && !hits) {
      continue;
    }
    scored.push({ row, hits });
  }
  scored.sort((a, b) => b.hits - a.hits || rankOf(a.row.decision) - rankOf(b.row.decision));
  return { rows: scored.slice(0, query.limit).map((entry) => entry.row), matched: scored.length };
}

/** "oral@ICML 2026": what a candidate row carries, and what a paper keeps. */
export function venueLabel(row: VenueRow, source: VenueSource): string {
  return `${row.decision || "accepted"}@${source.label}`;
}

/** "6797 papers: 169 oral, 742 spotlight, 5886 poster" -- the sweep's headline. */
export function countsLine(program: VenueProgram): string {
  const parts = Object.entries(program.counts)
    .sort((a, b) => rankOf(a[0]) - rankOf(b[0]))
    .map(([decision, count]) => `${count} ${decision}`);
  return `${program.total} accepted papers: ${parts.join(", ")}`;
}
