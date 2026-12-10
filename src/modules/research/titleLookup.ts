// Finding the open-access copy of a paper that is named by its title and
// nothing else.
//
// A conference row from `/conference-sweep` carries a venue page -- say
// `icml.cc/virtual/2026/poster/61062` -- and that is all. It is not a DOI, it
// is not a PDF, and `pdfUrlsFor` has nothing to offer it, so the paper lands in
// the library as metadata with no pages. Most of those papers do have a copy on
// arXiv; the digest simply never learned its id. This file holds the decisions
// involved in asking "is this the same paper?" and reading the answers; the
// requests themselves are in library.ts, which is the half that needs the app.
//
// Pure, like libraryPlan.ts: no Zotero global, only erasable TypeScript and
// `import type`, because test/research/titleLookup.test.mjs loads this file
// straight into Node.
//
// ## The match rule, and why it is this strict
//
// Attaching the wrong paper's PDF is the one failure here the user cannot
// easily see. The item keeps its own title, authors and note, so the row still
// reads correctly; only the pages are somebody else's. Everything downstream
// then believes it -- `read_pages` quotes it, a keynote is written from it, a
// claim cites it -- and the lie is laundered through three more steps before
// anybody could notice. Against that, the cost of refusing a real match is one
// item with no file: exactly where the paper already was.
//
// So the rule is not a threshold, it is an identity:
//
//  1. **Normalised titles must be equal.** Not a substring, not a token
//     overlap, not an edit distance. Substring matching alone would make
//     "Chain-of-Thought Prompting" match "Chain-of-Thought Prompting Is Not
//     Reasoning", which is a different paper by different people; a fuzzy score
//     has a cut-off, and a cut-off is a number somebody would have to defend
//     against every paper that was ever named after another one. Equality has
//     nothing to tune.
//  2. **A shared author surname**, when both sides name authors. Titles do
//     collide: a workshop version and a thesis chapter, a reply that reuses the
//     title, two groups that chose the same pun. One author in common is what
//     tells a copy of this paper from a different paper that happens to be
//     called the same thing.
//  3. **Nothing shorter than MIN_TITLE_CHARS.** A short normalised title is an
//     acronym, and acronyms are reused freely.
//
// A candidate that fails any part is dropped without a word: the caller tries
// the next one, and the paper keeps the outcome it already had.
//
// Two false negatives are accepted on purpose. A source that writes authors in
// a different order than the digest ("Huang Haoyu" against "Haoyu Huang")
// yields no shared surname and is refused -- the refusal costs nothing but a
// missing file, and loosening the name rule to "any shared name token" would
// let a common given name carry a match on its own. A title in a script this
// file cannot read letter by letter normalises to something too short, and is
// refused for the same reason.

import type { ArxivEntry } from "./mcp/scholarSearchTools";

/**
 * How short a normalised title may be and still be evidence of anything.
 *
 * "BERT", "RAGEN", "Gemma" are names, not identities, and two unrelated papers
 * can carry one. Eight characters is about three words of a real title.
 */
export const MIN_TITLE_CHARS = 8;

/** How many arXiv hits are worth checking the rule against. */
export const TITLE_SEARCH_LIMIT = 5;

/** A paper found by a search, in the only shape the match rule needs. */
export interface TitleCandidate {
  title: string;
  authors: string[];
  /** Versionless: "2602.01611", not "2602.01611v1". */
  arxivId: string | null;
  doi: string | null;
  /** A PDF the source itself called open access, when it named one. */
  pdfUrl: string | null;
}

/** The paper being looked for: the digest's own row, narrowed to two fields. */
export interface WantedPaper {
  title: string;
  authors: readonly string[];
}

/** One file to try, and what the attachment should be called. */
export interface MatchedFile {
  url: string;
  title: string;
}

/* ------------------------------------------------------------ normalising */

/**
 * A title reduced to the letters and digits in it, in order.
 *
 * Case, accents, punctuation, hyphenation and spacing all differ between a
 * venue's program page, arXiv's metadata and Semantic Scholar's record for one
 * and the same paper -- "Chain-of-Thought" against "Chain of Thought",
 * "Trajectory-SFT:" against "Trajectory SFT", "Schrödinger" against
 * "Schrodinger". None of those differences say anything about which paper it
 * is, so none of them survive here.
 *
 * Letters stay letters, though: `\p{L}` rather than `a-z`, so that α and β are
 * still two different things. Dropping everything non-ASCII would make
 * "α-divergence" and "β-divergence" the same title, which is exactly the kind
 * of wrong match this file exists to prevent.
 */
export function normalizeTitle(title: string): string {
  return String(title || "")
    .normalize("NFKD")
    // The combining marks NFKD just split off. "é" is "e" for this purpose.
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** True when two titles name the same paper as far as this file will say. */
export function titlesAgree(a: string, b: string): boolean {
  const left = normalizeTitle(a);
  const right = normalizeTitle(b);
  return left.length >= MIN_TITLE_CHARS && left === right;
}

/** True when a title is worth asking a search service about at all. */
export function searchableTitle(title: string): boolean {
  return normalizeTitle(title).length >= MIN_TITLE_CHARS;
}

/**
 * The surname of each name, lowercased and stripped of accents.
 *
 * "Lastname, First" keeps the part before the comma; anything else keeps the
 * last whitespace-separated word, which is what Zotero's own creator split
 * does (`creatorFor`) and what both of these services write. A mononym is its
 * own surname.
 */
export function surnamesOf(names: readonly string[]): string[] {
  const found: string[] = [];
  for (const raw of names || []) {
    const text = String(raw || "")
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N},\s]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) {
      continue;
    }
    const comma = text.indexOf(",");
    const surname = comma > 0 ? text.slice(0, comma).trim() : text.slice(text.lastIndexOf(" ") + 1);
    if (surname && !found.includes(surname)) {
      found.push(surname);
    }
  }
  return found;
}

/**
 * True when the two author lists have a surname in common, or when one of them
 * is empty.
 *
 * An empty list is "this source did not say", not "nobody wrote it": arXiv's
 * feed always names authors, a venue program page sometimes does not, and
 * refusing every paper whose own row lists no author would turn the whole step
 * off for the rows it was built for. The title equality is still required, and
 * it is the stronger half.
 */
export function authorsAgree(wanted: readonly string[], found: readonly string[]): boolean {
  const mine = surnamesOf(wanted);
  const theirs = surnamesOf(found);
  if (!mine.length || !theirs.length) {
    return true;
  }
  return mine.some((surname) => theirs.includes(surname));
}

/**
 * The whole rule, in one place: the same title, and an author in common.
 *
 * Only identity. Whether the candidate is of any *use* -- whether it names an
 * id or a file -- is a separate question, asked below, so that a test of this
 * rule cannot pass because the candidate happened to be useless.
 */
export function isCertainMatch(wanted: WantedPaper, candidate: TitleCandidate): boolean {
  return (
    titlesAgree(wanted.title, candidate.title) && authorsAgree(wanted.authors, candidate.authors)
  );
}

/**
 * The first candidate the rule accepts that also names something to fetch, or
 * null. Order is the caller's: arXiv's best hit before Semantic Scholar's.
 *
 * A certain match that names no id and no file is passed over rather than
 * returned, because to this caller it is indistinguishable from no match: the
 * paper still has no pages, and the next candidate might.
 */
export function certainMatch(
  wanted: WantedPaper,
  candidates: readonly TitleCandidate[],
): TitleCandidate | null {
  for (const candidate of candidates || []) {
    const names = candidate.arxivId || candidate.doi || candidate.pdfUrl;
    if (names && isCertainMatch(wanted, candidate)) {
      return candidate;
    }
  }
  return null;
}

/* ----------------------------------------------------------------- queries */

const bareArxivId = (id: string): string => String(id || "").trim().replace(/v\d+$/, "");

/**
 * arXiv's own DataCite prefix: every arXiv submission since 2022 has a DOI of
 * the form `10.48550/arXiv.2602.01869`, and the part after the prefix is the
 * arXiv id, spelled out.
 */
const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;

/**
 * The arXiv id a DOI *is*, or null.
 *
 * Not an inference and not a resolver: `10.48550/arXiv.2602.01869` contains
 * "2602.01869" the way `arXiv:2602.01869` does, and reading it is the same move
 * `paperIdentity` already makes on the `arXiv:` prefix. Measured on a real row
 * (ProcMEM, 2026-12-10): arXiv's title search found nothing, Semantic Scholar
 * matched the paper certainly, and the only id in the record was this DOI --
 * with no `ArXiv` key at all. A paper whose preprint is sitting in its own
 * identifier should not be filed without pages for want of reading it.
 */
export function arxivIdFromDoi(doi: string): string | null {
  const match = ARXIV_DOI.exec(String(doi || "").trim());
  return match ? bareArxivId(match[1]) || null : null;
}

/**
 * arXiv's API, asked for a title and nothing else.
 *
 * `ti:"..."` with the normalised title: arXiv tokenises the phrase, so the
 * punctuation that differs between a program page and arXiv's own metadata
 * would only narrow the search wrongly. Several results rather than one,
 * because the phrase search also returns papers whose title merely contains
 * the phrase, and the rule above is what decides between them.
 */
export function arxivTitleUrl(title: string): string {
  const phrase = normalizeTitle(title).slice(0, 300).replace(/"/g, "");
  return (
    "https://export.arxiv.org/api/query?search_query=" +
    encodeURIComponent(`ti:"${phrase}"`) +
    `&start=0&max_results=${TITLE_SEARCH_LIMIT}`
  );
}

/**
 * Semantic Scholar's title-match endpoint, which is built for this one
 * question: it answers with the single record it believes the title names, or
 * 404. The fields are the ones the rule and the file paths need -- the title to
 * check, the authors to check, the ids to use, and the open-access PDF when S2
 * knows of one (often it does not, and `externalIds` is what carries the day).
 */
export function s2MatchUrl(title: string): string {
  const query = String(title || "").replace(/\s+/g, " ").trim().slice(0, 400);
  return (
    "https://api.semanticscholar.org/graph/v1/paper/search/match?query=" +
    encodeURIComponent(query) +
    "&fields=title,authors,externalIds,openAccessPdf"
  );
}

/* ---------------------------------------------------------- reading answers */

/**
 * arXiv's Atom entries as candidates.
 *
 * The feed is parsed by `parseArxivAtom`, which the scholar tools already own
 * and already have a test for; this only turns its rows into the shape the
 * rule reads. An arXiv entry is always its own identifier, so there is nothing
 * to look up and no row to drop.
 */
export function arxivCandidates(entries: readonly ArxivEntry[]): TitleCandidate[] {
  return (entries || []).map((entry) => ({
    title: entry.title,
    authors: entry.authors || [],
    // Versionless on purpose: the bare id always resolves to the newest
    // version, and pinning v1 would fetch an older PDF than the one the user
    // would get by following the link.
    arxivId: bareArxivId(entry.arxivId) || null,
    doi: null,
    pdfUrl: null,
  }));
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * Semantic Scholar's match answer as candidates.
 *
 * `{ "data": [ { … } ] }` on a hit, `{ "error": "Title match not found" }` with
 * a 404 on a miss. Everything is read defensively and anything unreadable
 * becomes no candidate at all: a shape this does not recognise must come out as
 * "nothing found", never as a match.
 */
export function s2MatchCandidates(json: unknown): TitleCandidate[] {
  const rows = asRecord(json).data;
  if (!Array.isArray(rows)) {
    return [];
  }
  const candidates: TitleCandidate[] = [];
  for (const row of rows) {
    const paper = asRecord(row);
    const external = asRecord(paper.externalIds);
    const authors = Array.isArray(paper.authors)
      ? paper.authors.map((author) => asText(asRecord(author).name)).filter(Boolean)
      : [];
    const pdf = asText(asRecord(paper.openAccessPdf).url);
    const doi = asText(external.DOI);
    candidates.push({
      title: asText(paper.title),
      authors,
      // A record can carry the arXiv id only in its DOI, with no `ArXiv` key
      // at all. Read here rather than where the files are chosen, so that the
      // candidate simply arrives complete and nothing downstream grows a
      // second way of thinking about a DOI.
      arxivId: bareArxivId(asText(external.ArXiv)) || arxivIdFromDoi(doi),
      doi: doi || null,
      pdfUrl: /^https?:\/\//i.test(pdf) ? pdf : null,
    });
  }
  return candidates;
}

/* -------------------------------------------------------- what to download */

/**
 * The files worth trying for a match, best first.
 *
 * arXiv's own `/pdf/` first: it is a preprint server, the link is certain to be
 * the paper, and it is the same URL `pdfUrlsFor` would have named if the digest
 * had known the id -- which is the whole point of this step. Then whatever the
 * source called an open-access PDF, which is a weaker claim: it is sometimes a
 * publisher's landing page wearing a PDF's name. That one is safe to try
 * anyway, because `importFromURL` with `contentType: "application/pdf"` sniffs
 * the bytes it downloaded and throws the file away when it is not really a PDF
 * or an EPUB (`_enforceFileType`, `FIND_AVAILABLE_FILE_TYPES`). An HTML page
 * cannot end up filed as the paper's pages.
 *
 * A match that yields only a DOI yields no file here, and that is deliberate.
 * The only thing in the app that turns a bare DOI into a PDF is
 * `addAvailableFile`, which reads the DOI off the item -- and writing a DOI
 * this step inferred onto a field of the user's item is not something this
 * surface does. It adds attachments and nothing else.
 *
 * `10.48550/arXiv.…` is not an exception to that. By the time a candidate gets
 * here its `arxivId` is already filled from such a DOI (`arxivIdFromDoi`),
 * because that DOI *is* the arXiv id written another way -- the id is present,
 * not inferred, and the link below is the same link the `ArXiv` key would have
 * produced. Nothing is guessed about where a publisher keeps its files, which
 * is the thing being refused.
 */
export function filesForMatch(candidate: TitleCandidate): MatchedFile[] {
  const files: MatchedFile[] = [];
  if (candidate.arxivId) {
    files.push({ url: `https://arxiv.org/pdf/${candidate.arxivId}`, title: "Preprint PDF" });
  }
  if (candidate.pdfUrl && !files.some((file) => file.url === candidate.pdfUrl)) {
    files.push({ url: candidate.pdfUrl, title: "Open-access PDF" });
  }
  return files;
}
