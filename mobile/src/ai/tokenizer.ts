/**
 * BERT WordPiece tokenizer for all-MiniLM-L6-v2, in pure TypeScript.
 *
 * Node (the eval harness) and the device (onnxEmbedder) must produce byte-identical token ids
 * or every retrieval number we measure off-device is fiction. Rather than trust two different
 * tokenizer implementations to agree, both call this one. It takes the vocabulary as an
 * argument and touches no filesystem, so it stays importable under Jest and under Hermes.
 *
 * Held to transformers.js's BertTokenizer by src/ai/__tests__/fixtures/tokenizer-parity.json.
 */

export type Vocab = Map<string, number>

const UNK = "[UNK]"
const CLS = "[CLS]"
const SEP = "[SEP]"

/**
 * Sequence length cap, INCLUDING [CLS] and [SEP]. 256 rather than the tokenizer's declared
 * 512 because sentence-transformers trains and serves all-MiniLM-L6-v2 at max_seq_length=256;
 * anything past that was never seen with meaningful position embeddings.
 */
export const MAX_TOKENS = 256

/** `tokens[i]` is the token with id `i` — the layout of both vocab.txt and models/vocab.json. */
export function buildVocab(tokens: string[]): Vocab {
    const v: Vocab = new Map()
    for (let i = 0; i < tokens.length; i++) v.set(tokens[i], i)
    return v
}

function isControl(c: string): boolean {
    if (c === "\t" || c === "\n" || c === "\r") return false
    return /\p{Cc}|\p{Cf}/u.test(c)
}

function isWhitespace(c: string): boolean {
    return c === " " || c === "\t" || c === "\n" || c === "\r" || /\p{Zs}/u.test(c)
}

function isPunct(c: string): boolean {
    const cp = c.codePointAt(0)!
    // BERT treats the ASCII symbol ranges as punctuation even where Unicode calls them symbols.
    if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) {
        return true
    }
    return /\p{P}/u.test(c)
}

function isChinese(cp: number): boolean {
    return (
        (cp >= 0x4e00 && cp <= 0x9fff) ||
        (cp >= 0x3400 && cp <= 0x4dbf) ||
        (cp >= 0x20000 && cp <= 0x2a6df) ||
        (cp >= 0x2a700 && cp <= 0x2b73f) ||
        (cp >= 0x2b740 && cp <= 0x2b81f) ||
        (cp >= 0x2b820 && cp <= 0x2ceaf) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0x2f800 && cp <= 0x2fa1f)
    )
}

/** Clean, lowercase, strip accents, isolate CJK characters and split punctuation into tokens. */
export function basicTokenize(text: string): string[] {
    let cleaned = ""
    for (const c of text) {
        const cp = c.codePointAt(0)!
        if (cp === 0 || cp === 0xfffd || isControl(c)) continue
        if (isWhitespace(c)) {
            cleaned += " "
            continue
        }
        if (isChinese(cp)) {
            cleaned += ` ${c} `
            continue
        }
        cleaned += c
    }
    const out: string[] = []
    for (const raw of cleaned.split(/\s+/)) {
        if (raw === "") continue
        const lowered = raw.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
        let cur = ""
        for (const c of lowered) {
            if (isPunct(c)) {
                if (cur !== "") {
                    out.push(cur)
                    cur = ""
                }
                out.push(c)
            } else {
                cur += c
            }
        }
        if (cur !== "") out.push(cur)
    }
    return out
}

/** Greedy longest-match-first WordPiece. Returns [UNK] for anything it cannot cover. */
function wordpiece(vocab: Vocab, token: string): string[] {
    const chars = Array.from(token)
    if (chars.length > 100) return [UNK]
    const pieces: string[] = []
    let start = 0
    while (start < chars.length) {
        let end = chars.length
        let found: string | null = null
        while (start < end) {
            const piece = (start > 0 ? "##" : "") + chars.slice(start, end).join("")
            if (vocab.has(piece)) {
                found = piece
                break
            }
            end--
        }
        if (found === null) return [UNK]
        pieces.push(found)
        start = end
    }
    return pieces
}

/** `[CLS] … [SEP]` token ids, truncated to `maxTokens` with [SEP] always last. */
export function encode(vocab: Vocab, text: string, maxTokens: number = MAX_TOKENS): number[] {
    const cls = vocab.get(CLS)!
    const sep = vocab.get(SEP)!
    const unk = vocab.get(UNK)!
    const ids: number[] = [cls]
    const budget = maxTokens - 2
    outer: for (const token of basicTokenize(text)) {
        for (const piece of wordpiece(vocab, token)) {
            if (ids.length - 1 >= budget) break outer
            ids.push(vocab.get(piece) ?? unk)
        }
    }
    ids.push(sep)
    return ids
}
