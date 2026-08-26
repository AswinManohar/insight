// Downloads all-MiniLM-L6-v2 (int8 ONNX) into mobile/models/ and verifies it byte-for-byte.
// The model is deliberately NOT in git: 23 MB of weights would bloat every clone. Run once
// per machine before `npm run eval`, `npm test`'s baseline guard, or any expo build.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODEL_ID = 'Xenova/all-MiniLM-L6-v2'
const BASE = `https://huggingface.co/${MODEL_ID}/resolve/main`

// Pinned so a silent upstream re-quantisation can never change our numbers.
const FILES = [
  { path: 'onnx/model_quantized.onnx', size: 22972370, sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1' },
  { path: 'tokenizer.json', size: 711661, sha256: 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0' },
  { path: 'tokenizer_config.json', size: 366, sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3' },
  { path: 'config.json', size: 650, sha256: '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7' },
  { path: 'vocab.txt', size: 231508, sha256: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3' },
]

const sha = (buf) => createHash('sha256').update(buf).digest('hex')

async function ensure(file) {
  const dest = join(ROOT, 'models', MODEL_ID, file.path)
  try {
    const buf = await readFile(dest)
    if (buf.length === file.size && sha(buf) === file.sha256) {
      console.log(`ok    ${file.path}`)
      return buf
    }
    console.log(`stale ${file.path} (re-downloading)`)
  } catch {
    // not there yet
  }
  console.log(`get   ${file.path}`)
  const res = await fetch(`${BASE}/${file.path}`)
  if (!res.ok) throw new Error(`GET ${file.path} failed: ${res.status} ${res.statusText}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length !== file.size || sha(buf) !== file.sha256) {
    throw new Error(
      `${file.path} does not match the pinned checksum.\n` +
        `  expected ${file.size} bytes / ${file.sha256}\n` +
        `  got      ${buf.length} bytes / ${sha(buf)}\n` +
        `Upstream changed. Do NOT proceed: every eval number is calibrated to these weights.`,
    )
  }
  await mkdir(dirname(dest), { recursive: true })
  await writeFile(dest, buf)
  return buf
}

// vocab.json is a plain array of tokens (index === token id). Both runtimes load the same
// shape: Node reads vocab.txt, the device bundle require()s this JSON (Metro handles .json,
// and a 231 KB .txt would need asset-extension plumbing for no benefit).
async function writeVocabJson(vocabTxt) {
  const lines = vocabTxt.toString('utf8').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  if (lines.length !== 30522) throw new Error(`vocab.txt has ${lines.length} tokens, expected 30522`)
  await writeFile(join(ROOT, 'models', 'vocab.json'), JSON.stringify(lines))
  console.log(`wrote models/vocab.json (${lines.length} tokens)`)
}

const byPath = {}
for (const f of FILES) byPath[f.path] = await ensure(f)
await writeVocabJson(byPath['vocab.txt'])
const onnx = await stat(join(ROOT, 'models', MODEL_ID, 'onnx/model_quantized.onnx'))
console.log(`\nmodel ready: ${(onnx.size / 1e6).toFixed(1)} MB at models/${MODEL_ID}`)
