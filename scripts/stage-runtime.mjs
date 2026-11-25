import { mkdir, cp, rm } from 'node:fs/promises'
import { basename, resolve, join } from 'node:path'

const windows = process.platform === 'win32'
const root = resolve(import.meta.dirname, '..'),
  source = join(root, 'runtime'),
  destination = join(root, windows ? 'runtime-bundle-windows' : 'runtime-bundle')
if (!destination.startsWith(root + '/'.replace('/', process.platform === 'win32' ? '\\' : '/')))
  throw new Error('Invalid staging path')
await mkdir(destination, { recursive: true })
// Remove the previous custom text adapter from the package staging directory.
await rm(join(destination, 'polish.mjs'), { force: true })
for (const name of [
  'server.mjs',
  'dsh.mjs',
  'dictation-host.mjs',
  'dictation-segments.mjs',
  'dsh-dictation-worker.mjs',
  'speech-engine.mjs',
  'dictionary-conversion.mjs',
  'pi-ai-text.mjs',
  'models.mjs',
  'llama.mjs',
  'llm-proxy.mjs',
  'package.json',
  'dsh-provenance.json',
  'opentypeless-provenance.json',
  'opentypeless-zh-provenance.json',
  'dsh-audio-provenance.json',
])
  await cp(join(source, name), join(destination, name))
await cp(join(source, 'node_modules'), join(destination, 'node_modules'), {
  recursive: true,
  dereference: true,
  filter: (path) => !windows || !basename(path).startsWith('sherpa-onnx-'),
})
await mkdir(join(destination, 'bin'), { recursive: true })
const node = process.platform === 'win32' ? 'node.exe' : 'node'
await cp(join(source, 'bin', node), join(destination, 'bin', node))
if (!windows) await cp(join(source, 'bin/llama'), join(destination, 'bin/llama'), { recursive: true })
await cp(join(source, 'licenses'), join(destination, 'licenses'), { recursive: true })
await cp(join(root, 'LICENSE'), join(destination, 'licenses/OpenTypeless-LICENSE'))
await cp(join(root, 'THIRD_PARTY.md'), join(destination, 'licenses/THIRD_PARTY.md'))
// npm file dependencies are physical copies in this stage; no dependency on the source checkout.
console.log('Staged independent local runtime for desktop packaging')
