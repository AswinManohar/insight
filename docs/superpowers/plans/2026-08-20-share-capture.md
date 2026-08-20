# Share Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save text shared from any app (X, Substack, browsers) into Insight via a quick-save bottom sheet, generalising Book → Source and dropping stored page JPEGs.

**Architecture:** A translucent `ShareActivity` receives `ACTION_SEND` / `ACTION_PROCESS_TEXT`, parses provenance with a pure `ShareParser` (URL → sender package → nothing), and shows `QuickSaveSheet`. Room migrates v1→v2: `books`→`sources` (+`kind`,`url`), `clips.bookId`→`sourceId` (+`url`, −`imagePath`), new `source_hints`. Embeddings/FTS/search/themes/RAG unchanged.

**Tech Stack:** Kotlin, Jetpack Compose (Material3), Room (manual `Migration`), existing USE embedder + optional MediaPipe LLM. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-08-20-share-capture-design.md`

## Global Constraints

- Fully offline: no network calls anywhere in this feature (INTERNET perm stays, used only for model downloads).
- No new permissions in `AndroidManifest.xml`.
- minSdk 26, targetSdk 35, JVM 17. Build: `./gradlew :app:assembleDebug`; unit tests: `./gradlew :app:testDebugUnitTest`.
- Source kinds are exactly: `book | article | tweet | web | app` (lowercase strings).
- Clip kinds unchanged: `quote | insight | idea`.
- Commit after every task, author AswinManohar <aswinbio@gmail.com>, no Claude co-author trailer.
- The v1→v2 migration MUST preserve existing data — `fallbackToDestructiveMigration()` must be removed.

---

### Task 1: ShareParser (pure parsing of share payloads)

**Files:**
- Create: `app/src/main/java/dev/insight/app/share/ShareParser.kt`
- Test: `app/src/test/java/dev/insight/app/ShareParserTest.kt`

**Interfaces:**
- Produces: `data class SharedCapture(val text: String, val url: String?, val sourceKind: String, val sourceTitle: String, val sourceAuthor: String)` and `object ShareParser { fun parse(rawText: String?, subject: String?, senderLabel: String?): SharedCapture }`. `sourceKind` ∈ `article|tweet|web|app`. Later tasks (5, 6) consume both.

- [ ] **Step 1: Write the failing tests**

```kotlin
package dev.insight.app

import dev.insight.app.share.ShareParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShareParserTest {
    @Test fun `tweet share with url`() {
        val c = ShareParser.parse(
            "The best writing is rewriting. https://x.com/paulg/status/1234567890", null, "X")
        assertEquals("The best writing is rewriting.", c.text)
        assertEquals("https://x.com/paulg/status/1234567890", c.url)
        assertEquals("tweet", c.sourceKind)
        assertEquals("X", c.sourceTitle)
        assertEquals("@paulg", c.sourceAuthor)
    }

    @Test fun `twitter_com also recognised`() {
        val c = ShareParser.parse("hi https://twitter.com/naval/status/99", null, null)
        assertEquals("tweet", c.sourceKind); assertEquals("@naval", c.sourceAuthor)
    }

    @Test fun `substack share with subject`() {
        val c = ShareParser.parse(
            "Sleep is weird. https://astralcodexten.substack.com/p/why-we-sleep-badly",
            "Why We Sleep Badly", null)
        assertEquals("article", c.sourceKind)
        assertEquals("Why We Sleep Badly", c.sourceTitle)
        assertEquals("astralcodexten", c.sourceAuthor)
        assertEquals("Sleep is weird.", c.text)
    }

    @Test fun `substack without subject uses deslugged path`() {
        val c = ShareParser.parse("x https://foo.substack.com/p/why-we-sleep-badly", null, null)
        assertEquals("Why we sleep badly", c.sourceTitle)
    }

    @Test fun `generic url uses domain`() {
        val c = ShareParser.parse("quote here https://www.example.com/a/b?utm=1", null, "Chrome")
        assertEquals("web", c.sourceKind)
        assertEquals("example.com", c.sourceTitle)
        assertEquals("quote here", c.text)
    }

    @Test fun `no url falls back to sender app`() {
        val c = ShareParser.parse("selected words only", null, "X")
        assertEquals("app", c.sourceKind); assertEquals("X", c.sourceTitle)
        assertNull(c.url); assertEquals("", c.sourceAuthor)
    }

    @Test fun `no url no sender is Clipping`() {
        val c = ShareParser.parse("pasted", null, null)
        assertEquals("app", c.sourceKind); assertEquals("Clipping", c.sourceTitle)
    }

    @Test fun `kindle read-more tail stripped`() {
        val c = ShareParser.parse(
            "\"A great line.\"\n\nRead more at location 1234 https://a.co/xyz", null, "Kindle")
        assertEquals("\"A great line.\"", c.text)
    }

    @Test fun `null text yields empty text`() {
        val c = ShareParser.parse(null, "Title", "Chrome")
        assertEquals("", c.text)
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `./gradlew :app:testDebugUnitTest --tests "dev.insight.app.ShareParserTest"`
Expected: FAIL — unresolved reference `ShareParser`.

- [ ] **Step 3: Implement ShareParser**

```kotlin
package dev.insight.app.share

data class SharedCapture(
    val text: String,
    val url: String?,
    val sourceKind: String,   // article | tweet | web | app
    val sourceTitle: String,
    val sourceAuthor: String,
)

object ShareParser {
    private val URL = Regex("""https?://\S+""")
    private val TWEET = Regex("""https?://(?:www\.)?(?:x|twitter)\.com/([A-Za-z0-9_]+)/status/\d+\S*""")
    private val SUBSTACK = Regex("""https?://([a-z0-9-]+)\.substack\.com/p/([a-z0-9-]+)\S*""", RegexOption.IGNORE_CASE)
    private val TAIL = Regex("""(?is)\n+\s*read more( at.*)?$""")

    fun parse(rawText: String?, subject: String?, senderLabel: String?): SharedCapture {
        var text = (rawText ?: "").trim()
        val url = URL.find(text)?.value?.trimEnd('.', ',', ')')
        if (url != null) text = text.replace(URL, "").trim()
        text = text.replace(TAIL, "").trim()

        if (url != null) {
            TWEET.matchEntire(url)?.let { m ->
                return SharedCapture(text, url, "tweet", "X", "@${m.groupValues[1]}")
            }
            SUBSTACK.matchEntire(url)?.let { m ->
                val title = subject?.takeIf { it.isNotBlank() }
                    ?: m.groupValues[2].replace('-', ' ').replaceFirstChar { it.uppercase() }
                return SharedCapture(text, url, "article", title, m.groupValues[1])
            }
            val domain = url.substringAfter("://").substringBefore('/').removePrefix("www.")
            val title = subject?.takeIf { it.isNotBlank() } ?: domain
            return SharedCapture(text, url, "web", title, "")
        }
        val title = senderLabel?.takeIf { it.isNotBlank() } ?: "Clipping"
        return SharedCapture(text, null, "app", title, "")
    }
}
```

Note: `matchEntire` may fail on trailing query params captured by `\S*` — it won't, since `\S*` swallows them; keep the tests as the contract.

- [ ] **Step 4: Run tests to verify they pass**

Run: `./gradlew :app:testDebugUnitTest --tests "dev.insight.app.ShareParserTest"`
Expected: PASS (9 tests). Iterate on regexes until green.

- [ ] **Step 5: Commit**

```bash
git add app/src/main/java/dev/insight/app/share/ShareParser.kt app/src/test/java/dev/insight/app/ShareParserTest.kt
git commit -m "feat: ShareParser — provenance from shared text/subject/sender"
```

---

### Task 2: Data model migration — Book → Source, drop imagePath

**Files:**
- Modify: `app/src/main/java/dev/insight/app/data/Entities.kt` (rewrite)
- Modify: `app/src/main/java/dev/insight/app/data/AppDatabase.kt`
- Modify: `app/src/main/java/dev/insight/app/data/Daos.kt`

**Interfaces:**
- Produces: `SourceEntity(id, kind, title, author, url, createdAt)`; `ClipEntity` with `sourceId: Long?`, `url: String?`, NO `imagePath`; `ClipWithSource(clip, sourceKind, sourceTitle, sourceAuthor, sourceUrl)`; `SourceHintEntity(origin, sourceId)`; DAOs `SourceDao` (insert/update/observeAll/all/byId/deleteOrphans), `ClipDao` (as before but `bySource`, `observeAllWithSource`, plus `byExactText(text: String): ClipEntity?`), `SourceHintDao` (`upsert(SourceHintEntity)`, `byOrigin(origin: String): SourceHintEntity?`); `AppDatabase.MIGRATION_1_2`.
- Consumes: nothing from Task 1 (independent).

- [ ] **Step 1: Rewrite Entities.kt**

```kotlin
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
```

- [ ] **Step 2: Rewrite Daos.kt**

```kotlin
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
```

(The unused `IdEmbedding`/`embeddings()` from v1 are dropped.)

- [ ] **Step 3: Rewrite AppDatabase.kt with a real migration**

```kotlin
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

                db.execSQL("DROP TABLE IF EXISTS clips_fts")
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
                    // Page JPEGs are no longer stored — delete leftovers from v1.
                    File(context.filesDir, "pages").deleteRecursively()
                }
        }
    }
}
```

CRITICAL: the `fallbackToDestructiveMigration()` call is removed. If Room throws a schema-mismatch `IllegalStateException` at runtime, the migration SQL does not match the entity schema — fix the SQL, do not re-add the fallback. (Tip: temporarily set `exportSchema = true` and read the generated schema JSON under `app/schemas/` to get exact column affinities/notNull.)

- [ ] **Step 4: Compile (expect downstream breakage)**

Run: `./gradlew :app:compileDebugKotlin`
Expected: FAIL in `Repository.kt` and UI files — that's Task 3/6/7's job. Verify the errors are only about `books()`/`bookId`/`imagePath`/`ClipWithBook`, not inside `data/` itself. Do NOT commit yet — Task 3 lands in the same commit to keep the tree green.

---

### Task 3: Repository on Sources (+ duplicates, hints, no images)

**Files:**
- Modify: `app/src/main/java/dev/insight/app/data/Repository.kt`
- Modify: `app/src/main/java/dev/insight/app/ai/Prompts.kt` and `app/src/main/java/dev/insight/app/ai/LlmEngine.kt` — no signature changes needed here; only `Repository` call-sites change.
- Test: `app/src/test/java/dev/insight/app/ShareParserTest.kt` unaffected.

**Interfaces:**
- Consumes: Task 2's entities/DAOs; Task 1's `SharedCapture`.
- Produces (used by Tasks 5–7):
  - `val clipsWithSources: Flow<List<ClipWithSource>>`, `val sources: Flow<List<SourceEntity>>`
  - `suspend fun save(text, pageContext, analysis, title, author, tags, kind, note): Long` (bitmap param REMOVED; book path)
  - `suspend fun saveShared(text: String, url: String?, analysis: Analysis, kind: String, tags: List<String>, note: String, sourceKind: String, sourceTitle: String, sourceAuthor: String, origin: String?): SaveResult` (passing a non-null `origin` also records the source hint)
  - `sealed class SaveResult { data class Saved(val clipId: Long) : SaveResult(); data class Duplicate(val existingClipId: Long) : SaveResult() }`
  - `suspend fun sourceHint(origin: String): SourceEntity?`

- [ ] **Step 1: Apply the mechanical rename inside Repository.kt**

Exact mapping (applies to `Repository.kt` only in this task):
`db.books()` → `db.sources()` · `BookEntity` → `SourceEntity` · `ClipWithBook` → `ClipWithSource` · `clipsWithBooks` → `clipsWithSources` · `books` (val) → `sources` · `observeAllWithBook` → `observeAllWithSource` · `bookId` → `sourceId` · `bookByEmbedding` → `sourceByEmbedding` · `findOrCreateBook(title, author)` → `findOrCreateSource(kind = "book", title, author, url = null)` · `bookTitle`/`bookAuthor` → `sourceTitle`/`sourceAuthor` · `SearchHit` field `book` logic reads `sourceTitle`/`sourceAuthor`.

- [ ] **Step 2: Restrict book-snapping to kind=book and generalise find-or-create**

```kotlin
private suspend fun sourceByEmbedding(v: FloatArray): Pair<SourceEntity, Float>? {
    val bookIds = db.sources().all().filter { it.kind == "book" }.map { it.id }.toSet()
    val clips = db.clips().all().filter { it.sourceId in bookIds && it.embedding != null }
    if (clips.isEmpty()) return null
    val bySource = clips.groupBy { it.sourceId!! }
    var best: Pair<Long, Float>? = null
    for ((sourceId, cs) in bySource) {
        val centroid = Vectors.mean(cs.map { Vectors.fromBytes(it.embedding!!) })
        val s = Vectors.cosine(centroid, v)
        if (best == null || s > best.second) best = sourceId to s
    }
    val b = best ?: return null
    return db.sources().byId(b.first)?.let { it to b.second }
}

private suspend fun findOrCreateSource(kind: String, title: String, author: String, url: String?): Long {
    val existing = db.sources().all().firstOrNull {
        it.kind == kind && (titleMatches(it.title, title) ||
            (kind != "book" && author.isNotBlank() && it.author.equals(author, ignoreCase = true)))
    }
    if (existing != null) {
        if (existing.author.isBlank() && author.isNotBlank()) db.sources().update(existing.copy(author = author))
        return existing.id
    }
    return db.sources().insert(SourceEntity(kind = kind, title = title, author = author, url = url))
}
```

Also: in `analyze(...)`, the `known` list becomes `db.sources().all().filter { it.kind == "book" }` (only book titles go to the LLM prompt).

- [ ] **Step 3: Remove image persistence**

Delete `saveImage`, the `imagePath = ...` line, the `bitmap` parameter of `save`, the `import android.graphics.Bitmap`/`java.io.File` if now unused, and the `clip.imagePath?.let { File(it).delete() }` line in `delete`. `delete` now also calls `db.sources().deleteOrphans()` as before.

- [ ] **Step 4: Add shared-save, duplicates, hints**

```kotlin
sealed class SaveResult {
    data class Saved(val clipId: Long) : SaveResult()
    data class Duplicate(val existingClipId: Long) : SaveResult()
}

suspend fun saveShared(
    text: String, url: String?, analysis: Analysis,
    kind: String, tags: List<String>, note: String,
    sourceKind: String, sourceTitle: String, sourceAuthor: String,
    origin: String?,
): SaveResult = withContext(Dispatchers.IO) {
    val trimmed = text.trim()
    db.clips().byExactText(trimmed)?.let { return@withContext SaveResult.Duplicate(it.id) }
    val sourceId = if (sourceTitle.isBlank()) null
        else findOrCreateSource(sourceKind, sourceTitle.trim(), sourceAuthor.trim(), null)
    if (origin != null && sourceId != null) db.sourceHints().upsert(SourceHintEntity(origin, sourceId))
    val emb = embedder.embed(trimmed)
    val id = db.clips().insert(
        ClipEntity(
            sourceId = sourceId, text = trimmed, pageContext = "",
            summary = analysis.summary, chapter = "",
            kind = kind, note = note,
            tags = Heuristics.cleanTags(tags).joinToString(","),
            embedding = Vectors.toBytes(emb), url = url,
        )
    )
    SaveResult.Saved(id)
}

suspend fun sourceHint(origin: String): SourceEntity? =
    db.sourceHints().byOrigin(origin)?.let { db.sources().byId(it.sourceId) }
```

(`rememberHint` is folded into `saveShared` via `origin` — no separate public method needed. Update the Interfaces note accordingly: consumers pass `origin`.)

- [ ] **Step 5: Add source-aware analysis for shared text**

```kotlin
/** Analysis for shared (non-book) text: tags + summary only, no book guessing. */
suspend fun analyzeShared(passage: String, sourceHintText: String): Analysis {
    if (llm.isReady) {
        try {
            val raw = llm.generate(Prompts.analyzeShared(passage, sourceHintText))
            Prompts.parseAnalysis(raw)?.let { return it.copy(title = "", author = "") }
        } catch (t: Throwable) { Log.e(TAG, "LLM analyzeShared failed", t) }
    }
    return Analysis(summary = Heuristics.summary(passage), tags = Heuristics.keywordTags(passage), kind = "quote")
}
```

And in `Prompts.kt` add (mirroring the existing `analyze` JSON contract so `parseAnalysis` works unchanged):

```kotlin
fun analyzeShared(passage: String, sourceHint: String): String = """
You organise a reader's saved highlights. The passage below was shared from: $sourceHint.
Return ONLY strict JSON: {"summary": "...", "tags": ["...","..."], "kind": "quote|insight|idea"}
Rules: summary <= 20 words; 2-5 lowercase single-word tags; kind is "quote" for verbatim prose,
"insight" for an explanatory point, "idea" for something actionable.
PASSAGE:
${passage.take(1500)}
""".trimIndent()
```

(Check `parseAnalysis` tolerates missing `title`/`author`/`chapter` keys — `str(k)` returns "" for absent keys, so it does.)

- [ ] **Step 6: Compile**

Run: `./gradlew :app:compileDebugKotlin`
Expected: remaining errors only in `ui/` files (fixed in Tasks 6–7). If `ui/` errors block compilation of tests, proceed — Task 7 lands before the test run. To keep a compiling tree per commit, Tasks 2+3+7 (mechanical UI rename) may be committed together; the plan orders 7's rename NOW as step 7 below.

- [ ] **Step 7: Mechanical UI rename (make the tree compile)**

In `ui/library/LibraryScreen.kt`, `ui/library/ClipDetailScreen.kt`, `ui/highlight/HighlightScreen.kt`, `ui/highlight/SaveSheet.kt`: apply `clipsWithBooks`→`clipsWithSources`, `ClipWithBook`→`ClipWithSource`, `bookTitle`→`sourceTitle`, `bookAuthor`→`sourceAuthor`, `repo.books`→`repo.sources`, `BookEntity`→`SourceEntity`, `bookId`→`sourceId`. In `SaveSheet.kt` remove the `bitmap` parameter and pass-through (`HighlightScreen` call-site too); `repo.save(text, pageContext, a, title, author, tags.toList(), kind, note)`. In `ClipDetailScreen.kt` delete the `c.clip.imagePath?.let { ... AsyncImage ... }` block and now-unused `coil` import, `java.io.File` import.

Run: `./gradlew :app:compileDebugKotlin` → BUILD SUCCESSFUL.
Run: `./gradlew :app:testDebugUnitTest` → all existing tests + ShareParserTest pass.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat: Book→Source data model, v1→2 migration, drop page JPEGs, shared-save with duplicates and source hints"
```

---

### Task 4: Backup rules (durability)

**Files:**
- Create: `app/src/main/res/xml/backup_rules.xml`
- Modify: `app/src/main/AndroidManifest.xml`

**Interfaces:** none (config only).

- [ ] **Step 1: Write backup_rules.xml**

```xml
<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
    <include domain="database" path="insight.db" />
    <include domain="database" path="insight.db-wal" />
    <include domain="database" path="insight.db-shm" />
    <!-- Exclude everything else: model files are huge and re-downloadable. -->
    <exclude domain="file" path="." />
    <exclude domain="external" path="." />
</full-backup-content>
```

And `app/src/main/res/xml/data_extraction_rules.xml` (API 31+ uses this):

```xml
<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <include domain="database" path="insight.db" />
        <include domain="database" path="insight.db-wal" />
        <include domain="database" path="insight.db-shm" />
        <exclude domain="file" path="." />
    </cloud-backup>
    <device-transfer>
        <include domain="database" path="insight.db" />
        <include domain="database" path="insight.db-wal" />
        <include domain="database" path="insight.db-shm" />
        <exclude domain="file" path="." />
    </device-transfer>
</data-extraction-rules>
```

- [ ] **Step 2: Reference from the manifest** — on the `<application>` element add:

```xml
android:fullBackupContent="@xml/backup_rules"
android:dataExtractionRules="@xml/data_extraction_rules"
```

- [ ] **Step 3: Build**

Run: `./gradlew :app:assembleDebug` → BUILD SUCCESSFUL.

- [ ] **Step 4: Commit**

```bash
git add app/src/main/res/xml/ app/src/main/AndroidManifest.xml
git commit -m "feat: Auto Backup rules — database only, survives uninstall/reinstall"
```

---

### Task 5: ShareActivity + manifest entry points

**Files:**
- Create: `app/src/main/java/dev/insight/app/share/ShareActivity.kt`
- Modify: `app/src/main/AndroidManifest.xml`
- Modify: `app/src/main/res/values/themes.xml`

**Interfaces:**
- Consumes: `ShareParser.parse`, `Repository.sourceHint`, `QuickSaveSheet` (Task 6 — create a stub signature now: `@Composable fun QuickSaveSheet(capture: SharedCapture, hint: SourceEntity?, origin: String?, onDone: () -> Unit)`).
- Produces: launchable share/process-text targets.

- [ ] **Step 1: Add translucent theme** to `themes.xml`:

```xml
<style name="Theme.Insight.Share" parent="android:Theme.Material.Light.NoActionBar">
    <item name="android:windowIsTranslucent">true</item>
    <item name="android:windowBackground">@android:color/transparent</item>
    <item name="android:statusBarColor">@android:color/transparent</item>
    <item name="android:windowLightStatusBar">true</item>
</style>
```

- [ ] **Step 2: Manifest — add inside `<application>`:**

```xml
<activity
    android:name=".share.ShareActivity"
    android:exported="true"
    android:excludeFromRecents="true"
    android:theme="@style/Theme.Insight.Share">
    <intent-filter>
        <action android:name="android.intent.action.SEND" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="text/plain" />
    </intent-filter>
    <intent-filter>
        <action android:name="android.intent.action.PROCESS_TEXT" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="text/plain" />
    </intent-filter>
</activity>
```

- [ ] **Step 3: Implement ShareActivity**

```kotlin
package dev.insight.app.share

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.insight.app.InsightApp
import dev.insight.app.data.SourceEntity
import dev.insight.app.ui.theme.InsightTheme
import kotlinx.coroutines.launch

class ShareActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = InsightApp.from(this)

        val rawText = when (intent.action) {
            Intent.ACTION_PROCESS_TEXT -> intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
            else -> intent.getStringExtra(Intent.EXTRA_TEXT)
        }
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE)
        val senderPackage = if (intent.action == Intent.ACTION_PROCESS_TEXT) callingPackage else referrer?.host
        val senderLabel = senderPackage?.let { pkg ->
            try { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() }
            catch (_: PackageManager.NameNotFoundException) { null }
        }
        val capture = ShareParser.parse(rawText, subject, senderLabel)
        // origin for source-hint memory: url domain if we have one, else sender package
        val origin = capture.url?.substringAfter("://")?.substringBefore('/')?.removePrefix("www.") ?: senderPackage

        setContent {
            var hint by mutableStateOf<SourceEntity?>(null)
            InsightTheme {
                androidx.compose.runtime.LaunchedEffect(Unit) {
                    hint = origin?.let { app.repo.sourceHint(it) }
                }
                QuickSaveSheet(capture = capture, hint = hint, origin = origin, onDone = {
                    setResult(Activity.RESULT_OK); finish()
                })
            }
        }
    }
}
```

(`referrer?.host` returns the sender package for `android-app://com.twitter.android` style referrers on API 22+. For pasted/launched-with-nothing cases `rawText` may be null — `ShareParser` handles it; the sheet opens with empty text.)

- [ ] **Step 4: Build** — needs Task 6's `QuickSaveSheet` to exist; Tasks 5 and 6 are committed together after 6's build passes. (If executing strictly task-by-task, create a temporary minimal `QuickSaveSheet` that just shows the text and a Save button using `saveShared`, then flesh out in Task 6.)

---

### Task 6: QuickSaveSheet

**Files:**
- Create: `app/src/main/java/dev/insight/app/ui/share/QuickSaveSheet.kt`

**Interfaces:**
- Consumes: `SharedCapture`, `SourceEntity`, `Repository.analyzeShared`, `Repository.saveShared`, `SaveResult`, `KINDS` from `ui/highlight/SaveSheet.kt`.
- Produces: `@Composable fun QuickSaveSheet(capture: SharedCapture, hint: SourceEntity?, origin: String?, onDone: () -> Unit)`.

- [ ] **Step 1: Implement**

Structure (Material3 `ModalBottomSheet`, mirrors `SaveSheet.kt` style — reuse its imports/patterns):

```kotlin
package dev.insight.app.ui.share

// imports mirror SaveSheet.kt, plus:
import android.widget.Toast
import dev.insight.app.data.SaveResult
import dev.insight.app.data.SourceEntity
import dev.insight.app.share.SharedCapture
import dev.insight.app.data.SaveResult
import dev.insight.app.ui.highlight.KINDS

private val KIND_ICONS = mapOf("book" to "📖", "article" to "📄", "tweet" to "🐦", "web" to "🌐", "app" to "📱")

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun QuickSaveSheet(capture: SharedCapture, hint: SourceEntity?, origin: String?, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val app = InsightApp.from(ctx)
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var text by remember { mutableStateOf(capture.text) }
    var expanded by remember { mutableStateOf(capture.text.length <= 1000) }
    var sourceKind by remember { mutableStateOf(hint?.kind ?: capture.sourceKind) }
    var sourceTitle by remember { mutableStateOf(hint?.title ?: capture.sourceTitle) }
    var sourceAuthor by remember { mutableStateOf(hint?.author ?: capture.sourceAuthor) }
    var editingSource by remember { mutableStateOf(false) }
    var pastedLink by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("quote") }
    var note by remember { mutableStateOf("") }
    val tags = remember { mutableStateListOf<String>() }
    var newTag by remember { mutableStateOf("") }
    var analysis by remember { mutableStateOf<Analysis?>(null) }
    var saving by remember { mutableStateOf(false) }
    var duplicateOf by remember { mutableStateOf<Long?>(null) }

    // hint arrives async — apply once when it lands, unless the user already edited
    LaunchedEffect(hint) { hint?.let { if (!editingSource) { sourceKind = it.kind; sourceTitle = it.title; sourceAuthor = it.author } } }

    LaunchedEffect(capture.text) {
        if (capture.text.isBlank()) return@LaunchedEffect
        val a = runCatching {
            app.repo.analyzeShared(capture.text, "$sourceTitle ${sourceAuthor}".trim())
        }.getOrElse { Analysis() }
        analysis = a
        if (tags.isEmpty()) tags.addAll(a.tags)
        if (a.kind in KINDS) kind = a.kind
    }

    ModalBottomSheet(onDismissRequest = onDone, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .imePadding().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 24.dp)) {

            // Text preview — editable; collapsed past 1000 chars
            OutlinedTextField(
                value = if (expanded) text else text.take(1000),
                onValueChange = { text = it },
                label = { Text(if (text.isBlank()) "Nothing to save — paste or type the passage" else "Highlight") },
                minLines = 2, maxLines = if (expanded) 12 else 6,
                modifier = Modifier.fillMaxWidth(),
            )
            if (!expanded) TextButton(onClick = { expanded = true }) { Text("Show more (${text.length} chars)") }

            // Source row
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(KIND_ICONS[sourceKind] ?: "📱", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.width(8.dp))
                Text(listOf(sourceTitle, sourceAuthor).filter { it.isNotBlank() }.joinToString(" · "),
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                TextButton(onClick = { editingSource = !editingSource }) { Text(if (editingSource) "Done" else "Edit") }
            }
            if (editingSource) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("book", "article", "tweet", "web", "app").forEach { k ->
                        FilterChip(selected = sourceKind == k, onClick = { sourceKind = k },
                            label = { Text(KIND_ICONS[k] + " " + k) })
                    }
                }
                OutlinedTextField(value = sourceTitle, onValueChange = { sourceTitle = it },
                    label = { Text("Source") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = sourceAuthor, onValueChange = { sourceAuthor = it },
                    label = { Text("Author / handle") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
            if (capture.url == null) {
                OutlinedTextField(value = pastedLink, onValueChange = { pastedLink = it },
                    label = { Text("Paste link (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }

            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KINDS.forEach { k -> FilterChip(selected = kind == k, onClick = { kind = k },
                    label = { Text(k.replaceFirstChar { it.uppercase() }) }) }
            }

            // Tags: same InputChip/AssistChip FlowRow as SaveSheet.kt (copy that block verbatim)
            // Note field: same OutlinedTextField as SaveSheet.kt

            duplicateOf?.let { existingId ->
                Text("Already saved.", color = MaterialTheme.colorScheme.error)
                TextButton(onClick = {
                    ctx.startActivity(android.content.Intent(ctx, dev.insight.app.MainActivity::class.java)
                        .putExtra("openClipId", existingId))
                    onDone()
                }) { Text("View existing clip") }
            }

            Button(enabled = !saving && text.isNotBlank(), modifier = Modifier.fillMaxWidth(), onClick = {
                saving = true
                scope.launch {
                    val result = app.repo.saveShared(
                        text = text, url = capture.url ?: pastedLink.trim().ifBlank { null },
                        analysis = analysis ?: Analysis(),
                        kind = kind, tags = tags.toList(), note = note,
                        sourceKind = sourceKind, sourceTitle = sourceTitle, sourceAuthor = sourceAuthor,
                        origin = if (editingSource || hint == null) origin else null,
                    )
                    when (result) {
                        is SaveResult.Saved -> {
                            Toast.makeText(ctx, "Saved to Insight", Toast.LENGTH_SHORT).show(); onDone()
                        }
                        is SaveResult.Duplicate -> { duplicateOf = result.existingClipId; saving = false }
                    }
                }
            }) { Text(if (saving) "Saving…" else "Save") }
        }
    }
}
```

Notes for the implementer:
- The tags/note blocks marked as comments must be copied concretely from `SaveSheet.kt` lines with `InputChip`/`AssistChip`/`BasicTextField` — identical code, same behavior.
- Save is enabled immediately; analysis only fills suggestions. Never block on the LLM.
- Hint save: only record a hint (pass `origin`) when the user actively corrected the source or no hint existed — the `origin =` expression above encodes that.
- `MainActivity` "openClipId" extra: Task 7 wires it.

- [ ] **Step 2: Build and unit tests**

Run: `./gradlew :app:assembleDebug && ./gradlew :app:testDebugUnitTest`
Expected: BUILD SUCCESSFUL, all tests pass.

- [ ] **Step 3: Commit (Tasks 5+6 together)**

```bash
git add -A
git commit -m "feat: ShareActivity + QuickSaveSheet — save highlights from any app"
```

---

### Task 7: Library polish — kind icons, filters, open original, deep link

**Files:**
- Modify: `app/src/main/java/dev/insight/app/ui/library/LibraryScreen.kt`
- Modify: `app/src/main/java/dev/insight/app/ui/library/ClipDetailScreen.kt`
- Modify: `app/src/main/java/dev/insight/app/MainActivity.kt`

**Interfaces:**
- Consumes: `ClipWithSource` (Task 2/3), `SourceEntity.kind`.

- [ ] **Step 1: LibraryScreen source filter + icons**

In the sources/books listing section of `LibraryScreen.kt`:
- Add filter state `var sourceFilter by remember { mutableStateOf("all") }` with a chip row `[All] [Books] [Web]` (`FilterChip`s; "Books" → `kind == "book"`, "Web" → `kind != "book"`).
- Filter the observed sources list accordingly before rendering.
- Prefix each source row's title with the kind icon map: `mapOf("book" to "📖", "article" to "📄", "tweet" to "🐦", "web" to "🌐", "app" to "📱")` (extract this map to `ui/share/QuickSaveSheet.kt`-level `val KIND_ICONS` marked `internal` and import it, so it exists once).

- [ ] **Step 2: ClipDetailScreen "Open original"**

Where the image block was removed, add (when `cwb.clip.url != null`):

```kotlin
cwb.clip.url?.let { url ->
    OutlinedButton(onClick = {
        runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))) }
    }) { Text("Open original ↗") }
}
```

Header shows `KIND_ICONS[sourceKind]` before the source title.

- [ ] **Step 3: MainActivity deep link for "View existing clip"**

In `MainActivity.onCreate`, read `intent.getLongExtra("openClipId", -1L)` and pass it into `AppNav(openClipId)`; in `AppNav`, `LaunchedEffect(openClipId) { if (openClipId > 0) nav.navigate(Routes.clip(openClipId)) }`.

- [ ] **Step 4: Build + tests**

Run: `./gradlew :app:assembleDebug && ./gradlew :app:testDebugUnitTest` → green.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: library source filters/icons, open-original link, duplicate deep link"
```

---

### Task 8: Manual verification on emulator

**Files:** none.

- [ ] **Step 1: Migration check.** Install the PREVIOUS commit's APK (pre-migration, from `git stash` / a checkout of `master@{before}` or a saved APK), create 2 book clips, then `adb install -r` the new APK. Open Library: both clips present under their book, detail screens open, search works. (This is the destructive-migration guard — do not skip.)
- [ ] **Step 2: Share from Chrome.** Select text on any article → Share → Insight. Sheet appears over Chrome; source shows domain; Save; toast; back in Chrome. Clip appears in Library with 🌐 and "Open original ↗" works.
- [ ] **Step 3: Toolbar action.** Select text in any app → overflow → Insight (PROCESS_TEXT). Source = sender app label.
- [ ] **Step 4: Duplicate.** Share the same text again → "Already saved" + View navigates to the existing clip.
- [ ] **Step 5: Source correction memory.** Edit a source on save; share again from the same app/site → corrected source pre-filled.
- [ ] **Step 6: Book flow regression.** Capture a page photo → highlight → save → clip detail (no image shown — expected).
- [ ] **Step 7: Record results.** Note any failures; fix with superpowers:systematic-debugging before closing out.

- [ ] **Step 8: Update README + memory**

Update README's table/layout section: share capture, Sources, no stored page images, Auto Backup. Commit:

```bash
git add README.md
git commit -m "docs: README — share capture, sources, backup"
```
