import { SOURCES, isVerbatim, lengthBucket, normalizeForMatch, relevantSet, validateLibrary } from "../fixture"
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

describe("relevantSet", () => {
    it("falls back to just the gold when nothing is annotated", () => {
        const h = highlight()
        expect(relevantSet(h, h.questions[0])).toEqual(new Set(["walden-01"]))
    })

    it("uses the annotated set when present", () => {
        const h = highlight()
        const q = { ...h.questions[0], relevant: ["walden-01", "walden-04"] }
        expect(relevantSet(h, q)).toEqual(new Set(["walden-01", "walden-04"]))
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

    it("rejects an empty passage, an empty question, empty tags and an empty summary", () => {
        expect(validateLibrary({ highlights: [highlight({ text: "  " })] }).join(" ")).toContain("empty text")
        expect(validateLibrary({ highlights: [highlight({ tags: [] })] }).join(" ")).toContain("no tags")
        expect(validateLibrary({ highlights: [highlight({ summary: " " })] }).join(" ")).toContain("empty summary")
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
    })

    it("rejects a summary longer than 25 words", () => {
        expect(validateLibrary({ highlights: [highlight({ summary: "w ".repeat(26) })] }).join(" ")).toContain(
            "summary over 25 words",
        )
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

    it("rejects relevant[] that omits its own gold or names an unknown id", () => {
        const omits = highlight()
        omits.questions[0] = { ...omits.questions[0], relevant: ["walden-09"] }
        const p = validateLibrary({ highlights: [omits] }).join(" ")
        expect(p).toContain("omits its own gold id")
        expect(p).toContain('unknown id "walden-09"')
    })
})
