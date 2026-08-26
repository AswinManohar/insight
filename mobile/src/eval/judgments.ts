import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { EvalHighlight, EvalQuestion } from "./fixture"
import { relevantSet } from "./fixture"

/**
 * Pooled relevance judgements, kept OUT of library.json on purpose.
 *
 * The library is the frozen record of what was authored. Judgements are a separate, revisable
 * artifact produced by a judge over the retrieval pools — a different kind of claim, with
 * different reliability, and one we may well redo. Merging them into the fixture would erase
 * that distinction and make a machine-generated annotation indistinguishable from a
 * hand-written one.
 */

export interface JudgmentFile {
    judgments: Record<string, string[]>
}

/** Must match `questionId` in pool.ts — `<highlightId>::<questionType>`. */
export function questionKey(h: EvalHighlight, q: EvalQuestion): string {
    return `${h.id}::${q.type}`
}

export function judgmentsDir(): string {
    return join(__dirname, "fixtures", "judgments")
}

/** Every judgement on disk, keyed by `<highlightId>::<type>`. Empty when none have been made. */
export function loadJudgments(): Map<string, Set<string>> {
    const dir = judgmentsDir()
    const out = new Map<string, Set<string>>()
    if (!existsSync(dir)) return out
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        const parsed = JSON.parse(readFileSync(join(dir, f), "utf8")) as JudgmentFile
        for (const [k, ids] of Object.entries(parsed.judgments)) out.set(k, new Set(ids))
    }
    return out
}

export type RelevanceSource = "judged" | "authored"

export interface Relevance {
    ids: Set<string>
    from: RelevanceSource
}

/**
 * The relevance set to score against.
 *
 * A judged set wins over the hand-authored one — it saw the actual retrieval pool rather than
 * only the passages from its own source, so it can find cross-source relevance the author never
 * had in front of them. The gold is unioned back in unconditionally: a judge that misses it
 * would otherwise make the question unscoreable, and "did we retrieve the passage this question
 * was written for" must stay answerable regardless of what the judge thought.
 */
export function resolveRelevance(
    h: EvalHighlight,
    q: EvalQuestion,
    judged: Map<string, Set<string>>,
): Relevance {
    const j = judged.get(questionKey(h, q))
    if (j === undefined) return { ids: relevantSet(h, q), from: "authored" }
    return { ids: new Set([...j, h.id]), from: "judged" }
}
