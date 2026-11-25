import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import {
  checkSpeechModels,
  downloadSources,
  downloadSpeechModels,
  importSpeechModels,
  speechModelPaths,
} from './models.mjs'
import { installSpeechEngine, speechEngineInstalled } from './speech-engine.mjs'

const workerPath = fileURLToPath(new URL('./speech-worker.mjs', import.meta.url))

export class SpeechService {
  info = { name: 'SenseVoiceSmall (INT8)', downloadSources }
  state = { phase: 'checking' }
  components = { engine: false, sensevoice: false, vad: false }
  queue = Promise.resolve()
  task = null
  worker = null
  connection = null
  lifetime = new AbortController()

  constructor(root) {
    this.root = root
  }

  snapshot() {
    return this.state
  }

  async inspect() {
    const existing = await checkSpeechModels(this.root)
    this.components = {
      engine: speechEngineInstalled(this.root),
      sensevoice: existing.model && existing.tokens,
      vad: existing.vad,
    }
    return existing
  }

  async initialize() {
    try {
      await this.inspect()
      this.state = {
        phase: Object.values(this.components).every(Boolean) ? 'standby' : 'unprepared',
      }
      this.warm()
    } catch (error) {
      this.state = { phase: 'failed', message: error.message }
    }
  }

  prepare(source) {
    if (source && !downloadSources.includes(source)) throw new Error('不支持这个模型下载源')
    if (this.task || !['unprepared', 'failed', 'cancelled'].includes(this.state.phase)) return
    const controller = new AbortController()
    const { signal } = controller
    this.state = { phase: 'downloading', resource: 'sherpa-onnx' }
    const done = (async () => {
      await installSpeechEngine(this.root, AbortSignal.any([signal, AbortSignal.timeout(180_000)]))
      const existing = await this.inspect()
      await downloadSpeechModels(this.root, existing, source, signal, (state) => {
        this.state = state
      })
      this.state = { phase: 'checking' }
      await this.inspect()
      signal.throwIfAborted()
      this.state = { phase: 'standby' }
      this.warm()
    })()
      .catch((error) => {
        this.state = signal.aborted
          ? { phase: 'cancelled' }
          : { phase: 'failed', message: error.message }
      })
      .finally(() => {
        this.task = null
      })
    this.task = { controller, done }
  }

  async import(path) {
    if (!['unprepared', 'failed', 'cancelled'].includes(this.state.phase) || this.task)
      throw new Error('请取消准备任务，或继续使用已经校验的模型')
    this.state = { phase: 'checking' }
    try {
      await importSpeechModels(path, this.root)
      await this.initialize()
    } catch (error) {
      this.state = { phase: 'failed', message: error.message }
      throw error
    }
  }

  async cancel() {
    this.task?.controller.abort()
    await this.task?.done
  }

  async start(signal) {
    signal.throwIfAborted()
    if (this.connection) return this.connection
    if (this.state.phase !== 'standby') throw new Error('请先准备本地语音识别组件')
    this.state = { phase: 'waking' }
    const token = randomBytes(32).toString('hex')
    const config = {
      ...speechModelPaths(this.root),
      dataRoot: this.root,
      threads: 2,
      vadThreshold: 0.5,
      minSpeechSeconds: 0.25,
      minSilenceSeconds: 0.5,
      vadOnsetPaddingSeconds: 0.3,
      segmentSeconds: 30,
      maxAudioBytes: 4 * 1024 * 1024,
    }
    const worker = spawn(process.execPath, [workerPath, JSON.stringify(config)], {
      env: { ...process.env, EASY_TYPE_SPEECH_TOKEN: token },
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    })
    this.worker = worker
    worker.once('exit', () => {
      if (this.worker === worker) {
        this.worker = null
        this.connection = null
        this.state = { phase: 'standby' }
      }
    })
    const output = createInterface({ input: worker.stdout })
    try {
      const startup = AbortSignal.any([signal, AbortSignal.timeout(30000)])
      const port = await Promise.race([
        once(output, 'line', { signal: startup }).then(([line]) => JSON.parse(line).port),
        once(worker, 'exit', { signal: startup }).then(() => {
          throw new Error('语音识别进程提前退出')
        }),
      ])
      startup.throwIfAborted()
      if (!Number.isInteger(port) || port < 1 || port > 65535 || worker.exitCode !== null)
        throw new Error('语音识别进程未返回有效端口')
      this.connection = { url: 'http://127.0.0.1:' + port, token }
      this.state = { phase: 'ready' }
      return this.connection
    } finally {
      output.close()
      worker.stdout.resume()
    }
  }

  stop() {
    const worker = this.worker
    this.worker = null
    this.connection = null
    if (['waking', 'ready'].includes(this.state.phase)) this.state = { phase: 'standby' }
    worker?.kill()
  }

  enqueue(job, requestSignal) {
    const signal = AbortSignal.any([
      this.lifetime.signal,
      ...(requestSignal ? [requestSignal] : []),
    ])
    const next = this.queue.then(async () => {
      signal.throwIfAborted()
      try {
        return await job(await this.start(signal), signal)
      } catch (error) {
        this.stop()
        throw error
      }
    })
    this.queue = next.catch(() => {})
    return next
  }

  warm() {
    if (this.state.phase === 'standby')
      void this.enqueue(() => {}).catch((error) => {
        if (!this.lifetime.signal.aborted) console.error('Speech warm-up failed:', error.message)
      })
  }

  transcribe(audio, language, signal) {
    return this.enqueue(async (worker, jobSignal) => {
      const response = await fetch(
        worker.url + '/transcribe?language=' + encodeURIComponent(language),
        {
          method: 'POST',
          headers: { authorization: 'Bearer ' + worker.token },
          body: audio,
          signal: AbortSignal.any([jobSignal, AbortSignal.timeout(60000)]),
        },
      )
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '语音识别失败')
      return result
    }, signal)
  }

  async close() {
    this.lifetime.abort()
    await this.cancel()
    await this.queue
    this.stop()
  }
}
