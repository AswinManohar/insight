import { TextRecognitionResult, toPage } from "../engine"

function el(text: string, left: number, top: number, width: number, height: number) {
    return { text, frame: { left, top, width, height } }
}

describe("toPage", () => {
    it("orders words correctly for a simple two-line page", () => {
        const result: TextRecognitionResult = {
            text: "hello world\nsecond line",
            blocks: [
                {
                    text: "hello world\nsecond line",
                    frame: { left: 0, top: 0, width: 100, height: 40 },
                    lines: [
                        {
                            text: "hello world",
                            frame: { left: 0, top: 0, width: 100, height: 20 },
                            elements: [el("hello", 0, 0, 40, 20), el("world", 50, 0, 40, 20)],
                        },
                        {
                            text: "second line",
                            frame: { left: 0, top: 20, width: 100, height: 20 },
                            elements: [el("second", 0, 20, 40, 20), el("line", 50, 20, 40, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.words.map((w) => w.text)).toEqual(["hello", "world", "second", "line"])
        expect(page.words.map((w) => w.index)).toEqual([0, 1, 2, 3])
        expect(page.lines.map((l) => l.index)).toEqual([0, 1])
        expect(page.words.map((w) => w.lineIndex)).toEqual([0, 0, 1, 1])
        expect(page.words.map((w) => w.blockIndex)).toEqual([0, 0, 0, 0])
    })

    it("sorts blocks arriving out of top-to-bottom order and preserves reading order", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "bottom",
                    frame: { left: 0, top: 100, width: 50, height: 20 },
                    lines: [
                        {
                            text: "bottom",
                            frame: { left: 0, top: 100, width: 50, height: 20 },
                            elements: [el("bottom", 0, 100, 50, 20)],
                        },
                    ],
                },
                {
                    text: "top",
                    frame: { left: 0, top: 0, width: 50, height: 20 },
                    lines: [
                        {
                            text: "top",
                            frame: { left: 0, top: 0, width: 50, height: 20 },
                            elements: [el("top", 0, 0, 50, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.words.map((w) => w.text)).toEqual(["top", "bottom"])
        expect(page.words.map((w) => w.blockIndex)).toEqual([0, 1])
    })

    it("sorts blocks with equal top by left when top order ties", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "right",
                    frame: { left: 100, top: 0, width: 50, height: 20 },
                    lines: [
                        {
                            text: "right",
                            frame: { left: 100, top: 0, width: 50, height: 20 },
                            elements: [el("right", 100, 0, 50, 20)],
                        },
                    ],
                },
                {
                    text: "left",
                    frame: { left: 0, top: 0, width: 50, height: 20 },
                    lines: [
                        {
                            text: "left",
                            frame: { left: 0, top: 0, width: 50, height: 20 },
                            elements: [el("left", 0, 0, 50, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.words.map((w) => w.text)).toEqual(["left", "right"])
    })

    it("drops a block with no frame", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "no frame",
                    lines: [
                        {
                            text: "no frame",
                            frame: { left: 0, top: 0, width: 50, height: 20 },
                            elements: [el("no", 0, 0, 20, 20), el("frame", 20, 0, 30, 20)],
                        },
                    ],
                },
                {
                    text: "kept",
                    frame: { left: 0, top: 0, width: 50, height: 20 },
                    lines: [
                        {
                            text: "kept",
                            frame: { left: 0, top: 0, width: 50, height: 20 },
                            elements: [el("kept", 0, 0, 50, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.words.map((w) => w.text)).toEqual(["kept"])
    })

    it("skips an element with no frame but keeps its siblings", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "a b c",
                    frame: { left: 0, top: 0, width: 100, height: 20 },
                    lines: [
                        {
                            text: "a b c",
                            frame: { left: 0, top: 0, width: 100, height: 20 },
                            elements: [
                                el("a", 0, 0, 20, 20),
                                { text: "b" },
                                el("c", 60, 0, 20, 20),
                            ],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.words.map((w) => w.text)).toEqual(["a", "c"])
        expect(page.words.map((w) => w.index)).toEqual([0, 1])
    })

    it("skips a line whose elements all lack frames and does not consume a lineIndex", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "no words\nreal line",
                    frame: { left: 0, top: 0, width: 100, height: 40 },
                    lines: [
                        {
                            text: "no words",
                            frame: { left: 0, top: 0, width: 100, height: 20 },
                            elements: [{ text: "nope" }, { text: "also nope" }],
                        },
                        {
                            text: "real line",
                            frame: { left: 0, top: 20, width: 100, height: 20 },
                            elements: [el("real", 0, 20, 40, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.lines.length).toBe(1)
        expect(page.lines[0].index).toBe(0)
        expect(page.lines[0].text).toBe("real line")
        expect(page.words[0].lineIndex).toBe(0)
    })

    it("skips a line whose frame is missing", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "no frame\nreal line",
                    frame: { left: 0, top: 0, width: 100, height: 40 },
                    lines: [
                        {
                            text: "no frame",
                            elements: [el("nope", 0, 0, 40, 20)],
                        },
                        {
                            text: "real line",
                            frame: { left: 0, top: 20, width: 100, height: 20 },
                            elements: [el("real", 0, 20, 40, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.lines.length).toBe(1)
        expect(page.words.map((w) => w.text)).toEqual(["real"])
    })

    it("converts Frame to Box correctly", () => {
        const result: TextRecognitionResult = {
            text: "",
            blocks: [
                {
                    text: "x",
                    frame: { left: 10, top: 20, width: 30, height: 40 },
                    lines: [
                        {
                            text: "x",
                            frame: { left: 10, top: 20, width: 30, height: 40 },
                            elements: [el("x", 10, 20, 30, 40)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.lines[0].box).toEqual({ left: 10, top: 20, right: 40, bottom: 60 })
        expect(page.words[0].box).toEqual({ left: 10, top: 20, right: 40, bottom: 60 })
    })

    it("produces an empty page for an empty result", () => {
        const page = toPage({ text: "", blocks: [] }, 100, 100)

        expect(page.isEmpty).toBe(true)
        expect(page.words).toEqual([])
    })

    it("joins line text with newlines for fullText", () => {
        const result: TextRecognitionResult = {
            text: "irrelevant to fullText",
            blocks: [
                {
                    text: "a\nb",
                    frame: { left: 0, top: 0, width: 100, height: 40 },
                    lines: [
                        {
                            text: "line one",
                            frame: { left: 0, top: 0, width: 100, height: 20 },
                            elements: [el("line", 0, 0, 40, 20), el("one", 50, 0, 40, 20)],
                        },
                        {
                            text: "line two",
                            frame: { left: 0, top: 20, width: 100, height: 20 },
                            elements: [el("line", 0, 20, 40, 20), el("two", 50, 20, 40, 20)],
                        },
                    ],
                },
            ],
        }

        const page = toPage(result, 200, 200)

        expect(page.fullText).toBe("line one\nline two")
    })
})
