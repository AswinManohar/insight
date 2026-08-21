package dev.insight.app.ai

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Structured result of analysing a highlighted passage. */
@Serializable
data class Analysis(
    val title: String = "",
    val author: String = "",
    val confidence: Double = 0.0,
    val chapter: String = "",
    val summary: String = "",
    val tags: List<String> = emptyList(),
    val kind: String = "quote",
    val source: String = "heuristic", // "llm" | "heuristic"
)

object Prompts {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /**
     * Book recognition + organisation in one shot. Page context (running heads, chapter titles)
     * is what usually gives the book away; the passage itself gives tags/summary.
     */
    fun analyze(passage: String, pageContext: String, knownBooks: List<String>): String {
        val known = if (knownBooks.isEmpty()) "(none yet)" else knownBooks.joinToString("\n") { "- $it" }
        return """
You are a librarian AI running on a phone. A reader photographed a page of a physical book and highlighted a passage.

TASK: Identify the book if you can, and organise the passage. Respond with ONLY a JSON object, no prose, no markdown fences:
{"title": "...", "author": "...", "confidence": 0.0-1.0, "chapter": "...", "summary": "...", "tags": ["...", "..."], "kind": "quote|insight|idea"}

Rules:
- "title"/"author": your best guess of the book. Use page headers/footers, chapter names, character names, distinctive phrasing. If you genuinely cannot tell, use "" and confidence <= 0.2. Never invent a plausible-sounding but unknown book; low confidence is fine.
- If the passage clearly belongs to one of the reader's existing books, reuse that exact title.
- "chapter": chapter title/number if visible in the page, else "".
- "summary": one sentence (max 25 words) capturing the idea of the highlighted passage.
- "tags": 3 to 6 short lowercase topical tags (concepts, themes, disciplines), no book title, no author, single words or two-word phrases.
- "kind": "quote" if it reads as a memorable line worth quoting verbatim, "insight" if it is an explanatory idea/argument, "idea" if it is actionable advice or a technique.

Reader's existing books:
$known

PAGE CONTEXT (OCR of the full page, may contain noise):
<<<
${pageContext.take(1800)}
>>>

HIGHLIGHTED PASSAGE:
<<<
${passage.take(1500)}
>>>

JSON:
""".trimIndent()
    }

    fun analyzeShared(passage: String, sourceHint: String): String = """
You organise a reader's saved highlights. The passage below was shared from: $sourceHint.
Return ONLY strict JSON: {"summary": "...", "tags": ["...","..."], "kind": "quote|insight|idea"}
Rules: summary <= 20 words; 2-5 lowercase single-word tags; kind is "quote" for verbatim prose,
"insight" for an explanatory point, "idea" for something actionable.
PASSAGE:
${passage.take(1500)}
""".trimIndent()

    fun ask(question: String, contexts: List<Pair<String, String>>): String {
        val ctx = contexts.mapIndexed { i, (meta, text) -> "[${i + 1}] ($meta)\n$text" }.joinToString("\n\n")
        return """
You answer questions using ONLY the reader's saved book highlights below. Cite passages as [n]. If the highlights don't contain the answer, say so briefly.

HIGHLIGHTS:
$ctx

QUESTION: $question

ANSWER:
""".trimIndent()
    }

    /** Tolerant JSON extraction: models sometimes wrap output in fences or add chatter. */
    fun parseAnalysis(raw: String): Analysis? {
        val start = raw.indexOf('{'); val end = raw.lastIndexOf('}')
        if (start < 0 || end <= start) return null
        val obj: JsonObject = try {
            json.parseToJsonElement(raw.substring(start, end + 1)).jsonObject
        } catch (_: Throwable) { return null }
        fun str(k: String) = (obj[k] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
        val tags = (obj["tags"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            ?: (obj["tags"] as? JsonPrimitive)?.contentOrNull?.split(',')
            ?: emptyList()
        return Analysis(
            title = str("title").takeUnless { it.equals("unknown", true) || it == "null" }.orEmpty(),
            author = str("author").takeUnless { it.equals("unknown", true) || it == "null" }.orEmpty(),
            confidence = (obj["confidence"] as? JsonPrimitive)?.doubleOrNull ?: 0.0,
            chapter = str("chapter"),
            summary = str("summary"),
            tags = Heuristics.cleanTags(tags),
            kind = str("kind").lowercase().takeIf { it in setOf("quote", "insight", "idea") } ?: "quote",
            source = "llm",
        )
    }
}

/** No-LLM fallback so the app is fully usable before a model is installed. */
object Heuristics {
    private val STOP = setOf(
        "the","a","an","and","or","but","of","to","in","on","for","with","as","by","at","from","that","this",
        "these","those","it","its","is","are","was","were","be","been","being","have","has","had","do","does",
        "did","not","no","so","if","then","than","which","who","whom","what","when","where","why","how","all",
        "any","each","few","more","most","other","some","such","only","own","same","too","very","can","will",
        "just","should","now","he","she","they","we","you","i","his","her","their","our","your","my","me","him",
        "them","us","into","over","under","about","after","before","between","through","during","without",
        "would","could","also","there","here","up","down","out","because","while","one","two","may","might",
        "must","shall","upon","yet","even","much","many","like","said","says","made","make","every","never",
        "always","still","well","way","thing","things","them","himself","herself","itself","themselves",
    )

    fun cleanTags(tags: List<String>): List<String> =
        tags.map { it.lowercase().replace(Regex("[^a-z0-9 \\-]"), "").trim() }
            .filter { it.length in 2..30 }
            .distinct()
            .take(6)

    /** Crude keyword tags: most frequent non-stopwords, longer words weighted up. */
    fun keywordTags(text: String, n: Int = 5): List<String> {
        val counts = HashMap<String, Double>()
        Regex("[A-Za-z][A-Za-z'\\-]{2,}").findAll(text).forEach { m ->
            val w = m.value.lowercase().trim('\'', '-')
            if (w in STOP || w.length < 4) return@forEach
            counts[w] = (counts[w] ?: 0.0) + 1.0 + (w.length - 4) * 0.15
        }
        return counts.entries.sortedByDescending { it.value }.take(n).map { it.key }
    }

    /** First sentence, clipped. */
    fun summary(text: String): String {
        val first = text.split(Regex("(?<=[.!?])\\s+")).firstOrNull()?.trim().orEmpty()
        return if (first.length > 160) first.take(157) + "…" else first
    }

    /**
     * Try to spot a running head like "CHAPTER 3" / "3 · The Second Mountain" in page context.
     * Returns (chapterGuess).
     */
    fun chapterGuess(pageContext: String): String {
        val lines = pageContext.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val head = (lines.take(3) + lines.takeLast(2))
        return head.firstOrNull { Regex("^(chapter|part)\\s+[\\divxlc]+", RegexOption.IGNORE_CASE).containsMatchIn(it) }
            ?.take(60).orEmpty()
    }

    /**
     * Running heads ("MEDITATIONS", "The Second Mountain") sit at the very top or bottom of a
     * page. Pick a short, non-sentence line there as a low-confidence title guess.
     */
    fun titleGuess(pageContext: String): String {
        val lines = pageContext.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val edge = (lines.take(2) + lines.takeLast(2)).distinct()
        val bad = Regex("^(chapter|part|book|section)\\b|^[\\divxlc.\\s]+$", RegexOption.IGNORE_CASE)
        val cand = edge.firstOrNull { l ->
            val letters = l.count { it.isLetter() }
            l.length in 3..40 && letters >= l.length * 0.6 && !l.endsWith('.') && !l.endsWith(',') &&
                !bad.containsMatchIn(l) && l.split(' ').size <= 6 &&
                (l == l.uppercase() || l.split(' ').all { w -> w.firstOrNull()?.isUpperCase() == true || w.length <= 3 })
        } ?: return ""
        // Strip a trailing "BOOK TWO" / "CHAPTER 3" that OCR may have merged onto the same line.
        val stripped = cand.replace(Regex("\\s+(book|chapter|part)\\s+[\\w]+$", RegexOption.IGNORE_CASE), "").trim()
        return if (stripped == stripped.uppercase()) stripped.lowercase().split(' ').joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } } else stripped
    }

    fun analyze(passage: String, pageContext: String): Analysis {
        val title = titleGuess(pageContext)
        return Analysis(
            title = title,
            summary = "", // a first-sentence "summary" only repeats the passage; leave it to the LLM
            tags = keywordTags(passage),
            chapter = chapterGuess(pageContext),
            confidence = if (title.isBlank()) 0.0 else 0.3,
            source = "heuristic",
        )
    }
}
