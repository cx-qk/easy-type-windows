import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { matchesAsset, importSpeechModels } from '../models.mjs'

test('OpenTypeless prompt assembly, context rules and chat protocol remain upstream originals', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../opentypeless-provenance.json', import.meta.url)),
  )
  for (const file of manifest.files) {
    const bytes = await readFile(new URL(`../../${file.path}`, import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path)
  }
})

test('model imports reject incomplete or unpinned files before accepting them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'easy-type-model-test-'))
  try {
    const fake = join(root, 'wrong.gguf')
    await writeFile(fake, 'invalid')
    assert.equal(await matchesAsset(fake, { bytes: 7, sha256: 'wrong' }), false)
    await assert.rejects(importSpeechModels(root, join(root, 'target')), /speech asset/)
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
      assert.ok(['checking', 'unprepared'].includes(state.speech.phase))
      assert.equal(state.speechProvider.name, 'SenseVoiceSmall (INT8)')
      assert.equal('polish' in state, false)
      const removed = await fetch(new URL('/v1/chat/completions', url), {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token },
      })
      assert.equal(removed.status, 404)
      const fixture = createServer(async (req, res) => {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const { model, messages } = JSON.parse(Buffer.concat(chunks).toString())
        if (
          req.url !== '/v1/chat/completions' ||
          req.headers.authorization !== 'Bearer fixture-key' ||
          model !== 'fixture-model' ||
          !['明天开会', '{"transcript":"明天开会"}', '{"instruction":"精简","selection":"明天开会"}'].includes(messages.at(-1).content)
        ) {
          return res.writeHead(400).end()
        }
        const event = {
          id: 'fixture',
          object: 'chat.completion.chunk',
          created: 42,
          model,
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: messages.at(-1).content.includes('selection') ? '{"action":"replace","text":"明日开会"}' : messages.at(-1).content.includes('transcript') ? 'Meeting tomorrow.' : '明天开会。' },
              finish_reason: 'stop',
            },
          ],
        }
        res
          .writeHead(200, { 'content-type': 'text/event-stream' })
          .end('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n')
      })
      await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve))
      try {
        const cleaned = await fetch(new URL('/dictation/cleanup', url), {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify({
            systemPrompt: '补充标点。',
            text: '明天开会',
            connection: {
              baseUrl: 'http://127.0.0.1:' + fixture.address().port + '/v1',
              apiKey: 'fixture-key',
              modelId: 'fixture-model',
            },
          }),
        })
        assert.equal(cleaned.status, 200, await cleaned.clone().text())
        assert.deepEqual(await cleaned.json(), { text: '明天开会。' })
        for (const [input, expected] of [
          [{text: '明天开会'}, {action: 'answer', text: '明天开会。'}],
          [{text: '明天开会', target: 'en'}, {action: 'translate', text: 'Meeting tomorrow.'}],
          [{text: '精简', selection: '明天开会'}, {action: 'replace', text: '明日开会'}],
        ]) {
          const response = await fetch(new URL('/dictation/voice', url), {
            method: 'POST',
            headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: JSON.stringify({ ...input, connection: {
              baseUrl: 'http://127.0.0.1:' + fixture.address().port + '/v1',
              apiKey: 'fixture-key', modelId: 'fixture-model',
            }}),
          })
          assert.equal(response.status, 200, await response.clone().text())
          assert.deepEqual(await response.json(), expected)
        }
      } finally {
        fixture.closeAllConnections()
        fixture.close()
      }
      const exited = once(child, 'exit')
      child.stdin.end()
      assert.equal((await exited)[0], 0)
    } finally {
      if (child.exitCode === null) child.kill()
      await rm(data, { recursive: true, force: true })
    }
  },
)
