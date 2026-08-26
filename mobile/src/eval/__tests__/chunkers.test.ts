import { WINDOW_SIZE, WINDOW_STEP, splitSentences, splitWindows } from "../chunkers"

describe("splitSentences", () => {
    it("splits on sentence boundaries and trims", () => {
        expect(splitSentences("One thing. Then another! And a third?")).toEqual([
            "One thing.",
            "Then another!",
            "And a third?",
        ])
    })

    it("handles the abbreviations ICU knows about", () => {
        expect(splitSentences("It cost 3.5 dollars. Really.")).toEqual(["It cost 3.5 dollars.", "Really."])
        expect(splitSentences("e.g. this thing. And that.")).toEqual(["e.g. this thing.", "And that."])
    })

    it("DOES split after a title — a known Intl.Segmenter limitation, not a bug here", () => {
        // This build's ICU sentence data does not treat "Mr."/"Dr." as non-terminal, so a title
        // becomes its own one-token chunk. Deliberately NOT worked around: the device runs the
        // same Intl.Segmenter under Hermes, and a hand-rolled splitter would break the parity
        // that makes off-device numbers meaningful. Consequence for the eval: `sentence-max`
        // gets junk chunks on sources with titles (Sherlock Holmes especially), which inflates
        // its score only if a junk chunk out-scores a real one — precisely what the separation
        // metric is there to expose.
        expect(splitSentences("Mr. Sherlock Holmes was late.")).toEqual(["Mr.", "Sherlock Holmes was late."])
    })

    it("keeps a passage with no terminal punctuation whole", () => {
        expect(splitSentences("no full stop here")).toEqual(["no full stop here"])
    })

    it("returns nothing for blank input", () => {
        expect(splitSentences("")).toEqual([])
        expect(splitSentences("   \n  ")).toEqual([])
    })

    it("treats a newline-separated passage as separate sentences", () => {
        expect(splitSentences("First line.\nSecond line.")).toEqual(["First line.", "Second line."])
    })
})

describe("splitWindows", () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ")

    it("returns the whole text when it is shorter than one window", () => {
        expect(splitWindows(words(10), 60, 30)).toEqual([words(10)])
    })

    it("slides by step and covers the tail", () => {
        const out = splitWindows(words(100), 60, 30)
        expect(out).toHaveLength(3)
        expect(out[0].split(" ")).toHaveLength(60) // w0..w59
        expect(out[1].split(" ")[0]).toBe("w30")
        expect(out[2].split(" ").at(-1)).toBe("w99") // the tail is never dropped
    })

    it("does not emit a window past the end of the text", () => {
        const out = splitWindows(words(60), 60, 30)
        expect(out).toEqual([words(60)])
    })

    it("collapses irregular whitespace", () => {
        expect(splitWindows("a \t\n b   c", 60, 30)).toEqual(["a b c"])
    })

    it("returns nothing for blank input", () => {
        expect(splitWindows("   ")).toEqual([])
    })

    it("defaults to the spec's 60/30", () => {
        expect(WINDOW_SIZE).toBe(60)
        expect(WINDOW_STEP).toBe(30)
    })
})
