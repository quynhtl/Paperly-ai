// The minimal full-text index behind Research Studio's similarity: keynote
// text in, cosine neighbours out.
//
// What it embeds is the keynote a reader subagent wrote (contributions,
// method, experiments, assumptions, limitations), not the PDF. That is a
// deliberate limit: whole-paper embedding would mean either shipping a model
// with the plugin or sending the user's library to a third party, and neither
// is on the table for this surface.
//
// How it embeds is a hashing bag-of-words, normalised to unit length. There is
// no embedding model available locally, and nothing here may leave the
// machine, so the vectors carry word overlap and nothing more: no synonyms, no
// word order, no cross-lingual matching. That is enough for what the scoring
// rule asks of it -- spotting a near-duplicate of a paper the project already
// has, and grouping a few hundred keynotes into themes a model then labels.
// It is not enough for "find the paper that says the same thing in other
// words". When a local embedding model does arrive (Zotero shipping one, or an
// ONNX runtime in the sandbox), only `hashingEmbedding` changes: every caller
// goes through `embedKeynote`, the store holds plain float arrays, and
// re-indexing is a loop over the keynotes.
//
// Pure throughout and free of Zotero globals, so its test loads it straight
// into Node: the store arrives as an argument.

import type { Cluster, EmbeddingRow, Neighbour, ResearchStateStore } from "./storeApi";

export const EMBEDDING_DIMENSIONS = 256;

/** Where a greedy cluster stops being one theme, for hashed word overlap. */
export const CLUSTER_THRESHOLD = 0.45;

/** Above this, two keynotes are the same work and must not be counted twice. */
export const DUPLICATE_SIMILARITY = 0.92;

const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 150;

/** What indexing needs of a keynote; KeynoteRecord and KeynoteInput both fit. */
export interface IndexableKeynote {
  /** The research state's paper id: what `nearest` gives back. */
  paperId: string;
  contributions?: string;
  method?: string;
  experiments?: string;
  assumptions?: string;
  limitations?: string;
}

/* ----------------------------------------------------------------- chunks */

/**
 * Splits text into overlapping chunks, preferring a paragraph break, then a
 * sentence end, and never a word. The overlap is what keeps a claim that
 * straddles a boundary findable from either side.
 */
export function chunkText(text: string, size = CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  const flat = String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!flat) {
    return [];
  }
  const width = Math.max(32, Math.floor(size));
  const slide = Math.max(0, Math.min(Math.floor(overlap), width - 1));
  const chunks: string[] = [];
  let at = 0;
  while (at < flat.length) {
    let end = Math.min(flat.length, at + width);
    if (end < flat.length) {
      const window = flat.slice(at, end);
      const paragraph = window.lastIndexOf("\n\n");
      const sentence = /[\s\S]*[.!?…]["')\]]?(\s)/.exec(window);
      const space = window.lastIndexOf(" ");
      const cut =
        paragraph > width * 0.3
          ? paragraph + 2
          : sentence && sentence[0].length > width * 0.3
            ? sentence[0].length
            : space > 0
              ? space + 1
              : window.length;
      end = at + cut;
    }
    const chunk = flat.slice(at, end).trim();
    if (chunk) {
      chunks.push(chunk);
    }
    if (end >= flat.length) {
      break;
    }
    // Step back by the overlap, then forward to the start of a word, so a
    // chunk never begins mid-word either. Always forward overall, or this
    // loops; and when the overlap holds no boundary at all (one long
    // unbreakable run) the next chunk simply starts where this one ended.
    let next = Math.max(at + 1, end - slide);
    while (next < end && !/\s/.test(flat.charAt(next - 1))) {
      next++;
    }
    at = next >= end ? end : next;
  }
  return chunks;
}

/* -------------------------------------------------------------- embedding */

/** FNV-1a: small, fast, and the same number on every machine and every run. */
function hash(token: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < token.length; index++) {
    value ^= token.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

export function tokenise(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1);
}

/**
 * A deterministic hashing embedding: every token lands in one of
 * `dimensions` buckets, counts are damped with a log so one repeated word
 * cannot carry a vector, and the result is L2-normalised so cosine is a plain
 * dot product. Collisions are the price of having no vocabulary to ship.
 */
export function hashingEmbedding(text: string, dimensions = EMBEDDING_DIMENSIONS): number[] {
  const width = Math.max(8, Math.floor(dimensions));
  const vector = new Array<number>(width).fill(0);
  for (const token of tokenise(text)) {
    const digest = hash(token);
    // The low bit chooses a sign, so unrelated tokens cancel rather than pile up.
    vector[digest % width] += digest & 1 ? 1 : -1;
  }
  for (let index = 0; index < width; index++) {
    const count = vector[index];
    vector[index] = count === 0 ? 0 : Math.sign(count) * Math.log1p(Math.abs(count));
  }
  let length = 0;
  for (const value of vector) {
    length += value * value;
  }
  length = Math.sqrt(length);
  if (!length) {
    return vector;
  }
  return vector.map((value) => value / length);
}

export function cosine(a: number[], b: number[]): number {
  const width = Math.min(a.length, b.length);
  let dot = 0;
  let lengthA = 0;
  let lengthB = 0;
  for (let index = 0; index < width; index++) {
    dot += a[index] * b[index];
    lengthA += a[index] * a[index];
    lengthB += b[index] * b[index];
  }
  if (!lengthA || !lengthB) {
    return 0;
  }
  return dot / Math.sqrt(lengthA * lengthB);
}

/** The keynote as one document: the order is the order a reader wrote it in. */
export function keynoteText(keynote: IndexableKeynote): string {
  return [
    keynote.contributions,
    keynote.method,
    keynote.experiments,
    keynote.assumptions,
    keynote.limitations,
  ]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * One vector per keynote: the mean of its chunks' vectors, renormalised. The
 * chunking matters even here, because a long limitations section would
 * otherwise drown a two-line contribution.
 */
export function embedKeynote(keynote: IndexableKeynote, dimensions = EMBEDDING_DIMENSIONS): number[] {
  const chunks = chunkText(keynoteText(keynote));
  if (!chunks.length) {
    return new Array<number>(Math.max(8, Math.floor(dimensions))).fill(0);
  }
  const vectors = chunks.map((chunk) => hashingEmbedding(chunk, dimensions));
  const width = vectors[0].length;
  const mean = new Array<number>(width).fill(0);
  for (const vector of vectors) {
    for (let index = 0; index < width; index++) {
      mean[index] += vector[index];
    }
  }
  let length = 0;
  for (let index = 0; index < width; index++) {
    mean[index] /= vectors.length;
    length += mean[index] * mean[index];
  }
  length = Math.sqrt(length);
  return length ? mean.map((value) => value / length) : mean;
}

/* ----------------------------------------------------------------- store */

export const KEYNOTE_REF_TYPE = "keynote";

/**
 * Embeds a keynote and keeps the vector beside the project's others. The
 * project id is not part of the row because paper ids are already
 * project-scoped; it is here so a caller cannot index a keynote it has no
 * project for.
 */
export async function indexKeynote(
  store: ResearchStateStore,
  projectId: string,
  keynote: IndexableKeynote,
): Promise<void> {
  if (!projectId) {
    return;
  }
  if (!keynote?.paperId) {
    return;
  }
  await store.putEmbedding({
    refType: KEYNOTE_REF_TYPE,
    refId: keynote.paperId,
    vector: embedKeynote(keynote),
  });
}

export async function similarKeynotes(
  store: ResearchStateStore,
  vector: number[],
  limit: number,
): Promise<Neighbour[]> {
  return store.nearest(KEYNOTE_REF_TYPE, vector, Math.max(1, Math.floor(limit) || 1));
}

/**
 * Whether a neighbour is close enough to be the same work. The scoring rule
 * refuses to count a near-duplicate as relevant, so this threshold decides
 * what a digest drops; it is strictly above 0.92, not at it.
 */
export function duplicateFlag(similarity: number): boolean {
  return Number.isFinite(similarity) && similarity > DUPLICATE_SIMILARITY;
}

/* -------------------------------------------------------------- clusters */

export interface VectorCluster {
  members: string[];
  centroid: number[];
}

/**
 * Greedy agglomeration: walk the rows in order, drop each into the cluster
 * whose centroid it is nearest to when that is within `threshold`, and start a
 * new cluster otherwise. Once `maxClusters` exist, the rest go to their nearest
 * cluster however far that is, so nothing is lost.
 *
 * Greedy and order-dependent on purpose. A few hundred keynotes do not justify
 * a proper linkage, and the Coordinator reads and relabels the groups anyway.
 */
export function clusterVectors(
  rows: Array<{ id: string; vector: number[] }>,
  threshold: number,
  maxClusters: number,
): VectorCluster[] {
  const most = Math.max(1, Math.floor(maxClusters) || 1);
  const clusters: VectorCluster[] = [];
  for (const row of rows) {
    if (!row?.id || !Array.isArray(row.vector) || !row.vector.length) {
      continue;
    }
    let best = -1;
    let bestSimilarity = -Infinity;
    for (let index = 0; index < clusters.length; index++) {
      const similarity = cosine(clusters[index].centroid, row.vector);
      if (similarity > bestSimilarity) {
        bestSimilarity = similarity;
        best = index;
      }
    }
    if (best < 0 || (bestSimilarity < threshold && clusters.length < most)) {
      clusters.push({ members: [row.id], centroid: row.vector.slice() });
      continue;
    }
    const cluster = clusters[best];
    const size = cluster.members.length;
    for (let index = 0; index < cluster.centroid.length; index++) {
      cluster.centroid[index] =
        (cluster.centroid[index] * size + (row.vector[index] || 0)) / (size + 1);
    }
    cluster.members.push(row.id);
  }
  return clusters;
}

/**
 * Clusters a project's keynotes and stores the result. The labels are
 * placeholders: naming a cluster is a reading job, and the Coordinator rewrites
 * them through the research state once it has read the titles.
 */
export async function clusterKeynotes(
  store: ResearchStateStore,
  projectId: string,
  keynotes: Array<IndexableKeynote & { title?: string }>,
  maxClusters = 8,
): Promise<Cluster[]> {
  const stored = new Map<string, number[]>();
  for (const row of (await store.getEmbeddings(
    KEYNOTE_REF_TYPE,
    keynotes.map((keynote) => keynote.paperId),
  )) as EmbeddingRow[]) {
    stored.set(row.refId, row.vector);
  }
  const titles = new Map<string, string>();
  const rows: Array<{ id: string; vector: number[] }> = [];
  for (const keynote of keynotes) {
    if (!keynote?.paperId) {
      continue;
    }
    titles.set(keynote.paperId, String(keynote.title || keynote.paperId));
    rows.push({ id: keynote.paperId, vector: stored.get(keynote.paperId) || embedKeynote(keynote) });
  }
  const clusters: Cluster[] = clusterVectors(rows, CLUSTER_THRESHOLD, maxClusters).map((cluster, index) => ({
    label: `Cluster ${index + 1}`,
    paperIds: cluster.members,
    titles: cluster.members.map((id) => titles.get(id) || id),
    theme: "",
  }));
  await store.putClusters(projectId, clusters);
  return clusters;
}
