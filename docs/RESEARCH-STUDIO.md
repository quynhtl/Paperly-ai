# Paperly Research Studio

A second agent surface: a **Coordinator** running in the user's own `claude`,
delegating to research subagents, with a research state of its own and a window
of its own. It is **not** Paperly Agent — that stays the single-turn reader chat
in the Conversation view (`docs/AGENT-MODE-NOTES.md`), and none of its logic is
touched here.

## What it is

Eight flows, each one run of `claude -p "/<command>"` in a workspace Paperly
materializes:

| Flow | Command | What it does |
| --- | --- | --- |
| Start a project | `/new-project` | Reads a few papers in the library, maps the corpus, asks the user to approve the scope |
| Daily digest | `/daily-digest` | Scores what appeared since the last run against the project's question |
| Weekly citations | `/weekly-citations` | Who cited the core papers, and what they said |
| Conference sweep | `/conference-sweep <venue>` | One venue's accepted papers, clustered and scored |
| Related work | `/related-work <section>` | A section whose every claim carries a verified quote |
| Gaps and ideas | `/ideate` | Gaps, then ideas, then four critics over three rounds, ranked by Elo |
| Experiment | `/experiment <idea>` | Plans and runs a small experiment in an isolated git worktree |
| Draft | `/draft` | A draft built only from verified claims |

## Where the code is

| | |
| --- | --- |
| `src/modules/research/types.ts` | Every shape the surface shares. Pure: no runtime imports, so tests load it under Node |
| `src/modules/research/researchService.ts` | The state: projects, the running flow, its stages, the approvals waiting on the user, the budget |
| `src/modules/research/researchRunner.ts` | Runs `claude` in **project mode**. A second runner on purpose — see "Why a second runner" |
| `src/modules/research/workspace.ts` | Copies `addon/research-workspace/` out to `<profile>/paperly-research/<projectId>/` |
| `src/modules/research/coordinatorStream.ts` | The CLI's stream-json, including its subagent lines, turned into stages |
| `src/modules/research/mcp/` | The two new MCP servers: research state, scholar search |
| `src/modules/researchWindow.ts` | Opens and closes the window; the one menu entry |
| `src/ui/research/` | The window's React: root, flow runner, approval card, project picker, digest |
| `addon/content/researchStudio.xhtml` | The window itself |
| `addon/research-workspace/` | `CLAUDE.md`, `agents/`, `commands/`, `skills/` — shipped in the `.xpi`, copied out at run time |
| `test/research/` | `node:test` tests for the store, the throttle, the JSON-RPC and the stream |

Additive edits to files that already existed: `src/hooks.ts` (init, menu,
unload, shutdown), `addon/prefs.js` and `typings/prefs.d.ts`
(`agent.research.*`), `addon/content/styles.css` (a new `.paperly-research`
section), `addon/content/researchStudio.xhtml`. Nothing in
`src/modules/agent/**`, `src/ui/agent/**`, `WebAIWorkspace.tsx`, `Sidebar.tsx`,
`webAIColumn.ts`, `floatingBot.ts` or `readerIntegration.ts` changed — the
pure functions reused from there (`findCliPath`, `getCliStatus`,
`childEnvironment`, `runCapture`, `createClaudeMapper`, `createLineSplitter`,
the markdown renderer) are imported, not edited.

## Why a second runner

`src/modules/agent/runner.ts` runs the CLI in a **boxed** configuration on
purpose: `--setting-sources project` pointed at an *empty* folder, one MCP
server, `--tools WebSearch`, `--permission-mode dontAsk`. The research
Coordinator needs the opposite of each: a workspace with `.claude/agents` and
`.claude/commands` in it, three MCP servers, the subagent tool, and a real
approval gate instead of silent refusal. Those cannot both be one runner, so
there are two.

| | Paperly Agent | Research Studio |
| --- | --- | --- |
| Workdir | `<profile>/paperly-agent/work`, empty | `<profile>/paperly-research/<projectId>/`, with `CLAUDE.md` and `.claude/` |
| `--setting-sources` | `project` (loads nothing) | `project` (loads the materialized workspace) |
| `--tools` | `WebSearch` | `WebSearch Task` |
| MCP | `paperly` | `paperly`, `research-state`, `scholar-search` |
| `--permission-mode` | `dontAsk` | `default`, with an explicit gate |
| Slash commands | handled by Paperly, never sent | **the way a flow is started** |
| Session | per paper | per project |

## The spike, and what it measured

Measured on **claude 2.1.321**, macOS, a subscription account, in a throwaway
workspace, with exactly the research runner's flags
(`-p --input-format stream-json --output-format stream-json --verbose
--tools "WebSearch Task" --strict-mcp-config --allowedTools "WebSearch,Task,TodoWrite"
--permission-mode default --setting-sources project`):

1. **`--setting-sources project` does load the workspace.** The `init` line
   listed `pinger` (ours, from `.claude/agents/pinger.md`) among its agents and
   `spikecheck` (ours, from `.claude/commands/spikecheck.md`) among its slash
   commands, and the Coordinator read the secret word out of our `CLAUDE.md`.
   **So the planned architecture holds and the fallback (one `claude -p` per
   agent, orchestrated from `researchService.ts`) is not needed.**
2. **Subagents work, and the wire name is `Agent`, not `Task`.** `--tools` and
   `--allowedTools` take `Task`; the `tool_use` block in the stream is named
   `Agent`. Anything checking tool names has to accept both.
3. **A subagent inherits the parent's tool restriction.** Delegating to the
   built-in `general-purpose` agent — whose own definition allows every tool —
   and asking it to run a shell command got back "there is no Bash tool in this
   session; the only tools available are Agent and WebSearch". So `--tools` is
   the boundary for the whole tree, not just the Coordinator, and
   `experiment-runner`'s Bash (phase 5) has to be granted at the top level, not
   only in its agent file.
4. **The user's own agents and commands still appear.** The `init` line also
   listed the built-in agents (`Explore`, `general-purpose`, `Plan`, …) and the
   user's plugin commands. `--setting-sources project` keeps their *settings and
   hooks* out, not their agent and command definitions. Finding (3) is what
   makes that harmless: none of them can reach a tool the command line did not
   grant. The `init` check therefore guards the **tool list and the MCP server
   list**, not the agent list.
5. **Subagent lines in the stream.** A delegation produces
   `system/task_started` (`task_id`, `tool_use_id`, `description`,
   `subagent_type`, `spawn_depth`, `prompt`), `system/task_updated`
   (`patch.status`, `patch.end_time`), and `system/task_notification`
   (`status`, `summary`, `usage.total_tokens`, `usage.tool_uses`,
   `usage.duration_ms`). The subagent's own turns arrive as `assistant`/`user`
   lines carrying `parent_tool_use_id`, `agent_id`, `subagent_type` and
   `task_description`. That is what `coordinatorStream.ts` reads.

## Safety

Same philosophy as Paperly Agent, with a real gate instead of silent refusal:

- **Tiered tools.** Reading (`paperly`, `scholar_search`, `research_state`
  getters) and writing the research state are free — the state is Paperly's own
  file and nothing in it reaches the user's library. Everything that reaches
  outside it — adding a paper to the library, saving a note, running an
  experiment, writing a file, submitting — **blocks** on
  `mcp__research_state__request_approval` until the user clicks Allow in the
  window, exactly as `add_note` already does in the chat.
- **No `dontAsk`.** `--permission-mode default` plus the explicit gate, because
  this surface has write actions and subagents.
- **The `init` check.** The turn stops if the session came up with a tool, or an
  MCP server, that Paperly did not give it. Finding (4) above is why the agent
  list is not checked.
- **The token.** `agent.research.token` is a random 256-bit value of its own,
  compared in constant time, on endpoints that reuse `endpoint.ts`'s
  protections (an `Origin` is refused, Zotero's server already drops browser
  requests and checks `Host`). The `--mcp-config` file holding it is written
  `0600` and removed after the turn; no token is ever written into the
  workspace.
- **Source terms.** arXiv is throttled to one request every 3 seconds on one
  connection, and only metadata and a link back are kept — no PDF is stored or
  served again. Semantic Scholar wants a key of the user's own
  (`agent.research.s2ApiKey`). Hugging Face Daily Papers is a secondary signal:
  a failure there is ignored rather than allowed to break a digest.

## Assumptions taken while building this

Decided without asking, as the task asked; each is cheap to change.

1. **The research DB is its own SQLite file, opened with
   `new Zotero.DBConnection(<absolute path>)`** at
   `<profile>/paperly-research/state.sqlite`. An absolute path makes it an
   "external" DB in Zotero's terms: no backup, no schema check, and no reach
   into `zotero.sqlite`. This keeps ADR-0005 intact — the client's
   `userdata.sql` is untouched — while giving the research state its own schema
   rather than a dozen more plugin tables inside the library database.
2. **UI strings are English and Chinese**, like every other Paperly surface.
   The plan said "vi/en", but the plugin has exactly one locale switch
   (`isChineseLocale`) and no Vietnamese bundle to switch to; adding one is a
   separate change across the whole plugin.
3. **No `sqlite-vec`.** Embeddings go in a plain `embeddings(ref_type, ref_id,
   vec BLOB)` table with cosine similarity in JS. The corpus a project holds is
   hundreds of keynotes, not millions, and loading a native extension into
   Gecko is a risk with no payoff at this size.
4. **One studio window per application**, not per main window. A flow belongs
   to a project, not to a library window, and two windows driving the same
   project would fight over the same session.
5. **`agent.research.token` is separate from `agent.token`.** The two surfaces
   hand their token to child processes with different tool lists; one leaking
   must not open the other.
6. **The menu entry is plain text, not Fluent.** `View > Paperly Research
   Studio`, the way `webAIColumn.ts` and `floatingBot.ts` label theirs.
7. **`scripts/scaffold-build.mjs` needed no change.** `zotero-plugin.config.ts`
   already copies `addon/**/*.*` into the bundle, so `addon/research-workspace/`
   ships as it is; the KaTeX step in that script exists only because KaTeX is
   copied out of `node_modules` first. Verified: `researchStudio.xhtml` appears
   in `.scaffold/build/addon/content/`.

## How to test it by hand

```bash
npm run build
./scripts/dev-reload.sh --launch     # isolated dev profile, never the real one
```

In the app:

1. `View > Paperly Research Studio` opens the window. It reports Claude Code's
   version and sign-in.
2. The Paperly AI column, the Conversation view and the item-list column are
   unchanged — the studio adds one menu entry and nothing else.
3. Closing the window, then closing the library window, leaves no child process
   and no menu entry behind.

## TODO

- Phase 5 (experiments, writing) and phase 6 (scheduler) are not built. The
  shapes they need are already in `types.ts` (`ExperimentRecord`,
  `ApprovalKind.run_experiment`, `ApprovalStatus.queued`).
- Windows: `claude.cmd` cannot be started through `Subprocess` directly, the
  same limit Paperly Agent has. macOS and Linux first.
