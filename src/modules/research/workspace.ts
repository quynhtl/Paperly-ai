// Getting the Coordinator's workspace onto the disk.
//
// `claude --setting-sources project` reads CLAUDE.md and .claude/ from a real
// folder on the file system. The templates ship inside the .xpi, where there
// is no such folder, so on the first run of a project they are copied out to
//
//   <profile>/paperly-research/<projectId>/
//     CLAUDE.md
//     .claude/agents/*.md
//     .claude/commands/*.md
//     .claude/skills/*/SKILL.md
//
// and reused afterwards. The copy is stamped with the template's VERSION, so a
// plugin update refreshes it and nothing else does.
//
// What is deliberately *not* written here is `.mcp.json`: the MCP config holds
// the endpoint token, and a file in a long-lived folder is the wrong place for
// a secret. The runner writes a 0600 config per turn and removes it after
// (researchRunner.ts), the way the reader chat already does.
//
// No `.claude/settings.json` either: settings bring hooks, and a hook is
// arbitrary code running with the CLI's own privileges. The workspace ships
// prompts and nothing executable.

import { config } from "../../../package.json";
import { errorMessage } from "../agent/util";
import {
  MANIFEST,
  STAMP,
  TEMPLATE_FOLDER,
  VERSION_FILE,
  isSafeProjectId,
  parseManifest,
  workspaceTarget,
} from "./workspacePaths";

export { isSafeProjectId, workspaceTarget } from "./workspacePaths";

/** <profile>/paperly-research/...: the research state, and one folder per project. */
export function researchDirectory(...parts: string[]): string {
  return PathUtils.join(PathUtils.profileDir, "paperly-research", ...parts);
}

let rootUriPromise: Promise<string> | null = null;

function templateRoot(): Promise<string> {
  if (!rootUriPromise) {
    rootUriPromise = Zotero.Plugins.getRootURI(config.addonID).then((uri) =>
      uri.endsWith("/") ? uri : `${uri}/`,
    );
  }
  return rootUriPromise;
}

/**
 * One file out of the plugin's own bundle.
 *
 * Not `Zotero.File.getContentsFromURLAsync`, which was used here first: it goes
 * through `Zotero.HTTP.request`, and that parses the URL to strip credentials
 * from it, reading `nsIURI.username`. A packed plugin's `rootURI` is a `jar:`
 * URI, and `jar:` throws NS_ERROR_FAILURE on that getter -- so every template
 * read failed inside the real app, while the out-of-app harness, which reads
 * the same files straight off disk, passed. Measured in the app: `fetch` and
 * `XMLHttpRequest` both read a `jar:` URI, and a `chrome://` URL for this
 * plugin does not resolve from here at all.
 */
async function readTemplate(path: string): Promise<string> {
  const root = await templateRoot();
  const url = `${root}${TEMPLATE_FOLDER}/${path}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} returned ${response.status}`);
  }
  return response.text();
}

/** The template's own version, from the bundle. "0" when it has none. */
export async function templateVersion(): Promise<string> {
  try {
    return (await readTemplate(VERSION_FILE)).trim() || "0";
  } catch {
    return "0";
  }
}

async function readManifest(): Promise<string[]> {
  return parseManifest(await readTemplate(MANIFEST));
}

async function stampOf(root: string): Promise<string | null> {
  try {
    return (await IOUtils.readUTF8(PathUtils.join(root, STAMP))).trim();
  } catch {
    return null;
  }
}

export interface MaterializedWorkspace {
  /** The folder to run the CLI in. */
  path: string;
  version: string;
  /** How many template files were written; 0 when the copy was already current. */
  written: number;
}

/**
 * Makes sure the project's workspace is on the disk and current, and answers
 * where it is. Cheap on every run but the first: one small file read.
 *
 * `force` writes every template again even when the stamp matches. The service
 * uses it at the start of each flow, because phase 5 lets a flow run commands
 * inside this folder: a command that rewrote CLAUDE.md or an agent file would
 * otherwise steer every later flow, and the stamp would say the copy was fine.
 * It is two dozen small writes against a flow that costs dollars.
 */
export async function materializeWorkspace(
  projectId: string,
  options: { force?: boolean } = {},
): Promise<MaterializedWorkspace> {
  if (!isSafeProjectId(projectId)) {
    throw new Error(`Paperly Research Studio: ${projectId} is not a usable project id.`);
  }
  const root = researchDirectory(projectId);
  const version = await templateVersion();
  if (!options.force && (await stampOf(root)) === version) {
    return { path: root, version, written: 0 };
  }

  let manifest: string[];
  try {
    manifest = await readManifest();
  } catch (error) {
    throw new Error(
      `Paperly Research Studio: the coordinator's templates are missing from this build (${errorMessage(error)}).`,
    );
  }
  if (!manifest.length) {
    throw new Error("Paperly Research Studio: the coordinator's template list is empty.");
  }

  await IOUtils.makeDirectory(root, { createAncestors: true, ignoreExisting: true });
  let written = 0;
  for (const entry of manifest) {
    const target = workspaceTarget(entry);
    if (!target) {
      continue;
    }
    const path = PathUtils.join(root, ...target.split("/"));
    const parent = PathUtils.parent(path);
    if (parent) {
      await IOUtils.makeDirectory(parent, { createAncestors: true, ignoreExisting: true });
    }
    await IOUtils.writeUTF8(path, await readTemplate(entry), { tmpPath: `${path}.tmp` });
    written += 1;
  }
  if (!written) {
    throw new Error("Paperly Research Studio: no coordinator template could be copied out.");
  }
  // Last, so an interrupted copy is refreshed rather than trusted.
  await IOUtils.writeUTF8(PathUtils.join(root, STAMP), version);
  Zotero.debug(`Paperly Research Studio: workspace ${projectId} at version ${version} (${written} files)`);
  return { path: root, version, written };
}

/** Removes a project's workspace. The research state keeps the project itself. */
export async function removeWorkspace(projectId: string): Promise<void> {
  if (!isSafeProjectId(projectId)) {
    return;
  }
  await IOUtils.remove(researchDirectory(projectId), { recursive: true, ignoreAbsent: true });
}
