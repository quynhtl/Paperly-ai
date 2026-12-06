// Where each template file lands in a materialized workspace, and what the
// project id that names the folder is allowed to be.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvedFilePlan,
  MANIFEST,
  OUTPUT_FOLDER,
  VERSION_FILE,
  isSafeProjectId,
  parseManifest,
  safeOutputName,
  workspaceTarget,
} from "../../src/modules/research/workspacePaths.ts";

test("agents, commands and skills move under .claude", () => {
  assert.equal(workspaceTarget("agents/scout.md"), ".claude/agents/scout.md");
  assert.equal(workspaceTarget("commands/daily-digest.md"), ".claude/commands/daily-digest.md");
  assert.equal(
    workspaceTarget("skills/novelty-check/SKILL.md"),
    ".claude/skills/novelty-check/SKILL.md",
  );
});

test("CLAUDE.md stays at the top, where the CLI looks for it", () => {
  assert.equal(workspaceTarget("CLAUDE.md"), "CLAUDE.md");
  assert.equal(workspaceTarget("./CLAUDE.md"), "CLAUDE.md");
});

test("the manifest and the version stamp are not copied out", () => {
  assert.equal(workspaceTarget(MANIFEST), null);
  assert.equal(workspaceTarget(VERSION_FILE), null);
});

// The scaffold's asset glob only matches a name holding a dot. Called
// MANIFEST, the file built fine and was simply absent from the .xpi, so the
// first flow in the real app would have found no templates at all.
test("both bundled names have an extension, or they never reach the .xpi", () => {
  for (const name of [MANIFEST, VERSION_FILE]) {
    assert.ok(/\.[a-z]+$/.test(name), `${name} needs an extension`);
  }
});

test("nothing can climb out of the workspace", () => {
  for (const path of [
    "../../.claude/settings.json",
    "agents/../../../etc/passwd",
    "..",
    "/etc/passwd",
    ".ssh/id_rsa",
    ".claude/settings.json",
    "",
    "   ",
  ]) {
    assert.equal(workspaceTarget(path), null, JSON.stringify(path));
  }
});

test("a file the templates grow later lands at the top rather than nowhere", () => {
  assert.equal(workspaceTarget("README.md"), "README.md");
});

test("a project id may only look like a folder name", () => {
  for (const id of ["a", "p1", "proj-2026", "A_b-9", "x".repeat(64)]) {
    assert.equal(isSafeProjectId(id), true, id);
  }
  for (const id of [
    "",
    ".hidden",
    "-leading",
    "_leading",
    "has/slash",
    "has\\slash",
    "has space",
    "..",
    "x".repeat(65),
    "emoji🙂",
  ]) {
    assert.equal(isSafeProjectId(id), false, JSON.stringify(id));
  }
});

test("the manifest drops its own comments and blank lines", () => {
  const text = "# written by the build\n\nCLAUDE.md\n  agents/scout.md  \n\n# end\n";
  assert.deepEqual(parseManifest(text), ["CLAUDE.md", "agents/scout.md"]);
  assert.deepEqual(parseManifest(""), []);
});

/* ------------------------------------------- the one file Paperly writes */

test("an approved file lands in the output folder under a name of its own", () => {
  assert.equal(OUTPUT_FOLDER, "out");
  assert.equal(safeOutputName("related-work.md"), "related-work.md");
  assert.equal(safeOutputName("Draft 1.md"), "Draft 1.md");
  // No extension: a draft is text, and a name with no extension opens nowhere.
  assert.equal(safeOutputName("draft"), "draft.md");
  assert.equal(safeOutputName("results.csv"), "results.csv");
});

test("a file name cannot climb, hide or point anywhere but the output folder", () => {
  // The name comes from a model, so it is rebuilt from known-good characters
  // rather than checked against a list of attacks.
  assert.equal(safeOutputName("../../CLAUDE.md"), "CLAUDE.md");
  assert.equal(safeOutputName("/etc/passwd"), "passwd.md");
  assert.equal(safeOutputName("a/b/c.md"), "c.md");
  assert.equal(safeOutputName(".ssh/authorized_keys"), "authorized_keys.md");
  assert.equal(safeOutputName(".hidden"), "hidden.md");
  assert.equal(safeOutputName(""), null);
  assert.equal(safeOutputName("..."), null);
  assert.equal(safeOutputName("   "), null);
  assert.ok(!safeOutputName("x".repeat(200)).includes("x".repeat(100)), "and it is not unbounded");
});

test("what an approved write_file card writes is decided here, not by the model", () => {
  assert.deepEqual(approvedFilePlan({ name: "related-work.md", contents: "# Related work" }), {
    parts: ["out", "related-work.md"],
    contents: "# Related work",
  });
  // `path` is accepted as well as `name`, because a model writes both.
  assert.deepEqual(approvedFilePlan({ path: "draft", text: "x" }), {
    parts: ["out", "draft.md"],
    contents: "x",
  });
  // And it can only ever land in the output folder.
  assert.deepEqual(approvedFilePlan({ name: "../../CLAUDE.md", contents: "x" }).parts, ["out", "CLAUDE.md"]);
  assert.deepEqual(approvedFilePlan({ name: "/etc/passwd", contents: "x" }).parts, ["out", "passwd.md"]);
});

test("a write_file card with nothing to write says so instead of writing", () => {
  assert.match(approvedFilePlan({ contents: "x" }).error, /no `name`/);
  assert.match(approvedFilePlan({ name: "...", contents: "x" }).error, /cannot use/);
  assert.match(approvedFilePlan({ name: "a.md" }).error, /no `contents`/);
  assert.match(approvedFilePlan({ name: "a.md", contents: "" }).error, /no `contents`/);
});
