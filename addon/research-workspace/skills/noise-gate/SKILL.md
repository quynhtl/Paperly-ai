---
name: noise-gate
description: How to decide a candidate paper is noise - what makes a paper not worth the user's attention even when it matches their keywords. Read it before cutting a digest or a sweep to its final rows.
---

# The noise gate

A digest is judged by what it leaves out. The keyword search is not the filter;
it is the input to the filter. Apply this gate to the scored candidates before
anything reaches the user, and prefer **three rows they read** over twenty they
skim.

## Drop it

- **Near-duplicate.** Corpus similarity above 0.92, or the same result the user
  already has under another title. Flagged by `scout`; drop it, and if the new
  version actually adds something, say what in one line instead of listing the
  paper.
- **Same group, same result, next increment.** The fourth paper this month
  moving the same benchmark by under a point. One row for the trend, not one per
  paper.
- **Keyword collision.** The words match and the subject does not — the word
  "attention" in a neuroscience paper, "agent" in an economics one. Check the
  abstract, not the title.
- **Survey or position paper with nothing the user lacks.** A survey is worth a
  row only when it covers a theme the library does not, or when the user is
  writing related work on exactly that theme.
- **Benchmark announcement with no result.** Unless the project's question is
  about evaluation, a new leaderboard is not news until someone is measured on
  it.
- **No method and no numbers.** A workshop abstract, a tech report with a
  figure and a claim, a demo. The user cannot act on it.
- **Already dropped.** Anything in `mcp__research_state__get_negative_ids`, or
  anything whose authors and topic the user has dropped repeatedly. Their
  verdict is data; respect it.
- **Outside the scope's `exclude`.** The user wrote that list precisely to stop
  this row.
- **Low on every component.** Relevance under about 0.3 with no
  `signal_for_you`: it matched the search and nothing else.

## Keep it, even if it scores low

- **It contradicts one of the project's claims.** This is the single most
  valuable row the studio produces. A contradiction leads a digest regardless of
  score.
- **It cites two or more core papers** in order to disagree with them.
- **It is by a followed author.** The user asked to see these.
- **It closes one of the project's recorded gaps.** That changes what the
  project should do next, which is worth interrupting them for.
- **It is the first of something.** A method with no neighbours in the corpus,
  on the project's question. Low corpus similarity can mean noise or it can mean
  news; the abstract tells you which.

## How to cut

1. Drop everything in the first list.
2. Keep everything in the second list, in that order, however it scored.
3. Fill the rest by score up to `budget.digestPapers`.
4. Collapse near-identical survivors into one row with a "and three more like
   it" line.

Then read your own list and ask, per row: **what would the user do differently
after reading this?** If there is no answer, drop the row. If there is no answer
for any row, say "nothing worth reading since yesterday" — that is a correct
digest, and it is what earns the user's trust in the ones that are not empty.

## Never

- Relax the gate to fill a page.
- Drop a contradiction because it scored low.
- Drop a row without being able to say which rule above dropped it. The
  Coordinator reports the dropped count and the reasons in one line.
