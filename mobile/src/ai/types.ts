/** Embeds text into a vector for semantic search / clustering. */
export interface Embedder {
    embed(text: string): Promise<Float32Array>
}

/** On-device (or, later, remote) LLM gateway. */
export interface LlmGateway {
    readonly isReady: boolean
    /** Null when ready; else a short user-facing reason it isn't (offline, quota exhausted, ...). */
    readonly unavailableReason: string | null
    generate(prompt: string, temperature?: number): Promise<string>
}
