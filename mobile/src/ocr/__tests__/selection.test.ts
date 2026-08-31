import { Box, OcrLine, OcrPage, OcrWord } from "../model"
import { Selection } from "../selection"

function box(left: number, top: number, right: number, bottom: number): Box {
    return { left, top, right, bottom }
}

// Two lines of three words each, 100px wide words, 20px tall, lines at y=0 and y=40.
function page(): OcrPage {
    let idx = 0
    const lines: OcrLine[] = []
    for (let li = 0; li < 2; li++) {
        const words: OcrWord[] = []
        for (let wi = 0; wi < 3; wi++) {
            words.push({
                index: idx++,
                text: `w${li}${wi}`,
                box: box(wi * 100, li * 40, wi * 100 + 90, li * 40 + 20),
                lineIndex: li,
                blockIndex: 0,
            })
        }
        lines.push({
            index: li,
            text: words.map((w) => w.text).join(" "),
            box: box(0, li * 40, 290, li * 40 + 20),
            words,
        })
    }
    return new OcrPage(300, 80, lines)
}

describe("Selection", () => {
    it("dragAcrossLinesSelectsContiguousSpan", () => {
        const s = new Selection(page())
        s.dragStart(150, 10) // w01
        s.drag(50, 50) // w10
        s.dragEnd()
        expect(s.text()).toBe("w01 w02 w10")
    })

    it("tapTogglesLine", () => {
        const s = new Selection(page())
        s.toggleLine(10, 50)
        expect(s.text()).toBe("w10 w11 w12")
        s.toggleLine(10, 50)
        expect(s.isEmpty).toBe(true)
    })

    it("cancelDragDiscardsInProgress", () => {
        const s = new Selection(page())
        s.dragStart(10, 10)
        s.drag(250, 10)
        s.cancelDrag()
        expect(s.isEmpty).toBe(true)
    })

    it("hyphenationIsRejoined", () => {
        let idx = 0
        const l1: OcrWord[] = [
            { index: idx++, text: "under-", box: box(0, 0, 60, 20), lineIndex: 0, blockIndex: 0 },
        ]
        const l2: OcrWord[] = [
            { index: idx++, text: "standing", box: box(0, 40, 80, 60), lineIndex: 1, blockIndex: 0 },
        ]
        const p = new OcrPage(100, 80, [
            { index: 0, text: "under-", box: box(0, 0, 60, 20), words: l1 },
            { index: 1, text: "standing", box: box(0, 40, 80, 60), words: l2 },
        ])
        const s = new Selection(p)
        s.dragStart(10, 10)
        s.drag(10, 50)
        s.dragEnd()
        expect(s.text()).toBe("understanding")
    })

    it("selectedIndices includes the in-progress drag before dragEnd", () => {
        const s = new Selection(page())
        s.dragStart(10, 10) // w00
        s.drag(150, 10) // w01
        expect(Array.from(s.selectedIndices).sort()).toEqual([0, 1])
    })

    it("clear() discards committed spans and any in-progress drag", () => {
        const s = new Selection(page())
        s.toggleLine(10, 50)
        s.dragStart(10, 10)
        s.clear()
        expect(s.isEmpty).toBe(true)
        expect(s.text()).toBe("")
    })

    it("missesReturnNoWord", () => {
        const s = new Selection(page())
        s.dragStart(295, 79)
        s.dragEnd()
        expect(s.isEmpty).toBe(true)
    })
})
