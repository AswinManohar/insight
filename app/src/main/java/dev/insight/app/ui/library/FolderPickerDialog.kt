package dev.insight.app.ui.library

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.data.normalizeFolderName
import kotlinx.coroutines.launch

/** AlertDialog listing all folders with checkboxes reflecting a single clip's membership. */
@Composable
fun FolderPickerDialog(clipId: Long, onDismiss: () -> Unit) {
    val app = InsightApp.from(LocalContext.current)
    val scope = rememberCoroutineScope()
    val folders by app.repo.folders.collectAsState(initial = emptyList())
    val memberIds by app.repo.folderIdsForClip(clipId).collectAsState(initial = emptyList())

    var newName by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val normalized = normalizeFolderName(newName)

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add to folder") },
        text = {
            Column {
                if (folders.isEmpty()) {
                    Text("No folders yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    LazyColumn(Modifier.height((folders.size.coerceAtMost(4) * 48).dp)) {
                        items(folders, key = { it.folder.id }) { f ->
                            val checked = f.folder.id in memberIds
                            Row(
                                Modifier.fillMaxWidth().padding(vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    checked = checked,
                                    onCheckedChange = { on ->
                                        scope.launch {
                                            if (on) app.repo.addToFolder(clipId, f.folder.id)
                                            else app.repo.removeFromFolder(clipId, f.folder.id)
                                        }
                                    },
                                )
                                Text(f.folder.name.lowercase(), style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = newName,
                    onValueChange = { newName = it; error = null },
                    singleLine = true,
                    isError = error != null,
                    label = { Text("New folder…") },
                    modifier = Modifier.fillMaxWidth(),
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp)) }
            }
        },
        confirmButton = {
            TextButton(enabled = normalized != null, onClick = {
                scope.launch {
                    val existing = folders.any { it.folder.name.equals(newName.trim(), ignoreCase = true) }
                    val id = app.repo.createFolder(newName)
                    if (id == null || existing) {
                        error = "Already exists"
                    } else {
                        app.repo.addToFolder(clipId, id)
                        newName = ""
                        error = null
                    }
                }
            }) { Text("Create") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}
