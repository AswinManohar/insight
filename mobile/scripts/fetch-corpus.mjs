// Downloads the source texts the fixture quotes from, so `npm run eval:validate` can prove
// every passage is verbatim. Git-ignored: the essays are copyrighted, and only short attributed
// quotes ever enter library.json.
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'eval-corpus')

const GUTENBERG = [
  ['meditations', 2680], ['walden', 205], ['on-liberty', 34901], ['origin-of-species', 2009],
  ['pride-and-prejudice', 1342], ['the-prince', 1232], ['federalist-papers', 1404],
  ['sherlock-holmes', 1661], ['franklin-autobiography', 20203], ['tao-te-ching', 216],
]

const ESSAYS = [
  ['aggregation-theory', 'https://stratechery.com/2015/aggregation-theory/'],
  ['everything-is-broken', 'https://danluu.com/everything-is-broken/'],
  ['gervais-principle', 'https://www.ribbonfarm.com/2009/10/07/the-gervais-principle-or-the-office-according-to-the-office/'],
  ['product-market-fit', 'https://longform.asmartbear.com/product-market-fit/'],
  ['salary-negotiation', 'https://www.kalzumeus.com/2012/01/23/salary-negotiation/'],
]

// Deliberately crude: we only need text to substring-match against, not clean article extraction.
function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#8217;|&rsquo;/g, '’').replace(/&#8216;|&lsquo;/g, '‘')
    .replace(/&#8220;|&ldquo;/g, '“').replace(/&#8221;|&rdquo;/g, '”')
    .replace(/&#8212;|&mdash;/g, '—').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'insight-eval/1.0 (retrieval benchmark)' } })
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`)
  return res.text()
}

async function fetchIfMissing(slug, load) {
  const dest = join(OUT, `${slug}.txt`)
  try {
    const existing = await readFile(dest, 'utf8')
    if (existing.length > 1000) { console.log(`ok   ${slug} (${existing.length} chars)`); return }
  } catch { /* not there yet */ }
  const text = await load()
  await writeFile(dest, text)
  console.log(`get  ${slug} (${text.length} chars)`)
}

await mkdir(OUT, { recursive: true })
for (const [slug, id] of GUTENBERG) {
  await fetchIfMissing(slug, () => get(`https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`))
}
for (const [slug, url] of ESSAYS) {
  await fetchIfMissing(slug, async () => htmlToText(await get(url)))
}
console.log(`\ncorpus ready in eval-corpus/ (${GUTENBERG.length + ESSAYS.length} sources)`)
