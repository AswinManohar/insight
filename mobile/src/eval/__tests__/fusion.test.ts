import { RRF_K, rrfFuse, toRanking } from "../fusion"

const ids = ["a", "b", "c", "d"]

describe("rrfFuse", () => {
    it("ranks agreement above a single channel's favourite", () => {
        // b is #2 in both rankings; a and c are each #1 in one and absent from the other.
        const fused = rrfFuse([["a", "b"], ["c", "b"]], ids)
        const byId = new Map(fused.map((s) => [s.id, s.score]))
        expect(byId.get("b")!).toBeGreaterThan(byId.get("a")!)
        expect(byId.get("a")).toBeCloseTo(1 / (RRF_K + 1))
        expect(byId.get("b")).toBeCloseTo(2 / (RRF_K + 2))
    })

    it("gives a document in no ranking a score of exactly 0, so topK treats it as not retrieved", () => {
        const fused = rrfFuse([["a"]], ids)
        expect(fused.find((s) => s.id === "d")!.score).toBe(0)
    })

    it("does not densify: absence from one ranking contributes nothing from it", () => {
        // a appears only in the first ranking; its score must be exactly one term.
        const fused = rrfFuse([["a", "b"], ["b", "c"]], ids)
        expect(fused.find((s) => s.id === "a")!.score).toBeCloseTo(1 / (RRF_K + 1))
    })

    it("returns every corpus id exactly once, in corpus order", () => {
        expect(rrfFuse([["b"]], ids).map((s) => s.id)).toEqual(ids)
    })
})

describe("toRanking", () => {
    it("orders by score descending", () => {
        expect(toRanking([{ id: "a", score: 0.1 }, { id: "b", score: 0.9 }])).toEqual(["b", "a"])
    })
    it("breaks ties by id so fusion is deterministic", () => {
        expect(toRanking([{ id: "b", score: 0.5 }, { id: "a", score: 0.5 }])).toEqual(["a", "b"])
    })
})
