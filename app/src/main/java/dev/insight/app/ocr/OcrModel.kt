package dev.insight.app.ocr

/** Axis-aligned box in image pixels (own type so the selection logic is plain-JVM testable). */
data class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    fun width() = right - left
    fun height() = bottom - top
    fun centerX() = (left + right) / 2f
    fun centerY() = (top + bottom) / 2f
}

/** A recognised word with its bounding box in *image* pixel coordinates. */
data class OcrWord(
    val index: Int,          // position in reading order
    val text: String,
    val box: Box,
    val lineIndex: Int,
    val blockIndex: Int,
)

/** A recognised line; [words] are its elements in reading order. */
data class OcrLine(
    val index: Int,
    val text: String,
    val box: Box,
    val words: List<OcrWord>,
)

data class OcrPage(
    val width: Int,
    val height: Int,
    val lines: List<OcrLine>,
) {
    val words: List<OcrWord> by lazy { lines.flatMap { it.words } }
    val fullText: String by lazy { lines.joinToString("\n") { it.text } }
    val isEmpty: Boolean get() = lines.isEmpty()
}

/**
 * Google-Lens style selection: the user drags a finger over the page; every word the finger
 * touches is a "hit". A drag selects the contiguous span [firstHit, lastHit] in reading order,
 * so a diagonal swipe across three lines selects everything in between, like text selection.
 * Multiple drags union their spans.
 */
class Selection(private val page: OcrPage) {
    private val spans = ArrayList<IntRange>()
    private var currentFirst = -1
    private var currentLast = -1

    val selectedIndices: Set<Int>
        get() {
            val s = HashSet<Int>()
            spans.forEach { r -> s.addAll(r) }
            if (currentFirst >= 0) s.addAll(currentFirst..currentLast)
            return s
        }

    val isEmpty: Boolean get() = spans.isEmpty() && currentFirst < 0

    /** Hit-test an *image-space* point against words. Slop is a fraction of the word height. */
    fun hitWord(x: Float, y: Float, slop: Float = 0.6f): OcrWord? {
        var best: OcrWord? = null
        var bestDist = Float.MAX_VALUE
        for (w in page.words) {
            val pad = (w.box.height() * slop).coerceAtLeast(6f)
            if (x >= w.box.left - pad && x <= w.box.right + pad &&
                y >= w.box.top - pad && y <= w.box.bottom + pad
            ) {
                val cx = w.box.centerX(); val cy = w.box.centerY()
                val d = (cx - x) * (cx - x) + (cy - y) * (cy - y)
                if (d < bestDist) { bestDist = d; best = w }
            }
        }
        return best
    }

    fun dragStart(x: Float, y: Float) { currentFirst = -1; currentLast = -1; drag(x, y) }

    fun drag(x: Float, y: Float) {
        val w = hitWord(x, y) ?: return
        if (currentFirst < 0) { currentFirst = w.index; currentLast = w.index }
        else { currentFirst = minOf(currentFirst, w.index); currentLast = maxOf(currentLast, w.index) }
    }

    /** Abort the in-progress drag (e.g. the gesture turned into a pinch-zoom). */
    fun cancelDrag() { currentFirst = -1; currentLast = -1 }

    fun dragEnd() {
        if (currentFirst >= 0) spans += currentFirst..currentLast
        currentFirst = -1; currentLast = -1
    }

    /** Tap toggles a whole line (quick way to grab a full sentence). */
    fun toggleLine(x: Float, y: Float) {
        val w = hitWord(x, y) ?: return
        val line = page.lines[w.lineIndex]
        val range = line.words.first().index..line.words.last().index
        val existing = spans.indexOfFirst { it == range }
        if (existing >= 0) spans.removeAt(existing) else spans += range
    }

    fun clear() { spans.clear(); currentFirst = -1; currentLast = -1 }

    /** Selected words joined in reading order, with line breaks preserved between lines. */
    fun text(): String {
        val idx = selectedIndices.sorted()
        if (idx.isEmpty()) return ""
        val sb = StringBuilder()
        var lastLine = -1
        for (i in idx) {
            val w = page.words[i]
            if (sb.isNotEmpty()) sb.append(if (w.lineIndex != lastLine) ' ' else ' ')
            sb.append(w.text)
            lastLine = w.lineIndex
        }
        // Re-join hyphenated line breaks ("under- standing" -> "understanding").
        return sb.toString().replace(Regex("(\\w)- (\\w)"), "$1$2").trim()
    }
}
