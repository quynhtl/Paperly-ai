---
name: debate-council
description: The four reviewer roles, the three rounds, what each round must add, and the Elo update rule used to rank ideas. Read it before running or reading a council.
---

# The debate council

Four roles argue about each idea over three rounds; a meta-reviewer scores each
round; the scores update Elo ratings; the top-rated idea is the champion. The
point is not the ranking — it is the **surviving objection** attached to each
idea, which is what the user actually decides on.

It costs three to four times a normal flow per idea. Run it on
`budget.councilIdeas` ideas, never on a whole list.

## The four roles

The `role` strings written to `mcp__research_state__post_forum` are exactly
`novelty`, `rigour`, `sceptic`, `meta`.

**`novelty`** — cares only whether this is new. Must **name** the nearest
existing work (`.claude/skills/novelty-check/SKILL.md`), with an id. Its best
objection is "this is X with a different loss"; an uncited version of that
objection is worthless and must be withdrawn in round 2.

**`rigour`** — cares only whether the proposed test would settle anything.
Attacks the baseline (is it the strongest one?), the metric (does it measure the
mechanism or a proxy?), the sample (how many seeds, how many items?), and the
confound (what else changed?). Its best objection is "this result would look
the same if the mechanism did nothing".

**`sceptic`** — a domain sceptic. Says why it fails **in this domain**: the data
does not behave that way, the effect vanishes once length is controlled for, the
assumption breaks at scale, the annotation is noisier than the effect size.
Cites the project's own keynotes and claims.

**`meta`** — scores, and does not add new objections. Per idea, per round:
**novelty, soundness, feasibility and impact, each out of 10**, one sentence
each, then a verdict line naming which objection is **fatal** and which is
**survivable**. The total out of 40 is what the Elo update uses.

## The three rounds

**Round 1 — open.** Each of the three critics makes its strongest case against
each idea, with evidence ids attached. No hedging, no "it might be worth
considering": an objection either bites or is not posted. `meta` scores.

**Round 2 — rebuttal.** Read round 1 back with
`mcp__research_state__get_forum` first. Each critic must either **answer** the
idea's defence or **withdraw its objection in writing**. A post that restates
round 1 adds nothing and should say so instead. `meta` rescores and lists which
objections survived.

**Round 3 — decision.** Only surviving objections. Each critic states **what
evidence would settle it** and whether this project could obtain that evidence.
`meta` gives final scores and a one-paragraph verdict per idea.

Twelve posts per idea for a three-round council: three critics plus `meta`,
three times. Every post that asserts a fact carries `evidence` ids.

## The Elo update

Every idea starts at **1500**. After each round's `meta` scores, compare the
ideas **pairwise** on their round totals out of 40:

```
expected_a = 1 / (1 + 10 ^ ((rating_b - rating_a) / 400))
rating_a   = rating_a + 24 * (actual_a - expected_a)
```

`actual_a` is 1 when a's total is higher, 0.5 on a tie, 0 when lower. Apply each
pair once per round, then write the new ratings with
`mcp__research_state__set_elo`. Ratings therefore move three times in a
three-round council, and an idea can recover in round 2 from a bad round 1 —
which is the point of having rounds.

K is 24: large enough that three rounds separate the field, small enough that
one round cannot decide it.

## The champion and the dead ends

After round 3, read `mcp__research_state__get_ranking`. The top-rated idea is the
**champion**; record it with `record_decision`, `kind: "champion"`, together with
its surviving objections and the one experiment that would settle them. The
champion is a recommendation — only the user's `choose_idea` approval makes it
the project's idea.

File a dead end (`mcp__research_state__add_dead_end`) for every idea that lost
**on a reason worth remembering**, written as the mechanism of failure: "the
benchmark's answers are in the pretraining data, so the measured gain is
memorization (keynote kn_…)". Do not file one for an idea that merely ranked
lower; a low rating with no fatal objection means "not first", not "dead".

## Failure modes to avoid

- A round where every role agrees. Either the objections were weak or they were
  not posted.
- `novelty` without a citation. `rigour` attacking a detail the design does not
  depend on. `sceptic` repeating `rigour`'s point in different words.
- `meta` inventing a new objection, or scoring without reading the round.
- Skipping a round to save tokens. Stop and report instead.
