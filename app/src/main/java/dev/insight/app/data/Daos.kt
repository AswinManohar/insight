package dev.insight.app.data

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface BookDao {
    @Insert suspend fun insert(book: BookEntity): Long
    @Update suspend fun update(book: BookEntity)
    @Query("SELECT * FROM books ORDER BY title") fun observeAll(): Flow<List<BookEntity>>
    @Query("SELECT * FROM books") suspend fun all(): List<BookEntity>
    @Query("SELECT * FROM books WHERE id = :id") suspend fun byId(id: Long): BookEntity?
    @Query("DELETE FROM books WHERE id NOT IN (SELECT DISTINCT bookId FROM clips WHERE bookId IS NOT NULL)")
    suspend fun deleteOrphans()
}

@Dao
interface ClipDao {
    @Insert suspend fun insert(clip: ClipEntity): Long
    @Update suspend fun update(clip: ClipEntity)
    @Delete suspend fun delete(clip: ClipEntity)

    @Query("SELECT * FROM clips WHERE id = :id") suspend fun byId(id: Long): ClipEntity?
    @Query("SELECT * FROM clips ORDER BY createdAt DESC") suspend fun all(): List<ClipEntity>
    @Query("SELECT * FROM clips WHERE bookId = :bookId ORDER BY createdAt DESC")
    suspend fun byBook(bookId: Long): List<ClipEntity>

    @Query(
        """SELECT clips.*, books.title AS bookTitle, books.author AS bookAuthor
           FROM clips LEFT JOIN books ON clips.bookId = books.id
           ORDER BY clips.createdAt DESC"""
    )
    fun observeAllWithBook(): Flow<List<ClipWithBook>>

    @Query(
        """SELECT clips.id FROM clips
           JOIN clips_fts ON clips.id = clips_fts.rowid
           WHERE clips_fts MATCH :query"""
    )
    suspend fun ftsIds(query: String): List<Long>

    @Query("SELECT id, embedding FROM clips WHERE embedding IS NOT NULL")
    suspend fun embeddings(): List<IdEmbedding>
}

data class IdEmbedding(val id: Long, val embedding: ByteArray)
