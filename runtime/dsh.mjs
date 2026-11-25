import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { Config, apply } from '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { readSpeechAssets } from './models.mjs'

const modelScopeOrigin = 'https://modelscope.cn'
const modelScopeRepo = 'WEAAEW/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'

// Background warm-up is owned by our host. The original provider accepts ready
// and standby; avoid submitting a very short recording while that warm-up is
// still publishing waking. Every other state stays the original provider's job.
export async function waitForDshReadiness(provider, signal) {
  if (provider.preparation.snapshot().phase !== 'waking') return
  const waiting = AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])])
  while (provider.preparation.snapshot().phase === 'waking') {
    waiting.throwIfAborted()
    await delay(25, undefined, { signal: waiting })
  }
}

// DSH retains model preparation, worker ownership and cancellation. The Windows
// dictation worker adds session-oriented VAD and the same native decoder.
export async function createDsh(dataRoot, source = { Config, apply }, dictation = false) {
  const host = new Context()
  const logger = {
    debug() {},
    info() {},
    warn: (...args) => console.error(...args),
    error: (...args) => console.error(...args),
  }
  const scope = host.plugin(LocalSubprocessRuntime)
  await scope.await()
  let provider, disposeProvider
  const subprocess = host.subprocess
  const workerPath = fileURLToPath(new URL(
    'worker.js', import.meta.resolve('@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'),
  ))
  const dictationPath = fileURLToPath(new URL('./dsh-dictation-worker.mjs', import.meta.url))
  const context = {
    logger,
    subprocess: dictation ? {
      spawn(options) {
        if (options.argv[1] !== workerPath) return subprocess.spawn(options)
        return subprocess.spawn({ ...options, argv: [options.argv[0], dictationPath, ...options.argv.slice(2)] })
      },
    } : subprocess,
    speechToText: {
      register(value) {
        provider = value
        return async () => {}
      },
    },
    effect(effect) {
      disposeProvider = effect()
    },
  }
  const config = source.Config({ dataRoot })
  let restoreFetch
  if (dictation && source.Config === Config) {
    const assets = await readSpeechAssets()
    const mirrorUrls = new Map([assets.models.int8, assets.tokens].map(({ name, url }) => [
      new URL(url).pathname,
      `${modelScopeOrigin}/models/${modelScopeRepo}/resolve/master/${name}`,
    ]))
    // The DSH manifest still verifies each download. Silero uses its pinned DSH source.
    const vadPath = new URL(assets.vad.url).pathname
    mirrorUrls.set(vadPath, new URL(vadPath, 'https://hf-mirror.com').href)
    const originalFetch = globalThis.fetch
    const speechFetch = (input, options) => {
      if (typeof input !== 'string' || !input.startsWith(`${modelScopeOrigin}/`)) {
        return originalFetch(input, options)
      }
      const mirror = mirrorUrls.get(new URL(input).pathname)
      return originalFetch(mirror ?? input, options)
    }
    globalThis.fetch = speechFetch
    restoreFetch = () => {
      if (globalThis.fetch === speechFetch) globalThis.fetch = originalFetch
    }
    config.modelOrigins = [...config.modelOrigins, modelScopeOrigin]
  }
  source.apply(context, config)
  if (!provider) throw new Error('DSH recognizer did not register')
  return {
    provider,
    async close() {
      try {
        await disposeProvider?.()
        scope.dispose()
        await scope.await()
      } finally {
        restoreFetch?.()
      }
    },
  }
}
