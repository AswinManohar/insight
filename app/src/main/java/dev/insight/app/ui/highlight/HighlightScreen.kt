package dev.insight.app.ui.highlight

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.SelectAll
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import dev.insight.app.ocr.OcrPage
import dev.insight.app.ocr.Selection
import dev.insight.app.ui.CaptureStore
import dev.insight.app.ui.theme.Marker

/**
 * The Google-Lens moment: the page photo with recognised words underneath; the reader swipes a
 * finger over the lines they care about and the words light up like a highlighter. Two fingers
 * pinch-zoom / pan for small print. Tap toggles a whole line.
 */
@Composable
fun HighlightScreen(onBack: () -> Unit, onSaved: () -> Unit) {
    val bitmap = CaptureStore.bitmap
    val page = CaptureStore.page
    if (bitmap == null || page == null) { onBack(); return }

    val selection = remember(page) { Selection(page) }
    var version by remember { mutableIntStateOf(0) } // bump to redraw
    val selectedText = remember(version) { selection.text() }
    var showSave by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().background(Color.Black)) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White) }
            Text("Swipe over the lines you want", color = Color.White, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            IconButton(onClick = {
                selection.clear()
                page.lines.forEach { l -> selection.toggleLine(l.words.first().box.centerX(), l.words.first().box.centerY()) }
                version++
            }) { Icon(Icons.Default.SelectAll, "Select all", tint = Color.White) }
        }

        PageCanvas(
            bitmap = bitmap, page = page, selection = selection, version = version,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            onChanged = { version++ },
        )

        Surface(tonalElevation = 3.dp) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp)) {
                if (selectedText.isBlank()) {
                    Text(
                        "Drag your finger across the text — like a highlighter. Tap a line to grab the whole line. Pinch to zoom.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Text(
                        "“$selectedText”", style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic,
                        modifier = Modifier.heightIn(max = 110.dp).verticalScroll(rememberScrollState()),
                    )
                }
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { selection.clear(); version++ }, enabled = selectedText.isNotBlank()) { Text("Clear") }
                    Spacer(Modifier.width(8.dp))
                    Button(onClick = { showSave = true }, enabled = selectedText.isNotBlank()) {
                        Icon(Icons.Default.Bookmark, null); Spacer(Modifier.width(6.dp)); Text("Save highlight")
                    }
                }
            }
        }
    }

    if (showSave) {
        SaveSheet(
            text = selectedText, pageContext = page.fullText, bitmap = bitmap,
            onDismiss = { showSave = false },
            onSaved = { CaptureStore.clear(); onSaved() },
        )
    }
}

@Composable
private fun PageCanvas(
    bitmap: Bitmap, page: OcrPage, selection: Selection, version: Int,
    modifier: Modifier, onChanged: () -> Unit,
) {
    val image = remember(bitmap) { bitmap.asImageBitmap() }
    var zoom by remember { mutableStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    val touchSlop = LocalViewConfiguration.current.touchSlop

    Canvas(
        modifier.pointerInput(page) {
            awaitEachGesture {
                val first = awaitFirstDown(requireUnconsumed = false)
                val fit = fitTransform(size, page)
                fun toImage(p: Offset): Offset = (p - fit.offset - pan) / (fit.scale * zoom)
                var transforming = false
                var moved = false
                val start = first.position
                selection.dragStart(toImage(start).x, toImage(start).y); onChanged()
                while (true) {
                    val event = awaitPointerEvent()
                    val pressed = event.changes.filter { it.pressed }
                    if (pressed.isEmpty()) break
                    if (pressed.size >= 2) {
                        if (!transforming) { transforming = true; selection.cancelDrag(); onChanged() }
                        val z = event.calculateZoom(); val p = event.calculatePan(); val c = event.calculateCentroid()
                        val newZoom = (zoom * z).coerceIn(1f, 6f)
                        val effZ = newZoom / zoom
                        // Zoom about the centroid: content point under fingers stays put.
                        val contentOrigin = fit.offset + pan
                        val newOrigin = c - (c - contentOrigin) * effZ + p
                        zoom = newZoom
                        pan = clampPan(newOrigin - fit.offset, fit, zoom, size)
                        event.changes.forEach { it.consume() }
                    } else if (!transforming) {
                        val ch = pressed.first()
                        if ((ch.position - start).getDistance() > touchSlop) moved = true
                        val ip = toImage(ch.position)
                        selection.drag(ip.x, ip.y); onChanged()
                        ch.consume()
                    }
                }
                if (transforming) {
                    // nothing else to do
                } else if (moved) {
                    selection.dragEnd()
                } else {
                    selection.cancelDrag()
                    val ip = toImage(start)
                    selection.toggleLine(ip.x, ip.y)
                }
                onChanged()
            }
        },
    ) {
        val fit = fitTransform(IntSize(size.width.toInt(), size.height.toInt()), page)
        val s = fit.scale * zoom
        val o = fit.offset + pan
        drawImage(
            image = image,
            dstOffset = IntOffset(o.x.toInt(), o.y.toInt()),
            dstSize = IntSize((page.width * s).toInt(), (page.height * s).toInt()),
        )
        // Faint underline under every recognised line so the reader sees what is selectable.
        for (line in page.lines) {
            val b = line.box
            drawLine(
                Color.White.copy(alpha = 0.35f),
                Offset(o.x + b.left * s, o.y + b.bottom * s + 2f),
                Offset(o.x + b.right * s, o.y + b.bottom * s + 2f),
                strokeWidth = 1.5f,
            )
        }
        // Highlighter strokes: per line, union of selected words.
        @Suppress("UNUSED_VARIABLE") val v = version
        val sel = selection.selectedIndices
        if (sel.isNotEmpty()) {
            val byLine = sel.groupBy { page.words[it].lineIndex }
            for ((_, idx) in byLine) {
                var l = Float.MAX_VALUE; var t = Float.MAX_VALUE; var r = 0f; var btm = 0f
                for (i in idx) {
                    val b = page.words[i].box
                    l = minOf(l, b.left.toFloat()); t = minOf(t, b.top.toFloat())
                    r = maxOf(r, b.right.toFloat()); btm = maxOf(btm, b.bottom.toFloat())
                }
                val padY = (btm - t) * 0.18f; val padX = (btm - t) * 0.15f
                val topLeft = Offset(o.x + (l - padX) * s, o.y + (t - padY) * s)
                val sz = Size((r - l + 2 * padX) * s, (btm - t + 2 * padY) * s)
                drawRoundRect(Marker.copy(alpha = 0.45f), topLeft, sz, CornerRadius(6f, 6f))
                drawRoundRect(Marker, topLeft, sz, CornerRadius(6f, 6f), style = Stroke(1.5f))
            }
        }
    }
}

private data class Fit(val scale: Float, val offset: Offset)

private fun fitTransform(size: IntSize, page: OcrPage): Fit {
    if (size.width == 0 || size.height == 0) return Fit(1f, Offset.Zero)
    val s = minOf(size.width.toFloat() / page.width, size.height.toFloat() / page.height)
    val ox = (size.width - page.width * s) / 2f
    val oy = (size.height - page.height * s) / 2f
    return Fit(s, Offset(ox, oy))
}

private fun clampPan(pan: Offset, fit: Fit, zoom: Float, size: IntSize): Offset {
    // Keep the zoomed page covering the viewport as much as possible.
    val cw = size.width - 2 * fit.offset.x   // content width at zoom 1
    val chh = size.height - 2 * fit.offset.y
    val extraX = cw * (zoom - 1); val extraY = chh * (zoom - 1)
    val minX = -extraX - fit.offset.x * (zoom - 1) ; val maxX = fit.offset.x * (zoom - 1)
    val minY = -extraY - fit.offset.y * (zoom - 1) ; val maxY = fit.offset.y * (zoom - 1)
    return Offset(pan.x.coerceIn(minOf(minX, maxX), maxOf(minX, maxX)), pan.y.coerceIn(minOf(minY, maxY), maxOf(minY, maxY)))
}
