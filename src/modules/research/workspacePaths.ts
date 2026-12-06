// Where each of the Coordinator's template files goes, and what a project id
// is allowed to look like.
//
// Split out of workspace.ts because this is the part worth testing and
// workspace.ts needs Zotero globals: no runtime imports here, so the test
// loads this file straight into Node.

/** The bundle folder the templates live in, under the add-on's root URI. */
export const TEMPLATE_FOLDER = "research-workspace";
/**
 * Written by scripts/scaffold-build.mjs: one relative path per line.
 *
 * Both names end in `.txt` because the scaffold's asset glob only matches a
 * file whose name holds a dot: a file with no extension never reaches the
 * .xpi, and a manifest that is missing at run time means no workspace at all.
 */
export const MANIFEST = "MANIFEST.txt";
export const VERSION_FILE = "VERSION.txt";
/** The copy's stamp, compared with the template's VERSION.txt. */
export const STAMP = ".paperly-workspace-version";

/**
 * A project id becomes a folder name, so it may only look like one: no
 * separators, no leading dot, nothing that could climb out of the research
 * folder.
 */
export function isSafeProjectId(projectId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(projectId);
}

/**
 * Where a template file goes in the copy, or null for one that is not copied.
 *
 * The templates keep `agents/`, `commands/` and `skills/` at the top of
 * `addon/research-workspace/`, so they are easy to find in the repository; the
 * CLI wants them under `.claude/`.
 */
export function workspaceTarget(templatePath: string): string | null {
  const raw = templatePath.trim();
  // Absolute, drive-lettered or backslashed: not a relative template path, so
  // not something to write anywhere.
  if (!raw || raw.startsWith("/") || raw.includes("\\") || raw.includes(":")) {
    return null;
  }
  const path = raw.replace(/^\.\//, "");
  if (!path || path.startsWith(".") || path.split("/").includes("..")) {
    return null;
  }
  if (path === MANIFEST || path === VERSION_FILE) {
    return null;
  }
  if (path === "CLAUDE.md") {
    return path;
  }
  if (/^(agents|commands|skills)\//.test(path)) {
    return `.claude/${path}`;
  }
  // Anything else is not part of the contract with the CLI; leaving it at the
  // top of the workspace is the least surprising thing to do.
  return path;
}

/** Where a flow's approved files are written, under the project's workspace. */
export const OUTPUT_FOLDER = "out";

/**
 * A file name a Coordinator asked for, turned into one that can only land in
 * the output folder: no directories, no dots to climb with, nothing hidden.
 * Returns null when nothing usable is left, because writing to a name Paperly
 * invented is worse than not writing.
 *
 * The name comes from a model, so it is rebuilt rather than checked: a filter
 * that only rejects has to be right about every attack, and one that only
 * keeps known-good characters has to be right about the alphabet.
 */
export function safeOutputName(name: string): string | null {
  const base = (name || "").split(/[\\/]/).pop() ?? "";
  const kept = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._ -]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+/, "")
    .trim()
    .slice(0, 80);
  if (!kept || kept === "." || kept.includes("..")) {
    return null;
  }
  return /\.[A-Za-z0-9]{1,8}$/.test(kept) ? kept : `${kept}.md`;
}

/**
 * What an approved `write_file` card actually writes, decided from a payload a
 * model wrote. Either a relative path under the output folder and the bytes to
 * put there, or the sentence to hand back instead.
 *
 * Split out from the service so this part can be tested: the service is left
 * with two IOUtils calls, and every judgement about a name, a destination or a
 * missing field is here.
 */
export function approvedFilePlan(
  payload: Record<string, unknown>,
): { parts: string[]; contents: string } | { error: string } {
  const asked = typeof payload.name === "string" ? payload.name : typeof payload.path === "string" ? payload.path : "";
  const contents =
    typeof payload.contents === "string" ? payload.contents : typeof payload.text === "string" ? payload.text : "";
  const name = safeOutputName(asked);
  if (!name) {
    return {
      error: asked
        ? `Paperly cannot use "${asked}" as a file name. Ask again with a plain name and extension, such as related-work.md.`
        : "The payload carried no `name`, so Paperly did not know what to call the file.",
    };
  }
  if (!contents) {
    return { error: "The payload carried no `contents`, so there was nothing to write." };
  }
  return { parts: [OUTPUT_FOLDER, name], contents };
}

/** The manifest's own lines, cleaned: comments and blanks dropped. */
export function parseManifest(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}
