---
description: Find who cited the project's core papers this week and what they actually said about them - agreement, extension, correction or contradiction.
---

Once a week. Not "who cited you" as a count — **what the citing work said**.
A paper that cites a core paper in order to disagree with it is the most
valuable row this flow can produce.

## Stage 1 — the window and the core

1. `mcp__research_state__get_project` — the question and `budget.digestPapers`.
2. `mcp__research_state__get_watch_profile` — `corePapers` (the ids this flow
   follows) and `lastWeekly`. No `lastWeekly` means the last 30 days. If the
   command carried `since <date>`, that date is the window start instead, and
   your report says which one you used.
3. `mcp__research_state__get_claims` — the project's own claims. A citing paper
   that contradicts one of them is what you are hunting for; `scout` scores that
   as `signal_for_you` +0.2.
4. `mcp__research_state__get_negative_ids`.

If `corePapers` is empty, stop and say so: this flow has nothing to follow until
`/new-project` has set them.

## Stage 2 — scout (one `scout`)

Delegate to `scout` with the core paper ids, the window start and the
instruction that this is a citation sweep: `mcp__scholar_search__s2_citations`
per core paper, plus `s2_author_papers` for followed authors, and arXiv only to
catch what Semantic Scholar has not indexed yet. It writes the scored rows with
`write_candidates`.

Tell it to carry the **citation context and intent** into each row's `reason`
when Semantic Scholar gives them: which core paper was cited, and whether the
citing work extends it, uses it as a baseline, or disputes it.

## Stage 3 — sort by what they said

Read the rows back (`get_candidates`) and group them yourself:

- **contradicts** a core paper or one of the project's claims,
- **corrects or extends** a core result,
- **uses as a baseline**, and beats or loses to it,
- **cites in passing** — these go last, or get dropped by the noise gate
  (`.claude/skills/noise-gate/SKILL.md`), with
  `mcp__research_state__drop_candidate`.

The first group leads the report, however low its score.

## Stage 4 — contradictions are claims

For each paper in the **contradicts** group, open a claim with
`mcp__research_state__propose_claim` in section `citations`: what the citing work
says that conflicts with the project's claim, naming both. Do not mark it
yourself — the Coordinator may delegate `citation-verifier` on the ones that
matter, and only it may set a status.

Then `mcp__research_state__set_last_run` for `weekly-citations`.

## Writes

`write_candidates` (via `scout`), `propose_claim` per contradiction,
`set_last_run`. Nothing leaves the state without a gate.

## Report

Per core paper: how many new citations, and the groups above with counts. Then
every contradiction in full, with the claim id. Then the week's one row the user
should actually read, and why.
