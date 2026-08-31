/**
 * Axis-aligned box in image pixels. Plain data (not a class) because `OcrWord[]` must cross
 * into a Reanimated worklet on the UI thread, which drops class prototypes.
 */
export interface Box {
    left: number
    top: number
    right: number
    bottom: number
}

export function boxWidth(b: Box): number {
    return b.right - b.left
}

export function boxHeight(b: Box): number {
    return b.bottom - b.top
}

export function boxCenterX(b: Box): number {
    return (b.left + b.right) / 2
}

export function boxCenterY(b: Box): number {
    return (b.top + b.bottom) / 2
}

/** A recognised word with its bounding box in *image* pixel coordinates. */
export interface OcrWord {
    index: number // position in reading order
    text: string
    box: Box
    lineIndex: number
    blockIndex: number
}

/** A recognised line; `words` are its elements in reading order. */
export interface OcrLine {
    index: number
    text: string
    box: Box
    words: OcrWord[]
}

export class OcrPage {
    public readonly words: OcrWord[]
    private _fullText: string | null = null

    constructor(
        public readonly width: number,
        public readonly height: number,
        public readonly lines: OcrLine[],
    ) {
        // Computed eagerly (unlike Kotlin's `by lazy`) because it is read on every
        // touch-move during hit-testing.
        this.words = lines.flatMap((l) => l.words)
    }

    get fullText(): string {
        if (this._fullText === null) {
            this._fullText = this.lines.map((l) => l.text).join("\n")
        }
        return this._fullText
    }

    get isEmpty(): boolean {
        return this.lines.length === 0
    }
}
