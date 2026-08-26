import { readFileSync } from "node:fs"
import { join } from "node:path"
import { cosine } from "../data/vectors"
import type { Embedder } from "../ai/types"
import { BM25_ARMS, Bm25Index } from "./bm25"
import { rrfFuse, toRanking } from "./fusion"
import type { EmbedderPair } from "./embedderPair"
import { createMiniLmPair } from "./nodeEmbedder"
import { lengthBucket, validateLibrary } from "./fixture"
import { loadJudgments, resolveRelevance } from "./judgments"
import type { EvalHighlight, EvalLibrary, HeldOut, QuestionType } from "./fixture"
import {
    averagePrecisionAtK,
    contextPrecisionAtK,
    contextRecallAtK,
    mrr,
    rankOf,
    recallAtK,
    separation,
    topK,
} from "./metrics"
import type { Scored, SeparationRow } from "./metrics"
import { isModelPresent, missingModelMessage } from "./modelPaths"
import { STRATEGIES } from "./strategies"
import type { Strategy } from "./strategies"

/**
 * `npm run eval` — measures every arm over the frozen library and prints markdown tables.
 * Slow (roughly a minute): it embeds every unique chunk and every question once with the real
 * weights. Nothing here is cached to disk; the numbers must be reproducible from the fixture.
 *
 *   npm run eval                 MiniLM embedding arms + the BM25 keyword arms
 *   npm run eval -- --audit      plus the near-duplicate report
 */

/** `ask()` sends the top 6 passages to the LLM, so 6 is the cutoff where "was this worth
 *  sending?" is a real question rather than an arbitrary one. */
const CONTEXT_K = 6

interface Row {
    ranks: number[]
    sep: SeparationRow[]
    /** Per-question context metrics @CONTEXT_K. */
    cr: number[]
    cp: number[]
    ap: number[]
}

const emptyRow = (): Row => ({ ranks: [], sep: [], cr: [], cp: [], ap: [] })

const meanOf = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)

function fmt(n: number): string {
    return n.toFixed(3)
}

function table(header: string[], rows: string[][]): string {
    const sep = header.map(() => "---")
    return [header, sep, ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n")
}

/**
 * Embed every distinct string once; whole/composite-whole and the two sentence strategies
 * overlap heavily. Queries and documents get separate maps because an asymmetric model
 * gives the same string two different vectors depending on its role.
 */
async function embedAll(
    embedder: Embedder,
    texts: Iterable<string>,
    label: string,
): Promise<Map<string, Float32Array>> {
    const unique = [...new Set(texts)]
    const out = new Map<string, Float32Array>()
    for (let i = 0; i < unique.length; i++) {
        out.set(unique[i], await embedder.embed(unique[i]))
        if ((i + 1) % 200 === 0) console.warn(`  ${label}: ${i + 1}/${unique.length}`)
    }
    return out
}

/**
 * One comparable thing: an embedding strategy or a BM25 arm. Both reduce to "given a question,
 * score every highlight", which is all the metrics need — so they share one reporting path.
 */
interface Arm {
    name: string
    channel: "embedding" | "bm25" | "fusion"
    rank(question: string, qv: Float32Array): Scored[]
}

function embeddingArm(
    strategy: Strategy,
    highlights: EvalHighlight[],
    docVectors: Map<string, Float32Array>,
): Arm {
    return {
        name: strategy.name,
        channel: "embedding",
        rank: (_question, qv) =>
            highlights.map((h) => ({
                id: h.id,
                score: strategy.score(
                    qv,
                    strategy.chunks(h).map((c) => docVectors.get(c)!),
                ),
            })),
    }
}

function bm25Arms(index: Bm25Index, highlights: EvalHighlight[]): Arm[] {
    return BM25_ARMS.map((arm) => ({
        name: arm.name,
        channel: "bm25" as const,
        rank: (question: string) => {
            // FTS5 returns only the rows it matched. Densify to every highlight with 0 for the
            // rest: a passage the keyword channel never retrieved must still be ranked, and
            // rankOf's pessimistic tie-break then puts the gold below every real hit — which is
            // the honest treatment of "first stage missed it".
            const hits = new Map(index.rank(question, arm).map((r) => [r.id, r.score]))
            return highlights.map((h) => ({ id: h.id, score: hits.get(h.id) ?? 0 }))
        },
    }))
}

/**
 * RRF over one embedding arm and one BM25 arm — the shape `search()` would actually ship.
 * Fuses on ranks, so the incomparable-units problem between cosine and BM25 never arises.
 * The BM25 side stays sparse (only its real hits enter the ranking); see rrfFuse.
 */
function fusionArm(
    emb: Arm,
    bmName: string,
    index: Bm25Index,
    highlights: EvalHighlight[],
    opts: { bmTop?: number; embWeight?: number } = {},
): Arm {
    const bm = BM25_ARMS.find((a) => a.name === bmName)!
    const allIds = highlights.map((h) => h.id)
    const suffix = opts.bmTop ? `,bm@${opts.bmTop}` : opts.embWeight ? `,emb*${opts.embWeight}` : ""
    return {
        name: `rrf(${emb.name}+${bm.name}${suffix})`,
        channel: "fusion",
        rank: (question, qv) => {
            let bmIds = index.rank(question, bm).map((r) => r.id)
            if (opts.bmTop !== undefined) bmIds = bmIds.slice(0, opts.bmTop)
            const embRanking = toRanking(emb.rank(question, qv))
            const rankings = [embRanking, bmIds]
            if (opts.embWeight !== undefined) {
                for (let i = 1; i < opts.embWeight; i++) rankings.push(embRanking)
            }
            return rrfFuse(rankings, allIds)
        },
    }
}

function addObservation(row: Row, scored: Scored[], goldId: string, relevant: Set<string>): void {
    const goldEntry = scored.find((s) => s.id === goldId)
    if (goldEntry === undefined) throw new Error(`gold id "${goldId}" is not in the library`)
    row.ranks.push(rankOf(scored, goldId))
    const gold = goldEntry.score
    let topOther = -1
    for (const s of scored) {
        if (s.id !== goldId && s.score > topOther) topOther = s.score
    }
    row.sep.push({ gold, topOther })

    const retrieved = topK(scored, CONTEXT_K)
    row.cr.push(contextRecallAtK(retrieved, relevant, CONTEXT_K))
    row.cp.push(contextPrecisionAtK(retrieved, relevant, CONTEXT_K))
    row.ap.push(averagePrecisionAtK(retrieved, relevant, CONTEXT_K))
}

function summarise(row: Row): string[] {
    return [
        fmt(recallAtK(row.ranks, 1)),
        fmt(recallAtK(row.ranks, 5)),
        fmt(mrr(row.ranks)),
        fmt(separation(row.sep)),
        String(row.ranks.length),
    ]
}

const HEAD = ["arm", "channel", "R@1", "R@5", "MRR", "separation", "n"]

function audit(highlights: EvalHighlight[], vectors: Map<string, Float32Array>): void {
    console.log("\n## Near-duplicate audit (whole, cosine > 0.9)\n")
    const pairs: string[][] = []
    for (let i = 0; i < highlights.length; i++) {
        for (let j = i + 1; j < highlights.length; j++) {
            const c = cosine(vectors.get(highlights[i].text)!, vectors.get(highlights[j].text)!)
            if (c > 0.9) pairs.push([highlights[i].id, highlights[j].id, fmt(c)])
        }
    }
    console.log(
        pairs.length === 0
            ? "None. Every gold highlight is distinguishable from every other."
            : table(["a", "b", "cosine"], pairs),
    )
}

async function selectPair(): Promise<EmbedderPair> {
    if (!isModelPresent()) {
        console.error(missingModelMessage())
        process.exit(1)
    }
    return createMiniLmPair()
}

async function main(): Promise<void> {
    const pair = await selectPair()

    const lib = JSON.parse(readFileSync(join(__dirname, "fixtures", "library.json"), "utf8")) as EvalLibrary
    const problems = validateLibrary(lib)
    if (problems.length > 0) {
        console.error(`library.json has ${problems.length} problem(s); run npm run eval:validate`)
        process.exit(1)
    }
    const heldOut = JSON.parse(readFileSync(join(__dirname, "fixtures", "held-out.json"), "utf8")) as HeldOut
    const highlights = lib.highlights
    const judged = loadJudgments()

    console.warn(
        `[${pair.name}] embedding ${highlights.length} highlights across ` +
            `${STRATEGIES.length} strategies + ${BM25_ARMS.length} bm25 arms...`,
    )
    const chunkTexts: string[] = []
    for (const s of STRATEGIES) for (const h of highlights) chunkTexts.push(...s.chunks(h))
    const questionTexts = highlights.flatMap((h) => h.questions.map((q) => q.q))
    const heldOutTexts = heldOut.questions.map((q) => q.q)
    const vectors = await embedAll(pair.document, chunkTexts, "documents")
    const queryVectors = await embedAll(pair.query, [...questionTexts, ...heldOutTexts], "queries")

    const index = Bm25Index.build(highlights)
    const embArms = STRATEGIES.map((st) => embeddingArm(st, highlights, vectors))
    const byName = new Map(embArms.map((a) => [a.name, a]))
    const arms: Arm[] = [
        ...embArms,
        ...bm25Arms(index, highlights),
        // The hybrid `search()` would ship (E4 + E1 fused), and the same fusion without the
        // schema migration — to price what the second vector column actually buys.
        fusionArm(byName.get("context-max")!, "bm25-or", index, highlights),
        fusionArm(byName.get("whole")!, "bm25-or", index, highlights),
        fusionArm(byName.get("context-max")!, "bm25-or", index, highlights, { bmTop: 3 }),
        fusionArm(byName.get("context-max")!, "bm25-or", index, highlights, { embWeight: 3 }),
    ]

    const overall = new Map<string, Row>()
    const byType = new Map<string, Map<QuestionType, Row>>()
    const byBucket = new Map<string, Map<string, Row>>()
    const held = new Map<string, Row>()

    for (const s of arms) {
        overall.set(s.name, emptyRow())
        byType.set(
            s.name,
            new Map<QuestionType, Row>([
                ["lexical", emptyRow()],
                ["paraphrase", emptyRow()],
                ["oblique", emptyRow()],
            ]),
        )
        byBucket.set(
            s.name,
            new Map<string, Row>([
                ["1", emptyRow()],
                ["2-3", emptyRow()],
                ["4+", emptyRow()],
            ]),
        )
        held.set(s.name, emptyRow())

        for (const h of highlights) {
            const bucket = lengthBucket(h.text)
            for (const q of h.questions) {
                const rel = resolveRelevance(h, q, judged).ids
                const scored = s.rank(q.q, queryVectors.get(q.q)!)
                addObservation(overall.get(s.name)!, scored, h.id, rel)
                addObservation(byType.get(s.name)!.get(q.type)!, scored, h.id, rel)
                addObservation(byBucket.get(s.name)!.get(bucket)!, scored, h.id, rel)
            }
        }
        for (const q of heldOut.questions) {
            const scored = s.rank(q.q, queryVectors.get(q.q)!)
            addObservation(held.get(s.name)!, scored, q.goldId, new Set([q.goldId]))
        }
    }

    console.log(`\n## Overall — ${pair.name} (${highlights.length} highlights, ${highlights.length * 3} questions)\n`)
    console.log(table(HEAD, arms.map((s) => [s.name, s.channel, ...summarise(overall.get(s.name)!)])))
    console.log(
        "\n> **separation is comparable WITHIN a channel only.** Embedding arms score in cosine\n" +
            "> units (0..1); bm25 arms score in raw BM25 units, which are unbounded. A bm25\n" +
            "> separation of 4.0 is not 20x better than an embedding separation of 0.2 — the two\n" +
            "> numbers are in different scales. Compare embedding-to-embedding and bm25-to-bm25.",
    )

    let judgedCount = 0
    let multiCount = 0
    for (const h of highlights) {
        for (const q of h.questions) {
            const r = resolveRelevance(h, q, judged)
            if (r.from === "judged") judgedCount++
            if (r.ids.size > 1) multiCount++
        }
    }
    const totalQ = highlights.length * 3
    const multi = multiCount > totalQ * 0.1
    console.log(`\n## Context quality @${CONTEXT_K} (what \`ask()\` would send the LLM)\n`)
    console.log(
        `> relevance: ${judgedCount}/${totalQ} questions from pooled judgements, ` +
            `${totalQ - judgedCount} from hand annotation. ` +
            `${multiCount} (${((100 * multiCount) / totalQ).toFixed(1)}%) have more than one relevant passage.\n`,
    )
    if (!multi) {
        console.log(
            "> WARNING: too few questions have multiple relevant passages, so ContextRecall@K is\n" +
                "> effectively identical to Recall@K and AveragePrecision@K to reciprocal rank — with a\n" +
                "> single relevant passage, CtxPrec@K is just recall/K. Treat these three columns as\n" +
                "> uninformative until pooled judging has run. Reported anyway so the degenerate case\n" +
                "> is visible rather than silently misleading.\n",
        )
    }
    console.log(
        table(
            ["arm", "channel", `CtxPrec@${CONTEXT_K}`, `CtxRecall@${CONTEXT_K}`, `AP@${CONTEXT_K}`, "n"],
            arms.map((s) => {
                const r = overall.get(s.name)!
                return [s.name, s.channel, fmt(meanOf(r.cp)), fmt(meanOf(r.cr)), fmt(meanOf(r.ap)), String(r.ranks.length)]
            }),
        ),
    )

    for (const type of ["lexical", "paraphrase", "oblique"] as QuestionType[]) {
        console.log(`\n## ${type} questions\n`)
        console.log(table(HEAD, arms.map((s) => [s.name, s.channel, ...summarise(byType.get(s.name)!.get(type)!)])))
    }

    for (const bucket of ["1", "2-3", "4+"]) {
        console.log(`\n## highlights of ${bucket} sentence(s)\n`)
        console.log(table(HEAD, arms.map((s) => [s.name, s.channel, ...summarise(byBucket.get(s.name)!.get(bucket)!)])))
    }

    console.log(`\n## Held-out (${heldOut.questions.length} blind-written questions)\n`)
    if (heldOut.questions.length === 0) {
        console.log("Not yet written. See Task 11 Step 6 — 20 questions written blind from passages alone.")
    } else {
        console.log(table(HEAD, arms.map((s) => [s.name, s.channel, ...summarise(held.get(s.name)!)])))
    }

    if (process.argv.includes("--audit")) audit(highlights, vectors)
    index.close()
}

main().catch((e) => {
    console.error(e)
    process.exit(1)
})
