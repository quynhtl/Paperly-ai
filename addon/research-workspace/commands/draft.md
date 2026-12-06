---
description: Build a draft out of verified claims only, specify its figures, re-verify what the writer added, and stop at the gate before anything is saved.
---

A draft in which every fact is a `verified` claim. If there are not enough
verified claims, the honest output of this flow is a short draft and a list of
holes — not a longer draft.

## Stage 1 — what is verified

1. `mcp__research_state__get_project` — the question, the scope, `budget`.
2. `mcp__research_state__get_claims` with status `verified`, then with
   `flagged`, then with `proposed`.
3. `mcp__research_state__get_ranking`, `get_gaps`, `get_clusters` — the
   argument: what is known, what is open, what this project proposes.

If fewer than about ten claims are verified, say so and recommend
`/related-work` on the thinnest section first. Then stop. Writing a draft on
`proposed` claims is the one thing this flow must never do.

## Stage 2 — verify the backlog (`citation-verifier`, in parallel)

Any `proposed` claim that a section needs goes to `citation-verifier` now, in
parallel batches of 5 to 8 claim ids per delegation, several delegations in one
message. A claim that comes back `flagged` is simply not available to the
writer.

## Stage 3 — write the sections (`writer`, in parallel)

Decide the sections from the argument — typically introduction, related work,
the gap, the proposal. Delegate **one `writer` per section**, in one message, with
the project id, the section name, and the verified claim ids in scope.

Nothing else may write prose in this flow. Do not write a section yourself
because it looked short.

## Stage 4 — figures (one `figure`)

In parallel with stage 3: delegate `figure` with the verified claim ids that
carry numbers. It specifies the figures and tables, one `record_decision` each.
It renders nothing: `figure` has no shell, and only `experiment-runner` does.

## Stage 5 — verify what the writer added

A writer may introduce a statement that was not a claim. Read the sections back
(`get_claims` for the ids they used, plus their reports) and send any new
factual sentence to `citation-verifier` as a fresh `propose_claim`. One round of
this, then stop.

## Stage 6 — the gate

Assemble the draft in your report, section by section, with each sentence's
claim id and the figure specs in place. Then, and only if the user asked for it
to be saved:

- a note on a paper in their library → `request_approval`, `kind: "add_note"`;
- a file → `request_approval`, `kind: "write_file"`, with `name` (a plain file
  name ending in `.md`) and `contents` (the whole draft) in the payload.
  **Paperly writes the file itself** once the user allows, and the answer
  carries `written_to`: report that path, and do not claim a file exists until
  you have seen it;
- sending it anywhere → `request_approval`, `kind: "submit"`.

`denied` is final. `queued` means this run is unattended: report the draft and
save nothing. Then `mcp__research_state__set_last_run` for `draft`.

## Writes

`propose_claim` and `mark_claim` for anything newly checked, a
`record_decision` per section (`kind: "draft_section"`) and per figure
(`kind: "figure_spec"`), `set_last_run`.

## Report

The draft, section by section, with claim ids in place; the figure specs; the
counts `verified / flagged / proposed`; every hole where no verified claim
covered what the section needed; and what is waiting at the gate. Name the holes
before the user finds them.

If a file was saved, **give its full path**, the one `written_to` came back
with. "Saved the file" is not an answer to "where is it" — the user has to be
able to open it without asking.
