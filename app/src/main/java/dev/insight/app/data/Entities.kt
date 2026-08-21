package dev.insight.app.data

import androidx.room.ColumnInfo
import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.Fts4
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "sources")
data class SourceEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    /** "book" | "article" | "tweet" | "web" | "app" */
    val kind: String = "book",
    val title: String,
    val author: String = "",
    val url: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
)

@Entity(tableName = "clips", indices = [Index("sourceId"), Index("createdAt")])
data class ClipEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val sourceId: Long? = null,
    val text: String,
    val pageContext: String = "",
    val summary: String = "",
    val chapter: String = "",
    val kind: String = "quote",
    val note: String = "",
    val tags: String = "",
    @ColumnInfo(typeAffinity = ColumnInfo.BLOB) val embedding: ByteArray? = null,
    /** Exact URL of the tweet/page this clip came from, if known. */
    val url: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
) {
    val tagList: List<String> get() = tags.split(',').map { it.trim() }.filter { it.isNotEmpty() }
}

@Fts4(contentEntity = ClipEntity::class)
@Entity(tableName = "clips_fts")
data class ClipFts(val text: String, val summary: String, val tags: String, val chapter: String, val note: String)

/** origin = sender package name or url domain; remembers the user's source correction. */
@Entity(tableName = "source_hints")
data class SourceHintEntity(
    @PrimaryKey val origin: String,
    val sourceId: Long,
)

data class ClipWithSource(
    @Embedded val clip: ClipEntity,
    val sourceKind: String?,
    val sourceTitle: String?,
    val sourceAuthor: String?,
    val sourceUrl: String?,
)
