import type { Scored } from "./metrics"

/**
 * Reciprocal-rank fusion (Cormack et al. 2009): score(d) = sum over rankings of 1/(K + rank).
 *
 * The eval measured the embedding and keyword channels separately, but what ships is a hybrid —
 * and the two are strongly complementary (bm25-or is perfect on lexical questions and useless on
 * oblique; embeddings are the inverse). RRF combines them on RANKS, not scores, which sidesteps
 * the incomparable-units problem the report warns about: cosine lives in 0..1, BM25 is
 * unbounded, and any weighted sum of the two is an arbitrary unit conversion. Ranks need none.
 *
 * K damps the head of each ranking so one channel's #1 cannot steamroll broad agreement lower
 * down. 60 is the paper's value and the near-universal default; it is not tuned here.
 */
export const RRF_K = 60

/**
 * Fuse rank-ordered id lists over the whole corpus.
 *
 * A document absent from a ranking contributes nothing from it — for BM25 that is the honest
 * treatment of "the keyword channel never matched this", and it must NOT be densified to a
 * bottom rank first, which would hand every non-hit a spurious 1/(K+n) share. A document in no
 * ranking at all scores 0, which `topK` already treats as "not retrieved".
 */
export function rrfFuse(rankings: string[][], allIds: string[], k: number = RRF_K): Scored[] {
    const acc = new Map<string, number>()
    for (const ranking of rankings) {
        for (let i = 0; i < ranking.length; i++) {
            acc.set(ranking[i], (acc.get(ranking[i]) ?? 0) + 1 / (k + i + 1))
        }
    }
    return allIds.map((id) => ({ id, score: acc.get(id) ?? 0 }))
}

/** Scored list → rank-ordered ids, ties broken by id so fusion is deterministic. */
export function toRanking(scored: Scored[]): string[] {
    return [...scored].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map((s) => s.id)
}
