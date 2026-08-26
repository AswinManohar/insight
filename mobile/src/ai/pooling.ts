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
