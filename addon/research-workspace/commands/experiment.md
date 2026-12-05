---
description: Plan the smallest experiment that could falsify one idea, put its cost through the gate, and report the exact commands that would run it.
argument-hint: <idea>, an idea id or a few words of its text
---

The idea to test is `$ARGUMENTS`.

**If it is empty**, read `mcp__research_state__get_ranking` and
`get_ideas`: if exactly one idea has status `chosen`, test that and say so;
otherwise list the top ideas with their ids and ratings, ask which, and stop.
Never pick an idea for the user — choosing is a gated decision
(`choose_idea` in `/ideate`), and this flow spends their machine's time.

Resolve a few words of text to exactly one idea id. If two match, list both and
stop.

## Stage 1 — is this idea allowed?

1. `mcp__research_state__get_project` — the question and `budget`.
2. `mcp__research_state__get_ideas` — the idea's full text and its status. A
   `dead` idea is not experimented on; say which dead end killed it
   (`get_dead_ends`) and stop.
3. If the idea's status is not `chosen`, request
   `mcp__research_state__request_approval` with `kind: "choose_idea"` first.
   `denied` or `queued` ends the flow.

## Stage 2 — the plan (one `experiment-planner`)

Delegate to `experiment-planner` with the project id and the idea id. It returns
the hypothesis, the falsifier, the setup, the config with its seed, the metric,
the number of runs, an honest cost estimate and a stopping rule, and stores it
with `record_decision`, `kind: "experiment_plan"`.

If it reports that the idea has no falsifier, stop: report that the idea is not
testable as written, and what would make it testable.

## Stage 3 — the cost gate

`mcp__research_state__request_approval` with `kind: "run_experiment"`. The
`detail` must carry the hypothesis, the falsifier, **the full cost estimate**
(wall-clock, memory, GPU, anything downloaded or paid for), the stopping rule,
and the commands as planned. This card is the user agreeing to spend their own
machine's time — understating the cost here is the worst failure this flow has.

`denied` is final: record it and stop. `queued` means this run is unattended:
leave the plan in the state, say the gate is waiting, and **do not proceed**.

## Stage 4 — the dry run (one `experiment-runner`)

Only after `allowed`. Delegate to `experiment-runner` with the project id and
the plan — it cannot read another agent's transcript, so pass the plan itself.

**In this configuration nothing is executed.** The session was started without a
Bash tool, and the tool list bounds every agent in the tree, so
`experiment-runner` reports the exact commands and the blockers, and stops. Say
that plainly in your report rather than letting the user think a run happened.

## Stage 5 — record

`mcp__research_state__record_decision` with what was approved and what was
reported, then `mcp__research_state__set_last_run` for `experiment`.

## Writes

The plan and the dry run under `record_decision`, the approval under
`record_decision`, `set_last_run`. No experiment record is written, because no
experiment ran.

## Report

The idea and its id; the hypothesis and the falsifier; the cost estimate and
whether it was approved; **"Not run: this session has no Bash tool"**; the
commands verbatim; the blockers with what the user must supply; and what would
make the run possible.
