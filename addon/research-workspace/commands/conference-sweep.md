---
description: Sweep one venue's accepted papers, cluster them into themes, score them against the project, and report what changed in the field this season.
argument-hint: <venue>, e.g. ICLR 2027 or NeurIPS 2026
---

The venue to sweep is `$ARGUMENTS`.

**If it is empty**, do not guess. Read
`mcp__research_state__get_watch_profile`'s `venues`: if it holds exactly one
venue, sweep that and say you did; if it holds several, list them and ask the
user which, then stop; if it is empty, stop and say the flow needs a venue.

Pass the venue on as the user writes it — `ICML 2026`, `ACL 2026` —
`venue_program` resolves it, OpenReview's `ICML.cc/2026/Conference` included.

**Which venues can be swept, and which cannot.** ICML, ICLR, NeurIPS, ECCV,
ICCV and AISTATS publish their own program with the decision on every paper;
ACL, EMNLP and Findings publish the papers but no decision, so their labels
name the volume. AAAI, KDD, COLM and CVPR have no program anyone can read in
full, and `venue_program` says which of those it is and what was tried. When it
says so, **report that and stop**: do not sweep a neighbouring venue, and do not
rebuild the list out of arXiv. A sweep of a venue the user did not ask for is
not a smaller answer, it is a different one.

## Stage 1 — the project and the cap

`mcp__research_state__get_project` (the question, the scope,
`budget.digestPapers`) and `mcp__research_state__get_negative_ids`. A venue has
thousands of accepted papers; `digestPapers` is how many may be **scored**, and
the sweep is worthless if it ignores that.

## Stage 2 — fetch and filter (one `scout`)

Delegate to `scout` with the venue, the project id, `digestPapers`, the words
from the project's question and scope to filter on, and the instruction that
this is a venue sweep: `mcp__scholar_search__venue_program` for the accepted
list and its decisions, then `s2_forpaper` or `s2_citations` only on the papers
that pass the first filter.

`venue_program` takes `match`, and a sweep that leaves it out gets the first
rows of several thousand. Give the scout the words you chose in Stage 1 and tell
it to call the tool more than once with different words rather than once with
none. The program is read once per venue and held, so the
second call costs nothing.

One answer holds about 20 rows, so **the words decide what the sweep sees**.
Broad words ("agent", "memory") match hundreds, and the tool then lists titles
without abstracts and says how many it cut — that is a triage list, not a
failure, and the next call with narrower words brings the abstracts back.
`only: "oral+spotlight"` is the other way to cut a big venue down to what it
chose to put on a stage. Tell the scout both, so it does not read a cut as the
tool refusing to answer.

Tell it to carry each row's `label` through **unchanged** — `oral@ICML 2026`,
`spotlight@ICML 2026`, `long@ACL 2026` — because `quality` is read straight off
it, and because Paperly keeps the label on the paper, where the user sees it
long after this run is over.

Tell it to filter on title, keywords and abstract **before** spending any
per-paper request, and to score at most `digestPapers` rows.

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

The counts come from `venue_program`'s first line — "6644 accepted papers: 169
oral, 421 spotlight, 6054 poster" — and they are the venue's, not the scout's.
Use them, and do not round them into "about nine thousand".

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

The venue and how many accepted papers it had, broken out by decision; the
themes with counts and which are new; the top rows as
`score — label — title — reason`, with the label spelled as the venue gave it;
the three-to-five sentences on what changed; the reading list; anything waiting
at the gate.
