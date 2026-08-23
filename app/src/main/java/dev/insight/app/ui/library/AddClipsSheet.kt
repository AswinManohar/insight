package dev.insight.app.ui.library

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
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
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.data.ClipWithSource
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Bottom sheet to add library clips that are not already in this folder. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddClipsSheet(folderId: Long, onDismiss: () -> Unit) {
    val app = InsightApp.from(LocalContext.current)
    val scope = rememberCoroutineScope()

    val allClips by app.repo.clipsWithSources.collectAsState(initial = emptyList())
    val clipIdsInFolder by app.repo.folderClipIds(folderId).collectAsState(initial = emptyList())

    var query by remember { mutableStateOf("") }
    var searching by remember { mutableStateOf(false) }
    var searchResults by remember { mutableStateOf<List<ClipWithSource>?>(null) }
    val selected = remember { mutableStateOf(setOf<Long>()) }

    val candidates = remember(allClips, clipIdsInFolder) {
        allClips.filter { it.clip.id !in clipIdsInFolder }
    }

    LaunchedEffect(query, candidates) {
        if (query.isBlank()) {
            searchResults = null
            return@LaunchedEffect
        }
        delay(250)
        searching = true
        val hits = runCatching { app.repo.search(query, candidates) }.getOrDefault(emptyList())
        searchResults = hits.map { it.clip }
        searching = false
    }

    val visible = searchResults ?: candidates

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxSize()) {
            OutlinedTextField(
                value = query, onValueChange = { query = it },
                placeholder = { Text("Search your library…") },
                leadingIcon = { Icon(Icons.Default.Search, null) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            )

            if (searching) {
                Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            }

            if (!searching && visible.isEmpty()) {
                Text(
                    if (query.isBlank()) "No more highlights to add." else "Nothing matches.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(24.dp),
                )
            }

            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 8.dp)) {
                items(visible, key = { it.clip.id }) { c ->
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = c.clip.id in selected.value,
                            onCheckedChange = { on ->
                                selected.value = if (on) selected.value + c.clip.id else selected.value - c.clip.id
                            },
                        )
                        Box(Modifier.weight(1f)) {
                            ClipCard(c, onClick = {
                                selected.value = if (c.clip.id in selected.value) selected.value - c.clip.id else selected.value + c.clip.id
                            })
                        }
                    }
                }
            }

            Button(
                enabled = selected.value.isNotEmpty(),
                onClick = {
                    val ids = selected.value
                    scope.launch {
                        ids.forEach { app.repo.addToFolder(it, folderId) }
                        onDismiss()
                    }
                },
                modifier = Modifier.fillMaxWidth().padding(16.dp),
            ) { Text("Add (${selected.value.size})") }
        }
    }
}
