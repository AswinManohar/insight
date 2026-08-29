# Insight RAG architecture

Retrieval and "Ask" are what make a highlight *findable* instead of write-only. This doc is the
source of truth for how retrieval works and **why**. Every important retrieval/RAG decision is
logged below with the question that led to it. Update the log in the same commit as the code.

Code: `mobile/src/data/repository.ts` (`search`, `related`, `ask`), `mobile/src/data/vectors.ts`,
`mobile/src/data/schema.ts` (FTS5), `mobile/src/ai/prompts.ts` (`ask` prompt).

## Pipeline (current)

```
save(clip)  ──► embed(text) ──► clips.embedding (all-MiniLM-L6-v2 int8 ONNX, 384-d, L2-norm)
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
themes      ──► greedy single-pass clustering at SIM_CLUSTER (vectors.cluster — NOT k-means;
                each clip joins the first centroid ≥ threshold, else starts one, so the result
                is order-dependent), named from the 3 most common shared tags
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
- **The query and the documents must always be embedded by the same model.** `search()` embeds the
  query at read time and compares it against vectors written at capture time; a mismatch produces
  noise rather than degraded ranking, and produces it silently. This is why swapping the embedder
  is never a config change — it is a migration that re-embeds the entire library — and why the
  harness↔device parity gate is worth its cost.
- **The embedding must never go stale.** Today only `clip.text` is embedded and text is immutable
  after capture, so the vector is write-once and this holds for free. The moment anything mutable
  enters the embedded string — a note, tags, an LLM summary — every write that touches those
  fields has to re-embed, and a test must prove it. `ClipDao.update()` persists whatever
  `embedding` it is given, so a missed re-embed fails silently rather than loudly.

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
  on-device vectors to >0.999 cosine on fixed strings. If they diverge, the harness numbers are
  fiction and calibration must happen on-device.
  *(Updated 2026-08-25: this said "ExecuTorch". The on-device runtime is now ONNX Runtime — see
  "ExecuTorch or ONNX on device?" below. The gate itself is unchanged and still binding.)*
- **Why:** these four constants are the difference between "related" being useful and being noise,
  and they cannot be eyeballed. The USE numbers were earned empirically; the MiniLM ones must be too.
- **Status:** placeholders in code, **recalibration still blocked** on a device. Partially
  confirmed 2026-08-25 by direct measurement (see "What embedder, exactly?"): a related
  question/passage pair scored ~0.25 and an unrelated pair ~0.06 under MiniLM, against the
  0.80 / 0.60 band USE produced. `SIM_FLOOR 0.62` would reject virtually everything.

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

### 2026-08-25 · "What embedder, exactly? `mobile/` only has the interface and a test fake."
- **Decision:** **`all-MiniLM-L6-v2`, int8 ONNX, 384-dim, mean-pooled, L2-normalised.** Pinned to
  the `Xenova/all-MiniLM-L6-v2` repo by sha256 on all five files, downloaded by
  `npm run models:fetch` into the git-ignored `mobile/models/`. Not git-lfs: 23 MB of weights
  should not be in every clone.
- **The property that matters:** Node and the device run **the same 23 MB file** through
  different ONNX runtimes, and share one pure-TypeScript WordPiece tokenizer
  (`src/ai/tokenizer.ts`) and one pooling function (`src/ai/pooling.ts`). Tokenizer parity is a
  Jest test against a fixture generated from transformers.js's `AutoTokenizer`, not a hope.
- **Why it matters this much:** an offline harness measuring retrieval quality is only meaningful
  if its vectors are the vectors the phone will produce. Different weights or a different
  tokenizer and every number is fiction.
- **Verified during design:** manual mean-pool over `AutoModel` output matches transformers.js's
  own `feature-extraction` pipeline at cosine 0.9999997; the hand-written tokenizer matches
  `AutoTokenizer` on 12 adversarial cases (accents, CJK, smart quotes, URLs, 100+ char words).
- **Also measured:** MiniLM's cosine band is nothing like USE's — a related question/passage pair
  ~0.25, unrelated ~0.06. This is direct evidence for the `SIM_*` entry above.
- **Rejected:** Universal Sentence Encoder (TF-only, no clean RN path); bge-small (better, 2× size
  — revisit if MiniLM's oblique-question recall is poor).
- **Status:** specified in `docs/superpowers/specs/2026-08-25-semantic-retrieval-eval-design.md`,
  planned in `docs/superpowers/plans/2026-08-25-semantic-retrieval-eval.md`. Not yet implemented.

### 2026-08-25 · "ExecuTorch or ONNX on device? And what about flutter_gemma?"
- **Decision:** **ONNX Runtime (`onnxruntime-react-native` 1.24.3)** on device, running the same
  `model_quantized.onnx` the Node harness runs. This **supersedes the ExecuTorch assumption**
  recorded in the `SIM_*` entry above, which predates this decision.
- **Why:** ONNX is the only option that gives byte-identical weights on both sides, which is the
  entire basis of trusting off-device numbers (see the entry above). Worth the hand-written
  tensor plumbing.
- **Rejected — `react-native-executorch` 0.9.3** (Software Mansion, actively maintained): ships
  `TextEmbeddingsModule` with a built-in `ALL_MINILM_L6_V2` preset and a native C++ HuggingFace
  tokenizer, which would delete our tokenizer and most of the device embedder. But its `.pte` is a
  *different export at different precision* — 90 MB XNNPACK / 45 MB CoreML against 23 MB int8
  ONNX — and its `tokenizer.json` is not byte-identical to the harness's. Parity would stop being
  a CI test and become a one-off device measurement. **Strong candidate if the ONNX plumbing
  proves painful**; reconsider then, not before.
- **Rejected — `flutter_gemma`:** a Dart plugin requiring `flutter >=3.44.0`. Insight is React
  Native; there is no path to it short of rewriting the app. Its nearest RN analogue,
  `react-native-llm-mediapipe`, is unmaintained since October 2024, and both target LLM
  *generation* rather than embedding.
- **Two risks accepted, both settled only on hardware:**
  1. `int64` inputs cross JSI as `BigInt64Array`. Low risk on inspection — ORT-RN reads
     `tensor.data.buffer` as a raw `ArrayBuffer` and memcpy's it, never doing BigInt arithmetic —
     but unproven until run. **Never narrow the inputs to `int32` to make it work:** the graph
     declares `int64`.
  2. `expo-asset` `localUri` resolution. iOS returns a percent-encoded `absoluteString` (must be
     `decodeURIComponent`-ed), and Android's `AssetModule.kt` returns a `file:` URI *unchanged*
     unless it starts with `file:///android_res/` — so a release-packaged asset arriving as
     `file:///android_asset/...` is a path inside the apk that `fopen` cannot open. **A dev build
     cannot catch this** (Metro serves over HTTP, so expo always copies to cache). A release-build
     check is a required step. Escape hatch if it fires: `InferenceSession.create` also accepts a
     `Uint8Array`.
- **Status:** adopted, not yet implemented.

### 2026-08-25 · "Should we use EmbeddingGemma-300m instead?"
- **Decision:** MiniLM ships. EmbeddingGemma-300m becomes a **Node-only comparison embedder** in
  the eval harness (`npm run eval -- --embedder=gemma`), never a device candidate.
- **Why not on device:** int8 ONNX is 309 MB and q4 197 MB against MiniLM's 23 MB, and this
  model's activations do not support fp16, so there is no cheap middle ground. Its weights use
  ONNX external data (`.onnx` + `.onnx_data`), which the expo-asset `require()` path cannot keep
  adjacent. Its tokenizer is SentencePiece over a 262K vocab (20 MB of JSON), so the pure-TS
  WordPiece tokenizer does not transfer and parity would need a unigram tokenizer written from
  scratch. It is under the Gemma Terms of Use, not Apache-2.0. Shipping it means building a
  download-on-first-run feature — worth doing only if the measured gap justifies it.
- **Also against it — query latency, not just download size:** the embedder runs on **both** sides
  of search. `search()` embeds the query on every call (`repository.ts:241`), so a forward pass is
  on the interactive hot path; the N cosines after it are free by comparison. EmbeddingGemma is
  24 transformer layers against MiniLM's 6, so this is a per-search cost paid forever, not a
  one-time install cost. Any adoption decision has to measure on-device search latency, not only
  recall.
- **Why measure it at all:** in Node the only cost is disk. It turns "is MiniLM good enough?" from
  a guess into a number, which is what a decision to build a 200 MB download feature should rest
  on. Deciding either way without that number is guessing.
- **Worth knowing:** it is asymmetric (queries take `"task: search result | query: "`, documents
  `"title: none | text: "`), pools inside the ONNX graph, handles 2048 tokens against MiniLM's
  256, and supports Matryoshka truncation — at 256 dims its vectors are *smaller* than MiniLM's
  384, so vector storage is not the obstacle; model size is.
- **Not evidence yet:** a single probe pair gave Gemma 0.352 gold / 0.150 noise against MiniLM's
  0.253 / 0.057. MiniLM's *ratio* is actually wider there. One pair proves nothing — this is
  exactly what the 450-question harness is for.
- **Revisit when:** a quantised build lands under ~50 MB, or the measured oblique-question gap
  justifies the download feature on its own.
- **Status:** decided; the comparison run is part of the eval plan.

### 2026-08-25 · "Do we need an embedder at all? Can't the LLM just read the whole corpus of notes?"
- **Decision:** keep the embedder — but for **related and themes**, not for the reason you would
  first reach for. Those two have no other implementation at all. Search is a weaker argument
  (an online LLM could do it) and book detection is a much weaker one (the LLM already does it).
- **What actually depends on embeddings** (`repository.ts`), in order of how load-bearing it is:
  1. **Related** — cosine over every clip (`related()`). The **sole** mechanism; there is no other
     implementation. All-pairs similarity; an LLM means O(n²) calls or re-stuffing the whole
     library on every view of a highlight.
  2. **Themes** — greedy clustering over every embedding (`themes()`). Also the sole mechanism.
  3. **Search** — the semantic channel, blended with FTS. *The only one an LLM could plausibly
     replace* — and only when online and in quota.
  4. **Book detection** — a **fallback, not the primary path**. `analyze()` asks the LLM first
     (and hands it the list of known books so it can reuse an exact title), then fuzzy-matches
     that title against known books as plain strings. `bookByEmbedding` is reached only when
     `base.title === "" || base.confidence < 0.5` — i.e. when the LLM was unavailable, returned
     nothing, or was unsure. Per the share-capture entry above it is further restricted to
     `kind='book'`, so it does not apply to web clips at all.
- **Correction (2026-08-25):** an earlier draft of this entry listed book detection first and
  described it as something "an LLM can't do". That was wrong — the LLM is the primary book/author
  detector and always has been. The embedder's genuinely irreplaceable jobs are **related** and
  **themes**; offline search is the third. Book-by-embedding only earns its keep on the
  degraded path, which the app is nonetheless required to support.
- **Note:** the docstring on `analyze()` still claims "either way we cross-check against existing
  books via embeddings". That is inaccurate — the cross-check is gated behind the confidence
  test. Left alone here; worth fixing when that function is next touched.
- **Why not "send the library to the LLM":** it breaks four stated invariants at once. Search,
  related, themes and capture must work **with no network**; the app must stay fully usable with
  **no LLM at all**; the cloud quota is ~30 calls/day, which one morning of searching would
  exhaust; and today only *the passage being analysed* leaves the device — uploading the whole
  library is a different product, not an optimisation.
- **The sharpest version of the question, and its answer:** the LLM already reads the page at
  capture and produces title, author, chapter, summary and tags — so why also embed? Because
  those are *per-passage* outputs, produced once, at capture, for one passage in isolation. The
  embedder answers *cross-passage* questions — which of my 3,000 highlights resemble this one,
  and what clusters do they form — which nothing in the capture pipeline computes and no single
  LLM call can, at any library size, without seeing every passage at once.
- **Where the idea is genuinely right:** for **Ask**, on a **small** library. At ~120 tokens per
  highlight (text + note + tags + title): 100 highlights ≈ 12k tokens and fits trivially; 1,000 ≈
  120k, fits but is slow and costly per query; 10,000 ≈ 1.2M and does not fit. So it works while
  the library is small and breaks as it grows — the opposite of when retrieval matters. It would
  also be strongest on exactly the **oblique** questions embeddings are worst at.
- **Consequence:** logged as **E6** below — a no-retrieval Ask baseline, to be measured once an
  LLM judge exists. Answer quality is explicitly out of scope for the chunk-granularity eval.
- **Status:** embedder retained. E6 parked.

### 2026-08-25 · "Should the embedding be recomputed when a note is added or edited?"
- **Today:** no, and that is correct — only `clip.text` is embedded, and text is immutable after
  capture. `Repository.update()` does `{ ...clip, bookId }`, carrying the existing embedding
  through untouched. There is no note-editing path in the repository yet; `note` is set at save.
- **The hazard:** `composite-whole` and `composite-sentence-max` in the chunk-granularity eval put
  the **note inside the vector**. If either wins, a note edit that does not re-embed leaves a
  stale vector, and nothing errors — search quietly degrades. `ClipDao.update()` persists whatever
  `embedding` it is handed, so the bug is silent by construction.
- **Decision:** if a `composite-*` strategy is adopted, adoption **must** ship together with:
  (a) a re-embed on every write that touches `text`, `note` or `tags`, not just a one-off
  backfill migration; (b) a test that edits a note and asserts the stored vector changed; and
  (c) a decision on whether tag edits also re-embed. If a text-only strategy wins, the embedding
  stays write-once and this whole class of bug stays impossible — a real point in its favour that
  the recall numbers alone will not show.
- **Cost is not the objection:** MiniLM on-device is milliseconds for a short passage. The risk is
  forgetting, not affording.
- **Status:** blocking condition recorded against adoption; nothing to do until the eval reports.

### 2026-08-25 · "Use BM25 for candidates, then rerank with embeddings? And retrieve on context — tags, notes?"
- **Decision (BM25):** measure it as its own channel now; **do not** adopt BM25-as-candidate-generator.
  Four arms added to the eval, each isolating one variable: `keyword-boolean-and` (what ships
  today), `bm25-and` (graded vs boolean), `bm25-or` (E1's stopword-strip + OR), `bm25-or-weighted`
  (column weighting). Reranking is deliberately deferred — measure the channels separately first.
- **Why not BM25-first:** first-stage recall is a hard ceiling; you cannot rerank what was never
  retrieved. The product thesis is *oblique* recall — "that bit about people quietly putting up
  with a life they never picked" against "The mass of men lead lives of quiet desperation" shares
  no content words. Demonstrated during planning against a real FTS5 index: that query returns
  **zero rows**, so an embedding reranker would have nothing to reorder. BM25-first would make the
  app weakest at the thing it exists to do.
- **And the performance argument does not apply at this size:** two-stage retrieval exists to
  avoid scoring millions of documents. 1,000 clips is 1.5 MB of vectors and ~384k multiply-adds —
  sub-millisecond. The query's forward pass (~10-30 ms) dominates search latency, not the cosine
  scan. Exhaustive scan is already optimal for a private single-user library; revisit past ~50k
  clips, and then as a **union** (BM25 top-k ∪ vector top-k), never BM25 alone.
- **What BM25 does buy, regardless:** production MATCHes all five FTS columns already
  (`dao.ts:191` has no column filter) but throws the ranking away — `search()` collapses any hit
  to a flat `+0.5`, so one rare-term match scores the same as five. FTS5's `bm25()` is built in and
  supports per-column weights. Replacing the boolean with a graded score is a clear win and is
  orthogonal to candidate generation.
- **Decision (contextual retrieval):** measure it, as two strategies — `contextual-whole` (one
  vector over book/author/chapter/tags/summary/note + passage) and `context-max` (separate passage
  and context vectors, max-pooled).
- **Why it is cheap here:** the published technique spends an extra LLM call per chunk to
  synthesise situating context. `Prompts.analyze` already returns title, author, chapter, summary
  and tags at capture, so Insight has that context for free. The **summary** is the interesting
  part — an oblique query often matches a plain-English restatement far better than it matches
  archaic passage prose.
- **The risk `context-max` exists to dodge:** every clip from one book shares the attribution
  line, so a single blended vector may drift toward encoding *which book* rather than *which
  idea* — which would degrade `related` and `themes` into "group by book". Keeping a clean
  passage vector alongside the context vector avoids that, and preserves a bare-text vector for
  book detection, which compares a not-yet-attributed capture against per-book centroids and
  would otherwise be comparing bare text to contextual strings.
- **Also note:** contextual embedding makes the vector depend on mutable, LLM-generated fields,
  so it is subject to the staleness invariant above.
- **Status:** both specified as eval arms; nothing adopted. Rerank arm parked for a follow-up.

### 2026-08-25 · "How do we decide chunk granularity without guessing?"
- **Question being answered:** should a highlight be one vector (whole text) or many (per
  sentence / per window) pooled by max? Everything else — FTS, tags, book bonus, reranking, the
  LLM — is out of scope and becomes a later delta on this baseline.
- **Decision:** measure it. Five strategies (`whole`, `sentence-max`, `window-max` 60/30,
  `composite-whole`, `composite-sentence-max`) over a frozen 150-highlight / 450-question
  library, scored on Recall@1, Recall@5, MRR and **separation** — mean(gold) − mean(top non-gold).
- **Why separation is in there:** max-pooling lifts every score, noise included. Recall alone
  would reward that. A strategy that improves Recall@5 while shrinking separation is winning by
  luck, not by discriminating, and this is the number that catches it.
- **Corpus:** 10 public-domain Gutenberg books (Meditations, Walden, On Liberty, Origin of
  Species, Pride and Prejudice, The Prince, Federalist Papers, Sherlock Holmes, Franklin's
  Autobiography, Tao Te Ching) plus **5 real modern essays** — Stratechery, Dan Luu, Ribbonfarm,
  A Smart Bear, Kalzumeus. Real modern prose rather than LLM pastiche, because that register is
  what share-capture will actually meet. Source text stays git-ignored; only short attributed
  quotes enter the fixture.
- **Verbatim is checked, not trusted:** every passage records its origin and `npm run eval:validate`
  asserts it is a whitespace-normalised substring of the downloaded source. An LLM writing 150
  "verbatim" passages is precisely the failure mode that would make the whole exercise fiction.
- **Held-out set:** 20 questions, generated **blind** — from passages stripped of their questions,
  tags and notes, by an agent that never sees the fixture — and machine-checked for vocabulary
  leakage. The owner had asked for these to be generated rather than hand-written; the honest
  consequence is that this detects overfitting to the question *set* but cannot detect a blind
  spot shared by whoever wrote both sets. Reported, never optimised against.
- **Regression guard:** `npm test` runs `whole` over a 20-highlight slice with the real weights and
  asserts Recall@5 ≥ a recorded baseline, so the embedder cannot silently rot. Skips loudly
  without `models/` so a fresh clone still passes.
- **Status:** run 2026-08-26. Results and the adopted strategy are the next entry.

### 2026-08-26 · "The chunk-granularity eval has run. What do we adopt?"
- **Scale:** 150 highlights / 450 questions over the frozen library, 11 arms (7 embedding, 4
  keyword), MiniLM int8 with the real weights. Reproduce with `npm run eval`.

**Headline — Recall@1 / Recall@5 / separation, all 450 questions:**

| arm | R@1 | R@5 | separation |
|---|---|---|---|
| contextual-whole | **0.633** | **0.833** | 0.058 |
| context-max | 0.602 | 0.804 | **0.093** |
| composite-whole | 0.540 | 0.731 | 0.063 |
| whole *(ships today)* | 0.513 | 0.713 | 0.067 |
| sentence-max | 0.511 | 0.713 | 0.064 |
| window-max | 0.513 | 0.702 | 0.059 |
| bm25-or | 0.482 | 0.591 | — |
| keyword-boolean-and *(ships today)* | 0.313 | 0.313 | — |

- **The spec's actual question is answered, and the answer is "it does not matter."** `whole`,
  `sentence-max` and `window-max` land within 0.2 points of each other on R@1 and within 1.1 on
  R@5. Chunk granularity is not where the retrieval quality is. **What you index matters far more
  than how you cut it** — adding the summary, tags and note is worth ~+12 points of R@1, roughly
  sixty times the spread across every chunking scheme tested.
- **But granularity does matter by length, and the two effects cancel.** On 1-sentence highlights
  `whole` beats `sentence-max` (R@5 0.739 vs 0.683); on 4+ sentence highlights `sentence-max`
  beats `whole` (0.770 vs 0.696, and R@1 0.541 vs 0.467). Max-pooling helps exactly when a
  passage holds more than one idea and hurts when it holds one, which is the mechanism you would
  predict. The overall wash is an artifact of our 4-3-3 length mix. **If real highlights skew
  long, revisit this** — the fixture's length distribution is doing the deciding, not the model.

- **Decision: adopt `context-max` — two vectors per highlight (bare passage, context block),
  max-pooled — not the higher-recall `contextual-whole`.** Three reasons, in order of weight:
  1. **`contextual-whole` wins recall while discriminating *worse* than what ships today**
     (separation 0.058 vs `whole`'s 0.067). It lifts the gold and the distractors together —
     precisely the failure mode separation was put in the eval to catch. `context-max` is the
     only arm that improves recall **and** separation (0.093, the best of any embedding arm).
     Without separation in the key we would have adopted the weaker arm on the strength of a
     recall table. That metric paid for itself here.
  2. **`contextual-whole` destroys the clean passage vector**, and three shipped features need
     one. `related`, `themes` and the `bookByEmbedding` fallback all ask "which passage is about
     the same *idea*" — folding the attribution line into the only vector makes every clip from
     one book drift toward every other, so `related` would start surfacing the same book instead
     of a resonance across books. That is the risk the arm was written to expose, and the
     separation number is consistent with it having fired.
  3. It costs 3.1 points of R@1 to buy both, and it is **better on lexical questions** (R@1 0.973
     vs 0.927) — `contextual-whole`'s prepended context measurably dilutes verbatim matching.
- **Cost:** this is E4. Schema migration, a second vector column, storage per highlight roughly
  doubles, and the context vector must be recomputed whenever the summary/tags/note change (see
  the "recomputed when a note is added" entry — the invariant now covers two vectors, not one).

- **Decision: replace the keyword channel's boolean-AND with OR'd terms (E1), confirmed.** What
  ships today scores **0.000 on paraphrase and 0.000 on oblique questions** — it contributes
  literally nothing on two-thirds of the question set, because one out-of-vocabulary word empties
  the result. `bm25-or` takes R@1 from 0.313 to 0.482 and is **perfect on lexical questions
  (1.000/1.000)**, beating every embedding arm there. The hybrid is genuinely complementary: BM25
  owns verbatim recall, embeddings own everything else.
- **Field weighting did not help.** `bm25-or-weighted` (text/summary/tags/note/source weighted
  10/3/5/1/4) is *worse* than flat `bm25-or` (R@1 0.467 vs 0.482). Not adopted; the weights were
  a guess and the guess was wrong.

- **Context precision and context recall are reported but uninformative, and we stopped trying to
  fix that.** With one relevant passage per question, ContextRecall@K collapses to Recall@K,
  AP@K to reciprocal rank, and CtxPrec@K to recall/K. We built TREC-style pooling (`npm run
  eval:pool`, union of top-6 across all 11 arms, gold hidden, candidates shuffled, summary/tags
  withheld from the judge) and ran one LLM judge over 30 questions to calibrate. It came back
  **conservative, not over-marking** — mean 1.10 relevant per question, 27 of 30 with exactly one.
  **We did not spend the remaining 8,147 judgements.** At 1.10 the metric stays degenerate, and
  the cause is upstream: the fixture brief said *"the question must be answerable by that passage
  alone; if another passage would answer it equally well, rewrite it."* We engineered
  multi-relevance out at authoring time and cannot annotate it back in. **Measuring context
  precision honestly needs a second question set written deliberately to have several valid
  answers** ("what did I save about solitude?") — a different fixture, not more judging. Until
  then these three columns stay in the output, visibly flagged, rather than being quietly dropped.

- **Known fixture defect, documented rather than fixed: adjacent passages.** 27 of 150 passages
  sit within 400 characters of another passage from the same source, 6 pairs literally
  consecutive; `aggregation-theory` has 9 of its 10 in two continuous runs because the essay has
  only ~2k characters of body prose. Their paraphrase/oblique questions are mutually ambiguous by
  construction, and the cosine>0.9 duplicate audit is blind to it — adjacent text is not
  near-duplicate text, it is one argument cut in two. **Measured cost: ~10 points of R@1 on the
  81 affected questions, and near-identical for every arm** (−9.9 for `whole`, −9.4 for
  `contextual-whole`), so it depresses the absolute numbers without biasing the comparison. The
  ranking above stands; treat the absolute recalls as a floor. `build-fixture.mjs` now emits a
  proximity **warning** — not a failure, because the short essays cannot supply ten passages 400
  characters apart and failing the build would make the 10-per-source design unsatisfiable.
- **Not done: the held-out set.** `fixtures/held-out.json` is still empty, so nothing here has
  been checked against blind-written questions. Every number above is measured on questions
  written with the passages in view, which is the condition under which overfitting to the
  question set would be invisible. This is the largest open caveat on the decision.

### 2026-08-26 · "So fuse the channels — RRF over context-max + bm25-or must beat either alone?"
- **Hypothesis:** the channels looked strongly complementary (bm25-or perfect on lexical,
  useless on oblique; embeddings the inverse), and the eval had only measured them separately —
  so reciprocal-rank fusion (Cormack 2009, K=60, fused on ranks to sidestep the cosine-vs-BM25
  units problem) should beat both. Four arms: RRF over `context-max`/`whole` + `bm25-or`, plus
  a BM25-truncated-to-3 variant and an embedding-weighted-3x variant.
- **Result: falsified.** Every fusion variant loses to `context-max` alone:

| arm | R@1 | R@5 | oblique R@5 | lexical R@5 |
|---|---|---|---|---|
| context-max *(no fusion)* | **0.602** | **0.804** | **0.613** | 0.993 |
| rrf(context-max+bm25-or) | 0.580 | 0.702 | 0.400 | 1.000 |
| rrf(…,bm@3) | 0.536 | 0.760 | 0.500 | 1.000 |
| rrf(…,emb*3) | 0.582 | 0.753 | 0.473 | 0.993 |

- **Why:** the complementarity was an illusion created by comparing BM25 against the *weak*
  embedding arms. `context-max` already scores 0.993 R@5 on lexical questions — indexing the
  context block largely closed the verbatim gap — so BM25 has almost nothing left to add
  (+0.007) and can only subtract elsewhere: on paraphrase/oblique it is wrong-but-confident,
  and rank fusion hands its wrong hits equal votes (oblique R@5 0.613 → 0.400). Truncating
  BM25 to its top 3 recovers some (0.500) but never enough; weighting the embedding 3x just
  converges back toward not fusing. RRF needs two channels that are both decent; here one is
  worthless on two-thirds of the query mix.
- **Decision:** the embedding channel with `context-max` ranks alone; **BM25 is not in the
  ranking path.** FTS5 stays for what rank fusion can't do — instant find-as-you-type and exact
  phrase/quote lookup — but its score does not vote on semantic search order. This also means
  the shipped `search()`'s current score-sum of both channels is likely *hurting* relative to
  pure embedding ranking; re-verify that specific shape before deleting the sum, since the eval
  fused on ranks, not scores. E2's "rerank on semantic+keyword" is amended accordingly.
- **Caveat:** the two variant arms were diagnostic probes evaluated on the same 450 questions —
  had one "won", it would have been tuned on the test set and would have needed the held-out
  set before adoption. Neither won, so no such debt was taken on. Reproduce: `npm run eval`
  (fusion arms are permanent residents of the report).

### 2026-08-27 · "The held-out set has run. Does the context win survive blind questions?"
- **Setup:** 20 questions written under the blind protocol — a fresh agent given only
  `{id, source, author, text}` (no questions, tags, notes or summaries), zero-content-word
  overlap machine-enforced (5 leaks caught and rewritten), 12 sources covered. All in the
  months-later, half-remembered register — the hardest, most oblique end of the query mix.
- **Result: the +12-point context win does NOT reproduce.** `contextual-whole` ties `whole` at
  R@1 0.500 and falls *below* it on R@5 (0.750 vs 0.800); plain `window-max` and
  `composite-whole` top the table at 0.900. `context-max` stays ≥ `whole` (R@5 0.850 vs 0.800)
  and keeps the best separation, but the large advantage is gone.
- **Read with both caveats:** n=20, so one question is 5 points and the arm ordering here is
  noise — but the main set's oblique gap (0.647 vs 0.493 R@5) predicted the context arms ~3
  questions ahead, and they came out behind. The direction is informative even though the
  magnitude is not.
- **Likely mechanism — the one the held-out set exists to detect:** the main set's questions and
  the summaries/tags were authored together, with the passages in view. Shared phrasing between
  a question and a summary flatters any arm that indexes the summary. Blind questions share
  vocabulary with neither, and most of the advantage evaporates. **Treat the main set's +12 as
  an upper bound inflated by question–summary coupling, not as the expected product gain.**
- **Decision impact on E4:** `context-max` remains the adopted shape — it never scores worse
  than `whole` on either set and is the only arm that improves separation — but the *expected*
  recall gain is now "somewhere between +1 and +12 points", not +12. The schema migration is
  still justified (the note/summary must be findable at all, which `whole` cannot do), just not
  by the headline number. Before investing further in context tuning, grow the held-out set:
  20 more blind questions costs an hour and would halve the noise on this comparison.
- **BM25 unchanged:** boolean-AND scores 0.000 on all 20 blind questions; `bm25-or` 0.550 R@5.
  The E1 conclusion is confirmed on questions nobody tuned against.

### 2026-08-28 · "Without an LLM answering, it isn't RAG yet. Evaluate the G."
- **Setup:** `npm run eval:generate` runs the exact `ask()` shape from `repository.ts` — top-6
  via the adopted `context-max`, the shipped prompt (600-char passage cap), temperature 0.3 —
  with **gemini-3.7-flash** (owner's choice) over the 20 blind held-out questions, plus an
  `everything` arm: all 150 highlights in the prompt, no retrieval (the E6 ceiling). Answers
  are frozen to `fixtures/answers/<model>.json`; a judge from a *different model family*
  (Claude) scored all 40 on answered-from-gold / faithful / cites-gold, with outside knowledge
  of these famous books counted as unfaithful. Judgements sit beside the answers as
  `<model>.judged.json`.
- **Result:**

| arm | answered from gold | faithful | cites gold |
|---|---|---|---|
| retrieved (ships) | 17/20 | 19/20 | 18/20 |
| everything (no retrieval) | 20/20 | 19/20 | 20/20 |

- **Generation is not the weak link.** Of the retrieved arm's 3 failures, 2 are retrieval
  misses that the model handled *honestly* — it said the highlights don't contain the answer
  instead of hallucinating one, which is exactly the behaviour the prompt demands. Only 1 of 40
  answers was a genuine generation failure (gold in context and cited, yet the model claimed
  the passage "cuts off mid-sentence" and refused to convey it). Faithfulness held at 19/20 in
  both arms; no answer leaked outside knowledge of the public-domain books.
- **E6 is real: on a 150-highlight library, no-retrieval beats retrieval** (20/20 vs 17/20) —
  every retrieved-arm failure traces to retrieval, none to the model drowning in context. The
  crossover point is where the library outgrows the context window or the cost budget; below
  it, sending everything is strictly better *except* for the privacy principle — "only the
  passage being analysed leaves the device" becomes "your entire library leaves the device on
  every question", which cannot ship silently (see E6's privacy gate). Decision: `ask()` keeps
  retrieval as the default shape; a whole-library mode is a product/privacy decision, not an
  engineering one, and is parked.
- **Answer-side chain is now measured end to end:** retrieval bounds RAG quality (18/20 gold-in-
  context → 17/20 answered), and the generator converts nearly everything retrieval gives it.
  Further gains come from retrieval, not from prompt or model work on the G.

### 2026-08-28 · "E4 implemented: the second vector ships"
- **What landed:** schema v2 adds `clips.ctxEmbedding` — the context block (title — author,
  chapter, tags, summary, note; empty fields omitted) embedded separately. `save()` writes it,
  `update()` recomputes it from what is being written (the never-stale invariant now covers two
  vectors), and `search()` scores `max(sim_text, sim_ctx)` — `context-max` as adopted.
  `related`/`themes`/`bookByEmbedding` still read only the passage vector, on purpose.
- **Migration:** v1 never set `PRAGMA user_version`, so version 0 is ambiguous between "fresh"
  and "existing v1". The migration therefore guards the ALTER on column presence
  (`pragma_table_info`), which is also what makes it idempotent. Tested against a seeded v1
  database: rows, blobs and tags survive, and the column appears exactly once.
- **Pre-v2 rows are not backfilled.** Their `ctxEmbedding` stays NULL and search falls back to
  the passage vector alone — old clips behave exactly as before, new/edited ones get the
  upgrade. A lazy backfill (embed on next edit, or a one-shot pass behind a progress spinner)
  is deferred until there is a real library to migrate.

### 2026-08-28 · "E1 implemented: the keyword channel stops dying on one missing word"
- **What landed:** `src/data/fts.ts` builds two FTS5 queries from a search. `ftsAllQuery` is
  the old behaviour (every term, prefix-matched, AND'd) and keeps the +0.5 bonus — a full
  match is exact lookup and must surface on its own. `ftsAnyQuery` ORs the non-stopword terms
  and is worth **+0.05, a tie-break only**: the RRF entry above showed BM25 voting on semantic
  order makes oblique queries worse, so a partial match may separate equals but never outranks
  a clearly stronger semantic hit (tested: a 0.05-cosine gap stays on top).
- **Why prefix `*` stays:** the production FTS table has no stemmer, so "stoic*" is what reaches
  "stoicism". The eval's `bm25-or` arm used porter stemming instead; adding that on device
  means rebuilding the virtual table, and prefix matching buys most of the same recall for free.
- **What it fixes:** before E1, "stoic gardening" against a clip containing only "stoicism"
  was zero keyword hits — one out-of-vocabulary word emptied the channel (0.000 on every
  paraphrase and oblique question, both question sets). Punctuation-only queries now yield ""
  and skip FTS instead of relying on a caught syntax error.

## Experiments to run (parked, in priority order)

Each needs a small fixture of real highlights + a handful of questions with expected hits,
so the change can be judged by rank, not by feel.

| # | Experiment | Hypothesis | Cost / risk |
|---|---|---|---|
| E1 | OR'd FTS tokens + stopword strip + per-token tag match | Questions stop zeroing the keyword channel; "crab computers?" finds note/tag mentions | Low; pure change in `ftsQuery` + tag test, no migration |
| E2 | Ask over-retrieves 20, reranks on semantic+keyword, no book/tag bonus, MMR dedupe | Better LLM context, fewer near-duplicate citations | Low; new pure fn in `vectors.ts` + `ask` |
| E3 | Composite embedding `text + summary + note + tags` | Notes/tags become semantically findable | Medium; migration + backfill re-embed, risk of note diluting passage vector |
| E4 | Separate note embedding (second vector column), max(sim_text, sim_note) | Same win as E3 without diluting the passage | Medium; schema + storage doubles vectors |
| — | *E3 and E4 are partly pre-answered by the chunk-granularity eval: `composite-whole` tests whether appending the note dilutes the passage vector, and `composite-sentence-max` tests the max-over-parts shape E4 proposes. Read those rows before running either as a separate experiment.* | | |
| E5 | Query expansion / HyDE pseudo-answer when online | Closer to the paper's "evidence prototype" | Adds a network call to Ask; must be optional |
| E6 | **No-retrieval Ask baseline** — when the whole library fits a token budget, skip retrieval and send everything | On a small library the LLM beats embedding retrieval outright, especially on oblique questions. Establishes the ceiling every retrieval strategy is chasing | Needs an LLM judge (answer quality, not rank). **Privacy-gated:** sending the whole library is a bigger disclosure than today's "only the passage being analysed" and cannot ship without the user being told plainly. Breaks past ~1k highlights |

### 2026-08-25 · "Where do RAG decisions get recorded?"
- **Decision:** This file. Every retrieval/RAG decision is logged here with the question that
  prompted it, in the same commit as the change.
- **Why:** Retrieval quality is the engineering that decides whether users like the app;
  the reasoning must survive across sessions and contributors.
