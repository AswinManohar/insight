// One-shot: records what transformers.js's BertTokenizer produces for a set of awkward strings,
// so src/ai/tokenizer.ts can be held to it without transformers.js being a runtime dependency.
// Re-run only if the pinned tokenizer.json changes.
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { env, AutoTokenizer } from '@huggingface/transformers'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
env.localModelPath = join(ROOT, 'models')
env.allowRemoteModels = false

const CASES = [
  'The mass of men lead lives of quiet desperation.',
  "Don't judge—it's naïve, café résumé.",
  'Simplicity, simplicity, simplicity! I say, let your affairs be as two or three.',
  'Hello   world\t\nnew   lines',
  'antidisestablishmentarianism unbelievability',
  'ARISTOTLE said: “ethics” (Book IV) — 42% of it, e.g. https://x.com/a_b?c=1',
  '道可道非常道 mixed with English',
  'Émile Zola & co. wrote 1,234 pages…',
  '   ',
  'a',
  'unaffiliatedtokenzzz qqqzzzxyw',
  'Mr. Sherlock Holmes, who was usually very late in the mornings, save upon those not infrequent occasions when he was up all night, was seated at the breakfast table.',
]

const tok = await AutoTokenizer.from_pretrained('Xenova/all-MiniLM-L6-v2')
const cases = CASES.map((text) => ({
  text,
  ids: Array.from(tok(text, { add_special_tokens: true }).input_ids.data, Number),
}))
const dest = join(ROOT, 'src/ai/__tests__/fixtures/tokenizer-parity.json')
await writeFile(dest, JSON.stringify({ modelId: 'Xenova/all-MiniLM-L6-v2', cases }, null, 2) + '\n')
console.log(`wrote ${cases.length} cases to ${dest}`)
