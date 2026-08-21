package dev.insight.app.ui.library

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.insight.app.data.normalizeFolderName
import dev.insight.app.ui.theme.Ink
import dev.insight.app.ui.theme.Marker
import kotlinx.coroutines.launch

/** Every folder looks identical: Marker fill, Ink 1.5dp stroke, tab + body. */
@Composable
fun FolderGlyph(size: Dp, modifier: Modifier = Modifier, ghost: Boolean = false) {
    Canvas(modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val strokeWidth = 1.5.dp.toPx()
        val tabWidth = w * 0.4f
        val tabHeight = h * 0.18f
        val bodyTop = tabHeight * 0.7f
        val corner = CornerRadius(w * 0.06f, w * 0.06f)

        val bodyPath = Path().apply {
            addRoundRect(RoundRect(0f, bodyTop, w, h, corner))
        }
        val tabPath = Path().apply {
            addRoundRect(RoundRect(0f, 0f, tabWidth, tabHeight, corner))
        }
        val full = Path().apply { addPath(tabPath); addPath(bodyPath) }

        val stroke = if (ghost) {
            Stroke(width = strokeWidth, pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f)))
        } else {
            Stroke(width = strokeWidth)
        }

        if (!ghost) {
            drawPath(full, color = Marker)
        }
        drawPath(full, color = Ink, style = stroke)
    }
}

@Composable
fun FolderTile(name: String, count: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.clickable(onClick = onClick).padding(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        FolderGlyph(size = 72.dp)
        Text(
            name.lowercase(),
            fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 8.dp),
        )
        Text(
            if (count == 1) "1 highlight" else "$count highlights",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun GhostFolderTile(onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.clickable(onClick = onClick).padding(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        FolderGlyph(size = 72.dp, ghost = true)
        Text(
            "+ new folder",
            fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 8.dp),
        )
    }
}

/** Shared name-entry dialog for create and rename. [onConfirm] returns true on success (false → duplicate). */
@Composable
fun NewFolderDialog(title: String, initial: String = "", onDismiss: () -> Unit, onConfirm: suspend (String) -> Boolean) {
    var text by remember { mutableStateOf(initial) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val normalized = normalizeFolderName(text)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it; error = null },
                    singleLine = true,
                    isError = error != null,
                    label = { Text("Name") },
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp)) }
            }
        },
        confirmButton = {
            TextButton(enabled = normalized != null, onClick = {
                scope.launch {
                    val ok = onConfirm(text)
                    if (ok) onDismiss() else error = "Already exists"
                }
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
