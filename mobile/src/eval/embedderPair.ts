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
