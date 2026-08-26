import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { BM25_ARMS, Bm25Index } from "./bm25"
import type { EvalHighlight, EvalLibrary } from "./fixture"
import { topK } from "./metrics"
import { isModelPresent, missingModelMessage } from "./modelPaths"
import { createNodeEmbedder } from "./nodeEmbedder"
import { STRATEGIES } from "./strategies"

/**
 * `npm run eval:pool` — builds relevance-judging pools.
 *
 * Standard IR pooling (as used by TREC): for each question, take the UNION of the top-K each
 * arm retrieved. Anything no arm ever surfaced is treated as irrelevant without being judged,
 * which is the accepted approximation — judging all 150 passages per question is 67,500
 * judgements and infeasible, while a passage no system retrieves cannot affect any system's
 * score at these cutoffs.
 *
 * The output deliberately does NOT say which candidate is the gold. A judge that can see the
 * answer only confirms it.
 */

const POOL_K = 6

export interface PoolCandidate {
    id: string
    /** Passage text ONLY. Summary/tags/notes are withheld: they were authored alongside the
     *  questions, so judging against them would be marking our own homework. */
    text: string
    source: string
}

export interface PoolTask {
    questionId: string
    question: string
    type: string
    /** Shuffled, so a judge cannot infer relevance from position. */
    candidates: PoolCandidate[]
}

/** Deterministic shuffle so re-running produces identical tasks. */
function shuffle<T>(xs: T[], seed: number): T[] {
    const out = [...xs]
    let s = seed
    for (let i = out.length - 1; i > 0; i--) {
        s = (s * 1103515245 + 12345) & 0x7fffffff
        const j = s % (i + 1)
        ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
}

export function questionId(h: EvalHighlight, type: string): string {
    return `${h.id}::${type}`
}

async function main(): Promise<void> {
    if (!isModelPresent()) {
        console.error(missingModelMessage())
        process.exit(1)
    }
    const lib = JSON.parse(readFileSync(join(__dirname, "fixtures", "library.json"), "utf8")) as EvalLibrary
    const hs = lib.highlights
    const byId = new Map(hs.map((h) => [h.id, h]))

    const embedder = await createNodeEmbedder()
    const vec = new Map<string, Float32Array>()
    const need = new Set<string>()
    for (const s of STRATEGIES) for (const h of hs) for (const c of s.chunks(h)) need.add(c)
    for (const h of hs) for (const q of h.questions) need.add(q.q)
    let n = 0
    for (const t of need) {
        vec.set(t, await embedder.embed(t))
        if (++n % 300 === 0) console.warn(`  embedded ${n}/${need.size}`)
    }

    const index = Bm25Index.build(hs)
    const tasks: PoolTask[] = []
    let totalPool = 0

    for (const h of hs) {
        for (const q of h.questions) {
            const qv = vec.get(q.q)!
            const pool = new Set<string>()
            for (const s of STRATEGIES) {
                const scored = hs.map((x) => ({
                    id: x.id,
                    score: s.score(qv, s.chunks(x).map((c) => vec.get(c)!)),
                }))
                for (const id of topK(scored, POOL_K)) pool.add(id)
            }
            for (const arm of BM25_ARMS) {
                for (const r of index.rank(q.q, arm).slice(0, POOL_K)) pool.add(r.id)
            }
            // The gold must be judged too — otherwise a question where every arm missed would
            // have an empty relevance set and score 0 for everyone regardless of the judge.
            pool.add(h.id)

            const candidates = shuffle(
                [...pool].map((id) => {
                    const c = byId.get(id)!
                    return { id: c.id, text: c.text, source: c.source }
                }),
                pool.size * 7919 + q.q.length,
            )
            totalPool += candidates.length
            tasks.push({ questionId: questionId(h, q.type), question: q.q, type: q.type, candidates })
        }
    }
    index.close()

    const dir = join(__dirname, "fixtures", "pools")
    mkdirSync(dir, { recursive: true })
    const bySlug = new Map<string, PoolTask[]>()
    for (const t of tasks) {
        const slug = t.questionId.replace(/-\d+::.*$/, "")
        if (!bySlug.has(slug)) bySlug.set(slug, [])
        bySlug.get(slug)!.push(t)
    }
    for (const [slug, ts] of bySlug) {
        writeFileSync(join(dir, `${slug}.json`), JSON.stringify({ tasks: ts }, null, 2) + "\n")
    }

    const sizes = tasks.map((t) => t.candidates.length).sort((a, b) => a - b)
    console.log(`\n${tasks.length} questions pooled across ${bySlug.size} files`)
    console.log(`pool size: min ${sizes[0]}, median ${sizes[Math.floor(sizes.length / 2)]}, max ${sizes.at(-1)}`)
    console.log(`total judgements required: ${totalPool}`)
}

main().catch((e) => {
    console.error(e)
    process.exit(1)
})
