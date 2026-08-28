import { cluster, cosine, fromBytes, normalize, toBytes } from "../vectors"

describe("Vectors", () => {
    it("roundTrip", () => {
        const v = new Float32Array([0.1, -2, 3.5])
        expect(Array.from(fromBytes(toBytes(v)))).toEqual(Array.from(v))
    })

    it("cosineOfNormalised", () => {
        const a = normalize(new Float32Array([1, 0]))
        const b = normalize(new Float32Array([1, 1]))
        expect(cosine(a, b)).toBeCloseTo(0.7071, 3)
    })

    it("normalize returns the input unchanged for a near-zero vector", () => {
        const v = new Float32Array([0, 0, 0])
        expect(normalize(v)).toBe(v)
    })

    it("cosine returns 0 for vectors of mismatched length", () => {
        expect(cosine(new Float32Array([1, 0]), new Float32Array([1, 0, 0]))).toBe(0)
    })

    it("clustersSimilarItems", () => {
        const items: Array<[number, Float32Array]> = [
            [1, normalize(new Float32Array([1, 0, 0]))],
            [2, normalize(new Float32Array([0.95, 0.05, 0]))],
            [3, normalize(new Float32Array([0, 1, 0]))],
            [4, normalize(new Float32Array([0, 0.9, 0.1]))],
            [5, normalize(new Float32Array([0, 0, 1]))],
        ]
        const c = cluster(items, 0.8)
        expect(c.length).toBe(3)
        expect(new Set(c[0])).toEqual(new Set([1, 2]))
        expect(new Set(c[1])).toEqual(new Set([3, 4]))
    })
})
