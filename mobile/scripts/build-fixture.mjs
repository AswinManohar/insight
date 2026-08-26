// Builds src/eval/fixtures/library.json from per-source spec files.
//
// A spec names each passage by an ANCHOR (a distinctive opening phrase) plus how many sentences
// to take. The passage text is then SLICED OUT OF eval-corpus/<slug>.txt, never typed, so `text`
// is verbatim by construction and transcription cannot corrupt it. Everything a human/agent
// authors is metadata: note, tags, summary, questions, relevant.
//
//   node scripts/build-fixture.mjs           # build every spec in fixtures/specs/
//   node scripts/build-fixture.mjs walden    # build one, for iterating
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = join(ROOT, 'src/eval/fixtures/specs')
const seg = new Intl.Segmenter('en', { granularity: 'sentence' })

/** Minimum gap in characters between two passages from the same source. See the proximity
 *  check in buildSource(). */
const MIN_PASSAGE_GAP = 400

const sentenceCount = (x) => [...seg.segment(x)].map((v) => v.segment.trim()).filter(Boolean).length

/** Things that must never end up inside a highlight. See the debris check in buildSource(). */
const DEBRIS = [
  { what: 'Project Gutenberg boilerplate', re: /gutenberg/i },
  { what: 'a corpus start/end marker', re: /\*\*\*/ },
  { what: 'raw HTML left by the corpus dump', re: /<\/?[a-z][a-z0-9]*[\s>]|pg-(?:header|footer)/i },
  { what: 'a bare URL', re: /https?:\/\//i },
  { what: 'a licence/redistribution notice', re: /Updated editions will replace|public domain|redistribut/i },
]

/** Gutenberg texts carry a licence header/footer; essays do not. Strip only when present. */
function corpusBody(slug) {
  const raw = readFileSync(join(ROOT, 'eval-corpus', `${slug}.txt`), 'utf8')
  const s = raw.indexOf('*** START')
  const e = raw.indexOf('*** END')
  if (s < 0 || e < 0) return raw
  return raw.slice(raw.indexOf('\n', s) + 1, e)
}

/**
 * Chapter headings appear as standalone lines; the table of contents repeats them up front.
 *
 * Split on '\n' rather than /\r?\n/ so `line.length` still counts the '\r' on CRLF corpora —
 * every file in eval-corpus/ is CRLF, and stripping the '\r' while advancing the offset by only
 * one character drifts by a character per line (~9,000 characters deep into Walden), which
 * silently files passages under the wrong chapter.
 */
function chapterIndex(body, names, tocEnd) {
  if (!names || names.length === 0) return []
  const out = []
  let off = 0
  for (const line of body.split('\n')) {
    const t = line.trim()
    if (t !== '' && names.includes(t) && off > tocEnd) out.push([t, off])
    off += line.length + 1
  }
  return out
}

function buildSource(spec) {
  const body = corpusBody(spec.slug)
  const flat = body.replace(/\s+/g, ' ')
  const chapters = chapterIndex(body, spec.chapterNames, spec.tocEnd ?? 500)
  const problems = []
  const warnings = []

  const chapterFor = (anchor) => {
    for (let i = 0; i < chapters.length; i++) {
      const from = chapters[i][1]
      const to = i + 1 < chapters.length ? chapters[i + 1][1] : body.length
      if (body.slice(from, to).replace(/\s+/g, ' ').includes(anchor)) return chapters[i][0]
    }
    return ''
  }

  const highlights = spec.highlights.map((h) => {
    const i = flat.indexOf(h.anchor)
    if (i < 0) {
      problems.push(`[${h.id}] anchor not found in eval-corpus/${spec.slug}.txt: ${JSON.stringify(h.anchor)}`)
      return null
    }
    if (flat.indexOf(h.anchor, i + 1) !== -1) {
      problems.push(`[${h.id}] anchor is ambiguous (appears more than once): ${JSON.stringify(h.anchor)}`)
    }
    const parts = [...seg.segment(flat.slice(i, i + 4000))].map((v) => v.segment).filter((x) => x.trim())
    const text = parts.slice(0, h.sentences).join('').trim()
    const got = sentenceCount(text)
    if (got !== h.sentences) {
      problems.push(`[${h.id}] asked for ${h.sentences} sentences, segmenter produced ${got}`)
    }
    // A passage near the start/end of a corpus can swallow licence boilerplate or HTML debris:
    // Intl.Segmenter glues `<pre id="pg-footer">` onto the book's closing sentence, and the
    // SENTENCE COUNT STILL MATCHES, so nothing else here would catch it.
    const debris = DEBRIS.find((d) => d.re.test(text))
    if (debris) {
      problems.push(`[${h.id}] sliced text contains ${debris.what} — pick a passage away from the corpus edges`)
    }
    return {
      id: h.id,
      slug: spec.slug,
      source: spec.source,
      author: spec.author,
      kind: spec.kind,
      text,
      note: h.note ?? '',
      tags: h.tags,
      summary: h.summary,
      chapter: h.chapter ?? chapterFor(h.anchor),
      questions: h.questions,
    }
  })

  // Two passages sliced from the same paragraph make each other's paraphrase/oblique questions
  // ambiguous by construction — no judge can produce a clean key for them, and every arm gets
  // penalised for returning the "wrong" one of an interchangeable pair. The cosine>0.9 duplicate
  // audit does NOT catch this: adjacent text is not near-duplicate text, it is one continuous
  // argument arbitrarily cut in two. Measured cost: ~10 points of R@1 on affected questions.
  const located = highlights
    .filter(Boolean)
    .map((h) => {
      const i = flat.indexOf(h.text.replace(/\s+/g, ' '))
      return { id: h.id, start: i, end: i + h.text.length }
    })
    .filter((x) => x.start >= 0)
    .sort((a, b) => a.start - b.start)
  for (let i = 1; i < located.length; i++) {
    const gap = located[i].start - located[i - 1].end
    if (gap < MIN_PASSAGE_GAP) {
      // A WARNING, not a failure. The short essays genuinely may not contain ten passages
      // separated by 400 characters — aggregation-theory has only ~2k characters of body prose
      // — so failing the build would make the 10-per-source design unsatisfiable rather than
      // improve the fixture. Measured impact: ~10 points of R@1 on affected questions, and
      // near-identical for every arm (-9.9 for `whole`, -9.4 for `contextual-whole`), so it
      // depresses absolute numbers without biasing the comparison between arms.
      warnings.push(
        `[${located[i - 1].id}] and [${located[i].id}] are ${gap} chars apart in the corpus ` +
          `(min ${MIN_PASSAGE_GAP}) — their paraphrase/oblique questions are mutually ambiguous`,
      )
    }
  }

  return { highlights: highlights.filter(Boolean), problems, warnings }
}

const only = process.argv[2]
const files = readdirSync(SPECS).filter((f) => f.endsWith('.json')).sort()
const all = []
const allProblems = []
const allWarnings = []
for (const f of files) {
  const spec = JSON.parse(readFileSync(join(SPECS, f), 'utf8'))
  if (only && spec.slug !== only) continue
  if (!existsSync(join(ROOT, 'eval-corpus', `${spec.slug}.txt`))) {
    allProblems.push(`[${spec.slug}] corpus missing — run npm run eval:corpus`)
    continue
  }
  const { highlights, problems, warnings } = buildSource(spec)
  all.push(...highlights)
  allProblems.push(...problems)
  allWarnings.push(...warnings)
  const buckets = { 1: 0, '2-3': 0, '4+': 0 }
  for (const h of highlights) {
    const n = sentenceCount(h.text)
    buckets[n <= 1 ? 1 : n <= 3 ? '2-3' : '4+']++
  }
  console.log(
    `${spec.slug.padEnd(24)} ${String(highlights.length).padStart(2)} highlights  ` +
      `mix ${buckets[1]}-${buckets['2-3']}-${buckets['4+']}` +
      (buckets[1] === 4 && buckets['2-3'] === 3 && buckets['4+'] === 3 ? '' : '   <-- EXPECTED 4-3-3'),
  )
}

if (allWarnings.length > 0) {
  console.warn(`\n${allWarnings.length} adjacency warning(s) — passages cut from the same paragraph:`)
  for (const w of allWarnings) console.warn(`  ${w}`)
}

if (allProblems.length > 0) {
  console.error(`\n${allProblems.length} problem(s):`)
  for (const p of allProblems) console.error(`  ${p}`)
  process.exit(1)
}

if (only) {
  console.log(`\n(single-source build; library.json not written)`)
} else {
  all.sort((a, b) => a.id.localeCompare(b.id))
  writeFileSync(join(ROOT, 'src/eval/fixtures/library.json'), JSON.stringify({ highlights: all }, null, 2) + '\n')
  console.log(`\nwrote ${all.length} highlights to src/eval/fixtures/library.json`)
}
