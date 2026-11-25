import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile, writeFile} from 'node:fs/promises'
import {resolve, join} from 'node:path'

const root = resolve(import.meta.dirname, '..')
const installed = resolve(process.argv[2])
const output = resolve(process.argv[3] || 'artifacts/package-integrity.json')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const provenance = await json(join(root, 'runtime/dsh-provenance.json'))
const names = new Map()
for (const file of provenance.files) {
  const [, slug] = file.path.split('/')
  if (!names.has(slug)) names.set(slug, (await json(join(root, 'runtime/vendor', slug, 'package.json'))).name)
}
for (let index = 0; index < provenance.files.length; index += 8) {
  await Promise.all(provenance.files.slice(index, index + 8).map(async (file) => {
    const [, slug, ...path] = file.path.split('/')
    const target = join(installed, 'runtime/node_modules', names.get(slug), ...path)
    assert.equal(digest(await readFile(target)), file.sha256, `Original DSH file changed: ${target}`)
  }))
}
const copied = [
  'server.mjs', 'dsh.mjs', 'models.mjs', 'llama.mjs', 'llm-proxy.mjs',
  'dictation-host.mjs', 'dictation-segments.mjs', 'dsh-dictation-worker.mjs',
  'dictionary-conversion.mjs',
  'pi-ai-text.mjs',
  'dsh-provenance.json', 'dsh-audio-provenance.json',
  'opentypeless-provenance.json', 'opentypeless-zh-provenance.json',
]
for (const name of copied) {
  assert.deepEqual(await readFile(join(installed, 'runtime', name)), await readFile(join(root, 'runtime', name)), `Runtime copy differs: ${name}`)
}
assert.deepEqual(await readFile(join(installed, 'runtime/licenses/THIRD_PARTY.md')), await readFile(join(root, 'THIRD_PARTY.md')))
const originalPrompt = await json(join(root, 'runtime/opentypeless-provenance.json'))
for (const file of originalPrompt.files) {
  assert.equal(digest(await readFile(join(root, file.path))), file.sha256, `Upstream reference changed: ${file.path}`)
}
const chinese = await json(join(root, 'runtime/opentypeless-zh-provenance.json'))
const chineseBytes = await readFile(join(root, chinese.localPath))
assert.equal(digest(chineseBytes), chinese.sha256, 'Chinese source prompt changed')
const audio = await json(join(root, 'runtime/dsh-audio-provenance.json'))
assert.equal(digest(await readFile(join(root, audio.output))), audio.outputSha256, 'Original DSH audio block changed')
const binary = await readFile(join(installed, 'easy-type.exe'))
const dictationPromptPath = 'src-tauri/src/llm/prompts/dictation-polish-v4.zh.txt'
const dictationPromptBytes = await readFile(join(root, dictationPromptPath))
assert.ok(binary.includes(Buffer.from(chineseBytes.toString('utf8').trim())), 'Packaged program does not include the complete Chinese source prompt')
assert.ok(binary.includes(Buffer.from(dictationPromptBytes.toString('utf8').trim())), 'Packaged program does not include the pi-ai dictation prompt')
assert.ok(!binary.includes(Buffer.from('Local dictation changed the language, identifiers, or content')), 'Program includes the withdrawn content interception')
const compiled = Buffer.from(await readFile(join(root, 'src-tauri/target/release/easy-type.exe')))
const unknown = Buffer.from('TAURI_BUNDLE_TYPE_VAR_UNK')
const marker = compiled.indexOf(unknown)
assert.notEqual(marker, -1, 'Release executable is still being bundled or its bundle marker changed')
assert.equal(compiled.indexOf(unknown, marker + 1), -1)
Buffer.from('TAURI_BUNDLE_TYPE_VAR_NSS').copy(compiled, marker)
assert.deepEqual(binary, compiled, 'NSIS program does not match the current release build')
const sourcePaths = [
  'src-tauri/src/native_hotkey.rs', 'src-tauri/src/native_hotkey/windows_keys.rs',
  'src-tauri/src/hotkey.rs', 'src-tauri/src/pipeline.rs', 'src-tauri/src/commands/misc.rs',
  'src-tauri/src/llm/openai.rs', 'src-tauri/src/llm/local_dictation.rs', chinese.localPath,
  dictationPromptPath,
]
const sources = []
for (const path of sourcePaths) sources.push({path, sha256: digest(await readFile(join(root, path)))})
const installer = join(root, 'src-tauri/target/release/bundle/nsis/Easy Type_0.1.0_x64-setup.exe')
const installerBytes = await readFile(installer)
const report = {
  checkedAt: new Date().toISOString(), scope: 'Package and source integrity only; desktop input acceptance is separate',
  packageIntegrityPassed: true, installed, executableSha256: digest(binary), executableBytes: binary.length,
  installer, installerSha256: digest(installerBytes), installerBytes: installerBytes.length,
  originalDshPackages: names.size, originalDshFiles: provenance.files.length,
  runtimeCopies: copied, originalAudioVerified: true, originalContextReferencesVerified: true,
  chinesePrompt: chinese, chinesePromptEmbedded: true, contentInterceptionAbsent: true, sources,
  dictationPromptSha256: digest(dictationPromptBytes), dictationPromptEmbedded: true,
  desktopAcceptance: 'pending uninterrupted foreground interval', activated: false,
}
await writeFile(output, JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({packageIntegrityPassed: true, originalDshPackages: names.size, originalDshFiles: provenance.files.length, executableSha256: report.executableSha256, output}, null, 2))
