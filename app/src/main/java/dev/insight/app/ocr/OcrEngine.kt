package dev.insight.app.ocr

import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** On-device OCR via ML Kit Text Recognition v2 (bundled Latin model, no network). */
class OcrEngine {
    private val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)

    suspend fun recognize(bitmap: Bitmap): OcrPage {
        val text = suspendCancellableCoroutine<Text> { cont ->
            recognizer.process(InputImage.fromBitmap(bitmap, 0))
                .addOnSuccessListener { cont.resume(it) }
                .addOnFailureListener { cont.resumeWithException(it) }
        }
        return toPage(text, bitmap.width, bitmap.height)
    }

    private fun toPage(text: Text, w: Int, h: Int): OcrPage {
        // ML Kit block order is not guaranteed to be top-to-bottom; sort blocks by their top edge
        // (then left) so reading order on a book page is sane. Lines inside a block are ordered.
        val blocks = text.textBlocks.filter { it.boundingBox != null }
            .sortedWith(compareBy({ it.boundingBox!!.top }, { it.boundingBox!!.left }))
        val lines = ArrayList<OcrLine>()
        var wordIndex = 0
        var lineIndex = 0
        blocks.forEachIndexed { bi, block ->
            for (line in block.lines) {
                val lb = line.boundingBox ?: continue
                val words = line.elements.mapNotNull { el ->
                    val b = el.boundingBox ?: return@mapNotNull null
                    OcrWord(wordIndex++, el.text, Box(b.left, b.top, b.right, b.bottom), lineIndex, bi)
                }
                if (words.isEmpty()) continue
                lines += OcrLine(lineIndex++, line.text, Box(lb.left, lb.top, lb.right, lb.bottom), words)
            }
        }
        return OcrPage(w, h, lines)
    }

    fun close() = recognizer.close()
}
