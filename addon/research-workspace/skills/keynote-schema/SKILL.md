---
name: keynote-schema
description: The five fields of a Paperly keynote, what a good one looks like, and a worked example. Read it before writing or judging a keynote.
---

# The keynote schema

A keynote is what the project keeps instead of the paper. Another agent will
write a related-work section, find a gap or plan an experiment from it **without
opening the PDF again**, so a keynote that is vague is worse than no keynote: it
looks like knowledge.

`mcp__research_state__put_keynote` takes the paper, five text fields and the
pages:

| Field | What goes in it |
| --- | --- |
| `contributions` | What the paper says is new, in its own framing, and whether it shows it. 2–4 sentences. |
| `method` | Enough to re-implement the idea: input, what happens to it, the training or inference loop, the sizes that matter. 3–6 sentences. |
| `experiments` | Datasets, baselines, metrics, headline numbers, and which comparison carries the claim. Name the table. |
| `assumptions` | What must be true for the result to hold — including what the paper does not state. |
| `limitations` | What the authors admit, **and** what the experiments fail to rule out. Both. |
| `pages` | The page numbers actually read, so a verifier knows where to look. |

Rules that make a keynote usable:

- **Every claim carries its page**, written `(p. 4)`. A sentence with no page is
  a sentence nobody can check.
- **Numbers, not adjectives.** "+4.1 BLEU over the strongest baseline (Table 3,
  p. 6)", not "substantial improvements".
- **Full sentences.** Bullet fragments lose the relation between the parts, and
  the relation is the content.
- **Name the thing.** The dataset, the baseline, the metric, the model size. A
  method described without its nouns cannot be compared to another paper.
- **A field you could not fill says "not read".** A hole is honest and
  actionable; a guess propagates into a claim and then into a draft.
- **Quote sparingly** — up to about 40 words from any one page.

`assumptions` and `limitations` are the fields the rest of the studio leans on
hardest: `gap-analyst` reads them across the whole corpus looking for the
limitation every paper shares. Write them as if that is their only purpose,
because it very nearly is.

## A worked keynote

Paper: *Span-level rewards for retrieval-augmented QA*, ACL 2026, pages 1–9.

**contributions** — Introduces a span-level reward for retrieval-augmented QA,
where credit is assigned to the retrieved span that supports the answer rather
than to the answer string (p. 1). Claims this removes the "right answer, wrong
evidence" failure, and reports it does so on two of three benchmarks (p. 6).
The third benchmark shows no change, which the paper attributes to its short
contexts (p. 7).

**method** — A retriever returns k = 20 passages; a reader generates an answer
together with a pointer to the supporting span (p. 3). The reward is 1 when both
the answer and the span match the annotation, 0.3 when only the answer matches,
0 otherwise, and the policy is trained with PPO over 7B and 13B readers (p. 4).
Training uses 60k annotated question–span pairs; the span annotations are the
paper's own, released with it (p. 4). Inference is unchanged from the baseline,
so the gain is not an inference-time cost (p. 5).

**experiments** — NaturalQuestions, HotpotQA and TriviaQA, against DPR +
FiD-large and against an answer-only reward ablation; exact match and a new
"evidence-correct EM" (p. 5). Table 3 (p. 6) carries the claim: +4.1 EM over
answer-only reward on HotpotQA and +2.8 on NQ, with evidence-correct EM up 11.3
on HotpotQA. TriviaQA is flat, within one point in both directions (p. 6).
Three seeds, standard deviation reported only in the appendix (p. 14).

**assumptions** — That span annotations exist or can be produced at 60k scale;
the paper does not report what happens below about 20k (p. 4). That one
contiguous span supports the answer — multi-hop answers needing two spans are
scored as if the first were sufficient (p. 3, footnote 2). That the retriever is
frozen: the reward never updates it (p. 3).

**limitations** — The authors state that the method needs span supervision and
that the gain on short-context datasets is unclear (p. 7). Not ruled out: the
gain may come from the annotation pass rather than the reward, since the
answer-only ablation was trained on the same data without the spans but with a
different label distribution (p. 6); and no result is reported beyond 13B, so
the claim that the failure mode is removed rather than reduced is untested at
scale.

**pages** — [1, 3, 4, 5, 6, 7, 14]
