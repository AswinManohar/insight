// One-shot: builds the Walden worked example for src/eval/fixtures/library.json.
//
// Passages are SLICED OUT OF eval-corpus/walden.txt rather than typed, so `text` is verbatim by
// construction and cannot drift through transcription. Metadata (note/tags/summary/questions) is
// hand-written here. Task 10 generates the other 14 sources the same way.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const raw = readFileSync(join(ROOT, 'eval-corpus/walden.txt'), 'utf8')
const start = raw.indexOf('*** START')
const end = raw.indexOf('*** END')
const flat = raw.slice(raw.indexOf('\n', start) + 1, end).replace(/\s+/g, ' ')

const seg = new Intl.Segmenter('en', { granularity: 'sentence' })

/** First `n` sentences beginning at the first occurrence of `anchor`. */
function take(anchor, n) {
  const i = flat.indexOf(anchor)
  if (i < 0) throw new Error(`anchor not found in corpus: ${anchor}`)
  const parts = [...seg.segment(flat.slice(i, i + 1600))].map((v) => v.segment).filter((x) => x.trim())
  return { text: parts.slice(0, n).join('').trim(), at: i }
}

// Chapter headings sit on their own line. A plain indexOf would match the table of contents
// instead of the chapter body (the TOC repeats every title in the first ~500 chars), so the
// headings are located as standalone lines and everything before the TOC boundary is dropped.
const CHAPTER_NAMES = [
  'Economy', 'Where I Lived, and What I Lived For', 'Reading', 'Sounds',
  'Solitude', 'Visitors', 'Higher Laws', 'Conclusion',
]
const TOC_END = 500

const body = raw.slice(raw.indexOf('\n', start) + 1, end)
const headings = []
{
  let off = 0
  for (const line of body.split(/\r?\n/)) {
    const t = line.trim()
    if (t !== '' && CHAPTER_NAMES.includes(t) && off > TOC_END) headings.push([t, off])
    off += line.length + 1
  }
}

/**
 * Which chapter contains `anchor`. Each chapter's slice is flattened independently so the
 * anchor (which spans line breaks in the raw text) can be found inside it.
 */
function chapterFor(anchor) {
  for (let i = 0; i < headings.length; i++) {
    const from = headings[i][1]
    const to = i + 1 < headings.length ? headings[i + 1][1] : body.length
    if (body.slice(from, to).replace(/\s+/g, ' ').includes(anchor)) return headings[i][0]
  }
  return ''
}

const SPEC = [
  {
    id: 'walden-01', anchor: 'The mass of men lead lives of quiet desperation.', n: 1,
    note: 'I keep coming back to this whenever I catch myself defending a routine I never chose.',
    tags: ['conformity', 'despair'],
    summary: 'Most people live unhappily and call their resignation contentment.',
    questions: [
      { type: 'lexical', q: 'mass of men quiet desperation' },
      { type: 'paraphrase', q: 'most people are unhappy but never admit it' },
      { type: 'oblique', q: 'that line about everyone silently putting up with their lot' },
    ],
  },
  {
    id: 'walden-02', anchor: 'If a man does not keep pace with his companions', n: 1,
    note: '',
    tags: ['nonconformity', 'individuality'],
    summary: 'Someone out of step may simply be following a rhythm nobody else hears.',
    questions: [
      { type: 'lexical', q: 'keep pace companions different drummer' },
      { type: 'paraphrase', q: 'why someone might deliberately live out of sync with everyone else' },
      { type: 'oblique', q: 'the thing about marching to your own beat' },
    ],
  },
  {
    id: 'walden-03', anchor: 'Rather than love, than money, than fame, give me truth.', n: 1,
    note: '',
    tags: ['truth', 'values'],
    summary: 'Truth is worth more than affection, wealth or reputation.',
    questions: [
      { type: 'lexical', q: 'rather than love money fame give me truth' },
      { type: 'paraphrase', q: 'honesty matters more than being rich or admired' },
      { type: 'oblique', q: 'the bit ranking what actually deserves wanting' },
    ],
  },
  {
    id: 'walden-04', anchor: 'The light which puts out our eyes is darkness to us.', n: 1,
    note: 'A good warning about mistaking my own blind spots for the absence of anything there.',
    tags: ['perception', 'blindness'],
    summary: 'A light too bright to look at registers as darkness.',
    questions: [
      { type: 'lexical', q: 'light which puts out our eyes is darkness' },
      { type: 'paraphrase', q: 'something can be too brilliant for us to perceive at all' },
      { type: 'oblique', q: 'that paradox about not being able to see what is right in front of you' },
    ],
  },
  {
    id: 'walden-05', anchor: 'Our life is frittered away by detail.', n: 2,
    note: '',
    tags: ['simplicity', 'attention'],
    summary: 'Life is squandered on detail; an honest man barely needs to count past his fingers.',
    questions: [
      { type: 'lexical', q: 'life frittered away by detail count ten fingers' },
      { type: 'paraphrase', q: 'small obligations are what consume our days' },
      { type: 'oblique', q: 'the passage about being nibbled to death by admin' },
    ],
  },
  {
    id: 'walden-06', anchor: 'I had three chairs in my house', n: 2,
    note: 'The cleanest description of how much company I actually want.',
    tags: ['solitude', 'friendship', 'hospitality'],
    summary: 'Three chairs, one each for being alone, with a friend, and in company.',
    questions: [
      { type: 'lexical', q: 'three chairs solitude friendship society' },
      { type: 'paraphrase', q: 'how he arranged his home for different amounts of company' },
      { type: 'oblique', q: 'the bit where furniture stands in for how sociable you are' },
    ],
  },
  {
    id: 'walden-07', anchor: 'I went to the woods because I wished to live deliberately', n: 3,
    note: '',
    tags: ['intention', 'solitude'],
    summary: 'He withdrew to the woods to face life directly and avoid reaching death unlived.',
    questions: [
      { type: 'lexical', q: 'went to the woods live deliberately front essential facts' },
      { type: 'paraphrase', q: 'his reason for withdrawing was to meet existence head on' },
      { type: 'oblique', q: 'the part explaining why he moved out there in the first place' },
    ],
  },
  {
    id: 'walden-08', anchor: 'Time is but the stream I go a-fishing in.', n: 4,
    note: 'I read this the week I turned thirty and it has not left me since.',
    tags: ['time', 'eternity'],
    summary: 'Time is a shallow stream to fish in while eternity stays underneath.',
    questions: [
      { type: 'lexical', q: 'time is but the stream I go a-fishing in' },
      { type: 'paraphrase', q: 'the passing hours are shallow but what lies beneath them endures' },
      { type: 'oblique', q: 'the image comparing how we experience duration to shallow water' },
    ],
  },
  {
    id: 'walden-09', anchor: 'Simplicity, simplicity, simplicity!', n: 4,
    note: '',
    tags: ['simplicity', 'economy'],
    summary: 'Keep your affairs to a handful rather than a thousand, and simplify again.',
    questions: [
      { type: 'lexical', q: 'simplicity let your affairs be as two or three' },
      { type: 'paraphrase', q: 'cut your commitments down to a number you can hold in mind' },
      { type: 'oblique', q: 'the repeated one-word instruction about paring things back' },
    ],
  },
  {
    id: 'walden-10', anchor: 'It is a ridiculous demand which England and America', n: 5,
    note: '',
    tags: ['language', 'understanding'],
    summary: 'Demanding that everyone be immediately intelligible mistakes one dialect for all sense.',
    questions: [
      { type: 'lexical', q: 'ridiculous demand England America speak so they understand' },
      { type: 'paraphrase', q: 'insisting on being easily understood flattens every way of thinking' },
      { type: 'oblique', q: 'the complaint about being told to dumb everything down' },
    ],
  },
]

const highlights = SPEC.map((s) => {
  const { text } = take(s.anchor, s.n)
  return {
    id: s.id,
    slug: 'walden',
    source: 'Walden',
    author: 'Henry David Thoreau',
    kind: 'book',
    text,
    note: s.note,
    tags: s.tags,
    summary: s.summary,
    chapter: chapterFor(s.anchor),
    questions: s.questions,
  }
})

const dest = join(ROOT, 'src/eval/fixtures/library.json')
writeFileSync(dest, JSON.stringify({ highlights }, null, 2) + '\n')
console.log(`wrote ${highlights.length} Walden highlights to ${dest}`)
