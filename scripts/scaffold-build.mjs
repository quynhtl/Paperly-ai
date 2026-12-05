import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Build, Config } from "zotero-plugin-scaffold";

// KaTeX's stylesheet and fonts, for the agent chat's math. Copied from the
// installed package on every build (addon/content/katex is git-ignored), woff2
// only: Gecko takes the first source a @font-face names, and that is woff2.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const katexDist = join(root, "node_modules", "katex", "dist");
const katexOut = join(root, "addon", "content", "katex");
rmSync(katexOut, { recursive: true, force: true });
mkdirSync(join(katexOut, "fonts"), { recursive: true });
cpSync(join(katexDist, "katex.min.css"), join(katexOut, "katex.min.css"));
for (const font of readdirSync(join(katexDist, "fonts"))) {
  if (font.endsWith(".woff2")) {
    cpSync(join(katexDist, "fonts", font), join(katexOut, "fonts", font));
  }
}

// The Coordinator's workspace templates (addon/research-workspace: CLAUDE.md,
// agents, commands, skills) ship as they are -- the scaffold already copies
// addon/**/*.* -- but nothing inside a .xpi can list a folder, so the plugin
// cannot discover them at run time. This writes the list it reads instead:
// MANIFEST.txt, one relative path per line. Git-ignored, like
// addon/content/katex. The .txt matters: the asset glob is addon/**/*.*, so a
// file without an extension would never reach the .xpi.
const workspaceRoot = join(root, "addon", "research-workspace");
if (existsSync(workspaceRoot)) {
  const walk = (folder) =>
    readdirSync(folder)
      .sort()
      .flatMap((name) => {
        const path = join(folder, name);
        if (statSync(path).isDirectory()) {
          return walk(path);
        }
        const rel = relative(workspaceRoot, path).split(sep).join("/");
        return rel === "MANIFEST.txt" || name === ".DS_Store" ? [] : [rel];
      });
  const files = walk(workspaceRoot);
  if (!files.length) {
    throw new Error("addon/research-workspace holds no files: the coordinator would start with no prompts.");
  }
  writeFileSync(
    join(workspaceRoot, "MANIFEST.txt"),
    `# Written by scripts/scaffold-build.mjs. Read at run time by\n# src/modules/research/workspace.ts, which cannot list a folder inside a .xpi.\n${files.join("\n")}\n`,
  );
  console.log(`   \u2192 Listing ${files.length} coordinator template${files.length === 1 ? "" : "s"}`);
}

const ctx = await Config.loadConfig({});
const builder = new Build(ctx);

await builder.run();
