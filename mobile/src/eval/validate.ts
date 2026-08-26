import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { SOURCES, isVerbatim, lengthBucket, validateLibrary } from "./fixture"
import type { EvalLibrary } from "./fixture"

/** `npm run eval:validate` — structure, verbatim-ness and the per-source length mix. */

const ROOT = join(__dirname, "..", "..")
const corpusPath = (slug: string) => join(ROOT, "eval-corpus", `${slug}.txt`)

const lib = JSON.parse(readFileSync(join(__dirname, "fixtures", "library.json"), "utf8")) as EvalLibrary

const problems = validateLibrary(lib)

const usedSlugs = [...new Set(lib.highlights.map((h) => h.slug))]
const missingCorpus = usedSlugs.filter((slug) => !existsSync(corpusPath(slug)))
if (missingCorpus.length > 0) {
    console.error(`Corpus missing for: ${missingCorpus.join(", ")}\nRun:  cd mobile && npm run eval:corpus`)
    process.exit(1)
}

const corpus = new Map(usedSlugs.map((slug) => [slug, readFileSync(corpusPath(slug), "utf8")]))
for (const h of lib.highlights) {
    const source = corpus.get(h.slug)
    if (source !== undefined && !isVerbatim(h.text, source)) {
        problems.push(`[${h.id}] passage is NOT verbatim in eval-corpus/${h.slug}.txt`)
    }
}

// The length mix is what makes the per-bucket breakdown meaningful.
for (const s of SOURCES) {
    const mine = lib.highlights.filter((h) => h.slug === s.slug)
    if (mine.length === 0) continue
    const counts = { "1": 0, "2-3": 0, "4+": 0 }
    for (const h of mine) counts[lengthBucket(h.text)]++
    if (mine.length !== 10 || counts["1"] !== 4 || counts["2-3"] !== 3 || counts["4+"] !== 3) {
        problems.push(
            `[${s.slug}] length mix is ${mine.length} total / ${counts["1"]}-${counts["2-3"]}-${counts["4+"]}, expected 10 / 4-3-3`,
        )
    }
}

if (problems.length > 0) {
    console.error(`${problems.length} problem(s):`)
    for (const p of problems) console.error(`  ${p}`)
    process.exit(1)
}
console.log(`library.json OK — ${lib.highlights.length} highlights, ${lib.highlights.length * 3} questions`)
