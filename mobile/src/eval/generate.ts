import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ask as buildAskPrompt } from "../ai/prompts"
import type { EvalHighlight, EvalLibrary, HeldOut } from "./fixture"
import { topK } from "./metrics"
import { isModelPresent, missingModelMessage } from "./modelPaths"
import { createMiniLmPair } from "./nodeEmbedder"
import { STRATEGIES } from "./strategies"

/**
 * `npm run eval:generate` — the G in RAG, over the 20 blind held-out questions.
 *
 * Everything before this measured retrieval rank. This runs the same shape `ask()` ships
 * (repository.ts): retrieve top-6 with the ADOPTED strategy (`context-max`), render the same
 * prompt (`prompts.ask`, 600-char passage cap), call Gemini, save the answers for judging.
 *
 * Two arms per question:
 *   retrieved   top-6 via context-max — what the app does
 *   everything  all 150 highlights in the prompt, no retrieval — the E6 ceiling: on a library
 *               this small, does retrieval earn its keep at all?
 *
 * Held-out questions only: they are the ones nobody tuned against, and 40 calls is a budget a
 * judge can actually cover. Answers land in fixtures/answers/<model>.json — a frozen artifact,
 * like the judgements: generation is non-deterministic and costs money, so the judge must run
 * over a recorded set, not a fresh roll.
 *
 * Needs GEMINI_API_KEY in the environment (or mobile/.env.local, git-ignored, KEY=value lines).
 */

const CONTEXT_K = 6
const TEMPERATURE = 0.3 // repository.ts uses 0.3 for ask()

function apiKey(): string {
    if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY
    const envFile = join(__dirname, "..", "..", ".env.local")
    if (existsSync(envFile)) {
        const m = readFileSync(envFile, "utf8").match(/^GEMINI_API_KEY=(.+)$/m)
        if (m) return m[1].trim()
    }
    throw new Error("GEMINI_API_KEY not set (env var or mobile/.env.local)")
}

/** Plain REST call — the Node-side stand-in for the device's Firebase AI Logic binding. */
async function gemini(model: string, key: string, prompt: string): Promise<string> {
    const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { temperature: TEMPERATURE },
            }),
        },
    )
    if (!res.ok) throw new Error(`gemini ${model}: ${res.status} ${(await res.text()).slice(0, 300)}`)
    const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("")
    if (!text) throw new Error(`gemini ${model}: empty candidate`)
    return text.trim()
}

/** Same meta line repository.ts builds: "Title, Author", falling back like the app does. */
function contextsOf(hs: EvalHighlight[]): Array<[string, string]> {
    return hs.map((h) => {
        const meta = [h.source, h.author.trim() !== "" ? h.author : null]
            .filter((x): x is string => x !== null && x !== "")
            .join(", ") || "unknown book"
        return [meta, h.text.slice(0, 600)]
    })
}

export interface GeneratedAnswer {
    questionId: string
    question: string
    goldId: string
    arm: "retrieved" | "everything"
    /** Ids behind each [n] citation, in prompt order — [1] is contextIds[0]. */
    contextIds: string[]
    goldInContext: boolean
    answer: string
}

async function main(): Promise<void> {
    const model = process.argv[2] ?? "gemini-3.7-flash"
    const key = apiKey()
    if (!isModelPresent()) {
        console.error(missingModelMessage())
        process.exit(1)
    }
    const lib = JSON.parse(readFileSync(join(__dirname, "fixtures", "library.json"), "utf8")) as EvalLibrary
    const held = JSON.parse(readFileSync(join(__dirname, "fixtures", "held-out.json"), "utf8")) as HeldOut
    if (held.questions.length === 0) throw new Error("held-out.json is empty")
    const hs = lib.highlights
    const byId = new Map(hs.map((h) => [h.id, h]))
    const strategy = STRATEGIES.find((s) => s.name === "context-max")!

    const pair = await createMiniLmPair()
    const docVec = new Map<string, Float32Array>()
    for (const h of hs) for (const c of strategy.chunks(h)) docVec.set(c, await pair.document.embed(c))

    const out: GeneratedAnswer[] = []
    for (let i = 0; i < held.questions.length; i++) {
        const { q, goldId } = held.questions[i]
        const qv = await pair.query.embed(q)
        const scored = hs.map((h) => ({
            id: h.id,
            score: strategy.score(qv, strategy.chunks(h).map((c) => docVec.get(c)!)),
        }))
        const retrievedIds = topK(scored, CONTEXT_K)
        const retrieved = retrievedIds.map((id) => byId.get(id)!)

        for (const [arm, ctxHighlights] of [
            ["retrieved", retrieved],
            ["everything", hs],
        ] as const) {
            const prompt = buildAskPrompt(q, contextsOf(ctxHighlights))
            const answer = await gemini(model, key, prompt)
            out.push({
                questionId: `held-${String(i).padStart(2, "0")}`,
                question: q,
                goldId,
                arm,
                contextIds: ctxHighlights.map((h) => h.id),
                goldInContext: ctxHighlights.some((h) => h.id === goldId),
                answer,
            })
            console.warn(`${i + 1}/${held.questions.length} ${arm.padEnd(10)} ${goldId}`)
        }
    }

    const dir = join(__dirname, "fixtures", "answers")
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${model}.json`)
    writeFileSync(file, JSON.stringify({ model, temperature: TEMPERATURE, answers: out }, null, 2) + "\n")
    const inCtx = out.filter((a) => a.arm === "retrieved" && a.goldInContext).length
    console.log(`\nwrote ${out.length} answers to ${file}`)
    console.log(`retrieval put the gold in context for ${inCtx}/${held.questions.length} questions`)
}

main().catch((e) => {
    console.error(e)
    process.exit(1)
})
