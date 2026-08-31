import type { Analysis } from "./prompts"

/** No-LLM fallback so the app is fully usable before a model is installed. */

const STOP = new Set([
    "the", "a", "an", "and", "or", "but", "of", "to", "in", "on", "for", "with", "as", "by", "at", "from", "that", "this",
    "these", "those", "it", "its", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does",
    "did", "not", "no", "so", "if", "then", "than", "which", "who", "whom", "what", "when", "where", "why", "how", "all",
    "any", "each", "few", "more", "most", "other", "some", "such", "only", "own", "same", "too", "very", "can", "will",
    "just", "should", "now", "he", "she", "they", "we", "you", "i", "his", "her", "their", "our", "your", "my", "me", "him",
    "them", "us", "into", "over", "under", "about", "after", "before", "between", "through", "during", "without",
    "would", "could", "also", "there", "here", "up", "down", "out", "because", "while", "one", "two", "may", "might",
    "must", "shall", "upon", "yet", "even", "much", "many", "like", "said", "says", "made", "make", "every", "never",
    "always", "still", "well", "way", "thing", "things", "them", "himself", "herself", "itself", "themselves",
])

export function cleanTags(tags: string[]): string[] {
    const out: string[] = []
    const seen = new Set<string>()
    for (const t of tags) {
        const cleaned = t.toLowerCase().replace(/[^a-z0-9 \-]/g, "").trim()
        if (cleaned.length < 2 || cleaned.length > 30) continue
        if (seen.has(cleaned)) continue
        seen.add(cleaned)
        out.push(cleaned)
        if (out.length >= 6) break
    }
    return out
}

/** Crude keyword tags: most frequent non-stopwords, longer words weighted up. */
export function keywordTags(text: string, n: number = 5): string[] {
    const counts = new Map<string, number>()
    const re = /[A-Za-z][A-Za-z'\-]{2,}/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
        const w = m[0].toLowerCase().replace(/^['\-]+|['\-]+$/g, "")
        if (STOP.has(w) || w.length < 4) continue
        counts.set(w, (counts.get(w) ?? 0) + 1 + (w.length - 4) * 0.15)
    }
    return Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([k]) => k)
}

/** First sentence, clipped. */
export function summary(text: string): string {
    const parts = text.split(/(?<=[.!?])\s+/)
    const first = (parts.length > 0 ? parts[0] : "").trim()
    return first.length > 160 ? first.slice(0, 157) + "…" : first
}

/**
 * Try to spot a running head like "CHAPTER 3" / "3 · The Second Mountain" in page context.
 * Returns (chapterGuess).
 */
export function chapterGuess(pageContext: string): string {
    const lines = pageContext.split("\n").map((l) => l.trim()).filter((l) => l.length > 0)
    const head = [...lines.slice(0, 3), ...lines.slice(Math.max(0, lines.length - 2))]
    const re = /^(chapter|part)\s+[\divxlc]+/i
    const found = head.find((l) => re.test(l))
    return found ? found.slice(0, 60) : ""
}

/**
 * Running heads ("MEDITATIONS", "The Second Mountain") sit at the very top or bottom of a
 * page. Pick a short, non-sentence line there as a low-confidence title guess.
 */
export function titleGuess(pageContext: string): string {
    const lines = pageContext.split("\n").map((l) => l.trim()).filter((l) => l.length > 0)
    const edgeRaw = [...lines.slice(0, 2), ...lines.slice(Math.max(0, lines.length - 2))]
    const edge = Array.from(new Set(edgeRaw))
    const bad = /^(chapter|part|book|section)\b|^[\divxlc.\s]+$/i
    const cand = edge.find((l) => {
        const letters = (l.match(/\p{L}/gu) ?? []).length
        return (
            l.length >= 3 && l.length <= 40 &&
            letters >= l.length * 0.6 &&
            !l.endsWith(".") && !l.endsWith(",") &&
            !bad.test(l) &&
            l.split(" ").length <= 6 &&
            (l === l.toUpperCase() ||
                l.split(" ").every((w) => (w.length > 0 && /[A-Z]/.test(w[0])) || w.length <= 3))
        )
    })
    if (cand === undefined) return ""
    // Strip a trailing "BOOK TWO" / "CHAPTER 3" that OCR may have merged onto the same line.
    const stripped = cand.replace(/\s+(book|chapter|part)\s+[\w]+$/i, "").trim()
    if (stripped === stripped.toUpperCase()) {
        return stripped
            .toLowerCase()
            .split(" ")
            .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
            .join(" ")
    }
    return stripped
}

export function analyze(passage: string, pageContext: string): Analysis {
    const title = titleGuess(pageContext)
    return {
        title,
        author: "",
        summary: "", // a first-sentence "summary" only repeats the passage; leave it to the LLM
        tags: keywordTags(passage),
        chapter: chapterGuess(pageContext),
        confidence: title.trim().length === 0 ? 0.0 : 0.3,
        kind: "quote",
        source: "heuristic",
    }
}
