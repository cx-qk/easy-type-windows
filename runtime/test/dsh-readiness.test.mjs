import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waitForDshReadiness } from '../dsh.mjs'

test(
  'a short recording waits until the background DSH warm-up becomes ready',
  { timeout: 1000 },
  async () => {
    let phase = 'waking'
    const provider = { preparation: { snapshot: () => ({ phase }) } }
    const transition = setTimeout(() => {
      phase = 'ready'
    }, 5)
    try {
      await waitForDshReadiness(provider, new AbortController().signal)
      assert.equal(phase, 'ready')
    } finally {
      clearTimeout(transition)
    }
  },
)

test('waiting for DSH warm-up is cancelled with the caller', { timeout: 1000 }, async () => {
  const controller = new AbortController()
  const provider = { preparation: { snapshot: () => ({ phase: 'waking' }) } }
  const waiting = waitForDshReadiness(provider, controller.signal)
  controller.abort(new Error('test caller cancelled'))
  await assert.rejects(
    waiting,
    (error) => error.name === 'AbortError' || error.message === 'test caller cancelled',
  )
})

test('non-waking states remain under the original DSH provider readiness rules', async () => {
  for (const phase of ['ready', 'standby', 'unprepared', 'checking', 'failed', 'cancelled']) {
    let reads = 0
    const provider = {
      preparation: {
        snapshot: () => {
          reads++
          return { phase }
        },
      },
    }
    await waitForDshReadiness(provider)
    assert.equal(reads, 1, phase)
  }
})
