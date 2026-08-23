package dev.insight.app.data

internal fun normalizeFolderName(raw: String): String? = raw.trim().takeIf { it.length in 1..40 }

internal fun tagFrequencies(tagCsvs: List<String>): List<Pair<String, Int>> {
    val counts = HashMap<String, Int>()
    tagCsvs.forEach { csv ->
        csv.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.forEach { tag ->
            counts[tag] = (counts[tag] ?: 0) + 1
        }
    }
    return counts.entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
        .map { it.key to it.value }
}

internal fun folderBoost(query: String, folderNames: List<String>): Boolean {
    val q = query.lowercase()
    return folderNames.any { it.lowercase().let { n -> n.contains(q) || q.contains(n) } }
}
