import { mkdir, cp, mkdtemp, rename, rm, readFile } from 'node:fs/promises'
import { basename, resolve, join } from 'node:path'

const windows = process.platform === 'win32'
const root = resolve(import.meta.dirname, '..')
const source = join(root, 'runtime')
const build = join(root, '.desktop-build')
const destination = join(build, 'runtime')
const executable = windows ? 'node.exe' : 'node'
await mkdir(build, { recursive: true })
const temporary = await mkdtemp(join(build, 'runtime-'))
try {
  const lock = JSON.parse(await readFile(join(source, 'package-lock.json'), 'utf8'))
  await mkdir(join(temporary, 'node_modules'))
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (
      !key ||
      (entry.os && !entry.os.includes(process.platform)) ||
      (entry.cpu && !entry.cpu.includes(process.arch))
    )
      continue
    if (windows && basename(key).startsWith('sherpa-onnx-')) continue
    await cp(join(source, key), join(temporary, key), { recursive: true, dereference: true })
  }
  for (const name of [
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
    'package.json',
    'opentypeless-provenance.json',
  ])
    await cp(join(source, name), join(temporary, name))
  await mkdir(join(temporary, 'bin'))
  await cp(join(source, 'bin', executable), join(temporary, 'bin', executable))
  await mkdir(join(temporary, 'licenses'))
  await cp(join(source, 'licenses/Node-LICENSE'), join(temporary, 'licenses/Node-LICENSE'))
  for (const name of ['LICENSE', 'THIRD_PARTY.md', 'THIRD_PARTY_NOTICES.md'])
    await cp(join(root, name), join(temporary, 'licenses', name))

  // Replace only the generated package runtime so old dependency files cannot ship.
  await rm(destination, { recursive: true, force: true })
  await rename(temporary, destination)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
console.log('Staged Easy Type runtime for desktop packaging')
