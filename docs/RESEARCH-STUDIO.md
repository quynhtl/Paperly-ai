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
| `src/modules/research/digest.ts` | Which rows the window draws: a flow's newest run, and the whole corpus. Pure |
| `src/modules/research/coverage.ts` | How far back a watching flow would look, and whether to say so. Pure |
| `src/modules/research/libraryPlan.ts` | What a kept paper becomes in the library: identity, type, fields, creators, tags, note. Pure |
| `src/modules/research/titleLookup.ts` | Is this the same paper? Title normalising, the match rule, the author rule, the search answers. Pure |
| `src/modules/research/library.ts` | The half that needs Zotero: the collection, the duplicate lookup, the save, the file |
| `src/ui/research/` | The window's React: root, flow runner, approval card, project picker, digest, All papers |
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

## What the end-to-end harness found

The spike answered "does the architecture work". A second harness, built after
the code existed, answered "does *this* code work" by running the real tool
layer and the real flags outside the app: the two MCP hosts behind a throwaway
HTTP server with the real token check, a real workspace materialized from
`addon/research-workspace/`, the real `claude` binary with
`researchArguments()`, the real stream mappers, and an auto-answered approval
gate standing in for the window. The research state was an in-memory
`ResearchStateStore`. It found two defects that no unit test could have:

1. **The MCP config key is the tool name.** Keys spelled `research-state` and
   `scholar-search` made Claude Code expose `mcp__research-state__get_project`,
   which matches neither the `mcp__research_state__*` pattern in
   `--allowedTools` nor the tool names in any agent file. The `init` check did
   its job and aborted the flow as unsafe, with 43 tools it had not been given
   — i.e. the feature would simply never have run in the app. The keys are now
   `research_state` and `scholar_search`, exported from `researchFlags.ts`, and
   a test asserts every key matches `/^[a-z][a-z0-9_]*$/`.
2. **One flow is several turns, so token totals must be summed.** Each
   backgrounded subagent that finishes wakes the session for another turn, so a
   flow emits several `init` and `result` lines (`result_index` 0, 1, 2 …, with
   `origin.kind: "task-notification"` on the later ones). `applyEvent` was
   overwriting `run.tokens` on each `done`, so a flow that used
   37699 + 19676 + 20114 in / 237 + 10 + 10 out reported 20114 / 10 — the last
   turn only. `mergeRunTotals()` now sums the token counts and takes the
   **maximum** cost, because `total_cost_usd` is already cumulative.

What it verified, with exit code 0 each time:

- **`/new-project`** — project created, librarian plus two readers in parallel,
  keynotes written, watch profile set, the scope gate blocked for 1501 ms and
  then allowed, the decision recorded, `set_last_run` called.
- **`/daily-digest`** — one scout stage, 13 tool calls through the real arXiv
  throttle, three scored candidates written (0.18 / 0.15 / 0.11, each with a
  reason), `set_last_run` with the window summary, no gate needed. The
  Coordinator's report named the thin result and the probable cause (the seeded
  core paper ID returns unrelated recommendations, and Semantic Scholar refused
  a lookup with HTTP 429 for want of a key) rather than presenting three weak
  rows as a find.
- **`/related-work retrieval-augmented reading`** — two `reader`s in parallel
  filled the missing keynotes, one `synthesizer` wrote a ~280-word section and
  proposed eight claims, two `citation-verifier` batches in parallel verified
  all eight against the pages, the section was stored under `record_decision`,
  and no gate was asked for because nothing was saved outside the state.
  248763 in / 3885 out / $0.53 over five subagent stages.
- **`/ideate`** — one `gap-analyst` filed four gaps (0.70 down to 0.45), one
  `ideator` wrote five ideas each naming its gap, one `critic` ran the council
  over the top two (43 tool calls, forum posts and Elo updates per round), the
  `choose_idea` gate blocked until answered, the champion went into
  `record_decision` and that idea's status became `chosen`. 314339 in /
  4910 out / $1.23 -- the council is the expensive flow, as the plan said.

Phase 5 added two more flows to the same harness, with the gate wired to the
real `shellPolicy.ts` and the real `approve_tool`:

- **`/experiment`** — the planner stored a plan, the cost card was allowed, the
  run directory opened, `write_run_file` put a 6887-byte `quote_verify.py` in
  it, and four commands ran, each through its own card. The script produced real
  numbers with a confidence interval, and the Coordinator's report named the
  weakness of its own design out loud: the effect appeared only on the subset
  the synthetic data had been built to favour, and did nothing on the subset
  that mattered. About 50k tokens over two subagent stages. **Four runs were
  needed to get there**, and each failure was a real defect — they are in
  "Four other things phase 5 needed" and "Paperly writes, the shell runs"
  above, plus the fabricated id below.
- **`/draft`** — four `writer`s in parallel, one `figure` alongside them, then
  one `citation-verifier` over what the writers added: 18 claims, four
  `draft_section` decisions, one `figure_spec`, and on re-check it **flagged
  four of its own** rather than keeping them. No gate, correctly: nothing was
  asked to be saved, so nothing left the state.
- **`/draft` with "save it as related-work.md"** — one `write_file` card, which
  Paperly carried out itself: 1918 bytes into `<workspace>/out/related-work.md`,
  every sentence carrying a claim id. The flow also cut its own two linking
  sentences because `citation-verifier` would not pass them, declined to specify
  a figure from single values, and listed the real holes (no claim had a source
  paper, six seeded quotes were truncated). The one prompt rule it did not
  follow was reporting *where* the file went, so `draft.md` now asks for the
  path in as many words.

The worst thing the harness caught in phase 5 was not a crash:

3. **The Coordinator named an experiment id that did not exist.** Its report
   said the plan was stored as `exp_4jgxq` and "now logged as done", while the
   ordered list of state calls held four `record_decision`s, one `set_last_run`,
   and no `put_plan` or `log_experiment` at all. The data layer was never at
   risk -- `logExperiment` throws for an unknown id, so the fabrication could
   not have been written -- but the *report* was confidently wrong, and the
   report is what the user reads. Three changes: `experiment-planner` now owns
   `put_plan` and must report the id it returns, `/experiment` reads the
   experiment back out of the state before it writes a word about it, and the
   Coordinator's `CLAUDE.md` says every id it names has to have come back from a
   tool call.

## Safety

Same philosophy as Paperly Agent, with a real gate instead of silent refusal:

- **Tiered tools.** Reading (`paperly`, `scholar_search`, `research_state`
  getters) and writing the research state are free — the state is Paperly's own
  file and nothing in it reaches the user's library. Everything that reaches
  outside it — adding a paper to the library, saving a note, running an
  experiment, writing a file, submitting — **blocks** on
  `mcp__research_state__request_approval` until the user clicks Allow in the
  window, exactly as `add_note` already does in the chat.
- **The shell is tiered twice.** A `Bash` tool exists as of phase 5, for
  `experiment-runner` alone. It blocks on a plan being approved first, and then
  on every individual command. "Giving one agent a shell" below is the whole
  argument, including what it does *not* hold.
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

## Giving one agent a shell (phase 5)

Phase 5 lets `/experiment` actually run the experiment it used to only
describe. That means a `Bash` tool, which is the largest widening this surface
has had, so what follows is what was measured rather than what was assumed.

### What the CLI does on its own, and why that was not enough

Measured against `claude` 2.1.321, with `Bash` in `--tools` and deliberately
absent from `--allowedTools`:

1. **No host handshake, no questions.** Feeding stream-json on stdin does not
   make Paperly a permission host. The CLI never emits a `control_request`; it
   decides for itself.
2. **It auto-accepts what it reads as safe.** `echo paperly-probe` ran with no
   prompt at all: `permission_decision: {"decision":"accept","source":"config",
   "reason_type":"subcommandResults"}`.
3. **It auto-denies the rest.** `python3 -c "print(1)" > /tmp/out.txt` came
   back `{"decision":"reject","source":"config"}` with
   `subtype: "permission_denied"` on the stream.
4. **It confines Bash to the working directories by itself.** The refusal in
   (3) names the reason: "The path is outside the working directories for this
   session". That is a real boundary Paperly gets for free, because the CLI's
   working directory is the project's workspace.

So the default is safe and useless: nothing an experiment needs would ever run,
and the user would never be asked. It would look like a model refusing to work.

### What the gate is

`--permission-prompt-tool mcp__research_state__approve_tool`. The CLI then asks
Paperly before any call not covered by `--allowedTools`, over the MCP server
Paperly already runs inside Zotero:

```
tools/call approve_tool {tool_name: "Bash", input: {command, description}, tool_use_id}
  -> one text block holding {"behavior":"allow","updatedInput":{…}}
                         or {"behavior":"deny","message":"…"}
```

Measured, and the two findings that decided the design:

- **It is consulted for a subagent's call too**, not only the Coordinator's. A
  `Task` delegation to an agent with `tools: Bash` produced an `approve_tool`
  call carrying that agent's command. One gate covers the whole tree.
- **An agent file's `tools:` list really narrows.** An agent whose list omits
  Bash answered `NO-BASH-TOOL` and listed what it did have. So `--tools` is the
  ceiling and the agent file is the floor: only `experiment-runner` lists Bash,
  and the other eleven agents are exactly where they were.

### What holds it

Four things, in the order they apply:

1. **No shell until a plan is approved.** The flow gets a run directory only
   when a `run_experiment` card for a real plan comes back `allowed`, and the
   answer carries `run_directory`. Before that every command is denied *without
   asking*: there is nothing for the user to weigh yet. `gatesCommand` on the
   approval request is what keeps a per-command card from being mistaken for a
   plan card and approving its own shell.
2. **One card per command.** Bash is out of `--allowedTools` on purpose, so the
   CLI asks every time. The card shows the command as it will run, and the run
   directory. An approved plan does not approve its commands.
3. **`shellPolicy.ts`.** A denylist that keeps the obvious off the user's
   screen: anything outside the run directory, `..`, `~`, `$HOME`; `$(…)`,
   backticks, `eval`, piping into a shell; the network; package managers; `git`;
   containers; backgrounding; anything that changes the machine or kills a
   process; the user's profile, library, credentials, and Paperly's own
   `CLAUDE.md` and `.claude/`. Also every nested shell and re-dispatcher — `sh
   -c`, `env`, `xargs`, `find -exec`, `make` — because `bash -c "curl …"` reads
   as `bash` to a program check and would otherwise walk past the list above.
   Two details that only came out of running it: the run directory is
   subtracted from the command before the scan, because it lives inside
   `paperly-research`, which is itself on the list; and one leading
   `cd <run directory> &&` is allowed, because the CLI's working directory is
   the workspace and without that the runner dropped the `cd` rather than the
   chaining — writing its files next to the Coordinator's own instructions.
4. **The CLI's own confinement**, finding (4) above.

### What does not hold it, said plainly

- **This is a denylist, and the click is the boundary.** A reviewed `python3
  train.py` is still a program: it can read anything this user can read. No
  pattern decides what a program does. `shellPolicy.test.mjs` ends with a block
  that asserts exactly this, so nobody later reads an "ask" verdict as a claim
  that a command is safe.
- **The Coordinator keeps a shell.** `--tools` is the session's list and the
  main agent cannot be narrowed by an agent file. Its `CLAUDE.md` forbids
  running commands, and (1), (2) and (3) still apply to it — but there is no
  mechanism that distinguishes its commands from the runner's. The gate is told
  a `tool_use_id`, not an agent, and a backgrounded subagent's inner tool calls
  do not reach the parent's stream, so attribution is not available to be
  checked. This is a real limit, not an oversight.
- **No network and no installs means some experiments cannot run.** That is the
  trade: a missing library is a blocker the user is told about, not something a
  flow fixes behind them.

### The template git never had

Worth keeping, because the class of bug repeats. `.gitignore` carried a bare
`CLAUDE.md` rule, from ADR-0009, so Claude Code's own notes could never be
committed by accident. A bare rule matches at every depth, and it also matched
`addon/research-workspace/CLAUDE.md` — which is not a file for Claude working on
Paperly but a **shipped asset**: the Coordinator's instructions, copied out of
the .xpi into the user's workspace at run time.

So Research Studio was built, tested and shipped for a while from a file that
existed on one machine. A fresh clone, and CI, would have produced an .xpi with
25 templates instead of 26 and a Coordinator with no rules at all about gates,
budgets or delegation — and **nothing would have failed loudly**, because
`MANIFEST.txt` is generated from whatever is on disk. The same shape as the
`MANIFEST`/`VERSION` extension bug in assumption 7: a build that succeeds while
shipping less than it should.

`.gitignore` now has an exception for that one path and nothing else; the root
`CLAUDE.md` is still refused. Verified by building from `git archive HEAD` in a
clean directory: 26 templates, `CLAUDE.md` in the .xpi. And a test compares
every file under `addon/research-workspace/` against `git ls-files`, because the
working tree holds the file either way — which is exactly why this went
unnoticed. Verified by breaking it.

### Paperly writes, the shell runs

The gap that only showed up on the third run: **the runner could not create a
file.** It has no file tools, a command is one line, so a heredoc (`cat >
quote_verify.py <<'EOF'`) is refused and a long `python3 -c "…"` is both
unreadable on a card and capped. It reached for the heredoc, was refused
correctly, and had nowhere left to go — an experiment that cannot be written
cannot be run.

The fix was not to loosen the shell. `mcp__research_state__write_run_file` takes
a name and the whole file and Paperly writes it into the run directory, so the
shape of every experiment is: **write the script with a tool, run it with one
command.** Two things follow:

- **Writing needs no approval.** A file in an empty throwaway directory does
  nothing until a command runs it, and that command is a card. Same reasoning as
  the research state, which is free to write because nothing in it reaches the
  user.
- **The shell never needs permission to write anything**, which is why the path
  rules in `shellPolicy.ts` can stay as blunt as they are.

`safeRunFileName` invents no extension, unlike `safeOutputName`: an extension
decides how a file runs, and guessing `.md` for `train.py` would be worse than
refusing. And `contents` is the one string argument the tools file does not trim
(`requiredBody`) — a script's indentation and its final newline are part of it.

### Four other things phase 5 needed

- **One experiment plan is read whole.** `get_experiments` shortens `config` and
  `metric` to 300 characters each so a long project stays readable, and the
  runner stopped on the first real run to say the plan was cut off — correctly,
  and the stage was wasted. It now takes `experiment_id` and returns that one
  experiment under a 12 000-character limit: a plan is a contract, not a
  summary, and shortening it does not cost a detail, it costs the run its
  design.
- **The planner is told what the machine can do.** On the first run it planned a
  4.7 GB download, which the runner could only report as a blocker: the planner
  knew nothing of the runner's refusals. `experiment-planner.md` now says no
  network, no installs, nothing outside the run directory, and that **a
  synthetic run that falsifies the mechanism today beats a real one that needs a
  download.** The next run planned "synthetic, stdlib Python, <1 min".
- **The workspace is laid down fresh at every flow start**
  (`materializeWorkspace(projectId, { force: true })`). A flow can now write
  inside its own workspace, so a command that edited `CLAUDE.md` or an agent
  file would otherwise steer every later flow — and the version stamp would say
  the copy was fine. Two dozen small writes against a flow that costs dollars.
- **`write_file` is carried out by Paperly, not by an agent.** No agent in this
  tree has a file tool, and the shell cannot leave the run directory, so the
  gate's `write_file` kind would have had no effect. The service now writes
  `payload.contents` to `<workspace>/out/<name>` after the click and answers
  with `written_to`; `safeOutputName` rebuilds the name from known-good
  characters rather than checking it against a list of attacks. The bytes that
  land are the bytes on the card.

### React's onChange does not fire for a textarea in this window

Create stayed dimmed in front of a form with a name and a question typed into
it, and nothing said why. The cause is not the form: in the studio window --
a XUL window showing an XHTML document -- React's `onChange` fires for an
`<input>` and never for a `<textarea>`.

Measured, by logging both handlers and typing "hello" into the question:

```
raw onInput question="h"
raw onInput question="he"
raw onInput question="hel"
raw onInput question="hell"
raw onInput question="hello"
```

Five `onInput` events with the right value, and not one `onChange`. The name
field, an `<input>`, got both. So `question` stayed `""` in state while the
text sat in the DOM, `ready` was false, and Create was disabled under text the
user could see. A controlled field only snaps back when something re-renders,
which is why the text stayed put and the form looked fine.

Every text field in the studio now listens for `onInput`, which is React's
passthrough for the native event and fires for both kinds. `<select>` keeps
`onChange`: it has no input event.

Worth saying plainly: this was in the first thing anyone does in this window,
and it survived every check so far. The window was opened, the endpoints were
called, the tools were listed, a flow was run from a project created through
the MCP tools -- and no test and no check ever typed into the form.

### Four things the second real digest found

The first run of a flow proves the flow runs. The second one, against a project
that already had history, is what showed these.

**Nothing was short of tokens.** The run used 45k of 400k and said so. Every
truncation came from `RESULT_LIMIT = 4000`, a per-answer character cap in both
tool files, which has nothing to do with the token budget. Worth writing down
because the first reading of "16 of 100 returned" is that the model ran out of
room, and raising the budget would have changed nothing.

**`set_last_run` did not move the timestamp anything reads.** There were two
records of when a flow last ran: `project.lastRun[flow]`, which `set_last_run`
wrote, and the watch profile's `lastDaily` / `lastWeekly`, which only
`update_watch_profile` wrote, and which `get_watch_profile` prints and a
watching flow uses to pick its `since` window. Every flow file ends by telling
the coordinator to call `set_last_run`; it did, twice, and the dev project's
`watch_profile` row still had `last_daily` NULL. `set_last_run` now stamps the
profile too, through the pure `watchStampFor`, and only for the flows that
watch -- and only when a profile exists, so a `/draft` run does not conjure an
empty one.

**The dedup read was the one being cut.** `get_candidates` exists so a scout can
see what it has already judged; its own description says a paper listed there
"should not be judged again". Each row cost about 400 characters -- four scores,
a label, a 160-character title and a 240-character reason -- so `RESULT_LIMIT`
fitted ten rows. The scout read ten of twenty-nine and reported, correctly, that
it could not tell whether its thirteen new papers were repeats. An incomplete
answer here is invisible: nothing fails, the digest just repeats itself. The
short form is now the default (`id score — title`, about 90 characters) under
its own `DEDUP_LIMIT` of 16000, which is ~4k tokens out of a flow's 400k and
holds a few hundred papers; `detail: "full"` still gives the old rows, still
capped.

**A seed paper could not be handed to Semantic Scholar at all.** The watch
profile holds seed and core papers as ids of this state, because that is what
every other state tool takes. The scout passed them to `s2_recommend` and got
"Semantic Scholar does not know that id", with nothing to try next: no tool
turned one form into the other. `get_watch_profile` now prints both, through the
pure `scholarIdFor`. On the dev project the honest answer turned out to be that
there is no other form -- all four seeds came from the user's library and carry
a Zotero item key and nothing else:

```
Seed papers: bf4c7f94a85d0848 (library, no id the scholar tools take), …
```

which at least fails where it can be read, instead of in a 429 three stages
later. Giving library papers a DOI or arXiv id is a separate piece of work.

### The noise gate had nothing to gate with

`/daily-digest` stage 3 told the coordinator to read the rows back, apply the
noise gate and "cut the list to `digestPapers` rows". Stage 4 told it to "fix
the reason or drop the row". Neither was possible: `write_candidates` was the
only tool that touched a candidate, so a scoring run could only ever grow. Two
real runs ended by reporting it -- "there's no tool to remove a row", "it is
off-topic (0.06) and I cannot edit or delete it" -- and a flow file that asks
for what the tool list forbids teaches a model to improvise, which is the one
thing this design cannot afford.

`drop_candidate` and `fix_candidate` close it. Both work only on the newest
scoring run: a candidate is one paper's score in one run, the gate judges the
run that just happened, and rewriting an older run would make the history lie
about what was thought then. `fix_candidate` cannot change which paper a row is
about -- for that, drop it and write it again -- so there is no path from here
to quietly re-pointing a score at a different paper.

Neither goes through the approval gate, for the same reason nothing else in the
state does: it is Paperly's own file, and nothing in it reaches the user's
library.

Still open: a paper's identity. `upsert_paper` keys on (source, source_id), so a
row written with the wrong `source_id` is a wrong paper, not a wrong field, and
dropping the candidate leaves the paper behind. A scout hit this on a real run
and could only report it.

### OpenReview stopped answering, and the error blamed the venue id

A conference sweep failed twice, and both times the scout went looking at the
venue id, because that is what the message told it to do:

> OpenReview answered HTTP 403 for venue "ICLR.cc/2027/Conference". Check the
> venue id (it looks like ICLR.cc/2026/Conference) and try again.

The id was fine. Measured from this machine on 2026-12-06:

```
GET api2.openreview.net/notes?content.venueid=ICLR.cc/2026/Conference  403
GET  api.openreview.net/notes?content.venueid=ICLR.cc/2026/Conference  403
GET api2.openreview.net/groups?id=ICLR.cc/2026/Conference              200
```

```json
{"name":"ChallengeRequiredError","message":"Challenge verification required",
 "status":403,"details":{"challengeUrl":"https://openreview.net/challenge?redirect=…"}}
```

OpenReview has put a human challenge in front of anonymous reads of `/notes`, on
both API versions, for every venue. The rate-limit headers came back with 175 of
180 requests left, so it is not throttling either. Nothing in Paperly broke, and
nothing in Paperly can fix it: the only legitimate way back in is an
OpenReview account's own token, which would need the user's credentials and a
decision that has not been made.

What was wrong was the message. One sentence of advice was being given for every
failure, including the ones it could not possibly explain, and a model that is
told to check something will check it. `openreviewFailure` now answers each
status with what it actually means, and the advice to check the id survives only
on 404 -- the one status where a wrong id is what happened. The challenge case
says plainly that the id is not the problem, and tells the scout not to retry
and not to substitute another venue, because both are what a helpful model does
next.

### arXiv refused three times in a row, and was asked three times

A digest collected `429, 429, HTTP 0` from three arXiv calls and came back
without a single new preprint. Paperly has always honoured arXiv's published
rate -- one request every three seconds -- but the interval is a floor, not a
promise: arXiv answers for its own reasons, and when it refuses, three seconds
later is not slower in any way it would notice.

Worse, the message said what to do, and what it said was wrong:

> arXiv answered HTTP 0. It rejects malformed queries and throttles callers;
> wait a few seconds and try one simpler query.

That sentence was returned for every status. A throttled model did exactly what
it was told: simplified the query and asked again, immediately, twice. The query
was never the problem.

Two changes. The throttle can now be **penalized**, so a refusal reaches the
next request rather than the model's good intentions: `Retry-After` when arXiv
sends one, otherwise 15 s doubling to a 5-minute cap, and the count resets on
the first real answer. And `arxivFailure` answers each status with what it
means -- 400 really is a bad query, 429 and 0 are the rate -- and tells the
model plainly that Paperly is already holding the next call back, so it need not
wait and must not simplify.

The penalty is read *after* the interval wait inside `run`, so a penalty handed
out while a call was queued still applies to that call.

### arXiv was also being called over plain http

Not the cause of anything measured, found while checking why a run reported
`arXiv answered HTTP 0` twice. arXiv answers plain http with a 301 to the same
URL over TLS:

```
HTTP/1.1 301 Moved Permanently
Location: https://export.arxiv.org/api/query?…
```

so every query was paying for a redirect, and a cross-scheme redirect is one
more thing that can go wrong between Paperly and an answer inside Gecko. It is
`https` now.

Why that run got HTTP 0 was unclear at the time. A later run answered it: the
same flow got two 429s before the 0, so arXiv was refusing, and HTTP 0 -- a
connection dropped without an answer -- is one of the ways it does that. That is
why 0 and 429 now take the same back-off.

### A paper recorded as the wrong paper

`upsertPaper` keys on `(project_id, source, source_id)`, which is what lets a
scout score the same paper across five digests without making five rows. It also
means a `source_id` typed wrong is not a wrong *field*: it is a different paper.
Writing it again with the right id makes a second row and leaves the first in
the corpus, and `drop_candidate` only removes the score, not the paper. A real
run hit this -- a row carrying `DOI:10.1109/ACCESS` whose link was
`10.70003/160792642026112706005` -- and could only report it.

`fix_paper` is the way back. It changes any field of a paper already in the
corpus, identity included, and when the corrected identity is already another
paper in the project it refuses and names that paper rather than merging:
candidates, keynotes, claims and evidence all point at a paper id, and merging
them is not a correction.

### The venue was in the database and never on screen

The line under a title was built as `label || venue`. A candidate's label is
almost always `preprint`, so the venue almost never appeared -- a digest could
not tell the user that a paper was at ICLR. Both are shown now, because they
answer different questions: the venue is where it was published, the label is
what happened to it there. A label that already names the venue
(`accepted@ICLR 2027` beside `ICLR 2027`) is not printed twice.

### And a date, not just a year

`papers` had `year` and nothing finer, so "2026" was all a digest could say
about a paper in a field where a fortnight matters. Papers now carry
`published`: `2026-11-29`, `2026-11` or `2026`, whichever the source gave, and
the digest reads it back as "29 November 2026".

Every source already knew: arXiv sends a full timestamp, OpenReview milliseconds
in `pdate`, Hugging Face a day, Semantic Scholar a `publicationDate` that had
simply never been asked for in the `fields` list. They disagree about shape, so
`normalizePublished` keeps a year, a month or a day and drops anything else --
an unparseable date is worse in a column than an empty one. `year` is derived
from it when a model passes only one of the two.

The search tools print the date in the line a model reads, between the authors
and the id, because a model can only pass on what it was shown.

**Schema change, on a database that already exists.** `RESEARCH_SCHEMA` is a
list of `CREATE TABLE IF NOT EXISTS`, which does nothing to a table that is
already there, so the column is declared twice: once in the table, once as
`RESEARCH_MIGRATIONS`, run after it. SQLite has no `ADD COLUMN IF NOT EXISTS`,
so that statement fails on every open after the first, and `alreadyApplied`
is what tells that one harmless failure (`duplicate column name`) from a real
one. Checked on the dev profile against 80 papers and 76 candidates: the column
appeared, every row survived, and a second start came up clean.

### Three flows showing each other's answers

Daily digest, Weekly citations and Conference sweep look for different things --
what appeared since yesterday, who cited the project's core papers and what they
said about them, what one venue accepted this season. They write different
things too: the weekly flow opens a claim for every contradiction, the sweep
groups the venue into themes and names the ones the library does not cover.

They were all drawing one list. `buildDigest` took `runAt === max(runAt)` across
the whole project, and `candidates` had no column saying which flow had written
a row, so whichever flow ran last owned all three tabs. Two of them were always
showing a third one's answer, and nothing on screen said so. The user found it
by reading the same papers under three headings.

Rows now carry `flow`, and each tab shows the newest run of its own flow.

Two things are deliberate:

**Paperly fills `flow`, not the model.** `write_candidates` has no `flow`
argument and `additionalProperties` is false; the value comes from
`flowOf(turnId)`, which asks the run Paperly itself started. A row that could
name its own flow could put itself in any tab.

**`get_candidates` is not filtered.** It is what a scout reads to find out which
papers it has already judged, and a paper judged by the weekly flow is still
judged. Only the window cares who wrote a row; dedup never should.

A row with no flow -- written before any of this -- is shown under no flow at
all. Putting it under one would be a guess, and a guess here reads exactly like
a fact. On the dev profile that is all 84 rows: every tab came up empty after
the migration, which is honest and does look abrupt. They are still in the
state, so nothing stops being deduplicated against, and the next run of each
flow fills its own tab. The **All papers** view below is where they can be read
again.

### A run that scored nothing, and a digest that went on showing yesterday

Three runs in a row reported "no papers today" while the window showed one
paper. Both were telling the truth about different things.

`drop_candidate` deletes the row. So a run that scored two papers and dropped
both as noise leaves **nothing at all** behind -- and `newestRunPerFlow`, which
had only candidates to go on, then found that the newest `daily-digest` run was
the one before it, and drew that. Measured on the dev profile: a run at 12:54
wrote two rows and dropped both; the window kept drawing the single row from
12:35, with nothing on screen to say it was twenty minutes stale. "It ran and
found nothing" and "it has not run" were the same state.

A run is now recorded when Paperly *starts* it, in `scoring_runs`
(project, flow, run_at), and updated when it ends. `newestRunPerFlow` takes
those marks as well as the rows, so an empty run is still the newest run of its
flow, and the digest pane says "Daily digest ran at 12:54 and found nothing new"
instead of redrawing an older list. When there are rows, the heading now says
which run they came from: a list of papers with no date on it reads as the
current state of things, and is quietly wrong the moment another run happens.

Three things are deliberate:

**Only a run that finished counts.** A failed or stopped run reached no answer,
and letting it blank the pane would turn one bad run into a day with no digest.
The run pane reports the failure; the digest keeps the last run that had
something to say.

**Paperly owns the run's stamp, not just its flow.** `write_candidates` no
longer takes `run_at` at all; it comes from `runOf(turnId)`, the same place the
flow does. Before this, a scout that wrote its scores in two calls wrote two
runs -- a second `Date.now()` -- and the window drew only the second batch.

**The noise gate acts on its own run.** `drop_candidate` and `fix_candidate`
used `MAX(run_at)` across the whole project. That was right when one run was the
only run anyone could mean, and wrong as soon as the window started separating
flows: a gate running in the weekly flow could reach a daily run that started
later. They now take the run from `runOf(turnId)`, and fall back to the
project's newest run only outside a flow.

### All papers: the view no run replaces

The digest is one run on purpose -- what is new since the last one -- and that
makes it useless for finding a paper a second time. Together with the flow
column, it also meant a project's whole history left the window at once.

**All papers** is the digest's opposite, in the side rail under the eight flows:
every paper the project has scored, once each, newest scoring first, with no run
and no flow filtering it, and chips for the user's own verdict (All, Kept, Not
for me, Undecided). Rows written before flows were recorded appear here with
"before Paperly recorded flows" where the flow name would be -- shown, not
guessed at.

It costs no extra query. `buildDigest` already reads every candidate to pick the
newest run out of them in memory; `latestPerPaper` is a second pass over the
same list.

### Keep, and the library it never reached

`recordDigestFeedback` wrote a row in `feedback` and stopped there.
`papers.added_to_library` had a column and `markAddedToLibrary` had no caller;
`add_to_library` was a gate kind a Coordinator could raise, and allowing it did
nothing, because no code added an item either. A kept paper lived in
`state.sqlite` and in no collection. The user asked where the papers they had
kept were, which is how this was found.

They now go in, on their own click:

```
My Library / Research Studio / <project name>
```

One parent, one collection per project, because the project is the unit the
surface is built on -- the tree mirrors the window's left rail -- and a Zotero
item belongs to as many collections as the user likes, so dragging one onto
their own shelves costs nothing. No subcollection per run: thirty digests would
be thirty folders. Provenance travels with the item instead: the tag
`Paperly: kept`, a tag for the flow that found it, and a child note, *Why
Research Studio kept this*, with the score, its three parts, the one-line reason
and the run's date. That note is the answer to "why do I have this" a month
later, which loose tags cannot hold and the Extra field does not get read.

**One card for the batch, and a button on the row.** The All papers view offers
"Add N kept papers to My Library"; the card names the collection and what will
happen, and one click files all of them. Every row also carries its own *Add to
My Library*, which files that paper and no other (see "All of them, or this
one", below). Neither is a silent write on the Keep click, which would be a
library edit nobody agreed to. Keep stays what it was: a verdict in Paperly's
own state.

**Nothing is copied and nothing is removed.** A paper already in the library is
*filed*: looked up by its Zotero key when it came from the library in the first
place, then by DOI, then by an arXiv id in `archiveID` or the URL, then by exact
title, and only then created. A paper that has to be created is looked up by its
identifier, which brings its open-access PDF with it (phase 7, below). "Not for
me" after a filing stops the recommendations and leaves the item alone.

**It is the user's click, and only the user's.** No flow, no subagent and no
tool reaches `fileKeptToLibrary`. A Coordinator's only route into the library is
the `add_to_library` card, and that card is the user's click too -- it does
nothing until they press Allow. The in-app harness refuses every selector inside
`.pr-gate`, and the confirm card is one.

The decisions about what an item looks like -- type, fields, creators, tags,
note -- are in `libraryPlan.ts`, where a test can hold them still.
`library.ts` is the part that needs the app: find or make a collection, look for
a duplicate, save. `paperIdentity` is shared with `scholarIdFor`, so the id
Semantic Scholar is asked with and the id a duplicate is found by cannot drift
apart.

### A verdict was a one-way door

Keep and "Not for me" wrote a `feedback` row and left no way back. A paper kept
in haste stayed a positive example for every later recommendation, and the card
showed only the verdict -- there was nothing to press. The user asked for an
unkeep.

**Undo returns the row to undecided.** It deletes the `feedback` row rather than
writing `kept = 0`, because *I was wrong to keep this* and *this is not for me*
are different answers and only the second should train the next digest. Flipping
an undo into a drop would teach the opposite of what the user meant. The
three-way read is `verdictFor` in `digest.ts`, next to the tests that hold the
asymmetry still.

**Undo does not touch the library.** A paper already filed stays filed, and the
button says so on hover: Paperly does not delete the user's items, and undoing a
click in this window is not a request to throw away something they now own. The
card keeps its *In your library* marker after the verdict has gone.

Verified on the dev profile by the round trip rather than by looking: 8 feedback
rows, Keep, 9, Undo, 8 and no row left for that paper, Keep again, 9.

### Keep in All papers did nothing you could see

Found while checking the undo. `recordDigestFeedback` mapped the verdict into
the `digest` list and nothing else, so a Keep pressed in the All papers view --
which draws the `corpus` list -- wrote the row to the database and left the card
still offering Keep and Not for me. The batch card kept counting from the last
time the corpus was rebuilt, which is how the window came to say *"97 papers,
8 kept"* with nine rows in `feedback`. Pressed from a digest it looked right,
because that is the one list it updated.

Both lists now go through one pure function, `applyVerdict`, and so does the
undo -- the same write with `null`. Two call sites cannot drift when there is
one writer.

Checked in the window, not by reading: filter Undecided, Keep the first row, the
heading becomes `125 papers, 10 kept` at once and the database says 10; filter
Kept, Undo the first row, `125 papers, 9 kept` and the database says 9.

### Six runs in ninety minutes, each one covering nineteen minutes

The same morning, the digest was run seven times between 11:26 and 12:54. Every
run stamps `lastDaily`, and the next run covers everything since that stamp, so
by the end each run was honestly reporting that nothing had appeared in the last
twenty minutes. arXiv announces once a day; a window shorter than a day is
usually a window with nothing in it.

Nothing about that is a bug, and nothing about it was visible. The window now
says, under the Run button of the two flows that read a window: when the flow
last ran, and -- when that is recent enough to matter -- how long this run would
cover, with chips that pick a longer one instead (2, 7 or 30 days for the
digest; 14, 30 or 90 for citations). Choosing one puts `since <date>` after the
command, which both flow files now read in place of their stamp.

The run is never blocked. A flow the user asked for is a flow they get; the
failure here was never the empty result, it was that an honest "nothing new"
looked like a broken digest.

### A seed paper Semantic Scholar could not be asked about

`get_watch_profile` prints each seed and core paper with the id the scholar
tools would take, through `scholarIdFor`. On the dev project the answer for all
four seeds was "no id the scholar tools take": they came from the user's own
library, so they are keyed by Zotero item key, and `s2_recommend` answers
"Semantic Scholar does not know that id".

Every one of them carried an arXiv link. `scholarIdFor` now reads the paper's
URL as well as its source id -- `arxiv.org/abs/…` becomes `arXiv:…`, a
`doi.org` link or a bare DOI becomes `DOI:…` -- which covers a library import
without reading the user's library at all, because the link is already in the
research state.

A link that does not name the paper still answers null. A publisher's landing
page is not an id, and the honest null is what makes a scout stop instead of
searching for a paper it cannot name.

### The coordinator reported on a window it cannot see

Its report ended: "the window still shows all 13 new rows, plus the 29 from this
morning (42 in total)". The window was showing 13. `buildDigest` filters
`candidate.runAt === newest`, and the harness measured `papers` dropping from 29
to 13 the moment the new scoring run landed.

It is the same failure the id rule in `CLAUDE.md` already guards against --
writing down something plausible that no tool returned -- in a place the rule
did not cover, because the window is not a tool. The coordinator template now
says it plainly: you cannot see the window, so do not describe it.

### Two readable layers on top of each other

The first daily digest with real results drew the run and the digest in the
same space: the stage text, the notices and the coordinator's summary painted
straight across the paper cards, both legible, neither usable.

Nothing is positioned absolutely, and the markup is a plain column. The cause
is one declaration. `.pr-main` is a scrolling flex column; `.pr-run` carried
`flex: 1 1 auto; min-height: 0`. A flex item's automatic minimum size is what
normally keeps it from being squeezed below its own content -- `min-height: 0`
turns that off. So once the digest made the column's children taller than the
pane, flex did not overflow and scroll: it *shrank* `.pr-run` to a box shorter
than its stages. Overflow on that box is visible, so the stages kept painting
at full height, over whatever the column had laid out beneath them. From the
column's point of view everything fitted, which is why the scrollbar gave no
sign.

`.pr-run` no longer asks for space, and the rule that fixes the class of bug
rather than the one case is:

```css
.paperly-research .pr-main > * { flex: 0 0 auto; min-height: auto; }
```

The column scrolls; its children do not negotiate for space. The `min-height: 0`
declarations that remain are on the scroll chain itself -- the root,
`.paperly-research`, `.pr-body`, `.pr-side`, `.pr-main` -- where they are
required, because a flex item that cannot shrink cannot scroll.

This needed a digest long enough to overflow the pane. Every check before it
ran against a short flow, where the column had room and the missing minimum
never came up.

### A notice that read as a warning and said nothing

Claude Code emits a `rate_limit_event` on nearly every turn, and almost always
with `status: "allowed"` -- which only means the request was permitted. The
studio turned every one of them into a notice under the running flow: "Claude
Code reports its rate limit is allowed." It sat where the real warnings sit, in
the same colour, in front of a user who could do nothing with it.

`rateLimitNotice` in `coordinatorStream.ts` now returns `null` for `allowed`, so
nothing is shown while nothing is limited. The statuses that do matter say which
window ran out (5-hour or weekly) and when it comes back, instead of repeating
the raw word; `rejected` says the flow cannot go on. An unrecognised status
still reaches the user rather than being swallowed.

The helper lives in the research module and not in `src/modules/agent/
streamParser.ts`, where the event is parsed: that file belongs to Paperly
Agent's safety boundary and does not change. The parsed event already carries
`status`, `resetsAt` and `limitType`, so nothing had to.

### Two ways in, after the menu item was not found

Assumption 6 below says the studio gets one plain menu entry and nothing else,
so that no part of the running layout has to move. The entry is real and it
works, and the person it was built for still could not find it twice: `View`
holds seventeen items and the three Paperly ones are at the bottom.

There is now a button in the collections toolbar as well, right after
`zotero-tb-extensions`. That toolbar is where Paperly's other app-level surface
already lives, it has room, and a studio that belongs to the application rather
than to the selected item does not belong among the item pane's buttons. The
button is appended at run time by the plugin; `paperly-client` is unchanged,
and so are the AI column, the Conversation view and the item pane (ADR-0007).

Its icon ships at `addon/content/icons/research-studio.svg`. It first shipped
invisible: `stroke="context-fill, currentColor"` is not valid, and an SVG that
paints nothing fails silently -- the button was 28x28 and present in the DOM,
with the right `list-style-image`, and simply drew empty space. `context-stroke`
alone, with `-moz-context-properties` on the rule, makes it follow the theme.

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
7. **The coordinator templates are listed at build time.** A plugin cannot
   list a directory inside its own `.xpi`, so `materializeWorkspace()` cannot
   discover the 25 template files it has to copy out.
   `scripts/scaffold-build.mjs` therefore walks `addon/research-workspace/` and
   writes a `MANIFEST.txt` of relative paths next to them (git-ignored,
   generated; the build fails if it comes out empty), and the copy reads that.
   This follows the KaTeX step already in that script, which exists for the
   same reason. The `.txt` is not decoration: the scaffold's asset glob is
   `addon/**` + `/*.*`, so a file called `MANIFEST` built without complaint and
   was simply absent from the .xpi — checked with `unzip -l`, and a test now
   asserts both names carry an extension.
8. **The workspace carries no `.mcp.json` and no `.claude/settings.json`.**
   Servers arrive through `--mcp-config` so the file holding the tokens can be
   0600 and short-lived, and hooks are never written at all.

### What the in-app check found for phase 5

Repeated on the dev profile with no other Paperly running, after the user quit
the one on the default profile. (The first attempt had hit the wrong process: a
Paperly started from this same staging build with no `-profile` already held
`127.0.0.1:23119`, and answered "No endpoint found" for the dev instance's
paths. Nothing was written to it.)

The endpoint still refuses what it refused in phases 0–4, and now carries the
phase 5 tools:

| Probe | Answer |
| --- | --- |
| no token | 401 |
| wrong token | 401 |
| right token | 200 |
| `Origin: https://evil.example` | connection closed (curl exit 000) |
| unknown path | 404 |

`research_state` lists **39** tools and `scholar_search` **7**, inside Zotero's
own server rather than the harness. `approve_tool`, `write_run_file`, `put_plan`
and `request_approval` are all registered, `get_experiments` takes
`experiment_id`, and `approve_tool` is the one tool whose schema is left open on
purpose.

The three invariants that hold the shell were then probed through the real
service, not a fake:

- `approve_tool` for `Bash` with no approved plan in the flow →
  `{"behavior":"deny","message":"No experiment has been approved in this flow,
  so there is nowhere to run anything…"}`, parseable, as the CLI needs it to be;
- `approve_tool` for a tool that is not `Bash` → `deny`;
- `write_run_file` with no run directory → `isError`, "There is no run directory
  in this flow".

### The bug that only the real app could show

Every flow died on its first step with "the coordinator's templates are missing
from this build". `workspace.ts` read them with
`Zotero.File.getContentsFromURLAsync`, which goes through `Zotero.HTTP.request`;
that parses the URL to strip credentials out of it and reads `nsIURI.username`.
A packed plugin's `rootURI` is a `jar:` URI, and `jar:` throws
NS_ERROR_FAILURE on that getter.

So nothing in the bundle could be read inside the app -- not the manifest, not
`CLAUDE.md`, not one agent file. The out-of-app harness never saw it because it
reads the same files straight off disk, and the earlier in-app checks never saw
it because they opened the window, called the endpoints and listed the tools:
none of that materializes a workspace. **No flow had ever actually run inside
Paperly** until phase 5's run.

Four readers were measured in the app rather than guessed at, which was worth
doing, because the obvious alternative is also broken:

| Reader | Result on the bundle |
| --- | --- |
| `Zotero.File.getContentsFromURLAsync` | NS_ERROR_FAILURE, `http.js:33 _parseURI` |
| `fetch` on the `jar:` URI | works |
| `XMLHttpRequest` | works |
| `fetch` on `chrome://paperly-ai/...` | NetworkError |

`readTemplate` now uses `fetch`.

The last row of that table was a bad measurement, kept here because it was
acted on: the plugin's `addonRef` is `zotero-webai`, not `paperly-ai`, so that
URL named nothing. `chrome://zotero-webai/content/...` resolves perfectly well
-- the toolbar button's icon is loaded that way. It changes nothing about the
fix, since `jar:` is what `rootURI` hands back either way, but "chrome:// does
not work here" would have been a wrong thing to leave in a doc.

### Three smaller things that run found

- **An idea was handed over cut off.** `get_ideas` caps each entry at 300
  characters to keep a long project readable, and the planner read its idea
  from that list. It was cut at "fewer distinct …", guessed how the sentence
  ended, and put the guess on the user's approval card as an assumption for
  them to check. `get_ideas` now takes `idea_id` and returns one idea whole
  under `PLAN_LIMIT`, exactly as `get_experiments` does for a plan, and the
  planner is told to use it and to stop rather than guess if what arrives still
  ends mid-sentence.
- **The run was recorded twice.** `commands/experiment.md` listed the
  `experiment_run` decision among the Coordinator's writes while
  `agents/experiment-runner.md` told the runner to write it too, so the project
  ended with two accounts of one run and no way to tell which to read. The
  runner owns it: it ran the commands. The flow file now says so.
- **An experiment's trace pointed nowhere.** The runner knows its run
  directory and still left `trace_path` empty. `log_experiment` now defaults it
  to the flow's own run directory, which is where the script and whatever the
  run wrote actually are. An explicit path still wins.

### Driving the window from inside the app

The window's contents are React in Gecko. Gecko does not expose them to macOS
accessibility, and a synthetic click from `System Events` never arrives, so the
studio cannot be driven from outside the app at all -- a screenshot taken before
and after such a click is identical byte for byte. A throwaway bootstrap plugin
in the dev profile does it instead: it reads a command file, calls `.click()` on
the same buttons a person clicks, and writes the window's state back out every
second.

It has no action that answers an approval card, and its one generic `click`
refuses any selector that resolves inside `.pr-gate`. A harness that could click
Allow would make every claim on this page unfalsifiable.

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

### What that check found, on the dev profile

Run by a throwaway bootstrap plugin that calls the menu item's own command, so
no keystroke went anywhere near the window. The menu entry sits in
`menu_viewPopup` labelled "Paperly Research Studio"; the AI column, its menu
entry, the bot's menu entry and the item tree's five columns were all still
there; the window opened at 1180×788 with its stylesheet linked, the eight
flows listed and the banner reading "Claude Code 2.1.321 ready on max"; it
closed from its own button and opened again.

Two things only the real window showed:

- **The root did not fill the window.** `.paperly-research` has `height: 100%`,
  but its mount point in `researchStudio.xhtml` had no height of its own, so
  the bottom fifth of a dark panel was a band of white. `#paperly-research-root`
  is now a flex child that fills.
- **A disabled button looked like a working one.** Run is disabled until a
  project is picked, and there was no `:disabled` rule at all.

The endpoints were then called from outside, against the running app:
`/paperly/research-state` and `/paperly/scholar-search` answer 401 without the
token and 401 with a wrong one, a path nobody registered answers 404, and with
the profile's token they list 37 and 7 tools. `create_project` followed by
`list_projects` went through the real SQLite store, which the app created at
`<profile>/paperly-research/state.sqlite`. Quitting left no `claude` process
behind.

## Phase 6: the scheduler

A timer that starts `/daily-digest` at an hour the user picked, and
`/weekly-citations` on a weekday they picked, for the project the window has
selected. Nothing else may be scheduled: the other six flows either need an
argument or cost too much to start without being asked for.

### Off until it is asked for

`agent.research.scheduleEnabled` defaults to `false`. What this feature does is
start a CLI process nobody clicked a button for, so the default is the one where
that does not happen, and a user who never switches it on gets no timer, no
unattended run, and no second database file (the store is still opened lazily --
the tick is the only thing that would open it, and it does not run).

### What an unattended run may do: nothing outside the state

`ActiveFlow` gained `unattended`, and `requestApproval` answers `queued` for
such a run **immediately** rather than putting a card in front of a window
nobody is looking at and waiting nine minutes for it to expire. So:

- `add_to_library`, `add_note`, `scope`, `budget`, `choose_idea`,
  `run_experiment`, `write_file`, `submit` -- all `queued`, all un-acted-on.
- No shell, ever. A flow gets a run directory only when a `run_experiment` card
  comes back `allowed`, and an unattended run cannot get `allowed` out of the
  gate at all.
- The cards are kept with `turnId: null` and drawn by `ApprovalQueue` the next
  time the user opens the window, which is the behaviour that branch was written
  for in phase 3 and had until now never been reachable.

Writing the research state needs no approval and is unchanged: that is Paperly's
own file, and it is the whole point of the run.

### Deciding "is it due", and the three traps in it

`src/modules/research/schedule.ts` is pure and has the whole decision. It
compares the **most recent scheduled instant** against a baseline, rather than
asking whether 24 hours have passed -- so a run by hand at lunchtime does not
drag tomorrow's digest to lunchtime, and a clock change does not drift the hour.
Every step walks the calendar with `setDate`/`setHours` instead of adding
86_400_000, so a day that crosses a daylight-saving boundary is still one day
and the run still lands at eight. `test/research/schedule.test.mjs` passes in
`UTC`, `Pacific/Kiritimati`, `Pacific/Chatham`, `America/Sao_Paulo` and
`Asia/Kathmandu`.

The baseline is the latest of three things, and each one is there for a case
that would otherwise misbehave:

| | Why it is in the baseline |
| --- | --- |
| `watch.lastDaily` / `lastWeekly` | What the flow itself recorded, through `set_last_run` |
| `scheduleSince` (pref) | Switching the schedule on at 2pm would otherwise find 8am already past and fire a digest within minutes of the user touching a checkbox. Changing the hour or the weekday resets it too: what they meant was "from now on, at three" |
| `attempt` (in memory, per project) | **The loop guard.** The stamps are written by the Coordinator calling `set_last_run`; a Coordinator that died or forgot leaves them untouched, and without this the same run would be due again at the next tick, and the one after that |

`attempt` is deliberately *not* persisted. Catching up across a restart is worth
having -- an app opened at two in the afternoon runs the digest it missed, once,
not once per day missed -- and the price is that a Coordinator which never
records itself costs one extra run per app start. That case is reported rather
than swallowed: if the stamp has not moved when an unattended run ends, the
window says so, and says the flow will not be started again until the app
restarts.

### The tick

First look two minutes after startup, every five minutes after that. A tick that
starts a flow does not return until the flow ends, and the next tick is armed
afterwards, so two unattended runs can never overlap. Five minutes of slack
against the chosen hour is the accuracy; the alternative, a timer armed for the
exact instant, breaks on sleep and on clock changes in ways this does not.

A tick does nothing at all when the schedule is off, when a flow is already
running, when there is no project, when the watch profile belongs to another
project, or when `claude` is not installed -- and in that last case it says
nothing, because the window already says it and a timer is not the place to
complain every five minutes.

## Phase 7: the paper a digest found was never read

A real `/ideate` run ended by refusing to run: *"I didn't rerun ideation.
Nothing it would work from has changed since the last run earlier today."* The
report was accurate -- four keynotes, the same ten gaps, five ideas, three of
them rated -- and the refusal was still wrong twice over. The user had pressed
Run, which is a decision; and the reason nothing had changed was a hole in the
surface, not a quiet week.

### The chain had two breaks in it, not one

`/ideate` reasons from **keynotes**. `gap-analyst` reads the `assumptions` and
`limitations` fields of every keynote and puts them side by side; `ideator`
reads keynotes for the methods actually available. A keynote exists only
because a `reader` opened a PDF in the user's library.

The flows that find papers -- `/daily-digest`, `/weekly-citations`,
`/conference-sweep` -- write `candidates`: a title, a date, a score and a
reason. Nothing more; a scout never opens a paper. So:

1. **A scored paper could not get into the library.** `request_approval` with
   `kind: "add_to_library"` drew its card and took the user's answer, and an
   `allowed` answer then did *nothing at all*: `researchService` acted only on
   `run_experiment` and `write_file`, and no tool in the tree can create an
   item (`mcp__paperly__*` searches, reads and annotates; there is no
   `add_item`). `markAddedToLibrary` existed in the store and had no caller.
   Allowing the card was a click into the void.
2. **A paper in the library could not be read on purpose.** Only
   `/new-project` (three to six seed papers) and `/related-work` (holes in one
   section) delegate to `reader`. Neither is a way to say "read these four".

So a project read four papers on the day it was created and never read another
one. Every digest after that scored titles against a corpus that could not
grow. `/ideate` was right that nothing had changed; it was looking at a chain
with both ends disconnected.

### What Paperly does when the card is allowed

The same thing it already does for `write_file`: the work itself, so that what
lands is what the user read on the card.

`add_to_library` now carries `paper_ids` -- the ids `upsert_paper` and
`get_candidates` hand out. `addApprovedPapers` turns those ids into kept papers
and hands them to **`fileKeptPapers`, the same function the All papers button
calls**. Two ways in, one thing done: the project's collection, the two tags,
the provenance note, the duplicate check. A paper the gate added and a paper the
user clicked in are the same item on the shelf, and there is one place to fix
when filing changes.

What that one path now does per paper:

1. looks for it in the library already, by Zotero key, DOI, arXiv id and then
   exact title, and reports it as `already` rather than making a duplicate;
2. runs **Zotero's own "Add Item by Identifier"**: `Zotero.Translate.Search`
   with `{arXiv}` or `{DOI}`, lenient about translators, `saveAttachments:
   true`. That flag is the point -- the translator brings down the open-access
   file, which is how the item ends up with a *Preprint PDF* beside its
   metadata, exactly as the toolbar's own lookup does. Two minutes is the cap:
   a lookup that hangs is a flow that hangs;
3. falls back, when there is no identifier or the lookup finds nothing, to an
   item built from what the digest already knew (`libraryPlan.ts`);
4. **makes sure the item has a file, whichever of those three produced it**
   (`ensureItemFile`). See below: this is the step that was missing;
5. writes the Zotero item key into the new `papers.item_key` column and marks
   the paper added -- on both routes, because the key is the thing `reader` is
   given later;
6. answers the Coordinator with `added`, one entry per paper, each holding
   `paper_id`, `item_key`, `how`, `has_file` and `has_pdf`.

That answer is what makes the next step possible: `reader` is given an **item
key**, and until now nothing in the state could produce one.

The split between files stays where it was. `libraryPlan.ts` is everything a
test can hold still without a library: the paper's identity, the identifier to
look it up by, the PDF to fall back on, the item type, the fields, the note.
`library.ts` is the half that needs the app. `libraryAdd.ts` is only the two
ends of the gate -- which ids a card is asking for, and the sentence the
Coordinator reports.

Three identity rules are in the tests because real runs broke on them.
`DOI:10.1109` on its own is not a DOI -- a run once recorded a paper under a DOI
prefix with an unrelated number. And `arXiv:2612.01503` is an arXiv id whatever
`source` the row carries: reading only `source === "arxiv"` missed every paper
Hugging Face and Semantic Scholar handed back, which could then neither be
matched against the library nor looked up.

The third was found in the app on 2026-12-06, and it is the same prefix from the
other side. A row whose `source` **is** `arxiv` carries whichever shape the tool
that found it wrote, and `arXiv:2612.03276` is as common as `2612.03276` -- but
the `arxiv` branch only stripped a version suffix, so the prefix rode into every
use of the id at once. Measured, on one paper:

- Zotero's lookup asked `export.arxiv.org/api/query?id_list=arXiv%3A2612.03276`
  and got "Could not find a result using arXiv.org", so the item was built from
  the digest's own metadata, with no snapshot and no arXiv subject tags;
- the fallback link became `arxiv.org/pdf/arXiv:2612.03276`, which returned 200
  only because arXiv is lenient about it -- the file landed by luck;
- and `archiveID` was written into the user's library as
  `arXiv:arXiv:2612.03276`.

One unstripped prefix, three wrong answers, and the only visible symptom was an
item that looked a little thin. `paperIdentity` now strips it on both branches.
After the fix the same kind of row resolves through the translator and arrives
with *Preprint PDF*, *Snapshot*, the author's own comment note and the real
arXiv categories as tags.

**A record with no file is not a paper that can be read.** `read_pages` has
nothing to return for it. The report names those items separately, `reader` is
told to write no keynote from an abstract, and `/read` reports them as unread.
A thin keynote is worse than none: everything downstream treats a keynote as
"this paper has been read".

### Getting the file, and the hole that was in it

For a while, only *one* of the three routes above ever asked for a file. The
flag that fetched a PDF was set where the item was built from the digest's own
metadata, and nowhere else -- so a lookup that resolved the record and brought
nothing with it ended there, and Paperly tried no link and no resolver. Seen
on a real project (`Agent gaps`): an Elsevier DOI
(`10.1016/j.aei.2026.105454`) resolved, the item landed with its title,
authors and the provenance note, and it had no pages. Nothing downstream could
use it, and the report called it added.

So the question moved off the route and onto the item. `ensureItemFile(item,
paper)` runs on every route, and is the only thing in this surface that writes
onto an item the user already had (their decision, 2026-12-06):

1. **Has it a file with pages already?** `hasFullTextFile` -- a PDF or an EPUB.
   Deliberately not "has it any file": `saveAttachments: true` on a publisher's
   landing page saves a *snapshot*, and asking only "is there a file" answers
   yes and stops Paperly fetching the PDF one link away. That is the second
   half of the same bug.
2. **Every link Paperly can name**, in order, through
   `Zotero.Attachments.importFromURL`: arXiv's `/pdf/`, a `.pdf` URL,
   OpenReview's `pdf?id=`. A list rather than one link, because the first
   failing says nothing about the second -- arXiv throttles bursts.
   `pdfUrlsFor` is pure and tested; it names nothing it is not sure of, since
   an HTML page saved as a PDF is worse than no file. The call passes
   `renameIfAllowedType: true`, so the stored file is named the way *Find
   Available PDF* names it -- "Author et al. - Year - Title.pdf" -- rather than
   after the URL's last segment, which had `arxiv.org/pdf/2604.06268` landing
   on the shelf as `2604.pdf`. A paper this surface filed should be
   indistinguishable from one the user added by hand, and the decision stays
   the app's: `importFromURL` asks `isRenameAllowedForType` first, so a user
   who turned `autoRenameFiles` off keeps the downloaded name.
3. **Paperly's own "Find Available PDF"**, `Zotero.Attachments.addAvailableFile`
   -- the same code as the right-click the user would otherwise do by hand. It
   walks the item's DOI and URL, then the open-access index, and attaches only
   what really is a PDF or an EPUB (`FIND_AVAILABLE_FILE_TYPES`). This is the
   only step that reaches a paper whose publisher is not a preprint server.
   The paper's DOI is all that leaves the machine; `canFindFileForItem` is the
   app's own guard, and refuses an item with no DOI and no URL.

Two more steps were added after this, for the papers all three of these walk
past with nothing to say: a title lookup and a page snapshot. See "A paper
nothing names, read anyway" below.

One paper gets **two minutes for all of the steps together**, not two minutes
each, and every failure is logged and stepped over. The budget is the lesson
from the arXiv back-off that once hung `/read` for an hour: a few steps at two
minutes, across the handful of papers a card names, runs past the ten minutes
the CLI waits for a tool and takes the flow down with it. An item is worth
keeping without a file, and the report says which ones those are.

The gate takes a second route to the same question. A card naming a paper
already filed never reaches `fileKeptPapers` -- it is answered `already` from
the state -- so that branch calls `ensureItemFile` too. A paper filed by an
earlier run, before Paperly tried this hard, is the likeliest one to be
unreadable, and a card naming it again is a flow saying it wants to read it
now.

`has_pdf` is reported beside `has_file` because they are different answers.
"Added, 1 with the PDF attached" counts files with pages; an item holding only
a snapshot gets its own sentence, since `read_pages` hands out sections of a
saved page and a landing page is mostly the abstract.

### `/read`, the ninth flow

One command between the flows that find papers and the flows that reason about
them. It takes item keys, paper ids, or a few words of a title; given nothing,
it reads the newest digest, keeps the rows already in the library, drops what
has a keynote, and proposes the three to six highest-scoring of the rest. If
nothing in that digest is in the library, it asks for the top few with
`add_to_library` and reads them in the same run.

Then one `reader` per paper, all in one message, capped at six -- more is a
budget question for the user, not a default.

**Identity is the trap in it.** A paper is `(source, source_id)`, so a reader
given a library item key and left to itself files its keynote under
`library:<key>` while the digest's row says `arxiv:2511.01234`. Two rows, same
paper, and the keynote does not answer for the candidate. So `/read` passes the
candidate's own source and id down, and `reader.md` says why.

### Telling a second run from a repeat

`/ideate` now opens with a stage 0 that reads what the state holds and says, in
one line, which of four runs this is: everything, gaps on newly-read keynotes
only, the council on ideas nobody rated, or -- when nothing is missing -- the
ranking that exists plus the one command that would give the flow new material.
An idea sitting at exactly 1500 with no forum posts has never been argued
about; `councilIdeas` capped the last run, and rating it is worth more than a
fourth round on an idea that has been through three.

That needed a fact the state did not hold: **when a keynote was written**.
`keynotes.written_at` and a `since` on `get_keynotes` answer "has anything been
read since my last run", which is the question a second run actually has. The
column defaults to 0, so keynotes written before it existed read as "always
been there" rather than as new.

And the rule behind all of it, in `CLAUDE.md`: *running is the user's decision,
not yours*. The budget is a reason to stop part way and say where, or to ask
for more with `kind: "budget"`. It is not a reason to decline to start.

### What the in-app run found

Run on the dev profile, 2026-12-06, against the real `Agent gaps` project (145
papers, 125 scored, 4 keynotes). `/read` with no argument asked for the top
three of the newest digest; the user allowed the card.

- **The adding works.** Three items, all through the lookup path. Two arXiv
  preprints arrived with their PDF (14 and 22 pages, `read_pages` reads them);
  the third resolved to its published version in *Neurocomputing*, which has no
  open-access file, and the report said so rather than pretending. The item
  keys went back to the Coordinator in the gate's answer.
- **Identity held.** The two keynotes written afterwards attached to the
  existing `arxiv:2612.01503` and `arxiv:2612.05288` rows. No second paper row
  for either, which is the trap `/read` passes the candidate's source down to
  avoid.
- **The keynotes are usable by `/ideate`:** 1138 and 1347 characters of
  assumptions, 1457 and 2241 of limitations, pages cited. That is the material
  the surface could not produce before.
- **Migrations ran on a database that already existed.** `papers.item_key` and
  `keynotes.written_at` appeared; 145 papers, 125 candidates, 10 gaps, 6 ideas
  and the four old keynotes all survived, and the old keynotes read `0`, which
  is what makes them "always been there" rather than new.

### A rate limit that hung the flow for an hour

The first run of `/read` added the papers and then **stopped**, with no stages,
no report and nothing on screen to say why. The Coordinator's last line in its
transcript is a `mcp__paperly__find_related` call with no result.

`paperTools.ts` asks for it with `successCodes: [200]`, so Semantic Scholar's
429 **throws** -- and on a throw `Zotero.HTTP.request` retries by itself, on
its own schedule: 2.5 s, 5, 10, 20, 40, 60, 120, 240, 300, for up to an hour
(`xpcom/http.js`). The debug log shows it: `Delaying 60000 ms`, then
`Delaying 120000 ms`. Inside an MCP tool that is not a retry, it is a hang --
longer than the CLI's 600 s tool timeout and far longer than the four-minute
stall notice, and the flow is simply over.

`errorDelayMax: 0` now. A rate limit comes back as an answer, `find_related`
already reports a source that failed, and `CLAUDE.md` already tells the
Coordinator what to do with one. The tool is shared with Paperly Agent, which
had the same exposure in the reader chat.

### What this does not fix

- **Nothing goes in the user's own collections.** The item lands in
  `Research Studio / <project name>` and nowhere else; which of their own
  shelves it belongs on is a judgement Paperly does not make.
- **The translator is a network call to someone else's service.** A lookup that
  hangs is cut off after 120 s and falls through to the metadata path, which is
  thinner but local.
- **A paywalled paper arrives without a file.** Nothing here can change that;
  what it can do is say so instead of filing a keynote from the abstract.
- **Nothing reads the library's own new items.** A paper the user adds with the
  connector is visible to `/read` by title, but no flow notices it arriving.

## Phase 8: a window you can find a paper in

The All papers view landed and immediately showed the problem it had been
hiding: 125 rows, no way to look through them, and a rail where the thing that
*names* the project sat in the same column as the nine things you can do to it.
The user's words were "rất lộn xộn", and the worry underneath them was that two
projects' papers were running together.

### They were not mixed, and saying so was half the answer

Every list the window draws is one project's. `buildDigest` reads
`getCandidates(projectId)` and `getPapers(projectId)`; the library collection is
`Research Studio / <project name>`, one per project. A second project starts at
zero.

So nothing had to be separated -- but nothing on screen *said* so either. The
heading read "All papers" over the number 125, which is a count with no owner.
It now reads **All papers in `<project>`**. The cheapest fix in this section,
and the one that answered the actual question.

### The rail had two kinds of thing in one column

Top to bottom it held: the project select, the research question at full
height, every watch keyword as a chip, a full-width New project button, then
the nine flows, then All papers. On the user's window the project half came to
roughly 45% of a 232px column, and All papers -- the view this phase is about --
was below the fold.

Height was the symptom. The cause is that **which project** is the context
everything else is read in, and putting it first in a list of flows reads it as
a tenth flow. It is now the header's second row: the select, the question on
one line with the rest in its tooltip, and a disclosure holding what is true of
the project but not needed at a glance -- the watch keywords, and New project.

Two things fell out of that:

- The keyword list is **no longer capped at 8 and 4**. It was capped because it
  was in a column that could not afford it; in a disclosure it can show all of
  them, which is what a watch profile is for.
- `Start a project` (the `/new-project` flow) and `New project` (the button
  that makes the record) are no longer two near-identical labels two
  centimetres apart. One is in the rail with the flows it belongs to, the other
  is in the project disclosure.

### Nine flows, four groups

A column of nine equal buttons is a list. What a rail has to show is an order,
because the order is the one thing a new user cannot guess and the whole
surface depends on: a paper is found before it is read, and read before
anything can be thought about it.

| Group | Flows |
| --- | --- |
| Set up | `/new-project` |
| Find papers | `/daily-digest`, `/weekly-citations`, `/conference-sweep` |
| Read and think | `/read`, `/related-work`, `/ideate` |
| Produce | `/experiment`, `/draft` |

`FLOW_GROUPS` lives in `types.ts` next to `FLOW_IDS`, and a test asserts the two
hold exactly the same flows in exactly the same order. A second list is a
second place to forget a flow, and a flow missing from the groups is a flow
with no way to reach it at all.

### Searching the one view that is not a run

`corpusSearch.ts` is pure and is the whole of it: fold the text, split the query
on spaces, require **every** token.

- **AND, not OR.** Typing a second word means *narrower*. A box where
  "memory budget" returns everything about memory is a box nobody types twice
  into.
- **Substring, not whole word**, so "mem" is already narrowing while it is
  being typed.
- **Diacritics come off both sides.** "Nguyen" finds "Nguyễn" and "Nguyễn"
  finds "Nguyen"; `đ` carries no combining mark, so NFD leaves it alone and it
  is folded by hand.
- **The reason is searched, not just the metadata.** "Assumes a fixed memory
  budget" is how somebody remembers a paper whose title they never read.
- The fields are joined on `¶` rather than a space, so a token cannot match
  across the seam between a title and an author.

It narrows **with** the verdict filters rather than replacing them: Kept plus
"memory" is the question somebody actually has. The count says
`12 of 125 papers, 9 kept` while anything is narrowing, and the empty state
tells "this project has scored nothing" apart from "nothing here matches that".

### What this does not do

- **No search in the digest tabs.** A digest is one run on purpose -- it
  answers "what is new since the last one". Searching inside it would be
  searching a window that moves. All papers is the view that does not.
- **No sort.** Newest scoring first, as before. Sorting by score or by title is
  a real ask and a different one.
- **The search is not remembered** between openings of the window, or between
  projects. A query is about the question in your head right now.

### The marker that outlived the item

"In My Library" was drawn from `papers.added_to_library`, and nothing ever
asked the library whether that was still true. Take the paper out of
`Research Studio / <project>` and Research Studio went on claiming it. The
user found this with a collection they had emptied and a digest that had not
noticed.

The wrong marker is the smallest part of it. The same two columns are what
`get_candidates` reports to a Coordinator and what hands `reader` an item key,
so a stale link does not stop at the screen: a flow is told the paper is
already filed and `reader` is pointed at something the project no longer has.

**Filed means in the project's collection**, not merely somewhere in the
library. That was the user's call, made against the opposite reading: that the
marker says *In My Library*, so a paper dragged out of the collection is still
in the library and the marker is still true. The decisive argument is what
the user is doing when they drag it out -- saying this is not part of this
project any more -- and the studio has no other place to hear that. The cost
is that the two words on the chip are now shorter than what they mean.

The reconciliation is in `loadResearchState` -> `buildDigest` ->
`reconcileLibraryLinks`, over `filedItemVerdicts`:

- Every paper that claims to be filed is asked about. One with an `item_key`
  is a cache lookup; one without -- written before the column existed -- is
  looked up by identity, the same DOI / arXiv / title search filing uses to
  find a duplicate. Those rows used to be unanswerable forever, which is
  exactly the case the user hit first.
- Found, and in the collection: the key is written back (`relink`), so the
  search happens once per row and never again.
- Not found, in the Bin, or in the library but out of the collection:
  `added_to_library = 0`, `item_key = ''`.
- **A missing collection is an answer, not a failure.** No
  `Research Studio / <project>` means the project holds nothing. Renaming that
  collection in the library therefore clears the project's markers -- the
  papers stay where they are, and the next "Add N kept papers" files them into
  a collection with the old name again.
- **Nothing is corrected without an answer.** `filedItemVerdicts` returns null
  if the library cannot be addressed, and leaves a paper alone if its own
  lookup throws. An empty verdict map never reads as "the user deleted
  everything": only an explicit null per paper does.
- Clearing touches Paperly's own bookkeeping only. Nothing in the user's
  library is written by this path, ever.

**The paper becomes addable again.** This reverses an earlier decision -- that
a paper filed and then removed "was removed on purpose" and should not be
offered twice. A removal is as often a slip as a decision, and the old answer
left a paper in a state with no way out: no marker worth trusting and no way
to put it back. Adding it back still takes a click on a card that names it,
and re-files the item that already exists rather than making a second one.

**It also has to happen while the window is open.** The removing is done in
the *other* window, so a correction that only runs on open leaves a stale
marker on screen for as long as the studio stays open -- which is how the user
met this the second time. `watchLibrary` registers a Zotero notifier for
`item` and `collection-item` while the studio is up, coalesces the burst that
emptying a collection produces, and re-reads. A read alone would miss the
live case; a listener alone would miss everything that happened while Paperly
was not running. Both.

**Paperly's own writes are not the user removing anything.** A filing run
passes through states -- item saved, not yet in the collection, flag not yet
written -- and fires notifications in the middle of them. `libraryWrites`
counts the writes in flight and the reconciler stands down above zero.

What a test can hold still is in `libraryLink.ts`: which rows to ask about,
and what a verdict does to a row. `library.ts` keeps the half that needs the
app.

### All of them, or this one

"Add N kept papers to My Library" was the only way in, so filing one paper meant
filing every kept paper in the project. The user asked for a button on the row:
*not necessarily all the papers I kept*.

**The row shows exactly one of two things**, and they are the same fact seen
from two sides -- the project's collection either holds this paper or it does
not. `rowLibraryState` (`libraryRow.ts`) decides, from that one fact, in this
order:

| | |
| --- | --- |
| `filed` | the marker, *In My Library*, no button |
| `busy` | the button, disabled, saying *Adding…* |
| `offer` | the button |
| `none` | neither: the user said "not for me" about this paper |

Filed is read before busy on purpose. The service clears `filing.paperId` and
sets `added_to_library` in one reload, and a row that preferred busy would
flicker back to *Adding…* after the work had landed. A "not for me" row is the
one row with neither: a button inviting the user to file it argues with the
verdict they just gave. An *undecided* row does get the button -- pointing at
one row on purpose is a clearer signal than a verdict nobody has given yet.

**Filing an undecided paper records the Keep it implies.** Otherwise the item
would carry `Paperly: kept` and a note headed *Why Research Studio kept this*
while the state said the user had never decided, and the next scout would go on
offering it. The card says so before anything happens; `marksKept` is the test.

**The card still comes up.** Per-paper could have been one click -- the decision
is smaller than the batch -- but the write is the same size: an item, a tag, a
note, a file fetched off the network, in a collection the user may not have seen
yet. The card is where the collection path is named. It is a confirm, not an
approval gate: the user raised it themselves, in the view they are reading.

**One filing at a time.** While any filing runs, every other row's button is
disabled rather than hidden: two writes racing for the same collection is
exactly what `libraryWrites` exists to prevent, and the service would refuse the
second anyway. A disabled button that says why beats a click that does nothing.

**The button is on digest rows too**, not only in All papers, because the row
the user is reading is the row they want to act on. That is why `FilingBanner`
moved out of `CorpusView` into `DigestView.tsx` and is drawn in both: a filing
started from a digest row that fails has to be able to say so.

Which papers an explicit ask may file is `entriesToFile`: the ids named, minus
anything already in the collection (never filed twice) and anything marked "not
for me" (the button is not there, and the id alone must not get round it).

### A list of a hundred and twenty-five, in folders

All papers was one flat list of the chosen project's corpus. That was right
while it was small. At a hundred and twenty-five rows, "what came in on the
sixth" and "what is in the other project" are both questions it answers by
scrolling, and the second one it cannot answer at all: the list was one
project's, and the only way to the next was the select in the header.

**Project, then day, then the paper.** The user asked for folders and named
both levels. `corpusTree.ts` is the whole of the grouping and the order, pure,
so a test holds it still:

- **Every project, not the chosen one.** This is now the one view in the studio
  that ignores the header's select. The select says what the flows run on; this
  says what has been collected, and those are different questions. The tab's
  count is the total across projects.
- **A day, not a run.** Two flows that ran the same morning are one morning to
  the person reading. A folder per run would make three folders out of one
  day's work; the flow a row came from is still written on the row.
- **The day is local.** A run at eleven at night belongs to that night,
  whatever UTC calls it. A row with no recorded `run_at` -- those predate
  Paperly recording one -- gets its own folder at the bottom rather than a
  guessed date.
- **The date is written out in full**, never "Today": a heading that means
  something different tomorrow is not a record of when a run happened.
- Projects are ordered by their newest run, not by name: the project that ran
  this morning is the one being watched.

**Everything shut to start with**, which the user chose over opening the newest
folder. What the view shows first is then the shape of the work -- four
projects, a dozen days, with counts -- rather than the first screenful of a
list. Open folders are remembered while the window is up and forgotten when it
closes, like the search.

**A search opens what it finds.** With folders shut by default, a query that
left them shut would look like a query that found nothing, so while a search or
a verdict filter is narrowing, every folder still standing is open and the ones
with no match are gone entirely. Clearing the box shuts them again.

**A closed folder holds nothing.** `Folder.tsx` renders its children only while
it is open or moving. Four closed projects would otherwise cost five hundred
paper cards in the document to show six lines of headings -- and the first
version of this did exactly that, for one frame, because the spring ran on
first render too.

**The motion is a spring, not a transition** (`spring.ts`): stiffness 300,
damping 32, integrated in fixed slices of 1/120s so the same folder opens the
same way on a 60Hz screen and a 144Hz one, and so a frame a hidden window
hands back half a second late cannot throw it open past its own height. Closing
a folder half way through its opening carries the speed it already had into the
other direction, which a timing curve cannot do. `prefers-reduced-motion` gets
the two states and nothing between them.

**What the folders cost elsewhere.** Three things had to follow the rows into
their own projects, and all three were wrong before:

- **A verdict is written against the row's project.** Keep, Not for me and Undo
  used `currentProjectId()`. With every project on screen that writes the
  verdict into whichever project the header happens to name -- the row keeps
  its old verdict and a project the user is not looking at gains one.
  `projectOf` reads it off the row; `papers.id` is the state's primary key and
  names exactly one project.
- **Each project files into its own collection.** `fileKeptToLibrary` takes the
  project from its caller now, and the card names
  `Research Studio / <that project>`. The batch button moved inside the project
  folder for the same reason: there is no "add every kept paper" that spans
  projects, because there is no one collection it would mean.
- **The state is read for every project**, not just the chosen one, and the
  library links are reconciled per project -- otherwise a marker in a closed
  folder would be whatever it was when the paper was filed.

### The sweep that could not be run at all, and where the papers came from instead

The OpenReview wall (above) was not a passing outage. On 2026-12-07, after a
fifth failed `/conference-sweep`, the same answer came back for `ICML 2026`, and
the challenge behind it turned out to be a **Cloudflare Turnstile** widget:

```
content-security-policy: … frame-src https://challenges.cloudflare.com …
<title>Verifying your browser | OpenReview</title>
```

That is a control whose purpose is to require a person. Paperly does not try to
satisfy it from a script, and it does not reuse a token the user earned in their
browser either: both are ways around a measure the site put there on purpose,
and both break again the moment it is tightened. The sweep needed a different
source, not a cleverer request.

**What the conferences publish themselves.** Measured the same day:

| Source | Answer |
| --- | --- |
| `icml.cc/static/virtual/data/icml-2026-orals-posters.json` | 200, 16.4 MB, 6797 events |
| `iclr.cc/…/iclr-2026-orals-posters.json` | 200, 5691 events |
| `neurips.cc/…/neurips-2026-orals-posters.json` | 200, 22.7 MB, **36 s**, 9275 events |
| `eccv.ecva.net`, `iccv.thecvf.com`, `virtual.aistats.org` | 200, complete |
| `cvpr.thecvf.com/…/cvpr-2026-orals-posters.json` | 200, **200 of 5163** |
| `raw.githubusercontent.com/acl-org/acl-anthology/.../2026.acl.xml` | 200, 7.4 MB, 2650 papers, 2648 abstracts |
| `dblp.org/search/publ/api` | 202, an Anubis bot check |
| `api.semanticscholar.org/.../search/bulk?venue=ICML` | 429 without a key |
| `ojs.aaai.org/.../api/v1/issues` | 403 |
| KDD, COLM | 404 everywhere tried; COLM runs on OpenReview |

These dumps carry the one thing arXiv and Semantic Scholar cannot: the venue's
own decision. `venue_program` reads them, and `openreview_venue` stays declared,
answering 403, for the day the challenge lifts.

**The paginated API behind the dump is not open.** The dump's own `next` field
points at `/api/miniconf/events?limit=200&offset=200`, which answers
`{"detail":"Authentication credentials were not provided."}`. So the whole file
is the only way in, and three consequences follow:

- **`fetchText` learned a timeout.** NeurIPS 2026 takes 36 seconds; the old
  fixed 30 would have cut the biggest venue off mid-file, and a half-file reads
  as "not JSON". `venue_program` asks for 180 s, everything else still gets 30.
- **The parsed program is cached for six hours.** A sweep asks a venue several
  questions -- the count, then one filter per theme -- and refetching 16 MB per
  question would spend a minute of the flow on bytes it already had.
- **A venue that publishes only part of its list is refused.** CVPR gives 200 of
  5163. Scoring those 200 would be a sweep of CVPR in the report and a sweep of
  nothing in fact, so the tool names the numbers and stops. `papers.html` has
  5023 CVPR titles and no decisions, which is why it is not the fallback: the
  sweep's `quality` is the decision.

**What the three sources disagree about.** No two venues word a decision the
same way, and the event type and the decision text contradict each other often:

| Venue | `eventtype` | `decision` |
| --- | --- | --- |
| ICML 2026 | `Oral` on 169 | `Accept (spotlight)` on 742, including those orals |
| ICLR 2026 | `Oral` on 223 | `Accept (Oral)`, `Accept (Poster)` |
| NeurIPS 2026 | `Oral` on 133 | `Accept (oral)`, lowercase |
| ECCV 2026 | a third type, `Spotlight` | `Accept Poster` underneath it |
| ACL 2026 | — | none at all; the volume is all there is |

`miniconfDecision` takes the event type first -- a scheduled talk is the
stronger claim -- and reads the decision text only when the type says nothing
but "poster". ACL's labels name the volume (`long@ACL 2026`), and the scout is
told in as many words not to score a volume as if it were a talk.

**The live run found two things no fixture would have.** Against the real files:

- **NeurIPS schedules 139 papers twice**, once as a `Poster` and once as an
  `Oral`, with different ids. The first run showed the same paper at rows 1 and
  2. The parser now folds a title into one row, keeping the stronger event: the
  venue has 9105 papers, not the 9275 events it schedules.
- **An Anthology paper may carry a `<doi>` and no `<url>`**, and the id built
  from a missing url came out as `2026.acl 2026-long.27` -- with a space in it.
  The id is now built from the collection, the volume and the paper number,
  which every paper has.

**The label is the paper's, not the run's.** `papers` gained a `label` column
(`oral@ICML 2026`), written by the same `write_candidates` call that writes the
row, carried over by `upsertPaper` when a later run rescores the paper without
one, and shown by `paperMeta` when the row has none. Before this, a decision
lived only on the candidate row of the run that found it, so a paper the user
kept became a title with no sign that a venue had given it a talk. **Nothing of
this is written into the user's Zotero item** -- no tag, no Extra line. The
label stays in the research state, where the window draws it (the user's call,
2026-12-07).

### What the first sweep inside the app found

The tool was built and tested out of the app; then `/conference-sweep ICML 2026`
was run in the real window, on the dev profile, driven by the throwaway
bootstrap plugin so no keystroke went near it. It worked -- 6644 accepted
papers counted, 33 scored and written, 345,933 tokens -- and it exposed three
things the fixtures and the out-of-app harness could not.

- **The window showed no decisions at all.** Every one of the 33 rows read
  "… · 2026 · ICML 2026", and the DB underneath held `spotlight@ICML 2026` on
  three of them. `paperMeta` drops a label that repeats the venue, a rule
  written for "ICLR 2027 · accepted@ICLR 2027" -- and a sweep's label always
  repeats the venue, so the rule ate the decision with it. `labelDecision`
  now drops only the repeated half: the line ends "ICML 2026 · oral". The old
  test asserted the venue appeared once and never that the decision appeared,
  which is how a feature whose whole point is the label shipped without it.
- **The scout asked for 100 rows and got seven.** An answer is capped at 4000
  characters; an abstract and a keyword list cost more than the rest of a row
  together. So a search matching 1241 papers showed seven of them, the scout
  read the cut as a refusal, and it called the tool eight times with different
  words to see around it -- which is most of what that run's tokens bought. The
  handler now spends the budget in the widest way that fits: abstract and
  keywords on every row, or a shorter abstract on every row sized to what is
  left after the titles, or titles alone. Measured against the live program:
  8 matches get their abstracts, 10 get about 110 characters each, 1241 get 13
  titles and a note saying how many did not fit.
- **The answer's own counts were wrong.** It said "40 shown" above 13 rows,
  because the handler counted what it handed over and `listResult` cut the rest
  silently. Both now count the same way, and the handler prints only the rows
  it has room for.

The advice under a cut is part of the fix. "Ask again with a smaller limit" is
right for an arXiv query and wrong for a venue -- a smaller limit shows less of
the venue, not more -- so the venue path says to narrow `match` or to ask for
`only: "oral+spotlight"`, and `commands/conference-sweep.md` and
`agents/scout.md` say the same thing before the scout starts.

## Naming the conference: the chips, and UAI

The sweep's only input was a text box with the placeholder "ICLR 2027", and a
name it did not know was found out late and expensively: the flow started, the
coordinator spent a turn, and the answer came back as a sentence about
sweepable venues. The user's words for it were that a misspelling "rất bất
tiện" -- and the fix they asked for was to be shown the list and only have to
add the year.

**The chips come from the registry, not from a second list.** `venueChoices()`
is built out of the same `MINICONF`, `ANTHOLOGY`, `PMLR` and `NO_SOURCE` maps
that `resolveVenue` reads, so a venue added to one of them appears in the
window with no UI change, and a chip can never offer a name the sweep would
then refuse. A test asserts exactly that: every chip that is not blocked
resolves, and its label comes back as the chip's own name plus the year.

**The year stays the user's.** `venuePick.ts` holds the whole rule, because the
two halves of "ICML 2026" live in one box and either click could destroy the
other's half: clicking a conference keeps the year already typed, clicking a
year keeps the conference, and with no year yet the text ends in a space so the
caret lands where the year goes. The years offered are this one and the two
before it -- this one included even in January, when no program for it can
exist yet, because the sweep answers that question in a sentence and a picker
that hid the current year would be wrong for the other eleven months.

**The venues that cannot be swept are shown, greyed.** Listing only what works
would leave the biggest vision conference off the list with no explanation, and
"where is CVPR" is a question the window should answer without a flow being
started. Each blocked chip carries the measurement that rules it out, in the
tool's own words.

### UAI, and what a third source is allowed to be

The reason UAI had been refused -- "PMLR lists papers but no decisions" -- did
not survive being read next to the ACL branch, which is accepted on exactly
those terms. Measured 2027-01-01:

| Source | Answer |
| --- | --- |
| `proceedings.mlr.press/` (the volume index) | 200, 44 KB |
| `proceedings.mlr.press/v337/` (UAI 2026) | 200, 328 KB, **330 papers** with titles, authors and links |
| `ojs.aaai.org/index.php/AAAI/issue/archive` | 200 -- and the body is an Anubis proof-of-work wall |
| `openaccess.thecvf.com/CVPR2025` | 403 to an ordinary request, 200 only to a browser's user agent |
| `kdd2026.kdd.org`, `kdd.org/kdd2026`, `dl.acm.org` | 404, 404, 403 |

So one of the five opened and four did not. AAAI's wall and CVPR's user-agent
gate are both measures put there to require a person, and dressing a script up
as a browser is the same evasion the OpenReview decision already refused
(ADR-0010). AAAI's entry in `NO_SOURCE` was rewritten to say what it does now
rather than the 403 it gave in December -- a reason a month out of date sends
the next reader down the wrong path.

**PMLR is a third shape, thinner than the other two.** No decision: every label
is `accepted@UAI 2026`, and the scout is told in the answer that it says
nothing about quality. No abstract either -- PMLR keeps each one on its own
page, 330 pages for one volume -- so `match` words are read against the title
alone, and the answer says that too, because a word that only ever appears in
an abstract will silently find nothing here.

**It fetches twice, and that is the interesting part.** PMLR numbers volumes in
publication order: UAI is v115, v124, v161, v180, v216, v244, v286, v337 for
2019 through 2026. No arithmetic gets from a year to a number, so the index is
fetched first and the year is looked up in it. The lookup insists on
"Proceedings of <name> <year>" because the index also lists workshops held at a
venue -- "TerraBytes at ICML 2025" -- and a loose match would hand a sweep a
workshop's papers under the conference's name. Relaxing that pattern is what
the test for it checks.

**The cache key stopped being the url.** It was `source.programUrl`, which is
the venue's own file for the other two kinds and the shared volume index for
every PMLR venue and year -- so UAI 2025 would have been served UAI 2026's rows
out of the cache. It is `source.label` now, which is what identifies a venue
and an edition.

**And one line of the headline changed.** A source with a single bucket made
`countsLine` say "330 accepted papers: 330 accepted". It now drops the
breakdown when the breakdown is the total.

## What a conference is worth: CORE's rank

A venue line said where a paper appeared and what happened to it there, and
left the reader to know by heart whether that venue is one of the ones that
matter. `venueRank.ts` carries CORE's answer, and the digest line reads
`EMNLP 2026 · A* · main`.

**A table in the code, read once by hand.** CORE2023, from
`portal.core.edu.au/conf-ranks/?search=<acronym>&by=acronym&source=CORE2023`,
one query per acronym on 2027-01-01, taking column 2 as the acronym and column
4 as the rank:

| Rank | Venues |
| --- | --- |
| A* | ICML, ICLR, NeurIPS, CVPR, ECCV, ICCV, ACL, EMNLP, AAAI, KDD |
| A | AISTATS, NAACL, UAI |

**No fetch at run time, ever.** A ranking is republished every few years; asking
a portal for it while the user works would buy nothing but a slow digest and a
blank line on the day the portal is down. It goes out of date through a commit,
and `CORE_SOURCE` carries the ranking and the day it was read into the chip's
own tooltip, so a grade that has gone stale can be dated by the person reading
it rather than taken on faith.

**COLM is absent and stays absent.** It began after CORE2023 was published.
"Not ranked" is a true answer about the ranking, and a neighbouring
conference's grade is not a stand-in for it; nothing is drawn at all, not a
dash and not "unranked", because an empty slot invites somebody to fill it.
Findings falls out of the same rule without needing one of its own.

### Only a paper the conference actually took

`acceptedVenue` is the guard, and it exists because of a mistake venue folders
had to be stopped from making. An arXiv row carries a `venue` field, and for a
preprint it is often the conference the authors are *aiming* at. An A* beside
that line would dress a submission up as an acceptance -- the one thing this
line must never do. So acceptance has to be evidenced:

1. `source === "venue"`: the row came out of the conference's own program, so
   the conference itself says it is in (ADR-0010).
2. A label `<decision>@<venue>` whose venue half matches the paper's venue:
   Semantic Scholar knew the paper appeared at ICLR and the scout labelled it
   so. A label naming a *different* venue says nothing about this one.
3. Otherwise nothing.

Measured on the dev profile on 2027-01-01: of 359 papers from arXiv, Semantic
Scholar and Hugging Face, **none** names a ranked conference in either field --
arXiv rows say "arXiv", Semantic Scholar rows say
"Knowledge-Based Systems". So today this rule changes not one line. It is the
guard for the day one of those sources starts filling `venue` in hopefully, and
it was cheaper to write now than to find later.

### Where it shows, and how loudly

The rank sits between the venue and the decision -- `EMNLP 2026 · A* · main` --
because it is a fact about the venue and reads as one there; next to the
decision it would look like part of what the conference said about this paper.

On a venue chip it is smaller and quieter than the name. At the same size
"ICML A*" reads as a single string, as though the grade were part of what the
conference is called, and the chip is the thing being aimed at. The blocked
chips carry it too: CVPR, AAAI and KDD are A* venues Paperly cannot sweep, and
saying both at once is more use than saying either.

The rank is never written into the box. Clicking `EMNLP A*` still types
exactly "EMNLP", because the grade is read off the name rather than being part
of it, through the venue chips' own parser (`splitVenueText`) so that what the
picker offers and what carries a grade cannot disagree.

Nothing scores on it. `quality` still comes off the label (`qualityFromLabel`),
unchanged: folding a venue's reputation into the score is a different decision,
and one that would need measuring before it was made.

## A conference is not a day: venue folders

A sweep sees a slice of a conference, and nothing in the window said so.

`venue_program` filters on `match` words and has **no cursor**: no offset, no
page token, nothing to ask for "the next twenty". The schema is `venue`,
`match`, `only`, `limit` (100 at most, 25 by default) and `withAbstracts`, and
one MCP answer holds about twenty rows. So ICML 2026's 6644 accepted papers can
only be read a slice at a time, over several sweeps with different words, and
the same words always bring back the same slice.

Grouped by day, those sweeps scatter: the ICML run of the 7th sits in one
folder, the run of the 19th in another, and nothing anywhere adds them up. The
user asked the question that follows from that -- "does one sweep get
everything, or do I sweep again?" -- and the honest answer was yes, sweep
again, with no way to see what the last sweep had covered.

**What a venue folder is.** Inside a project, a folder per venue swept, beside
the folders per day for everything else, all ordered by whichever ran last
(`corpusTree.ts`). A venue folder gathers every sweep of that conference. Its
line says `33 papers · 2 kept` and then `of 6644 accepted · 2 sweeps`, and its
tooltip lists the `match` words already spent.

**Which rows go in one.** Only `source === "venue"` -- a row a conference's own
program produced. An arXiv row carries a `venue` field too, often the
conference it is *hoping* for, and filing those under `ICML 2026` would put
papers in a conference's folder that the conference never accepted
(`venueFolder.ts`, and the test that holds it there). The name comes from
`papers.venue`, falling back to the venue half of the label ADR-0010 put on the
paper: `oral@ICML 2026` -> `ICML 2026`.

**In the user's library too.** A kept paper from a sweep files into
`Research Studio / <project> / ICML 2026`; everything else still files at the
top of the project. `collectionNamed` already took a parent, so the third level
cost no new code -- but the membership rule did.

### The rule that had to move first

"Filed" has always meant "in the project's collection", and `inCollection`
compared one collection id. File a swept paper one level deeper and every one
of them reads as a paper the user dragged out: the *In My Library* marker
cleared, `added_to_library` reset, the studio offering to add papers it had
just added. That is not hypothetical -- it happened once here, on 16 rows at
once.

So the rule is now the project's **whole tree**: `collectionTreeIds` walks it
through an injected lookup (testable, depth-bounded, cycle-safe) and
`heldByProject` asks whether the item is anywhere in it. Leaving the tree
entirely still means what it always meant. The walk was widened and tested
before anything was filed deeper, in that order, deliberately.

### What makes the second sweep worth running

`venue_sweeps` (project, venue) holds the venue's own totals, how many sweeps
have run, and every `match` word spent on it. Counts overwrite -- a venue's
size is a fact about the conference, and the newest reading wins -- while words
accumulate, because they are a record of ground already covered. A count of 0
is read as "this sweep did not say" and leaves what is stored alone: losing
6644 because one run could not read the first line would turn "33 of 6644" into
"33", which reads as a tiny conference rather than as a missing number
(`venueSweep.ts`).

Two tools: `get_venue_sweeps`, which `/conference-sweep` reads in Stage 1 to
pick words nobody has spent, and `record_venue_sweep`, which it calls in
Stage 4. The command now also has to say in its report how much of the venue
the sweep saw, and name words still worth trying.

### The scout was scoring the same papers twice

`get_candidates` was in the scout's tool list, and the store's own comment says
it is "what a scout reads to find out which papers it has already judged" --
but `agents/scout.md`'s Order of work never told it to call it. Only dropped
papers were excluded, through `get_negative_ids`. So a second sweep re-scored
rows the first had scored, spending `digestPapers` -- the very cap that makes
the slice small -- on papers already in the corpus.

It now reads `get_candidates` as step 4 and skips what is already scored, with
one exception: a paper whose **label has changed**. A row known as `preprint`
that `venue_program` now gives as `oral@ICML 2026` is the venue's verdict
arriving, it changes `quality`, and it is the most valuable thing a sweep
finds.

### What is checked, and what is not

The grouping was run over the dev profile's real rows: 236 candidate rows, 228
papers, and the 33 `source=venue` rows from the 2026-12-07 ICML sweep gather
into one `ICML 2026` folder, placed between the day folders for the 7th and the
6th. Unit tests cover the folder decision, the grouping and its order, the
subtree rule in both directions, the sweep merge, and both tools.

Not checked: the window itself, and a kept paper actually landing in
`Research Studio / <project> / ICML 2026`. Both need a run in the app.

## A second sweep does not re-read the first one's slice

The rule above -- a paper already scored does not get a scoring slot again --
held for one run and then leaked. The ICML sweep of 2026-12-20 was measured
afterwards: `scout` **did** call `get_candidates`, and still spent **4 of 43
slots** on papers it had already scored, three of them with an unchanged label,
so the label exception did not even apply. About 7%.

That is what a rule living in a prompt is worth. And the slots are not the
expensive part: `venue_program` answers with about twenty rows out of
thousands, so a row that should not have been there cost a row that should
have, before any judgement was made at all.

**So the venue hides them** (ADR-0012). `venue_program` leaves out the rows
this project already holds for this venue, counts them, and says so.

### Why that needed a decision

`scholar_search` deliberately sees nothing of a project. The comment that says
so gave two reasons, and measuring them showed they are not the same kind of
thing:

- **The arXiv throttle must span a flow.** True, and the reason it is true is
  that the throttle hangs off the *identity* of the `ScholarDependencies`
  object in a `WeakMap`. A second argument, per request, does not touch it. One
  dependency object, one queue, one caller as far as arXiv is concerned --
  unchanged.
- **"Every tool here takes its ids explicitly, so none needs context."** A
  design principle, not a constraint. It is this that changed, for one tool.

`X-Paperly-Project` was already on every request to the scholar endpoint
(`researchFlags.ts`), and `researchEndpoints.ts` already read it into
`context.projectId`. The header was never the missing piece.

### What it knows, and how little that is

One function, one venue, read-only: `heldVenueRows(projectId, venue)` answers
`source_id -> label` and nothing else. It arrives as `ScholarProject`, kept
apart from `ScholarDependencies` precisely because the two have different
lifetimes -- the dependencies are the app's, the project is the request's.

A subagent holding only `mcp__scholar_search__*` can now infer that this project
has read some of venue X. It cannot reach the question, the scope, the scores,
the reasons, any other source, or any write. A test calls the other six tools
with the port attached and asserts none of them touches it, so the boundary
cannot drift without something going red.

### Three things that are easy to get wrong here

**Hiding before the limit, not after.** Twelve held rows and thirty new ones
with `limit: 25` must answer with 25 new rows. Filter after the cut and it
answers with 13 -- the failure this feature exists to prevent, wearing the
feature's own clothes.

**The cache holds the venue, never a project's view of it.** The parsed program
is cached for six hours under the venue's label; if the filtered rows were
cached instead, project A would be served project B's idea of what is left.
Order is: fetch, cache, filter.

**"Nothing matches" and "nothing new" are different answers.** A sweep whose
every matching row was already scored used to read as a venue with nothing on
the subject. It now says the words are spent and points at `get_venue_sweeps`.
That sentence is the one the user actually needed after the app was reset
mid-sweep and nobody could say how far it had got.

### The label exception comes free

Nothing had to be written to protect the case the whole sweep exists for. The
key is `(source="venue", source_id)` **plus the label matching**, so:

- a paper the project knows as an arXiv preprint has a different identity and
  was never a candidate for hiding;
- a row the venue has promoted since -- `poster@ICML 2026` becoming
  `oral@ICML 2026` -- carries a label that differs from the stored one, and
  comes straight through.

A row in `papers` with no candidate row of its own is hidden all the same: the
noise gate took its score away with `drop_candidate`, but the scoring slot was
spent and the paper was looked at. The dev profile holds exactly one of those
among EMNLP 2026's 33 rows, so "33 hidden" against 32 scores is right, not a
bug.

### The other two layers

`write_candidates` marks every row that this project scored in an earlier run
(`[already scored in 2 earlier runs]`) and writes it anyway: `candidates` is a
history, and a later run is allowed to think again. It is the only one of the
three layers that catches a repeat from arXiv or Semantic Scholar, where there
is no venue to do the hiding, and the only one that leaves a measurement in the
transcript for next time.

`scout.md` and `conference-sweep.md` were reworded to match, and nothing was
added to make a prompt binding. A prompt that says "you must" is still a prompt.

### How far a sweep has got, where the decision is taken

The numbers were not missing. A venue folder in All papers has read
`33 papers, 2 kept · of 3066 accepted · 1 sweep` since venue folders arrived,
with the spent words in its tooltip. They were in the wrong place: the question
they answer is "run it again, and with which words?", and that is asked at the
Run button, in another tab.

`SweepSoFar` draws them under the venue chips: the venue, how many of its
papers this project has scored against the venue's own total, how many sweeps
have run, and **every** spent word as a flat chip -- not a count with the rest
folded away, because the list is the thing being read and a word you cannot see
is a word you will spend again. A venue nobody has swept says so rather than
showing zeroes, and a sweep that never read the venue's own total says that
too, instead of reporting a conference with no papers.

`sweepProgress` (`venueSweep.ts`) is pure and counts rows the way the venue
folder does, through `venueFolderName`: only what a conference's own program
produced. The call site filters `corpus` and `venueSweeps` down to the chosen
project first -- both hold every project, because All papers is the one view
that is not about the chosen one, and two projects may each have swept ICML 2026
and hold their own slice of it.

## A paper nothing names, read anyway

A conference sweep files a row that carries a title, some authors and a page on
the venue's own site -- `icml.cc/virtual/2026/poster/61062` and nothing else.
That is not a DOI and not a PDF, so `pdfUrlsFor` is empty and
`canFindFileForItem` refuses before it starts: every step of `ensureItemFile`
above walks past the paper with nothing to say, and the item lands as metadata
with no pages. Measured on the dev library on 2026-12-10: 17 of 37 regular
items had no PDF, and five of them were that day's sweep rows.

Two steps were added to the end of `ensureItemFile` for them.

### Finding the open-access copy by title

Nearly every one of those papers has a preprint; the digest simply never
learned its id. So when `lookupIdentifier(paper)` is null -- no arXiv id and no
DOI anywhere in the row -- Paperly asks for the paper by title, and feeds what
comes back into the PDF path that already works.

**arXiv first**, with `ti:"<normalised title>"`: it is where these preprints
are, an exact title hit there is the paper itself, and the id it hands back is
the one `pdfUrlsFor` would have named all along. **Semantic Scholar second**,
through `/graph/v1/paper/search/match`, whose whole job is this one question.
Its `externalIds` is what carries the step -- checked against the live endpoint
while this was built: the record for `PlugMem: …` came back right, with
`externalIds.ArXiv` filled and `openAccessPdf` **empty**. An `openAccessPdf`
URL is used when there is one, and nothing depends on there being one.

A match that yields only a publisher's DOI yields no file. The only thing in
the app that turns a bare DOI into a PDF is `addAvailableFile`, which reads the
DOI off the item -- and writing an id this step *inferred* onto a field of the
user's item is not something this surface does. It adds attachments and nothing
else.

**`10.48550/arXiv.…` is the exception that is not one.** That is arXiv's own
DataCite prefix, so such a DOI *is* the arXiv id written another way, and
`arxivIdFromDoi` reads it where the candidate is built -- so the candidate
arrives with its `arxivId` filled and nothing downstream grows a second way of
thinking about a DOI. Nothing is guessed about where a publisher keeps its
files, which is the thing being refused. It was found by dry-running the rule
against the live APIs on the five real sweep rows: four matched with an `ArXiv`
key, and ProcMEM -- which arXiv's own title search misses entirely -- matched at
Semantic Scholar with no `ArXiv` key at all and its id sitting in
`DOI: 10.48550/arXiv.2602.01869`. Without this it would have been the one row of
five still left with no file.

**The match rule is in `titleLookup.ts`, it is strict, and the strictness is
the feature.** Attaching the wrong paper's PDF is the one failure here the user
cannot see: the item keeps its own title, authors and note, so the row still
reads correctly and only the pages are somebody else's -- and then `read_pages`
quotes it, a keynote is written from it, a claim cites it, and the lie is three
steps downstream before anybody could notice. Against that, refusing a real
match costs one item with no file, which is exactly where the paper already
was. So the rule is an identity, not a threshold:

1. **Normalised titles must be equal.** Case, accents, punctuation,
   hyphenation and spacing go; `\p{L}` rather than `a-z`, so that α and β stay
   two different things. Not a substring -- that would make "Chain-of-Thought
   Prompting" match "Chain-of-Thought Prompting Is Not Reasoning" -- and not a
   fuzzy score, because a score has a cut-off and a cut-off is a number
   somebody would have to defend against every paper ever named after another.
2. **A shared author surname**, when both sides name authors. Titles do
   collide: a reply, a workshop version, two groups with the same pun. An
   empty author list is "this source did not say", not "nobody wrote it".
3. **Nothing shorter than eight normalised characters.** A short title is an
   acronym, and acronyms are reused.

A candidate that fails any part is dropped without a word. Two false negatives
are accepted on purpose: a source that writes names in a different order
("Huang Haoyu" against "Haoyu Huang") shares no surname and is refused, and so
is a title in a script this cannot read letter by letter. Both cost a missing
file and nothing else. `test/research/titleLookup.test.mjs` runs the rule
against a recorded arXiv feed built to hold exactly the two near misses: one
entry whose title is this paper's title plus "A Reply", sharing an author, so
only the title rule can refuse it, and one entry carrying the title character
for character with none of the authors, so only the author rule can. Both are
ranked above the real paper in the feed.

**One arXiv queue, not two.** `arxivGet` was lifted out of `arxiv_query` and
exported for this, so the filing's title search goes through the same throttle
and the same refusal count as a running flow's queries. arXiv's limit is per
machine, not per feature: a filing racing a digest is the burst arXiv answers
429 to, and it does so even at 3.5 s spacing (measured again on 2026-12-10).
`researchService` hands `library.ts` its one `ScholarDependencies` object
through `setScholarDependencies`, called from `initResearch` -- a setter and not
an import, because `researchService` imports `library.ts` and the other
direction would be a cycle. Unregistered, the step is skipped like any other.

A 429 from either service is read as **"unknown"**, never as "there is no such
paper": it is logged, the throttle is told to hold off, and the paper keeps the
outcome it had. Semantic Scholar refused four of five keyless calls while this
was measured, so that is the common case, not the rare one. The whole search is
capped at 30 s out of the paper's own two-minute budget, so a back-off cannot
eat the budget the snapshot still needs.

### A snapshot, when no PDF can be had

Last of all, when the item still has no file at all and the paper has a page:
`importFromURL` with **no** `contentType`. That is a different code path from
the one `attachPdf` uses -- Paperly looks the type up, finds `text/html`, and
takes the HiddenBrowser route, a real page load with SingleFile. Zotero's
reader opens `text/html` (`attachmentReaderType`), so the result is something
the user can read inside Paperly rather than an item that only opens a browser.

What it saves is the **landing page**, never a PDF link that just failed:
`landingPageFor` turns an OpenReview `pdf?id=` back into its `forum?id=` page,
refuses a `.pdf` URL outright, and falls back to an arXiv abstract page. The
reason is measured: `openreview.net/pdf?id=…` answers **403** for every id,
including public ICLR ones, with a 12,692-byte "please check that you are
logged in" page. Saving that would file the error page under the paper's name.

The attachment is called **"Page snapshot"** and not the paper's title, so that
nobody opening it mistakes it for the paper. Its content type is `text/html`,
so `hasFullTextFile` goes on answering false for it: the report's
"Added, N with the PDF attached" count does not move, and the item gets the
sentence `summarize` already writes for this case -- that `read_pages` will
hand out sections of a saved page rather than the paper's own pages, and that
it should be checked before a keynote is written from it. `hasReadableFile`,
not `hasFullTextFile`, is what guards the step, because the identifier lookup's
`saveAttachments` often leaves a snapshot of its own and a second copy of the
same page is clutter in the user's library.

ADR-0010 is the boundary around all of this: no scripted challenge solving, no
borrowing the user's browser cookies, no stored OpenReview credentials. A site
that wants a login gets a failed snapshot, logged and stepped over, and the
user signs in themselves in a window of the app.

## TODO

Phases 0–7 are built. What is left:

- **`/ideate`'s stage 0 has not been run in the app.** `/read` and the
  library-adding path have (see above); the rerun logic is unit-tested only,
  and a real run of the council is the expensive one to check.
- **The scheduler has never fired on a timer in a release build.** It was
  exercised on the dev profile; the five-minute tick means a real day of use is
  the first honest test.
- **Keep/Drop → `negative_ids`.** `recordDigestFeedback` and `get_negative_ids`
  are implemented and unit-tested, and the scout reads them, but the loop has
  not been closed through the window: nobody has yet dropped a paper in the
  digest and seen the next day's scout skip it.
- **Venue folders have not been seen in the window.** The grouping was checked
  against the dev profile's real rows, and the filing path into
  `Research Studio / <project> / <venue>` is unit-tested but has never been run
  against Zotero. Opening All papers and approving one `add_to_library` card is
  the check still owed.
- **Windows.** `claude.cmd` cannot be started through `Subprocess` directly,
  the same limit Paperly Agent has. macOS and Linux first.
- **Never released.** The feature is on `feat/research-studio`, not merged, not
  pushed, and not in a marketplace release. The bundled xpi in
  `../paperly-client` is untouched.
