# Semantic Retrieval Evaluation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decide with numbers **what to index and how to rank it** — whether a highlight should be one vector or many (max-pooled), whether the LLM-generated context (summary, tags, chapter, book) belongs in the index, and how far the keyword channel alone gets you — by building a real MiniLM embedder that runs identically in Node and on device, plus a frozen synthetic library of ~150 highlights and ~450 questions to measure against.

**Architecture:** A real embedder first — `all-MiniLM-L6-v2` int8 ONNX, 384-dim, mean-pooled, L2-normalised. Node and device share one pure-TypeScript WordPiece tokenizer (`src/ai/tokenizer.ts`) and one pure pooling function (`src/ai/pooling.ts`); they differ only in which ONNX runtime executes the graph (`@huggingface/transformers` in Node, `onnxruntime-react-native` on device). On top of that sits `src/eval/` — pure `chunkers`, `metrics` and `strategies` modules plus a `run.ts` harness that embeds every unique string once, scores five strategies over a checked-in fixture library, and prints a markdown table. `EmbeddingGemma-300m` rides along as a **Node-only** second embedder so the same harness also measures how much quality the shipping model costs.

**Tech Stack:** TypeScript, Node 26, Jest + ts-jest, `@huggingface/transformers@4.2.0` (dev only), `onnxruntime-react-native@1.24.3`, `expo-asset`, `tsx` (dev only), `Intl.Segmenter`.

**Two questions, one harness.** The spec asks which chunk granularity wins. Running the same fixture through a much stronger embedder costs nothing in Node and answers a second question the project will otherwise have to guess at: whether MiniLM is good enough. EmbeddingGemma-300m cannot ship today — 197–309 MB of weights, ONNX external data files, a SentencePiece tokenizer over a 262K vocab, and the Gemma Terms of Use instead of Apache-2.0 — but it establishes the ceiling those costs would be buying. See the Task 12 decision record.

**Spec:** `docs/superpowers/specs/2026-08-25-semantic-retrieval-eval-design.md`

**Branch:** work on the current `rn-port` branch, or create `feature/retrieval-eval` from it.

---

## Global Constraints

- Everything under `mobile/src/ocr/`, `mobile/src/data/`, `mobile/src/ai/` and `mobile/src/eval/` must import nothing from `react-native` or a native module, **except** `src/ai/onnxEmbedder.ts`, which is the only file allowed to import `onnxruntime-react-native` (same rule as `engineNative.ts` / `opSqliteDriver.ts`). `src/ai/tokenizer.ts` and `src/ai/pooling.ts` are pure and must stay so: they take the vocabulary as an argument and never touch the filesystem.
- `src/eval/` is harness-only. Nothing in `src/` outside `src/eval/` may import from it, and nothing in `src/eval/` is reachable from the app entry point. `@huggingface/transformers` may only be imported from `src/eval/` and `scripts/`.
- **EmbeddingGemma is Node-only and never ships.** `src/eval/gemmaEmbedder.ts` is the only file that touches it; no device code, no `models/` entry, no app dependency. Its weights live in the git-ignored `mobile/.hf-cache/` and are fetched on demand by `npm run eval:gemma-fetch`, never by `npm test`.
- Exact model identity — any drift here makes every number in this plan fiction:
  - Repo: `Xenova/all-MiniLM-L6-v2` on huggingface.co.
  - Files and sha256 (verified 2026-08-25):
    - `onnx/model_quantized.onnx` — 22,972,370 bytes — `afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1`
    - `tokenizer.json` — 711,661 bytes — `da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0`
    - `tokenizer_config.json` — 366 bytes — `9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3`
    - `config.json` — 650 bytes — `7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7`
    - `vocab.txt` — 231,508 bytes — `07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3`
  - Model shape: `hidden_size` 384, 6 layers, `vocab_size` 30522, ONNX inputs `input_ids` / `attention_mask` / `token_type_ids` (all `int64`), output `last_hidden_state` with dims `[1, seqLen, 384]`.
  - Tokenizer settings: `do_lower_case: true`, `strip_accents: null` (→ strip, because lowercasing is on), `tokenize_chinese_chars: true`, `[UNK]`=100, `[CLS]`=101, `[SEP]`=102, `[PAD]`=0.
  - **Truncation is 256 tokens including `[CLS]`/`[SEP]`** — matching sentence-transformers' `max_seq_length` for this model, not the tokenizer's 512. Both runtimes must truncate identically.
- `mobile/models/` is **git-ignored and downloaded**, never committed and never git-lfs. `npm run models:fetch` must be run once per machine *before* `npm run eval`, `npm test`'s baseline guard, or any `expo run:*` build (the device bundle `require()`s the `.onnx` file, so Metro fails without it).
- npm 11 on this machine gates install scripts behind `allowScripts` in `package.json` (see the existing `@shopify/react-native-skia` / `protobufjs` entries). New dependencies with postinstall scripts must be approved there or their native binaries never install.
- `npm test` must keep working on a fresh clone with no `models/`. The baseline guard therefore **skips loudly** (`console.warn`) when the model is absent rather than failing. Everything else in `npm test` stays pure and device-free.
- Every exported function gets a test that would fail if the behaviour broke. `npx tsc --noEmit` must pass at the end of every task.
- No stray `console.log`. `console.warn` on a genuine fallback or skip is fine.
- Commit after every task. Author: AswinManohar <aswinbio@gmail.com>. **No** Claude co-author trailer.

## Deviations from the spec (deliberate, with reasons)

1. **`Strategy.chunks(h): string[]` instead of `index(h): Vec[]`.** Strategies stay pure and synchronous — no embedder dependency, testable with plain strings — and the runner can embed the union of all strategies' chunks *once*. `whole`/`composite-whole` and `sentence-max`/`composite-sentence-max` overlap heavily on notes-free highlights, so this roughly halves the embedding work.
2. **The Node embedder uses the shared TS tokenizer, not transformers.js's tokenizer.** The spec's parity requirement is "same weights and tokenizer". Feeding our own token ids into `AutoModel` means Node and device share the tokenizer *code path*, and the only remaining difference is the ONNX runtime. Tokenizer correctness is then pinned separately by a fixture generated from transformers.js's `AutoTokenizer`. Verified during planning: manual mean-pool over `AutoModel` output matches the `feature-extraction` pipeline at cosine 0.9999997.
3. **Verbatim checking is programmatic, not just hand review.** Each fixture passage records its origin (Gutenberg id or essay URL); `npm run eval:validate` asserts the passage is a whitespace-normalised substring of the locally downloaded source text. Hand review still covers "is this question answerable by only this passage".
4. **`composite-sentence-max` is included** (the spec's open question — it costs one line, because `composite()` is already a function).
5. **Modern-register sources are five real essays, not LLM-written pastiche** (owner's instruction, 2026-08-25): Stratechery, Dan Luu, Ribbonfarm, A Smart Bear, Kalzumeus. Real modern prose is what the app will actually meet via share-capture. Corpus text stays git-ignored; only short attributed quotes enter the fixture.
6. **15 sources × 10 passages instead of ~13 sources × 15**, keeping the spec's ~150 highlights / ~450 questions total while widening genre spread. Length mix per source: 4 × one sentence, 3 × 2–3 sentences, 3 × 4–8 sentences.
7. **The held-out questions are generated under a blind protocol, not written by the owner** (owner's instruction, 2026-08-25). The spec wanted a different author; this substitutes process independence for author independence — the writer sees passages only, never the fixture's questions, and the result is machine-checked for vocabulary leakage. Task 11 Step 6 states plainly what this can and cannot catch.
8. **EmbeddingGemma-300m is added as a Node-only comparison embedder** (owner's question, 2026-08-25). The spec scopes Step 0 to one embedder; measuring a second costs one file and a command-line flag, and turns "is MiniLM good enough?" from a guess into a number. It is explicitly *not* a device candidate — see the Task 12 decision record for the size, tokenizer, external-data and licence reasons.
9. **A BM25 keyword channel is measured alongside the embedding channel** (owner's instruction, 2026-08-25). The spec scopes the eval to the embedding channel only. Four arms are added — `keyword-boolean-and` (exactly what ships today), `bm25-and`, `bm25-or`, `bm25-or-weighted` — each isolating one variable, so "would BM25 alone do?" is answered by the oblique-question row rather than argued. Verified during planning: `node:sqlite` ships FTS5 with `bm25()` and per-column weights, so this costs no new dependency. **Reranking (BM25 candidates → embedding rerank) is deliberately NOT in this plan** — measure the channels separately first, then add the two-stage arm.
10. **Contextual retrieval is measured** (owner's instruction, 2026-08-25): two new strategies, `contextual-whole` (one vector over book/author/chapter/tags/summary/note + passage) and `context-max` (separate passage and context vectors, max-pooled). The published technique spends an extra LLM call per chunk to synthesise situating context; Insight's `Prompts.analyze` already returns exactly that at capture, so the expensive half is already paid for. The fixture gains `summary` and `chapter` to make this measurable. `context-max` exists because `contextual-whole` risks every clip in a book drifting together on the shared attribution line — which would corrupt `related` and `themes`.
11. **`npm run eval` runs through `tsx`.** Node 26's native type stripping requires explicit `.ts` extensions on relative imports, which would conflict with the extensionless style the Jest suite uses. `tsx` is dev-only and never ships.

## Sources (all URLs verified reachable 2026-08-25)

Public domain, `https://www.gutenberg.org/cache/epub/<id>/pg<id>.txt`:

| id | Title | Author |
|---|---|---|
| 2680 | Meditations | Marcus Aurelius |
| 205 | Walden | Henry David Thoreau |
| 34901 | On Liberty | John Stuart Mill |
| 2009 | The Origin of Species | Charles Darwin |
| 1342 | Pride and Prejudice | Jane Austen |
| 1232 | The Prince | Niccolò Machiavelli |
| 1404 | The Federalist Papers | Hamilton, Madison, Jay |
| 1661 | The Adventures of Sherlock Holmes | Arthur Conan Doyle |
| 20203 | The Autobiography of Benjamin Franklin | Benjamin Franklin |
| 216 | Tao Te Ching | Laozi (Legge translation) |

Modern essays:

| Title | Author | URL |
|---|---|---|
| Aggregation Theory | Ben Thompson | https://stratechery.com/2015/aggregation-theory/ |
| Everything is broken | Dan Luu | https://danluu.com/everything-is-broken/ |
| The Gervais Principle | Venkatesh Rao | https://www.ribbonfarm.com/2009/10/07/the-gervais-principle-or-the-office-according-to-the-office/ |
| Product/Market Fit | Jason Cohen | https://longform.asmartbear.com/product-market-fit/ |
| Salary Negotiation | Patrick McKenzie | https://www.kalzumeus.com/2012/01/23/salary-negotiation/ |

## File structure

```
mobile/
  scripts/
    fetch-models.mjs             downloads + checksums the model, writes models/vocab.json
    gen-tokenizer-fixture.mjs    one-shot: transformers.js AutoTokenizer -> parity fixture
    fetch-corpus.mjs             downloads Gutenberg texts + essay HTML into eval-corpus/
  models/                        GIT-IGNORED. Xenova/all-MiniLM-L6-v2/... + vocab.json
  .hf-cache/                     GIT-IGNORED. EmbeddingGemma, harness-only, fetched on demand
  eval-corpus/                   GIT-IGNORED. <slug>.txt per source, for verbatim checking
  metro.config.js                NEW. adds 'onnx' to resolver.assetExts
  src/ai/
    tokenizer.ts                 pure BERT WordPiece: buildVocab · basicTokenize · encode
    pooling.ts                   pure meanPool over last_hidden_state -> normalised Float32Array
    onnxEmbedder.ts              device Embedder. ONLY file importing onnxruntime-react-native
  src/eval/
    modelPaths.ts                where the model lives · isModelPresent · missingModelMessage
    embedderPair.ts              EmbedderPair (query/document) · symmetricPair · truncateTo
    nodeEmbedder.ts              MiniLM Embedder over @huggingface/transformers AutoModel
    gemmaEmbedder.ts             EmbeddingGemma-300m, Node-only comparison embedder
    chunkers.ts                  splitSentences · splitWindows
    metrics.ts                   rankOf · recallAtK · mrr · separation
    fixture.ts                   EvalHighlight types · validateLibrary · verbatim helpers
    strategies.ts                Strategy + the seven strategies · composite · contextual
    bm25.ts                      keyword channel: buildFtsQuery · Bm25Index · BM25_ARMS
    run.ts                       the harness. `npm run eval`
    fixtures/library.json        FROZEN. ~150 highlights, ~450 questions
    fixtures/held-out.json       20 blind-written questions, reported never tuned against
    __tests__/                   chunkers · metrics · fixture · strategies · nodeEmbedder · baseline
```

---

### Task 1: Model assets and `npm run models:fetch`

Everything downstream needs the exact weights on disk. This task installs the dev toolchain, writes the fetch script with checksum verification, and gives the rest of the codebase one place to ask "where is the model, and is it there?".

**Files:**
- Create: `mobile/scripts/fetch-models.mjs`
- Create: `mobile/src/eval/modelPaths.ts`
- Create: `mobile/src/eval/__tests__/modelPaths.test.ts`
- Modify: `mobile/package.json`
- Modify: `mobile/.gitignore`

**Interfaces:**
- Produces: `MODEL_ID = "Xenova/all-MiniLM-L6-v2"`, `modelsRoot(): string`, `modelDir(): string`, `vocabJsonPath(): string`, `isModelPresent(): boolean`, `missingModelMessage(): string`. Tasks 3, 11 and 12 use these.
- Produces: `mobile/models/Xenova/all-MiniLM-L6-v2/{config.json,tokenizer.json,tokenizer_config.json,vocab.txt,onnx/model_quantized.onnx}` and `mobile/models/vocab.json`.

- [ ] **Step 1: Add dev dependencies and npm scripts**

In `mobile/package.json`, add to `devDependencies`:

```json
    "@huggingface/transformers": "4.2.0",
    "tsx": "^4.23.12"
```

and to `scripts`:

```json
    "models:fetch": "node scripts/fetch-models.mjs",
    "eval": "tsx src/eval/run.ts"
```

- [ ] **Step 2: Install, approving the new install scripts**

```bash
cd mobile && npm install
```

npm 11 will print a `npm warn install-scripts` block listing packages whose postinstall was blocked — expect `onnxruntime-node`, `sharp` and `esbuild`. **Copy the exact `name@version` strings npm printed** into the existing `allowScripts` object in `package.json` (do not guess the versions; they must match what npm resolved), for example:

```json
  "allowScripts": {
    "@shopify/react-native-skia@2.6.2": true,
    "@firebase/util@1.15.2": true,
    "protobufjs@7.6.5": true,
    "onnxruntime-node@1.24.3": true,
    "sharp@0.34.5": true,
    "esbuild@0.28.0": true
  }
```

Then re-run `npm install`. Verify the native binding actually landed:

```bash
cd mobile && node -e "const t=require('@huggingface/transformers'); console.log(typeof t.AutoModel, typeof t.Tensor)"
```

Expected: `function function`. If it throws about a missing `.node` binary, the `allowScripts` entry for `onnxruntime-node` is wrong.

- [ ] **Step 3: Git-ignore the downloaded artefacts**

Append to `mobile/.gitignore`:

```
# downloaded ML model + eval corpus (see npm run models:fetch / eval:corpus)
models/
eval-corpus/
```

- [ ] **Step 4: Write the fetch script**

Create `mobile/scripts/fetch-models.mjs`:

```js
// Downloads all-MiniLM-L6-v2 (int8 ONNX) into mobile/models/ and verifies it byte-for-byte.
// The model is deliberately NOT in git: 23 MB of weights would bloat every clone. Run once
// per machine before `npm run eval`, `npm test`'s baseline guard, or any expo build.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODEL_ID = 'Xenova/all-MiniLM-L6-v2'
const BASE = `https://huggingface.co/${MODEL_ID}/resolve/main`

// Pinned so a silent upstream re-quantisation can never change our numbers.
const FILES = [
  { path: 'onnx/model_quantized.onnx', size: 22972370, sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1' },
  { path: 'tokenizer.json', size: 711661, sha256: 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0' },
  { path: 'tokenizer_config.json', size: 366, sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3' },
  { path: 'config.json', size: 650, sha256: '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7' },
  { path: 'vocab.txt', size: 231508, sha256: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3' },
]

const sha = (buf) => createHash('sha256').update(buf).digest('hex')

async function ensure(file) {
  const dest = join(ROOT, 'models', MODEL_ID, file.path)
  try {
    const buf = await readFile(dest)
    if (buf.length === file.size && sha(buf) === file.sha256) {
      console.log(`ok    ${file.path}`)
      return buf
    }
    console.log(`stale ${file.path} (re-downloading)`)
  } catch {
    // not there yet
  }
  console.log(`get   ${file.path}`)
  const res = await fetch(`${BASE}/${file.path}`)
  if (!res.ok) throw new Error(`GET ${file.path} failed: ${res.status} ${res.statusText}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length !== file.size || sha(buf) !== file.sha256) {
    throw new Error(
      `${file.path} does not match the pinned checksum.\n` +
        `  expected ${file.size} bytes / ${file.sha256}\n` +
        `  got      ${buf.length} bytes / ${sha(buf)}\n` +
        `Upstream changed. Do NOT proceed: every eval number is calibrated to these weights.`,
    )
  }
  await mkdir(dirname(dest), { recursive: true })
  await writeFile(dest, buf)
  return buf
}

// vocab.json is a plain array of tokens (index === token id). Both runtimes load the same
// shape: Node reads vocab.txt, the device bundle require()s this JSON (Metro handles .json,
// and a 231 KB .txt would need asset-extension plumbing for no benefit).
async function writeVocabJson(vocabTxt) {
  const lines = vocabTxt.toString('utf8').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  if (lines.length !== 30522) throw new Error(`vocab.txt has ${lines.length} tokens, expected 30522`)
  await writeFile(join(ROOT, 'models', 'vocab.json'), JSON.stringify(lines))
  console.log(`wrote models/vocab.json (${lines.length} tokens)`)
}

const byPath = {}
for (const f of FILES) byPath[f.path] = await ensure(f)
await writeVocabJson(byPath['vocab.txt'])
const onnx = await stat(join(ROOT, 'models', MODEL_ID, 'onnx/model_quantized.onnx'))
console.log(`\nmodel ready: ${(onnx.size / 1e6).toFixed(1)} MB at models/${MODEL_ID}`)
```

- [ ] **Step 5: Run the fetch script**

```bash
cd mobile && npm run models:fetch
```

Expected: five `get`/`ok` lines, `wrote models/vocab.json (30522 tokens)`, `model ready: 23.0 MB`. Run it a second time — every line should now say `ok` and it should finish in under a second.

- [ ] **Step 6: Write the failing test for the path helpers**

Create `mobile/src/eval/__tests__/modelPaths.test.ts`:

```ts
import { MODEL_ID, isModelPresent, missingModelMessage, modelDir, vocabJsonPath } from "../modelPaths"

describe("modelPaths", () => {
    it("points at the pinned model repo", () => {
        expect(MODEL_ID).toBe("Xenova/all-MiniLM-L6-v2")
        expect(modelDir().endsWith("models/Xenova/all-MiniLM-L6-v2")).toBe(true)
        expect(vocabJsonPath().endsWith("models/vocab.json")).toBe(true)
    })

    it("tells the reader exactly how to fix a missing model", () => {
        const m = missingModelMessage()
        expect(m).toContain("npm run models:fetch")
        expect(m).toContain("models/vocab.json")
    })

    it("reports the model as present once it has been fetched", () => {
        // The harness is offline-by-design; this asserts the check agrees with the filesystem.
        const fs = require("node:fs") as typeof import("node:fs")
        expect(isModelPresent()).toBe(fs.existsSync(vocabJsonPath()))
    })
})
```

- [ ] **Step 7: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/modelPaths.test.ts
```

Expected: FAIL — `Cannot find module '../modelPaths'`.

- [ ] **Step 8: Implement `modelPaths.ts`**

Create `mobile/src/eval/modelPaths.ts`:

```ts
/**
 * Where the MiniLM weights live and whether they are there. Harness-only: nothing in the app
 * bundle imports this (the device gets the model as a Metro asset instead, see onnxEmbedder.ts).
 */
import { existsSync } from "node:fs"
import { join } from "node:path"

export const MODEL_ID = "Xenova/all-MiniLM-L6-v2"

/** `mobile/models`, resolved from this file rather than cwd so it works from any directory. */
export function modelsRoot(): string {
    return join(__dirname, "..", "..", "models")
}

export function modelDir(): string {
    return join(modelsRoot(), MODEL_ID)
}

export function vocabJsonPath(): string {
    return join(modelsRoot(), "vocab.json")
}

export function vocabTxtPath(): string {
    return join(modelDir(), "vocab.txt")
}

export function onnxPath(): string {
    return join(modelDir(), "onnx", "model_quantized.onnx")
}

export function isModelPresent(): boolean {
    return existsSync(onnxPath()) && existsSync(vocabJsonPath())
}

/** Fail fast with the command that fixes it — the harness never downloads anything itself. */
export function missingModelMessage(): string {
    return (
        `MiniLM weights not found under ${modelsRoot()} ` +
        `(expected onnx/model_quantized.onnx and models/vocab.json).\n` +
        `Run:  cd mobile && npm run models:fetch`
    )
}
```

Note: `__dirname` works because Jest and `tsx` both run this as CommonJS/transpiled code. `modelsRoot()` resolves to `mobile/models` from `mobile/src/eval/`.

- [ ] **Step 9: Run the tests and the type check**

```bash
cd mobile && npx jest src/eval/__tests__/modelPaths.test.ts && npx tsc --noEmit
```

Expected: 3 passed, no type errors.

- [ ] **Step 10: Commit**

```bash
cd mobile && git add package.json package-lock.json .gitignore scripts/fetch-models.mjs src/eval/modelPaths.ts src/eval/__tests__/modelPaths.test.ts
git commit -m "eval: fetch and pin all-MiniLM-L6-v2 int8 ONNX weights"
```

---

### Task 2: Shared pure-TypeScript WordPiece tokenizer

Node and the device must produce **identical token ids** or the whole experiment measures runtime differences instead of chunking strategies. This is a from-scratch BERT tokenizer, pinned by a fixture generated from transformers.js's own `AutoTokenizer`.

**Files:**
- Create: `mobile/scripts/gen-tokenizer-fixture.mjs`
- Create: `mobile/src/ai/__tests__/fixtures/tokenizer-parity.json` (generated, committed)
- Create: `mobile/src/ai/tokenizer.ts`
- Create: `mobile/src/ai/__tests__/tokenizer.test.ts`

**Interfaces:**
- Consumes: `models/vocab.txt` and `models/vocab.json` from Task 1.
- Produces: `buildVocab(tokens: string[]): Vocab`, `basicTokenize(text: string): string[]`, `encode(vocab: Vocab, text: string, maxTokens?: number): number[]`, `MAX_TOKENS = 256`, `type Vocab = Map<string, number>`. Tasks 3 and 4 both call `encode`.

- [ ] **Step 1: Write the fixture generator**

Create `mobile/scripts/gen-tokenizer-fixture.mjs`:

```js
// One-shot: records what transformers.js's BertTokenizer produces for a set of awkward strings,
// so src/ai/tokenizer.ts can be held to it without transformers.js being a runtime dependency.
// Re-run only if the pinned tokenizer.json changes.
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { env, AutoTokenizer } from '@huggingface/transformers'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
env.localModelPath = join(ROOT, 'models')
env.allowRemoteModels = false

const CASES = [
  'The mass of men lead lives of quiet desperation.',
  "Don't judge—it's naïve, café résumé.",
  'Simplicity, simplicity, simplicity! I say, let your affairs be as two or three.',
  'Hello   world\t\nnew   lines',
  'antidisestablishmentarianism unbelievability',
  'ARISTOTLE said: “ethics” (Book IV) — 42% of it, e.g. https://x.com/a_b?c=1',
  '道可道非常道 mixed with English',
  'Émile Zola & co. wrote 1,234 pages…',
  '   ',
  'a',
  'unaffiliatedtokenzzz qqqzzzxyw',
  'Mr. Sherlock Holmes, who was usually very late in the mornings, save upon those not infrequent occasions when he was up all night, was seated at the breakfast table.',
]

const tok = await AutoTokenizer.from_pretrained('Xenova/all-MiniLM-L6-v2')
const cases = CASES.map((text) => ({
  text,
  ids: Array.from(tok(text, { add_special_tokens: true }).input_ids.data, Number),
}))
const dest = join(ROOT, 'src/ai/__tests__/fixtures/tokenizer-parity.json')
await writeFile(dest, JSON.stringify({ modelId: 'Xenova/all-MiniLM-L6-v2', cases }, null, 2) + '\n')
console.log(`wrote ${cases.length} cases to ${dest}`)
```

- [ ] **Step 2: Generate the fixture**

```bash
cd mobile && mkdir -p src/ai/__tests__/fixtures && node scripts/gen-tokenizer-fixture.mjs
```

Expected: `wrote 12 cases`. Sanity-check the first entry — `"The mass of men lead lives of quiet desperation."` must be `[101, 1996, 3742, 1997, 2273, 2599, 3268, 1997, 4251, 15561, 1012, 102]`.

- [ ] **Step 3: Write the failing test**

Create `mobile/src/ai/__tests__/tokenizer.test.ts`:

```ts
import { readFileSync } from "node:fs"
import { MAX_TOKENS, basicTokenize, buildVocab, encode } from "../tokenizer"
import { vocabTxtPath } from "../../eval/modelPaths"
import parity from "./fixtures/tokenizer-parity.json"

function loadVocab() {
    const lines = readFileSync(vocabTxtPath(), "utf8").split("\n")
    if (lines[lines.length - 1] === "") lines.pop()
    return buildVocab(lines)
}

describe("basicTokenize", () => {
    it("lowercases, strips accents and splits punctuation off words", () => {
        expect(basicTokenize("Naïve, café!")).toEqual(["naive", ",", "cafe", "!"])
    })

    it("collapses every kind of whitespace", () => {
        expect(basicTokenize("a \t\n  b")).toEqual(["a", "b"])
    })

    it("gives CJK characters their own tokens", () => {
        expect(basicTokenize("道可道 ok")).toEqual(["道", "可", "道", "ok"])
    })

    it("returns nothing for blank input", () => {
        expect(basicTokenize("   ")).toEqual([])
    })
})

describe("buildVocab", () => {
    it("maps each token to its line index", () => {
        const v = buildVocab(["[PAD]", "a", "##b"])
        expect(v.get("[PAD]")).toBe(0)
        expect(v.get("##b")).toBe(2)
    })
})

describe("encode", () => {
    const vocab = loadVocab()

    it("has the vocabulary the pinned config declares", () => {
        expect(vocab.size).toBe(30522)
        expect(vocab.get("[CLS]")).toBe(101)
        expect(vocab.get("[SEP]")).toBe(102)
        expect(vocab.get("[UNK]")).toBe(100)
    })

    it.each(parity.cases)("matches transformers.js on $text", ({ text, ids }) => {
        expect(encode(vocab, text)).toEqual(ids)
    })

    it("wraps every sequence in [CLS] ... [SEP]", () => {
        const ids = encode(vocab, "hello")
        expect(ids[0]).toBe(101)
        expect(ids[ids.length - 1]).toBe(102)
    })

    it("falls back to [UNK] for a word longer than 100 characters", () => {
        expect(encode(vocab, "z".repeat(101))).toEqual([101, 100, 102])
    })

    it("truncates to MAX_TOKENS and still closes with [SEP]", () => {
        const long = "solitude ".repeat(400)
        const ids = encode(vocab, long)
        expect(ids).toHaveLength(MAX_TOKENS)
        expect(ids[0]).toBe(101)
        expect(ids[MAX_TOKENS - 1]).toBe(102)
    })
})
```

`import parity from "./fixtures/tokenizer-parity.json"` needs `resolveJsonModule`, which `expo/tsconfig.base` already enables. If `tsc` complains, add `"resolveJsonModule": true` to `mobile/tsconfig.json`'s `compilerOptions`.

- [ ] **Step 4: Run it and watch it fail**

```bash
cd mobile && npx jest src/ai/__tests__/tokenizer.test.ts
```

Expected: FAIL — `Cannot find module '../tokenizer'`.

- [ ] **Step 5: Implement the tokenizer**

Create `mobile/src/ai/tokenizer.ts`. This is a direct port of HuggingFace's `BertTokenizer` (`do_lower_case=true`, accents stripped, Chinese characters split) and was verified during planning to match `AutoTokenizer` on all twelve fixture cases:

```ts
/**
 * BERT WordPiece tokenizer for all-MiniLM-L6-v2, in pure TypeScript.
 *
 * Node (the eval harness) and the device (onnxEmbedder) must produce byte-identical token ids
 * or every retrieval number we measure off-device is fiction. Rather than trust two different
 * tokenizer implementations to agree, both call this one. It takes the vocabulary as an
 * argument and touches no filesystem, so it stays importable under Jest and under Hermes.
 *
 * Held to transformers.js's BertTokenizer by src/ai/__tests__/fixtures/tokenizer-parity.json.
 */

export type Vocab = Map<string, number>

const UNK = "[UNK]"
const CLS = "[CLS]"
const SEP = "[SEP]"

/**
 * Sequence length cap, INCLUDING [CLS] and [SEP]. 256 rather than the tokenizer's declared
 * 512 because sentence-transformers trains and serves all-MiniLM-L6-v2 at max_seq_length=256;
 * anything past that was never seen with meaningful position embeddings.
 */
export const MAX_TOKENS = 256

/** `tokens[i]` is the token with id `i` — the layout of both vocab.txt and models/vocab.json. */
export function buildVocab(tokens: string[]): Vocab {
    const v: Vocab = new Map()
    for (let i = 0; i < tokens.length; i++) v.set(tokens[i], i)
    return v
}

function isControl(c: string): boolean {
    if (c === "\t" || c === "\n" || c === "\r") return false
    return /\p{Cc}|\p{Cf}/u.test(c)
}

function isWhitespace(c: string): boolean {
    return c === " " || c === "\t" || c === "\n" || c === "\r" || /\p{Zs}/u.test(c)
}

function isPunct(c: string): boolean {
    const cp = c.codePointAt(0)!
    // BERT treats the ASCII symbol ranges as punctuation even where Unicode calls them symbols.
    if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) {
        return true
    }
    return /\p{P}/u.test(c)
}

function isChinese(cp: number): boolean {
    return (
        (cp >= 0x4e00 && cp <= 0x9fff) ||
        (cp >= 0x3400 && cp <= 0x4dbf) ||
        (cp >= 0x20000 && cp <= 0x2a6df) ||
        (cp >= 0x2a700 && cp <= 0x2b73f) ||
        (cp >= 0x2b740 && cp <= 0x2b81f) ||
        (cp >= 0x2b820 && cp <= 0x2ceaf) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0x2f800 && cp <= 0x2fa1f)
    )
}

/** Clean, lowercase, strip accents, isolate CJK characters and split punctuation into tokens. */
export function basicTokenize(text: string): string[] {
    let cleaned = ""
    for (const c of text) {
        const cp = c.codePointAt(0)!
        if (cp === 0 || cp === 0xfffd || isControl(c)) continue
        if (isWhitespace(c)) {
            cleaned += " "
            continue
        }
        if (isChinese(cp)) {
            cleaned += ` ${c} `
            continue
        }
        cleaned += c
    }
    const out: string[] = []
    for (const raw of cleaned.split(/\s+/)) {
        if (raw === "") continue
        const lowered = raw.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
        let cur = ""
        for (const c of lowered) {
            if (isPunct(c)) {
                if (cur !== "") {
                    out.push(cur)
                    cur = ""
                }
                out.push(c)
            } else {
                cur += c
            }
        }
        if (cur !== "") out.push(cur)
    }
    return out
}

/** Greedy longest-match-first WordPiece. Returns [UNK] for anything it cannot cover. */
function wordpiece(vocab: Vocab, token: string): string[] {
    const chars = Array.from(token)
    if (chars.length > 100) return [UNK]
    const pieces: string[] = []
    let start = 0
    while (start < chars.length) {
        let end = chars.length
        let found: string | null = null
        while (start < end) {
            const piece = (start > 0 ? "##" : "") + chars.slice(start, end).join("")
            if (vocab.has(piece)) {
                found = piece
                break
            }
            end--
        }
        if (found === null) return [UNK]
        pieces.push(found)
        start = end
    }
    return pieces
}

/** `[CLS] … [SEP]` token ids, truncated to `maxTokens` with [SEP] always last. */
export function encode(vocab: Vocab, text: string, maxTokens: number = MAX_TOKENS): number[] {
    const cls = vocab.get(CLS)!
    const sep = vocab.get(SEP)!
    const unk = vocab.get(UNK)!
    const ids: number[] = [cls]
    const budget = maxTokens - 2
    outer: for (const token of basicTokenize(text)) {
        for (const piece of wordpiece(vocab, token)) {
            if (ids.length - 1 >= budget) break outer
            ids.push(vocab.get(piece) ?? unk)
        }
    }
    ids.push(sep)
    return ids
}
```

- [ ] **Step 6: Run the tests**

```bash
cd mobile && npx jest src/ai/__tests__/tokenizer.test.ts && npx tsc --noEmit
```

Expected: PASS, including all 12 parity cases. If any parity case fails, the mismatch is in `basicTokenize` — do **not** special-case the fixture string; fix the rule.

- [ ] **Step 7: Commit**

```bash
cd mobile && git add scripts/gen-tokenizer-fixture.mjs src/ai/tokenizer.ts src/ai/__tests__/tokenizer.test.ts src/ai/__tests__/fixtures/tokenizer-parity.json
git commit -m "ai: pure-TS BERT WordPiece tokenizer with transformers.js parity fixture"
```

---

### Task 3: Mean pooling and the two Node embedders

The harness needs real `Embedder`s. This adds the pure pooling step both MiniLM runtimes share, the MiniLM Node implementation on top of transformers.js's `AutoModel` driven by our own token ids, and the EmbeddingGemma comparison embedder (Node-only — see the ceiling-measurement rationale in the header).

**Files:**
- Create: `mobile/src/ai/pooling.ts`
- Create: `mobile/src/ai/__tests__/pooling.test.ts`
- Create: `mobile/src/eval/embedderPair.ts`
- Create: `mobile/src/eval/nodeEmbedder.ts`
- Create: `mobile/src/eval/gemmaEmbedder.ts`
- Create: `mobile/src/eval/fetchGemma.ts`
- Create: `mobile/src/eval/__tests__/nodeEmbedder.test.ts`
- Create: `mobile/src/eval/__tests__/gemmaEmbedder.test.ts`

**Interfaces:**
- Consumes: `encode`, `buildVocab`, `MAX_TOKENS` (Task 2); `modelsRoot`, `MODEL_ID`, `vocabTxtPath`, `isModelPresent`, `missingModelMessage` (Task 1); `normalize` from `src/data/vectors.ts`; `Embedder` from `src/ai/types.ts`.
- Produces: `meanPool(lastHidden: Float32Array | number[], seqLen: number, dim: number): Float32Array`; `EMBEDDING_DIM = 384`; `interface EmbedderPair { name: string; query: Embedder; document: Embedder }`; `symmetricPair(name, e): EmbedderPair`; `truncateTo(v, dims): Float32Array`; `createNodeEmbedder(): Promise<Embedder>`; `createMiniLmPair(): Promise<EmbedderPair>`; `createGemmaPair(dims?: number): Promise<EmbedderPair>`; `GEMMA_MODEL_ID`; `GEMMA_PREFIXES`. Tasks 4, 11 and 12 use these.

- [ ] **Step 1: Write the failing pooling test**

Create `mobile/src/ai/__tests__/pooling.test.ts`:

```ts
import { EMBEDDING_DIM, meanPool } from "../pooling"

describe("meanPool", () => {
    it("averages the token vectors then L2-normalises", () => {
        // two tokens, dim 2: [3,0] and [1,0] -> mean [2,0] -> normalised [1,0]
        const v = meanPool(new Float32Array([3, 0, 1, 0]), 2, 2)
        expect(Array.from(v)).toEqual([1, 0])
    })

    it("really averages rather than summing", () => {
        // [1,1] and [-1,1] -> mean [0,1] -> normalised [0,1]
        const v = meanPool(new Float32Array([1, 1, -1, 1]), 2, 2)
        expect(v[0]).toBeCloseTo(0, 6)
        expect(v[1]).toBeCloseTo(1, 6)
    })

    it("returns a vector of the requested dimension", () => {
        expect(meanPool(new Float32Array(3 * 4), 3, 4)).toHaveLength(4)
    })

    it("rejects a buffer that is not seqLen * dim long", () => {
        expect(() => meanPool(new Float32Array(5), 2, 3)).toThrow(/2 x 3/)
    })

    it("declares the model's hidden size", () => {
        expect(EMBEDDING_DIM).toBe(384)
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd mobile && npx jest src/ai/__tests__/pooling.test.ts
```

Expected: FAIL — `Cannot find module '../pooling'`.

- [ ] **Step 3: Implement `pooling.ts`**

Create `mobile/src/ai/pooling.ts`:

```ts
import { normalize } from "../data/vectors"

/** all-MiniLM-L6-v2 hidden size (config.json: hidden_size = 384). */
export const EMBEDDING_DIM = 384

/**
 * Mean-pool a `[1, seqLen, dim]` last_hidden_state into one L2-normalised vector — the pooling
 * sentence-transformers uses for this model, and the reason cosine can be a plain dot product.
 *
 * No attention mask: both embedders run one unpadded sequence at a time, so every position is
 * real. Batching would need a mask; we do not batch.
 */
export function meanPool(lastHidden: Float32Array | number[], seqLen: number, dim: number): Float32Array {
    if (lastHidden.length !== seqLen * dim) {
        throw new Error(`last_hidden_state has ${lastHidden.length} values, expected ${seqLen} x ${dim}`)
    }
    const out = new Float32Array(dim)
    for (let i = 0; i < seqLen; i++) {
        const off = i * dim
        for (let j = 0; j < dim; j++) out[j] += lastHidden[off + j]
    }
    for (let j = 0; j < dim; j++) out[j] /= seqLen
    return normalize(out)
}
```

- [ ] **Step 4: Run the pooling tests**

```bash
cd mobile && npx jest src/ai/__tests__/pooling.test.ts
```

Expected: 5 passed.

- [ ] **Step 5: Write the failing Node embedder test**

Create `mobile/src/eval/__tests__/nodeEmbedder.test.ts`. It needs the real weights, so it skips loudly without them — see the Global Constraints:

```ts
import { cosine } from "../../data/vectors"
import { isModelPresent } from "../modelPaths"
import { createNodeEmbedder } from "../nodeEmbedder"

const withModel = isModelPresent() ? describe : describe.skip
if (!isModelPresent()) {
    console.warn("nodeEmbedder tests skipped: run `npm run models:fetch` to enable them")
}

withModel("createNodeEmbedder", () => {
    jest.setTimeout(60_000)

    it("returns a 384-dim L2-normalised vector", async () => {
        const e = await createNodeEmbedder()
        const v = await e.embed("The mass of men lead lives of quiet desperation.")
        expect(v).toHaveLength(384)
        expect(cosine(v, v)).toBeCloseTo(1, 5)
    })

    it("is deterministic", async () => {
        const e = await createNodeEmbedder()
        const a = await e.embed("Solitude is not the same as loneliness.")
        const b = await e.embed("Solitude is not the same as loneliness.")
        expect(cosine(a, b)).toBeCloseTo(1, 6)
    })

    it("puts a paraphrase closer than an unrelated sentence", async () => {
        const e = await createNodeEmbedder()
        const q = await e.embed("what did he say about living without meaning?")
        const gold = await e.embed("The mass of men lead lives of quiet desperation.")
        const noise = await e.embed("The cat sat on the mat.")
        expect(cosine(q, gold)).toBeGreaterThan(cosine(q, noise))
    })

    it("matches the reference embedding for a pinned sentence", async () => {
        // Guards the whole chain — tokenizer, dtype selection, pooling, normalisation. Measured
        // against transformers.js's own feature-extraction pipeline during planning.
        const e = await createNodeEmbedder()
        const v = await e.embed("The mass of men lead lives of quiet desperation.")
        expect(v[0]).toBeCloseTo(0.0593886, 5)
        expect(v[1]).toBeCloseTo(0.0111830, 5)
        expect(v[2]).toBeCloseTo(0.0308812, 5)
    })
})
```

- [ ] **Step 6: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/nodeEmbedder.test.ts
```

Expected: FAIL — `Cannot find module '../nodeEmbedder'`.

- [ ] **Step 7: Implement `nodeEmbedder.ts`**

Create `mobile/src/eval/nodeEmbedder.ts`:

```ts
import { readFileSync } from "node:fs"
import { AutoModel, Tensor, env } from "@huggingface/transformers"
import type { Embedder } from "../ai/types"
import { EMBEDDING_DIM, meanPool } from "../ai/pooling"
import { buildVocab, encode, type Vocab } from "../ai/tokenizer"
import { MODEL_ID, isModelPresent, missingModelMessage, modelsRoot, vocabTxtPath } from "./modelPaths"

/**
 * The eval harness's Embedder. Runs the same int8 ONNX graph the device runs, over token ids
 * from the same tokenizer — transformers.js is used purely as an ONNX runtime, never as a
 * tokenizer, so the only difference from onnxEmbedder.ts is which runtime executes the graph.
 *
 * Harness-only: `@huggingface/transformers` is a devDependency and must never reach the app
 * bundle. Nothing outside src/eval/ may import this file.
 */

function loadVocab(): Vocab {
    const lines = readFileSync(vocabTxtPath(), "utf8").split("\n")
    if (lines[lines.length - 1] === "") lines.pop()
    return buildVocab(lines)
}

export async function createNodeEmbedder(): Promise<Embedder> {
    if (!isModelPresent()) throw new Error(missingModelMessage())

    env.localModelPath = modelsRoot()
    env.allowRemoteModels = false // offline by design: a silent download would defeat the pin

    const vocab = loadVocab()
    // dtype 'q8' selects onnx/model_quantized.onnx — the file we checksummed.
    const model = await AutoModel.from_pretrained(MODEL_ID, { dtype: "q8" })

    return {
        async embed(text: string): Promise<Float32Array> {
            const ids = encode(vocab, text)
            const n = ids.length
            const dims = [1, n]
            const out = await model({
                input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), dims),
                attention_mask: new Tensor("int64", new BigInt64Array(n).fill(1n), dims),
                token_type_ids: new Tensor("int64", new BigInt64Array(n), dims),
            })
            const lhs = out.last_hidden_state
            return meanPool(lhs.data as Float32Array, n, EMBEDDING_DIM)
        },
    }
}
```

- [ ] **Step 8: Run the tests and the type check**

```bash
cd mobile && npx jest src/eval src/ai && npx tsc --noEmit
```

Expected: all pass. The first embed loads 23 MB of weights, so the suite takes a few seconds.

If `tsc` cannot find types for `@huggingface/transformers`, confirm `moduleResolution` is `bundler` (inherited from `expo/tsconfig.base`); the package ships `types/transformers.d.ts` through its `exports` map only.

- [ ] **Step 9: Commit the MiniLM embedder**

```bash
cd mobile && git add src/ai/pooling.ts src/ai/__tests__/pooling.test.ts src/eval/nodeEmbedder.ts src/eval/__tests__/nodeEmbedder.test.ts
git commit -m "eval: MiniLM Embedder in Node over the pinned ONNX weights"
```

- [ ] **Step 10: Add the embedder-pair abstraction**

EmbeddingGemma is asymmetric — a query and a document get different prefixes — while MiniLM is symmetric. The harness needs one shape that covers both, or the asymmetry leaks into `run.ts` as a special case.

Create `mobile/src/eval/embedderPair.ts`:

```ts
import type { Embedder } from "../ai/types"
import { normalize } from "../data/vectors"

/**
 * A query embedder and a document embedder. MiniLM uses one model for both; EmbeddingGemma is
 * trained with different prefixes for each, and using the document prefix on a query measurably
 * degrades it. Making the asymmetry explicit here keeps run.ts from caring which model it has.
 */
export interface EmbedderPair {
    /** Short id used in the results table and on the command line. */
    name: string
    query: Embedder
    document: Embedder
}

export function symmetricPair(name: string, e: Embedder): EmbedderPair {
    return { name, query: e, document: e }
}

/**
 * Matryoshka truncation: EmbeddingGemma's 768-dim output is trained so that the first N
 * components are a usable embedding on their own, once re-normalised. Truncating to 256 makes
 * a stored vector SMALLER than MiniLM's 384 — the model is big, the vectors need not be.
 * A no-op for a model without MRL, so never call it on MiniLM.
 */
export function truncateTo(v: Float32Array, dims: number): Float32Array {
    if (dims >= v.length) return v
    return normalize(v.slice(0, dims))
}
```

- [ ] **Step 11: Write the failing pair/truncation test**

Append to `mobile/src/eval/__tests__/nodeEmbedder.test.ts`:

```ts
import { symmetricPair, truncateTo } from "../embedderPair"

describe("symmetricPair", () => {
    it("uses the same embedder for queries and documents", async () => {
        const e = { embed: async () => new Float32Array([1, 0]) }
        const pair = symmetricPair("minilm", e)
        expect(pair.query).toBe(e)
        expect(pair.document).toBe(e)
        expect(pair.name).toBe("minilm")
    })
})

describe("truncateTo", () => {
    it("keeps the first N components and re-normalises", () => {
        const v = truncateTo(new Float32Array([3, 4, 100, 100]), 2)
        expect(v).toHaveLength(2)
        expect(v[0]).toBeCloseTo(0.6, 6)
        expect(v[1]).toBeCloseTo(0.8, 6)
    })

    it("is a no-op when the request is not smaller", () => {
        const v = new Float32Array([1, 0])
        expect(truncateTo(v, 2)).toBe(v)
        expect(truncateTo(v, 99)).toBe(v)
    })
})
```

Run `npx jest src/eval/__tests__/nodeEmbedder.test.ts` — expect FAIL on the missing module, then PASS once Step 10's file is in place.

- [ ] **Step 12: Write the failing Gemma embedder test**

Create `mobile/src/eval/__tests__/gemmaEmbedder.test.ts`:

```ts
import { cosine } from "../../data/vectors"
import { GEMMA_PREFIXES, createGemmaPair, isGemmaCached } from "../gemmaEmbedder"

// ~200 MB, downloaded on first use into mobile/.hf-cache (git-ignored). Opt in explicitly so a
// routine `npm test` never reaches for the network.
const withGemma = isGemmaCached() ? describe : describe.skip
if (!isGemmaCached()) {
    console.warn("gemma tests skipped: run `npm run eval:gemma-fetch` to enable them")
}

describe("GEMMA_PREFIXES", () => {
    it("uses the prefixes the model card specifies", () => {
        expect(GEMMA_PREFIXES.query).toBe("task: search result | query: ")
        expect(GEMMA_PREFIXES.document).toBe("title: none | text: ")
    })
})

withGemma("createGemmaPair", () => {
    jest.setTimeout(300_000)

    it("returns 768-dim normalised vectors and ranks the gold passage above noise", async () => {
        const pair = await createGemmaPair()
        const q = await pair.query.embed("what did he say about living without meaning?")
        const gold = await pair.document.embed("The mass of men lead lives of quiet desperation.")
        const noise = await pair.document.embed("The cat sat on the mat.")
        expect(q).toHaveLength(768)
        expect(cosine(q, q)).toBeCloseTo(1, 5)
        expect(cosine(q, gold)).toBeGreaterThan(cosine(q, noise))
    })

    it("honours a Matryoshka truncation", async () => {
        const pair = await createGemmaPair(256)
        expect(await pair.query.embed("anything")).toHaveLength(256)
    })

    it("applies a different prefix to queries than to documents", async () => {
        // Same text through both sides must differ, or the prefixes are not being applied.
        const pair = await createGemmaPair()
        const asQuery = await pair.query.embed("solitude")
        const asDoc = await pair.document.embed("solitude")
        expect(cosine(asQuery, asDoc)).toBeLessThan(0.999)
    })
})
```

- [ ] **Step 13: Implement `gemmaEmbedder.ts`**

Create `mobile/src/eval/gemmaEmbedder.ts`:

```ts
import { existsSync } from "node:fs"
import { join } from "node:path"
import { AutoModel, AutoTokenizer, env } from "@huggingface/transformers"
import type { Embedder } from "../ai/types"
import { normalize } from "../data/vectors"
import { truncateTo, type EmbedderPair } from "./embedderPair"

/**
 * EmbeddingGemma-300m as a HARNESS-ONLY comparison embedder — the quality ceiling MiniLM is
 * measured against, not a candidate for the device.
 *
 * Why it does not ship (recorded here so the reasoning survives): the int8 ONNX is 309 MB and
 * the q4 197 MB against MiniLM's 23 MB, and fp16 is unsupported by this model's activations, so
 * there is no cheap middle ground. The weights use ONNX external data (.onnx + .onnx_data),
 * which the expo-asset require() path cannot keep adjacent. The tokenizer is SentencePiece over
 * a 262K vocab (20 MB of JSON), so src/ai/tokenizer.ts does not transfer and there would be no
 * provable Node/device parity without writing a pure-TS unigram tokenizer. And it is under the
 * Gemma Terms of Use rather than Apache-2.0.
 *
 * None of that matters in Node, where the only cost is disk. What this buys is a number: how
 * much retrieval quality MiniLM actually costs us, which is what a decision to build a 200 MB
 * download feature should be based on.
 */

export const GEMMA_MODEL_ID = "onnx-community/embeddinggemma-300m-ONNX"

/** From the model card. Queries and documents are embedded differently; do not swap them. */
export const GEMMA_PREFIXES = {
    query: "task: search result | query: ",
    document: "title: none | text: ",
} as const

/** transformers.js cache, kept inside mobile/ and git-ignored alongside models/. */
export function gemmaCacheDir(): string {
    return join(__dirname, "..", "..", ".hf-cache")
}

export function isGemmaCached(): boolean {
    return existsSync(join(gemmaCacheDir(), GEMMA_MODEL_ID))
}

/**
 * @param dims Matryoshka output size (768 | 512 | 256 | 128). Defaults to the full 768.
 */
export async function createGemmaPair(dims = 768): Promise<EmbedderPair> {
    env.cacheDir = gemmaCacheDir()

    const tokenizer = await AutoTokenizer.from_pretrained(GEMMA_MODEL_ID)
    // q4, not q8: 197 MB vs 309 MB for the same graph. fp16 is unsupported by this model.
    const model = await AutoModel.from_pretrained(GEMMA_MODEL_ID, { dtype: "q4" })

    const side = (prefix: string): Embedder => ({
        async embed(text: string): Promise<Float32Array> {
            const inputs = await tokenizer(prefix + text)
            const out = await model(inputs)
            // Pooling lives inside this graph — meanPool is for MiniLM only.
            const se = out.sentence_embedding
            const full = normalize(Float32Array.from(se.data as Float32Array))
            return truncateTo(full, dims)
        },
    })

    return {
        name: dims === 768 ? "gemma" : `gemma@${dims}`,
        query: side(GEMMA_PREFIXES.query),
        document: side(GEMMA_PREFIXES.document),
    }
}
```

Create `mobile/src/eval/fetchGemma.ts` so the download is one explicit command rather than a side effect of the first test run:

```ts
import { createGemmaPair, gemmaCacheDir } from "./gemmaEmbedder"

/** `npm run eval:gemma-fetch` — warms the ~200 MB harness-only cache. */
createGemmaPair()
    .then(() => console.log(`EmbeddingGemma cached in ${gemmaCacheDir()}`))
    .catch((e) => {
        console.error(e)
        process.exit(1)
    })
```

Add to `mobile/package.json` scripts:

```json
    "eval:gemma-fetch": "tsx src/eval/fetchGemma.ts"
```

Append to `mobile/.gitignore`: `.hf-cache/`

Also export a MiniLM pair from `nodeEmbedder.ts`:

```ts
import { symmetricPair, type EmbedderPair } from "./embedderPair"

/** MiniLM is symmetric: a query and a passage go through the same model, unprefixed. */
export async function createMiniLmPair(): Promise<EmbedderPair> {
    return symmetricPair("minilm", await createNodeEmbedder())
}
```

- [ ] **Step 14: Fetch Gemma and run the tests**

```bash
cd mobile && npm run eval:gemma-fetch && npx jest src/eval src/ai && npx tsc --noEmit
```

Expected: ~200 MB downloads once (about a minute), then everything passes. Verified during planning: load takes ~50 s, inference ~140 ms for three texts batched, and the graph exposes both `last_hidden_state` and `sentence_embedding`.

- [ ] **Step 15: Commit the comparison embedder**

```bash
cd mobile && git add package.json .gitignore src/eval/embedderPair.ts src/eval/gemmaEmbedder.ts src/eval/fetchGemma.ts src/eval/__tests__/gemmaEmbedder.test.ts src/eval/nodeEmbedder.ts src/eval/__tests__/nodeEmbedder.test.ts
git commit -m "eval: EmbeddingGemma-300m as the Node-only quality ceiling"
```

---

### Task 4: On-device ONNX embedder

The same weights, on the phone. This is where the experiment stops being an academic exercise: whatever strategy wins has to run here.

**Files:**
- Create: `mobile/metro.config.js`
- Create: `mobile/src/ai/onnxEmbedder.ts`
- Create: `mobile/src/ai/__tests__/onnxEmbedder.test.ts`
- Modify: `mobile/package.json`

**Interfaces:**
- Consumes: `encode`, `buildVocab` (Task 2); `meanPool`, `EMBEDDING_DIM` (Task 3); `Embedder` from `src/ai/types.ts`.
- Produces: `createOnnxEmbedder(): Promise<Embedder>` — the app's real embedder, wired into `Repository` in a later phase (not this plan).

- [ ] **Step 1: Add the native dependencies**

```bash
cd mobile && npm install onnxruntime-react-native@1.24.3 expo-asset
```

`onnxruntime-react-native` is autolinked and has no Expo config plugin, so `app.json` needs no change. `expo-asset` resolves the bundled `.onnx` to a file path on both platforms. Re-check the `npm warn install-scripts` output and add anything new to `allowScripts`, then re-run `npm install`.

- [ ] **Step 2: Teach Metro that `.onnx` is an asset**

Create `mobile/metro.config.js`:

```js
// Metro does not know about .onnx, so `require()`ing the MiniLM weights would fail at bundle
// time. Registering it as an asset lets expo-asset hand us a real file path on device.
// Note: `npm run models:fetch` must have run, or the require target does not exist.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.resolver.assetExts.push('onnx')

module.exports = config
```

- [ ] **Step 3: Write the failing test**

Create `mobile/src/ai/__tests__/onnxEmbedder.test.ts`. It follows the `engineNative.test.ts` pattern — mock the native modules and assert this file wires them together correctly:

```ts
jest.mock("onnxruntime-react-native", () => ({
    InferenceSession: { create: jest.fn() },
    Tensor: class {
        constructor(
            public type: string,
            public data: unknown,
            public dims: number[],
        ) {}
    },
}))

jest.mock("expo-asset", () => ({
    Asset: {
        fromModule: jest.fn(() => ({
            downloadAsync: jest.fn().mockResolvedValue(undefined),
            localUri: "file:///data/user/0/dev.insight.rn/files/model_quantized.onnx",
        })),
    },
}))

// Both are git-ignored downloads, and Jest has no transformer for .onnx — mock them virtually
// so this suite passes on a clone that has not run `npm run models:fetch`.
jest.mock("../../../models/vocab.json", () => ["[PAD]", "the", "cat", "[UNK]", "[CLS]", "[SEP]"], {
    virtual: true,
})
jest.mock("../../../models/Xenova/all-MiniLM-L6-v2/onnx/model_quantized.onnx", () => 1, {
    virtual: true,
})

import { InferenceSession } from "onnxruntime-react-native"
import { createOnnxEmbedder } from "../onnxEmbedder"

function fakeSession(dim: number, seqLen: number) {
    return {
        inputNames: ["input_ids", "attention_mask", "token_type_ids"],
        run: jest.fn().mockResolvedValue({
            last_hidden_state: { data: new Float32Array(seqLen * dim).fill(1 / Math.sqrt(dim)) },
        }),
    }
}

describe("createOnnxEmbedder", () => {
    beforeEach(() => jest.clearAllMocks())

    it("strips the file:// scheme before opening the session", async () => {
        ;(InferenceSession.create as jest.Mock).mockResolvedValue(fakeSession(384, 3))
        await createOnnxEmbedder()
        expect(InferenceSession.create).toHaveBeenCalledWith(
            "/data/user/0/dev.insight.rn/files/model_quantized.onnx",
        )
    })

    it("feeds all three int64 inputs and mean-pools the output", async () => {
        const session = fakeSession(384, 4) // [CLS] the cat [SEP]
        ;(InferenceSession.create as jest.Mock).mockResolvedValue(session)
        const e = await createOnnxEmbedder()
        const v = await e.embed("the cat")

        const feeds = session.run.mock.calls[0][0]
        expect(Object.keys(feeds).sort()).toEqual(["attention_mask", "input_ids", "token_type_ids"])
        expect(feeds.input_ids.type).toBe("int64")
        expect(feeds.input_ids.dims).toEqual([1, 4]) // [CLS] the cat [SEP]
        expect(v).toHaveLength(384)
    })

    it("creates the session only once across embeds", async () => {
        ;(InferenceSession.create as jest.Mock).mockResolvedValue(fakeSession(384, 4))
        const e = await createOnnxEmbedder()
        await e.embed("the cat")
        await e.embed("the cat")
        expect(InferenceSession.create).toHaveBeenCalledTimes(1)
    })

    it("percent-decodes the path iOS hands back", async () => {
        const { Asset } = require("expo-asset") as { Asset: { fromModule: jest.Mock } }
        Asset.fromModule.mockReturnValueOnce({
            downloadAsync: jest.fn().mockResolvedValue(undefined),
            localUri: "file:///var/mobile/My%20App/model_quantized.onnx",
        })
        ;(InferenceSession.create as jest.Mock).mockResolvedValue(fakeSession(384, 4))
        await createOnnxEmbedder()
        expect(InferenceSession.create).toHaveBeenCalledWith("/var/mobile/My App/model_quantized.onnx")
    })

    it("rejects an in-apk path with a diagnosis instead of letting ORT fail on open", async () => {
        const { Asset } = require("expo-asset") as { Asset: { fromModule: jest.Mock } }
        Asset.fromModule.mockReturnValueOnce({
            downloadAsync: jest.fn().mockResolvedValue(undefined),
            localUri: "file:///android_asset/models/model_quantized.onnx",
        })
        await expect(createOnnxEmbedder()).rejects.toThrow(/in-apk path/)
        expect(InferenceSession.create).not.toHaveBeenCalled()
    })

    it("fails loudly if the graph is not the model we pinned", async () => {
        ;(InferenceSession.create as jest.Mock).mockResolvedValue({
            inputNames: ["input_ids"],
            run: jest.fn(),
        })
        await expect(createOnnxEmbedder()).rejects.toThrow(/input_ids, attention_mask, token_type_ids/)
    })
})
```

The `jest.mock` of `models/vocab.json` is `virtual: true` so the suite passes on a fresh clone where `models/` has not been fetched.

- [ ] **Step 4: Run it and watch it fail**

```bash
cd mobile && npx jest src/ai/__tests__/onnxEmbedder.test.ts
```

Expected: FAIL — `Cannot find module '../onnxEmbedder'`.

- [ ] **Step 5: Implement `onnxEmbedder.ts`**

Create `mobile/src/ai/onnxEmbedder.ts`:

```ts
import { InferenceSession, Tensor } from "onnxruntime-react-native"
import { Asset } from "expo-asset"
import type { Embedder } from "./types"
import { EMBEDDING_DIM, meanPool } from "./pooling"
import { buildVocab, encode } from "./tokenizer"
import vocabTokens from "../../models/vocab.json"

/**
 * The only file that imports onnxruntime-react-native — same rule as engineNative.ts and
 * opSqliteDriver.ts, and the reason tokenizer.ts / pooling.ts stay testable in plain Node.
 *
 * Runs all-MiniLM-L6-v2 (int8 ONNX, 384-dim, mean-pooled, L2-normalised) on device. The weights
 * and models/vocab.json are produced by `npm run models:fetch`; they are git-ignored, so a
 * clone that skipped that step fails at BUNDLE time with a missing-module error, not at runtime.
 */

const REQUIRED_INPUTS = ["input_ids", "attention_mask", "token_type_ids"]

/**
 * Turn the bundled asset into a path `fopen` can actually open.
 *
 * Two traps here, both invisible in a dev build:
 *  - iOS returns `absoluteString`, which is percent-encoded. Without decoding, any app path
 *    containing a space reaches ORT as "%20" and fails to open.
 *  - Android's expo-asset returns a `file:` URI unchanged unless it starts with
 *    `file:///android_res/`. In a release build a packaged asset can arrive as
 *    `file:///android_asset/...`, which is a path INSIDE the apk, not on the filesystem.
 *    Metro serves it over http in dev, so dev silently copies it to cache and works.
 */
async function resolveModelPath(): Promise<string> {
    const asset = Asset.fromModule(require("../../models/Xenova/all-MiniLM-L6-v2/onnx/model_quantized.onnx"))
    await asset.downloadAsync()
    if (asset.localUri === null || asset.localUri === undefined) {
        throw new Error("MiniLM asset has no local URI after download")
    }
    const path = decodeURIComponent(asset.localUri.replace(/^file:\/\//, ""))
    if (path.startsWith("/android_asset/")) {
        // Fail with the diagnosis rather than a bare ENOENT from deep inside ORT.
        throw new Error(
            `MiniLM asset resolved to an in-apk path (${path}), which cannot be opened as a file. ` +
                `Copy it out to the cache directory, or pass the bytes to InferenceSession.create, ` +
                `which also accepts a Uint8Array. See Task 4 Step 9 in the eval plan.`,
        )
    }
    return path
}

async function openSession(): Promise<InferenceSession> {
    // ORT takes a filesystem path, not a URI.
    const session = await InferenceSession.create(await resolveModelPath())
    const missing = REQUIRED_INPUTS.filter((n) => !session.inputNames.includes(n))
    if (missing.length > 0) {
        throw new Error(
            `Unexpected ONNX graph: needs inputs ${REQUIRED_INPUTS.join(", ")} but is missing ${missing.join(", ")}`,
        )
    }
    return session
}

export async function createOnnxEmbedder(): Promise<Embedder> {
    const vocab = buildVocab(vocabTokens as string[])
    const session = await openSession()

    return {
        async embed(text: string): Promise<Float32Array> {
            const ids = encode(vocab, text)
            const n = ids.length
            const dims = [1, n]
            const out = await session.run({
                input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), dims),
                attention_mask: new Tensor("int64", new BigInt64Array(n).fill(1n), dims),
                token_type_ids: new Tensor("int64", new BigInt64Array(n), dims),
            })
            return meanPool(out.last_hidden_state.data as Float32Array, n, EMBEDDING_DIM)
        },
    }
}
```

- [ ] **Step 6: Run the tests and the type check**

```bash
cd mobile && npx jest && npx tsc --noEmit
```

Expected: the whole suite passes.

- [ ] **Step 7: Verify on a real Android device**

```bash
cd mobile && npm run models:fetch && npx expo prebuild --clean && npx expo run:android
```

In the app (or a scratch screen), call `createOnnxEmbedder()` and embed `"The mass of men lead lives of quiet desperation."`. Compare the first three components against the Node values asserted in Task 3 (`0.0593886`, `0.0111830`, `0.0308812`) and the whole vector's cosine against Node's.

**Gate: cosine(device, node) > 0.999.** Below that, the harness numbers are fiction and this must be diagnosed, not worked around.

- [ ] **Step 8: Verify on a real iOS device or simulator**

```bash
cd mobile && npx expo prebuild --platform ios --clean && npx expo run:ios
```

Same check, same gate.

Known risks to watch for, both platforms:
- `int64` tensors go through Hermes `BigInt64Array`. ORT-RN 1.24.3 reads `tensor.data.buffer` as a raw JSI `ArrayBuffer` and memcpy's it — it never does BigInt arithmetic — so this only needs Hermes's `BigInt64Array` to produce a normal backing buffer. If it still fails, that is a finding to report: **do not silently switch to `int32`**, because the graph's declared input type is `int64` and a narrowed input would either be rejected or silently reinterpreted.
- A 23 MB asset must actually be copied into the bundle; if `asset.localUri` is null, the Metro asset registration in Step 2 did not take effect.
- Log the resolved path once on first launch and check it is under the app's cache or bundle directory, not `/android_asset/`.

- [ ] **Step 9: Verify a RELEASE build on Android — the dev build cannot catch this**

```bash
cd mobile && npx expo run:android --variant release
```

This step exists because Steps 7–8 are systematically unable to fail here. In a dev build Metro serves the `.onnx` over HTTP, so expo-asset takes the "not a file: scheme" branch, copies it to the cache directory, and hands back a real path — every time. In a release build the asset is packaged into the apk, and `AssetModule.kt` returns a `file:` URI **unchanged** unless it starts with `file:///android_res/`; an asset arriving as `file:///android_asset/...` therefore reaches ORT as a path inside the apk zip, which `fopen` cannot open.

`resolveModelPath` turns that into a named error rather than a bare ENOENT. If it fires, the fix is one of:
- copy the asset out to `Paths.cache` once on first launch and open that path; or
- read the bytes and use `InferenceSession.create(bytes)` — the ORT-RN API accepts `string | Uint8Array`, verified in `backend.ts`.

Pick whichever works, and record which in the task report. Confirm the release build produces the same embedding as Node (the Step 7 gate) before calling Task 4 done.

**If either platform cannot be verified** (no hardware, no macOS, a toolchain failure), say so explicitly in the task report and leave this task open. Per `CLAUDE.md`, "builds on Android" is half a result — do not mark the task complete.

- [ ] **Step 10: Commit**

```bash
cd mobile && git add package.json package-lock.json metro.config.js src/ai/onnxEmbedder.ts src/ai/__tests__/onnxEmbedder.test.ts
git commit -m "ai: on-device MiniLM embedder over onnxruntime-react-native"
```

---

### Task 5: Chunkers

Pure text splitting: the thing the whole experiment varies.

**Files:**
- Create: `mobile/src/eval/chunkers.ts`
- Create: `mobile/src/eval/__tests__/chunkers.test.ts`

**Interfaces:**
- Produces: `splitSentences(text: string): string[]`, `splitWindows(text: string, size?: number, step?: number): string[]`, `WINDOW_SIZE = 60`, `WINDOW_STEP = 30`. Tasks 7 and 8 use these.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/eval/__tests__/chunkers.test.ts`:

```ts
import { WINDOW_SIZE, WINDOW_STEP, splitSentences, splitWindows } from "../chunkers"

describe("splitSentences", () => {
    it("splits on sentence boundaries and trims", () => {
        expect(splitSentences("One thing. Then another! And a third?")).toEqual([
            "One thing.",
            "Then another!",
            "And a third?",
        ])
    })

    it("does not split on an abbreviation's full stop", () => {
        expect(splitSentences("Mr. Sherlock Holmes was late.")).toEqual(["Mr. Sherlock Holmes was late."])
    })

    it("keeps a passage with no terminal punctuation whole", () => {
        expect(splitSentences("no full stop here")).toEqual(["no full stop here"])
    })

    it("returns nothing for blank input", () => {
        expect(splitSentences("")).toEqual([])
        expect(splitSentences("   \n  ")).toEqual([])
    })

    it("treats a newline-separated passage as separate sentences", () => {
        expect(splitSentences("First line.\nSecond line.")).toEqual(["First line.", "Second line."])
    })
})

describe("splitWindows", () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ")

    it("returns the whole text when it is shorter than one window", () => {
        expect(splitWindows(words(10), 60, 30)).toEqual([words(10)])
    })

    it("slides by step and covers the tail", () => {
        const out = splitWindows(words(100), 60, 30)
        expect(out).toHaveLength(3)
        expect(out[0].split(" ")).toHaveLength(60) // w0..w59
        expect(out[1].split(" ")[0]).toBe("w30")
        expect(out[2].split(" ").at(-1)).toBe("w99") // the tail is never dropped
    })

    it("does not emit a window past the end of the text", () => {
        const out = splitWindows(words(60), 60, 30)
        expect(out).toEqual([words(60)])
    })

    it("collapses irregular whitespace", () => {
        expect(splitWindows("a \t\n b   c", 60, 30)).toEqual(["a b c"])
    })

    it("returns nothing for blank input", () => {
        expect(splitWindows("   ")).toEqual([])
    })

    it("defaults to the spec's 60/30", () => {
        expect(WINDOW_SIZE).toBe(60)
        expect(WINDOW_STEP).toBe(30)
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/chunkers.test.ts
```

Expected: FAIL — `Cannot find module '../chunkers'`.

- [ ] **Step 3: Implement `chunkers.ts`**

Create `mobile/src/eval/chunkers.ts`:

```ts
/**
 * How a highlight is cut up before embedding — the independent variable of the retrieval
 * experiment. Pure and platform-free: Intl.Segmenter exists in both Node 26 and Hermes, so
 * whatever wins here can ship unchanged.
 */

export const WINDOW_SIZE = 60
export const WINDOW_STEP = 30

const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" })

/** Sentence-segment `text`, trimmed, with blanks dropped. */
export function splitSentences(text: string): string[] {
    const out: string[] = []
    for (const { segment } of SENTENCES.segment(text)) {
        const s = segment.trim()
        if (s !== "") out.push(s)
    }
    return out
}

/**
 * Overlapping fixed-width word windows. The last window always reaches the end of the text,
 * so no words are dropped, and no window is emitted once one has already covered the tail.
 */
export function splitWindows(text: string, size: number = WINDOW_SIZE, step: number = WINDOW_STEP): string[] {
    const words = text.split(/\s+/).filter((w) => w !== "")
    if (words.length === 0) return []
    const out: string[] = []
    for (let i = 0; i < words.length; i += step) {
        out.push(words.slice(i, i + size).join(" "))
        if (i + size >= words.length) break
    }
    return out
}
```

- [ ] **Step 4: Run the tests**

```bash
cd mobile && npx jest src/eval/__tests__/chunkers.test.ts && npx tsc --noEmit
```

Expected: PASS.

If the "Mr. Sherlock Holmes" case fails, `Intl.Segmenter`'s ICU data on this Node build is splitting after `Mr.`. Do not hand-roll a splitter — record the finding in the task report and relax that specific assertion, because the device must use the same segmenter.

- [ ] **Step 5: Commit**

```bash
cd mobile && git add src/eval/chunkers.ts src/eval/__tests__/chunkers.test.ts
git commit -m "eval: sentence and sliding-window chunkers"
```

---

### Task 6: Metrics

**Files:**
- Create: `mobile/src/eval/metrics.ts`
- Create: `mobile/src/eval/__tests__/metrics.test.ts`

**Interfaces:**
- Produces: `interface Scored { id: string; score: number }`, `rankOf(scored: Scored[], goldId: string): number`, `recallAtK(ranks: number[], k: number): number`, `mrr(ranks: number[]): number`, `separation(rows: SeparationRow[]): number`, `interface SeparationRow { gold: number; topOther: number }`. Task 11 uses all of them.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/eval/__tests__/metrics.test.ts`:

```ts
import {
    averagePrecisionAtK,
    contextPrecisionAtK,
    contextRecallAtK,
    mrr,
    rankOf,
    recallAtK,
    separation,
    topK,
} from "../metrics"

describe("rankOf", () => {
    it("returns the 1-based rank after sorting by score descending", () => {
        const scored = [
            { id: "a", score: 0.1 },
            { id: "b", score: 0.9 },
            { id: "c", score: 0.5 },
        ]
        expect(rankOf(scored, "b")).toBe(1)
        expect(rankOf(scored, "c")).toBe(2)
        expect(rankOf(scored, "a")).toBe(3)
    })

    it("returns 0 when the gold id is not in the list at all", () => {
        expect(rankOf([{ id: "a", score: 1 }], "z")).toBe(0)
    })

    it("breaks ties pessimistically so a strategy cannot win by tying", () => {
        const scored = [
            { id: "a", score: 0.5 },
            { id: "gold", score: 0.5 },
            { id: "c", score: 0.5 },
        ]
        expect(rankOf(scored, "gold")).toBe(3)
    })
})

describe("recallAtK", () => {
    it("is the fraction of questions whose gold ranked within k", () => {
        expect(recallAtK([1, 2, 6, 0], 5)).toBeCloseTo(0.5)
        expect(recallAtK([1, 2, 6, 0], 1)).toBeCloseTo(0.25)
    })

    it("ignores rank 0 (gold absent) rather than counting it as a hit", () => {
        expect(recallAtK([0, 0], 5)).toBe(0)
    })

    it("is 0 for no questions", () => {
        expect(recallAtK([], 5)).toBe(0)
    })
})

describe("mrr", () => {
    it("averages the reciprocal ranks", () => {
        expect(mrr([1, 2, 4])).toBeCloseTo((1 + 0.5 + 0.25) / 3, 6)
    })

    it("contributes 0 for a gold that never appeared", () => {
        expect(mrr([1, 0])).toBeCloseTo(0.5, 6)
    })

    it("is 0 for no questions", () => {
        expect(mrr([])).toBe(0)
    })
})

describe("topK", () => {
    it("returns ids best-first", () => {
        expect(topK([{ id: "a", score: 0.1 }, { id: "b", score: 0.9 }], 5)).toEqual(["b", "a"])
    })

    it("treats score <= 0 as not retrieved", () => {
        // BM25 arms densify to every highlight with 0 for non-matches; those are not hits.
        expect(topK([{ id: "a", score: 0 }, { id: "b", score: 0.5 }, { id: "c", score: -1 }], 5)).toEqual(["b"])
    })

    it("truncates to k", () => {
        expect(topK([{ id: "a", score: 3 }, { id: "b", score: 2 }, { id: "c", score: 1 }], 2)).toEqual(["a", "b"])
    })
})

describe("contextRecallAtK", () => {
    const R = new Set(["x", "y", "z"])

    it("is the fraction of relevant items inside the top k", () => {
        expect(contextRecallAtK(["x", "q", "y"], R, 3)).toBeCloseTo(2 / 3, 6)
    })

    it("ignores relevant items ranked past k", () => {
        expect(contextRecallAtK(["q", "q", "q", "x"], R, 3)).toBe(0)
    })

    it("collapses to recall@k when there is exactly one relevant item", () => {
        const one = new Set(["x"])
        expect(contextRecallAtK(["q", "x"], one, 5)).toBe(1)
        expect(contextRecallAtK(["q", "x"], one, 1)).toBe(0)
    })

    it("is 0 when nothing is marked relevant", () => {
        expect(contextRecallAtK(["x"], new Set(), 5)).toBe(0)
    })
})

describe("contextPrecisionAtK", () => {
    it("divides by k, so padding the top k with noise costs you", () => {
        expect(contextPrecisionAtK(["x", "q", "q", "q"], new Set(["x"]), 4)).toBeCloseTo(0.25, 6)
    })

    it("is 1 when every one of the top k is relevant", () => {
        expect(contextPrecisionAtK(["x", "y"], new Set(["x", "y"]), 2)).toBe(1)
    })

    it("counts a short retrieval against you at that k", () => {
        // Only one item retrieved, k = 5 -> 1/5. This is the standard definition and it is what
        // makes precision comparable across arms that retrieve different numbers of things.
        expect(contextPrecisionAtK(["x"], new Set(["x"]), 5)).toBeCloseTo(0.2, 6)
    })

    it("is 0 for k <= 0", () => {
        expect(contextPrecisionAtK(["x"], new Set(["x"]), 0)).toBe(0)
    })
})

describe("averagePrecisionAtK", () => {
    it("rewards relevant items ranked earlier", () => {
        const R = new Set(["x", "y"])
        const early = averagePrecisionAtK(["x", "y", "q", "q"], R, 4)
        const late = averagePrecisionAtK(["q", "q", "x", "y"], R, 4)
        expect(early).toBeGreaterThan(late)
        expect(early).toBe(1)
    })

    it("equals reciprocal rank when there is exactly one relevant item", () => {
        expect(averagePrecisionAtK(["q", "x"], new Set(["x"]), 5)).toBeCloseTo(0.5, 6)
    })

    it("is 0 when nothing relevant is retrieved", () => {
        expect(averagePrecisionAtK(["q", "q"], new Set(["x"]), 5)).toBe(0)
    })

    it("is 0 when nothing is marked relevant", () => {
        expect(averagePrecisionAtK(["x"], new Set(), 5)).toBe(0)
    })
})

describe("separation", () => {
    it("is mean(gold) minus mean(best non-gold)", () => {
        expect(
            separation([
                { gold: 0.8, topOther: 0.5 },
                { gold: 0.6, topOther: 0.5 },
            ]),
        ).toBeCloseTo(0.2, 6)
    })

    it("goes negative when the best distractor beats the gold on average", () => {
        expect(separation([{ gold: 0.3, topOther: 0.7 }])).toBeCloseTo(-0.4, 6)
    })

    it("is 0 for no rows", () => {
        expect(separation([])).toBe(0)
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/metrics.test.ts
```

Expected: FAIL — `Cannot find module '../metrics'`.

- [ ] **Step 3: Implement `metrics.ts`**

Create `mobile/src/eval/metrics.ts`:

```ts
/** Retrieval metrics. Pure; no embedder, no fixture, no I/O. */

export interface Scored {
    id: string
    score: number
}

export interface SeparationRow {
    /** The gold highlight's score for this question. */
    gold: number
    /** The best score any non-gold highlight got for this question. */
    topOther: number
}

/**
 * 1-based rank of `goldId` once `scored` is sorted by score descending; 0 if it is absent.
 * Ties are broken *against* the gold — a strategy that gives everything the same score should
 * score badly, not accidentally well.
 */
export function rankOf(scored: Scored[], goldId: string): number {
    const gold = scored.find((s) => s.id === goldId)
    if (gold === undefined) return 0
    let better = 0
    for (const s of scored) {
        if (s.id === goldId) continue
        if (s.score >= gold.score) better++
    }
    return better + 1
}

/** Fraction of questions whose gold highlight ranked within the top `k`. */
export function recallAtK(ranks: number[], k: number): number {
    if (ranks.length === 0) return 0
    let hits = 0
    for (const r of ranks) if (r >= 1 && r <= k) hits++
    return hits / ranks.length
}

/** Mean reciprocal rank; a gold that never appeared contributes 0. */
export function mrr(ranks: number[]): number {
    if (ranks.length === 0) return 0
    let total = 0
    for (const r of ranks) if (r >= 1) total += 1 / r
    return total / ranks.length
}

/** Ids in rank order, best first. Score ≤ 0 means "not retrieved" and is excluded — without
 *  this, BM25 arms (densified to every highlight with 0 for non-matches) would count non-matches
 *  as retrievals and their precision would be meaningless. */
export function topK(scored: Scored[], k: number): string[] {
    return [...scored]
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, k)
        .map((s) => s.id)
}

/**
 * |R ∩ retrieved@K| / |R| — of everything that WOULD have answered the question, how much did
 * we surface? Degenerates to recallAtK when |R| = 1, which is why it only earns its place once
 * the fixture carries multi-valued relevance.
 */
export function contextRecallAtK(retrieved: string[], relevant: Set<string>, k: number): number {
    if (relevant.size === 0) return 0
    let hits = 0
    for (const id of retrieved.slice(0, k)) if (relevant.has(id)) hits++
    return hits / relevant.size
}

/**
 * |R ∩ retrieved@K| / K — of what we put in front of the reader (or sent to the LLM), how much
 * deserved to be there? This is the only metric here that punishes padding the top K with noise.
 */
export function contextPrecisionAtK(retrieved: string[], relevant: Set<string>, k: number): number {
    if (k <= 0) return 0
    let hits = 0
    for (const id of retrieved.slice(0, k)) if (relevant.has(id)) hits++
    return hits / k
}

/**
 * Average precision @K — the ranked form of context precision. Rewards relevant items appearing
 * EARLY, not merely inside K, so two arms with identical Precision@K are still separable.
 */
export function averagePrecisionAtK(retrieved: string[], relevant: Set<string>, k: number): number {
    if (relevant.size === 0) return 0
    let hits = 0
    let sum = 0
    const top = retrieved.slice(0, k)
    for (let i = 0; i < top.length; i++) {
        if (relevant.has(top[i])) {
            hits++
            sum += hits / (i + 1)
        }
    }
    return sum / Math.min(relevant.size, k)
}

/**
 * mean(gold score) − mean(best non-gold score).
 *
 * Max-pooling lifts every score, noise included. Recall alone would reward that; this is the
 * number that catches it — a strategy can improve recall while shrinking separation, which
 * means it is winning by luck rather than by discriminating.
 */
export function separation(rows: SeparationRow[]): number {
    if (rows.length === 0) return 0
    let gold = 0
    let other = 0
    for (const r of rows) {
        gold += r.gold
        other += r.topOther
    }
    return (gold - other) / rows.length
}
```

- [ ] **Step 4: Run the tests**

```bash
cd mobile && npx jest src/eval/__tests__/metrics.test.ts && npx tsc --noEmit
```

Expected: 29 passed.

- [ ] **Step 5: Commit**

```bash
cd mobile && git add src/eval/metrics.ts src/eval/__tests__/metrics.test.ts
git commit -m "eval: recall@k, MRR and separation metrics"
```

---

### Task 7: Fixture types, validator and corpus fetch

Before generating 150 highlights, build the thing that will reject a bad one. The validator is what makes "passage is verbatim" a fact rather than a hope.

**Files:**
- Create: `mobile/scripts/fetch-corpus.mjs`
- Create: `mobile/src/eval/fixture.ts`
- Create: `mobile/src/eval/validate.ts`
- Create: `mobile/src/eval/__tests__/fixture.test.ts`
- Create: `mobile/src/eval/fixtures/library.json` (seeded with one worked source)
- Create: `mobile/src/eval/fixtures/held-out.json`
- Modify: `mobile/package.json`

**Interfaces:**
- Consumes: `splitSentences` (Task 5).
- Produces: `type QuestionType = "lexical" | "paraphrase" | "oblique"`, `interface EvalQuestion`, `interface EvalHighlight`, `interface EvalLibrary`, `interface HeldOut`, `lengthBucket(text: string): "1" | "2-3" | "4+"`, `normalizeForMatch(s: string): string`, `isVerbatim(passage: string, source: string): boolean`, `validateLibrary(lib: EvalLibrary): string[]`, `SOURCES` (the 15 sources with their slugs and origins). Tasks 8, 9, 10, 11 and 12 use these.
- Produces: `npm run eval:corpus` and `npm run eval:validate`.

- [ ] **Step 1: Write the corpus fetch script**

Create `mobile/scripts/fetch-corpus.mjs`:

```js
// Downloads the source texts the fixture quotes from, so `npm run eval:validate` can prove
// every passage is verbatim. Git-ignored: the essays are copyrighted, and only short attributed
// quotes ever enter library.json.
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'eval-corpus')

const GUTENBERG = [
  ['meditations', 2680], ['walden', 205], ['on-liberty', 34901], ['origin-of-species', 2009],
  ['pride-and-prejudice', 1342], ['the-prince', 1232], ['federalist-papers', 1404],
  ['sherlock-holmes', 1661], ['franklin-autobiography', 20203], ['tao-te-ching', 216],
]

const ESSAYS = [
  ['aggregation-theory', 'https://stratechery.com/2015/aggregation-theory/'],
  ['everything-is-broken', 'https://danluu.com/everything-is-broken/'],
  ['gervais-principle', 'https://www.ribbonfarm.com/2009/10/07/the-gervais-principle-or-the-office-according-to-the-office/'],
  ['product-market-fit', 'https://longform.asmartbear.com/product-market-fit/'],
  ['salary-negotiation', 'https://www.kalzumeus.com/2012/01/23/salary-negotiation/'],
]

// Deliberately crude: we only need text to substring-match against, not clean article extraction.
function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#8217;|&rsquo;/g, '’').replace(/&#8216;|&lsquo;/g, '‘')
    .replace(/&#8220;|&ldquo;/g, '“').replace(/&#8221;|&rdquo;/g, '”')
    .replace(/&#8212;|&mdash;/g, '—').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'insight-eval/1.0 (retrieval benchmark)' } })
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`)
  return res.text()
}

async function fetchIfMissing(slug, load) {
  const dest = join(OUT, `${slug}.txt`)
  try {
    const existing = await readFile(dest, 'utf8')
    if (existing.length > 1000) { console.log(`ok   ${slug} (${existing.length} chars)`); return }
  } catch { /* not there yet */ }
  const text = await load()
  await writeFile(dest, text)
  console.log(`get  ${slug} (${text.length} chars)`)
}

await mkdir(OUT, { recursive: true })
for (const [slug, id] of GUTENBERG) {
  await fetchIfMissing(slug, () => get(`https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`))
}
for (const [slug, url] of ESSAYS) {
  await fetchIfMissing(slug, async () => htmlToText(await get(url)))
}
console.log(`\ncorpus ready in eval-corpus/ (${GUTENBERG.length + ESSAYS.length} sources)`)
```

Add to `mobile/package.json` scripts:

```json
    "eval:corpus": "node scripts/fetch-corpus.mjs",
    "eval:validate": "tsx src/eval/validate.ts"
```

- [ ] **Step 2: Fetch the corpus**

```bash
cd mobile && npm run eval:corpus && ls -la eval-corpus/ && wc -c eval-corpus/*.txt
```

Expected: 15 files. Gutenberg files are hundreds of KB to a few MB; essay files 20–200 KB. If any essay returns a tiny file, the site served a challenge page — record it and substitute another essay from the same author, updating `SOURCES` in Step 4.

- [ ] **Step 3: Write the failing test**

Create `mobile/src/eval/__tests__/fixture.test.ts`:

```ts
import { SOURCES, isVerbatim, lengthBucket, normalizeForMatch, validateLibrary } from "../fixture"
import type { EvalHighlight, EvalLibrary } from "../fixture"

function highlight(over: Partial<EvalHighlight> = {}): EvalHighlight {
    return {
        id: "walden-01",
        slug: "walden",
        source: "Walden",
        author: "Henry David Thoreau",
        kind: "book",
        text: "The mass of men lead lives of quiet desperation.",
        note: "",
        tags: ["solitude"],
        summary: "Most people live unhappily without ever admitting it.",
        chapter: "Economy",
        questions: [
            { type: "lexical", q: "quiet desperation mass of men" },
            { type: "paraphrase", q: "most people live unhappily without saying so" },
            { type: "oblique", q: "that bit about people just enduring their lives" },
        ],
        ...over,
    }
}

describe("SOURCES", () => {
    it("covers 15 sources with unique slugs", () => {
        expect(SOURCES).toHaveLength(15)
        expect(new Set(SOURCES.map((s) => s.slug)).size).toBe(15)
    })

    it("splits into 10 public-domain books and 5 modern essays", () => {
        expect(SOURCES.filter((s) => s.kind === "book")).toHaveLength(10)
        expect(SOURCES.filter((s) => s.kind === "essay")).toHaveLength(5)
    })
})

describe("lengthBucket", () => {
    it("buckets by sentence count", () => {
        expect(lengthBucket("One sentence only.")).toBe("1")
        expect(lengthBucket("One. Two.")).toBe("2-3")
        expect(lengthBucket("One. Two. Three.")).toBe("2-3")
        expect(lengthBucket("One. Two. Three. Four.")).toBe("4+")
    })
})

describe("normalizeForMatch", () => {
    it("collapses whitespace and unifies smart punctuation", () => {
        expect(normalizeForMatch("don’t   stop\nnow—ever")).toBe("don't stop now-ever")
    })
})

describe("isVerbatim", () => {
    const source = "Chapter I.\n\nThe mass of men lead\nlives of quiet desperation.  What is called resignation..."

    it("accepts a passage that differs only in line wrapping", () => {
        expect(isVerbatim("The mass of men lead lives of quiet desperation.", source)).toBe(true)
    })

    it("rejects a passage that was silently reworded", () => {
        expect(isVerbatim("Most men lead lives of quiet desperation.", source)).toBe(false)
    })
})

describe("validateLibrary", () => {
    const ok: EvalLibrary = { highlights: [highlight()] }

    it("passes a well-formed highlight", () => {
        expect(validateLibrary(ok)).toEqual([])
    })

    it("rejects duplicate ids", () => {
        const lib = { highlights: [highlight(), highlight()] }
        expect(validateLibrary(lib).join(" ")).toContain("duplicate id")
    })

    it("rejects an unknown slug", () => {
        const lib = { highlights: [highlight({ slug: "not-a-source" })] }
        expect(validateLibrary(lib).join(" ")).toContain("unknown slug")
    })

    it("requires exactly one question of each type", () => {
        const lib = {
            highlights: [highlight({ questions: [{ type: "lexical", q: "x" }] })],
        }
        expect(validateLibrary(lib).join(" ")).toContain("question types")
    })

    it("rejects an empty passage, an empty question and empty tags", () => {
        expect(validateLibrary({ highlights: [highlight({ text: "  " })] }).join(" ")).toContain("empty text")
        expect(
            validateLibrary({
                highlights: [
                    highlight({
                        questions: [
                            { type: "lexical", q: " " },
                            { type: "paraphrase", q: "a" },
                            { type: "oblique", q: "b" },
                        ],
                    }),
                ],
            }).join(" "),
        ).toContain("empty question")
        expect(validateLibrary({ highlights: [highlight({ tags: [] })] }).join(" ")).toContain("no tags")
    })

    it("rejects an oblique question that reuses the passage's distinctive words", () => {
        const lib = {
            highlights: [
                highlight({
                    questions: [
                        { type: "lexical", q: "quiet desperation" },
                        { type: "paraphrase", q: "most people are unhappy" },
                        { type: "oblique", q: "that bit about quiet desperation of men" },
                    ],
                }),
            ],
        }
        expect(validateLibrary(lib).join(" ")).toContain("oblique question")
    })
})
```

- [ ] **Step 4: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/fixture.test.ts
```

Expected: FAIL — `Cannot find module '../fixture'`.

- [ ] **Step 5: Implement `fixture.ts`**

Create `mobile/src/eval/fixture.ts`:

```ts
import { splitSentences } from "./chunkers"

/**
 * The shape of the frozen evaluation library, and the rules a highlight has to satisfy to be
 * in it. The point of this file is that "the passage is verbatim" and "the oblique question
 * really is oblique" are checked, not asserted.
 */

export type QuestionType = "lexical" | "paraphrase" | "oblique"

export const QUESTION_TYPES: QuestionType[] = ["lexical", "paraphrase", "oblique"]

export interface EvalQuestion {
    type: QuestionType
    /** How a reader would go looking for this passage. */
    q: string
    /**
     * Every highlight that would legitimately answer this question, INCLUDING the gold one it is
     * nested under. Omit or leave empty to mean "only the gold".
     *
     * This field is the whole reason context precision/recall are worth reporting: with a single
     * relevant document, ContextRecall@K is algebraically identical to Recall@K and
     * AveragePrecision@K is identical to reciprocal rank. Multi-valued relevance is what makes
     * "how much of the top 6 deserved to be there" a question the metrics can answer — and the
     * top 6 is exactly what `ask()` sends to the LLM.
     */
    relevant?: string[]
}

export interface EvalHighlight {
    /** `<slug>-NN`, unique across the library. */
    id: string
    /** Which SOURCES entry this came from. */
    slug: string
    source: string
    author: string
    kind: "book" | "essay"
    /** Verbatim passage. Checked against eval-corpus/<slug>.txt by `npm run eval:validate`. */
    text: string
    /** First-person reader note on roughly half the highlights; "" otherwise. */
    note: string
    tags: string[]
    /**
     * One sentence, max 25 words — the same shape `Prompts.analyze` asks the LLM for at capture.
     * Present so contextual retrieval can be measured: in the real app this text already exists
     * for every clip, so indexing it costs nothing extra.
     */
    summary: string
    /** Chapter title/number where the source makes one visible, else "". */
    chapter: string
    questions: EvalQuestion[]
}

export interface EvalLibrary {
    highlights: EvalHighlight[]
}

/** Questions written by the owner in their own voice. Never used to tune anything. */
export interface HeldOut {
    questions: Array<{ q: string; goldId: string }>
}

export interface SourceRef {
    slug: string
    title: string
    author: string
    kind: "book" | "essay"
    /** Gutenberg ebook id, or the essay URL. Provenance for the verbatim check. */
    origin: string
}

export const SOURCES: SourceRef[] = [
    { slug: "meditations", title: "Meditations", author: "Marcus Aurelius", kind: "book", origin: "gutenberg:2680" },
    { slug: "walden", title: "Walden", author: "Henry David Thoreau", kind: "book", origin: "gutenberg:205" },
    { slug: "on-liberty", title: "On Liberty", author: "John Stuart Mill", kind: "book", origin: "gutenberg:34901" },
    { slug: "origin-of-species", title: "The Origin of Species", author: "Charles Darwin", kind: "book", origin: "gutenberg:2009" },
    { slug: "pride-and-prejudice", title: "Pride and Prejudice", author: "Jane Austen", kind: "book", origin: "gutenberg:1342" },
    { slug: "the-prince", title: "The Prince", author: "Niccolò Machiavelli", kind: "book", origin: "gutenberg:1232" },
    { slug: "federalist-papers", title: "The Federalist Papers", author: "Hamilton, Madison and Jay", kind: "book", origin: "gutenberg:1404" },
    { slug: "sherlock-holmes", title: "The Adventures of Sherlock Holmes", author: "Arthur Conan Doyle", kind: "book", origin: "gutenberg:1661" },
    { slug: "franklin-autobiography", title: "The Autobiography of Benjamin Franklin", author: "Benjamin Franklin", kind: "book", origin: "gutenberg:20203" },
    { slug: "tao-te-ching", title: "Tao Te Ching", author: "Laozi", kind: "book", origin: "gutenberg:216" },
    { slug: "aggregation-theory", title: "Aggregation Theory", author: "Ben Thompson", kind: "essay", origin: "https://stratechery.com/2015/aggregation-theory/" },
    { slug: "everything-is-broken", title: "Everything is broken", author: "Dan Luu", kind: "essay", origin: "https://danluu.com/everything-is-broken/" },
    { slug: "gervais-principle", title: "The Gervais Principle", author: "Venkatesh Rao", kind: "essay", origin: "https://www.ribbonfarm.com/2009/10/07/the-gervais-principle-or-the-office-according-to-the-office/" },
    { slug: "product-market-fit", title: "Product/Market Fit", author: "Jason Cohen", kind: "essay", origin: "https://longform.asmartbear.com/product-market-fit/" },
    { slug: "salary-negotiation", title: "Salary Negotiation", author: "Patrick McKenzie", kind: "essay", origin: "https://www.kalzumeus.com/2012/01/23/salary-negotiation/" },
]

/** The relevance set for a question: its own gold, plus anything else annotated. */
export function relevantSet(h: EvalHighlight, q: EvalQuestion): Set<string> {
    return new Set(q.relevant !== undefined && q.relevant.length > 0 ? q.relevant : [h.id])
}

/** The spec's three length buckets, by sentence count. */
export function lengthBucket(text: string): "1" | "2-3" | "4+" {
    const n = splitSentences(text).length
    if (n <= 1) return "1"
    if (n <= 3) return "2-3"
    return "4+"
}

/**
 * Fold away everything that legitimately differs between a quoted passage and its source file:
 * line wrapping, smart quotes, dashes and case. Anything left over is a real difference.
 */
export function normalizeForMatch(s: string): string {
    return s
        .replace(/[‘’ʼ]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/[–—‒]/g, "-")
        .replace(/…/g, "...")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase()
}

/** True when `passage` appears in `source` up to whitespace and punctuation styling. */
export function isVerbatim(passage: string, source: string): boolean {
    return normalizeForMatch(source).includes(normalizeForMatch(passage))
}

const STOPWORDS = new Set([
    "a", "about", "an", "and", "are", "as", "at", "be", "bit", "but", "by", "did", "do", "does",
    "for", "from", "had", "has", "have", "he", "her", "his", "how", "i", "in", "is", "it", "its",
    "of", "on", "or", "said", "say", "she", "that", "the", "their", "them", "there", "they",
    "this", "to", "was", "were", "what", "when", "where", "which", "who", "why", "with", "you",
])

function contentWords(s: string): Set<string> {
    const out = new Set<string>()
    for (const w of normalizeForMatch(s).split(/[^a-z0-9']+/)) {
        if (w.length > 2 && !STOPWORDS.has(w)) out.add(w)
    }
    return out
}

/**
 * Structural validation. Does NOT check verbatim-ness — that needs the corpus on disk and lives
 * in validate.ts, so this stays pure and runs under `npm test`.
 */
export function validateLibrary(lib: EvalLibrary): string[] {
    const problems: string[] = []
    const slugs = new Set(SOURCES.map((s) => s.slug))
    const seen = new Set<string>()
    /** Every id in the library, so relevant[] can be checked for dangling references. */
    const ids = new Set(lib.highlights.map((h) => h.id))

    for (const h of lib.highlights) {
        const at = `[${h.id}]`
        if (seen.has(h.id)) problems.push(`${at} duplicate id`)
        seen.add(h.id)
        if (!slugs.has(h.slug)) problems.push(`${at} unknown slug "${h.slug}"`)
        if (h.text.trim() === "") problems.push(`${at} empty text`)
        if (h.tags.length === 0) problems.push(`${at} no tags`)
        // Contextual retrieval indexes the summary; an empty one silently weakens that arm.
        if (h.summary.trim() === "") problems.push(`${at} empty summary`)
        if (h.summary.trim().split(/\s+/).length > 25) problems.push(`${at} summary over 25 words`)
        if (h.author.trim() === "" || h.source.trim() === "") problems.push(`${at} missing source or author`)

        const types = h.questions.map((q) => q.type).sort()
        if (JSON.stringify(types) !== JSON.stringify([...QUESTION_TYPES].sort())) {
            problems.push(`${at} question types are ${types.join(",")}, expected one of each`)
        }
        for (const q of h.questions) {
            if (q.q.trim() === "") problems.push(`${at} empty question (${q.type})`)
            if (q.relevant !== undefined) {
                if (!q.relevant.includes(h.id)) {
                    problems.push(`${at} relevant[] for the ${q.type} question omits its own gold id`)
                }
                for (const r of q.relevant) {
                    if (!ids.has(r)) problems.push(`${at} relevant[] names unknown id "${r}"`)
                }
            }
        }

        // An oblique question that borrows the passage's vocabulary is a lexical question in
        // disguise, and would quietly flatter every strategy.
        const oblique = h.questions.find((q) => q.type === "oblique")
        if (oblique !== undefined) {
            const passageWords = contentWords(h.text)
            const shared = [...contentWords(oblique.q)].filter((w) => passageWords.has(w))
            if (shared.length > 1) {
                problems.push(`${at} oblique question shares ${shared.length} content words: ${shared.join(", ")}`)
            }
        }
    }
    return problems
}
```

- [ ] **Step 6: Write the validator script**

Create `mobile/src/eval/validate.ts`:

```ts
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { SOURCES, isVerbatim, lengthBucket, validateLibrary } from "./fixture"
import type { EvalLibrary } from "./fixture"

/** `npm run eval:validate` — structure, verbatim-ness and the per-source length mix. */

const ROOT = join(__dirname, "..", "..")
const corpusPath = (slug: string) => join(ROOT, "eval-corpus", `${slug}.txt`)

const lib = JSON.parse(
    readFileSync(join(__dirname, "fixtures", "library.json"), "utf8"),
) as EvalLibrary

const problems = validateLibrary(lib)

const missingCorpus = SOURCES.filter((s) => !existsSync(corpusPath(s.slug))).map((s) => s.slug)
if (missingCorpus.length > 0) {
    console.error(
        `Corpus missing for: ${missingCorpus.join(", ")}\nRun:  cd mobile && npm run eval:corpus`,
    )
    process.exit(1)
}

const corpus = new Map(SOURCES.map((s) => [s.slug, readFileSync(corpusPath(s.slug), "utf8")]))
for (const h of lib.highlights) {
    const source = corpus.get(h.slug)
    if (source !== undefined && !isVerbatim(h.text, source)) {
        problems.push(`[${h.id}] passage is NOT verbatim in eval-corpus/${h.slug}.txt`)
    }
}

// The length mix is what makes the per-bucket breakdown meaningful.
for (const s of SOURCES) {
    const mine = lib.highlights.filter((h) => h.slug === s.slug)
    if (mine.length === 0) continue
    const counts = { "1": 0, "2-3": 0, "4+": 0 }
    for (const h of mine) counts[lengthBucket(h.text)]++
    if (mine.length !== 10 || counts["1"] !== 4 || counts["2-3"] !== 3 || counts["4+"] !== 3) {
        problems.push(
            `[${s.slug}] length mix is ${mine.length} total / ${counts["1"]}-${counts["2-3"]}-${counts["4+"]}, expected 10 / 4-3-3`,
        )
    }
}

if (problems.length > 0) {
    console.error(`${problems.length} problem(s):`)
    for (const p of problems) console.error(`  ${p}`)
    process.exit(1)
}
console.log(`library.json OK — ${lib.highlights.length} highlights, ${lib.highlights.length * 3} questions`)
```

- [ ] **Step 7: Seed the fixtures with one worked source**

Create `mobile/src/eval/fixtures/held-out.json`:

```json
{
  "questions": []
}
```

Create `mobile/src/eval/fixtures/library.json` with **Walden only, all 10 highlights**, as the worked example the rest of the library copies. Passages must be pasted from `eval-corpus/walden.txt` — read the file, do not recall them. Two entries, showing the noted and un-noted shapes:

```json
{
  "highlights": [
    {
      "id": "walden-01",
      "slug": "walden",
      "source": "Walden",
      "author": "Henry David Thoreau",
      "kind": "book",
      "text": "The mass of men lead lives of quiet desperation.",
      "note": "I keep coming back to this whenever I catch myself defending a routine I never chose.",
      "tags": ["conformity", "despair"],
      "summary": "Most people live unhappily and call their resignation contentment.",
      "chapter": "Economy",
      "questions": [
        { "type": "lexical", "q": "mass of men quiet desperation" },
        { "type": "paraphrase", "q": "most people are unhappy but never admit it" },
        { "type": "oblique", "q": "that line about everyone silently putting up with their lot" }
      ]
    },
    {
      "id": "walden-02",
      "slug": "walden",
      "source": "Walden",
      "author": "Henry David Thoreau",
      "kind": "book",
      "text": "<paste the next verbatim passage from eval-corpus/walden.txt>",
      "note": "",
      "tags": ["simplicity"],
      "summary": "<one sentence, max 25 words, plain English>",
      "chapter": "<chapter if the source shows one, else \"\">",
      "questions": [
        { "type": "lexical", "q": "..." },
        { "type": "paraphrase", "q": "..." },
        { "type": "oblique", "q": "..." }
      ]
    }
  ]
}
```

Fill in `walden-02` through `walden-10` with the same care: 4 one-sentence passages, 3 of 2–3 sentences, 3 of 4–8 sentences; a note on about half.

- [ ] **Step 8: Run the tests and the validator**

```bash
cd mobile && npx jest src/eval/__tests__/fixture.test.ts && npx tsc --noEmit && npm run eval:validate
```

Expected: the unit tests pass, and `eval:validate` prints `library.json OK — 10 highlights, 30 questions`. If it reports a passage as not verbatim, fix the passage — the corpus is right and you are wrong.

- [ ] **Step 9: Commit**

```bash
cd mobile && git add package.json scripts/fetch-corpus.mjs src/eval/fixture.ts src/eval/validate.ts src/eval/__tests__/fixture.test.ts src/eval/fixtures/
git commit -m "eval: fixture schema, verbatim validator and the Walden worked example"
```

---

### Task 8: Strategies

**Files:**
- Create: `mobile/src/eval/strategies.ts`
- Create: `mobile/src/eval/__tests__/strategies.test.ts`

**Interfaces:**
- Consumes: `splitSentences`, `splitWindows` (Task 5); `EvalHighlight` (Task 7); `cosine` from `src/data/vectors.ts`.
- Produces: `interface Strategy { name: string; chunks(h: EvalHighlight): string[]; score(qv: Float32Array, vecs: Float32Array[]): number }`, `composite(h: EvalHighlight): string`, `STRATEGIES: Strategy[]`. Tasks 11 and 12 use these.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/eval/__tests__/strategies.test.ts`:

```ts
import type { EvalHighlight } from "../fixture"
import { STRATEGIES, composite, contextOnly, contextual } from "../strategies"

function highlight(text: string, note = ""): EvalHighlight {
    return {
        id: "x-01",
        slug: "walden",
        source: "Walden",
        author: "Henry David Thoreau",
        kind: "book",
        text,
        note,
        tags: ["t"],
        summary: "A one-line summary of the passage.",
        chapter: "",
        questions: [
            { type: "lexical", q: "a" },
            { type: "paraphrase", q: "b" },
            { type: "oblique", q: "c" },
        ],
    }
}

const by = (name: string) => {
    const s = STRATEGIES.find((x) => x.name === name)
    if (s === undefined) throw new Error(`no strategy ${name}`)
    return s
}

describe("STRATEGIES", () => {
    it("covers the seven strategies under test, with unique names", () => {
        expect(STRATEGIES.map((s) => s.name)).toEqual([
            "whole",
            "sentence-max",
            "window-max",
            "composite-whole",
            "composite-sentence-max",
            "contextual-whole",
            "context-max",
        ])
    })
})

describe("composite", () => {
    it("appends the note on its own line", () => {
        expect(composite(highlight("Passage.", "My note."))).toBe("Passage.\nMy note.")
    })

    it("is just the text when there is no note", () => {
        expect(composite(highlight("Passage."))).toBe("Passage.")
    })
})

describe("contextual", () => {
    it("renders attribution, chapter, tags, summary and note above the passage", () => {
        const h = highlight("The passage.", "My note.")
        h.summary = "A one-line summary."
        h.chapter = "Economy"
        h.tags = ["solitude", "economy"]
        expect(contextual(h)).toBe(
            "Walden — Henry David Thoreau\n" +
                "Chapter: Economy\n" +
                "Tags: solitude, economy\n" +
                "Summary: A one-line summary.\n" +
                "Note: My note.\n" +
                "\n" +
                "The passage.",
        )
    })

    it("omits empty fields rather than emitting a dangling label", () => {
        const h = highlight("The passage.")
        h.summary = ""
        h.chapter = ""
        const out = contextual(h)
        expect(out).not.toContain("Note:")
        expect(out).not.toContain("Chapter:")
        expect(out).not.toContain("Summary:")
        expect(out.endsWith("The passage.")).toBe(true)
    })
})

describe("contextOnly", () => {
    it("is the context block without the passage", () => {
        const h = highlight("The passage.", "My note.")
        h.summary = "A summary."
        const ctx = contextOnly(h)
        expect(ctx).toContain("Summary: A summary.")
        expect(ctx).not.toContain("The passage.")
    })

    it("is empty when the highlight carries no context at all", () => {
        const bare = highlight("The passage.")
        bare.source = ""
        bare.author = ""
        bare.summary = ""
        bare.chapter = ""
        bare.tags = []
        expect(contextOnly(bare)).toBe("")
    })
})

describe("chunks", () => {
    const h = highlight("One thing. Two things. Three things.", "A note.")

    it("whole is a single chunk of the passage", () => {
        expect(by("whole").chunks(h)).toEqual(["One thing. Two things. Three things."])
    })

    it("sentence-max is one chunk per sentence and ignores the note", () => {
        expect(by("sentence-max").chunks(h)).toEqual(["One thing.", "Two things.", "Three things."])
    })

    it("window-max returns the whole passage when it is under one window", () => {
        expect(by("window-max").chunks(h)).toEqual(["One thing. Two things. Three things."])
    })

    it("window-max slides over a long passage", () => {
        const long = highlight(Array.from({ length: 100 }, (_, i) => `w${i}`).join(" "))
        expect(by("window-max").chunks(long)).toHaveLength(3)
    })

    it("composite-whole is one chunk of text plus note", () => {
        expect(by("composite-whole").chunks(h)).toEqual(["One thing. Two things. Three things.\nA note."])
    })

    it("composite-sentence-max splits the note into its own chunk", () => {
        expect(by("composite-sentence-max").chunks(h)).toEqual([
            "One thing.",
            "Two things.",
            "Three things.",
            "A note.",
        ])
    })

    it("never returns an empty chunk list for a non-empty passage", () => {
        for (const s of STRATEGIES) {
            expect(s.chunks(highlight("Anything at all")).length).toBeGreaterThan(0)
        }
    })
})

describe("score", () => {
    const q = new Float32Array([1, 0])
    const near = new Float32Array([1, 0])
    const far = new Float32Array([0, 1])

    it("is the max cosine over the chunks", () => {
        for (const s of STRATEGIES) {
            expect(s.score(q, [far, near])).toBeCloseTo(1, 6)
            expect(s.score(q, [far])).toBeCloseTo(0, 6)
        }
    })

    it("is -1 for a highlight with no chunks, so it always ranks last", () => {
        for (const s of STRATEGIES) expect(s.score(q, [])).toBe(-1)
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/strategies.test.ts
```

Expected: FAIL — `Cannot find module '../strategies'`.

- [ ] **Step 3: Implement `strategies.ts`**

Create `mobile/src/eval/strategies.ts`:

```ts
import { cosine } from "../data/vectors"
import { WINDOW_SIZE, WINDOW_STEP, splitSentences, splitWindows } from "./chunkers"
import type { EvalHighlight } from "./fixture"

/**
 * The four (plus one) ways of representing a highlight for semantic retrieval, per the spec.
 *
 * `chunks` returns *strings*, not vectors, so strategies stay pure and synchronous and the
 * runner can embed the union of every strategy's chunks exactly once — whole/composite-whole
 * and sentence-max/composite-sentence-max overlap heavily on notes-free highlights.
 */

export interface Strategy {
    name: string
    /** The strings to embed and index for this highlight. */
    chunks(h: EvalHighlight): string[]
    /** The highlight's rank key for a query vector, given its chunk vectors. */
    score(qv: Float32Array, vecs: Float32Array[]): number
}

/** Text plus the reader's note, which is otherwise invisible to the embedding channel. */
export function composite(h: EvalHighlight): string {
    return h.note.trim() === "" ? h.text : `${h.text}\n${h.note}`
}

/**
 * Everything the app already knows about a passage, rendered as one string.
 *
 * This is "contextual retrieval" with the expensive part already paid for: the published
 * technique spends an extra LLM call per chunk to synthesise situating context, whereas
 * `Prompts.analyze` already returns title, author, chapter, summary and tags at capture. The
 * summary matters most — an oblique query ("people putting up with their lives") often matches
 * a plain-English summary far better than it matches archaic passage prose.
 *
 * Empty fields are omitted rather than left as dangling labels, so a note-less highlight does
 * not carry the token "Note:" into its vector.
 */
export function contextual(h: EvalHighlight): string {
    const lines: string[] = []
    const attribution = [h.source, h.author].filter((s) => s.trim() !== "").join(" — ")
    if (attribution !== "") lines.push(attribution)
    if (h.chapter.trim() !== "") lines.push(`Chapter: ${h.chapter}`)
    if (h.tags.length > 0) lines.push(`Tags: ${h.tags.join(", ")}`)
    if (h.summary.trim() !== "") lines.push(`Summary: ${h.summary}`)
    if (h.note.trim() !== "") lines.push(`Note: ${h.note}`)
    lines.push("", h.text)
    return lines.join("\n")
}

/** The context block alone, with no passage — the second vector in `context-max`. */
export function contextOnly(h: EvalHighlight): string {
    const full = contextual(h)
    return full.slice(0, full.length - h.text.length).trim()
}

/** Max-pool. -1 for an empty chunk list so such a highlight sorts below any real cosine. */
function maxCosine(qv: Float32Array, vecs: Float32Array[]): number {
    let best = -1
    for (const v of vecs) {
        const c = cosine(qv, v)
        if (c > best) best = c
    }
    return best
}

/** Fall back to the whole string when a splitter yields nothing (e.g. punctuation-only input). */
function orWhole(chunks: string[], whole: string): string[] {
    return chunks.length > 0 ? chunks : [whole]
}

export const STRATEGIES: Strategy[] = [
    {
        name: "whole",
        chunks: (h) => [h.text],
        score: maxCosine,
    },
    {
        name: "sentence-max",
        chunks: (h) => orWhole(splitSentences(h.text), h.text),
        score: maxCosine,
    },
    {
        name: "window-max",
        chunks: (h) => orWhole(splitWindows(h.text, WINDOW_SIZE, WINDOW_STEP), h.text),
        score: maxCosine,
    },
    {
        name: "composite-whole",
        chunks: (h) => [composite(h)],
        score: maxCosine,
    },
    {
        name: "composite-sentence-max",
        chunks: (h) => orWhole(splitSentences(composite(h)), composite(h)),
        score: maxCosine,
    },
    {
        // Contextual retrieval, single vector. The risk this arm exists to expose: every clip
        // from the same book shares the attribution line, so the vectors may drift together and
        // start encoding "which book" rather than "which idea".
        name: "contextual-whole",
        chunks: (h) => [contextual(h)],
        score: maxCosine,
    },
    {
        // Two vectors — the bare passage and the context block — max-pooled. Gets the recall
        // benefit of indexing summary/tags/note without letting them dilute the passage vector,
        // and keeps a clean passage vector available for `related`/`themes`/book detection.
        // This is the shape E4 proposes in docs/rag-architecture.md.
        name: "context-max",
        chunks: (h) => {
            const ctx = contextOnly(h)
            return ctx === "" ? [h.text] : [h.text, ctx]
        },
        score: maxCosine,
    },
]
```

- [ ] **Step 4: Run the tests**

```bash
cd mobile && npx jest src/eval/__tests__/strategies.test.ts && npx tsc --noEmit
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd mobile && git add src/eval/strategies.ts src/eval/__tests__/strategies.test.ts
git commit -m "eval: the five chunk-granularity strategies"
```

---

### Task 9: The BM25 keyword channel

The eval so far measures only the embedding channel. This adds the keyword channel as a set of
measurable arms, so "would BM25 alone do?" is answered with numbers rather than argued. Verified
during planning: `node:sqlite` ships FTS5 **with** `bm25()` and per-column weights, so the harness
needs no new dependency and can use the same virtual-table shape production uses.

**Files:**
- Create: `mobile/src/eval/bm25.ts`
- Create: `mobile/src/eval/__tests__/bm25.test.ts`

**Interfaces:**
- Consumes: `EvalHighlight` (Task 7); `Scored` (Task 6).
- Produces: `buildFtsQuery(q: string, mode: QueryMode): string`; `type QueryMode = "and-prefix" | "or-stopped"`; `interface Bm25Arm { name: string; mode: QueryMode; weights: ColumnWeights; boolean: boolean }`; `BM25_ARMS: Bm25Arm[]`; `class Bm25Index { static build(hs: EvalHighlight[]): Bm25Index; rank(q: string, arm: Bm25Arm): Scored[]; close(): void }`. Task 11 uses these.

**What each arm isolates** — one variable at a time, so a win can be attributed:

| arm | query form | scoring | isolates |
|---|---|---|---|
| `keyword-boolean-and` | `tok1* tok2*` (FTS5 ANDs) | flat 1.0 per hit | **exactly what ships today** |
| `bm25-and` | same | `bm25()`, uniform weights | graded vs boolean |
| `bm25-or` | stopwords stripped, `OR`-joined | `bm25()`, uniform weights | AND vs OR (this is E1) |
| `bm25-or-weighted` | same as `bm25-or` | `bm25()`, text/tags favoured | column weighting |

Production already MATCHes all five columns (`dao.ts:191` has no column filter), so the contextual
part of contextual-BM25 is *already true today* — what is thrown away is the ranking. These arms
recover it.

- [ ] **Step 1: Write the failing test**

Create `mobile/src/eval/__tests__/bm25.test.ts`:

```ts
import { BM25_ARMS, Bm25Index, buildFtsQuery } from "../bm25"
import type { EvalHighlight } from "../fixture"

function h(id: string, text: string, over: Partial<EvalHighlight> = {}): EvalHighlight {
    return {
        id,
        slug: "walden",
        source: "Walden",
        author: "Henry David Thoreau",
        kind: "book",
        text,
        note: "",
        tags: ["solitude"],
        summary: "A summary.",
        chapter: "",
        questions: [
            { type: "lexical", q: "a" },
            { type: "paraphrase", q: "b" },
            { type: "oblique", q: "c" },
        ],
        ...over,
    }
}

describe("buildFtsQuery", () => {
    it("and-prefix reproduces today's production query", () => {
        expect(buildFtsQuery("quiet desperation", "and-prefix")).toBe("quiet* desperation*")
    })

    it("or-stopped strips stopwords and ORs the rest", () => {
        expect(buildFtsQuery("is there anything about quiet desperation?", "or-stopped")).toBe(
            "quiet OR desperation",
        )
    })

    it("strips characters that would break the FTS5 MATCH parser", () => {
        // An unescaped quote or a bare '?' is a syntax error inside MATCH.
        expect(buildFtsQuery('what about "crab" computers?', "or-stopped")).toBe("crab OR computers")
        expect(buildFtsQuery('he said "no"', "and-prefix")).toBe("he* said* no*")
    })

    it("returns an empty string when nothing survives, rather than invalid syntax", () => {
        expect(buildFtsQuery("is there any of the", "or-stopped")).toBe("")
        expect(buildFtsQuery("???", "and-prefix")).toBe("")
    })
})

describe("Bm25Index", () => {
    const corpus = [
        h("w-01", "The mass of men lead lives of quiet desperation."),
        h("w-02", "The best time to plant a tree was twenty years ago.", { tags: ["patience"] }),
        h("w-03", "Simplicity, simplicity, simplicity!", {
            note: "I reread this whenever my desk is buried.",
            summary: "A plea to strip everything back to essentials.",
        }),
    ]
    let index: Bm25Index
    beforeAll(() => {
        index = Bm25Index.build(corpus)
    })
    afterAll(() => index.close())

    const arm = (name: string) => {
        const a = BM25_ARMS.find((x) => x.name === name)
        if (a === undefined) throw new Error(`no arm ${name}`)
        return a
    }

    it("ranks a lexical query onto the right passage", () => {
        const r = index.rank("quiet desperation", arm("bm25-or"))
        expect(r[0].id).toBe("w-01")
    })

    it("returns higher scores for better matches", () => {
        const r = index.rank("quiet desperation", arm("bm25-or"))
        expect(r[0].score).toBeGreaterThan(0)
        for (let i = 1; i < r.length; i++) expect(r[i - 1].score).toBeGreaterThanOrEqual(r[i].score)
    })

    it("returns nothing for a query sharing no terms — the ceiling on first-stage recall", () => {
        expect(index.rank("people putting up with the life they never picked", arm("bm25-or"))).toEqual([])
    })

    it("and-prefix loses a natural-language question that or-stopped finds", () => {
        const q = "is there anything about quiet desperation?"
        expect(index.rank(q, arm("keyword-boolean-and"))).toEqual([])
        expect(index.rank(q, arm("bm25-or"))[0].id).toBe("w-01")
    })

    it("keyword-boolean-and gives every hit the same score", () => {
        const r = index.rank("simplicity", arm("keyword-boolean-and"))
        expect(r.length).toBeGreaterThan(0)
        for (const x of r) expect(x.score).toBe(1)
    })

    it("matches the note and summary columns, not just the passage", () => {
        expect(index.rank("desk buried", arm("bm25-or"))[0].id).toBe("w-03")
        expect(index.rank("essentials", arm("bm25-or"))[0].id).toBe("w-03")
    })

    it("survives a query that reduces to nothing", () => {
        expect(index.rank("is there any of the", arm("bm25-or"))).toEqual([])
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd mobile && npx jest src/eval/__tests__/bm25.test.ts
```

Expected: FAIL — `Cannot find module '../bm25'`.

- [ ] **Step 3: Implement `bm25.ts`**

Create `mobile/src/eval/bm25.ts`:

```ts
import { DatabaseSync } from "node:sqlite"
import type { EvalHighlight } from "./fixture"
import type { Scored } from "./metrics"

/**
 * The keyword channel, as measurable arms.
 *
 * Mirrors production's virtual table exactly — fts5(text, summary, tags, chapter, note) — so a
 * result here transfers to `dao.ts` without re-deriving anything. Uses node:sqlite, which ships
 * FTS5 with bm25() and per-column weights; the harness needs no new dependency.
 *
 * Note what production already does: `ftsIds()` MATCHes with no column filter, so all five
 * columns are searched today. What it discards is the *ranking* — `search()` collapses any hit
 * to a flat +0.5. The `keyword-boolean-and` arm reproduces that, and the rest recover the score.
 */

/** Column order must match the CREATE VIRTUAL TABLE below and production's schema.ts. */
export type ColumnWeights = [text: number, summary: number, tags: number, chapter: number, note: number]

export type QueryMode = "and-prefix" | "or-stopped"

export interface Bm25Arm {
    name: string
    mode: QueryMode
    weights: ColumnWeights
    /** true = reproduce production's flat bonus (every hit scores 1.0) rather than ranking. */
    boolean: boolean
}

const UNIFORM: ColumnWeights = [1, 1, 1, 1, 1]

export const BM25_ARMS: Bm25Arm[] = [
    { name: "keyword-boolean-and", mode: "and-prefix", weights: UNIFORM, boolean: true },
    { name: "bm25-and", mode: "and-prefix", weights: UNIFORM, boolean: false },
    { name: "bm25-or", mode: "or-stopped", weights: UNIFORM, boolean: false },
    // Passage first, then the reader's own words, then tags; chapter is almost never the answer.
    { name: "bm25-or-weighted", mode: "or-stopped", weights: [10, 3, 5, 1, 4], boolean: false },
]

/** FTS5 has no stopword list of its own; questions are mostly stopwords, so we need one. */
const STOPWORDS = new Set([
    "a", "about", "all", "an", "and", "any", "anything", "are", "as", "at", "be", "been", "bit",
    "but", "by", "can", "did", "do", "does", "for", "from", "get", "had", "has", "have", "he",
    "her", "his", "how", "i", "if", "in", "is", "it", "its", "just", "me", "my", "no", "not",
    "of", "on", "one", "or", "our", "out", "said", "say", "she", "so", "some", "something",
    "that", "the", "their", "them", "then", "there", "these", "they", "thing", "things", "this",
    "to", "up", "was", "we", "were", "what", "when", "where", "which", "who", "why", "will",
    "with", "would", "you", "your",
])

/**
 * FTS5's MATCH grammar rejects bare punctuation — an unpaired quote or a trailing `?` is a
 * syntax error, not a no-op — so tokens are reduced to [a-z0-9] before use.
 */
function tokenize(q: string): string[] {
    return q.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t !== "")
}

/** Returns "" when nothing usable survives; callers must treat that as "no keyword hits". */
export function buildFtsQuery(q: string, mode: QueryMode): string {
    const tokens = tokenize(q)
    if (mode === "and-prefix") {
        // Production's exact behaviour: prefix-match every token, space-joined (FTS5 = AND).
        return tokens.map((t) => `${t}*`).join(" ")
    }
    const kept = tokens.filter((t) => !STOPWORDS.has(t))
    return kept.join(" OR ")
}

export class Bm25Index {
    private constructor(
        private readonly db: DatabaseSync,
        private readonly ids: string[],
    ) {}

    static build(highlights: EvalHighlight[]): Bm25Index {
        const db = new DatabaseSync(":memory:")
        db.exec(`CREATE VIRTUAL TABLE clips_fts USING fts5(text, summary, tags, chapter, note)`)
        const insert = db.prepare(
            `INSERT INTO clips_fts(rowid, text, summary, tags, chapter, note) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        const ids: string[] = []
        highlights.forEach((h, i) => {
            // rowid is 1-based; ids[i] maps back to the fixture id.
            insert.run(i + 1, h.text, h.summary, h.tags.join(" "), h.chapter, h.note)
            ids.push(h.id)
        })
        return new Bm25Index(db, ids)
    }

    rank(query: string, arm: Bm25Arm): Scored[] {
        const match = buildFtsQuery(query, arm.mode)
        if (match === "") return []
        // bm25() returns a NEGATIVE number, more negative = better match, so negate it to make
        // "higher is better" hold across every arm and metric.
        const sql = arm.boolean
            ? `SELECT rowid AS rid, 1.0 AS score FROM clips_fts WHERE clips_fts MATCH ?`
            : `SELECT rowid AS rid, -bm25(clips_fts, ${arm.weights.join(", ")}) AS score
               FROM clips_fts WHERE clips_fts MATCH ? ORDER BY score DESC`
        let rows: Array<{ rid: number; score: number }>
        try {
            rows = this.db.prepare(sql).all(match) as Array<{ rid: number; score: number }>
        } catch {
            // A malformed MATCH means no keyword evidence, not a crashed eval.
            return []
        }
        return rows.map((r) => ({ id: this.ids[r.rid - 1], score: r.score }))
    }

    close(): void {
        this.db.close()
    }
}
```

- [ ] **Step 4: Run the tests and the type check**

```bash
cd mobile && npx jest src/eval/__tests__/bm25.test.ts && npx tsc --noEmit
```

Expected: PASS.

If `DatabaseSync` types are missing, add `"node"` to `types` in `mobile/tsconfig.json` (it currently lists only `"jest"`); `node:sqlite` types ship with `@types/node`.

- [ ] **Step 5: Commit**

```bash
cd mobile && git add src/eval/bm25.ts src/eval/__tests__/bm25.test.ts
git commit -m "eval: BM25 keyword-channel arms over FTS5"
```

---

### Task 10: Generate and freeze the library

150 highlights, 450 questions, from the corpus on disk. Every passage is pasted from the source file and proven verbatim by the validator.

**Files:**
- Modify: `mobile/src/eval/fixtures/library.json`

**Interfaces:**
- Consumes: `SOURCES` and the validator (Task 7); `eval-corpus/*.txt` (Task 7 Step 2).
- Produces: the frozen `library.json` — 150 highlights across 15 slugs. Tasks 11 and 12 read it.

- [ ] **Step 1: Generate the remaining 14 sources**

Walden is done. For each of the other 14 slugs, produce 10 highlights following the Walden entries exactly.

REQUIRED SUB-SKILL for this step: use `superpowers:dispatching-parallel-agents` — the 14 sources are fully independent. Dispatch one agent per source with this brief:

> Read `mobile/eval-corpus/<slug>.txt`. Produce a JSON array of 10 `EvalHighlight` objects for
> the source `<slug>` (`source`, `author`, `kind` from `SOURCES` in `mobile/src/eval/fixture.ts`),
> written to `mobile/src/eval/fixtures/parts/<slug>.json`.
>
> - `id` is `<slug>-01` … `<slug>-10`.
> - `text` is **copied character-for-character out of the corpus file** — open the file and copy;
>   never reproduce a passage from memory. Skip Project Gutenberg's licence header and footer,
>   and any site chrome in the essay files.
> - Pick passages **a real reader would highlight**: a claim, an image, a turn of phrase — not
>   a plot beat, a chapter heading or a list of names.
> - Length mix, exactly: 4 passages of one sentence, 3 of two-to-three sentences, 3 of four-to-eight.
> - `note`: a first-person reader note of 1–2 sentences on 5 of the 10; `""` on the other 5.
> - `tags`: 1–3 lowercase single-word or hyphenated themes.
> - `summary`: one sentence, **max 25 words**, plain modern English — the same shape
>   `Prompts.analyze` asks the LLM for at capture time. Say what the passage *means*, do not
>   paraphrase its wording; the contextual-retrieval arms depend on this being genuinely
>   restated rather than a trimmed copy of the passage.
> - `chapter`: the chapter title or number if the corpus file shows one near the passage, else `""`.
> - `questions`: exactly one of each type.
>   - `lexical` reuses distinctive words from the passage.
>   - `paraphrase` states the same idea sharing **no** content words with the passage.
>   - `oblique` is how a reader gropes for it months later ("that bit about…") and must share
>     at most one content word with the passage — the validator rejects two or more.
> - Aim for the question to be answerable by **that passage alone**. If another passage in the
>   same source would answer it equally well, rewrite it.
> - **`relevant`**: after writing all 10 passages for this source, re-read the 30 questions
>   against all 10 passages. If a question is genuinely also answered by another passage here,
>   list it: `"relevant": ["walden-03", "walden-07"]` — gold first, then the others. Omit the
>   field when only the gold answers it, which should be the common case.
>   Judge *"would a reader be satisfied to be shown this passage for this question"*, not
>   *"is this vaguely on the same topic"*. Over-marking inflates every arm's context precision
>   and destroys the metric; under-marking penalises arms that correctly surface a second good
>   passage. When genuinely unsure, leave it out.

- [ ] **Step 2: Merge the parts into `library.json`**

```bash
cd mobile && node -e "
const fs=require('fs');const path=require('path');
const parts=path.join('src/eval/fixtures/parts');
const lib=JSON.parse(fs.readFileSync('src/eval/fixtures/library.json','utf8'));
const have=new Set(lib.highlights.map(h=>h.slug));
for (const f of fs.readdirSync(parts).sort()) {
  const slug=f.replace(/\.json\$/,'');
  if (have.has(slug)) continue;
  lib.highlights.push(...JSON.parse(fs.readFileSync(path.join(parts,f),'utf8')));
}
lib.highlights.sort((a,b)=>a.id.localeCompare(b.id));
fs.writeFileSync('src/eval/fixtures/library.json', JSON.stringify(lib,null,2)+'\n');
console.log(lib.highlights.length+' highlights');
"
```

Expected: `150 highlights`.

Known limitation, to state in the results rather than paper over: relevance is annotated
**within-source only**, because that is what an agent writing one source's 10 passages can judge
reliably. A relevant passage in a *different* book will be counted as a false positive, so
`CtxPrec@6` is a **lower bound**. Fixing that properly means pooled judgments — take the union of
every arm's top 6, judge that pool per question — which is the standard IR method and a
worthwhile follow-up on a 60-question sample, not something to attempt across all 450 by hand.

- [ ] **Step 3: Validate**

```bash
cd mobile && npm run eval:validate
```

Expected: `library.json OK — 150 highlights, 450 questions`.

Every problem it reports is a real defect: a hallucinated passage, a wrong length mix, an oblique question that leaked the passage's vocabulary. Fix the fixture, never the validator. Re-run until clean.

- [ ] **Step 4: Delete the intermediate parts**

```bash
cd mobile && rm -rf src/eval/fixtures/parts
```

- [ ] **Step 5: Hand review**

Read through `library.json` once. For each source spot-check three entries against the checklist in the spec: passage genuinely worth highlighting, question answerable by only that passage, oblique question free of the passage's vocabulary. Fix what fails.

Cross-source duplicate detection is done in Task 11 with `npm run eval -- --audit`; if it flags a pair above cosine 0.9, come back and replace one of them.

- [ ] **Step 6: Commit**

```bash
cd mobile && git add src/eval/fixtures/library.json
git commit -m "eval: freeze the 150-highlight synthetic library"
```

---

### Task 11: The harness

**Files:**
- Create: `mobile/src/eval/run.ts`

**Interfaces:**
- Consumes: everything from Tasks 3, 5, 6, 7, 8, 9.
- Produces: `npm run eval` (markdown results table) and `npm run eval -- --audit` (near-duplicate report). Task 12 reads the numbers it prints.

- [ ] **Step 1: Implement `run.ts`**

Create `mobile/src/eval/run.ts`:

```ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { cosine } from "../data/vectors"
import type { Embedder } from "../ai/types"
import { BM25_ARMS, Bm25Index } from "./bm25"
import type { EmbedderPair } from "./embedderPair"
import { createGemmaPair } from "./gemmaEmbedder"
import { createMiniLmPair } from "./nodeEmbedder"
import { lengthBucket, relevantSet, validateLibrary } from "./fixture"
import type { EvalHighlight, EvalLibrary, HeldOut, QuestionType } from "./fixture"
import {
    averagePrecisionAtK,
    contextPrecisionAtK,
    contextRecallAtK,
    mrr,
    rankOf,
    recallAtK,
    separation,
    topK,
} from "./metrics"
import type { Scored, SeparationRow } from "./metrics"
import { isModelPresent, missingModelMessage } from "./modelPaths"
import { STRATEGIES } from "./strategies"
import type { Strategy } from "./strategies"

/**
 * `npm run eval` — measures every strategy over the frozen library and prints a markdown table.
 * Slow (roughly a minute): it embeds every unique chunk and every question once with the real
 * weights. Nothing here is cached to disk; the numbers must be reproducible from the fixture.
 *
 *   npm run eval                          MiniLM (the shipping embedder)
 *   npm run eval -- --embedder=gemma      EmbeddingGemma-300m, the quality ceiling
 *   npm run eval -- --embedder=gemma@256  ...Matryoshka-truncated to 256 dims
 *   npm run eval -- --audit               plus the near-duplicate report
 */

/** `ask()` sends the top 6 passages to the LLM, so 6 is the cutoff where "was this worth
 *  sending?" is a real question rather than an arbitrary one. */
const CONTEXT_K = 6

interface Row {
    ranks: number[]
    sep: SeparationRow[]
    /** Per-question context metrics @CONTEXT_K. */
    cr: number[]
    cp: number[]
    ap: number[]
}

const emptyRow = (): Row => ({ ranks: [], sep: [], cr: [], cp: [], ap: [] })

const meanOf = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)

function fmt(n: number): string {
    return n.toFixed(3)
}

function table(header: string[], rows: string[][]): string {
    const sep = header.map(() => "---")
    return [header, sep, ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n")
}

/**
 * Embed every distinct string once; whole/composite-whole and the two sentence strategies
 * overlap heavily. Queries and documents get separate maps because an asymmetric model
 * (EmbeddingGemma) gives the same string two different vectors depending on its role.
 */
async function embedAll(
    embedder: Embedder,
    texts: Iterable<string>,
    label: string,
): Promise<Map<string, Float32Array>> {
    const unique = [...new Set(texts)]
    const out = new Map<string, Float32Array>()
    for (let i = 0; i < unique.length; i++) {
        out.set(unique[i], await embedder.embed(unique[i]))
        if ((i + 1) % 200 === 0) console.warn(`  ${label}: ${i + 1}/${unique.length}`)
    }
    return out
}

/**
 * One comparable thing: an embedding strategy or a BM25 arm. Both reduce to "given a question,
 * score every highlight", which is all the metrics need — so they share one reporting path.
 */
interface Arm {
    name: string
    channel: "embedding" | "bm25"
    rank(question: string, qv: Float32Array): Scored[]
}

function embeddingArm(
    strategy: Strategy,
    highlights: EvalHighlight[],
    docVectors: Map<string, Float32Array>,
): Arm {
    return {
        name: strategy.name,
        channel: "embedding",
        rank: (_question, qv) =>
            highlights.map((h) => ({
                id: h.id,
                score: strategy.score(
                    qv,
                    strategy.chunks(h).map((c) => docVectors.get(c)!),
                ),
            })),
    }
}

function bm25Arms(index: Bm25Index, highlights: EvalHighlight[]): Arm[] {
    return BM25_ARMS.map((arm) => ({
        name: arm.name,
        channel: "bm25" as const,
        rank: (question: string) => {
            // FTS5 returns only the rows it matched. Densify to every highlight with 0 for the
            // rest: a passage the keyword channel never retrieved must still be ranked, and
            // rankOf's pessimistic tie-break then puts the gold below every real hit — which is
            // the honest treatment of "first stage missed it".
            const hits = new Map(index.rank(question, arm).map((r) => [r.id, r.score]))
            return highlights.map((h) => ({ id: h.id, score: hits.get(h.id) ?? 0 }))
        },
    }))
}

/** `--embedder=minilm` (default) | `gemma` | `gemma@512` | `gemma@256` | `gemma@128`. */
async function selectPair(argv: string[]): Promise<EmbedderPair> {
    const arg = argv.find((a) => a.startsWith("--embedder="))
    const choice = arg === undefined ? "minilm" : arg.slice("--embedder=".length)
    if (choice === "minilm") {
        if (!isModelPresent()) {
            console.error(missingModelMessage())
            process.exit(1)
        }
        return createMiniLmPair()
    }
    const gemma = /^gemma(?:@(\d+))?$/.exec(choice)
    if (gemma !== null) return createGemmaPair(gemma[1] === undefined ? 768 : Number(gemma[1]))
    console.error(`Unknown --embedder=${choice}. Use minilm, gemma, or gemma@<128|256|512|768>.`)
    process.exit(1)
}

function addObservation(row: Row, scored: Scored[], goldId: string, relevant: Set<string>): void {
    const goldEntry = scored.find((s) => s.id === goldId)
    if (goldEntry === undefined) throw new Error(`gold id "${goldId}" is not in the library`)
    row.ranks.push(rankOf(scored, goldId))
    const gold = goldEntry.score
    let topOther = -1
    for (const s of scored) {
        if (s.id !== goldId && s.score > topOther) topOther = s.score
    }
    row.sep.push({ gold, topOther })

    const retrieved = topK(scored, CONTEXT_K)
    row.cr.push(contextRecallAtK(retrieved, relevant, CONTEXT_K))
    row.cp.push(contextPrecisionAtK(retrieved, relevant, CONTEXT_K))
    row.ap.push(averagePrecisionAtK(retrieved, relevant, CONTEXT_K))
}

function summarise(row: Row): string[] {
    return [
        fmt(recallAtK(row.ranks, 1)),
        fmt(recallAtK(row.ranks, 5)),
        fmt(mrr(row.ranks)),
        fmt(separation(row.sep)),
        String(row.ranks.length),
    ]
}

async function audit(highlights: EvalHighlight[], vectors: Map<string, Float32Array>): Promise<void> {
    console.log("\n## Near-duplicate audit (whole, cosine > 0.9)\n")
    const pairs: string[][] = []
    for (let i = 0; i < highlights.length; i++) {
        for (let j = i + 1; j < highlights.length; j++) {
            const c = cosine(vectors.get(highlights[i].text)!, vectors.get(highlights[j].text)!)
            if (c > 0.9) pairs.push([highlights[i].id, highlights[j].id, fmt(c)])
        }
    }
    console.log(
        pairs.length === 0
            ? "None. Every gold highlight is distinguishable from every other."
            : table(["a", "b", "cosine"], pairs),
    )
}

async function main(): Promise<void> {
    const pair = await selectPair(process.argv)

    const lib = JSON.parse(readFileSync(join(__dirname, "fixtures", "library.json"), "utf8")) as EvalLibrary
    const problems = validateLibrary(lib)
    if (problems.length > 0) {
        console.error(`library.json has ${problems.length} problem(s); run npm run eval:validate`)
        process.exit(1)
    }
    const heldOut = JSON.parse(readFileSync(join(__dirname, "fixtures", "held-out.json"), "utf8")) as HeldOut
    const highlights = lib.highlights

    console.warn(`[${pair.name}] embedding ${highlights.length} highlights across ${STRATEGIES.length} strategies + ${BM25_ARMS.length} bm25 arms...`)
    const chunkTexts: string[] = []
    for (const s of STRATEGIES) for (const h of highlights) chunkTexts.push(...s.chunks(h))
    const questionTexts = highlights.flatMap((h) => h.questions.map((q) => q.q))
    const heldOutTexts = heldOut.questions.map((q) => q.q)
    const vectors = await embedAll(pair.document, chunkTexts, "documents")
    const queryVectors = await embedAll(pair.query, [...questionTexts, ...heldOutTexts], "queries")

    const index = Bm25Index.build(highlights)
    const arms: Arm[] = [
        ...STRATEGIES.map((st) => embeddingArm(st, highlights, vectors)),
        ...bm25Arms(index, highlights),
    ]

    const overall = new Map<string, Row>()
    const byType = new Map<string, Map<QuestionType, Row>>()
    const byBucket = new Map<string, Map<string, Row>>()
    const held = new Map<string, Row>()

    for (const s of arms) {
        overall.set(s.name, emptyRow())
        byType.set(
            s.name,
            new Map<QuestionType, Row>([
                ["lexical", emptyRow()],
                ["paraphrase", emptyRow()],
                ["oblique", emptyRow()],
            ]),
        )
        byBucket.set(
            s.name,
            new Map<string, Row>([
                ["1", emptyRow()],
                ["2-3", emptyRow()],
                ["4+", emptyRow()],
            ]),
        )
        held.set(s.name, emptyRow())

        for (const h of highlights) {
            const bucket = lengthBucket(h.text)
            for (const q of h.questions) {
                const rel = relevantSet(h, q)
                const scored = s.rank(q.q, queryVectors.get(q.q)!)
                addObservation(overall.get(s.name)!, scored, h.id, rel)
                addObservation(byType.get(s.name)!.get(q.type)!, scored, h.id, rel)
                addObservation(byBucket.get(s.name)!.get(bucket)!, scored, h.id, rel)
            }
        }
        for (const q of heldOut.questions) {
            const scored = s.rank(q.q, queryVectors.get(q.q)!)
            addObservation(held.get(s.name)!, scored, q.goldId, new Set([q.goldId]))
        }
    }

    console.log(`\n## Overall — ${pair.name} (${highlights.length} highlights, ${highlights.length * 3} questions)\n`)
    console.log(
        table(
            ["arm", "channel", "R@1", "R@5", "MRR", "separation", "n"],
            arms.map((s) => [s.name, s.channel, ...summarise(overall.get(s.name)!)]),
        ),
    )

    const multi = highlights.some((h) => h.questions.some((q) => (q.relevant?.length ?? 0) > 1))
    console.log(`\n## Context quality @${CONTEXT_K} (what \`ask()\` would send the LLM)\n`)
    if (!multi) {
        console.log(
            "> Every question has a single relevant highlight, so ContextRecall@K is algebraically\n" +
                "> identical to Recall@K and AveragePrecision@K to reciprocal rank. These columns only\n" +
                "> become independent measurements once `relevant[]` is annotated. Reported anyway so\n" +
                "> the degenerate case is visible rather than silently misleading.\n",
        )
    }
    console.log(
        table(
            ["arm", "channel", `CtxPrec@${CONTEXT_K}`, `CtxRecall@${CONTEXT_K}`, `AP@${CONTEXT_K}`, "n"],
            arms.map((s) => {
                const r = overall.get(s.name)!
                return [s.name, s.channel, fmt(meanOf(r.cp)), fmt(meanOf(r.cr)), fmt(meanOf(r.ap)), String(r.ranks.length)]
            }),
        ),
    )

    for (const type of ["lexical", "paraphrase", "oblique"] as QuestionType[]) {
        console.log(`\n## ${type} questions\n`)
        console.log(
            table(
                ["arm", "channel", "R@1", "R@5", "MRR", "separation", "n"],
                arms.map((s) => [s.name, s.channel, ...summarise(byType.get(s.name)!.get(type)!)]),
            ),
        )
    }

    for (const bucket of ["1", "2-3", "4+"]) {
        console.log(`\n## highlights of ${bucket} sentence(s)\n`)
        console.log(
            table(
                ["arm", "channel", "R@1", "R@5", "MRR", "separation", "n"],
                arms.map((s) => [s.name, s.channel, ...summarise(byBucket.get(s.name)!.get(bucket)!)]),
            ),
        )
    }

    console.log(`\n## Held-out (${heldOut.questions.length} blind-written questions)\n`)
    if (heldOut.questions.length === 0) {
        console.log("Not yet written. See Task 11 Step 6 — 20 questions written blind from passages alone.")
    } else {
        console.log(
            table(
                ["arm", "channel", "R@1", "R@5", "MRR", "separation", "n"],
                arms.map((s) => [s.name, s.channel, ...summarise(held.get(s.name)!)]),
            ),
        )
    }

    if (process.argv.includes("--audit")) await audit(highlights, vectors)
    index.close()
}

main().catch((e) => {
    console.error(e)
    process.exit(1)
})
```

- [ ] **Step 2: Run it on the shipping embedder**

```bash
cd mobile && npm run eval
```

Expected: progress lines on stderr, then the overall table, three by-question-type tables, three by-length tables, and the held-out placeholder. Runtime around a minute.

Read the `bm25` rows against the `embedding` rows **per question type** — that comparison is the
whole point of including them:

- `keyword-boolean-and` is *what ships today*. Its `lexical` row is the honest current state of
  search, and its `oblique` row should be near zero.
- `bm25-or` vs `keyword-boolean-and` measures E1 (OR the tokens, strip stopwords) on its own.
- `bm25-or-weighted` vs `bm25-or` measures column weighting on its own.
- If any `bm25` arm approaches the embedding arms on `oblique`, that is a genuine surprise and
  worth re-checking the fixture for vocabulary leakage before believing it.

- [ ] **Step 3: Run the duplicate audit**

```bash
cd mobile && npm run eval -- --audit
```

Expected: `None.` If it lists pairs, go back to Task 10 Step 5 and replace one highlight from each pair, then re-run.

- [ ] **Step 4: Measure the ceiling with EmbeddingGemma**

```bash
cd mobile && npm run eval -- --embedder=gemma > /tmp/eval-gemma-768.md
cd mobile && npm run eval -- --embedder=gemma@256 > /tmp/eval-gemma-256.md
```

Slower than MiniLM — 24 layers against 6 — so expect several minutes each.

The four `bm25` rows are identical in every run (the keyword channel has no embedder); ignore
them when diffing MiniLM against Gemma, and read them only from the Step 2 output.

Two questions to answer from these tables, and they are independent:

1. **Does the winning chunking strategy change with the embedder?** If `whole` wins on MiniLM but `sentence-max` wins on Gemma, the strategy decision is entangled with the model and the conclusion must say so rather than pretending one number settles it.
2. **How large is the MiniLM → Gemma gap on R@5 and MRR, especially on oblique questions?** That gap is the entire case for (or against) building a ~200 MB download feature. A small gap closes the question in MiniLM's favour permanently; a large one on oblique questions makes it a real product decision.

`gemma@256` also tells you whether Matryoshka truncation is free — at 256 dims the stored vectors are smaller than MiniLM's 384, so if quality holds, only model size is left as an objection.

- [ ] **Step 5: Type check and commit**

```bash
cd mobile && npx tsc --noEmit && npx jest
git add src/eval/run.ts
git commit -m "eval: harness that scores every strategy over the frozen library"
```

- [ ] **Step 6: Write the held-out set under blind conditions**

The spec wanted these written by the owner, in a voice the fixture never saw. The owner has
instead asked for them to be generated (2026-08-25). **Be honest about what that costs:** author
independence is gone, so a systematic blind spot in how this project phrases questions will not
be caught by this set. What can still be preserved is *process* independence, and the procedure
below exists to preserve it. Do not shortcut it — a held-out set generated the same way as
`library.json` would measure nothing at all and would be worse than an empty file, because it
would look like evidence.

First, build the blind input — passages **stripped of their questions, tags and notes**, so the
writer cannot echo vocabulary it has already seen used for retrieval:

```bash
cd mobile && node -e "
const fs=require('fs');
const lib=JSON.parse(fs.readFileSync('src/eval/fixtures/library.json','utf8'));
const blind=lib.highlights.map(h=>({id:h.id,source:h.source,author:h.author,text:h.text}));
fs.writeFileSync('/tmp/blind-passages.json', JSON.stringify(blind,null,2));
console.log(blind.length+' passages, questions/tags/notes stripped');
"
```

Then dispatch **one subagent** (REQUIRED SUB-SKILL: `superpowers:dispatching-parallel-agents`)
whose entire context is `/tmp/blind-passages.json`. It must not read `library.json`,
`fixture.ts`, or this plan. Brief:

> You are given `/tmp/blind-passages.json`: 150 passages someone highlighted while reading,
> each with an `id`, `source`, `author` and `text`.
>
> Pick 20 passages spread across at least 12 different sources, and for each write **one**
> question, as that reader would type it into a search box **months later, from memory, without
> the book in front of them**. That is the register: half-remembered, approximate, often
> describing the *shape* of an idea rather than its words. "that thing about how the people who
> seem calmest are the ones who decided not to argue" — not "what does Marcus Aurelius say
> about equanimity".
>
> Rules:
> - Do not quote the passage. Aim for **zero** content words shared with it; one is tolerable.
> - No author names, book titles, or proper nouns from the passage.
> - Lowercase, conversational, no question mark needed. Fragments are realistic and fine.
> - The question must be answerable by that passage and no other in the file. Check the other
>   149 before committing to one.
> - Vary the framing: some as a half-remembered image, some as a problem the reader is having
>   now, some as a disagreement they want to re-read.
>
> Write `mobile/src/eval/fixtures/held-out.json`:
>
> ```json
> {
>   "questions": [
>     { "q": "the bit about most people quietly putting up with a life they never picked", "goldId": "walden-01" }
>   ]
> }
> ```

That worked example is the calibration target: `walden-01` is *"The mass of men lead lives of
quiet desperation."*, and the question shares **no** content word with it — not "mass", "men",
"lives", "quiet" or "desperation". Three more at the right pitch, to include in the brief:

```json
{ "q": "something about how the thing you build only matters if someone actually wanted it", "goldId": "product-market-fit-03" },
{ "q": "that argument that you should let people be wrong out loud instead of shutting them up", "goldId": "on-liberty-02" },
{ "q": "the idea that being the only one who knows how something works is a kind of power", "goldId": "gervais-principle-05" }
```

Those `goldId`s are illustrative — the agent must use ids that actually exist in the blind file,
and `npm run eval` will throw `gold id "x" is not in the library` if one does not.

- [ ] **Step 7: Verify the held-out set is genuinely held out**

```bash
cd mobile && node -e "
const fs=require('fs');
const lib=JSON.parse(fs.readFileSync('src/eval/fixtures/library.json','utf8'));
const held=JSON.parse(fs.readFileSync('src/eval/fixtures/held-out.json','utf8'));
const byId=new Map(lib.highlights.map(h=>[h.id,h]));
const STOP=new Set(['a','about','an','and','are','as','at','be','bit','but','by','did','do','does','for','from','had','has','have','he','her','his','how','i','in','is','it','its','of','on','only','or','out','said','say','she','some','something','that','the','their','them','then','there','they','thing','this','to','up','was','were','what','when','where','which','who','why','with','you','your']);
const words=s=>new Set(s.toLowerCase().split(/[^a-z0-9']+/).filter(w=>w.length>2&&!STOP.has(w)));
let bad=0;
if(held.questions.length!==20){console.log('EXPECTED 20 QUESTIONS, GOT '+held.questions.length);bad++;}
console.log('sources covered:', new Set(held.questions.map(q=>byId.get(q.goldId)?.slug)).size);
const seen=new Set();
for(const q of held.questions){
  const h=byId.get(q.goldId);
  if(!h){console.log('MISSING GOLD '+q.goldId);bad++;continue;}
  if(seen.has(q.goldId)){console.log('DUPLICATE GOLD '+q.goldId);bad++;}
  seen.add(q.goldId);
  const pw=words(h.text), shared=[...words(q.q)].filter(w=>pw.has(w));
  if(shared.length>1){console.log('LEAK '+q.goldId+': '+shared.join(', '));bad++;}
  const libQs=h.questions.map(x=>x.q.toLowerCase());
  if(libQs.includes(q.q.toLowerCase())){console.log('COPIED FROM library.json: '+q.goldId);bad++;}
}
console.log(bad===0?'held-out.json OK':bad+' problem(s)');
process.exit(bad===0?0:1);
"
```

Every `LEAK` is a question that borrowed the passage's vocabulary and would flatter every
strategy; rewrite it. Every `COPIED` means the blind protocol was broken — regenerate.

- [ ] **Step 8: Freeze it**

```bash
cd mobile && npm run eval | tail -20
git add src/eval/fixtures/held-out.json
git commit -m "eval: 20 held-out questions written blind from passages alone"
```

From this commit on, **the held-out numbers are reported, never optimised against.** If a later
change improves the main tables but degrades held-out, that is the set doing its job: it means
the change fitted the question style rather than improving retrieval. Do not respond by
rewriting the held-out questions.

---

### Task 12: Baseline guard and the decision record

The experiment is worthless if nobody acts on it, and the embedder is worthless if it can silently regress. This task closes both.

**Files:**
- Create: `mobile/src/eval/__tests__/baseline.test.ts`
- Modify: `docs/rag-architecture.md`

**Interfaces:**
- Consumes: everything above.
- Produces: a `npm test` guard on `whole`'s Recall@5, and the decision-log entry that adopts a strategy.

- [ ] **Step 1: Write the baseline guard test**

Create `mobile/src/eval/__tests__/baseline.test.ts`:

```ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { validateLibrary } from "../fixture"
import type { EvalLibrary } from "../fixture"
import { rankOf, recallAtK } from "../metrics"
import { isModelPresent } from "../modelPaths"
import { createNodeEmbedder } from "../nodeEmbedder"
import { STRATEGIES } from "../strategies"

/**
 * The one non-pure test in `npm test`: 20 highlights, the `whole` strategy, the real weights.
 * It exists so the embedder cannot silently regress — a bad tokenizer change or a swapped model
 * would tank Recall@5 long before anyone thought to re-run the full eval.
 *
 * Skips (loudly) without models/, so a fresh clone's `npm test` still passes. CI must run
 * `npm run models:fetch` first.
 */

const withModel = isModelPresent() ? describe : describe.skip
if (!isModelPresent()) {
    console.warn("baseline guard skipped: run `npm run models:fetch` to enable it")
}

/** Recorded from the first clean `npm run eval`; see docs/rag-architecture.md. */
const BASELINE_RECALL_AT_5 = 0.0 // <- replace in Step 3

withModel("baseline: whole strategy on a 20-highlight slice", () => {
    jest.setTimeout(180_000)

    it("keeps Recall@5 at or above the recorded baseline", async () => {
        const lib = JSON.parse(
            readFileSync(join(__dirname, "..", "fixtures", "library.json"), "utf8"),
        ) as EvalLibrary
        expect(validateLibrary(lib)).toEqual([])

        const highlights = lib.highlights.slice(0, 20)
        const whole = STRATEGIES.find((s) => s.name === "whole")!
        const embedder = await createNodeEmbedder()

        const vectors = new Map<string, Float32Array>()
        for (const h of highlights) vectors.set(h.text, await embedder.embed(h.text))

        const ranks: number[] = []
        for (const h of highlights) {
            for (const q of h.questions) {
                const qv = await embedder.embed(q.q)
                const scored = highlights.map((x) => ({
                    id: x.id,
                    score: whole.score(qv, [vectors.get(x.text)!]),
                }))
                ranks.push(rankOf(scored, h.id))
            }
        }

        expect(recallAtK(ranks, 5)).toBeGreaterThanOrEqual(BASELINE_RECALL_AT_5)
    })
})
```

- [ ] **Step 2: Run it to see the real number**

```bash
cd mobile && npx jest src/eval/__tests__/baseline.test.ts
```

With `BASELINE_RECALL_AT_5 = 0.0` this passes. Add a temporary `console.warn(recallAtK(ranks, 5))` before the assertion, re-run, note the value, then remove the `console.warn`.

- [ ] **Step 3: Record the baseline**

Set `BASELINE_RECALL_AT_5` to the measured value **minus 0.05** (room for ONNX runtime float noise across machines), rounded to two decimals, and update the comment to say when it was recorded. Re-run:

```bash
cd mobile && npx jest && npx tsc --noEmit
```

Expected: the whole suite passes, including the guard.

- [ ] **Step 4: Run the full eval and capture the tables**

```bash
cd mobile && npm run eval -- --audit > /tmp/eval-results.md 2>/dev/null && cat /tmp/eval-results.md
```

Have `/tmp/eval-gemma-768.md` and `/tmp/eval-gemma-256.md` from Task 11 Step 4 to hand as well — the decision record covers both questions.

- [ ] **Step 5: Fill in the results in `docs/rag-architecture.md`**

**The design decisions are already recorded — do not duplicate them.** Four entries were written
into the decision log during planning on 2026-08-25 ("What embedder, exactly?", "ExecuTorch or
ONNX on device?", "Should we use EmbeddingGemma-300m instead?", "How do we decide chunk
granularity without guessing?"), and the stale ExecuTorch references elsewhere in the doc were
reconciled at the same time. The `Pipeline (current)` block already names the pinned model.

This task adds the **numbers**. In the existing entries:

1. In *"How do we decide chunk granularity without guessing?"* — append a `**Results:**` bullet
   with the overall table, then the by-question-type and by-length tables, then a
   `**Held-out:**` bullet carrying the table *and* its caveat (generated blind rather than
   owner-written: it detects overfitting to the question set, not a blind spot shared by whoever
   wrote both). Then a `**Decision:**` naming the winning strategy and what it is adopted for,
   and a `**Why:**` that reads the separation column honestly — a strategy that wins Recall@5
   while losing separation is winning by lifting noise, not by discriminating. Change
   `Status: planned, not yet run` to `measured`, noting that adoption in `repository.ts` (with a
   migration to multi-vector storage if a max-pool strategy won) is a follow-up.
2. In *"Should we use EmbeddingGemma-300m instead?"* — replace the "Not evidence yet" bullet with
   the real MiniLM vs `gemma` vs `gemma@256` comparison, overall and oblique rows.
3. In *"The RN port switches USE → MiniLM..."* — the `SIM_*` entry already carries the measured
   ~0.25 / ~0.06 band. If the eval produced a better-grounded distribution, tighten it.

If the numbers produced a decision nobody anticipated, add a new entry for that — but only then.

If `composite-whole` and `composite-sentence-max` both lost, say so explicitly against the E3/E4
rows in "Experiments to run": that is evidence the note channel does not belong in the passage
vector, and it should stop the two parked experiments from being re-litigated from scratch.

- [ ] **Step 6: Commit**

```bash
cd /home/aswinmanohar/insight && git add mobile/src/eval/__tests__/baseline.test.ts docs/rag-architecture.md
git commit -m "eval: baseline guard and the chunk-granularity decision record"
```

---

## Outstanding after this plan

State these plainly in the final report rather than letting them pass as done:

1. **The held-out set is generated, not owner-written** (Task 11, Steps 6–8), at the owner's instruction. It is written blind — from passages stripped of their questions, tags and notes, by an agent that never sees `library.json` — and machine-checked for vocabulary leakage, so it still detects overfitting to the *question set*. It cannot detect a blind spot shared by whoever wrote both sets. If the owner ever writes 20 in their own voice, replacing this file costs nothing and strictly improves the signal; the harness needs no change.
2. **Device parity** (Task 4, Steps 7–8) needs real hardware on both platforms. If either was not verified, the on-device embedder is unproven and the harness numbers do not yet transfer to the phone.
3. **`SIM_FLOOR` / `SIM_RELATED` / `SIM_CLUSTER` / `SIM_SAME_BOOK`** in `repository.ts` remain USE-era placeholders. This plan proves they are wrong for MiniLM but does not fix them.
4. **Adoption** — wiring the winning strategy into `repository.ts`, with a migration to multi-vector storage if a max-pool strategy won, is deliberately a separate task with its own plan.
5. **The EmbeddingGemma question is measured, not settled.** If the gap on oblique questions turns out large, the follow-up is a download-on-first-run feature (~200 MB, progress UI, storage management, the app fully usable before the model arrives) *plus* a pure-TS SentencePiece unigram tokenizer to keep Node/device parity provable. That is its own spec, and nothing in this plan commits to it.
6. **If a `composite-*` strategy wins, adoption is blocked on a re-embed path that does not exist yet.** Today only `clip.text` is embedded and text is immutable after capture, so the vector is write-once: `Repository.update()` does `{ ...clip, bookId }` and carries the old embedding through, which is correct. Putting the note inside the vector makes it mutable, and `ClipDao.update()` persists whatever `embedding` it is handed — so a note edit that skips re-embedding leaves a stale vector and **nothing errors**; search just quietly degrades. Adoption must therefore ship with (a) a re-embed on every write touching `text`/`note`/`tags`, not merely a backfill migration, (b) a test that edits a note and asserts the stored vector changed, and (c) a decision on tag edits. Note editing is not built in the repository at all yet, so this is a design decision to take before the feature, not a retrofit. Conversely, a text-only winner keeps the embedding write-once and makes this whole bug class impossible — weigh that alongside the recall numbers, because the tables will not show it.
