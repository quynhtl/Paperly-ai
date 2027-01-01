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
//  * PMLR's volume pages, added 2027-01-01 for UAI, which has no virtual site.
//    Thinnest of the three: title, authors and a link, no decision (PMLR does
//    not publish one) and no abstract (that sits one page per paper, 330 pages
//    for UAI 2026). A sweep on it filters on titles alone, and says so.
//    PMLR numbers volumes rather than dating them -- UAI 2026 is v337, 2025 is
//    v286, with no arithmetic between them -- so the year is looked up in the
//    volume index first, and that lookup is the reason this kind fetches twice.
//
// CVPR serves the dump but truncates it: 200 rows of 5163, with the rest only
// behind the authenticated API. Its proceedings on openaccess.thecvf.com are
// the whole list, but that host answered 403 to an ordinary request on
// 2027-01-01 and 200 only to a browser's user agent, and dressing a script up
// as a browser is the same evasion this module exists to avoid.
// That is not a sweep, so this module says so
// rather than scoring the first 200 papers as if they were the venue.
//
// Pure: no Zotero global, no DOM. The test loads it straight into Node.

export type VenueKind = "miniconf" | "anthology" | "pmlr";

export interface VenueSource {
  kind: VenueKind;
  /** "ICML 2026": what a person calls it, and what every label ends with. */
  label: string;
  year: number;
  /** The accepted-paper list. */
  programUrl: string;
  /** Second file, fetched only when abstracts are asked for. "" when the
   *  program already carries them, as the Anthology's does, and when there is
   *  no such file at all, as on PMLR. */
  abstractsUrl: string;
  /** pmlr only: what PMLR calls this venue in its volume index, which is where
   *  the year's volume number has to be read from before anything is fetched. */
  volumeName?: string;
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

interface PmlrVenue {
  /** The name as the volume index writes it: "Proceedings of UAI 2026". */
  name: string;
}

/** PMLR hosts ICML and AISTATS too, and they are not here: both publish a
 *  virtual site that carries the oral/spotlight decision, which PMLR does not.
 *  A venue belongs here only when PMLR is the best open source for it. */
const PMLR: Record<string, PmlrVenue> = {
  uai: { name: "UAI" },
};

/** Where the volume for a year is looked up. 44 KB on 2027-01-01. */
const PMLR_INDEX = "https://proceedings.mlr.press/";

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
  aaai: "AAAI publishes through OJS, and ojs.aaai.org now answers every request with an Anubis proof-of-work page (\"Making sure you're not a bot!\", measured 2027-01-01, HTTP 200 with the wall as the body rather than the 403 it gave on 2026-12-07); there is no bulk list of accepted papers behind it, only one page per article",
  kdd: "KDD's site had no accepted-paper list at any path tried on 2026-12-07 or 2027-01-01 (every one answered 404), and ACM's library answers 403 to a script",
  colm: "COLM runs on OpenReview, which is the wall this tool exists to go around",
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

  const pmlr = PMLR[key];
  if (pmlr) {
    return {
      kind: "pmlr",
      label: `${pmlr.name} ${year}`,
      year,
      // Not the volume: which volume holds this year is only knowable from the
      // index, so that is what gets fetched first.
      programUrl: PMLR_INDEX,
      abstractsUrl: "",
      volumeName: pmlr.name,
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
  const pmlr = Object.values(PMLR).map((venue) => venue.name);
  return (
    `${mini.join(", ")} (with the venue's own oral/spotlight decision), ` +
    `${acl.join(", ")} (volume only, no decision) and ` +
    `${pmlr.join(", ")} (titles only, no decision and no abstract)`
  );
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

/* ------------------------------------------------------------------ PMLR */

/**
 * PMLR's pages are HTML, not XML: entities the Anthology never carries turn up
 * here, and &nbsp; is the one that matters -- it is what separates every pair
 * of author names, so leaving it alone spells them "Alice&nbsp;Bob".
 */
function htmlText(fragment: string): string {
  return unescapeXml(fragment)
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Which volume holds this venue's year.
 *
 * PMLR numbers volumes in the order they are published, so UAI runs v115,
 * v124, v161, v180, v216, v244, v286, v337 for 2019 through 2026: there is no
 * arithmetic that gets from a year to a number, and the index is the only
 * place the pairing is written down.
 *
 * The match insists on "Proceedings of <name> <year>" because the index also
 * lists workshops held at a venue -- "TerraBytes at ICML 2025" -- and sweeping
 * a workshop while reporting the conference would be the wrong venue
 * altogether.
 */
export function pmlrVolumeUrl(index: string, source: VenueSource): string | VenueFailure {
  const name = source.volumeName ?? "";
  if (!name) {
    return { error: `${source.label} has no PMLR volume name, so its volume cannot be looked up.` };
  }
  const wanted = new RegExp(
    `<a href="(v\\d+)"[^>]*>\\s*<b>[^<]*</b>\\s*</a>\\s*Proceedings of ${escapeRegExp(name)} ${source.year}\\b`,
    "i",
  );
  const volume = wanted.exec(index)?.[1];
  if (!volume) {
    return {
      error:
        `PMLR's index has no "Proceedings of ${name} ${source.year}" volume (${PMLR_INDEX}). ` +
        "A volume appears only once the proceedings are published, which is after the conference has happened. " +
        "Check the year, and do not sweep a different venue instead.",
    };
  }
  return `${PMLR_INDEX}${volume}/`;
}

/**
 * A volume page: title, authors and a link per paper, and nothing else a sweep
 * can filter on.
 *
 * Every row's decision is "accepted". PMLR publishes proceedings, not
 * decisions -- there is no oral, no spotlight, no volume split -- and a sweep
 * that guessed one would be inventing the single number it exists to report.
 * The abstract is on a page of its own per paper, 330 of them for UAI 2026, so
 * it is not fetched at all: `venue_program` says the rows are titles only and
 * the scout filters on what is there.
 */
export function parsePmlrProgram(body: string, source: VenueSource, volumeUrl: string): VenueProgram | VenueFailure {
  const rows: VenueRow[] = [];
  for (const block of body.split('<div class="paper">').slice(1)) {
    const title = htmlText(/<p class="title">([\s\S]*?)<\/p>/.exec(block)?.[1] ?? "");
    if (!title) {
      continue;
    }
    const authors = htmlText(/<span class="authors">([\s\S]*?)<\/span>/.exec(block)?.[1] ?? "")
      .split(/[,;]/)
      .map((name) => name.trim())
      .filter(Boolean);
    // The abs page is both the stable link and the only id PMLR gives a paper:
    // "alfarra26a", unique inside the volume and meaningless outside it, which
    // is why the venue and year go in front of it.
    const abs = /href="([^"]*\/v\d+\/([^"/]+)\.html)"/.exec(block);
    const key = abs?.[2] ?? "";
    if (!key) {
      continue;
    }
    rows.push({
      id: `${slugOf(source.label)}-${key}`,
      key,
      title,
      authors,
      decision: "accepted",
      rawDecision: "",
      keywords: [],
      link: abs?.[1] ?? volumeUrl,
      abstract: "",
    });
  }
  if (!rows.length) {
    return {
      error:
        `PMLR's volume for ${source.label} (${volumeUrl}) listed no papers. ` +
        "The page may have changed shape; report it and move on.",
    };
  }
  return { rows, total: rows.length, counts: { accepted: rows.length } };
}

/* ------------------------------------------------------- what to offer */

export interface VenueChoice {
  /** "ICML": what a chip says, and what `resolveVenue` takes. */
  name: string;
  /** What a sweep of it would carry, or "blocked" when there is no sweep. */
  kind: VenueKind | "blocked";
  /** Why it cannot be swept. Empty for every venue that can. */
  reason: string;
}

/** CVPR sits in MINICONF so that a sweep naming it fails with its own numbers.
 *  A picker has no numbers to show yet, so it needs the short version. */
const CVPR_PARTIAL =
  "CVPR's virtual site publishes 200 of its 5163 accepted papers and keeps the rest behind an API that needs " +
  "credentials; its open-access proceedings answered 403 to anything but a browser on 2027-01-01";

/**
 * Every venue a person could name, and what naming it would get them.
 *
 * Built from the same three registries a sweep resolves against, so a venue
 * added to one of them shows up here without a second list to keep in step --
 * the drift between a picker and what the tool accepts being exactly the
 * failure a picker is supposed to end.
 */
export function venueChoices(): VenueChoice[] {
  const choices: VenueChoice[] = [];
  for (const venue of Object.values(MINICONF)) {
    if (venue.slug === "cvpr") {
      continue;
    }
    choices.push({ name: venue.name, kind: "miniconf", reason: "" });
  }
  for (const venue of Object.values(ANTHOLOGY)) {
    choices.push({ name: venue.name, kind: "anthology", reason: "" });
  }
  for (const venue of Object.values(PMLR)) {
    choices.push({ name: venue.name, kind: "pmlr", reason: "" });
  }
  choices.push({ name: MINICONF.cvpr.name, kind: "blocked", reason: CVPR_PARTIAL });
  for (const [key, reason] of Object.entries(NO_SOURCE)) {
    choices.push({ name: key.toUpperCase(), kind: "blocked", reason });
  }
  return choices;
}

/* ------------------------------------------------------------ selecting */

export interface VenueQuery {
  /** Words to look for in the title, keywords and abstract. Empty: keep all. */
  match: string[];
  /** "all", "oral", or "oral+spotlight": what a sweep will even consider. */
  only: string;
  limit: number;
  /**
   * The rows this project already holds from this venue: the `source_id` of
   * each, against the label stored on the paper.
   *
   * A row in here is ground this project has already covered -- a scoring slot
   * was spent on it, whether or not the noise gate kept the score -- and
   * `venue_program` has no cursor, so without this the same words hand back
   * the same slice for ever. Left out entirely when there is no project to ask
   * about, and then nothing is hidden.
   */
  held?: ReadonlyMap<string, string>;
  /**
   * The venue's own label, "ICML 2026". Only read when `held` is set, to work
   * out the label a row would carry now and compare it with the stored one.
   */
  label?: string;
}

/** Strongest first, so a cap never cuts the orals off a venue. */
const RANK: Record<string, number> = { oral: 0, spotlight: 1, long: 2, main: 2, poster: 3, short: 4, findings: 5 };

function rankOf(decision: string): number {
  return RANK[decision] ?? 6;
}

export interface VenueSelection {
  rows: VenueRow[];
  /**
   * How many rows matched the words, hidden ones included. Deliberately a fact
   * about the venue rather than about this answer: "412 of 3066 papers match"
   * stays true however much of it this project has already read.
   */
  matched: number;
  /**
   * How many of those were left out because this project already holds them
   * with the label they still carry. 0 when there was nothing to compare
   * against.
   */
  hidden: number;
}

/**
 * The rows worth showing, strongest decision first, and how many were held
 * back.
 *
 * Hiding happens **before** the limit, which is the whole point: a sweep that
 * filtered afterwards would spend a 25-row answer on 12 rows it had already
 * scored and 13 new ones. The order is filter, hide, sort, cut.
 */
export function selectVenueRows(program: VenueProgram, query: VenueQuery): VenueSelection {
  const terms = query.match.map((term) => term.toLowerCase().trim()).filter(Boolean);
  const only = query.only === "oral" ? ["oral"] : query.only === "oral+spotlight" ? ["oral", "spotlight"] : [];
  const scored: { row: VenueRow; hits: number }[] = [];
  let matched = 0;
  let hidden = 0;
  for (const row of program.rows) {
    if (only.length && !only.includes(row.decision)) {
      continue;
    }
    const haystack = `${row.title} ${row.keywords.join(" ")} ${row.abstract}`.toLowerCase();
    const hits = terms.filter((term) => haystack.includes(term)).length;
    if (terms.length && !hits) {
      continue;
    }
    matched += 1;
    if (alreadyHeld(row, query)) {
      hidden += 1;
      continue;
    }
    scored.push({ row, hits });
  }
  scored.sort((a, b) => b.hits - a.hits || rankOf(a.row.decision) - rankOf(b.row.decision));
  return { rows: scored.slice(0, query.limit).map((entry) => entry.row), matched, hidden };
}

/**
 * Has this project already covered this row, with nothing new to say about it?
 *
 * Both halves matter. The id is the project's own `source_id` for a venue row,
 * so a paper the project knows as an arXiv preprint has a different identity
 * and is never hidden by this -- which is exactly right, because a preprint
 * turning into `oral@ICML 2026` is the venue's verdict arriving. And the label
 * has to match what the row carries *now*: a venue that promotes a poster to
 * an oral between two sweeps has news, and news is never hidden.
 */
function alreadyHeld(row: VenueRow, query: VenueQuery): boolean {
  if (!query.held || !query.label) {
    return false;
  }
  const stored = query.held.get(row.id);
  return stored !== undefined && stored === labelFrom(row.decision, query.label);
}

/** "oral@ICML 2026": what a candidate row carries, and what a paper keeps. */
export function venueLabel(row: VenueRow, source: VenueSource): string {
  return labelFrom(row.decision, source.label);
}

/** The one place the label's shape is written, so the tool that sends it and
 *  the filter that compares it cannot drift apart. */
function labelFrom(decision: string, label: string): string {
  return `${decision || "accepted"}@${label}`;
}

/** "6797 papers: 169 oral, 742 spotlight, 5886 poster" -- the sweep's headline. */
export function countsLine(program: VenueProgram): string {
  const entries = Object.entries(program.counts).sort((a, b) => rankOf(a[0]) - rankOf(b[0]));
  // A source that publishes no decision has one bucket holding everything, and
  // "330 accepted papers: 330 accepted" says the same number twice.
  if (entries.length === 1 && entries[0][0] === "accepted" && entries[0][1] === program.total) {
    return `${program.total} accepted papers`;
  }
  const parts = entries.map(([decision, count]) => `${count} ${decision}`);
  return `${program.total} accepted papers: ${parts.join(", ")}`;
}
