package dev.insight.app.ui.library

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.data.ClipEntity
import dev.insight.app.data.ClipWithSource
import dev.insight.app.ui.share.KIND_ICONS
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ClipDetailScreen(clipId: Long, onBack: () -> Unit, onOpenClip: (Long) -> Unit, onOpenFolder: (Long) -> Unit) {
    val ctx = LocalContext.current
    val app = InsightApp.from(ctx)
    val scope = rememberCoroutineScope()
    val all by app.repo.clipsWithSources.collectAsState(initial = emptyList())
    val cwb = all.firstOrNull { it.clip.id == clipId }
    var related by remember { mutableStateOf<List<Pair<ClipWithSource, Float>>>(emptyList()) }
    var confirmDelete by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var showFolderPicker by remember { mutableStateOf(false) }
    val folders by app.repo.folders.collectAsState(initial = emptyList())
    val memberFolderIds by app.repo.folderIdsForClip(clipId).collectAsState(initial = emptyList())
    val memberFolders = remember(folders, memberFolderIds) {
        folders.filter { it.folder.id in memberFolderIds }
    }

    LaunchedEffect(all, clipId) { related = app.repo.related(clipId, all) }

    Scaffold(topBar = {
        TopAppBar(
            title = { Text(cwb?.clip?.kind?.replaceFirstChar { it.uppercase() } ?: "") },
            navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
            actions = {
                IconButton(onClick = {
                    val c = cwb ?: return@IconButton
                    val body = "“${c.clip.text}”" + (c.sourceTitle?.let { "\n— $it" + (c.sourceAuthor?.takeIf { a -> a.isNotBlank() }?.let { a -> ", $a" } ?: "") } ?: "")
                    ctx.startActivity(android.content.Intent.createChooser(android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                        type = "text/plain"; putExtra(android.content.Intent.EXTRA_TEXT, body)
                    }, "Share highlight"))
                }) { Icon(Icons.Default.Share, "Share") }
                IconButton(onClick = { showFolderPicker = true }) { Icon(Icons.Default.CreateNewFolder, "Add to folder") }
                IconButton(onClick = { confirmDelete = true }) { Icon(Icons.Default.Delete, "Delete") }
            },
        )
    }) { pad ->
        val c = cwb ?: return@Scaffold
        Column(Modifier.fillMaxSize().padding(pad).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
            Text("“${c.clip.text}”", style = MaterialTheme.typography.titleLarge, fontStyle = FontStyle.Italic)
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        KIND_ICONS[c.sourceKind]?.let { icon ->
                            Text(icon, style = MaterialTheme.typography.titleMedium)
                            Spacer(Modifier.width(6.dp))
                        }
                        Text(c.sourceTitle ?: "Unknown book", style = MaterialTheme.typography.titleMedium)
                    }
                    val meta = listOfNotNull(c.sourceAuthor?.takeIf { it.isNotBlank() }, c.clip.chapter.takeIf { it.isNotBlank() }).joinToString(" · ")
                    if (meta.isNotBlank()) Text(meta, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                TextButton(onClick = { editing = true }) { Text("Edit source") }
            }
            if (memberFolders.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    memberFolders.forEach { f ->
                        Row(
                            Modifier.clickable { onOpenFolder(f.folder.id) },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            FolderGlyph(size = 14.dp)
                            Spacer(Modifier.width(4.dp))
                            Text(f.folder.name.lowercase(), style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
            c.clip.url?.let { url ->
                Spacer(Modifier.height(8.dp))
                OutlinedButton(onClick = {
                    runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))) }
                }) { Text("Open original ↗") }
            }
            if (c.clip.summary.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                Text(c.clip.summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (c.clip.note.isNotBlank()) {
                Spacer(Modifier.height(12.dp))
                Text("Your note", style = MaterialTheme.typography.labelLarge)
                Text(c.clip.note, style = MaterialTheme.typography.bodyMedium)
            }
            if (c.clip.tagList.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                Text(c.clip.tagList.joinToString("  ") { "#$it" }, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            }
            Spacer(Modifier.height(6.dp))
            Text(DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(c.clip.createdAt)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

            if (related.isNotEmpty()) {
                Spacer(Modifier.height(20.dp))
                Text("Related highlights", style = MaterialTheme.typography.titleSmall)
                Text("Found by meaning, not keywords", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                related.forEach { (r, sim) ->
                    ClipCard(r, onClick = { onOpenClip(r.clip.id) }, badge = "${(sim * 100).toInt()}%")
                }
            }
            Spacer(Modifier.height(48.dp))
        }

        if (confirmDelete) AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("Delete this highlight?") },
            confirmButton = { TextButton(onClick = { scope.launch { app.repo.delete(c.clip); onBack() } }) { Text("Delete") } },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancel") } },
        )
        if (editing) EditSourceDialog(c.clip, c.sourceTitle.orEmpty(), c.sourceAuthor.orEmpty(), onDismiss = { editing = false }) { t, a ->
            scope.launch { app.repo.update(c.clip, t, a); editing = false }
        }
        if (showFolderPicker) FolderPickerDialog(clipId = clipId, onDismiss = { showFolderPicker = false })
    }
}

@Composable
private fun EditSourceDialog(clip: ClipEntity, title0: String, author0: String, onDismiss: () -> Unit, onSave: (String, String) -> Unit) {
    var title by remember { mutableStateOf(title0) }
    var author by remember { mutableStateOf(author0) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit source") },
        text = {
            Column {
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Source title") }, singleLine = true)
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(value = author, onValueChange = { author = it }, label = { Text("Author") }, singleLine = true)
            }
        },
        confirmButton = { TextButton(onClick = { onSave(title, author) }) { Text("Save") } },
        dismissButton = { OutlinedButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
