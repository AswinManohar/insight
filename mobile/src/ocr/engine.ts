import { Box, OcrLine, OcrPage, OcrWord } from "./model"

/**
 * Shape of `@react-native-ml-kit/text-recognition`'s result, restated here so this file
 * has no import on the native module (see `engineNative.ts` for why).
 */
export interface Frame {
    width: number
    height: number
    top: number
    left: number
}

export interface TextElement {
    text: string
    frame?: Frame
}

export interface TextLine {
    text: string
    frame?: Frame
    elements: TextElement[]
}

export interface TextBlock {
    text: string
    frame?: Frame
    lines: TextLine[]
}

export interface TextRecognitionResult {
    text: string
    blocks: TextBlock[]
}

function toBox(f: Frame): Box {
    return { left: f.left, top: f.top, right: f.left + f.width, bottom: f.top + f.height }
}

/**
 * Maps an ML Kit result into an `OcrPage`. Ported from the Kotlin `OcrEngine.toPage()` — see
 * that file's comment for why blocks are sorted: ML Kit's block order is not guaranteed to be
 * top-to-bottom, and this sort is what makes reading order correct on a book page.
 */
export function toPage(result: TextRecognitionResult, width: number, height: number): OcrPage {
    const blocks = result.blocks
        .filter((b) => b.frame != null)
        .sort((a, b) => (a.frame!.top - b.frame!.top) || (a.frame!.left - b.frame!.left))
    const lines: OcrLine[] = []
    let wordIndex = 0
    let lineIndex = 0
    blocks.forEach((block, bi) => {
        for (const line of block.lines) {
            const lf = line.frame
            if (lf == null) continue
            const words: OcrWord[] = []
            for (const el of line.elements) {
                if (el.frame == null) continue
                words.push({ index: wordIndex++, text: el.text, box: toBox(el.frame), lineIndex, blockIndex: bi })
            }
            if (words.length === 0) continue
            lines.push({ index: lineIndex++, text: line.text, box: toBox(lf), words })
        }
    })
    return new OcrPage(width, height, lines)
}
