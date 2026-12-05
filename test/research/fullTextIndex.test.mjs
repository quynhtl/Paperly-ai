// The minimal keynote index: chunking, the hashing embedding, the duplicate
// threshold and the greedy clustering, plus the three thin store wrappers
// against a fake store. No Zotero and no model: the file is pure, so Node
// loads it as it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLUSTER_THRESHOLD,
  DUPLICATE_SIMILARITY,
  EMBEDDING_DIMENSIONS,
  KEYNOTE_REF_TYPE,
  chunkText,
  clusterKeynotes,
  clusterVectors,
  cosine,
  duplicateFlag,
  embedKeynote,
  hashingEmbedding,
  indexKeynote,
  keynoteText,
  similarKeynotes,
  tokenise,
} from "../../src/modules/research/mcp/fullTextIndex.ts";

/** Only the four store methods the index touches, and a log of the calls. */
function fakeStore() {
  const embeddings = [];
  const clusters = [];
  const asked = [];
  return {
    embeddings,
    clusters,
    asked,
    async putEmbedding(row) {
      embeddings.push(row);
    },
    async getEmbeddings(refType, refIds) {
      asked.push({ refType, refIds });
      return embeddings.filter(
        (row) => row.refType === refType && (!refIds || refIds.includes(row.refId)),
      );
    },
    async nearest(refType, vector, limit) {
      asked.push({ refType, limit });
      return embeddings
        .filter((row) => row.refType === refType)
        .map((row) => ({ refId: row.refId, similarity: cosine(row.vector, vector) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
    },
    async putClusters(projectId, value) {
      clusters.push({ projectId, value });
    },
  };
}

const keynote = (paperId, text, title) => ({
  paperId,
  title,
  contributions: text,
  method: "",
  experiments: "",
  assumptions: "",
  limitations: "",
});

const unit = (vector) => Math.sqrt(vector.reduce((total, value) => total + value * value, 0));

/* ----------------------------------------------------------------- chunks */

test("chunkText: nothing in, nothing out", () => {
  assert.deepEqual(chunkText(""), []);
  assert.deepEqual(chunkText("   \n\n  "), []);
  assert.deepEqual(chunkText("One short keynote."), ["One short keynote."]);
});

test("chunkText prefers a paragraph break, then a sentence end", () => {
  const paragraphs = `${"a".repeat(300)}\n\n${"b".repeat(300)}`;
  const [first, second] = chunkText(paragraphs, 400, 0);
  assert.equal(first, "a".repeat(300), "cut at the blank line, not at 400 characters");
  assert.equal(second, "b".repeat(300));

  const sentences = `${"Alpha beta gamma. ".repeat(10)}${"Delta epsilon zeta. ".repeat(10)}`;
  for (const chunk of chunkText(sentences, 120, 0)) {
    assert.match(chunk, /\.$/, `chunk should end a sentence: ${chunk}`);
  }
});

test("chunkText never splits a word, and overlaps", () => {
  const words = Array.from({ length: 400 }, (unused, index) => `word${index}`).join(" ");
  const chunks = chunkText(words, 200, 60);
  assert.ok(chunks.length > 3, `expected several chunks, got ${chunks.length}`);
  for (const chunk of chunks) {
    for (const token of chunk.split(" ")) {
      assert.match(token, /^word\d+$/, `cut a word in half: ${token}`);
    }
    assert.ok(chunk.length <= 200, `chunk over the size: ${chunk.length}`);
  }
  const firstWords = chunks[0].split(" ");
  const secondWords = chunks[1].split(" ");
  assert.ok(
    secondWords.some((word) => firstWords.includes(word)),
    "consecutive chunks share their overlap",
  );
  // Every word is still there, in order, once the overlap is allowed for.
  assert.ok(chunks.join(" ").includes("word399"));
});

test("chunkText copes with a text that has no break at all", () => {
  const solid = "x".repeat(500);
  const chunks = chunkText(solid, 200, 50);
  assert.ok(chunks.length >= 3);
  assert.equal(chunks.map((chunk) => chunk.length).every((length) => length <= 200), true);
  assert.equal(chunks.join("").includes("x"), true);
});

/* -------------------------------------------------------------- embedding */

test("hashingEmbedding is deterministic, fixed-width and unit length", () => {
  const text = "A staged verifier recovers wall-clock speed-up on long prompts.";
  const first = hashingEmbedding(text);
  const second = hashingEmbedding(text);
  assert.equal(first.length, EMBEDDING_DIMENSIONS);
  assert.deepEqual(first, second, "the same text gives the same vector on every run");
  assert.ok(Math.abs(unit(first) - 1) < 1e-12, `not normalised: ${unit(first)}`);
  assert.equal(hashingEmbedding(text, 64).length, 64);
  assert.ok(Math.abs(unit(hashingEmbedding(text, 64)) - 1) < 1e-12);
});

test("hashingEmbedding has no vocabulary, so it is word overlap and nothing more", () => {
  const forwards = hashingEmbedding("speculative decoding draft verify");
  const shuffled = hashingEmbedding("verify draft decoding speculative");
  assert.deepEqual(forwards, shuffled, "a bag of words ignores order");

  const near = cosine(forwards, hashingEmbedding("speculative decoding draft verifier"));
  const far = cosine(forwards, hashingEmbedding("ocean acidification coral reef survey"));
  assert.ok(near > far + 0.3, `${near} should be well above ${far}`);

  const synonyms = cosine(
    hashingEmbedding("inference acceleration"),
    hashingEmbedding("faster generation"),
  );
  assert.ok(synonyms < 0.3, `hashed words cannot see synonyms: ${synonyms}`);
});

test("hashingEmbedding of nothing is a zero vector, and cosine of it is 0", () => {
  const zero = hashingEmbedding("");
  assert.equal(zero.length, EMBEDDING_DIMENSIONS);
  assert.equal(zero.some((value) => value !== 0), false);
  assert.equal(cosine(zero, hashingEmbedding("anything")), 0);
  assert.deepEqual(tokenise("A, b: the-end 42!"), ["the", "end", "42"]);
});

test("cosine is 1 for a vector against itself and copes with odd input", () => {
  const vector = hashingEmbedding("tree drafting", 32);
  assert.ok(Math.abs(cosine(vector, vector) - 1) < 1e-12);
  assert.equal(cosine([], vector), 0);
  assert.equal(cosine([1, 0], [0, 1]), 0);
});

test("embedKeynote reads the five sections as one document", () => {
  const full = {
    paperId: "p1",
    contributions: "A staged verifier.",
    method: "Tree drafts over a shared tokeniser.",
    experiments: "128k-token prompts, 2.3x speed-up.",
    assumptions: "The draft and target share a tokeniser.",
    limitations: "Nothing is said about batch inference.",
  };
  assert.match(keynoteText(full), /staged verifier[\s\S]*batch inference/);
  const vector = embedKeynote(full);
  assert.equal(vector.length, EMBEDDING_DIMENSIONS);
  assert.ok(Math.abs(unit(vector) - 1) < 1e-12);
  assert.deepEqual(embedKeynote(full), vector, "deterministic");

  const empty = embedKeynote({ paperId: "p2" });
  assert.equal(empty.length, EMBEDDING_DIMENSIONS);
  assert.equal(empty.some((value) => value !== 0), false);
});

/* ------------------------------------------------------------- duplicates */

test("duplicateFlag is strictly above the threshold", () => {
  assert.equal(DUPLICATE_SIMILARITY, 0.92);
  assert.equal(duplicateFlag(0.92), false, "exactly at the threshold is not a duplicate");
  assert.equal(duplicateFlag(0.9200001), true);
  assert.equal(duplicateFlag(0.9199999), false);
  assert.equal(duplicateFlag(1), true);
  assert.equal(duplicateFlag(0), false);
  assert.equal(duplicateFlag(-1), false);
  assert.equal(duplicateFlag(NaN), false);
});

test("a reworded keynote of the same paper reads as a duplicate", () => {
  const text =
    "A staged verifier recovers a 2.3x wall-clock speed-up on 128k-token prompts without changing the output distribution.";
  const sameWithTypo = text.replace("2.3x", "2.3 x");
  const other = "An ablation of coral reef bleaching surveys across three decades of satellite imagery.";
  assert.equal(duplicateFlag(cosine(hashingEmbedding(text), hashingEmbedding(sameWithTypo))), true);
  assert.equal(duplicateFlag(cosine(hashingEmbedding(text), hashingEmbedding(other))), false);
});

/* --------------------------------------------------------------- clusters */

test("clusterVectors groups what is close and separates what is not", () => {
  const rows = [
    { id: "a1", vector: hashingEmbedding("speculative decoding draft verify tree") },
    { id: "b1", vector: hashingEmbedding("coral reef bleaching survey satellite") },
    { id: "a2", vector: hashingEmbedding("speculative decoding draft verify staged") },
    { id: "b2", vector: hashingEmbedding("coral reef bleaching survey imagery") },
  ];
  const clusters = clusterVectors(rows, CLUSTER_THRESHOLD, 8);
  assert.equal(clusters.length, 2);
  assert.deepEqual(clusters[0].members, ["a1", "a2"]);
  assert.deepEqual(clusters[1].members, ["b1", "b2"]);
  assert.equal(clusters[0].centroid.length, EMBEDDING_DIMENSIONS);
});

test("clusterVectors never exceeds maxClusters and loses nobody", () => {
  const rows = ["alpha", "beta", "gamma", "delta", "epsilon"].map((word, index) => ({
    id: `p${index}`,
    vector: hashingEmbedding(word),
  }));
  const clusters = clusterVectors(rows, 0.9, 2);
  assert.equal(clusters.length, 2);
  assert.deepEqual(
    clusters.flatMap((cluster) => cluster.members).sort(),
    ["p0", "p1", "p2", "p3", "p4"],
    "once the cap is reached the rest join their nearest cluster",
  );
});

test("clusterVectors skips rows it cannot use", () => {
  const clusters = clusterVectors(
    [
      { id: "", vector: [1, 0] },
      { id: "ok", vector: [1, 0] },
      { id: "empty", vector: [] },
      { id: "missing" },
      null,
    ],
    0.5,
    4,
  );
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0].members, ["ok"]);
});

/* ------------------------------------------------------------ the wrappers */

test("indexKeynote stores one keynote vector under the keynote ref type", async () => {
  const store = fakeStore();
  await indexKeynote(store, "proj1", keynote("paper1", "staged verifier for long context drafts"));
  assert.equal(store.embeddings.length, 1);
  assert.equal(store.embeddings[0].refType, KEYNOTE_REF_TYPE);
  assert.equal(store.embeddings[0].refId, "paper1");
  assert.equal(store.embeddings[0].vector.length, EMBEDDING_DIMENSIONS);

  await indexKeynote(store, "", keynote("paper2", "no project"));
  await indexKeynote(store, "proj1", { paperId: "", contributions: "no paper" });
  assert.equal(store.embeddings.length, 1, "a keynote with no project or no paper is not indexed");
});

test("similarKeynotes asks the store for keynote neighbours", async () => {
  const store = fakeStore();
  await indexKeynote(store, "proj1", keynote("paper1", "speculative decoding draft verify"));
  await indexKeynote(store, "proj1", keynote("paper2", "coral reef bleaching survey"));
  const neighbours = await similarKeynotes(
    store,
    hashingEmbedding("speculative decoding draft verify"),
    1,
  );
  assert.deepEqual(store.asked[store.asked.length - 1], { refType: KEYNOTE_REF_TYPE, limit: 1 });
  assert.equal(neighbours.length, 1);
  assert.equal(neighbours[0].refId, "paper1");
  assert.ok(duplicateFlag(neighbours[0].similarity), "its own text comes back as a duplicate");

  const atLeastOne = await similarKeynotes(store, hashingEmbedding("anything"), 0);
  assert.equal(atLeastOne.length, 1, "a limit of 0 still asks for one");
});

test("clusterKeynotes reuses stored vectors, labels placeholders and saves", async () => {
  const store = fakeStore();
  const keynotes = [
    keynote("p1", "speculative decoding draft verify tree", "Tree Drafting"),
    keynote("p2", "coral reef bleaching survey satellite", "Reef Survey"),
    keynote("p3", "speculative decoding draft verify staged", "Staged Verification"),
  ];
  await indexKeynote(store, "proj1", keynotes[0]);
  const clusters = await clusterKeynotes(store, "proj1", keynotes, 4);
  assert.deepEqual(store.asked[store.asked.length - 1], {
    refType: KEYNOTE_REF_TYPE,
    refIds: ["p1", "p2", "p3"],
  });
  assert.equal(clusters.length, 2);
  assert.deepEqual(clusters[0].paperIds, ["p1", "p3"]);
  assert.deepEqual(clusters[0].titles, ["Tree Drafting", "Staged Verification"]);
  assert.deepEqual(clusters[1].paperIds, ["p2"]);
  assert.equal(clusters[0].label, "Cluster 1");
  assert.equal(clusters[0].theme, "", "naming a cluster is the Coordinator's job");
  assert.deepEqual(store.clusters, [{ projectId: "proj1", value: clusters }]);
});

test("clusterKeynotes falls back to the paper id when there is no title", async () => {
  const store = fakeStore();
  const clusters = await clusterKeynotes(store, "proj1", [
    { paperId: "p9", contributions: "a keynote with no title" },
    { paperId: "" },
  ]);
  assert.deepEqual(clusters[0].titles, ["p9"]);
  assert.equal(clusters.length, 1, "the keynote with no paper id is skipped");
});
