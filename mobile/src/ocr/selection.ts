import { OcrPage, OcrWord } from "./model"

/**
 * Hit-test an *image-space* point against words. Slop is a fraction of the word height.
 *
 * Standalone pure function (not a method) so it can later be extracted into a Reanimated
 * worklet, which cannot capture class instances.
 */
export function hitWord(
    words: OcrWord[],
    x: number,
    y: number,
    slop: number = 0.6,
): OcrWord | null {
    'worklet'
    let best: OcrWord | null = null
    let bestDist = Number.MAX_VALUE
    for (const w of words) {
        const pad = Math.max((w.box.bottom - w.box.top) * slop, 6)
        if (
            x >= w.box.left - pad && x <= w.box.right + pad &&
            y >= w.box.top - pad && y <= w.box.bottom + pad
        ) {
            const cx = (w.box.left + w.box.right) / 2
            const cy = (w.box.top + w.box.bottom) / 2
            const d = (cx - x) * (cx - x) + (cy - y) * (cy - y)
            if (d < bestDist) {
                bestDist = d
                best = w
            }
        }
    }
    return best
}

/**
 * Google-Lens style selection: the user drags a finger over the page; every word the finger
 * touches is a "hit". A drag selects the contiguous span [firstHit, lastHit] in reading order,
 * so a diagonal swipe across three lines selects everything in between, like text selection.
 * Multiple drags union their spans.
 */
export class Selection {
    private spans: Array<[number, number]> = []
    private currentFirst = -1
    private currentLast = -1

    constructor(private readonly page: OcrPage) {}

    get selectedIndices(): Set<number> {
        const s = new Set<number>()
        for (const [lo, hi] of this.spans) {
            for (let i = lo; i <= hi; i++) s.add(i)
        }
        if (this.currentFirst >= 0) {
            for (let i = this.currentFirst; i <= this.currentLast; i++) s.add(i)
        }
        return s
    }

    get isEmpty(): boolean {
        return this.spans.length === 0 && this.currentFirst < 0
    }

    hitWord(x: number, y: number, slop: number = 0.6): OcrWord | null {
        return hitWord(this.page.words, x, y, slop)
    }

    dragStart(x: number, y: number): void {
        this.currentFirst = -1
        this.currentLast = -1
        this.drag(x, y)
    }

    drag(x: number, y: number): void {
        const w = this.hitWord(x, y)
        if (w === null) return
        if (this.currentFirst < 0) {
            this.currentFirst = w.index
            this.currentLast = w.index
        } else {
            this.currentFirst = Math.min(this.currentFirst, w.index)
            this.currentLast = Math.max(this.currentLast, w.index)
        }
    }

    /** Abort the in-progress drag (e.g. the gesture turned into a pinch-zoom). */
    cancelDrag(): void {
        this.currentFirst = -1
        this.currentLast = -1
    }

    dragEnd(): void {
        if (this.currentFirst >= 0) {
            this.spans.push([this.currentFirst, this.currentLast])
        }
        this.currentFirst = -1
        this.currentLast = -1
    }

    /** Tap toggles a whole line (quick way to grab a full sentence). */
    toggleLine(x: number, y: number): void {
        const w = this.hitWord(x, y)
        if (w === null) return
        const line = this.page.lines[w.lineIndex]
        const range: [number, number] = [
            line.words[0].index,
            line.words[line.words.length - 1].index,
        ]
        const existing = this.spans.findIndex(
            (r) => r[0] === range[0] && r[1] === range[1],
        )
        if (existing >= 0) {
            this.spans.splice(existing, 1)
        } else {
            this.spans.push(range)
        }
    }

    clear(): void {
        this.spans = []
        this.currentFirst = -1
        this.currentLast = -1
    }

    /** Selected words joined in reading order, with line breaks preserved between lines. */
    text(): string {
        const idx = Array.from(this.selectedIndices).sort((a, b) => a - b)
        if (idx.length === 0) return ""
        let sb = ""
        let lastLine = -1
        for (const i of idx) {
            const w = this.page.words[i]
            if (sb.length > 0) sb += w.lineIndex !== lastLine ? " " : " "
            sb += w.text
            lastLine = w.lineIndex
        }
        // Re-join hyphenated line breaks ("under- standing" -> "understanding").
        return sb.replace(/(\w)- (\w)/g, "$1$2").trim()
    }
}
