import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { DictationHost } from '../dictation-host.mjs'

const session = '00000000-0000-0000-0000-000000000001'
const next = '00000000-0000-0000-0000-000000000002'

async function until(check, attempts = 160) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (check()) return
    await delay(15)
  }
  assert.fail('Dictation did not reach the expected state')
}

test('cancelling a cold recording releases the next recording', async () => {
  let starts = 0
  const owner = {
    snapshot: () => ({ phase: 'standby' }),
    async enqueue(_job, signal) {
      starts++
      await delay(1000, undefined, { signal })
    },
  }
  const host = new DictationHost(owner)
  try {
    await host.start(session, 'zh')
    host.cancel(session)
    await until(() => host.active === null)
    assert.equal(host.result(session).error, 'Dictation cancelled')
    await host.start(next, 'zh')
    assert.equal(starts, 2)
  } finally {
    await host.close()
  }
})

test('buffers audio during a cold start and sends bounded batches to the worker', async () => {
  const coldStart = Promise.withResolvers()
  const received = []
  const server = createServer(async (request, response) => {
    let bytes = 0
    for await (const chunk of request) bytes += chunk.length
    if (request.url === '/stream/audio') received.push(bytes)
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ sealed: [] }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = new DictationHost({
    snapshot: () => ({ phase: 'standby' }),
    async enqueue(job, signal) {
      await coldStart.promise
      return job({ url: 'http://127.0.0.1:' + server.address().port, token: 'test' }, signal)
    },
  })
  try {
    await host.start(session, 'zh')
    for (let offset = 0; offset < 32_800; offset += 800) {
      host.audio(session, offset, Buffer.alloc(1600))
    }
    host.finish(session, 32_800)
    const finished = host.active.job
    coldStart.resolve()
    await finished
    assert.equal(host.result(session).state, 'finished')
    assert.deepEqual(received, [64_000, 1600])
  } finally {
    coldStart.resolve()
    await host.close()
    server.closeAllConnections()
    server.close()
  }
})

test('the host accepts PCM and EOS during a decode, ignores its late preview, and closes all pending PCM', async () => {
  let waitingPreview
  const calls = []
  const server = createServer(async (request, response) => {
    const reply = (value) =>
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    for await (const _chunk of request) {
      /* drain request */
    }
    calls.push(request.url)
    if (request.url === '/stream/preview') {
      waitingPreview = () => reply({ sealed: [], partial: { id: 0, end: 800, text: 'old' } })
    } else if (request.url.startsWith('/stream/finish')) {
      reply({ sealed: [{ id: 0, start: 0, end: 801, text: 'final' }] })
    } else {
      reply({ sealed: [] })
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const owner = {
    snapshot: () => ({ phase: 'ready' }),
    enqueue: (job, signal) =>
      job({ url: 'http://127.0.0.1:' + server.address().port, token: 'test' }, signal),
    start: () => ({ url: 'http://127.0.0.1:' + server.address().port, token: 'test' }),
    stop: () => server.closeAllConnections(),
  }
  const host = new DictationHost(owner)
  try {
    await host.start(session, 'zh')
    assert.deepEqual(host.audio(session, 0, Buffer.alloc(1600)), { samples: 800 })
    await until(() => waitingPreview)
    assert.deepEqual(host.audio(session, 800, Buffer.alloc(2)), { samples: 801 })
    assert.deepEqual(host.finish(session, 801), { samples: 801 })
    waitingPreview()
    await until(() => host.result(session).state === 'finished')
    assert.equal(host.result(session).partial, null)
    assert.equal(host.result(session).sealed[0].text, 'final')
    assert.deepEqual(calls.slice(-3), [
      '/stream/preview',
      '/stream/audio',
      '/stream/finish?samples=801',
    ])

    waitingPreview = null
    await host.start(next, 'zh')
    host.audio(next, 0, Buffer.alloc(1600))
    await until(() => waitingPreview)
    host.cancel(next)
    await until(() => host.result(next).state === 'failed')
    assert.equal(host.result(next).partial, null)
    assert.equal(host.active, null)

    waitingPreview = null
    await host.start(session, 'zh')
    host.audio(session, 0, Buffer.alloc(1600))
    await until(() => waitingPreview)
    host.finish(session, 800)
    const start = performance.now()
    await until(() => host.result(session).state === 'failed', 420)
    assert.ok(performance.now() - start < 6500, 'worker deadline must win over the EOS deadline')
    assert.equal(host.active, null)
    assert.equal(host.result(session).partial, null)

    await host.start(next, 'zh')
    host.finish(next, 0)
    await until(() => host.result(next).state === 'finished')
  } finally {
    await host.close()
    server.closeAllConnections()
    server.close()
  }
})
