package dev.insight.app.ui.common

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AssistChip
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.PopupProperties

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun TagsEditor(selected: SnapshotStateList<String>, existing: List<Pair<String, Int>>) {
    var newTag by remember { mutableStateOf("") }

    Column {
        Text("Tags", style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            selected.forEach { t ->
                InputChip(selected = true, onClick = { selected.remove(t) }, label = { Text(t) },
                    trailingIcon = { Icon(Icons.Default.Close, "remove", Modifier.size(16.dp)) })
            }
            val suggestions = remember(newTag, existing, selected.toList()) {
                if (newTag.isBlank()) emptyList()
                else existing.map { it.first }
                    .filter { it !in selected && it.contains(newTag.trim(), ignoreCase = true) }
                    .take(6)
            }
            Box {
                AssistChip(onClick = {}, label = {
                    androidx.compose.foundation.text.BasicTextField(
                        value = newTag, onValueChange = { newTag = it },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = {
                            val t = newTag.trim().lowercase(); if (t.isNotEmpty() && t !in selected) selected.add(t); newTag = ""
                        }),
                        textStyle = MaterialTheme.typography.labelLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                        decorationBox = { inner -> if (newTag.isEmpty()) Text("+ add tag", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant); inner() },
                        modifier = Modifier.width(90.dp),
                    )
                })
                DropdownMenu(
                    expanded = suggestions.isNotEmpty(),
                    onDismissRequest = {},
                    properties = PopupProperties(focusable = false),
                ) {
                    suggestions.forEach { s ->
                        DropdownMenuItem(text = { Text(s) }, onClick = {
                            if (s !in selected) selected.add(s)
                            newTag = ""
                        })
                    }
                }
            }
        }
        val mostUsed = remember(existing, selected.toList()) {
            existing.map { it.first }.filter { it !in selected }.take(12)
        }
        if (mostUsed.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(mostUsed, key = { it }) { t ->
                    FilterChip(selected = false, onClick = { if (t !in selected) selected.add(t) }, label = { Text(t) })
                }
            }
        }
    }
}
