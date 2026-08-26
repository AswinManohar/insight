import type { EvalHighlight } from "../fixture"
import { STRATEGIES, composite, contextOnly, contextual } from "../strategies"

function highlight(text: string, note = ""): EvalHighlight {
    return {
        id: "x-01",
        slug: "walden",
        source: "Walden",
        author: "Henry David Thoreau",
        kind: "book",
        text,
        note,
        tags: ["t"],
        summary: "A one-line summary of the passage.",
        chapter: "",
        questions: [
            { type: "lexical", q: "a" },
            { type: "paraphrase", q: "b" },
            { type: "oblique", q: "c" },
        ],
    }
}

const by = (name: string) => {
    const s = STRATEGIES.find((x) => x.name === name)
    if (s === undefined) throw new Error(`no strategy ${name}`)
    return s
}

describe("STRATEGIES", () => {
    it("covers the seven strategies under test, with unique names", () => {
        expect(STRATEGIES.map((s) => s.name)).toEqual([
            "whole",
            "sentence-max",
            "window-max",
            "composite-whole",
            "composite-sentence-max",
            "contextual-whole",
            "context-max",
        ])
    })
})

describe("composite", () => {
    it("appends the note on its own line", () => {
        expect(composite(highlight("Passage.", "My note."))).toBe("Passage.\nMy note.")
    })

    it("is just the text when there is no note", () => {
        expect(composite(highlight("Passage."))).toBe("Passage.")
    })
})

describe("contextual", () => {
    it("renders attribution, chapter, tags, summary and note above the passage", () => {
        const h = highlight("The passage.", "My note.")
        h.summary = "A one-line summary."
        h.chapter = "Economy"
        h.tags = ["solitude", "economy"]
        expect(contextual(h)).toBe(
            "Walden — Henry David Thoreau\n" +
                "Chapter: Economy\n" +
                "Tags: solitude, economy\n" +
                "Summary: A one-line summary.\n" +
                "Note: My note.\n" +
                "\n" +
                "The passage.",
        )
    })

    it("omits empty fields rather than emitting a dangling label", () => {
        const h = highlight("The passage.")
        h.summary = ""
        h.chapter = ""
        const out = contextual(h)
        expect(out).not.toContain("Note:")
        expect(out).not.toContain("Chapter:")
        expect(out).not.toContain("Summary:")
        expect(out.endsWith("The passage.")).toBe(true)
    })
})

describe("contextOnly", () => {
    it("is the context block without the passage", () => {
        const h = highlight("The passage.", "My note.")
        h.summary = "A summary."
        const ctx = contextOnly(h)
        expect(ctx).toContain("Summary: A summary.")
        expect(ctx).not.toContain("The passage.")
    })

    it("is empty when the highlight carries no context at all", () => {
        const bare = highlight("The passage.")
        bare.source = ""
        bare.author = ""
        bare.summary = ""
        bare.chapter = ""
        bare.tags = []
        expect(contextOnly(bare)).toBe("")
    })
})

describe("chunks", () => {
    const h = highlight("One thing. Two things. Three things.", "A note.")

    it("whole is a single chunk of the passage", () => {
        expect(by("whole").chunks(h)).toEqual(["One thing. Two things. Three things."])
    })

    it("sentence-max is one chunk per sentence and ignores the note", () => {
        expect(by("sentence-max").chunks(h)).toEqual(["One thing.", "Two things.", "Three things."])
    })

    it("window-max returns the whole passage when it is under one window", () => {
        expect(by("window-max").chunks(h)).toEqual(["One thing. Two things. Three things."])
    })

    it("window-max slides over a long passage", () => {
        const long = highlight(Array.from({ length: 100 }, (_, i) => `w${i}`).join(" "))
        expect(by("window-max").chunks(long)).toHaveLength(3)
    })

    it("composite-whole is one chunk of text plus note", () => {
        expect(by("composite-whole").chunks(h)).toEqual(["One thing. Two things. Three things.\nA note."])
    })

    it("composite-sentence-max splits the note into its own chunk", () => {
        expect(by("composite-sentence-max").chunks(h)).toEqual([
            "One thing.",
            "Two things.",
            "Three things.",
            "A note.",
        ])
    })

    it("contextual-whole is one chunk carrying the metadata and the passage", () => {
        const out = by("contextual-whole").chunks(h)
        expect(out).toHaveLength(1)
        expect(out[0]).toContain("Walden — Henry David Thoreau")
        expect(out[0]).toContain("One thing. Two things. Three things.")
    })

    it("context-max keeps the passage vector separate from the context vector", () => {
        const out = by("context-max").chunks(h)
        expect(out).toHaveLength(2)
        expect(out[0]).toBe("One thing. Two things. Three things.")
        expect(out[1]).not.toContain("One thing.")
        expect(out[1]).toContain("Summary:")
    })

    it("never returns an empty chunk list for a non-empty passage", () => {
        for (const s of STRATEGIES) {
            expect(s.chunks(highlight("Anything at all")).length).toBeGreaterThan(0)
        }
    })
})

describe("score", () => {
    const q = new Float32Array([1, 0])
    const near = new Float32Array([1, 0])
    const far = new Float32Array([0, 1])

    it("is the max cosine over the chunks", () => {
        for (const s of STRATEGIES) {
            expect(s.score(q, [far, near])).toBeCloseTo(1, 6)
            expect(s.score(q, [far])).toBeCloseTo(0, 6)
        }
    })

    it("is -1 for a highlight with no chunks, so it always ranks last", () => {
        for (const s of STRATEGIES) expect(s.score(q, [])).toBe(-1)
    })
})
