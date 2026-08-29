import { analyze as heuristicAnalyze } from "../ai/heuristics"
import { cleanTags } from "../ai/heuristics"
import { analyze as buildAnalyzePrompt, ask as buildAskPrompt, Analysis, parseAnalysis } from "../ai/prompts"
import type { Embedder, LlmGateway } from "../ai/types"
import { Book, BookDao, Clip, ClipDao, ClipWithBook, tagList } from "./dao"
import type { Db } from "./driver"
import { ftsAllQuery, ftsAnyQuery } from "./fts"
import { cluster, cosine, fromBytes, mean, toBytes } from "./vectors"

export interface SearchHit {
    clip: ClipWithBook
    score: number
    semantic: number
    keyword: boolean
}

export interface Cluster {
    label: string
    clipIds: number[]
}

export interface SaveClipInput {
    text: string
    pageContext: string
    analysis: Analysis
    title: string
    author: string
    tags: string[]
    kind: string
    note: string
    imagePath?: string | null
}

export interface UpdateClipInput {
    clip: Clip
    title: string
    author: string
}

export interface AskResult {
    answer: string
    sources: ClipWithBook[]
}

// Universal Sentence Encoder cosine similarities are compressed into a narrow band:
// unrelated text ~= 0.55-0.70, related ~= 0.80+, near-duplicates ~= 0.95+. These four
// constants are calibrated to THAT band. This port uses MiniLM, whose cosine distribution
// is different — these values are almost certainly wrong here and are carried over only
// as a placeholder. Phase 4 re-derives them from measured MiniLM data; do not tune search
// behaviour against them until then.
export const SIM_FLOOR = 0.62
export const SIM_RELATED = 0.78
export const SIM_CLUSTER = 0.78
export const SIM_SAME_BOOK = 0.85

/** Map a raw cosine onto a human 0..1 relevance where the floor is "unrelated". */
export function relevance(cos: number): number {
    return Math.min(1, Math.max(0, (cos - SIM_FLOOR) / (1 - SIM_FLOOR)))
}

/**
 * The context block behind the second vector (the `context-max` strategy adopted in
 * docs/rag-architecture.md, 2026-08-26): everything the app knows about a clip besides the
 * passage itself, rendered exactly the way the eval indexed it. Empty fields are omitted so a
 * note-less clip does not carry a dangling "Note:" token into its vector. Returns "" when
 * there is no context at all, in which case no context vector is stored.
 */
export function contextBlock(args: {
    title: string
    author: string
    chapter: string
    tags: string[]
    summary: string
    note: string
}): string {
    const lines: string[] = []
    const attribution = [args.title, args.author].filter((x) => x.trim() !== "").join(" — ")
    if (attribution !== "") lines.push(attribution)
    if (args.chapter.trim() !== "") lines.push(`Chapter: ${args.chapter}`)
    if (args.tags.length > 0) lines.push(`Tags: ${args.tags.join(", ")}`)
    if (args.summary.trim() !== "") lines.push(`Summary: ${args.summary}`)
    if (args.note.trim() !== "") lines.push(`Note: ${args.note}`)
    return lines.join("\n")
}

function norm(s: string): string {
    return s.toLowerCase().replace(/^(the|a|an) /, "").replace(/[^a-z0-9]/g, "")
}

function titleMatches(a: string, b: string): boolean {
    const na = norm(a)
    const nb = norm(b)
    if (na === "" || nb === "") return false
    return na === nb || na.includes(nb) || nb.includes(na)
}

/**
 * The brain: persists highlights and does hybrid (semantic + keyword) retrieval.
 * Analysis (`analyze`/`ask`) is AI-dependent and deferred to a later phase.
 */
export class Repository {
    private books: BookDao
    private clips: ClipDao

    constructor(
        private db: Db,
        private embedder: Embedder,
        private llm?: LlmGateway,
    ) {
        this.books = new BookDao(db)
        this.clips = new ClipDao(db)
    }

    // ---------- analysis ----------

    /**
     * Analyse a highlighted passage. Uses the LLM if ready, otherwise heuristics; either way
     * we cross-check against existing books via embeddings so repeat captures land in the same book.
     */
    async analyze(passage: string, pageContext: string): Promise<Analysis> {
        const known = await this.books.all()
        let a: Analysis | null = null
        if (this.llm?.isReady) {
            try {
                const labels = known.map((b) => b.title + (b.author.trim() !== "" ? ` — ${b.author}` : ""))
                const raw = await this.llm.generate(buildAnalyzePrompt(passage, pageContext, labels))
                a = parseAnalysis(raw)
                if (a === null) console.warn(`LLM returned unparsable output: ${raw}`)
            } catch (t) {
                console.warn("LLM analyze failed", t)
            }
        }
        const base = a ?? heuristicAnalyze(passage, pageContext)
        // Snap to an existing book if the LLM's title fuzzy-matches one.
        const snapped = known.find(
            (b) => b.title.trim() !== "" && base.title.trim() !== "" && titleMatches(b.title, base.title),
        )
        if (snapped) {
            return { ...base, title: snapped.title, author: snapped.author.trim() !== "" ? snapped.author : base.author }
        }
        // Otherwise, if the passage embedding is very close to an existing book's clips, suggest it.
        if (base.title.trim() === "" || base.confidence < 0.5) {
            const v = await this.embedder.embed(passage)
            const best = await this.bookByEmbedding(v)
            if (best !== null && best[1] >= SIM_SAME_BOOK) {
                return { ...base, title: best[0].title, author: best[0].author, confidence: Math.max(base.confidence, best[1]) }
            }
        }
        return base
    }

    private async bookByEmbedding(v: Float32Array): Promise<[Book, number] | null> {
        const clips = (await this.clips.all()).filter((c) => c.bookId !== null && c.embedding !== null)
        if (clips.length === 0) return null
        const byBook = new Map<number, Clip[]>()
        for (const c of clips) {
            const bookId = c.bookId as number
            const list = byBook.get(bookId) ?? []
            list.push(c)
            byBook.set(bookId, list)
        }
        let best: [number, number] | null = null
        for (const [bookId, cs] of byBook) {
            const centroid = mean(cs.map((c) => fromBytes(c.embedding as Uint8Array)))
            const s = cosine(centroid, v)
            if (best === null || s > best[1]) best = [bookId, s]
        }
        if (best === null) return null
        const book = await this.books.byId(best[0])
        return book ? [book, best[1]] : null
    }

    /** RAG over the library: retrieve top passages by embedding, let the LLM answer with citations. */
    async ask(question: string, all: ClipWithBook[]): Promise<AskResult> {
        const hits = (await this.search(question, all)).slice(0, 6)
        if (hits.length === 0) {
            return { answer: "No saved highlights are relevant to that yet.", sources: [] }
        }
        if (!this.llm?.isReady) {
            const reason = this.llm?.unavailableReason ?? "AI answers are unavailable."
            return { answer: `${reason} Here are the most relevant highlights:`, sources: hits.map((h) => h.clip) }
        }
        const ctx: Array<[string, string]> = hits.map((h) => {
            const meta = [h.clip.bookTitle, h.clip.bookAuthor?.trim() ? h.clip.bookAuthor : null]
                .filter((x): x is string => x !== null && x !== undefined && x !== "")
                .join(", ") || "unknown book"
            return [meta, h.clip.clip.text.slice(0, 600)]
        })
        let answer: string
        try {
            answer = (await this.llm.generate(buildAskPrompt(question, ctx), 0.3)).trim()
        } catch (t) {
            answer = `AI error: ${t instanceof Error ? t.message : String(t)}`
        }
        return { answer, sources: hits.map((h) => h.clip) }
    }

    // ---------- persistence ----------

    async save(input: SaveClipInput): Promise<number> {
        const { text, pageContext, analysis, title, author, tags, kind, note, imagePath = null } = input
        const bookId = title.trim() === "" ? null : await this.findOrCreateBook(title.trim(), author.trim())
        const emb = await this.embedder.embed(text)
        const cleanedTags = cleanTags(tags)
        const ctx = contextBlock({
            title: title.trim(),
            author: author.trim(),
            chapter: analysis.chapter,
            tags: cleanedTags,
            summary: analysis.summary,
            note,
        })
        return this.clips.insert({
            bookId,
            text,
            pageContext,
            summary: analysis.summary,
            chapter: analysis.chapter,
            kind,
            note,
            tags: cleanedTags.join(","),
            embedding: toBytes(emb),
            ctxEmbedding: ctx === "" ? null : toBytes(await this.embedder.embed(ctx)),
            imagePath,
            createdAt: Date.now(),
        })
    }

    async update(input: UpdateClipInput): Promise<void> {
        const { clip, title, author } = input
        const bookId = title.trim() === "" ? null : await this.findOrCreateBook(title.trim(), author.trim())
        // The context vector must never go stale (docs/rag-architecture.md invariant): the clip
        // may arrive with an edited note/tags/summary, and the title/author may differ from
        // what the block was built with — recompute it from what is being written.
        const ctx = contextBlock({
            title: title.trim(),
            author: author.trim(),
            chapter: clip.chapter,
            tags: tagList(clip),
            summary: clip.summary,
            note: clip.note,
        })
        const ctxEmbedding = ctx === "" ? null : toBytes(await this.embedder.embed(ctx))
        await this.clips.update({ ...clip, bookId, ctxEmbedding })
        await this.books.deleteOrphans()
    }

    async delete(clip: Clip): Promise<void> {
        await this.clips.delete(clip)
        // TODO(Phase 3+): delete clip.imagePath from the filesystem once a file API is wired
        // up (the Kotlin version does `File(it).delete()` here).
        await this.books.deleteOrphans()
    }

    async clip(id: number) {
        return this.clips.byId(id)
    }

    async book(id: number) {
        return this.books.byId(id)
    }

    private async findOrCreateBook(title: string, author: string): Promise<number> {
        const existing = (await this.books.all()).find((b) => titleMatches(b.title, title))
        if (existing) {
            if (existing.author.trim() === "" && author.trim() !== "") {
                await this.books.update({ ...existing, author })
            }
            return existing.id
        }
        return this.books.insert({ title, author, createdAt: Date.now() })
    }

    // ---------- retrieval ----------

    /** Ids matching an FTS query; empty for an empty query, and on any FTS error — the
     *  keyword channel must never break search. */
    private async ftsIds(query: string): Promise<Set<number>> {
        if (query === "") return new Set()
        try {
            return new Set(await this.clips.ftsIds(query))
        } catch {
            return new Set()
        }
    }

    /**
     * Hybrid search: cosine similarity over embeddings (context-max) plus flat bonuses for
     * keyword, tag and book matches. Semantic recall ("stoic advice on anger") + keyword
     * precision ("Marcus").
     *
     * The keyword channel has two tiers (see fts.ts). A full match — every query term present —
     * keeps a bonus big enough to surface on its own, because exact lookup is what it is for.
     * A partial match is worth a tie-break only: the eval showed BM25 voting on semantic order
     * makes oblique queries worse (docs/rag-architecture.md, 2026-08-26, RRF entry).
     */
    async search(query: string, all: ClipWithBook[]): Promise<SearchHit[]> {
        const q = query.trim()
        if (q === "") return []
        const qv = await this.embedder.embed(q)
        const [kwAllIds, kwAnyIds] = await Promise.all([
            this.ftsIds(ftsAllQuery(q)),
            this.ftsIds(ftsAnyQuery(q)),
        ])
        const ql = q.toLowerCase()
        const hits: SearchHit[] = []
        for (const cwb of all) {
            const c = cwb.clip
            // context-max (see docs/rag-architecture.md, 2026-08-26): the better of the
            // passage vector and the context-block vector. Clips saved before v2 have no
            // context vector and score on the passage alone.
            const semText = c.embedding ? cosine(qv, fromBytes(c.embedding)) : 0
            const semCtx = c.ctxEmbedding ? cosine(qv, fromBytes(c.ctxEmbedding)) : 0
            const sem = Math.max(semText, semCtx)
            const kwAll = kwAllIds.has(c.id)
            const kwAny = kwAll || kwAnyIds.has(c.id)
            const tag = tagList(c).some((t) => t.includes(ql) || ql.includes(t))
            const book =
                (cwb.bookTitle?.toLowerCase().includes(ql) ?? false) ||
                (cwb.bookAuthor?.toLowerCase().includes(ql) ?? false)
            const rel = relevance(sem)
            const score = rel + (kwAll ? 0.5 : kwAny ? 0.05 : 0) + (tag ? 0.4 : 0) + (book ? 0.6 : 0)
            if (score >= 0.3) hits.push({ clip: cwb, score, semantic: rel, keyword: kwAny })
        }
        hits.sort((a, b) => b.score - a.score)
        return hits.slice(0, 50)
    }

    /** Nearest neighbours of a clip (for "related" and dedupe). */
    async related(clipId: number, all: ClipWithBook[], k: number = 5): Promise<Array<[ClipWithBook, number]>> {
        const me = all.find((c) => c.clip.id === clipId)?.clip.embedding
        if (!me) return []
        const mv = fromBytes(me)
        return all
            .filter((c) => c.clip.id !== clipId && c.clip.embedding !== null)
            .map((c): [ClipWithBook, number] => [c, cosine(mv, fromBytes(c.clip.embedding as Uint8Array))])
            .filter(([, sim]) => sim > SIM_RELATED)
            .sort((a, b) => b[1] - a[1])
            .slice(0, k)
            .map(([cwb, sim]): [ClipWithBook, number] => [cwb, relevance(sim)])
    }

    /** Self-organising themes: cluster all clip embeddings, label each cluster by dominant tags. */
    async clusters(all: ClipWithBook[]): Promise<Cluster[]> {
        const items: Array<[number, Float32Array]> = all
            .filter((c) => c.clip.embedding !== null)
            .map((c) => [c.clip.id, fromBytes(c.clip.embedding as Uint8Array)])
        if (items.length < 2) return []
        const byId = new Map(all.map((c) => [c.clip.id, c]))
        return cluster(items, SIM_CLUSTER)
            .filter((ids) => ids.length >= 2)
            .map((ids) => {
                const tagCounts = new Map<string, number>()
                for (const id of ids) {
                    const cwb = byId.get(id)
                    if (!cwb) continue
                    for (const t of tagList(cwb.clip)) {
                        tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1)
                    }
                }
                const top = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t)
                const label = top.length > 0
                    ? top.join(" · ")
                    : (byId.get(ids[0])?.clip.summary.slice(0, 40) || "Theme")
                return { label, clipIds: ids }
            })
    }
}
