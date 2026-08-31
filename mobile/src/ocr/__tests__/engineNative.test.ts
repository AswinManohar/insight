jest.mock("@react-native-ml-kit/text-recognition", () => ({
    __esModule: true,
    default: {
        recognize: jest.fn(),
    },
}))

import TextRecognition from "@react-native-ml-kit/text-recognition"
import { recognize } from "../engineNative"

describe("recognize", () => {
    it("calls the native module then maps the result through toPage", async () => {
        ;(TextRecognition.recognize as jest.Mock).mockResolvedValue({
            text: "hi",
            blocks: [
                {
                    text: "hi",
                    frame: { left: 0, top: 0, width: 20, height: 10 },
                    lines: [
                        {
                            text: "hi",
                            frame: { left: 0, top: 0, width: 20, height: 10 },
                            elements: [{ text: "hi", frame: { left: 0, top: 0, width: 20, height: 10 } }],
                        },
                    ],
                },
            ],
        })

        const page = await recognize("file:///page.jpg", 100, 200)

        expect(TextRecognition.recognize).toHaveBeenCalledWith("file:///page.jpg")
        expect(page.width).toBe(100)
        expect(page.height).toBe(200)
        expect(page.words.map((w) => w.text)).toEqual(["hi"])
    })
})
