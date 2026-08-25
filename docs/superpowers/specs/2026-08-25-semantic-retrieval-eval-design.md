# Semantic retrieval evaluation: chunk granularity + synthetic library

Date: 2026-08-25 · Status: draft for review · Related: `docs/rag-architecture.md`

## Goal

Decide, with numbers, how a highlight should be represented for **semantic** retrieval:
one vector for the whole highlight, or many (per sentence / per window) pooled by max.
Everything else (FTS, tags, book bonus, reranking, the LLM) is out of scope; each of those
becomes a later experiment measured as a delta on top of this baseline.

## Non-goals

- Answer quality / what Ask sends to the LLM (needs an LLM judge; later).
- Storage-time chunking of long captures.
- Choosing the search *formula* — this only measures the embedding channel.

## Step 0 — a real embedder (prerequisite, also a product decision)

`mobile/` has only the `Embedder` interface and a test fake. The experiment needs the
**same weights and tokenizer** in Node and on device or the numbers are fiction.

Decision: **all-MiniLM-L6-v2, ONNX, int8-quantised (~23 MB), 384-dim, mean-pooled, L2-normalised.**

- Node (harness + Jest): `@huggingface/transformers` (transformers.js) running the ONNX model
  from a local `models/` directory — no network in tests.
- Device: `onnxruntime-react-native` with the same `.onnx` file bundled as an asset, plus a
  pure-TS WordPiece tokenizer (`src/ai/tokenizer.ts`) shared by both. Tokenizer parity is
  asserted by a test that compares token ids against a fixture produced by transformers.js.
- Both implement `Embedder`; `src/ai/onnxEmbedder.ts` is the only file importing
  onnxruntime-react-native (same rule as `engineNative.ts`).
- iOS and Android are both supported by onnxruntime-react-native; verify on both before
  calling it done.

Alternatives rejected: Universal Sentence Encoder (TF-only, no clean RN path); bge-small
(better quality, 2× size, revisit if MiniLM's oblique-question recall is poor).

## Strategies under test

All return whole highlights. `score(h, q)` is the highlight's rank key.

| id | vectors per highlight | score |
|---|---|---|
| `whole` | 1: full text | cos(q, v) |
| `sentence-max` | 1 per sentence | max over sentences |
| `window-max` | overlapping windows, 60 words, step 30 | max over windows |
| `composite-whole` | 1: text + "\n" + note | cos(q, v) |

Sentence splitting: `Intl.Segmenter('en', {granularity:'sentence'})` (Node 26 + Hermes both
have it). Windows split on whitespace.

## Metrics

Per strategy, over all questions:

- **Recall@1, Recall@5** — gold highlight at rank 1 / within top 5.
- **MRR** — mean of 1/rank of the gold highlight.
- **Separation** — mean(gold score) − mean(top non-gold score). Max-pool inflates every score;
  this catches a strategy that "wins" by lifting noise as well as signal.
- Broken down by question type (lexical / paraphrase / oblique) and by highlight length bucket
  (1 sentence, 2–3, 4+).

## Synthetic library (Option 1, LLM-generated once, checked in)

Sources: ~10 public-domain books from Project Gutenberg spanning genres (e.g. Meditations,
Walden, On Liberty, Origin of Species, Pride and Prejudice, The Prince, Federalist Papers
excerpts, Sherlock Holmes, Poor Richard's Almanack, Tao Te Ching translation), plus 3–4
modern-register essays written by the LLM in the style of a Substack/blog post so the corpus
isn't all 19th-century prose.

Generation prompt (run once with the cloud LLM, output reviewed by hand, then frozen):

For each book, pick **15 passages a real reader would highlight**, with an enforced length mix
per book: 5 × one sentence, 5 × 2–3 sentences, 5 × 4–8 sentences. For each passage produce:

```json
{
  "id": "walden-07",
  "book": "Walden", "author": "Henry David Thoreau",
  "text": "<verbatim passage>",
  "note": "<50% of passages: 1–2 sentence reader note in first person, else \"\">",
  "tags": ["solitude", "economy"],
  "questions": [
    { "type": "lexical",    "q": "<reuses distinctive words from the passage>" },
    { "type": "paraphrase", "q": "<same idea, no shared content words>" },
    { "type": "oblique",    "q": "<how a reader recalls it months later: 'that bit about…'>" }
  ]
}
```

≈150 highlights, ≈450 questions. Frozen as `mobile/src/eval/fixtures/library.json`.
Hand review checklist: passage is verbatim, question is answerable by *only* that passage
(no accidental duplicates across books), oblique questions genuinely avoid the passage's
vocabulary. Duplicates found by running `whole` and flagging any pair with cos > 0.9.

Held-out set: `fixtures/held-out.json`, 20 questions written by the owner in their own voice,
never used to tune anything; reported separately.

## Code layout

```
mobile/src/eval/
  chunkers.ts      splitSentences · splitWindows · pure, tested
  strategies.ts    Strategy = { name, index(h): Vec[], score(qv, vecs): number }
  metrics.ts       recallAtK · mrr · separation · pure, tested
  run.ts           loads fixture, embeds, runs all strategies, prints a markdown table
  fixtures/        library.json · held-out.json
  __tests__/       chunkers, metrics, strategies (with fake embedder), tokenizer parity
mobile/models/     all-MiniLM-L6-v2 onnx + tokenizer.json (git-lfs or downloaded by script)
```

`npm run eval` runs `run.ts` with the real model (slow, ~1 min). `npm test` runs only the
pure tests plus one **baseline guard**: `whole` on a 20-highlight slice with the real model,
asserting Recall@5 ≥ a number recorded when first run, so the embedder can't silently regress.

## Error handling

Harness is offline; a missing model file fails fast with the download command in the message.
Fixture validation (ids unique, every question has a gold id that exists) runs before scoring.

## Output

Results table appended to `docs/rag-architecture.md` under the decision log with the chosen
strategy and why; the strategy is then adopted in `repository.ts` in a follow-up task with its
own migration (multi-vector storage if max-pool wins).

## Open questions

- git-lfs vs download-script for the 23 MB model: default to a download script
  (`npm run models:fetch`) so the repo stays small; CI caches it.
- Whether `composite-whole` should also get a `composite-sentence-max` row. Add if cheap.
