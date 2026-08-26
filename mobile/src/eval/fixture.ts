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

/** Questions written blind from the passages alone. Never used to tune anything. */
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
