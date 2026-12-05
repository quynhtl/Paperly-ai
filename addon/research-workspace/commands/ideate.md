---
description: Find the open gaps, turn them into testable ideas, put the best few through the four-role debate council, and present a ranked shortlist with its objections for the user to choose from.
---

The most expensive flow in the studio. Read `budget` before you start and say
out loud what you will spend it on.

## Stage 1 — the budget plan

`mcp__research_state__get_project`: `budget.councilIdeas` is how many ideas the
council may be run for, and `budget.tokensPerFlowK` is the ceiling for the whole
flow. The council is four roles over three rounds **per idea** — three to four
times a normal flow each. State the plan in one line ("gaps, then ideas, then
the council on the top 3 of `councilIdeas`") before delegating anything.

## Stage 2 — gaps (one `gap-analyst`)

Delegate to `gap-analyst` with the project id. It reads the keynotes'
assumptions and limitations, tries to close each candidate gap against the
literature, and files what survives with `put_gaps`.

If it files nothing, stop here and say so: there is nothing to ideate from, and
the corpus probably needs more reading (`/related-work` or more `reader` runs).

## Stage 3 — ideas (one `ideator`)

Delegate to `ideator` with the project id and the gap ids, highest confidence
first. It runs `.claude/skills/novelty-check/SKILL.md` on each candidate and
writes the survivors with `put_idea`, status `proposed`.

Read them back with `mcp__research_state__get_ideas`. If an idea has no
falsifier, send it back once; an idea that cannot be shown wrong does not go to
the council.

## Stage 4 — the council (one `critic`)

Pick the top `councilIdeas` ideas — by how directly they attack a
high-confidence gap, not by how interesting they sound. Delegate **one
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
