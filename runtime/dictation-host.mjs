import { setTimeout as delay } from 'node:timers/promises'
import { maximumSamples, sampleRate } from './dictation-segments.mjs'

// Capture can get ahead of inference while the local worker reloads after cancellation.
const limitQueuedSamples = 10 * sampleRate
const workerBatchBytes = 2 * sampleRate * Int16Array.BYTES_PER_ELEMENT

function fail(message, status) {
  throw Object.assign(new Error(message), { status })
}

export class DictationHost {
  constructor(provider) {
    this.provider = provider
    this.active = null
    this.last = null
  }

  async start(id, language) {
    if (!/^[a-f0-9-]{36}$/.test(id)) fail('Invalid dictation session', 400)
    if (this.active?.controller.signal.aborted) await this.active.job
    if (this.active) fail('Dictation in progress', 409)
    const preparation = this.provider
    const phase = preparation.snapshot().phase
    if (!['ready', 'standby', 'waking'].includes(phase))
      fail('Prepare the local speech model before recording', 409)
    const session = {
      id,
      language,
      controller: new AbortController(),
      count: 0,
      queue: [],
      queued: 0,
      ending: false,
      timeout: null,
      revision: 0,
      sealed: [],
      partial: null,
      state: 'recording',
    }
    this.active = session
    this.last = session
    session.job = this.run(session)
      .catch((error) => {
        session.error = session.controller.signal.reason?.message || error.message
        session.state = 'failed'
      })
      .finally(() => {
        clearTimeout(session.timeout)
        session.queue.length = 0
        if (this.active === session) this.active = null
      })
    return { id }
  }

  get(id) {
    if (this.last?.id !== id) fail('Unknown dictation session', 404)
    return this.last
  }

  audio(id, offset, audio) {
    const session = this.get(id)
    if (session.ending || session.state !== 'recording') fail('Dictation is ending', 409)
    const count = audio.length / 2
    if (
      !audio.length ||
      !Number.isInteger(count) ||
      offset !== session.count ||
      offset + count > maximumSamples ||
      session.queued + count > limitQueuedSamples
    ) {
      session.controller.abort(new Error('Invalid or excessive queued dictation audio'))
      fail('Invalid or excessive queued dictation audio', 400)
    }
    session.queue.push(audio)
    session.count += count
    session.queued += count
    return { samples: session.count }
  }

  finish(id, totalSamples) {
    const session = this.get(id)
    if (session.count !== totalSamples) {
      session.controller.abort(new Error('Incomplete dictation audio'))
      fail('Incomplete dictation audio', 400)
    }
    if (!session.ending && session.state === 'recording') {
      session.ending = true
      session.partial = null
      session.revision++
      session.timeout = setTimeout(
        () => session.controller.abort(new Error('Dictation has timed out')),
        8000,
      )
    }
    return { samples: session.count }
  }

  cancel(id) {
    const session = this.get(id)
    if (this.active === session) session.controller.abort(new Error('Dictation cancelled'))
    session.partial = null
    session.sealed = []
    return { cancelled: true }
  }

  result(id) {
    const { revision, state, sealed, partial, error } = this.get(id)
    return { revision, state, sealed, partial, error }
  }

  close() {
    if (!this.active) return
    this.active.controller.abort(new Error('Speech runtime is shutting down'))
    return this.active.job
  }

  async run(session) {
    const signal = session.controller.signal
    await this.provider.enqueue(async (worker, jobSignal) => {
      const remote = async (path, body) => {
        const response = await fetch(worker.url + path, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + worker.token },
          body,
          signal: AbortSignal.any([jobSignal, AbortSignal.timeout(5000)]),
        })
        const value = await response.json()
        if (!response.ok) throw new Error(value.error ?? 'Speech recognition worker failed')
        jobSignal.throwIfAborted()
        return value
      }
      await remote('/stream/start?language=' + encodeURIComponent(session.language))
      let previewAfter = 0
      let dirty = false
      while (!jobSignal.aborted) {
        if (session.queue.length) {
          const audio = Buffer.concat(session.queue.splice(0))
          for (let offset = 0; offset < audio.length; offset += workerBatchBytes) {
            const batch = audio.subarray(offset, offset + workerBatchBytes)
            const update = await remote('/stream/audio', batch)
            session.queued -= batch.length / Int16Array.BYTES_PER_ELEMENT
            if (update.sealed.length > session.sealed.length) {
              session.sealed = update.sealed
              session.partial = null
              session.revision++
            }
          }
          dirty = true
        }
        if (session.ending) {
          if (session.queue.length) continue
          const final = await remote('/stream/finish?samples=' + session.count)
          session.sealed = final.sealed
          session.partial = null
          session.revision++
          session.state = 'finished'
          return
        }
        if (dirty && performance.now() >= previewAfter) {
          const started = performance.now()
          const update = await remote('/stream/preview')
          const elapsed = performance.now() - started
          if (!session.ending && update.partial?.id === session.sealed.length) {
            session.partial = update.partial
            session.revision++
          }
          previewAfter = performance.now() + Math.max(200 - elapsed, elapsed / 2)
          dirty = false
        }
        if (!session.queue.length) await delay(20, undefined, { signal: jobSignal })
      }
      jobSignal.throwIfAborted()
    }, signal)
  }
}
