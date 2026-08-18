package dev.insight.app.ui

import android.graphics.Bitmap
import dev.insight.app.ocr.OcrPage

/** In-memory hand-off of the captured page between Capture and Highlight screens. */
object CaptureStore {
    var bitmap: Bitmap? = null
    var page: OcrPage? = null
    fun clear() { bitmap = null; page = null }
}
