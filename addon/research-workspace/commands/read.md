---
description: Read papers the project has scored or the user names, and leave a keynote for each - the structured reading every later flow reasons from.
argument-hint: <item keys, paper ids or a few words of a title; empty means the newest digest>
---

The papers to read are `$ARGUMENTS`.

This is the flow that turns a scored row into something the project can think
with. A digest reads titles and abstracts; `gap-analyst` and `ideator` read
**keynotes**, and a keynote exists only because a `reader` opened the PDF. A
project whose digests run every morning and whose `/read` never runs has a
growing list of papers and a corpus frozen where `/new-project` left it.

## Stage 1 — what to read

1. `mcp__research_state__get_project` — the question. It decides what is worth
   recording out of a paper.
2. `mcp__research_state__get_keynotes` — what has already been read. **A paper
   with a keynote is not read again**, unless the user named it explicitly and
   asked for a re-reading.

Then resolve the argument:

- **Item keys** (8 characters, letters and digits) — read those.
- **Paper ids** from the state — look each one up; its `item_key` is what
  `reader` needs. A paper with no item key is not in the library yet: say so,
  and offer `add_to_library` for it rather than skipping it silently.
- **A few words of a title** — `mcp__paperly__search_library`. Two matches
  means you ask, not guess.
- **Empty** — `mcp__research_state__get_candidates`. Take the newest run, keep
  the rows marked `[library …]`, drop anything that already has a keynote, and
  propose the **3 to 6 highest-scoring** of what is left, one line each, and
  read those. Say which you picked and why that many.

If the newest digest has nothing in the library, that is the answer: the papers
were scored but never added. Name the two or three highest-scoring rows and ask
for them with `mcp__research_state__request_approval`, `kind: "add_to_library"`,
`payload` holding `paper_ids`. Paperly looks each one up, saves it **with its
PDF**, and answers with `added`, each entry carrying the `item_key`. Read those
in the same run.

## Stage 2 — read them (`reader`, in parallel)

Delegate **one `reader` per paper, all in one message** so they run at once.
Give each: the item key, the short title, and the project id. Nothing else —
the reader reads the project's question out of the state itself.

**Cap it at six.** More than six readers in one run is a budget question for the
user, not a default: say how many are left and that another `/read` covers them.

When a paper came from a digest, tell the reader the candidate's own `source`
and `source_id` as well, and tell it to use those in `put_keynote`. A keynote
filed under a different identity makes a second paper row, and then the digest's
row and the keynote belong to two papers that are the same paper.

## Stage 3 — check it landed

`mcp__research_state__get_keynotes` for the papers you sent. A reader that came
back with a report but no keynote wrote nothing: say which, and do not count it.

A paper whose item has **no file** cannot be read — `read_pages` has no pages to
return. Report it as not read, with the reason. Do not write a keynote from the
abstract and call it a reading.

## Stage 4 — what it changed

Say what is now available that was not before, because that is what decides the
user's next command:

- the keynotes written, by paper id,
- whether any of them carry **assumptions or limitations** nobody had recorded
  yet — that is new material for `/ideate`,
- what is still unread and worth a second run.

Then `mcp__research_state__set_last_run` for `read`.

## Writes

`put_keynote` once per paper (the readers do this themselves), `upsert_paper`
for anything not in the corpus yet, `set_last_run`. Nothing else. This flow does
not score, cluster, claim or ideate.

## Report

The papers read, one line each: `paper id — title — the one thing in it that
changes the project's picture`. Then what could not be read and why. Then, in
one line, whether `/ideate` now has material it did not have.
