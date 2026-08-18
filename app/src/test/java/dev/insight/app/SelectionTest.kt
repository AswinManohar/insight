package dev.insight.app

import dev.insight.app.ocr.Box
import dev.insight.app.ocr.OcrLine
import dev.insight.app.ocr.OcrPage
import dev.insight.app.ocr.OcrWord
import dev.insight.app.ocr.Selection
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SelectionTest {
    // Two lines of three words each, 100px wide words, 20px tall, lines at y=0 and y=40.
    private fun page(): OcrPage {
        var idx = 0
        val lines = (0 until 2).map { li ->
            val words = (0 until 3).map { wi ->
                OcrWord(idx++, "w${li}${wi}", Box(wi * 100, li * 40, wi * 100 + 90, li * 40 + 20), li, 0)
            }
            OcrLine(li, words.joinToString(" ") { it.text }, Box(0, li * 40, 290, li * 40 + 20), words)
        }
        return OcrPage(300, 80, lines)
    }

    @Test fun dragAcrossLinesSelectsContiguousSpan() {
        val s = Selection(page())
        s.dragStart(150f, 10f)   // w01
        s.drag(50f, 50f)         // w10
        s.dragEnd()
        assertEquals("w01 w02 w10", s.text())
    }

    @Test fun tapTogglesLine() {
        val s = Selection(page())
        s.toggleLine(10f, 50f)
        assertEquals("w10 w11 w12", s.text())
        s.toggleLine(10f, 50f)
        assertTrue(s.isEmpty)
    }

    @Test fun cancelDragDiscardsInProgress() {
        val s = Selection(page())
        s.dragStart(10f, 10f); s.drag(250f, 10f); s.cancelDrag()
        assertTrue(s.isEmpty)
    }

    @Test fun hyphenationIsRejoined() {
        var idx = 0
        val l1 = listOf(OcrWord(idx++, "under-", Box(0, 0, 60, 20), 0, 0))
        val l2 = listOf(OcrWord(idx++, "standing", Box(0, 40, 80, 60), 1, 0))
        val p = OcrPage(100, 80, listOf(OcrLine(0, "under-", Box(0, 0, 60, 20), l1), OcrLine(1, "standing", Box(0, 40, 80, 60), l2)))
        val s = Selection(p)
        s.dragStart(10f, 10f); s.drag(10f, 50f); s.dragEnd()
        assertEquals("understanding", s.text())
    }

    @Test fun missesReturnNoWord() {
        val s = Selection(page())
        s.dragStart(295f, 79f); s.dragEnd()
        assertTrue(s.isEmpty)
    }
}
