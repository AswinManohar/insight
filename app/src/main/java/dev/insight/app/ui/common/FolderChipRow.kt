package dev.insight.app.ui.common

import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.insight.app.data.FolderWithCount
import dev.insight.app.ui.library.FolderGlyph
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FolderChipRow(
    folders: List<FolderWithCount>,
    selected: Set<Long>,
    onToggle: (Long) -> Unit,
    onCreate: suspend (String) -> Long?,
) {
    val scope = rememberCoroutineScope()
    var creating by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }

    Column {
        Text("Folders", style = MaterialTheme.typography.labelLarge)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(folders, key = { it.folder.id }) { f ->
                FilterChip(
                    selected = f.folder.id in selected,
                    onClick = { onToggle(f.folder.id) },
                    label = {
                        Text(
                            f.folder.name.lowercase(),
                            fontFamily = FontFamily.Monospace,
                        )
                    },
                    leadingIcon = { FolderGlyph(size = 14.dp) },
                )
            }
            item {
                if (creating) {
                    AssistChip(onClick = {}, label = {
                        androidx.compose.foundation.text.BasicTextField(
                            value = newName, onValueChange = { newName = it },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = {
                                val name = newName.trim()
                                if (name.isNotEmpty()) {
                                    scope.launch {
                                        val id = onCreate(name)
                                        if (id != null) {
                                            newName = ""
                                            creating = false
                                            onToggle(id)
                                        }
                                    }
                                } else {
                                    creating = false
                                }
                            }),
                            textStyle = MaterialTheme.typography.labelLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                            decorationBox = { inner ->
                                if (newName.isEmpty()) Text(
                                    "folder name",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                inner()
                            },
                            modifier = Modifier.width(100.dp),
                        )
                    })
                } else {
                    AssistChip(onClick = { creating = true }, label = { Text("+ new") })
                }
            }
        }
    }
}
