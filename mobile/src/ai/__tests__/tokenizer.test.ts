import { readFileSync } from "node:fs"
import { MAX_TOKENS, basicTokenize, buildVocab, encode } from "../tokenizer"
import { vocabTxtPath } from "../../eval/modelPaths"
import parity from "./fixtures/tokenizer-parity.json"

function loadVocab() {
    const lines = readFileSync(vocabTxtPath(), "utf8").split("\n")
    if (lines[lines.length - 1] === "") lines.pop()
    return buildVocab(lines)
}

describe("basicTokenize", () => {
    it("lowercases, strips accents and splits punctuation off words", () => {
        expect(basicTokenize("Naïve, café!")).toEqual(["naive", ",", "cafe", "!"])
    })

    it("collapses every kind of whitespace", () => {
        expect(basicTokenize("a \t\n  b")).toEqual(["a", "b"])
    })

    it("gives CJK characters their own tokens", () => {
        expect(basicTokenize("道可道 ok")).toEqual(["道", "可", "道", "ok"])
    })

    it("returns nothing for blank input", () => {
        expect(basicTokenize("   ")).toEqual([])
    })
})

describe("buildVocab", () => {
    it("maps each token to its line index", () => {
        const v = buildVocab(["[PAD]", "a", "##b"])
        expect(v.get("[PAD]")).toBe(0)
        expect(v.get("##b")).toBe(2)
    })
})

describe("encode", () => {
    const vocab = loadVocab()

    it("has the vocabulary the pinned config declares", () => {
        expect(vocab.size).toBe(30522)
        expect(vocab.get("[CLS]")).toBe(101)
        expect(vocab.get("[SEP]")).toBe(102)
        expect(vocab.get("[UNK]")).toBe(100)
    })

    it.each(parity.cases)("matches transformers.js on $text", ({ text, ids }) => {
        expect(encode(vocab, text)).toEqual(ids)
    })

    it("wraps every sequence in [CLS] ... [SEP]", () => {
        const ids = encode(vocab, "hello")
        expect(ids[0]).toBe(101)
        expect(ids[ids.length - 1]).toBe(102)
    })

    it("falls back to [UNK] for a word longer than 100 characters", () => {
        expect(encode(vocab, "z".repeat(101))).toEqual([101, 100, 102])
    })

    it("truncates to MAX_TOKENS and still closes with [SEP]", () => {
        const long = "solitude ".repeat(400)
        const ids = encode(vocab, long)
        expect(ids).toHaveLength(MAX_TOKENS)
        expect(ids[0]).toBe(101)
        expect(ids[MAX_TOKENS - 1]).toBe(102)
    })
})
