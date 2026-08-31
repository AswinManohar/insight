import { cleanTags } from "./heuristics"

/** Structured result of analysing a highlighted passage. */
export interface Analysis {
    title: string
    author: string
    confidence: number
    chapter: string
    summary: string
    tags: string[]
    kind: string
    source: string // "llm" | "heuristic"
}

export function defaultAnalysis(overrides: Partial<Analysis> = {}): Analysis {
    return {
        title: "",
        author: "",
        confidence: 0.0,
        chapter: "",
        summary: "",
        tags: [],
        kind: "quote",
        source: "heuristic",
        ...overrides,
    }
}

/**
 * Book recognition + organisation in one shot. Page context (running heads, chapter titles)
 * is what usually gives the book away; the passage itself gives tags/summary.
 */
export function analyze(
    passage: string,
    pageContext: string,
    knownBooks: string[],
): string {
    const known = knownBooks.length === 0
        ? "(none yet)"
        : knownBooks.map((b) => `- ${b}`).join("\n")
    return `You are a librarian AI running on a phone. A reader photographed a page of a physical book and highlighted a passage.

TASK: Identify the book if you can, and organise the passage. Respond with ONLY a JSON object, no prose, no markdown fences:
{"title": "...", "author": "...", "confidence": 0.0-1.0, "chapter": "...", "summary": "...", "tags": ["...", "..."], "kind": "quote|insight|idea"}

Rules:
- "title"/"author": your best guess of the book. Use page headers/footers, chapter names, character names, distinctive phrasing. If you genuinely cannot tell, use "" and confidence <= 0.2. Never invent a plausible-sounding but unknown book; low confidence is fine.
- If the passage clearly belongs to one of the reader's existing books, reuse that exact title.
- "chapter": chapter title/number if visible in the page, else "".
- "summary": one sentence (max 25 words) capturing the idea of the highlighted passage.
- "tags": 3 to 6 short lowercase topical tags (concepts, themes, disciplines), no book title, no author, single words or two-word phrases.
- "kind": "quote" if it reads as a memorable line worth quoting verbatim, "insight" if it is an explanatory idea/argument, "idea" if it is actionable advice or a technique.

Reader's existing books:
${known}

PAGE CONTEXT (OCR of the full page, may contain noise):
<<<
${pageContext.slice(0, 1800)}
>>>

HIGHLIGHTED PASSAGE:
<<<
${passage.slice(0, 1500)}
>>>

JSON:`
}

export function ask(question: string, contexts: Array<[string, string]>): string {
    const ctx = contexts
        .map(([meta, text], i) => `[${i + 1}] (${meta})\n${text}`)
        .join("\n\n")
    return `You answer questions using ONLY the reader's saved book highlights below. Cite passages as [n]. If the highlights don't contain the answer, say so briefly.

HIGHLIGHTS:
${ctx}

QUESTION: ${question}

ANSWER:`
}

/** Tolerant JSON extraction: models sometimes wrap output in fences or add chatter. */
export function parseAnalysis(raw: string): Analysis | null {
    const start = raw.indexOf("{")
    const end = raw.lastIndexOf("}")
    if (start < 0 || end <= start) return null
    let obj: Record<string, unknown>
    try {
        const parsed: unknown = JSON.parse(raw.slice(start, end + 1))
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null
        obj = parsed as Record<string, unknown>
    } catch {
        return null
    }

    const str = (k: string): string => {
        const v = obj[k]
        return typeof v === "string" ? v.trim() : ""
    }

    let tags: string[]
    if (Array.isArray(obj["tags"])) {
        tags = (obj["tags"] as unknown[])
            .filter((t): t is string => typeof t === "string")
    } else if (typeof obj["tags"] === "string") {
        tags = (obj["tags"] as string).split(",")
    } else {
        tags = []
    }

    const titleRaw = str("title")
    const title = titleRaw.toLowerCase() === "unknown" || titleRaw === "null" ? "" : titleRaw
    const authorRaw = str("author")
    const author = authorRaw.toLowerCase() === "unknown" || authorRaw === "null" ? "" : authorRaw

    const confidenceVal = obj["confidence"]
    const confidence = typeof confidenceVal === "number" ? confidenceVal : 0.0

    const kindRaw = str("kind").toLowerCase()
    const kind = ["quote", "insight", "idea"].includes(kindRaw) ? kindRaw : "quote"

    return {
        title,
        author,
        confidence,
        chapter: str("chapter"),
        summary: str("summary"),
        tags: cleanTags(tags),
        kind,
        source: "llm",
    }
}
