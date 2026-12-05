---
description: Sweep one venue's accepted papers, cluster them into themes, score them against the project, and report what changed in the field this season.
argument-hint: <venue>, e.g. ICLR 2027 or NeurIPS 2026
---

The venue to sweep is `$ARGUMENTS`.

**If it is empty**, do not guess. Read
`mcp__research_state__get_watch_profile`'s `venues`: if it holds exactly one
venue, sweep that and say you did; if it holds several, list them with their
OpenReview ids and ask the user which, then stop; if it is empty, stop and say
the flow needs a venue.

Resolve the venue to an OpenReview venue id before searching
(`ICLR.cc/2027/Conference` for `ICLR 2027`). If you cannot, say what you tried
and stop rather than sweeping the wrong venue.

## Stage 1 — the project and the cap

`mcp__research_state__get_project` (the question, the scope,
`budget.digestPapers`) and `mcp__research_state__get_negative_ids`. A venue has
hundreds of accepted papers; `digestPapers` is how many may be **scored**, and
the sweep is worthless if it ignores that.

## Stage 2 — fetch and filter (one `scout`)

Delegate to `scout` with the venue id, the project id, `digestPapers` and the
instruction that this is a venue sweep:
`mcp__scholar_search__openreview_venue` for the accepted list and its decision
labels, then `s2_forpaper` or `s2_citations` only on the papers that pass the
first filter.

Tell it to carry the decision into each row's `label` — `oral@<venue>`,
`spotlight@<venue>`, `poster@<venue>` — because `quality` in the score is read
straight off it: oral 1.0, spotlight 0.85, poster 0.7.

Tell it to filter on title and abstract **before** spending any per-paper
request, and to score at most `digestPapers` rows.

## Stage 3 — cluster the venue (one `librarian`)

In parallel with nothing — wait for `scout` first, then delegate to `librarian`
with the scored rows, to group them into themes and say which themes the user's
library already covers and which are new. New theme with several orals is the
headline of this flow.

## Stage 4 — what changed

From the clusters and the keynotes already in the state, write three to five
sentences on what this venue says changed: which problems moved, which baselines
everybody now uses, which theme appeared that was not there last year. This is
the part the user reads.

Then `mcp__research_state__set_last_run` for `conference-sweep`, naming the
venue in the summary.

## Stage 5 — reading list, gated

Propose the **5 to 10** papers worth reading, in order. If the user asks for any
of them in their library, one `mcp__research_state__request_approval` per paper
with `kind: "add_to_library"`. `denied` is final; `queued` means do nothing.

## Writes

`write_candidates` (via `scout`), gaps from `librarian` where a theme exposes
one, `set_last_run`, `record_decision` for anything approved.

## Report

The venue and how many accepted papers it had; the themes with counts and which
are new; the top rows as `score — label — title — reason`; the three-to-five
sentences on what changed; the reading list; anything waiting at the gate.
