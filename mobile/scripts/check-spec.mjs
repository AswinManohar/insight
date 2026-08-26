// Independent check of one or more fixture specs, run against the SAME rules the real
// validator uses — never against an agent's self-report.
//
//   node scripts/check-spec.mjs                 # every spec present
//   node scripts/check-spec.mjs tao-te-ching    # one
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = join(ROOT, 'src/eval/fixtures/specs')
const seg = new Intl.Segmenter('en', { granularity: 'sentence' })
const sentences = (x) => [...seg.segment(x)].map((v) => v.segment.trim()).filter(Boolean).length

// Mirrors fixture.ts exactly — if these drift, the check is worthless.
const STOPWORDS = new Set(['a','about','an','and','are','as','at','be','bit','but','by','did','do','does','for','from','had','has','have','he','her','his','how','i','in','is','it','its','of','on','or','said','say','she','that','the','their','them','there','they','this','to','was','were','what','when','where','which','who','why','with','you'])
const norm = (s) => s.replace(/[‘’ʼ]/g,"'").replace(/[“”]/g,'"').replace(/[–—‒]/g,'-').replace(/…/g,'...').replace(/\s+/g,' ').trim().toLowerCase()
const contentWords = (s) => new Set(norm(s).split(/[^a-z0-9']+/).filter((w) => w.length > 2 && !STOPWORDS.has(w)))

const only = process.argv[2]
const files = readdirSync(SPECS).filter((f) => f.endsWith('.json')).sort()
let bad = 0

for (const f of files) {
  const spec = JSON.parse(readFileSync(join(SPECS, f), 'utf8'))
  if (only && spec.slug !== only) continue
  const problems = []

  // 1. builds cleanly with the required mix (also proves anchors resolve and are unambiguous)
  let built
  try {
    built = execFileSync('node', [join(ROOT, 'scripts/build-fixture.mjs'), spec.slug], { encoding: 'utf8' })
    if (!/mix 4-3-3/.test(built)) problems.push('length mix is not 4-3-3')
  } catch (e) {
    problems.push('build failed:\n' + (e.stdout || '') + (e.stderr || ''))
  }

  // 2. structural rules the builder does not cover
  const notes = spec.highlights.filter((h) => (h.note ?? '').trim() !== '').length
  if (spec.highlights.length !== 10) problems.push(`${spec.highlights.length} highlights, expected 10`)
  if (notes !== 5) problems.push(`${notes} notes, expected exactly 5`)

  const ids = new Set(spec.highlights.map((h) => h.id))
  for (const h of spec.highlights) {
    const at = `[${h.id}]`
    if ((h.summary ?? '').trim() === '') problems.push(`${at} empty summary`)
    else if (h.summary.trim().split(/\s+/).length > 25) problems.push(`${at} summary over 25 words`)
    if (!Array.isArray(h.tags) || h.tags.length === 0) problems.push(`${at} no tags`)
    if (h.relevant !== undefined) {
      problems.push(`${at} "relevant" is on the HIGHLIGHT; it belongs inside a question and would be silently dropped`)
    }
    const types = (h.questions ?? []).map((q) => q.type).sort().join(',')
    if (types !== 'lexical,oblique,paraphrase') problems.push(`${at} question types are "${types}"`)
    for (const q of h.questions ?? []) {
      if ((q.q ?? '').trim() === '') problems.push(`${at} empty ${q.type} question`)
      for (const r of q.relevant ?? []) {
        if (!ids.has(r)) problems.push(`${at} relevant[] names id outside this source: ${r}`)
      }
      if (q.relevant !== undefined && !q.relevant.includes(h.id)) {
        problems.push(`${at} relevant[] omits its own gold id`)
      }
    }
  }

  // 3. the oblique rule, checked against the built (verbatim) text
  const flat = existsSync(join(ROOT, 'eval-corpus', `${spec.slug}.txt`))
    ? readFileSync(join(ROOT, 'eval-corpus', `${spec.slug}.txt`), 'utf8').replace(/\s+/g, ' ')
    : ''
  for (const h of spec.highlights) {
    const i = flat.indexOf(h.anchor)
    if (i < 0) continue
    const parts = [...seg.segment(flat.slice(i, i + 4000))].map((v) => v.segment).filter((x) => x.trim())
    const text = parts.slice(0, h.sentences).join('').trim()
    const ob = (h.questions ?? []).find((q) => q.type === 'oblique')
    if (!ob) continue
    const pw = contentWords(text)
    const shared = [...contentWords(ob.q)].filter((w) => pw.has(w))
    if (shared.length > 1) problems.push(`[${h.id}] oblique shares ${shared.length} content words: ${shared.join(', ')}`)
  }

  const label = spec.slug.padEnd(24)
  if (problems.length === 0) {
    console.log(`OK   ${label} 10 highlights, mix 4-3-3, 5 notes, obliques clean`)
  } else {
    bad++
    console.log(`FAIL ${label}`)
    for (const p of problems) console.log(`       ${p}`)
  }
}

process.exit(bad === 0 ? 0 : 1)
