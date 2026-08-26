/** Retrieval metrics. Pure; no embedder, no fixture, no I/O. */

export interface Scored {
    id: string
    score: number
}

export interface SeparationRow {
    /** The gold highlight's score for this question. */
    gold: number
    /** The best score any non-gold highlight got for this question. */
    topOther: number
}

/**
 * 1-based rank of `goldId` once `scored` is sorted by score descending; 0 if it is absent.
 * Ties are broken *against* the gold — a strategy that gives everything the same score should
 * score badly, not accidentally well.
 */
export function rankOf(scored: Scored[], goldId: string): number {
    const gold = scored.find((s) => s.id === goldId)
    if (gold === undefined) return 0
    let better = 0
    for (const s of scored) {
        if (s.id === goldId) continue
        if (s.score >= gold.score) better++
    }
    return better + 1
}

/** Fraction of questions whose gold highlight ranked within the top `k`. */
export function recallAtK(ranks: number[], k: number): number {
    if (ranks.length === 0) return 0
    let hits = 0
    for (const r of ranks) if (r >= 1 && r <= k) hits++
    return hits / ranks.length
}

/** Mean reciprocal rank; a gold that never appeared contributes 0. */
export function mrr(ranks: number[]): number {
    if (ranks.length === 0) return 0
    let total = 0
    for (const r of ranks) if (r >= 1) total += 1 / r
    return total / ranks.length
}

/** Ids in rank order, best first. Score ≤ 0 means "not retrieved" and is excluded — without
 *  this, BM25 arms (densified to every highlight with 0 for non-matches) would count non-matches
 *  as retrievals and their precision would be meaningless. */
export function topK(scored: Scored[], k: number): string[] {
    return [...scored]
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, k)
        .map((s) => s.id)
}

/**
 * |R ∩ retrieved@K| / |R| — of everything that WOULD have answered the question, how much did
 * we surface? Degenerates to recallAtK when |R| = 1, which is why it only earns its place once
 * the fixture carries multi-valued relevance.
 */
export function contextRecallAtK(retrieved: string[], relevant: Set<string>, k: number): number {
    if (relevant.size === 0) return 0
    let hits = 0
    for (const id of retrieved.slice(0, k)) if (relevant.has(id)) hits++
    return hits / relevant.size
}

/**
 * |R ∩ retrieved@K| / K — of what we put in front of the reader (or sent to the LLM), how much
 * deserved to be there? This is the only metric here that punishes padding the top K with noise.
 */
export function contextPrecisionAtK(retrieved: string[], relevant: Set<string>, k: number): number {
    if (k <= 0) return 0
    let hits = 0
    for (const id of retrieved.slice(0, k)) if (relevant.has(id)) hits++
    return hits / k
}

/**
 * Average precision @K — the ranked form of context precision. Rewards relevant items appearing
 * EARLY, not merely inside K, so two arms with identical Precision@K are still separable.
 */
export function averagePrecisionAtK(retrieved: string[], relevant: Set<string>, k: number): number {
    if (relevant.size === 0) return 0
    let hits = 0
    let sum = 0
    const top = retrieved.slice(0, k)
    for (let i = 0; i < top.length; i++) {
        if (relevant.has(top[i])) {
            hits++
            sum += hits / (i + 1)
        }
    }
    return sum / Math.min(relevant.size, k)
}

/**
 * mean(gold score) − mean(best non-gold score).
 *
 * Max-pooling lifts every score, noise included. Recall alone would reward that; this is the
 * number that catches it — a strategy can improve recall while shrinking separation, which
 * means it is winning by luck rather than by discriminating.
 */
export function separation(rows: SeparationRow[]): number {
    if (rows.length === 0) return 0
    let gold = 0
    let other = 0
    for (const r of rows) {
        gold += r.gold
        other += r.topOther
    }
    return (gold - other) / rows.length
}
