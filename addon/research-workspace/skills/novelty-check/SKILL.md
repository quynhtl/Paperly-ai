---
name: novelty-check
description: How to establish whether a research idea is actually new - the corpus first, then the sources, then the project's dead ends - and what evidence to attach to the answer. Read it before proposing or defending an idea.
---

# Novelty check

"I have not seen it" is not novelty. An idea is new when you **looked for it and
did not find it**, and you can say where you looked. Run these three passes in
order; each is cheaper than the next, and each kills ideas the next would waste
time on.

## Pass 1 — the corpus the project already has

`mcp__research_state__get_keynotes`, `get_clusters`, `get_claims`.

Search the keynotes for the idea's **mechanism**, not its wording. An idea is
already in the corpus when a keynote's `method` does the same thing under
another name, or when a keynote's `limitations` field says someone tried it and
it did not work.

Most dead ideas die here, for free. If a keynote already has the mechanism, stop
— the idea is that paper, and the honest move is to say so.

## Pass 2 — the literature

Build **three or four queries from the mechanism**, not from the topic. "Span-level
reward retrieval" finds the work; "better retrieval-augmented generation" finds
a thousand papers and settles nothing.

- `mcp__scholar_search__arxiv_query` with the mechanism terms and a `since` that
  covers the last two years. arXiv allows one request every three seconds, so
  spend the queries deliberately.
- `mcp__scholar_search__s2_recommend` with the corpus's own papers as positive
  examples: it surfaces the neighbour a keyword query misses.
- `mcp__scholar_search__s2_forpaper` on the paper whose assumption the idea
  attacks — the nearest work is usually one hop from it.
- `mcp__scholar_search__s2_citations` on that same paper, and read what the
  citing work says it fixed. Someone fixing it in a footnote still counts.

Read the **titles and abstracts** of what comes back, not just the count. Two
different names for one mechanism is the normal case, not the exception.

## Pass 3 — the project's own dead ends

`mcp__research_state__get_dead_ends` and `get_ideas`.

A dead end is an idea this project already killed, with the reason. If the idea
matches one, it does not come back unless you can state **what is different
now** — a new dataset, a new result that invalidates the reason, a different
scale. Say which, explicitly. Repeating a dead end with new wording is the most
expensive mistake available here, because it survives the council and wastes a
whole experiment.

## What the answer looks like

Attach this to the idea, in one or two lines:

- **what you searched** — the queries, the sources, the window;
- **the nearest existing work** — its id or title and year, and what it does;
- **the difference** — one sentence on what the idea does that the nearest work
  does not, in terms of the mechanism;
- **the verdict** — new, overlapping, or already done.

An honest verdict of **overlapping** is useful: it narrows the idea. "New"
without a nearest work named is not a verdict, it is a failure to search, and a
`novelty` reviewer in the council will say so in round 1.

## What does not count as novelty

- A new combination, with no account of what the combination buys.
- A new dataset for a known method, unless the dataset is the contribution.
- The same mechanism at a larger scale, unless the claim is specifically about
  scale and the smaller result predicts otherwise.
- A new name. Especially a new name.
