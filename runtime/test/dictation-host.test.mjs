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

test('cancelling a cold recording restores standby for the next recording', async () => {
  let phase = 'standby'
  let starts = 0
  const owner = {
    snapshot: () => ({ phase }),
    publish: (state) => { phase = state.phase },
    enqueue: (job, signal) => job(signal),
    async start(signal) {
      starts++
      phase = 'waking'
      await delay(1000, undefined, { signal })
    },
    // DSH has no registered worker to stop until startup succeeds.
    stop: async () => {},
  }
  const host = new DictationHost({ preparation: owner })
  try {
    await host.start(session, 'zh')
    assert.equal(phase, 'waking')
    host.cancel(session)
    await until(() => host.active === null)
    assert.equal(host.result(session).error, 'Dictation cancelled')
    assert.equal(phase, 'standby')

    await host.start(next, 'zh')
    assert.equal(starts, 2)
  } finally {
    await host.close()
  }
})

test('the host accepts PCM and EOS during a decode, ignores its late preview, and closes all pending PCM', async () => {
  let waitingPreview
  const calls = []
  const server = createServer(async (request, response) => {
    const reply = (value) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    for await (const _chunk of request) { /* drain request */ }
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
    enqueue: (job, signal) => job(signal),
    start: () => ({ url: 'http://127.0.0.1:' + server.address().port, token: 'test' }),
    stop: () => server.closeAllConnections(),
  }
  const host = new DictationHost({ preparation: owner })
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
    assert.deepEqual(calls.slice(-3), ['/stream/preview', '/stream/audio', '/stream/finish?samples=801'])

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
