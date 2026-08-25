# Insight RAG architecture

Retrieval and "Ask" are what make a highlight *findable* instead of write-only. This doc is the
source of truth for how retrieval works and **why**. Every important retrieval/RAG decision is
logged below with the question that led to it. Update the log in the same commit as the code.

Code: `mobile/src/data/repository.ts` (`search`, `related`, `ask`), `mobile/src/data/vectors.ts`,
`mobile/src/data/schema.ts` (FTS5), `mobile/src/ai/prompts.ts` (`ask` prompt).

## Pipeline (current)

```
save(clip)  ──► embed(text) ──► clips.embedding (MiniLM, L2-normalised)
            └─► FTS5 clips_fts(text, summary, tags, chapter, note)   [via triggers]

search(q)   ──► qv = embed(q)
            ──► ftsIds = clips_fts MATCH "tok1* tok2* ..."   (FTS5 default = AND)
            ──► per clip: score = relevance(cos(qv, emb))
                                + 0.5 if FTS hit
                                + 0.4 if a tag ⊂ query or query ⊂ tag
                                + 0.6 if book title/author ⊂ query
            ──► keep score ≥ 0.3, sort desc, top 50

ask(q)      ──► search(q).slice(0, 6) ──► 600 chars each ──► LLM (cloud) with [n] citations
            └─► no LLM / error: return the hits themselves with a plain-language reason

related(id) ──► cosine over all clips, keep > SIM_RELATED (0.78 — USE-era, PENDING recal), top k
themes      ──► k-means over embeddings (vectors.cluster), named from shared tags / summary
```

Fields and how they are searchable today:

| Field | Semantic (embedding) | Keyword (FTS5) | Bonus |
|---|---|---|---|
| highlight text | yes (only this is embedded) | yes | — |
| LLM summary | no | yes | — |
| user note | no | yes | — |
| tags | no | yes | +0.4 whole-query substring |
| book title / author | no | no | +0.6 substring |

## Invariants

- Search, related, themes and Ask-fallback work with **no network**. Only the Ask answer
  needs the LLM, and it degrades to "here are the hits".
- Core retrieval is pure TypeScript in `src/data/`, tested under Jest with `nodeDriver.ts`.
- Any change to what is embedded needs a migration + backfill and a test against seeded
  previous-version data (data loss is unacceptable).

## Decision log

Format: **date · question → decision · why · status**.

### 2026-08-25 · "Can arXiv 2608.03148 (Lightweight Chunk Selection for Mobile RAG) apply to our RAG?"
- **Decision:** Do not adopt the paper's trained selector. Adopt its *insight*
  (similarity ≠ evidence; rerank cheaply in embedding space before the LLM) as two untrained steps:
  (1) Ask over-retrieves (~20) then reranks on semantic+keyword only, dropping book/tag bonuses;
  (2) MMR-style diversification so near-duplicate highlights don't fill the context.
- **Why:** The paper needs the LLM's hidden states + MoE routing logits and a labelled
  training set. Our LLM is a remote API, our on-device model is an embedder, the library is
  private and tiny. Its goal (one chunk under a memory budget) isn't our constraint.
  Query expansion / HyDE-style pseudo-answers deferred: adds a network call to an offline path.
- **Status:** proposed, not implemented.

### 2026-08-25 · "How are tags, the highlight and the user's note handled? What does 'is there anything I highlighted about crab computers?' return? Which tag wins, philosophy or technology?"
- **Findings:** Only the highlight text is embedded; summary/note/tags are keyword-only.
  Natural-language questions defeat FTS because FTS5 ANDs every token (`Is* there* any* …`),
  so the +0.5 keyword bonus effectively never fires for questions, and the tag bonus only
  fires when the *whole query* contains the tag. Tags never order results — a flat +0.4 only.
  Prefix matching is one-way: `computers*` does not match "computer".
- **Decision (proposed):**
  1. Embed a composite `text + summary + note + tags` so notes and tags are semantically
     searchable; re-embed on note/tag edit; migration + backfill.
  2. FTS: strip stopwords, OR the tokens (rank by match count), match tags per token.
  3. Ask reranks without the book-title bonus (see previous entry).
- **Why:** The user expects *everything they wrote* to be findable by meaning, not by exact
  word. Tag precedence is not a goal — relevance to the question is.
- **Decision (2026-08-25, final for now):** keep embedding **only the highlight text**. The
  passage is the primary signal and the fewest moving parts wins until we have evidence.
  Summary/note/tags stay keyword-only via FTS5. Nothing changes in code.
- **Status:** current behaviour kept. Options 1–3 above are parked in *Experiments to run*.

### 2026-08-25 · "The RN port switches USE → MiniLM. Are the four SIM_* thresholds still valid?"
- **Findings:** No. `SIM_FLOOR 0.62`, `SIM_RELATED 0.78`, `SIM_CLUSTER 0.78`, `SIM_SAME_BOOK 0.85`
  were hand-calibrated to Universal Sentence Encoder's compressed ~0.55–1.0 cosine band. MiniLM's
  distribution is much wider (unrelated text sits far lower), so every one of these is wrong under
  the new model. They govern search's floor, "related", themes clustering and book-snapping
  simultaneously — one model swap silently changes all four features at once.
- **Decision:** carry the values over as *placeholders only*, with a prominent warning comment in
  `repository.ts`, and re-derive them from measured data in Phase 4 rather than guessing. Build a
  calibration harness that embeds a labelled corpus (unrelated / related / same-book /
  near-duplicate pairs) and reads each threshold off the observed distribution.
- **Gate:** before trusting any harness number, assert the harness's MiniLM vectors match the
  on-device ExecuTorch vectors to >0.999 cosine on fixed strings. If they diverge, the harness
  numbers are fiction and calibration must happen on-device.
- **Why:** these four constants are the difference between "related" being useful and being noise,
  and they cannot be eyeballed. The USE numbers were earned empirically; the MiniLM ones must be too.
- **Status:** placeholders in code, **recalibration blocked** on a device + ExecuTorch reinstall.

### 2026-08-25 · "Share capture adds tweets and web clips. What does that do to book detection?"
- **Findings:** `bookByEmbedding` groups every clip that has a source id and an embedding, takes
  each source's centroid, and snaps a new passage to the nearest one above `SIM_SAME_BOOK`. Once
  tweets and web articles become sources, they enter those centroids and compete with books.
- **Decision:** restrict book-snapping by embedding to `kind='book'`. Web and app clips
  find-or-create their source by `(kind, author-or-domain)` instead, never by embedding similarity.
- **Why:** book detection exists to recognise *which physical book a photographed page came from*.
  A tweet centroid has no business competing in that comparison, and letting it in would degrade
  the one inference that is hardest to get right.
- **Status:** specified in `docs/superpowers/specs/2026-08-25-share-capture-rn-design.md`,
  not yet implemented.

## Experiments to run (parked, in priority order)

Each needs a small fixture of real highlights + a handful of questions with expected hits,
so the change can be judged by rank, not by feel.

| # | Experiment | Hypothesis | Cost / risk |
|---|---|---|---|
| E1 | OR'd FTS tokens + stopword strip + per-token tag match | Questions stop zeroing the keyword channel; "crab computers?" finds note/tag mentions | Low; pure change in `ftsQuery` + tag test, no migration |
| E2 | Ask over-retrieves 20, reranks on semantic+keyword, no book/tag bonus, MMR dedupe | Better LLM context, fewer near-duplicate citations | Low; new pure fn in `vectors.ts` + `ask` |
| E3 | Composite embedding `text + summary + note + tags` | Notes/tags become semantically findable | Medium; migration + backfill re-embed, risk of note diluting passage vector |
| E4 | Separate note embedding (second vector column), max(sim_text, sim_note) | Same win as E3 without diluting the passage | Medium; schema + storage doubles vectors |
| E5 | Query expansion / HyDE pseudo-answer when online | Closer to the paper's "evidence prototype" | Adds a network call to Ask; must be optional |

### 2026-08-25 · "Where do RAG decisions get recorded?"
- **Decision:** This file. Every retrieval/RAG decision is logged here with the question that
  prompted it, in the same commit as the change.
- **Why:** Retrieval quality is the engineering that decides whether users like the app;
  the reasoning must survive across sessions and contributors.
