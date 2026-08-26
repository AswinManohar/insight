import { readFileSync } from "node:fs"
import { AutoModel, Tensor, env } from "@huggingface/transformers"
import type { Embedder } from "../ai/types"
import { EMBEDDING_DIM, meanPool } from "../ai/pooling"
import { buildVocab, encode, type Vocab } from "../ai/tokenizer"
import { symmetricPair, type EmbedderPair } from "./embedderPair"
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

/** MiniLM is symmetric: a query and a passage go through the same model, unprefixed. */
export async function createMiniLmPair(): Promise<EmbedderPair> {
    return symmetricPair("minilm", await createNodeEmbedder())
}
