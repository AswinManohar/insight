package dev.insight.app.ui.models

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.ai.DownloadState
import dev.insight.app.ai.LlmState
import dev.insight.app.ai.ModelPresets
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelsScreen(onBack: () -> Unit) {
    val ctx = LocalContext.current
    val app = InsightApp.from(ctx)
    val scope = rememberCoroutineScope()
    val models = app.models
    val installed by models.installed.collectAsState()
    val download by models.download.collectAsState()
    val llmState by app.llm.state.collectAsState()
    var token by remember { mutableStateOf(models.hfToken) }
    var active by remember { mutableStateOf(models.activeModelPath) }

    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            val name = ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
                val i = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME); if (c.moveToFirst() && i >= 0) c.getString(i) else null
            } ?: "model.task"
            models.import(name) { ctx.contentResolver.openInputStream(uri)!! }
            active = models.activeModelPath
            active?.let { app.llm.load(it) }
        }
    }

    Scaffold(topBar = {
        TopAppBar(title = { Text("On-device AI") }, navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } })
    }) { pad ->
        Column(Modifier.fillMaxSize().padding(pad).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow)) {
                Column(Modifier.padding(16.dp)) {
                    Text("Status", style = MaterialTheme.typography.labelLarge)
                    Text("OCR: ML Kit Text Recognition v2 — bundled, offline ✓", style = MaterialTheme.typography.bodySmall)
                    Text("Embeddings: Universal Sentence Encoder — bundled, offline ✓", style = MaterialTheme.typography.bodySmall)
                    Text(
                        "LLM: " + when (val s = llmState) {
                            LlmState.NotLoaded -> "not loaded — install a model below"
                            LlmState.Loading -> "loading…"
                            is LlmState.Ready -> "ready (${s.modelPath.substringAfterLast('/')}) ✓"
                            is LlmState.Error -> "error: ${s.message}"
                        },
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            Spacer(Modifier.height(16.dp))
            Text("Language model", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text(
                "Used to recognise the book, summarise, tag and answer questions — entirely on your phone via MediaPipe LLM Inference. Nothing leaves the device.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(8.dp))

            if (installed.isNotEmpty()) {
                Text("Installed", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp))
                installed.forEach { f ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = active == f.absolutePath, onClick = {
                            models.activeModelPath = f.absolutePath; active = f.absolutePath
                            scope.launch { app.llm.load(f.absolutePath) }
                        })
                        Column(Modifier.weight(1f)) {
                            Text(f.name, style = MaterialTheme.typography.bodyMedium)
                            Text("%.1f GB".format(f.length() / 1e9), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        IconButton(onClick = { scope.launch { if (active == f.absolutePath) app.llm.unload(); models.delete(f); active = models.activeModelPath } }) {
                            Icon(Icons.Default.Delete, "Delete")
                        }
                    }
                }
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
            }

            OutlinedTextField(
                value = token, onValueChange = { token = it; models.hfToken = it },
                label = { Text("Hugging Face token (for gated Gemma downloads)") },
                supportingText = { Text("Accept the Gemma licence on huggingface.co, then create a read token in Settings → Access Tokens.") },
                visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))

            ModelPresets.LLMS.forEach { p ->
                val file = java.io.File(models.dir, p.fileName)
                val exists = file.exists()
                Card(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                    Column(Modifier.padding(14.dp)) {
                        Text(p.name, style = MaterialTheme.typography.titleSmall)
                        Text(p.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text("~%.1f GB · %s".format(p.approxGb, if (p.gated) "licence + HF token required" else "open download"), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 4.dp))
                        val d = download
                        when {
                            d is DownloadState.Running && d.presetId == p.id -> {
                                LinearProgressIndicator(progress = { d.fraction }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                                Text("%.0f / %.0f MB".format(d.downloaded / 1e6, d.total / 1e6), style = MaterialTheme.typography.labelSmall)
                            }
                            d is DownloadState.Failed && d.presetId == p.id -> {
                                Text(d.message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 6.dp))
                                OutlinedButton(onClick = { scope.launch { models.downloadPreset(p); active = models.activeModelPath; active?.let { app.llm.load(it) } } }) { Text("Retry") }
                            }
                            exists -> Text("Installed ✓", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 6.dp))
                            else -> Button(
                                enabled = download !is DownloadState.Running,
                                onClick = { scope.launch { models.downloadPreset(p); active = models.activeModelPath; active?.let { app.llm.load(it) } } },
                                modifier = Modifier.padding(top = 6.dp),
                            ) { Text("Download") }
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedButton(onClick = { importLauncher.launch(arrayOf("*/*")) }, modifier = Modifier.fillMaxWidth()) { Text("Import a .task / .litertlm file from storage") }
            Text(
                "Tip: download the model on your computer, then `adb push model.litertlm /sdcard/Download/` and import it here.",
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp),
            )
            Spacer(Modifier.width(1.dp)); Spacer(Modifier.height(40.dp))
        }
    }
}
