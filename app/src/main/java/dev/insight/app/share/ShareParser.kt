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
