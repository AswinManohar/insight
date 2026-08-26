import {
    averagePrecisionAtK,
    contextPrecisionAtK,
    contextRecallAtK,
    mrr,
    rankOf,
    recallAtK,
    separation,
    topK,
} from "../metrics"

describe("rankOf", () => {
    it("returns the 1-based rank after sorting by score descending", () => {
        const scored = [
            { id: "a", score: 0.1 },
            { id: "b", score: 0.9 },
            { id: "c", score: 0.5 },
        ]
        expect(rankOf(scored, "b")).toBe(1)
        expect(rankOf(scored, "c")).toBe(2)
        expect(rankOf(scored, "a")).toBe(3)
    })

    it("returns 0 when the gold id is not in the list at all", () => {
        expect(rankOf([{ id: "a", score: 1 }], "z")).toBe(0)
    })

    it("breaks ties pessimistically so a strategy cannot win by tying", () => {
        const scored = [
            { id: "a", score: 0.5 },
            { id: "gold", score: 0.5 },
            { id: "c", score: 0.5 },
        ]
        expect(rankOf(scored, "gold")).toBe(3)
    })
})

describe("recallAtK", () => {
    it("is the fraction of questions whose gold ranked within k", () => {
        expect(recallAtK([1, 2, 6, 0], 5)).toBeCloseTo(0.5)
        expect(recallAtK([1, 2, 6, 0], 1)).toBeCloseTo(0.25)
    })

    it("ignores rank 0 (gold absent) rather than counting it as a hit", () => {
        expect(recallAtK([0, 0], 5)).toBe(0)
    })

    it("is 0 for no questions", () => {
        expect(recallAtK([], 5)).toBe(0)
    })
})

describe("mrr", () => {
    it("averages the reciprocal ranks", () => {
        expect(mrr([1, 2, 4])).toBeCloseTo((1 + 0.5 + 0.25) / 3, 6)
    })

    it("contributes 0 for a gold that never appeared", () => {
        expect(mrr([1, 0])).toBeCloseTo(0.5, 6)
    })

    it("is 0 for no questions", () => {
        expect(mrr([])).toBe(0)
    })
})

describe("topK", () => {
    it("returns ids best-first", () => {
        expect(
            topK(
                [
                    { id: "a", score: 0.1 },
                    { id: "b", score: 0.9 },
                ],
                5,
            ),
        ).toEqual(["b", "a"])
    })

    it("treats score <= 0 as not retrieved", () => {
        // BM25 arms densify to every highlight with 0 for non-matches; those are not hits.
        expect(
            topK(
                [
                    { id: "a", score: 0 },
                    { id: "b", score: 0.5 },
                    { id: "c", score: -1 },
                ],
                5,
            ),
        ).toEqual(["b"])
    })

    it("truncates to k", () => {
        expect(
            topK(
                [
                    { id: "a", score: 3 },
                    { id: "b", score: 2 },
                    { id: "c", score: 1 },
                ],
                2,
            ),
        ).toEqual(["a", "b"])
    })
})

describe("contextRecallAtK", () => {
    const R = new Set(["x", "y", "z"])

    it("is the fraction of relevant items inside the top k", () => {
        expect(contextRecallAtK(["x", "q", "y"], R, 3)).toBeCloseTo(2 / 3, 6)
    })

    it("ignores relevant items ranked past k", () => {
        expect(contextRecallAtK(["q", "q", "q", "x"], R, 3)).toBe(0)
    })

    it("collapses to recall@k when there is exactly one relevant item", () => {
        const one = new Set(["x"])
        expect(contextRecallAtK(["q", "x"], one, 5)).toBe(1)
        expect(contextRecallAtK(["q", "x"], one, 1)).toBe(0)
    })

    it("is 0 when nothing is marked relevant", () => {
        expect(contextRecallAtK(["x"], new Set(), 5)).toBe(0)
    })
})

describe("contextPrecisionAtK", () => {
    it("divides by k, so padding the top k with noise costs you", () => {
        expect(contextPrecisionAtK(["x", "q", "q", "q"], new Set(["x"]), 4)).toBeCloseTo(0.25, 6)
    })

    it("is 1 when every one of the top k is relevant", () => {
        expect(contextPrecisionAtK(["x", "y"], new Set(["x", "y"]), 2)).toBe(1)
    })

    it("counts a short retrieval against you at that k", () => {
        // Only one item retrieved, k = 5 -> 1/5. This is the standard definition and it is what
        // makes precision comparable across arms that retrieve different numbers of things.
        expect(contextPrecisionAtK(["x"], new Set(["x"]), 5)).toBeCloseTo(0.2, 6)
    })

    it("is 0 for k <= 0", () => {
        expect(contextPrecisionAtK(["x"], new Set(["x"]), 0)).toBe(0)
    })
})

describe("averagePrecisionAtK", () => {
    it("rewards relevant items ranked earlier", () => {
        const R = new Set(["x", "y"])
        const early = averagePrecisionAtK(["x", "y", "q", "q"], R, 4)
        const late = averagePrecisionAtK(["q", "q", "x", "y"], R, 4)
        expect(early).toBeGreaterThan(late)
        expect(early).toBe(1)
    })

    it("equals reciprocal rank when there is exactly one relevant item", () => {
        expect(averagePrecisionAtK(["q", "x"], new Set(["x"]), 5)).toBeCloseTo(0.5, 6)
    })

    it("is 0 when nothing relevant is retrieved", () => {
        expect(averagePrecisionAtK(["q", "q"], new Set(["x"]), 5)).toBe(0)
    })

    it("is 0 when nothing is marked relevant", () => {
        expect(averagePrecisionAtK(["x"], new Set(), 5)).toBe(0)
    })
})

describe("separation", () => {
    it("is mean(gold) minus mean(best non-gold)", () => {
        expect(
            separation([
                { gold: 0.8, topOther: 0.5 },
                { gold: 0.6, topOther: 0.5 },
            ]),
        ).toBeCloseTo(0.2, 6)
    })

    it("goes negative when the best distractor beats the gold on average", () => {
        expect(separation([{ gold: 0.3, topOther: 0.7 }])).toBeCloseTo(-0.4, 6)
    })

    it("is 0 for no rows", () => {
        expect(separation([])).toBe(0)
    })
})
