import { readFile, mkdir, cp, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const source = process.argv[2]
if (!source) throw new Error('Pass the node_modules directory of the local DSH installation')
const roots = [
  'dsh-experimental-speech-to-text-sensevoice',
  'dsh-experimental-speech-to-text',
  'dsh-experimental-client-ui-voice-input',
  'dsh-experimental-api-speech-to-text',
  'dsh-experimental-voice-input-bundle',
  'dsh-subprocess-local',
]
const seen = new Set()
const manifest = {
  source: 'local DSH installation',
  importedAt: new Date().toISOString(),
  packages: [],
  files: [],
}
const dependencies = {}
async function record(dir, prefix) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const p = join(dir, entry.name),
      name = `${prefix}/${entry.name}`
    if (entry.isDirectory()) await record(p, name)
    else
      manifest.files.push({
        path: name,
        sha256: createHash('sha256')
          .update(await readFile(p))
          .digest('hex'),
      })
  }
}
async function copy(name) {
  if (seen.has(name)) return
  seen.add(name)
  const dir = join(resolve(source), name),
    pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const target = join(root, 'runtime/vendor', name.replace('@deepseek-ai/', ''))
  await mkdir(target, { recursive: true })
  await cp(dir, target, {
    recursive: true,
    filter: (p) => !p.split(/[\\/]/).slice(-1).includes('node_modules'),
  })
  dependencies[name] = `file:vendor/${name.replace('@deepseek-ai/', '')}`
  manifest.packages.push({ name, version: pkg.version, license: pkg.license })
  await record(target, `vendor/${name.replace('@deepseek-ai/', '')}`)
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    if (dep.startsWith('@deepseek-ai/')) await copy(dep)
  }
}
for (const name of roots) await copy(`@deepseek-ai/${name}`)
await writeFile(
  join(root, 'runtime/package.json'),
  JSON.stringify(
    {
      name: 'easy-type-local-runtime',
      version: '0.1.0',
      private: true,
      type: 'module',
      scripts: { start: 'node server.mjs', test: 'node --test test/*.test.mjs' },
      dependencies,
    },
    null,
    2,
  ) + '\n',
)
await writeFile(join(root, 'runtime/dsh-provenance.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(
  `Imported ${manifest.packages.length} original DSH packages (${manifest.files.length} files)`,
)
