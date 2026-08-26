import { cosine } from "../../data/vectors"
import { symmetricPair, truncateTo } from "../embedderPair"
import { isModelPresent } from "../modelPaths"
import { createNodeEmbedder } from "../nodeEmbedder"

const withModel = isModelPresent() ? describe : describe.skip
if (!isModelPresent()) {
    console.warn("nodeEmbedder tests skipped: run `npm run models:fetch` to enable them")
}

describe("symmetricPair", () => {
    it("uses the same embedder for queries and documents", async () => {
        const e = { embed: async () => new Float32Array([1, 0]) }
        const pair = symmetricPair("minilm", e)
        expect(pair.query).toBe(e)
        expect(pair.document).toBe(e)
        expect(pair.name).toBe("minilm")
    })
})

describe("truncateTo", () => {
    it("keeps the first N components and re-normalises", () => {
        const v = truncateTo(new Float32Array([3, 4, 100, 100]), 2)
        expect(v).toHaveLength(2)
        expect(v[0]).toBeCloseTo(0.6, 6)
        expect(v[1]).toBeCloseTo(0.8, 6)
    })

    it("is a no-op when the request is not smaller", () => {
        const v = new Float32Array([1, 0])
        expect(truncateTo(v, 2)).toBe(v)
        expect(truncateTo(v, 99)).toBe(v)
    })
})

withModel("createNodeEmbedder", () => {
    jest.setTimeout(60_000)

    it("returns a 384-dim L2-normalised vector", async () => {
        const e = await createNodeEmbedder()
        const v = await e.embed("The mass of men lead lives of quiet desperation.")
        expect(v).toHaveLength(384)
        expect(cosine(v, v)).toBeCloseTo(1, 5)
    })

    it("is deterministic", async () => {
        const e = await createNodeEmbedder()
        const a = await e.embed("Solitude is not the same as loneliness.")
        const b = await e.embed("Solitude is not the same as loneliness.")
        expect(cosine(a, b)).toBeCloseTo(1, 6)
    })

    it("puts a paraphrase closer than an unrelated sentence", async () => {
        const e = await createNodeEmbedder()
        const q = await e.embed("what did he say about living without meaning?")
        const gold = await e.embed("The mass of men lead lives of quiet desperation.")
        const noise = await e.embed("The cat sat on the mat.")
        expect(cosine(q, gold)).toBeGreaterThan(cosine(q, noise))
    })

    it("matches the reference embedding for a pinned sentence", async () => {
        // Guards the whole chain — tokenizer, dtype selection, pooling, normalisation. Measured
        // against transformers.js's own feature-extraction pipeline during planning.
        const e = await createNodeEmbedder()
        const v = await e.embed("The mass of men lead lives of quiet desperation.")
        expect(v[0]).toBeCloseTo(0.0593886, 5)
        expect(v[1]).toBeCloseTo(0.011183, 5)
        expect(v[2]).toBeCloseTo(0.0308812, 5)
    })
})
