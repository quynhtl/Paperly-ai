---
description: Start a research project - map what the library already has, read the seed papers, propose a scope and a watch profile, and have the user approve the scope.
---

Start a project. At the end of this flow the user has a scope they approved, a
watch profile the digest can run from, and a map of the corpus they already own.

## Stage 1 — the project

`mcp__research_state__get_project`.

- A project with a question already set: use it. Say its name and question back
  in one line.
- No project yet, but this run's message carries a name and a research question:
  `mcp__research_state__create_project` with them.
- No project and no question: **stop**. Tell the user to create the project in
  the Research Studio window, where they can type the question. Do not invent a
  research question for them.

## Stage 2 — map the library (one `librarian`)

Delegate to `librarian` with the project id. It searches the user's library,
groups what it finds into themes, and files the coverage gaps. Wait for its
theme map: it is the only place that map exists.

## Stage 3 — read the seed papers (`reader`, in parallel)

Pick **3 to 6** papers to read: the most central items in `librarian`'s themes,
plus anything in the watch profile's `seedPapers`. Delegate **one `reader` per
paper, all in one message** so they run at once. Give each only the item key,
the short title and the project id.

Cap it at six. More than that is a budget question for the user, not a default.

## Stage 4 — the watch profile

From the keynotes (`mcp__research_state__get_keynotes`) and the themes, write
the profile with `mcp__research_state__update_watch_profile`:

- `keywords` — 8–15 terms the papers actually use, not synonyms you prefer.
- `arxivCategories` — the categories those papers were posted in.
- `corePapers` — the 3–8 papers everything else cites. The scout's
  `signal_for_you` term is built on these; getting them wrong degrades every
  digest.
- `seedPapers` — what was read in stage 3.
- `followedAuthors` — authors with more than one central paper.
- `venues` — where this work appears.

## Stage 5 — the scope gate

Propose the scope: the question in one sentence, `include` (what counts), and
`exclude` (what looks relevant and is not — this is the half that makes digests
quiet). Then
`mcp__research_state__request_approval` with `kind: "scope"`, a `detail` holding
the question, the include and exclude lists, the watch profile, and the themes,
and a `payload` the window can apply.

Wait. `allowed`: record it with `mcp__research_state__record_decision` and the
project is ready. `denied`: do not re-propose a reworded scope — report what was
refused and stop. `queued`: leave the project unscoped and say so.

## Writes

`create_project` (sometimes), keynotes for every paper read, gaps from the
librarian, `update_watch_profile`, one `record_decision`, and
`mcp__research_state__set_last_run` for `new-project`.

## Report

The project name and question; the theme map in one line per theme; the papers
read with their keynote ids; the watch profile as it was written; whether the
scope was approved; and what the user should run next (`/daily-digest` once the
scope is approved).
