import { BM25_ARMS, Bm25Index, buildFtsQuery } from "../bm25"
import type { EvalHighlight } from "../fixture"

function h(id: string, text: string, over: Partial<EvalHighlight> = {}): EvalHighlight {
    return {
        id,
        slug: "walden",
        source: "Walden",
        author: "Henry David Thoreau",
        kind: "book",
        text,
        note: "",
        tags: ["solitude"],
        summary: "A summary.",
        chapter: "",
        questions: [
            { type: "lexical", q: "a" },
            { type: "paraphrase", q: "b" },
            { type: "oblique", q: "c" },
        ],
        ...over,
    }
}

describe("buildFtsQuery", () => {
    it("and-prefix reproduces today's production query", () => {
        expect(buildFtsQuery("quiet desperation", "and-prefix")).toBe("quiet* desperation*")
    })

    it("or-stopped strips stopwords and ORs the rest", () => {
        expect(buildFtsQuery("is there anything about quiet desperation?", "or-stopped")).toBe(
            "quiet OR desperation",
        )
    })

    it("strips characters that would break the FTS5 MATCH parser", () => {
        // An unescaped quote or a bare '?' is a syntax error inside MATCH.
        expect(buildFtsQuery('what about "crab" computers?', "or-stopped")).toBe("crab OR computers")
        expect(buildFtsQuery('he said "no"', "and-prefix")).toBe("he* said* no*")
    })

    it("returns an empty string when nothing survives, rather than invalid syntax", () => {
        expect(buildFtsQuery("is there any of the", "or-stopped")).toBe("")
        expect(buildFtsQuery("???", "and-prefix")).toBe("")
    })
})

describe("Bm25Index", () => {
    const corpus = [
        h("w-01", "The mass of men lead lives of quiet desperation."),
        h("w-02", "The best time to plant a tree was twenty years ago.", { tags: ["patience"] }),
        h("w-03", "Simplicity, simplicity, simplicity!", {
            note: "I reread this whenever my desk is buried.",
            summary: "A plea to strip everything back to essentials.",
        }),
    ]
    let index: Bm25Index
    beforeAll(() => {
        index = Bm25Index.build(corpus)
    })
    afterAll(() => index.close())

    const arm = (name: string) => {
        const a = BM25_ARMS.find((x) => x.name === name)
        if (a === undefined) throw new Error(`no arm ${name}`)
        return a
    }

    it("ranks a lexical query onto the right passage", () => {
        const r = index.rank("quiet desperation", arm("bm25-or"))
        expect(r[0].id).toBe("w-01")
    })

    it("returns higher scores for better matches", () => {
        const r = index.rank("quiet desperation", arm("bm25-or"))
        expect(r[0].score).toBeGreaterThan(0)
        for (let i = 1; i < r.length; i++) expect(r[i - 1].score).toBeGreaterThanOrEqual(r[i].score)
    })

    it("returns nothing for a query sharing no terms — the ceiling on first-stage recall", () => {
        expect(index.rank("people putting up with the life they never picked", arm("bm25-or"))).toEqual([])
    })

    it("and-prefix loses a natural-language question that or-stopped finds", () => {
        const q = "is there anything about quiet desperation?"
        expect(index.rank(q, arm("keyword-boolean-and"))).toEqual([])
        expect(index.rank(q, arm("bm25-or"))[0].id).toBe("w-01")
    })

    it("keyword-boolean-and gives every hit the same score", () => {
        const r = index.rank("simplicity", arm("keyword-boolean-and"))
        expect(r.length).toBeGreaterThan(0)
        for (const x of r) expect(x.score).toBe(1)
    })

    it("matches the note and summary columns, not just the passage", () => {
        expect(index.rank("desk buried", arm("bm25-or"))[0].id).toBe("w-03")
        expect(index.rank("essentials", arm("bm25-or"))[0].id).toBe("w-03")
    })

    it("survives a query that reduces to nothing", () => {
        expect(index.rank("is there any of the", arm("bm25-or"))).toEqual([])
    })
})
