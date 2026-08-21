package dev.insight.app.ui.library

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.data.ClipWithSource
import dev.insight.app.data.SearchHit
import dev.insight.app.ui.share.KIND_ICONS
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class SortMode { NEWEST, BY_SOURCE }

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun FolderScreen(folderId: Long, onBack: () -> Unit, onOpenClip: (Long) -> Unit) {
    val app = InsightApp.from(LocalContext.current)
    val scope = rememberCoroutineScope()

    val allFoldersOrNull by app.repo.folders.collectAsState(initial = null)
    val allFolders = allFoldersOrNull ?: emptyList()
    val folderWithCount = allFolders.firstOrNull { it.folder.id == folderId }
    var leaving by remember { mutableStateOf(false) }
    val clipIds by app.repo.folderClipIds(folderId).collectAsState(initial = emptyList())
    val allClips by app.repo.clipsWithSources.collectAsState(initial = emptyList())

    val folderClips = remember(clipIds, allClips) {
        val byId = allClips.associateBy { it.clip.id }
        clipIds.mapNotNull { byId[it] }
    }

    var sort by remember { mutableStateOf(SortMode.NEWEST) }
    var menuOpen by remember { mutableStateOf(false) }
    var showRenameDialog by remember { mutableStateOf(false) }
    var showDeleteDialog by remember { mutableStateOf(false) }
    var removeCandidate by remember { mutableStateOf<Long?>(null) }
    var showAddClips by remember { mutableStateOf(false) }

    var query by remember { mutableStateOf("") }
    var askMode by remember { mutableStateOf(false) }
    var hits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var answer by remember { mutableStateOf<Pair<String, List<ClipWithSource>>?>(null) }
    var searching by remember { mutableStateOf(false) }

    LaunchedEffect(query, askMode, folderClips) {
        answer = null
        if (query.isBlank()) { hits = emptyList(); return@LaunchedEffect }
        if (askMode) return@LaunchedEffect
        delay(250)
        searching = true
        hits = runCatching { app.repo.search(query, folderClips) }.getOrDefault(emptyList())
        searching = false
    }

    // Single exit path: only once the folder list has loaded at least once (non-null) and
    // no longer contains this id — covers both "deleted here" and "deleted elsewhere".
    // `leaving` guards against firing twice (e.g. two emissions in quick succession).
    LaunchedEffect(allFoldersOrNull) {
        val loaded = allFoldersOrNull
        if (!leaving && loaded != null && loaded.none { it.folder.id == folderId }) {
            leaving = true
            onBack()
        }
    }

    if (folderWithCount == null) return

    val name = folderWithCount.folder.name

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(name.lowercase()) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.Default.ArrowBack, "Back") } },
                actions = {
                    IconButton(onClick = { menuOpen = true }) { Icon(Icons.Default.MoreVert, "More") }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(text = { Text("Rename") }, onClick = { menuOpen = false; showRenameDialog = true })
                        DropdownMenuItem(text = { Text("Delete") }, onClick = { menuOpen = false; showDeleteDialog = true })
                    }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(onClick = { showAddClips = true }, icon = { Icon(Icons.Default.Add, null) }, text = { Text("Add clips") })
        },
    ) { pad ->
        LazyColumn(Modifier.fillMaxSize().padding(pad), contentPadding = PaddingValues(bottom = 24.dp)) {
            item {
                OutlinedTextField(
                    value = query, onValueChange = { query = it },
                    placeholder = { Text(if (askMode) "Ask this folder…" else "Search this folder…") },
                    leadingIcon = { Icon(if (askMode) Icons.Default.AutoAwesome else Icons.Default.Search, null) },
                    trailingIcon = {
                        Row {
                            if (query.isNotEmpty()) IconButton(onClick = { query = ""; answer = null }) { Icon(Icons.Default.Close, "clear") }
                            FilterChip(selected = askMode, onClick = { askMode = !askMode; answer = null }, label = { Text("Ask") }, modifier = Modifier.padding(end = 8.dp))
                        }
                    },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = if (askMode) ImeAction.Send else ImeAction.Search),
                    keyboardActions = KeyboardActions(onSend = {
                        if (askMode && query.isNotBlank()) scope.launch {
                            searching = true; answer = app.repo.ask(query, folderClips); searching = false
                        }
                    }),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }

            if (query.isNotBlank()) {
                if (searching) item { Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() } }
                answer?.let { (text, sources) ->
                    item {
                        Card(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)) {
                            Column(Modifier.padding(16.dp)) {
                                Text("Answer", style = MaterialTheme.typography.labelLarge)
                                Text(text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp))
                            }
                        }
                    }
                    if (sources.isNotEmpty()) item { SectionHeader("Sources") }
                    items(sources, key = { "src" + it.clip.id }) { ClipRow(it, onOpenClip) { removeCandidate = it.clip.id } }
                }
                if (!askMode && !searching) {
                    if (hits.isEmpty()) item { EmptyHint("Nothing matches in this folder yet.") }
                    items(hits, key = { "hit" + it.clip.clip.id }) { h ->
                        ClipRow(h.clip, onOpenClip, badge = "${(h.semantic * 100).toInt()}% match") { removeCandidate = h.clip.clip.id }
                    }
                }
                if (askMode && answer == null && !searching) item { EmptyHint("Type a question and press send. Answers come from this folder's highlights, generated on-device.") }
            } else {
                item {
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                        SortMode.entries.forEachIndexed { i, s ->
                            SegmentedButton(selected = sort == s, onClick = { sort = s }, shape = SegmentedButtonDefaults.itemShape(i, SortMode.entries.size)) {
                                Text(if (s == SortMode.NEWEST) "Newest" else "By source")
                            }
                        }
                    }
                }
                if (folderClips.isEmpty()) item {
                    EmptyHint("No highlights in this folder yet.")
                }
                when (sort) {
                    SortMode.NEWEST -> items(folderClips, key = { it.clip.id }) { c -> ClipRow(c, onOpenClip) { removeCandidate = c.clip.id } }
                    SortMode.BY_SOURCE -> {
                        val groups = folderClips.groupBy { it.sourceTitle ?: "" }.entries.sortedWith(compareBy({ it.key.isEmpty() }, { it.key }))
                        groups.forEach { (title, list) ->
                            item(key = "src:$title") {
                                val icon = KIND_ICONS[list.firstOrNull()?.sourceKind] ?: ""
                                ExpandableGroup(
                                    title = (if (icon.isNotEmpty()) "$icon " else "") + title.ifBlank { "Unknown book" },
                                    subtitle = list.firstOrNull()?.sourceAuthor?.takeIf { it.isNotBlank() },
                                    count = list.size,
                                    items = list, onOpenClip = onOpenClip,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showRenameDialog) {
        NewFolderDialog(
            title = "Rename folder",
            initial = name,
            onDismiss = { showRenameDialog = false },
            onConfirm = { newName ->
                val existing = allFolders.any { it.folder.id != folderId && it.folder.name.equals(newName.trim(), ignoreCase = true) }
                if (existing) false else app.repo.renameFolder(folderId, newName)
            },
        )
    }

    if (showDeleteDialog) {
        AlertDialog(
            onDismissRequest = { showDeleteDialog = false },
            title = { Text("Delete folder") },
            text = { Text("Delete \"$name\"? Its ${folderClips.size} highlights stay in your library.") },
            confirmButton = {
                TextButton(onClick = {
                    showDeleteDialog = false
                    // Don't call onBack() here: the allFoldersOrNull watcher above is the
                    // single exit path once repo.folders confirms this id is gone.
                    scope.launch { app.repo.deleteFolder(folderId) }
                }) { Text("Delete") }
            },
            dismissButton = { TextButton(onClick = { showDeleteDialog = false }) { Text("Cancel") } },
        )
    }

    if (showAddClips) {
        AddClipsSheet(folderId = folderId, onDismiss = { showAddClips = false })
    }

    removeCandidate?.let { clipId ->
        AlertDialog(
            onDismissRequest = { removeCandidate = null },
            title = { Text("Remove from folder") },
            text = { Text("Remove this highlight from \"$name\"? It stays in your library.") },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch { app.repo.removeFromFolder(clipId, folderId) }
                    removeCandidate = null
                }) { Text("Remove") }
            },
            dismissButton = { TextButton(onClick = { removeCandidate = null }) { Text("Cancel") } },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ClipRow(c: ClipWithSource, onOpenClip: (Long) -> Unit, badge: String? = null, onLongPress: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().combinedClickable(
            onClick = { onOpenClip(c.clip.id) },
            onLongClick = onLongPress,
        ),
    ) {
        ClipCard(c, onClick = { onOpenClip(c.clip.id) }, badge = badge)
    }
}
