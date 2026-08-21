package dev.insight.app.ui.share

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.ai.Analysis
import dev.insight.app.data.SaveResult
import dev.insight.app.data.SourceEntity
import dev.insight.app.share.SharedCapture
import dev.insight.app.ui.common.FolderChipRow
import dev.insight.app.ui.highlight.KINDS
import kotlinx.coroutines.launch

internal val KIND_ICONS = mapOf("book" to "📖", "article" to "📄", "tweet" to "🐦", "web" to "🌐", "app" to "📱")

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun QuickSaveSheet(capture: SharedCapture, hint: SourceEntity?, origin: String?, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val app = InsightApp.from(ctx)
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var text by remember { mutableStateOf(capture.text) }
    // Collapse the preview only while the text is long AND untouched by the user; once the
    // user taps into it (or "Show more"), always show the full editable field.
    var expanded by remember { mutableStateOf(capture.text.length <= 1000) }
    var sourceKind by remember { mutableStateOf(hint?.kind ?: capture.sourceKind) }
    var sourceTitle by remember { mutableStateOf(hint?.title ?: capture.sourceTitle) }
    var sourceAuthor by remember { mutableStateOf(hint?.author ?: capture.sourceAuthor) }
    var editingSource by remember { mutableStateOf(false) }
    var sourceEdited by remember { mutableStateOf(false) }
    var pastedLink by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("quote") }
    var note by remember { mutableStateOf("") }
    val tags = remember { mutableStateListOf<String>() }
    var newTag by remember { mutableStateOf("") }
    var analysis by remember { mutableStateOf<Analysis?>(null) }
    var saving by remember { mutableStateOf(false) }
    var duplicateOf by remember { mutableStateOf<Long?>(null) }
    val folders by app.repo.folders.collectAsState(initial = emptyList())
    var selectedFolders by remember { mutableStateOf(setOf<Long>()) }

    // hint arrives async — apply once when it lands, unless the user already edited
    LaunchedEffect(hint) { hint?.let { if (!sourceEdited) { sourceKind = it.kind; sourceTitle = it.title; sourceAuthor = it.author } } }

    LaunchedEffect(capture.text) {
        if (capture.text.isBlank()) return@LaunchedEffect
        val a = runCatching {
            app.repo.analyzeShared(capture.text, "$sourceTitle ${sourceAuthor}".trim())
        }.getOrElse { Analysis() }
        analysis = a
        if (tags.isEmpty()) tags.addAll(a.tags)
        if (a.kind in KINDS) kind = a.kind
    }

    ModalBottomSheet(onDismissRequest = onDone, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .imePadding().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 24.dp)) {

            // Text preview — editable; collapsed (read-only) past 1000 chars until "Show more".
            if (expanded) {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text(if (text.isBlank()) "Nothing to save — paste or type the passage" else "Highlight") },
                    minLines = 2, maxLines = 12,
                    modifier = Modifier.fillMaxWidth(),
                )
            } else {
                OutlinedTextField(
                    value = text.take(1000) + "…",
                    onValueChange = {},
                    readOnly = true,
                    label = { Text("Highlight") },
                    minLines = 2, maxLines = 6,
                    modifier = Modifier.fillMaxWidth(),
                )
                TextButton(onClick = { expanded = true }) { Text("Show more (${text.length} chars)") }
            }

            // Source row
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(KIND_ICONS[sourceKind] ?: "📱", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.width(8.dp))
                Text(listOf(sourceTitle, sourceAuthor).filter { it.isNotBlank() }.joinToString(" · "),
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                TextButton(onClick = { editingSource = !editingSource }) { Text(if (editingSource) "Done" else "Edit") }
            }
            if (editingSource) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("book", "article", "tweet", "web", "app").forEach { k ->
                        FilterChip(selected = sourceKind == k, onClick = { sourceKind = k; sourceEdited = true },
                            label = { Text(KIND_ICONS[k] + " " + k) })
                    }
                }
                OutlinedTextField(value = sourceTitle, onValueChange = { sourceTitle = it; sourceEdited = true },
                    label = { Text("Source") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = sourceAuthor, onValueChange = { sourceAuthor = it; sourceEdited = true },
                    label = { Text("Author / handle") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
            if (capture.url == null) {
                OutlinedTextField(value = pastedLink, onValueChange = { pastedLink = it },
                    label = { Text("Paste link (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }

            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KINDS.forEach { k -> FilterChip(selected = kind == k, onClick = { kind = k },
                    label = { Text(k.replaceFirstChar { it.uppercase() }) }) }
            }
            Spacer(Modifier.height(8.dp))

            FolderChipRow(
                folders = folders,
                selected = selectedFolders,
                onToggle = { id -> selectedFolders = if (id in selectedFolders) selectedFolders - id else selectedFolders + id },
                onCreate = { name -> app.repo.createFolder(name) },
            )
            Spacer(Modifier.height(8.dp))

            Text("Tags", style = MaterialTheme.typography.labelLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                tags.forEach { t ->
                    InputChip(selected = true, onClick = { tags.remove(t) }, label = { Text(t) },
                        trailingIcon = { Icon(Icons.Default.Close, "remove", Modifier.size(16.dp)) })
                }
                AssistChip(onClick = {}, label = {
                    androidx.compose.foundation.text.BasicTextField(
                        value = newTag, onValueChange = { newTag = it },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = {
                            val t = newTag.trim().lowercase(); if (t.isNotEmpty() && t !in tags) tags.add(t); newTag = ""
                        }),
                        textStyle = MaterialTheme.typography.labelLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                        decorationBox = { inner -> if (newTag.isEmpty()) Text("+ add tag", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant); inner() },
                        modifier = Modifier.width(90.dp),
                    )
                })
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = note, onValueChange = { note = it }, label = { Text("Your note (why it matters)") },
                minLines = 2, modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(16.dp))

            duplicateOf?.let { existingId ->
                Text("Already saved.", color = MaterialTheme.colorScheme.error)
                TextButton(onClick = {
                    ctx.startActivity(android.content.Intent(ctx, dev.insight.app.MainActivity::class.java)
                        .putExtra("openClipId", existingId))
                    onDone()
                }) { Text("View existing clip") }
            }

            Button(enabled = !saving && text.isNotBlank(), modifier = Modifier.fillMaxWidth(), onClick = {
                saving = true
                scope.launch {
                    val result = app.repo.saveShared(
                        text = text, url = capture.url ?: pastedLink.trim().ifBlank { null },
                        analysis = analysis ?: Analysis(),
                        kind = kind, tags = tags.toList(), note = note,
                        sourceKind = sourceKind, sourceTitle = sourceTitle, sourceAuthor = sourceAuthor,
                        origin = if (sourceEdited) origin else null,
                    )
                    when (result) {
                        is SaveResult.Saved -> {
                            selectedFolders.forEach { app.repo.addToFolder(result.clipId, it) }
                            Toast.makeText(ctx, "Saved to Insight", Toast.LENGTH_SHORT).show(); onDone()
                        }
                        is SaveResult.Duplicate -> { duplicateOf = result.existingClipId; saving = false }
                    }
                }
            }) { Text(if (saving) "Saving…" else "Save") }
        }
    }
}
