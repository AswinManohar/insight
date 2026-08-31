import { analyze as heuristicAnalyze, titleGuess } from "../heuristics"
import { analyze, ask, defaultAnalysis, parseAnalysis } from "../prompts"

describe("Prompts", () => {
    it("parsesCleanJson", () => {
        const a = parseAnalysis(
            '{"title":"Meditations","author":"Marcus Aurelius","confidence":0.9,"chapter":"Book 2","summary":"Begin each day expecting difficulty.","tags":["Stoicism","Anger","self-control"],"kind":"insight"}',
        )
        expect(a).not.toBeNull()
        expect(a!.title).toBe("Meditations")
        expect(a!.confidence).toBeCloseTo(0.9, 9)
        expect(a!.tags).toEqual(["stoicism", "anger", "self-control"])
        expect(a!.kind).toBe("insight")
        expect(a!.source).toBe("llm")
    })

    it("parsesFencedAndChattyJson", () => {
        const raw = 'Sure! Here you go:\n```json\n{"title": "unknown", "author": "", "confidence": 0.1, "tags": "art, war"}\n```\nHope this helps.'
        const a = parseAnalysis(raw)!
        expect(a.title).toBe("")
        expect(a.tags).toEqual(["art", "war"])
        expect(a.kind).toBe("quote")
    })

    it("rejectsGarbage", () => {
        expect(parseAnalysis("no json here")).toBeNull()
    })

    it("rejects a JSON array (not an object)", () => {
        expect(parseAnalysis("[1, 2, 3]")).toBeNull()
    })

    it("defaults tags/confidence/kind when the fields are the wrong type or missing", () => {
        const a = parseAnalysis('{"title": "X", "confidence": "high", "kind": "essay"}')!
        expect(a.tags).toEqual([])
        expect(a.confidence).toBe(0.0)
        expect(a.kind).toBe("quote")
    })

    it("treats a literal 'null' title/author string as unknown", () => {
        const a = parseAnalysis('{"title": "null", "author": "unknown"}')!
        expect(a.title).toBe("")
        expect(a.author).toBe("")
    })

    it("defaultAnalysis fills in the heuristic defaults and applies overrides", () => {
        const a = defaultAnalysis({ title: "Custom" })
        expect(a).toEqual({
            title: "Custom",
            author: "",
            confidence: 0.0,
            chapter: "",
            summary: "",
            tags: [],
            kind: "quote",
            source: "heuristic",
        })
    })

    it("heuristicsProduceTags", () => {
        const a = heuristicAnalyze(
            "The obstacle in the path becomes the path. Never forget, within every obstacle is an opportunity to improve our condition.",
            "CHAPTER 3\nsome page",
        )
        expect(a.tags).toContain("obstacle")
        expect(a.summary).toBe("")
        expect(a.chapter).toBe("CHAPTER 3")
        expect(a.source).toBe("heuristic")
    })

    it("titleGuessFromRunningHead", () => {
        expect(titleGuess("MEDITATIONS BOOK TWO\nBegin the morning by saying to thyself.\n37")).toBe(
            "Meditations",
        )
        expect(
            titleGuess("12\nThe Second Mountain\nSome sentence here.\nAnother one."),
        ).toBe("The Second Mountain")
        expect(
            titleGuess("CHAPTER 3\nA plain sentence that goes on.\nAnd continues here."),
        ).toBe("")
    })

    it("promptContainsPassageAndBooks", () => {
        const p = analyze("hello world", "page ctx", ["Meditations — Marcus Aurelius"])
        expect(p).toContain("hello world")
        expect(p).toContain("Meditations")
        expect(p).toContain('"kind"')
    })

    it("analyze() shows '(none yet)' when there are no known books", () => {
        const p = analyze("passage", "context", [])
        expect(p).toContain("(none yet)")
    })

    it("analyze() truncates an overlong page context to 1800 chars and passage to 1500", () => {
        const longContext = "c".repeat(2000)
        const longPassage = "p".repeat(2000)
        const p = analyze(longPassage, longContext, [])

        expect(p).toContain("c".repeat(1800))
        expect(p).not.toContain("c".repeat(1801))
        expect(p).toContain("p".repeat(1500))
        expect(p).not.toContain("p".repeat(1501))
    })

    it("ask() numbers contexts and includes the citation instruction", () => {
        const p = ask("What did the book say about anger?", [
            ["Meditations, p.12", "Begin each day expecting difficulty."],
            ["The Second Mountain, p.44", "We are formed by our commitments."],
        ])
        expect(p).toContain("[1] (Meditations, p.12)\nBegin each day expecting difficulty.")
        expect(p).toContain("[2] (The Second Mountain, p.44)\nWe are formed by our commitments.")
        expect(p).toContain("Cite passages as [n]")
        expect(p).toContain("What did the book say about anger?")
    })

    it("ask() handles no contexts", () => {
        const p = ask("Any highlights about gardening?", [])
        expect(p).toContain("Any highlights about gardening?")
        expect(p).toContain("HIGHLIGHTS:")
    })
})
