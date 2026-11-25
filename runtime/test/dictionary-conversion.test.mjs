import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { chooseDictionaryCandidates } from '../dictionary-conversion.mjs'

test('pi-ai uses the local endpoint and accepts only configured candidate IDs', async () => {
  let modelText = '[0]'
  const requests = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push({ path: request.url, body: JSON.parse(Buffer.concat(chunks).toString()) })
    const event = (choice) =>
      'data: ' +
      JSON.stringify({
        id: 'local-test',
        object: 'chat.completion.chunk',
        created: 42,
        model: 'local',
        choices: [{ index: 0, ...choice }],
      }) +
      '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(event({ delta: { role: 'assistant', content: modelText }, finish_reason: null }))
    response.end(event({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const base = 'http://127.0.0.1:' + server.address().port
    const input = {
      segments: ['open type less'],
      candidates: [{ id: 0, spoken: 'open type less', written: 'OpenTypeless' }],
    }
    const run = () =>
      chooseDictionaryCandidates(
        input,
        { baseUrl: base + '/v1', apiKey: 'local-test-key', modelId: 'fixture-chat' },
        AbortSignal.timeout(2500),
      )
    assert.deepEqual(await run(), [0])
    assert.equal(requests[0].path, '/v1/chat/completions')
    assert.ok(requests[0].body.messages.some((message) => message.content.includes('OpenTypeless')))
    modelText = '[10]'
    await assert.rejects(run, /invalid candidate/)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
