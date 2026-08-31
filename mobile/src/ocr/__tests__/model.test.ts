import { Box, OcrLine, OcrPage, OcrWord, boxCenterX, boxCenterY, boxHeight, boxWidth } from "../model"

function box(left: number, top: number, right: number, bottom: number): Box {
    return { left, top, right, bottom }
}

describe("Box geometry helpers", () => {
    const b = box(10, 20, 110, 60)

    it("boxWidth", () => {
        expect(boxWidth(b)).toBe(100)
    })

    it("boxHeight", () => {
        expect(boxHeight(b)).toBe(40)
    })

    it("boxCenterX", () => {
        expect(boxCenterX(b)).toBe(60)
    })

    it("boxCenterY", () => {
        expect(boxCenterY(b)).toBe(40)
    })
})

describe("OcrPage", () => {
    function makePage(): OcrPage {
        const words0: OcrWord[] = [
            { index: 0, text: "hello", box: box(0, 0, 50, 20), lineIndex: 0, blockIndex: 0 },
            { index: 1, text: "world", box: box(60, 0, 110, 20), lineIndex: 0, blockIndex: 0 },
        ]
        const words1: OcrWord[] = [
            { index: 2, text: "again", box: box(0, 40, 50, 60), lineIndex: 1, blockIndex: 0 },
        ]
        const lines: OcrLine[] = [
            { index: 0, text: "hello world", box: box(0, 0, 110, 20), words: words0 },
            { index: 1, text: "again", box: box(0, 40, 50, 60), words: words1 },
        ]
        return new OcrPage(200, 100, lines)
    }

    it("flattens line words into page-level words in reading order", () => {
        const p = makePage()
        expect(p.words.map((w) => w.text)).toEqual(["hello", "world", "again"])
    })

    it("fullText joins line text with newlines", () => {
        const p = makePage()
        expect(p.fullText).toBe("hello world\nagain")
    })

    it("isEmpty is false when there are lines and true for an empty page", () => {
        expect(makePage().isEmpty).toBe(false)
        expect(new OcrPage(200, 100, []).isEmpty).toBe(true)
    })
})
