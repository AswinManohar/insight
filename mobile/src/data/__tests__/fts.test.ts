import { ftsAllQuery, ftsAnyQuery, ftsTokens } from "../fts"

describe("fts query construction", () => {
    it("tokenizes to [a-z0-9] so punctuation can never reach FTS5's parser", () => {
        expect(ftsTokens(`"crab computers?" (maybe)`)).toEqual(["crab", "computers", "maybe"])
        expect(ftsTokens("(")).toEqual([])
    })

    it("ANDs every term with a prefix — exact-lookup semantics, stopwords included", () => {
        expect(ftsAllQuery("the mass of men")).toBe("the* mass* of* men*")
        expect(ftsAllQuery("(")).toBe("")
    })

    it("ORs only the content terms, so one missing word no longer empties the channel", () => {
        expect(ftsAnyQuery("people quietly putting up with their lives")).toBe(
            "people* OR quietly* OR putting* OR lives*",
        )
    })

    it("returns '' when a query is nothing but stopwords", () => {
        expect(ftsAnyQuery("what is it about")).toBe("")
    })
})
