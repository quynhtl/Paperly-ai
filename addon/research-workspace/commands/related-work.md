---
description: Write one related-work section in which every claim carries a quote someone actually read on a page they named.
argument-hint: <section>, e.g. retrieval-augmented generation
---

The section to write is `$ARGUMENTS`.

**If it is empty**, read `mcp__research_state__get_clusters`: propose the themes
as candidate sections, in one line each, and ask which. Then stop. Do not write
a section covering everything — that is how a related-work section becomes a
list.

## Stage 1 — is the corpus read?

1. `mcp__research_state__get_project` — the question and the scope.
2. `mcp__research_state__get_keynotes` and `get_clusters` — what has been read.
3. Decide whether the section's theme is covered. If three or more papers
   central to it have no keynote, go to stage 2; otherwise skip it.

## Stage 2 — fill the holes (`reader`, in parallel)

For each central paper with no keynote, delegate **one `reader`, all in one
message**, with the item key and the project id. Cap at six per run; if more are
missing, say which you left and why.

If a paper is not in the library at all, do not go and find it: note it as a
hole in the section, or ask for `add_to_library` at the gate if the user wants
it. The section can say "not covered here" honestly.

## Stage 3 — write it (one `synthesizer`)

Delegate to `synthesizer` with the project id, the section name, and the cluster
or paper ids in scope. It writes the prose, proposes **one claim per factual
statement** (`propose_claim`), and stores the section with
`record_decision`, `kind: "draft_section"`.

## Stage 4 — verify every claim (`citation-verifier`, in parallel)

Read the proposed claims back with `mcp__research_state__get_claims`, status
`proposed`. Delegate `citation-verifier` in parallel batches — **one delegation
per 5 to 8 claims**, several delegations in one message — passing the claim ids
and nothing else. Every claim gets checked; none is taken on trust.

Each returns `verified` or `flagged` per claim, with the quote and the page.

## Stage 5 — one repair round, then stop

For the flagged claims, delegate `synthesizer` **once** more with the flagged
claim ids and what was wrong with each, to rewrite those sentences to what the
evidence actually supports (or to drop them). Verify the rewritten claims once.

**One repair round only.** A claim still flagged after it is reported as a hole,
not rewritten a third time — repeated rewriting is how a section drifts into
something nobody can check.

## Stage 6 — the section

Report the section with each sentence's claim id, and the verified / flagged
counts. Saving it anywhere — a note on a paper, a file — needs
`mcp__research_state__request_approval` with `kind: "add_note"` or
`"write_file"`. Do not save it unasked. Then
`mcp__research_state__set_last_run` for `related-work`.

## Writes

Keynotes for anything newly read, `propose_claim` per statement, `mark_claim`
with evidence per claim (via `citation-verifier`), the section under
`record_decision`, `set_last_run`.

## Report

The section prose; then `verified N, flagged M`; then every flagged claim with
what the page actually said; then the papers it could not cover. A section with
flagged claims is a correct outcome — do not present it as finished.
