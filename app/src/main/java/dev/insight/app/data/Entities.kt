package dev.insight.app.data

import androidx.room.ColumnInfo
import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.Fts4
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "books")
data class BookEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val title: String,
    val author: String = "",
    val createdAt: Long = System.currentTimeMillis(),
)

@Entity(
    tableName = "clips",
    indices = [Index("bookId"), Index("createdAt")],
)
data class ClipEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val bookId: Long? = null,
    /** The text the user highlighted. */
    val text: String,
    /** Full OCR text of the page (context for the LLM, and for retrieval). */
    val pageContext: String = "",
    val summary: String = "",
    val chapter: String = "",
    /** "quote" | "insight" | "idea" — how the reader wants to file this. */
    val kind: String = "quote",
    /** The reader's own note / why it mattered. */
    val note: String = "",
    /** Comma-separated lowercase tags. */
    val tags: String = "",
    /** L2-normalised embedding of [text], stored little-endian float32. */
    @ColumnInfo(typeAffinity = ColumnInfo.BLOB) val embedding: ByteArray? = null,
    val imagePath: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
) {
    val tagList: List<String> get() = tags.split(',').map { it.trim() }.filter { it.isNotEmpty() }
}

/** Full-text index over clips (keyword half of hybrid search). */
@Fts4(contentEntity = ClipEntity::class)
@Entity(tableName = "clips_fts")
data class ClipFts(
    val text: String,
    val summary: String,
    val tags: String,
    val chapter: String,
    val note: String,
)

data class ClipWithBook(
    @Embedded val clip: ClipEntity,
    val bookTitle: String?,
    val bookAuthor: String?,
)
