---
description: Score everything that appeared since the last digest against the project's question, and leave a short ranked list in the research state for the window to draw.
---

The flow the user runs every morning. It must be **short, scored and quiet**: a
digest that lists everything matching the keywords is a digest they stop
reading.

## Stage 1 — the window to cover

1. `mcp__research_state__get_project` — the question, the scope, and
   `budget.digestPapers`, which is the hard cap on how many papers this digest
   may score.
2. `mcp__research_state__get_watch_profile` — `keywords`, `arxivCategories`,
   `corePapers`, `followedAuthors`, `venues`, and `lastDaily`: the start of the
   window. No `lastDaily` means cover the last 7 days, not all of time.

   **If the command carried `since <date>`, that date is the window start and
   `lastDaily` is ignored.** The user chose it in the window, usually because
   the last run was an hour ago and they want a wider look; say in your report
   which start you used. Nothing else about the flow changes.
3. `mcp__research_state__get_negative_ids` — everything the user has dropped
   before. These never appear again, and they are the negative examples for
   `s2_recommend`.

## Stage 2 — scout (one `scout`)

Delegate to `scout` with: the project id, the window start, `digestPapers`, and
the fact that this is a digest (arXiv + S2 recommendations + followed authors +
`hf_daily` as a secondary signal). It scores with the formula in its own file
and writes the rows itself with `mcp__research_state__write_candidates`.

One `scout`, not several. arXiv allows one request every three seconds, so
parallel scouts would only queue behind each other.

## Stage 3 — the noise gate

Read the rows back with `mcp__research_state__get_candidates` and apply
`.claude/skills/noise-gate/SKILL.md`. Drop what matches the keywords but is not
worth the user's attention, and drop anything flagged a near-duplicate of a
paper they already have. Then cut the list to `digestPapers` rows.

Dropping is `mcp__research_state__drop_candidate`, one call per paper. It only
works on the run just written, which is the only run this gate judges.

If fewer than three rows survive, that is the correct digest. Say "three papers
today" and stop — do not relax the gate to fill the page.

## Stage 4 — leave the digest for the window

The surviving candidates **are** the digest: the window draws them from
`get_candidates` with their paper, score, components, label and reason, and
under each title it shows the authors, the publication date and the venue. Make
sure every surviving row has a reason a human can check; if one does not, fix it
with `mcp__research_state__fix_candidate` or drop the row. A row whose paper
went in with no venue, no date or a wrong source id is corrected with
`mcp__research_state__fix_paper`, not by writing the paper again.

Then `mcp__research_state__set_last_run` for `daily-digest` with the count and
the top title. The next run reads it.

## Stage 5 — only if the user asks for a paper

Keeping or dropping a row happens in the window (`record_feedback`), not here.
If the user has asked, in this run, for a specific paper to be added to their
library, call `mcp__research_state__request_approval` with
`kind: "add_to_library"`, one card per paper, with the title, authors, venue and
link in `detail`. `denied` is final. `queued` means this run is unattended:
leave it, and say so.

Never add a paper, save a note or fetch a PDF on your own initiative in this
flow.

## Writes

`write_candidates` (via `scout`), `set_last_run`, and a `record_decision` for
any approval that was answered.

## Report

How many papers each source returned and how many survived; the top rows as
`score — title — one-line reason`; what was dropped as noise and why, in one
line; whether anything is waiting at the gate; and tokens used against
`budget.tokensPerFlowK`.
