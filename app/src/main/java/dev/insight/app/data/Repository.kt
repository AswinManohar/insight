package dev.insight.app.data

import android.content.Context
import android.util.Log
import dev.insight.app.ai.Analysis
import dev.insight.app.ai.Embedder
import dev.insight.app.ai.Heuristics
import dev.insight.app.ai.LlmEngine
import dev.insight.app.ai.Prompts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext

internal fun norm(s: String) = s.lowercase().replace(Regex("^(the|a|an) "), "").replace(Regex("[^a-z0-9]"), "")

internal fun titleMatches(a: String, b: String): Boolean {
    val na = norm(a); val nb = norm(b)
    return na == nb || na.contains(nb) || nb.contains(na)
}

/**
 * Decides whether an existing source matches a candidate (kind, title, author) triple when
 * find-or-creating a source. For non-book kinds we key off (kind, author) case-insensitively
 * whenever an author is supplied — otherwise every tweet/article with a generic title (e.g. "X")
 * would collide. Only when the author is blank do we fall back to title matching. Book kind keeps
 * the original title-matching behaviour.
 */
internal fun matchesSource(existing: SourceEntity, kind: String, title: String, author: String): Boolean {
    if (kind == "book") return titleMatches(existing.title, title)
    return if (author.isNotBlank()) existing.author.equals(author, ignoreCase = true)
    else titleMatches(existing.title, title)
}

data class SearchHit(val clip: ClipWithSource, val score: Float, val semantic: Float, val keyword: Boolean)

data class Cluster(val label: String, val clipIds: List<Long>)

sealed class SaveResult {
    data class Saved(val clipId: Long) : SaveResult()
    data class Duplicate(val existingClipId: Long) : SaveResult()
}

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
    val clipsWithSources: Flow<List<ClipWithSource>> = db.clips().observeAllWithSource()
    val sources: Flow<List<SourceEntity>> = db.sources().observeAll()
    val folders: Flow<List<FolderWithCount>> = db.folders().observeAllWithCounts()
    val allTags: Flow<List<Pair<String, Int>>> = clipsWithSources.map { tagFrequencies(it.map { c -> c.clip.tags }) }.flowOn(Dispatchers.Default)

    // ---------- folders ----------

    suspend fun createFolder(name: String): Long? = withContext(Dispatchers.IO) {
        val normalized = normalizeFolderName(name) ?: return@withContext null
        db.folders().byNameNoCase(normalized)?.let { return@withContext it.id }
        db.folders().insert(FolderEntity(name = normalized))
    }

    suspend fun renameFolder(id: Long, name: String): Boolean = withContext(Dispatchers.IO) {
        val normalized = normalizeFolderName(name) ?: return@withContext false
        val existing = db.folders().byNameNoCase(normalized)
        if (existing != null && existing.id != id) return@withContext false
        db.folders().rename(id, normalized)
        true
    }

    suspend fun deleteFolder(id: Long) = withContext(Dispatchers.IO) {
        db.folders().delete(id)
    }

    suspend fun addToFolder(clipId: Long, folderId: Long) = withContext(Dispatchers.IO) {
        db.clipFolders().add(ClipFolderEntity(clipId = clipId, folderId = folderId))
    }

    suspend fun removeFromFolder(clipId: Long, folderId: Long) = withContext(Dispatchers.IO) {
        db.clipFolders().remove(clipId, folderId)
    }

    fun folderClipIds(folderId: Long): Flow<List<Long>> = db.clipFolders().observeClipIds(folderId)
    fun folderIdsForClip(clipId: Long): Flow<List<Long>> = db.clipFolders().observeFolderIdsForClip(clipId)

    // ---------- analysis ----------

    /**
     * Analyse a highlighted passage. Uses the LLM if loaded, otherwise heuristics; either way
     * we cross-check against existing books via embeddings so repeat captures land in the same book.
     */
    suspend fun analyze(passage: String, pageContext: String): Analysis {
        val known = db.sources().all().filter { it.kind == "book" }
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
            val best = sourceByEmbedding(v)
            if (best != null && best.second >= SIM_SAME_BOOK) {
                return base.copy(title = best.first.title, author = best.first.author, confidence = maxOf(base.confidence, best.second.toDouble()))
            }
        }
        return base
    }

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

    private fun titleMatches(a: String, b: String): Boolean = dev.insight.app.data.titleMatches(a, b)

    // ---------- persistence ----------

    suspend fun save(
        text: String, pageContext: String, analysis: Analysis,
        title: String, author: String, tags: List<String>, kind: String, note: String,
    ): Long = withContext(Dispatchers.IO) {
        val sourceId = if (title.isBlank()) null else findOrCreateSource(kind = "book", title.trim(), author.trim(), url = null)
        val emb = embedder.embed(text)
        val id = db.clips().insert(
            ClipEntity(
                sourceId = sourceId, text = text, pageContext = pageContext,
                summary = analysis.summary, chapter = analysis.chapter,
                kind = kind, note = note,
                tags = Heuristics.cleanTags(tags).joinToString(","),
                embedding = Vectors.toBytes(emb),
            )
        )
        id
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

    suspend fun update(clip: ClipEntity, title: String, author: String) = withContext(Dispatchers.IO) {
        val existingKind = clip.sourceId?.let { db.sources().byId(it)?.kind } ?: "book"
        val sourceId = if (title.isBlank()) null else findOrCreateSource(kind = existingKind, title.trim(), author.trim(), url = null)
        db.clips().update(clip.copy(sourceId = sourceId))
        db.sources().deleteOrphans()
    }

    suspend fun delete(clip: ClipEntity) = withContext(Dispatchers.IO) {
        db.clips().delete(clip)
        db.sources().deleteOrphans()
    }

    suspend fun clip(id: Long) = db.clips().byId(id)
    suspend fun book(id: Long) = db.sources().byId(id)

    private suspend fun findOrCreateSource(kind: String, title: String, author: String, url: String?): Long {
        val existing = db.sources().all().firstOrNull { it.kind == kind && matchesSource(it, kind, title, author) }
        if (existing != null) {
            if (existing.author.isBlank() && author.isNotBlank()) db.sources().update(existing.copy(author = author))
            return existing.id
        }
        return db.sources().insert(SourceEntity(kind = kind, title = title, author = author, url = url))
    }

    // ---------- retrieval ----------

    /**
     * Hybrid search: cosine similarity over embeddings blended with FTS keyword hits and tag
     * matches. Semantic recall ("stoic advice on anger") + keyword precision ("Marcus").
     */
    suspend fun search(query: String, all: List<ClipWithSource>): List<SearchHit> = withContext(Dispatchers.Default) {
        val q = query.trim()
        if (q.isEmpty()) return@withContext emptyList()
        val qv = embedder.embed(q)
        val ftsIds = try { db.clips().ftsIds(ftsQuery(q)).toSet() } catch (_: Throwable) { emptySet() }
        val names = try { db.clipFolders().clipFolderNames().groupBy({ it.clipId }, { it.name }) } catch (_: Throwable) { emptyMap() }
        val ql = q.lowercase()
        all.mapNotNull { cwb ->
            val c = cwb.clip
            val sem = c.embedding?.let { Vectors.cosine(qv, Vectors.fromBytes(it)) } ?: 0f
            val kw = c.id in ftsIds
            val tag = c.tagList.any { it.contains(ql) || ql.contains(it) }
            val book = (cwb.sourceTitle?.lowercase()?.contains(ql) == true) || (cwb.sourceAuthor?.lowercase()?.contains(ql) == true)
            val folder = folderBoost(q, names[c.id].orEmpty())
            val rel = relevance(sem)
            val score = rel + (if (kw) 0.5f else 0f) + (if (tag) 0.4f else 0f) + (if (book) 0.6f else 0f) + (if (folder) 0.4f else 0f)
            if (score < 0.3f) null else SearchHit(cwb, score, rel, kw)
        }.sortedByDescending { it.score }.take(50)
    }

    private fun ftsQuery(q: String): String =
        q.split(Regex("\\s+")).filter { it.isNotBlank() }
            .joinToString(" ") { it.replace("\"", "") + "*" }

    /** Nearest neighbours of a clip (for "related" and dedupe). */
    suspend fun related(clipId: Long, all: List<ClipWithSource>, k: Int = 5): List<Pair<ClipWithSource, Float>> = withContext(Dispatchers.Default) {
        val me = all.firstOrNull { it.clip.id == clipId }?.clip?.embedding ?: return@withContext emptyList()
        val mv = Vectors.fromBytes(me)
        all.filter { it.clip.id != clipId && it.clip.embedding != null }
            .map { it to Vectors.cosine(mv, Vectors.fromBytes(it.clip.embedding!!)) }
            .filter { it.second > SIM_RELATED }
            .sortedByDescending { it.second }.take(k)
            .map { it.first to relevance(it.second) }
    }

    /** Self-organising themes: cluster all clip embeddings, label each cluster by dominant tags. */
    suspend fun clusters(all: List<ClipWithSource>): List<Cluster> = withContext(Dispatchers.Default) {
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
    suspend fun ask(question: String, all: List<ClipWithSource>): Pair<String, List<ClipWithSource>> {
        val hits = search(question, all).take(6)
        if (hits.isEmpty()) return "No saved highlights are relevant to that yet." to emptyList()
        if (!llm.isReady) {
            return "Install an on-device model in Settings to get AI answers. Here are the most relevant highlights:" to hits.map { it.clip }
        }
        val ctx = hits.map { h ->
            val meta = listOfNotNull(h.clip.sourceTitle, h.clip.sourceAuthor?.takeIf { it.isNotBlank() }).joinToString(", ").ifBlank { "unknown book" }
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
