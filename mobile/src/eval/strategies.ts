import { cosine } from "../data/vectors"
import { WINDOW_SIZE, WINDOW_STEP, splitSentences, splitWindows } from "./chunkers"
import type { EvalHighlight } from "./fixture"

/**
 * The ways of representing a highlight for semantic retrieval, per the spec plus the contextual
 * arms.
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
