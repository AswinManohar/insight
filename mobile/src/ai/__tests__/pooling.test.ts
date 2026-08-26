import { EMBEDDING_DIM, meanPool } from "../pooling"

describe("meanPool", () => {
    it("averages the token vectors then L2-normalises", () => {
        // two tokens, dim 2: [3,0] and [1,0] -> mean [2,0] -> normalised [1,0]
        const v = meanPool(new Float32Array([3, 0, 1, 0]), 2, 2)
        expect(Array.from(v)).toEqual([1, 0])
    })

    it("really averages rather than summing", () => {
        // [1,1] and [-1,1] -> mean [0,1] -> normalised [0,1]
        const v = meanPool(new Float32Array([1, 1, -1, 1]), 2, 2)
        expect(v[0]).toBeCloseTo(0, 6)
        expect(v[1]).toBeCloseTo(1, 6)
    })

    it("returns a vector of the requested dimension", () => {
        expect(meanPool(new Float32Array(3 * 4), 3, 4)).toHaveLength(4)
    })

    it("rejects a buffer that is not seqLen * dim long", () => {
        expect(() => meanPool(new Float32Array(5), 2, 3)).toThrow(/2 x 3/)
    })

    it("declares the model's hidden size", () => {
        expect(EMBEDDING_DIM).toBe(384)
    })
})
