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
