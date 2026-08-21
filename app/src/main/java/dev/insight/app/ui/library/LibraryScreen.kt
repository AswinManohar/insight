package dev.insight.app.ui.library

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp
import dev.insight.app.ai.LlmState
import dev.insight.app.data.ClipWithSource
import dev.insight.app.data.Cluster
import dev.insight.app.data.FolderWithCount
import dev.insight.app.data.SearchHit
import dev.insight.app.ui.share.KIND_ICONS
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class View { RECENT, BOOKS, THEMES, FOLDERS }

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun LibraryScreen(onCapture: () -> Unit, onOpenClip: (Long) -> Unit, onOpenModels: () -> Unit, onOpenFolder: (Long) -> Unit) {
    val app = InsightApp.from(LocalContext.current)
    val scope = rememberCoroutineScope()
    val clips by app.repo.clipsWithSources.collectAsState(initial = emptyList())
    val folders by app.repo.folders.collectAsState(initial = emptyList())
    val llmState by app.llm.state.collectAsState()
    var showNewFolderDialog by remember { mutableStateOf(false) }

    var query by remember { mutableStateOf("") }
    var askMode by remember { mutableStateOf(false) }
    var hits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var answer by remember { mutableStateOf<Pair<String, List<ClipWithSource>>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var view by remember { mutableStateOf(View.RECENT) }
    var tagFilter by remember { mutableStateOf<String?>(null) }
    var sourceFilter by remember { mutableStateOf("all") }
    var clusters by remember { mutableStateOf<List<Cluster>>(emptyList()) }

    // Debounced hybrid search as you type.
    LaunchedEffect(query, askMode, clips) {
        answer = null
        if (query.isBlank()) { hits = emptyList(); return@LaunchedEffect }
        if (askMode) return@LaunchedEffect
        delay(250)
        searching = true
        hits = runCatching { app.repo.search(query, clips) }.getOrDefault(emptyList())
        searching = false
    }
    LaunchedEffect(clips, view) { if (view == View.THEMES) clusters = app.repo.clusters(clips) }

    val topTags = remember(clips) {
        clips.flatMap { it.clip.tagList }.groupingBy { it }.eachCount().entries
            .sortedByDescending { it.value }.take(12).map { it.key }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Insight", fontWeight = FontWeight.Bold) },
                actions = {
                    if (llmState is LlmState.Ready) Icon(Icons.Default.AutoAwesome, "LLM ready", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                    IconButton(onClick = onOpenModels) { Icon(Icons.Default.Settings, "Models & settings") }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(onClick = onCapture, icon = { Icon(Icons.Default.CameraAlt, null) }, text = { Text("Capture page") })
        },
    ) { pad ->
        LazyColumn(Modifier.fillMaxSize().padding(pad), contentPadding = PaddingValues(bottom = 96.dp)) {
            item {
                OutlinedTextField(
                    value = query, onValueChange = { query = it },
                    placeholder = { Text(if (askMode) "Ask your library… e.g. what did I save about habits?" else "Search meaning, words, tags, books…") },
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
                            searching = true; answer = app.repo.ask(query, clips); searching = false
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
                    items(sources, key = { "src" + it.clip.id }) { ClipCard(it, onClick = { onOpenClip(it.clip.id) }) }
                }
                if (!askMode && !searching) {
                    if (hits.isEmpty()) item { EmptyHint("Nothing matches yet.") }
                    items(hits, key = { "hit" + it.clip.clip.id }) { h ->
                        ClipCard(h.clip, onClick = { onOpenClip(h.clip.clip.id) }, badge = "${(h.semantic * 100).toInt()}% match")
                    }
                }
                if (askMode && answer == null && !searching) item { EmptyHint("Type a question and press send. Answers come from your saved highlights, generated on-device.") }
            } else {
                item {
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                        View.entries.forEachIndexed { i, v ->
                            SegmentedButton(selected = view == v, onClick = { view = v }, shape = SegmentedButtonDefaults.itemShape(i, View.entries.size)) {
                                Text(v.name.lowercase().replaceFirstChar { it.uppercase() })
                            }
                        }
                    }
                }
                if (topTags.isNotEmpty()) item {
                    FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        topTags.forEach { t ->
                            FilterChip(selected = tagFilter == t, onClick = { tagFilter = if (tagFilter == t) null else t }, label = { Text(t) })
                        }
                    }
                }
                val visible = if (tagFilter == null) clips else clips.filter { tagFilter in it.clip.tagList }
                if (clips.isEmpty()) item {
                    EmptyHint("No highlights yet.\n\nTap “Capture page”, photograph a book page, swipe over the lines you love, and save them as quotes, insights or ideas. Everything stays on your phone.")
                }
                when (view) {
                    View.RECENT -> items(visible, key = { it.clip.id }) { ClipCard(it, onClick = { onOpenClip(it.clip.id) }) }
                    View.BOOKS -> {
                        item {
                            Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                FilterChip(selected = sourceFilter == "all", onClick = { sourceFilter = "all" }, label = { Text("All") })
                                FilterChip(selected = sourceFilter == "book", onClick = { sourceFilter = "book" }, label = { Text("Books") })
                                FilterChip(selected = sourceFilter == "web", onClick = { sourceFilter = "web" }, label = { Text("Web") })
                            }
                        }
                        val bookFiltered = when (sourceFilter) {
                            "book" -> visible.filter { it.sourceKind == "book" }
                            "web" -> visible.filter { it.sourceKind != "book" }
                            else -> visible
                        }
                        val groups = bookFiltered.groupBy { it.sourceTitle ?: "" }.entries.sortedWith(compareBy({ it.key.isEmpty() }, { it.key }))
                        groups.forEach { (title, list) ->
                            item(key = "book:$title") {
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
                    View.THEMES -> {
                        if (clusters.isEmpty()) item { EmptyHint("Themes appear once you have a few related highlights — they are grouped by meaning using on-device embeddings.") }
                        clusters.forEachIndexed { i, c ->
                            val list = c.clipIds.mapNotNull { id -> visible.firstOrNull { it.clip.id == id } }
                            if (list.isNotEmpty()) item(key = "cluster:$i") {
                                ExpandableGroup(title = c.label, subtitle = null, count = list.size, items = list, onOpenClip = onOpenClip, startExpanded = i == 0)
                            }
                        }
                    }
                    View.FOLDERS -> {
                        item {
                            FolderGrid(
                                folders = folders,
                                onOpenFolder = onOpenFolder,
                                onNewFolder = { showNewFolderDialog = true },
                            )
                        }
                    }
                }
            }
        }

        if (showNewFolderDialog) {
            NewFolderDialog(
                title = "New folder",
                onDismiss = { showNewFolderDialog = false },
                onConfirm = { name ->
                    val existing = folders.any { it.folder.name.equals(name.trim(), ignoreCase = true) }
                    val id = app.repo.createFolder(name)
                    id != null && !existing
                },
            )
        }
    }
}

/** 2-column grid: ghost "+ new folder" tile first, then folders most-recently-used first. */
@Composable
internal fun FolderGrid(folders: List<FolderWithCount>, onOpenFolder: (Long) -> Unit, onNewFolder: () -> Unit) {
    val cells: List<@Composable () -> Unit> = buildList {
        add { GhostFolderTile(onClick = onNewFolder, modifier = Modifier.fillMaxWidth()) }
        folders.forEach { f ->
            add { FolderTile(name = f.folder.name, count = f.count, onClick = { onOpenFolder(f.folder.id) }, modifier = Modifier.fillMaxWidth()) }
        }
    }
    Column(Modifier.fillMaxWidth()) {
        cells.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth()) {
                pair.forEach { cell ->
                    Box(Modifier.weight(1f)) { cell() }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
internal fun ExpandableGroup(title: String, subtitle: String?, count: Int, items: List<ClipWithSource>, onOpenClip: (Long) -> Unit, startExpanded: Boolean = false) {
    var expanded by remember { mutableStateOf(startExpanded) }
    Column(Modifier.animateContentSize()) {
        Row(
            Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            Text("$count", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Icon(if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null)
        }
        if (expanded) items.forEach { ClipCard(it, onClick = { onOpenClip(it.clip.id) }) }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ClipCard(c: ClipWithSource, onClick: () -> Unit, badge: String? = null, onLongClick: (() -> Unit)? = null) {
    Card(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                KindBadge(c.clip.kind)
                Spacer(Modifier.width(8.dp))
                Text(
                    listOfNotNull(c.sourceTitle, c.sourceAuthor?.takeIf { it.isNotBlank() }).joinToString(" · ").ifBlank { "Unknown book" },
                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                )
                badge?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
            }
            Text(
                "“${c.clip.text}”", style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic,
                maxLines = 4, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp),
            )
            if (c.clip.note.isNotBlank()) Text(c.clip.note, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
            if (c.clip.tagList.isNotEmpty()) {
                Text(c.clip.tagList.joinToString("  ") { "#$it" }, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 6.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
fun KindBadge(kind: String) {
    SuggestionChip(onClick = {}, label = { Text(kind, style = MaterialTheme.typography.labelSmall) }, modifier = Modifier.height(24.dp))
}

@Composable
fun SectionHeader(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
}

@Composable
fun EmptyHint(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(24.dp))
}
