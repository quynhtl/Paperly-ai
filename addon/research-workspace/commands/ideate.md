---
description: Find the open gaps, turn them into testable ideas, put the best few through the four-role debate council, and present a ranked shortlist with its objections for the user to choose from.
---

The most expensive flow in the studio. Read `budget` before you start and say
out loud what you will spend it on.

## Stage 0 — what the state already holds

A second run of this flow is normal, and it is **not** a repeat. Read, in this
order:

- `mcp__research_state__get_gaps` — the gaps already filed, with confidences.
- `mcp__research_state__get_ideas` — the ideas, with their status.
- `mcp__research_state__get_ranking` — which of them the council has rated. An
  idea at exactly 1500 with no forum posts has **never been through the
  council**: `councilIdeas` capped the last run, and those ideas are the work
  this run exists to do.
- `mcp__research_state__get_dead_ends` and `get_keynotes`.

Then decide what this run is, and say it in one line before delegating:

| What the state shows | What this run does |
| --- | --- |
| No gaps, no ideas | The whole flow, stages 2 to 5. |
| Keynotes written since the last `ideate` in `lastRun` | Stage 2 on **those keynotes**, then the stages below for whatever they produce. |
| Ideas with no rating, nothing newly read | **Skip to stage 4** and run the council on them. Say which, and that gaps and ideation were not repeated because nothing new has been read. |
| Everything rated, nothing newly read | No new gaps, no new ideas, no second council. Go to stage 5 and present the ranking that exists, so the user can choose from it. Add one line: `/read` is what gives this flow new material, and name the two or three highest-scoring unread papers from `get_candidates`. |

What you may never do is end the run with nothing because the inputs look
unchanged. See "Running is the user's decision" in `CLAUDE.md`.

## Stage 1 — the budget plan

`mcp__research_state__get_project`: `budget.councilIdeas` is how many ideas the
council may be run for, and `budget.tokensPerFlowK` is the ceiling for the whole
flow. The council is four roles over three rounds **per idea** — three to four
times a normal flow each. State the plan in one line ("gaps, then ideas, then
the council on the top 3 of `councilIdeas`") before delegating anything.

## Stage 2 — gaps (one `gap-analyst`)

Delegate to `gap-analyst` with the project id, and with the keynote ids written
since the last run when stage 0 found some: a second pass over keynotes it has
already mined costs a subagent and files the same gaps.

It reads the keynotes' assumptions and limitations, tries to close each
candidate gap against the literature, and files what survives with `put_gaps`.

If it files nothing, say so and go on to stage 0's fallback rather than
stopping dead: there is nothing **new** to ideate from, the ranking that exists
is still worth presenting, and the corpus needs reading — `/read` on the
highest-scoring papers from the last digest, or `/related-work` on the thinnest
section.

## Stage 3 — ideas (one `ideator`)

Delegate to `ideator` with the project id and the gap ids, highest confidence
first. It runs `.claude/skills/novelty-check/SKILL.md` on each candidate and
writes the survivors with `put_idea`, status `proposed`.

Read them back with `mcp__research_state__get_ideas`. If an idea has no
falsifier, send it back once; an idea that cannot be shown wrong does not go to
the council.

## Stage 4 — the council (one `critic`)

Pick the top `councilIdeas` ideas — by how directly they attack a
high-confidence gap, not by how interesting they sound. **An idea the council
has never rated comes first**: a rating of exactly 1500 with no forum posts is
an idea nobody has argued about, and rating it is worth more than a fourth
round on one that has been. Delegate **one
`critic`** with those idea ids and the project id.

One `critic`, not one per idea: the rounds have to read each other's forum
posts, and the Elo update compares the ideas against each other. See
`.claude/skills/debate-council/SKILL.md` for what each round must add.

Watch the budget while it runs. If the ceiling arrives mid-council, let the
current round finish, then stop and report the ranking as it stands with the
rounds that were completed. Never cut a round silently.

## Stage 5 — the choice, gated

Read `mcp__research_state__get_ranking` and `get_forum`. Present the shortlist:
per idea, the rating, the mechanism in one line, the one surviving objection,
and the experiment that would settle it.

Then `mcp__research_state__request_approval` with `kind: "choose_idea"`, a
`detail` holding that shortlist, and a `payload` carrying the idea ids in
ranked order so the window can offer the choice.

- `allowed` — record it with `record_decision` and name the chosen idea. The
  next flow is `/experiment <idea>`.
- `denied` — the user wants none of them. **Do not generate a new round of
  ideas in this run.** Record the refusal and report which objections put them
  off; that is the input to the next ideation.
- `queued` — nobody is watching. Leave the ranking in the state and say the
  choice is waiting.

Then `mcp__research_state__set_last_run` for `ideate`.

## Writes

`put_gaps`, `put_idea` per survivor, twelve `post_forum` entries per idea,
`set_elo` three times per idea, `add_dead_end` for every idea killed on a reason
worth remembering, the champion under `record_decision`, `set_last_run`.

## Report

The gaps with confidences; the ideas with their nearest prior work; the ranking
with each idea's surviving objection; the champion; the dead ends filed; what
the council cost against the budget; and whether the choice is waiting on the
user.
