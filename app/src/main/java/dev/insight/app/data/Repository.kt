package dev.insight.app.data

import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import dev.insight.app.ai.Analysis
import dev.insight.app.ai.Embedder
import dev.insight.app.ai.Heuristics
import dev.insight.app.ai.LlmEngine
import dev.insight.app.ai.Prompts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import java.io.File

data class SearchHit(val clip: ClipWithBook, val score: Float, val semantic: Float, val keyword: Boolean)

data class Cluster(val label: String, val clipIds: List<Long>)

/**
 * The brain: persists highlights, runs the on-device LLM for organisation, and does hybrid
 * (semantic + keyword) retrieval. Everything here is offline.
 */
class Repository(
    private val context: Context,
    private val db: AppDatabase,
    private val embedder: Embedder,
    private val llm: LlmEngine,
) {
    val clipsWithBooks: Flow<List<ClipWithBook>> = db.clips().observeAllWithBook()
    val books: Flow<List<BookEntity>> = db.books().observeAll()

    // ---------- analysis ----------

    /**
     * Analyse a highlighted passage. Uses the LLM if loaded, otherwise heuristics; either way
     * we cross-check against existing books via embeddings so repeat captures land in the same book.
     */
    suspend fun analyze(passage: String, pageContext: String): Analysis {
        val known = db.books().all()
        var a: Analysis? = null
        if (llm.isReady) {
            try {
                val raw = llm.generate(Prompts.analyze(passage, pageContext, known.map { it.title + (if (it.author.isNotBlank()) " — ${it.author}" else "") }))
                a = Prompts.parseAnalysis(raw)
                if (a == null) Log.w(TAG, "LLM returned unparsable output: $raw")
            } catch (t: Throwable) {
                Log.e(TAG, "LLM analyze failed", t)
            }
        }
        val base = a ?: Heuristics.analyze(passage, pageContext)
        // Snap to an existing book if the LLM's title fuzzy-matches one.
        val snapped = known.firstOrNull { it.title.isNotBlank() && base.title.isNotBlank() && titleMatches(it.title, base.title) }
        if (snapped != null) return base.copy(title = snapped.title, author = snapped.author.ifBlank { base.author })
        // Otherwise, if the passage embedding is very close to an existing book's clips, suggest it.
        if (base.title.isBlank() || base.confidence < 0.5) {
            val v = embedder.embed(passage)
            val best = bookByEmbedding(v)
            if (best != null && best.second >= SIM_SAME_BOOK) {
                return base.copy(title = best.first.title, author = best.first.author, confidence = maxOf(base.confidence, best.second.toDouble()))
            }
        }
        return base
    }

    private suspend fun bookByEmbedding(v: FloatArray): Pair<BookEntity, Float>? {
        val clips = db.clips().all().filter { it.bookId != null && it.embedding != null }
        if (clips.isEmpty()) return null
        val byBook = clips.groupBy { it.bookId!! }
        var best: Pair<Long, Float>? = null
        for ((bookId, cs) in byBook) {
            val centroid = Vectors.mean(cs.map { Vectors.fromBytes(it.embedding!!) })
            val s = Vectors.cosine(centroid, v)
            if (best == null || s > best.second) best = bookId to s
        }
        val b = best ?: return null
        return db.books().byId(b.first)?.let { it to b.second }
    }

    private fun titleMatches(a: String, b: String): Boolean {
        val na = norm(a); val nb = norm(b)
        return na == nb || na.contains(nb) || nb.contains(na)
    }
    private fun norm(s: String) = s.lowercase().replace(Regex("^(the|a|an) "), "").replace(Regex("[^a-z0-9]"), "")

    // ---------- persistence ----------

    suspend fun save(
        text: String, pageContext: String, bitmap: Bitmap?, analysis: Analysis,
        title: String, author: String, tags: List<String>, kind: String, note: String,
    ): Long = withContext(Dispatchers.IO) {
        val bookId = if (title.isBlank()) null else findOrCreateBook(title.trim(), author.trim())
        val imagePath = bitmap?.let { saveImage(it) }
        val emb = embedder.embed(text)
        val id = db.clips().insert(
            ClipEntity(
                bookId = bookId, text = text, pageContext = pageContext,
                summary = analysis.summary, chapter = analysis.chapter,
                kind = kind, note = note,
                tags = Heuristics.cleanTags(tags).joinToString(","),
                embedding = Vectors.toBytes(emb), imagePath = imagePath,
            )
        )
        id
    }

    suspend fun update(clip: ClipEntity, title: String, author: String) = withContext(Dispatchers.IO) {
        val bookId = if (title.isBlank()) null else findOrCreateBook(title.trim(), author.trim())
        db.clips().update(clip.copy(bookId = bookId))
        db.books().deleteOrphans()
    }

    suspend fun delete(clip: ClipEntity) = withContext(Dispatchers.IO) {
        db.clips().delete(clip)
        clip.imagePath?.let { File(it).delete() }
        db.books().deleteOrphans()
    }

    suspend fun clip(id: Long) = db.clips().byId(id)
    suspend fun book(id: Long) = db.books().byId(id)

    private suspend fun findOrCreateBook(title: String, author: String): Long {
        val existing = db.books().all().firstOrNull { titleMatches(it.title, title) }
        if (existing != null) {
            if (existing.author.isBlank() && author.isNotBlank()) db.books().update(existing.copy(author = author))
            return existing.id
        }
        return db.books().insert(BookEntity(title = title, author = author))
    }

    private fun saveImage(bmp: Bitmap): String {
        val dir = File(context.filesDir, "pages").apply { mkdirs() }
        val f = File(dir, "page_${System.currentTimeMillis()}.jpg")
        f.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 82, it) }
        return f.absolutePath
    }

    // ---------- retrieval ----------

    /**
     * Hybrid search: cosine similarity over embeddings blended with FTS keyword hits and tag
     * matches. Semantic recall ("stoic advice on anger") + keyword precision ("Marcus").
     */
    suspend fun search(query: String, all: List<ClipWithBook>): List<SearchHit> = withContext(Dispatchers.Default) {
        val q = query.trim()
        if (q.isEmpty()) return@withContext emptyList()
        val qv = embedder.embed(q)
        val ftsIds = try { db.clips().ftsIds(ftsQuery(q)).toSet() } catch (_: Throwable) { emptySet() }
        val ql = q.lowercase()
        all.mapNotNull { cwb ->
            val c = cwb.clip
            val sem = c.embedding?.let { Vectors.cosine(qv, Vectors.fromBytes(it)) } ?: 0f
            val kw = c.id in ftsIds
            val tag = c.tagList.any { it.contains(ql) || ql.contains(it) }
            val book = (cwb.bookTitle?.lowercase()?.contains(ql) == true) || (cwb.bookAuthor?.lowercase()?.contains(ql) == true)
            val rel = relevance(sem)
            val score = rel + (if (kw) 0.5f else 0f) + (if (tag) 0.4f else 0f) + (if (book) 0.6f else 0f)
            if (score < 0.3f) null else SearchHit(cwb, score, rel, kw)
        }.sortedByDescending { it.score }.take(50)
    }

    private fun ftsQuery(q: String): String =
        q.split(Regex("\\s+")).filter { it.isNotBlank() }
            .joinToString(" ") { it.replace("\"", "") + "*" }

    /** Nearest neighbours of a clip (for "related" and dedupe). */
    suspend fun related(clipId: Long, all: List<ClipWithBook>, k: Int = 5): List<Pair<ClipWithBook, Float>> = withContext(Dispatchers.Default) {
        val me = all.firstOrNull { it.clip.id == clipId }?.clip?.embedding ?: return@withContext emptyList()
        val mv = Vectors.fromBytes(me)
        all.filter { it.clip.id != clipId && it.clip.embedding != null }
            .map { it to Vectors.cosine(mv, Vectors.fromBytes(it.clip.embedding!!)) }
            .filter { it.second > SIM_RELATED }
            .sortedByDescending { it.second }.take(k)
            .map { it.first to relevance(it.second) }
    }

    /** Self-organising themes: cluster all clip embeddings, label each cluster by dominant tags. */
    suspend fun clusters(all: List<ClipWithBook>): List<Cluster> = withContext(Dispatchers.Default) {
        val items = all.filter { it.clip.embedding != null }.map { it.clip.id to Vectors.fromBytes(it.clip.embedding!!) }
        if (items.size < 2) return@withContext emptyList()
        val byId = all.associateBy { it.clip.id }
        Vectors.cluster(items, threshold = SIM_CLUSTER).filter { it.size >= 2 }.map { ids ->
            val tagCounts = HashMap<String, Int>()
            ids.forEach { id -> byId[id]?.clip?.tagList?.forEach { t -> tagCounts[t] = (tagCounts[t] ?: 0) + 1 } }
            val label = tagCounts.entries.sortedByDescending { it.value }.take(3).joinToString(" · ") { it.key }
                .ifBlank { byId[ids.first()]?.clip?.summary?.take(40) ?: "Theme" }
            Cluster(label, ids)
        }
    }

    /** RAG over the library: retrieve top passages by embedding, let the LLM answer with citations. */
    suspend fun ask(question: String, all: List<ClipWithBook>): Pair<String, List<ClipWithBook>> {
        val hits = search(question, all).take(6)
        if (hits.isEmpty()) return "No saved highlights are relevant to that yet." to emptyList()
        if (!llm.isReady) {
            return "Install an on-device model in Settings to get AI answers. Here are the most relevant highlights:" to hits.map { it.clip }
        }
        val ctx = hits.map { h ->
            val meta = listOfNotNull(h.clip.bookTitle, h.clip.bookAuthor?.takeIf { it.isNotBlank() }).joinToString(", ").ifBlank { "unknown book" }
            meta to h.clip.clip.text.take(600)
        }
        val answer = try { llm.generate(Prompts.ask(question, ctx), temperature = 0.3f).trim() } catch (t: Throwable) { "AI error: ${t.message}" }
        return answer to hits.map { it.clip }
    }

    companion object {
        private const val TAG = "Repository"

        // Universal Sentence Encoder cosine similarities are compressed into a narrow band:
        // unrelated text ≈ 0.55–0.70, related ≈ 0.80+, near-duplicates ≈ 0.95+. These are tuned to that.
        const val SIM_FLOOR = 0.62f
        const val SIM_RELATED = 0.78f
        const val SIM_CLUSTER = 0.78f
        const val SIM_SAME_BOOK = 0.85f

        /** Map a raw USE cosine onto a human 0..1 relevance where the floor is "unrelated". */
        fun relevance(cos: Float): Float = ((cos - SIM_FLOOR) / (1f - SIM_FLOOR)).coerceIn(0f, 1f)
    }
}
