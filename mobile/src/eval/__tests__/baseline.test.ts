import { readFileSync } from "node:fs"
import { join } from "node:path"
import { validateLibrary } from "../fixture"
import type { EvalLibrary } from "../fixture"
import { rankOf, recallAtK } from "../metrics"
import { isModelPresent } from "../modelPaths"
import { createNodeEmbedder } from "../nodeEmbedder"
import { STRATEGIES } from "../strategies"

/**
 * The one non-pure test in `npm test`: 20 highlights, the `whole` strategy, the real weights.
 * It exists so the embedder cannot silently regress — a bad tokenizer change or a swapped model
 * would tank Recall@5 long before anyone thought to re-run the full eval.
 *
 * Skips (loudly) without models/, so a fresh clone's `npm test` still passes. CI must run
 * `npm run models:fetch` first.
 */

const withModel = isModelPresent() ? describe : describe.skip
if (!isModelPresent()) {
    console.warn("baseline guard skipped: run `npm run models:fetch` to enable it")
}

/**
 * Measured 0.7667 on 2026-08-26 over the first 20 ids (aggregation-theory + everything-is-broken),
 * minus 0.05 for ONNX float noise across machines. The slice is stable as the fixture grows:
 * ids sort alphabetically and these two sources sort first.
 * Re-record ONLY when the fixture itself changes, and say so in the commit message —
 * lowering this to make a failing build green defeats the entire point of the guard.
 */
const BASELINE_RECALL_AT_5 = 0.71

withModel("baseline: whole strategy on a 20-highlight slice", () => {
    jest.setTimeout(180_000)

    it("keeps Recall@5 at or above the recorded baseline", async () => {
        const lib = JSON.parse(
            readFileSync(join(__dirname, "..", "fixtures", "library.json"), "utf8"),
        ) as EvalLibrary
        expect(validateLibrary(lib)).toEqual([])

        const highlights = lib.highlights.slice(0, 20)
        const whole = STRATEGIES.find((s) => s.name === "whole")!
        const embedder = await createNodeEmbedder()

        const vectors = new Map<string, Float32Array>()
        for (const h of highlights) vectors.set(h.text, await embedder.embed(h.text))

        const ranks: number[] = []
        for (const h of highlights) {
            for (const q of h.questions) {
                const qv = await embedder.embed(q.q)
                const scored = highlights.map((x) => ({
                    id: x.id,
                    score: whole.score(qv, [vectors.get(x.text)!]),
                }))
                ranks.push(rankOf(scored, h.id))
            }
        }

        expect(recallAtK(ranks, 5)).toBeGreaterThanOrEqual(BASELINE_RECALL_AT_5)
    })
})
