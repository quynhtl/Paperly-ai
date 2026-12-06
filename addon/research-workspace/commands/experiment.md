---
description: Plan the smallest experiment that could falsify one idea, put its cost through the gate, run it in an isolated directory, and log what actually happened.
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

Delegate to `experiment-planner` with the project id and the idea id. It stores
the plan with `put_plan` and reports the **experiment id** that call returned,
along with the hypothesis, the falsifier, the setup, the config with its seed,
the metric, the number of runs, an honest cost estimate and a stopping rule.

If it comes back without an experiment id, stop: there is nothing for the gate
to approve and nothing for the runner to read. Say that, rather than running
from the prose in its report.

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

**This card is also what turns the shell on.** Nothing can run before it comes
back `allowed`, and its answer carries `run_directory` — the one place this
flow may work in. Read that path out of the answer; you will need it in the next
stage, and there is no other way to get it.

## Stage 4 — the run (one `experiment-runner`)

Only after `allowed`, and only once. Delegate to `experiment-runner` with:

- the project id,
- the **experiment id** the planner reported, and the instruction to read it
  with `get_experiments` **and `experiment_id`** — without the id the plan comes
  back shortened and the runner cannot run it,
- the **run directory** from stage 3's answer, verbatim.

It cannot read another agent's transcript, so these three go in its prompt. One
runner, never two in parallel: two runs in one directory overwrite each other's
artefacts.

Every command it writes is shown to the user and approved separately, so this
stage is slow by design and may stop part-way. A command the user declines is
final — do not help the runner get around it, and do not delegate a second
runner to try another route.

## Stage 5 — check what is actually in the state, then record

**First read it back.** `mcp__research_state__get_experiments` with the
`experiment_id`. Its status has to be `done` or `failed`, with the
measurements on it. If it is still `planned`, or the id is not there at all,
then **the run was not logged** — say exactly that in your report, and do not
write that it was. A report naming an experiment the state does not hold is the
worst output this flow has: the next flow reads the state, not your report.

Then `mcp__research_state__record_decision` with the plan, what was approved,
the commands as run and the measurements, and
`mcp__research_state__set_last_run` for `experiment`.

If the result falsified the idea, check that the runner wrote the dead end
(`get_dead_ends`); if it did not, write it yourself. A falsified idea whose
dead end is missing gets proposed again next month.

## Writes

Yours: the plan under `record_decision` (`kind: "experiment_plan"`), and
`set_last_run`.

`experiment-runner` writes the run itself: `log_experiment`, the
`record_decision` with `kind: "experiment_run"`, and the `put_dead_end` if the
falsifier fired. **Do not write any of those a second time.** It ran the
commands and you did not, so its record is the one with the facts in it; a
second one from you leaves the project holding two accounts of one run, and the
next flow cannot tell which to believe.

## Report

The idea and its id; the hypothesis and the falsifier; the cost estimate and
whether it was approved; what the runner found on the machine; the commands as
actually run; the measurements with their seed; whether the falsifier fired;
and every command that was declined or refused, with what the user would have
to supply. If nothing ran, say so in the first line — do not let an approved
plan read as a finished experiment.
