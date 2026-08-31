import { analyze, chapterGuess, cleanTags, keywordTags, summary, titleGuess } from "../heuristics"

describe("heuristics", () => {
    describe("cleanTags", () => {
        it("lowercases, strips punctuation, dedupes, and caps at 6", () => {
            const out = cleanTags([
                "Stoicism!", "stoicism", "  Anger ", "a", "x".repeat(31), "one", "two", "three", "four", "five",
            ])
            expect(out).toEqual(["stoicism", "anger", "one", "two", "three", "four"])
        })

        it("drops tags that are too short or too long after cleaning", () => {
            expect(cleanTags(["a", "ok", ""])).toEqual(["ok"])
        })
    })

    describe("keywordTags", () => {
        it("returns the most frequent non-stopword terms, longer words weighted up", () => {
            const text = "The obstacle is the path. The obstacle remains, but the path continues past the obstacle."
            const tags = keywordTags(text, 3)
            expect(tags[0]).toBe("obstacle")
        })

        it("excludes stopwords and short words", () => {
            const tags = keywordTags("the and or but of to in on for with", 5)
            expect(tags).toEqual([])
        })
    })

    describe("summary", () => {
        it("returns the first sentence", () => {
            expect(summary("First sentence. Second sentence.")).toBe("First sentence.")
        })

        it("clips an overlong first sentence to 157 chars plus an ellipsis", () => {
            const long = "a".repeat(200) + "."
            const s = summary(long)
            expect(s.length).toBe(158)
            expect(s.endsWith("…")).toBe(true)
        })

        it("returns an empty string for empty input", () => {
            expect(summary("")).toBe("")
        })
    })

    describe("chapterGuess", () => {
        it("finds a chapter heading near the top of the page", () => {
            expect(chapterGuess("CHAPTER 3\nSome body text.\nMore text.")).toBe("CHAPTER 3")
        })

        it("returns empty when no chapter heading is present", () => {
            expect(chapterGuess("Just some body text.\nMore text.")).toBe("")
        })
    })

    describe("titleGuess", () => {
        it("returns empty when no plausible running head exists", () => {
            expect(titleGuess("")).toBe("")
        })
    })

    describe("analyze", () => {
        it("produces low confidence when no title can be guessed", () => {
            const a = analyze("some highlighted passage about obstacles and paths", "no running head here")
            expect(a.confidence).toBe(0.0)
            expect(a.title).toBe("")
            expect(a.source).toBe("heuristic")
        })

        it("produces confidence 0.3 when a title is guessed", () => {
            const a = analyze("passage text", "MEDITATIONS\nbody\nbody")
            expect(a.confidence).toBe(0.3)
            expect(a.title).toBe("Meditations")
        })
    })
})
