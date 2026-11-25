import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { matchesAsset, LocalModels, importSpeechModels } from '../models.mjs'

test('OpenTypeless prompt assembly, context rules and chat protocol remain upstream originals', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../opentypeless-provenance.json', import.meta.url)),
  )
  for (const file of manifest.files) {
    const bytes = await readFile(new URL(`../../${file.path}`, import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path)
  }
})

test('DSH browser audio implementation is copied exactly from the original plugin', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../dsh-audio-provenance.json', import.meta.url)),
  )
  const source = await readFile(
    new URL('../vendor/dsh-experimental-client-ui-voice-input/lib/client.js', import.meta.url),
  )
  const output = await readFile(new URL('../../src/vendor/dsh-audio.js', import.meta.url))
  assert.equal(createHash('sha256').update(source).digest('hex'), manifest.sourceSha256)
  assert.equal(createHash('sha256').update(output).digest('hex'), manifest.outputSha256)
  const block = source.subarray(
    source.indexOf('\t\t//#region lib/types/client/audio.js'),
    source.indexOf('\t\t//#endregion', source.indexOf('\t\t//#region lib/types/client/audio.js')) +
      '\t\t//#endregion'.length,
  )
  assert.equal(output.subarray(0, block.length).compare(block), 0)
})

test('vendored DSH sources are byte-for-byte identical to the imported installation', async () => {
  const manifest = JSON.parse(await readFile(new URL('../dsh-provenance.json', import.meta.url)))
  for (const file of manifest.files) {
    const content = await readFile(new URL(`../${file.path}`, import.meta.url))
    assert.equal(createHash('sha256').update(content).digest('hex'), file.sha256, file.path)
  }
})
test('model imports reject incomplete or unpinned files before accepting them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'easy-type-model-test-'))
  try {
    const fake = join(root, 'wrong.gguf')
    await writeFile(fake, 'invalid')
    assert.equal(await matchesAsset(fake, { bytes: 7, sha256: 'wrong' }), false)
    const model = new LocalModels(root)
    await assert.rejects(model.import(fake), /SHA-256/)
    await assert.rejects(importSpeechModels(root, join(root, 'target')), /DSH asset/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test(
  'private runtime rejects unauthenticated/browser calls and exits with its parent pipe',
  { timeout: 15000 },
  async () => {
    const data = await mkdtemp(join(tmpdir(), 'easy-type-runtime-test-'))
    const token = randomBytes(32).toString('hex')
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('../server.mjs', import.meta.url)), data],
      {
        env: { ...process.env, EASY_TYPE_TOKEN: token },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    )
    let first = ''
    try {
      const port = await new Promise((resolve, reject) => {
        child.stdout.on('data', (chunk) => {
          first += chunk
          if (first.includes('\n')) resolve(JSON.parse(first.split('\n')[0]).port)
        })
        child.once('exit', (code) => reject(new Error(`Runtime exited ${code}`)))
      })
      const url = `http://127.0.0.1:${port}/status`
      assert.equal((await fetch(url)).status, 401)
      assert.equal(
        (
          await fetch(url, {
            headers: { authorization: `Bearer ${token}`, origin: 'https://example.com' },
          })
        ).status,
        401,
      )
      const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
      assert.equal(response.status, 200)
      const state = await response.json()
      assert.equal(state.polish.phase, 'unprepared')
      const exited = once(child, 'exit')
      child.stdin.end()
      assert.equal((await exited)[0], 0)
    } finally {
      if (child.exitCode === null) child.kill()
      await rm(data, { recursive: true, force: true })
    }
  },
)
