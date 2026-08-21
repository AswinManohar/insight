package dev.insight.app.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import java.io.File

@Database(
    entities = [SourceEntity::class, ClipEntity::class, ClipFts::class, SourceHintEntity::class, FolderEntity::class, ClipFolderEntity::class],
    version = 3,
    exportSchema = false,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun sources(): SourceDao
    abstract fun clips(): ClipDao
    abstract fun sourceHints(): SourceHintDao
    abstract fun folders(): FolderDao
    abstract fun clipFolders(): ClipFolderDao

    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("""CREATE TABLE sources (
                    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'book',
                    title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
                    url TEXT, createdAt INTEGER NOT NULL)""")
                db.execSQL("""INSERT INTO sources (id, kind, title, author, url, createdAt)
                    SELECT id, 'book', title, author, NULL, createdAt FROM books""")
                db.execSQL("DROP TABLE books")

                // Drop the FTS4 shadow table BEFORE swapping the clips content table: on
                // SQLite 3.25+, ALTER TABLE ... RENAME TO re-parses the schema, and a
                // clips_fts still declared with content=`clips` while its content table is
                // mid-swap can crash the upgrade.
                db.execSQL("DROP TABLE IF EXISTS clips_fts")

                db.execSQL("""CREATE TABLE clips_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                    sourceId INTEGER, text TEXT NOT NULL, pageContext TEXT NOT NULL DEFAULT '',
                    summary TEXT NOT NULL DEFAULT '', chapter TEXT NOT NULL DEFAULT '',
                    kind TEXT NOT NULL DEFAULT 'quote', note TEXT NOT NULL DEFAULT '',
                    tags TEXT NOT NULL DEFAULT '', embedding BLOB, url TEXT,
                    createdAt INTEGER NOT NULL)""")
                db.execSQL("""INSERT INTO clips_new (id, sourceId, text, pageContext, summary, chapter, kind, note, tags, embedding, url, createdAt)
                    SELECT id, bookId, text, pageContext, summary, chapter, kind, note, tags, embedding, NULL, createdAt FROM clips""")
                db.execSQL("DROP TABLE clips")
                db.execSQL("ALTER TABLE clips_new RENAME TO clips")
                db.execSQL("CREATE INDEX index_clips_sourceId ON clips (sourceId)")
                db.execSQL("CREATE INDEX index_clips_createdAt ON clips (createdAt)")

                db.execSQL("""CREATE VIRTUAL TABLE clips_fts USING FTS4(
                    text, summary, tags, chapter, note, content=`clips`)""")
                db.execSQL("INSERT INTO clips_fts(clips_fts) VALUES ('rebuild')")

                db.execSQL("""CREATE TABLE source_hints (
                    origin TEXT PRIMARY KEY NOT NULL, sourceId INTEGER NOT NULL)""")
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("""CREATE TABLE folders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                    name TEXT NOT NULL, createdAt INTEGER NOT NULL)""")
                db.execSQL("CREATE UNIQUE INDEX index_folders_name ON folders (name)")

                db.execSQL("""CREATE TABLE clip_folders (
                    clipId INTEGER NOT NULL, folderId INTEGER NOT NULL, addedAt INTEGER NOT NULL,
                    PRIMARY KEY(clipId, folderId),
                    FOREIGN KEY(clipId) REFERENCES clips(id) ON UPDATE NO ACTION ON DELETE CASCADE,
                    FOREIGN KEY(folderId) REFERENCES folders(id) ON UPDATE NO ACTION ON DELETE CASCADE)""")
                db.execSQL("CREATE INDEX index_clip_folders_folderId ON clip_folders (folderId)")
                db.execSQL("CREATE INDEX index_clip_folders_clipId ON clip_folders (clipId)")
            }
        }

        @Volatile private var instance: AppDatabase? = null
        fun get(context: Context): AppDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(context.applicationContext, AppDatabase::class.java, "insight.db")
                .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
                .build()
                .also {
                    instance = it
                    // Page JPEGs are no longer stored — delete leftovers from v1. Can be a large
                    // recursive delete (hundreds of MB on upgrade), so keep it off the main thread.
                    Thread { File(context.filesDir, "pages").deleteRecursively() }.start()
                }
        }
    }
}
