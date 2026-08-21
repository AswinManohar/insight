package dev.insight.app.ui.highlight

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
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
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
import dev.insight.app.ai.LlmState
import dev.insight.app.ui.common.FolderChipRow
import kotlinx.coroutines.launch

val KINDS = listOf("quote", "insight", "idea")

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SaveSheet(text: String, pageContext: String, onDismiss: () -> Unit, onSaved: () -> Unit) {
    val ctx = LocalContext.current
    val app = InsightApp.from(ctx)
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var analysis by remember { mutableStateOf<Analysis?>(null) }
    var analyzing by remember { mutableStateOf(true) }
    var title by remember { mutableStateOf("") }
    var author by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("quote") }
    var note by remember { mutableStateOf("") }
    val tags = remember { mutableStateListOf<String>() }
    var newTag by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    val llmState by app.llm.state.collectAsState()
    val folders by app.repo.folders.collectAsState(initial = emptyList())
    var selectedFolders by remember { mutableStateOf(setOf<Long>()) }

    LaunchedEffect(text) {
        analyzing = true
        val a = runCatching { app.repo.analyze(text, pageContext) }.getOrElse { Analysis() }
        analysis = a
        if (title.isBlank()) title = a.title
        if (author.isBlank()) author = a.author
        if (tags.isEmpty()) tags.addAll(a.tags)
        kind = a.kind
        analyzing = false
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().navigationBarsPadding()
                .padding(horizontal = 20.dp).padding(bottom = 24.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.AutoAwesome, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text(
                    when {
                        analyzing && llmState is LlmState.Ready -> "Reading with on-device model…"
                        analyzing -> "Organising…"
                        analysis?.source == "llm" -> "Organised on-device"
                        else -> "Organised (no LLM installed — install one in Settings for book recognition)"
                    },
                    style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f),
                )
                if (analyzing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            }
            analysis?.summary?.takeIf { it.isNotBlank() && !text.startsWith(it.trimEnd('…')) }?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
            }
            Spacer(Modifier.height(12.dp))

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KINDS.forEach { k ->
                    FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(k.replaceFirstChar { it.uppercase() }) })
                }
            }
            Spacer(Modifier.height(8.dp))

            FolderChipRow(
                folders = folders,
                selected = selectedFolders,
                onToggle = { id -> selectedFolders = if (id in selectedFolders) selectedFolders - id else selectedFolders + id },
                onCreate = { name -> app.repo.createFolder(name) },
            )
            Spacer(Modifier.height(8.dp))

            OutlinedTextField(
                value = title, onValueChange = { title = it }, label = { Text("Book title") },
                supportingText = analysis?.takeIf { it.title.isNotBlank() && title == it.title }?.let { a ->
                    { Text(if (a.source == "llm") "Model guess · ${(a.confidence * 100).toInt()}% confident" else "Guessed from the page header — please check") }
                },
                singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(value = author, onValueChange = { author = it }, label = { Text("Author") }, singleLine = true, modifier = Modifier.fillMaxWidth())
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
            Button(
                enabled = !saving,
                onClick = {
                    saving = true
                    scope.launch {
                        val a = analysis ?: Analysis()
                        val id = app.repo.save(text, pageContext, a, title, author, tags.toList(), kind, note)
                        selectedFolders.forEach { app.repo.addToFolder(id, it) }
                        onSaved()
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text(if (saving) "Saving…" else "Save") }
        }
    }
}
