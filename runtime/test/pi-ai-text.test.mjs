import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { completeCompatibleText, listCompatibleModels } from '../pi-ai-text.mjs'

test('a configured pi-ai endpoint lists models and receives the chosen ID and separated text', async () => {
  const observed = []
  const server = createServer(async (req, res) => {
    const record = { url: req.url, auth: req.headers.authorization }
    observed.push(record)
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ id: 'model-b' }, { id: 'model-a' }, { id: 'model-b' }] }))
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    record.body = JSON.parse(Buffer.concat(chunks).toString())
    const event = (choice) => 'data: ' + JSON.stringify({
      id: 'api-test', object: 'chat.completion.chunk', created: 42,
      model: record.body.model, choices: [{ index: 0, ...choice }],
    }) + '\n\n'
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(event({ delta: { role: 'assistant', content: '看看 CI 为什么挂了？' }, finish_reason: null }))
    res.end(event({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}/gateway/v1`
    const apiKey = 'fixture-api-key'
    const options = { baseUrl, apiKey, modelId: 'model-b', systemPrompt: 'Only edit dictation.',
      text: '<transcript>看看我 CI 为什么挂了。</transcript>', maxTokens: 100, temperature: 0 }
    assert.deepEqual(await listCompatibleModels(baseUrl, apiKey, AbortSignal.timeout(2500)), ['model-a', 'model-b'])
    assert.equal(await completeCompatibleText({ ...options, signal: AbortSignal.timeout(2500) }), '看看 CI 为什么挂了？')
    assert.deepEqual(observed.map((request) => [request.url, request.auth]), [
      ['/gateway/v1/models', 'Bearer fixture-api-key'],
      ['/gateway/v1/chat/completions', 'Bearer fixture-api-key'],
    ])
    assert.equal(observed[1].body.model, 'model-b')
    assert.deepEqual(observed[1].body.messages.map(({ role, content }) => [role, content]), [
      ['system', options.systemPrompt], ['user', options.text],
    ])
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(completeCompatibleText({ ...options, signal: controller.signal }), { name: 'AbortError' })
    assert.equal(observed.length, 2)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
