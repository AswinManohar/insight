import { DatabaseSync } from "node:sqlite"
import type { EvalHighlight } from "./fixture"
import type { Scored } from "./metrics"

/**
 * The keyword channel, as measurable arms.
 *
 * Mirrors production's virtual table exactly — fts5(text, summary, tags, chapter, note) — so a
 * result here transfers to `dao.ts` without re-deriving anything. Uses node:sqlite, which ships
 * FTS5 with bm25() and per-column weights; the harness needs no new dependency.
 *
 * Note what production already does: `ftsIds()` MATCHes with no column filter, so all five
 * columns are searched today. What it discards is the *ranking* — `search()` collapses any hit
 * to a flat +0.5. The `keyword-boolean-and` arm reproduces that, and the rest recover the score.
 */

/** Column order must match the CREATE VIRTUAL TABLE below and production's schema.ts. */
export type ColumnWeights = [text: number, summary: number, tags: number, chapter: number, note: number]

export type QueryMode = "and-prefix" | "or-stopped"

export interface Bm25Arm {
    name: string
    mode: QueryMode
    weights: ColumnWeights
    /** true = reproduce production's flat bonus (every hit scores 1.0) rather than ranking. */
    boolean: boolean
}

const UNIFORM: ColumnWeights = [1, 1, 1, 1, 1]

export const BM25_ARMS: Bm25Arm[] = [
    { name: "keyword-boolean-and", mode: "and-prefix", weights: UNIFORM, boolean: true },
    { name: "bm25-and", mode: "and-prefix", weights: UNIFORM, boolean: false },
    { name: "bm25-or", mode: "or-stopped", weights: UNIFORM, boolean: false },
    // Passage first, then the reader's own words, then tags; chapter is almost never the answer.
    { name: "bm25-or-weighted", mode: "or-stopped", weights: [10, 3, 5, 1, 4], boolean: false },
]

/** FTS5 has no stopword list of its own; questions are mostly stopwords, so we need one. */
const STOPWORDS = new Set([
    "a", "about", "all", "an", "and", "any", "anything", "are", "as", "at", "be", "been", "bit",
    "but", "by", "can", "did", "do", "does", "for", "from", "get", "had", "has", "have", "he",
    "her", "his", "how", "i", "if", "in", "is", "it", "its", "just", "me", "my", "no", "not",
    "of", "on", "one", "or", "our", "out", "said", "say", "she", "so", "some", "something",
    "that", "the", "their", "them", "then", "there", "these", "they", "thing", "things", "this",
    "to", "up", "was", "we", "were", "what", "when", "where", "which", "who", "why", "will",
    "with", "would", "you", "your",
])

/**
 * FTS5's MATCH grammar rejects bare punctuation — an unpaired quote or a trailing `?` is a
 * syntax error, not a no-op — so tokens are reduced to [a-z0-9] before use.
 */
function tokenize(q: string): string[] {
    return q
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t !== "")
}

/** Returns "" when nothing usable survives; callers must treat that as "no keyword hits". */
export function buildFtsQuery(q: string, mode: QueryMode): string {
    const tokens = tokenize(q)
    if (mode === "and-prefix") {
        // Production's exact behaviour: prefix-match every token, space-joined (FTS5 = AND).
        return tokens.map((t) => `${t}*`).join(" ")
    }
    const kept = tokens.filter((t) => !STOPWORDS.has(t))
    return kept.join(" OR ")
}

export class Bm25Index {
    private constructor(
        private readonly db: DatabaseSync,
        private readonly ids: string[],
    ) {}

    static build(highlights: EvalHighlight[]): Bm25Index {
        const db = new DatabaseSync(":memory:")
        db.exec(`CREATE VIRTUAL TABLE clips_fts USING fts5(text, summary, tags, chapter, note)`)
        const insert = db.prepare(
            `INSERT INTO clips_fts(rowid, text, summary, tags, chapter, note) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        const ids: string[] = []
        highlights.forEach((h, i) => {
            // rowid is 1-based; ids[i] maps back to the fixture id.
            insert.run(i + 1, h.text, h.summary, h.tags.join(" "), h.chapter, h.note)
            ids.push(h.id)
        })
        return new Bm25Index(db, ids)
    }

    rank(query: string, arm: Bm25Arm): Scored[] {
        const match = buildFtsQuery(query, arm.mode)
        if (match === "") return []
        // bm25() returns a NEGATIVE number, more negative = better match, so negate it to make
        // "higher is better" hold across every arm and metric.
        const sql = arm.boolean
            ? `SELECT rowid AS rid, 1.0 AS score FROM clips_fts WHERE clips_fts MATCH ?`
            : `SELECT rowid AS rid, -bm25(clips_fts, ${arm.weights.join(", ")}) AS score
               FROM clips_fts WHERE clips_fts MATCH ? ORDER BY score DESC`
        let rows: Array<{ rid: number; score: number }>
        try {
            rows = this.db.prepare(sql).all(match) as unknown as Array<{ rid: number; score: number }>
        } catch {
            // A malformed MATCH means no keyword evidence, not a crashed eval.
            return []
        }
        return rows.map((r) => ({ id: this.ids[r.rid - 1], score: r.score }))
    }

    close(): void {
        this.db.close()
    }
}
