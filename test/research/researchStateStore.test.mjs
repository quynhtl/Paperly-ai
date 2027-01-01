// The parts of the research store that need no database: the schema it builds,
// the cosine that stands in for a vector index, and the encoding of a vector.
//
// There is no Zotero in Node, so nothing here opens a file. What is checked is
// that the schema says what docs/RESEARCH-STUDIO.md and types.ts say it says,
// and that the two vector helpers round-trip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The store takes its ids from the agent's own randomHex rather than copying it,
// and Node's type stripping will not put the ".ts" back on an extensionless
// import. This hook does, so the pure exports can be read here; nothing in the
// chain touches a Zotero global until a function is actually called.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return nextResolve(`${specifier}.ts`, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const { RESEARCH_MIGRATIONS, RESEARCH_SCHEMA, alreadyApplied, cosine, decodeVector, encodeVector } =
  await import("../../src/modules/research/mcp/researchStateStore.ts");

const TABLES = [
  "projects",
  "papers",
  "keynotes",
  "claims",
  "evidence",
  "gaps",
  "ideas",
  "dead_ends",
  "experiments",
  "decisions",
  "watch_profile",
  "candidates",
  "scoring_runs",
  "venue_sweeps",
  "feedback",
  "forum_posts",
  "elo",
  "clusters",
  "embeddings",
];

function statementsFor(table) {
  return RESEARCH_SCHEMA.filter((statement) => new RegExp(`(TABLE|INDEX) IF NOT EXISTS ${table} |ON ${table} `).test(statement));
}

test("the schema builds every table the surface stores", () => {
  const created = RESEARCH_SCHEMA.filter((statement) => statement.startsWith("CREATE TABLE")).map(
    (statement) => /CREATE TABLE IF NOT EXISTS (\w+)/.exec(statement)[1],
  );
  assert.deepEqual([...created].sort(), [...TABLES].sort());
});

test("every statement is idempotent, so opening an old state is opening a new one", () => {
  for (const statement of RESEARCH_SCHEMA) {
    assert.match(statement, /^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /, statement.slice(0, 60));
  }
});

test("every statement looks like SQL rather than a template left half-written", () => {
  for (const statement of RESEARCH_SCHEMA) {
    assert.equal(typeof statement, "string");
    assert.ok(!statement.includes("undefined"), statement.slice(0, 60));
    assert.ok(!/\$\{/.test(statement), statement.slice(0, 60));
    const opens = (statement.match(/\(/g) || []).length;
    const closes = (statement.match(/\)/g) || []).length;
    assert.equal(opens, closes, `unbalanced brackets: ${statement.slice(0, 60)}`);
    assert.ok(/\(\s*\S/.test(statement), `nothing between the brackets: ${statement.slice(0, 60)}`);
  }
});

test("a paper's identity is (project, source, source id), uniquely", () => {
  const unique = statementsFor("papers").find((statement) => statement.startsWith("CREATE UNIQUE INDEX"));
  assert.ok(unique, "papers needs a unique index for upsertPaper to key on");
  assert.match(unique, /ON papers \(project_id, source, source_id\)/);
});

test("a scoring run is one row per (project, flow, run), so a rerun cannot double it", () => {
  // This table exists so that a run which scored nothing is still a run. The
  // key has to be the run itself: Paperly writes the row when the flow starts
  // and updates it when the flow ends, and a second write must be that update
  // rather than a second run the window would then draw as the newest one.
  const table = statementsFor("scoring_runs").find((statement) => statement.startsWith("CREATE TABLE"));
  assert.match(table, /PRIMARY KEY \(project_id, flow, run_at\)/);
  assert.match(table, /status TEXT NOT NULL/);
  // Nullable: a run that is still going has not ended.
  assert.match(table, /ended_at INTEGER(?!\s+NOT NULL)/);
});

test("the watch profile is one row per project, and the clusters one blob per project", () => {
  assert.match(statementsFor("watch_profile")[0], /project_id TEXT PRIMARY KEY/);
  assert.match(statementsFor("clusters")[0], /project_id TEXT PRIMARY KEY/);
});

test("embeddings are (ref_type, ref_id, vec) with the vector in a BLOB", () => {
  const table = statementsFor("embeddings").find((statement) => statement.startsWith("CREATE TABLE"));
  assert.match(table, /ref_type TEXT NOT NULL/);
  assert.match(table, /ref_id TEXT NOT NULL/);
  assert.match(table, /vec BLOB NOT NULL/);
  assert.match(table, /PRIMARY KEY \(ref_type, ref_id\)/);
});

test("the columns the records are read back from are there", () => {
  const columns = {
    projects: ["name", "question", "scope", "budget", "created_at", "last_run"],
    papers: ["title", "authors", "venue", "year", "added_to_library", "item_key", "url"],
    keynotes: [
      "paper_id",
      "contributions",
      "method",
      "experiments",
      "assumptions",
      "limitations",
      "pages",
      "written_at",
    ],
    claims: ["project_id", "text", "status", "section"],
    evidence: ["claim_id", "paper_id", "quote", "page", "locator"],
    gaps: ["text", "evidence", "confidence"],
    ideas: ["text", "status", "created_at"],
    dead_ends: ["idea_id", "reason", "created_at"],
    experiments: ["idea_id", "config", "seed", "metric", "trace_path", "status"],
    decisions: ["kind", "payload", "decided_by", "decided_at"],
    candidates: ["paper_id", "score", "relevance", "quality", "signal", "reason", "label", "run_at"],
    feedback: ["paper_id", "kept", "at"],
    forum_posts: ["idea_id", "round", "role", "body", "evidence", "at"],
    elo: ["idea_id", "rating"],
  };
  for (const [table, names] of Object.entries(columns)) {
    const statement = statementsFor(table).find((entry) => entry.startsWith("CREATE TABLE"));
    for (const name of names) {
      assert.match(statement, new RegExp(`\\b${name} `), `${table}.${name}`);
    }
  }
});

/* --------------------------------------------------------------- cosine */

test("cosine: 1 for the same direction, 0 for orthogonal", () => {
  assert.equal(cosine([1, 2, 3], [1, 2, 3]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  // Same direction, different length: cosine ignores magnitude.
  assert.equal(cosine([1, 2, 3], [2, 4, 6]), 1);
  assert.ok(Math.abs(cosine([1, 1], [-1, -1]) + 1) < 1e-12);
});

test("cosine: 0 where there is nothing to compare", () => {
  assert.equal(cosine([0, 0, 0], [1, 2, 3]), 0);
  assert.equal(cosine([1, 2, 3], [0, 0, 0]), 0);
  assert.equal(cosine([], []), 0);
  assert.equal(cosine([1, 2], [1, 2, 3]), 0, "different widths come from different models");
  assert.equal(cosine([1, 2, 3], [1, 2]), 0);
});

test("cosine does not depend on the order of its arguments", () => {
  const a = [0.3, -0.7, 0.1, 0.9];
  const b = [0.5, 0.2, -0.4, 0.6];
  assert.equal(cosine(a, b), cosine(b, a));
});

/* -------------------------------------------------------------- vectors */

test("a vector survives the round trip through the vec column", () => {
  const vector = [0.5, -0.25, 0, 1, 2.5];
  assert.deepEqual(decodeVector(encodeVector(vector)), vector);
  assert.equal(cosine(decodeVector(encodeVector(vector)), vector), 1);
  assert.deepEqual(decodeVector(encodeVector([])), []);
});

test("a vector with holes in it is encoded as zeroes rather than as nulls", () => {
  assert.deepEqual(decodeVector(encodeVector([1, NaN, Infinity, 2])), [1, 0, 0, 2]);
});

test("a corrupt row gives an empty vector, never an exception", () => {
  for (const stored of ["", "not json", "{}", '"text"', "[1, null, 2]", null, undefined, 7]) {
    const decoded = decodeVector(stored);
    assert.ok(Array.isArray(decoded), String(stored));
    if (stored === "[1, null, 2]") {
      assert.deepEqual(decoded, [1, 0, 2]);
    } else {
      assert.deepEqual(decoded, []);
    }
  }
});

/* ------------------------------- a column added to a table that exists */

test("a new column is in the schema and in the migrations, or one of two databases is wrong", () => {
  // CREATE TABLE IF NOT EXISTS does nothing to a table that is already there,
  // so a column has to be declared twice: once for a database being made now,
  // once for one made before the column existed. Leaving out either gives a
  // store that works on one machine and not the other.
  const papers = RESEARCH_SCHEMA.find((statement) => /CREATE TABLE IF NOT EXISTS papers/.test(statement));
  assert.match(papers, /published TEXT NOT NULL DEFAULT ''/);
  assert.ok(
    RESEARCH_MIGRATIONS.some((statement) => /ALTER TABLE papers ADD COLUMN published/.test(statement)),
    "an existing database needs the column too",
  );
});

test("only SQLite's own \"already has it\" is swallowed", () => {
  // Running a migration on every open means it fails on every open but the
  // first. That one failure is expected; anything else is a broken database and
  // has to be seen.
  assert.equal(alreadyApplied("duplicate column name: published"), true);
  assert.equal(alreadyApplied("SQLITE_ERROR: duplicate column name: published"), true);
  assert.equal(alreadyApplied("no such table: papers"), false);
  assert.equal(alreadyApplied("database is locked"), false);
  assert.equal(alreadyApplied("disk I/O error"), false);
  assert.equal(alreadyApplied(""), false);
});

test("every migration is one SQLite can be asked to run twice", () => {
  for (const statement of RESEARCH_MIGRATIONS) {
    // ADD COLUMN is the only shape whose repeat failure alreadyApplied knows.
    // A DROP or a RENAME here would be swallowed as something else and lost.
    assert.match(statement, /^ALTER TABLE \w+ ADD COLUMN /, statement);
  }
});

test("a paper's venue label is declared in both places, or a sweep's decision is lost on reopen", () => {
  // The label is what a venue sweep found out: "oral@ICML 2026". A new database
  // gets the column from the schema, an existing one from the migration, and a
  // database that has only one of the two loses every decision on the next open.
  const papers = RESEARCH_SCHEMA.find((statement) => /CREATE TABLE IF NOT EXISTS papers/.test(statement));
  assert.match(papers, /label TEXT NOT NULL DEFAULT ''/);
  assert.ok(
    RESEARCH_MIGRATIONS.some((statement) => /ALTER TABLE papers ADD COLUMN label/.test(statement)),
    "an existing database needs the column too",
  );
});

test("the item key is declared in both places, or a paper added on one machine is unreadable on the other", () => {
  // It is the only thing that connects a scored row to a Zotero item, and so
  // the only way a flow can ask `reader` to read a paper a digest found.
  const papers = RESEARCH_SCHEMA.find((statement) => /CREATE TABLE IF NOT EXISTS papers/.test(statement));
  assert.match(papers, /item_key TEXT NOT NULL DEFAULT ''/);
  assert.ok(
    RESEARCH_MIGRATIONS.some((statement) => /ALTER TABLE papers ADD COLUMN item_key/.test(statement)),
  );
});

test("a keynote records when it was written, in both places", () => {
  // Without it, "has anything been read since my last run?" has no answer, and
  // a second /ideate can only guess -- which is what it did.
  const keynotes = RESEARCH_SCHEMA.find((statement) => /CREATE TABLE IF NOT EXISTS keynotes/.test(statement));
  assert.match(keynotes, /written_at INTEGER NOT NULL DEFAULT 0/);
  assert.ok(
    RESEARCH_MIGRATIONS.some((statement) => /ALTER TABLE keynotes ADD COLUMN written_at/.test(statement)),
  );
});

test("the flow column is declared in both places too", () => {
  const candidates = RESEARCH_SCHEMA.find((statement) =>
    /CREATE TABLE IF NOT EXISTS candidates/.test(statement),
  );
  assert.match(candidates, /flow TEXT NOT NULL DEFAULT ''/);
  assert.ok(
    RESEARCH_MIGRATIONS.some((statement) => /ALTER TABLE candidates ADD COLUMN flow/.test(statement)),
  );
});
