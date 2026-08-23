package dev.insight.app.data

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface SourceDao {
    @Insert suspend fun insert(source: SourceEntity): Long
    @Update suspend fun update(source: SourceEntity)
    @Query("SELECT * FROM sources ORDER BY title") fun observeAll(): Flow<List<SourceEntity>>
    @Query("SELECT * FROM sources") suspend fun all(): List<SourceEntity>
    @Query("SELECT * FROM sources WHERE id = :id") suspend fun byId(id: Long): SourceEntity?
    @Query("""DELETE FROM sources WHERE id NOT IN (SELECT DISTINCT sourceId FROM clips WHERE sourceId IS NOT NULL)
              AND id NOT IN (SELECT sourceId FROM source_hints)""")
    suspend fun deleteOrphans()
}

@Dao
interface ClipDao {
    @Insert suspend fun insert(clip: ClipEntity): Long
    @Update suspend fun update(clip: ClipEntity)
    @Delete suspend fun delete(clip: ClipEntity)

    @Query("SELECT * FROM clips WHERE id = :id") suspend fun byId(id: Long): ClipEntity?
    @Query("SELECT * FROM clips ORDER BY createdAt DESC") suspend fun all(): List<ClipEntity>
    @Query("SELECT * FROM clips WHERE sourceId = :sourceId ORDER BY createdAt DESC")
    suspend fun bySource(sourceId: Long): List<ClipEntity>
    @Query("SELECT * FROM clips WHERE text = :text LIMIT 1")
    suspend fun byExactText(text: String): ClipEntity?

    @Query(
        """SELECT clips.*, sources.kind AS sourceKind, sources.title AS sourceTitle,
                  sources.author AS sourceAuthor, sources.url AS sourceUrl
           FROM clips LEFT JOIN sources ON clips.sourceId = sources.id
           ORDER BY clips.createdAt DESC"""
    )
    fun observeAllWithSource(): Flow<List<ClipWithSource>>

    @Query("""SELECT clips.id FROM clips JOIN clips_fts ON clips.id = clips_fts.rowid
              WHERE clips_fts MATCH :query""")
    suspend fun ftsIds(query: String): List<Long>
}

@Dao
interface SourceHintDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsert(hint: SourceHintEntity)
    @Query("SELECT * FROM source_hints WHERE origin = :origin") suspend fun byOrigin(origin: String): SourceHintEntity?
}

@Dao
interface FolderDao {
    @Insert suspend fun insert(folder: FolderEntity): Long
    @Query("UPDATE folders SET name = :name WHERE id = :id") suspend fun rename(id: Long, name: String)
    @Query("DELETE FROM folders WHERE id = :id") suspend fun delete(id: Long)
    @Query("SELECT * FROM folders WHERE id = :id") suspend fun byId(id: Long): FolderEntity?
    @Query("SELECT * FROM folders WHERE name = :name COLLATE NOCASE LIMIT 1") suspend fun byNameNoCase(name: String): FolderEntity?

    @Query(
        """SELECT folders.*, COUNT(cf.clipId) AS count, MAX(cf.addedAt) AS lastUsed
           FROM folders LEFT JOIN clip_folders cf ON cf.folderId = folders.id
           GROUP BY folders.id
           ORDER BY COALESCE(MAX(cf.addedAt), folders.createdAt) DESC"""
    )
    fun observeAllWithCounts(): Flow<List<FolderWithCount>>
}

@Dao
interface ClipFolderDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(clipFolder: ClipFolderEntity)
    @Query("DELETE FROM clip_folders WHERE clipId = :clipId AND folderId = :folderId")
    suspend fun remove(clipId: Long, folderId: Long)

    @Query("SELECT clipId FROM clip_folders WHERE folderId = :folderId ORDER BY addedAt DESC")
    fun observeClipIds(folderId: Long): Flow<List<Long>>

    @Query("SELECT folderId FROM clip_folders WHERE clipId = :clipId")
    fun observeFolderIdsForClip(clipId: Long): Flow<List<Long>>

    @Query("SELECT cf.clipId AS clipId, f.name AS name FROM clip_folders cf JOIN folders f ON f.id = cf.folderId")
    suspend fun clipFolderNames(): List<ClipFolderName>
}
