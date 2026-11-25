import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const stage = process.argv[2] === '--staged'
if (!process.argv[2]) throw new Error('Pass --staged or the extracted Windows installer folder')
const installed = stage ? root : resolve(process.argv[2])
const runtime = stage ? join(root, '.desktop-build/runtime') : join(installed, 'runtime')
const copied = [
  'server.mjs',
  'speech.mjs',
  'speech-worker.mjs',
  'speech-engine.mjs',
  'speech-assets.json',
  'dictation-host.mjs',
  'dictation-segments.mjs',
  'dictionary-conversion.mjs',
  'pi-ai-text.mjs',
  'models.mjs',
]
for (const name of copied)
  assert.deepEqual(
    await readFile(join(runtime, name)),
    await readFile(join(root, 'runtime', name)),
    'Runtime copy differs: ' + name,
  )
const dependency = (await import('../runtime/package.json', { with: { type: 'json' } })).default
  .dependencies
assert.deepEqual(Object.keys(dependency).sort(), ['@earendil-works/pi-ai', 'sherpa-onnx-node'])
const pi = JSON.parse(
  await readFile(join(runtime, 'node_modules/@earendil-works/pi-ai/package.json'), 'utf8'),
)
assert.equal(pi.version, dependency['@earendil-works/pi-ai'])
const runtimeFiles = await readdir(runtime)
const binaries = await readdir(join(runtime, 'bin'))
const licenses = await readdir(join(runtime, 'licenses'))
const removed = /^(?:dsh|llama|lfm|llm-proxy)(?:$|[-_.])/i
assert.deepEqual(
  [...runtimeFiles, ...binaries, ...licenses].filter((file) => removed.test(file)),
  [],
)
const packages = await readdir(join(runtime, 'node_modules'))
assert.ok(!packages.includes('@deepseek-ai'))
await stat(join(runtime, 'bin/node.exe'))
await stat(join(runtime, 'licenses/THIRD_PARTY.md'))
const report = {
  scope: stage ? 'Windows runtime staging' : 'Extracted Windows package',
  checkedFiles: copied.length,
}
if (!stage) {
  const binary = await readFile(join(installed, 'easy-type.exe'))
  const prompt = await readFile(
    join(root, 'src-tauri/src/llm/prompts/dictation-polish-v4.zh.txt'),
    'utf8',
  )
  assert.ok(
    binary.includes(Buffer.from(prompt.trim())),
    'Packaged program does not include the current pi-ai dictation prompt',
  )
  report.executableSha256 = createHash('sha256').update(binary).digest('hex')
}
console.log(JSON.stringify(report, null, 2))
