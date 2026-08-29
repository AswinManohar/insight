/**
 * FTS5 query construction for the keyword channel (E1 in docs/rag-architecture.md).
 *
 * Two queries, two jobs:
 *  - `ftsAllQuery`: every term must match (FTS5's implicit AND). High precision — this is
 *    exact lookup, "the quote with 'crab computers' in it" — and it keeps today's full bonus.
 *  - `ftsAnyQuery`: any non-stopword term matches (OR). Before E1 the channel was AND-only,
 *    and one out-of-vocabulary word emptied it: measured 0.000 on every paraphrase and
 *    oblique question. OR'd terms took the channel from R@1 0.313 to 0.482. Its bonus is a
 *    tie-break only — rank fusion with BM25 measurably hurt semantic order.
 *
 * Terms keep a prefix `*` because the production FTS table has no stemmer: "stoic*" is what
 * reaches "stoicism". FTS5 rejects bare punctuation as a syntax error, so tokens are reduced
 * to [a-z0-9] first; a query with nothing usable yields "" and callers skip FTS entirely.
 */

/** FTS5 has no stopword list of its own; questions are mostly stopwords, so we need one. */
export const FTS_STOPWORDS: ReadonlySet<string> = new Set([
    "a", "about", "all", "an", "and", "any", "anything", "are", "as", "at", "be", "been", "bit",
    "but", "by", "can", "did", "do", "does", "for", "from", "get", "had", "has", "have", "he",
    "her", "his", "how", "i", "if", "in", "is", "it", "its", "just", "me", "my", "no", "not",
    "of", "on", "one", "or", "our", "out", "said", "say", "she", "so", "some", "something",
    "that", "the", "their", "them", "then", "there", "these", "they", "thing", "things", "this",
    "to", "up", "was", "we", "were", "what", "when", "where", "which", "who", "why", "will",
    "with", "would", "you", "your",
])

export function ftsTokens(q: string): string[] {
    return q.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t !== "")
}

/** All terms, prefix-matched, AND'd. "" when no term survives. */
export function ftsAllQuery(q: string): string {
    return ftsTokens(q).map((t) => `${t}*`).join(" ")
}

/** Non-stopword terms, prefix-matched, OR'd. "" when no term survives. */
export function ftsAnyQuery(q: string): string {
    return ftsTokens(q)
        .filter((t) => !FTS_STOPWORDS.has(t))
        .map((t) => `${t}*`)
        .join(" OR ")
}
