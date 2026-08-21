package dev.insight.app.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import java.io.File

@Database(
    entities = [SourceEntity::class, ClipEntity::class, ClipFts::class, SourceHintEntity::class],
    version = 2,
    exportSchema = false,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun sources(): SourceDao
    abstract fun clips(): ClipDao
    abstract fun sourceHints(): SourceHintDao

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

        @Volatile private var instance: AppDatabase? = null
        fun get(context: Context): AppDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(context.applicationContext, AppDatabase::class.java, "insight.db")
                .addMigrations(MIGRATION_1_2)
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
