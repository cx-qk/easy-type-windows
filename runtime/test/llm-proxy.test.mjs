import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { proxyLfmCompletion } from '../llm-proxy.mjs'

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}
async function close(server) {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}

test(
  'local LFM transport preserves original messages, options and incremental SSE bytes',
  { timeout: 10000 },
  async () => {
    const first = 'data: {"choices":[{"delta":{"content":"模型原始输出"}}]}\n\n'
    const last = 'data: [DONE]\n\n'
    let release,
      captured,
      upstreamEnded = false
    const finish = new Promise((resolve) => {
      release = resolve
    })
    const upstream = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      captured = JSON.parse(body)
      assert.equal(req.headers.authorization, 'Bearer private-test-key')
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(first)
      await finish
      upstreamEnded = true
      res.end(last)
    })
    const base = await listen(upstream)
    const proxy = createServer((req, res) => {
      void (async () => {
        let body = ''
        for await (const chunk of req) body += chunk
        await proxyLfmCompletion(
          JSON.parse(body),
          { start: async () => base, key: 'private-test-key' },
          res,
        )
      })().catch((error) => res.destroy(error))
    })
    const address = await listen(proxy)
    try {
      const input = {
        model: 'original-model',
        messages: [
          { role: 'system', content: 'OpenTypeless original system and scene rules' },
          { role: 'user', content: '<transcription>\n不要改动3500元\n</transcription>' },
        ],
        stream: true,
        temperature: 0.3,
        max_tokens: 4096,
      }
      const response = await fetch(address, { method: 'POST', body: JSON.stringify(input) })
      const reader = response.body.getReader()
      const initial = await reader.read()
      assert.equal(new TextDecoder().decode(initial.value), first)
      assert.equal(upstreamEnded, false, 'the proxy must not buffer the whole generation')
      assert.deepEqual(captured, {
        ...input,
        model: 'LFM2.5-1.2B-Instruct',
        temperature: 0.1,
        top_k: 50,
        repeat_penalty: 1.05,
      })
      release()
      let tail = ''
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        tail += new TextDecoder().decode(chunk.value)
      }
      assert.equal(tail, last)
    } finally {
      release()
      await close(proxy)
      await close(upstream)
    }
  },
)

test(
  'upstream HTTP errors are forwarded for the original OpenTypeless retry handling',
  { timeout: 10000 },
  async () => {
    const body = '{"error":{"message":"original model error"}}'
    const upstream = createServer((req, res) => {
      req.resume()
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(body)
    })
    const base = await listen(upstream)
    const proxy = createServer((req, res) => {
      req.resume()
      void proxyLfmCompletion(
        { messages: [] },
        { start: async () => base, key: 'test-key' },
        res,
      ).catch((error) => res.destroy(error))
    })
    const address = await listen(proxy)
    try {
      const response = await fetch(address)
      assert.equal(response.status, 503)
      assert.equal(await response.text(), body)
    } finally {
      await close(proxy)
      await close(upstream)
    }
  },
)
