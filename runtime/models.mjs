import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, stat, rename, rm, copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const LFM = Object.freeze({
  name: 'LFM2.5-1.2B-Instruct-Q4_K_M.gguf',
  bytes: 730895168,
  sha256: 'b1b3de114215d9507409a662a501a631095a479a419584e8a2ded6304b19b4f5',
  path: '/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/resolve/8ed288026e23958ad9dfa92d53ed773a8eee7125/LFM2.5-1.2B-Instruct-Q4_K_M.gguf',
})
export async function matchesAsset(path, asset) {
  try {
    if ((await stat(path)).size !== asset.bytes) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex') === asset.sha256
  } catch {
    return false
  }
}
export async function readSpeechAssets() {
  return JSON.parse(
    await readFile(
      new URL(
        '../runtime/assets.json',
        import.meta.resolve('@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'),
      ),
      'utf8',
    ),
  )
}
export async function importSpeechModels(source, destination) {
  const lock = await readSpeechAssets()
  const files = [
    [lock.models.int8, 'models/sensevoice-onnx'],
    [lock.tokens, 'models/sensevoice-onnx'],
    [lock.vad, 'models/silero'],
  ]
  const checked = []
  for (const [asset, subdir] of files) {
    const candidates = [join(source, subdir, asset.name), join(source, asset.name)]
    let found
    for (const path of candidates)
      if (await matchesAsset(path, asset)) {
        found = path
        break
      }
    if (!found) throw new Error(`Missing or mismatched DSH asset: ${asset.name}`)
    checked.push({ source: found, directory: join(destination, subdir), name: asset.name })
  }
  for (const file of checked) {
    await mkdir(file.directory, { recursive: true })
    const target = join(file.directory, file.name)
    if (file.source === target) continue
    await copyFile(file.source, `${target}.import`)
    await rename(`${target}.import`, target)
  }
}
export class LocalModels {
  state = { phase: 'checking', completedBytes: 0, totalBytes: LFM.bytes }
  task = null
  constructor(dataRoot) {
    this.directory = join(dataRoot, 'models/lfm')
    this.path = join(this.directory, LFM.name)
  }
  async inspect() {
    this.state = {
      ...this.state,
      phase: (await matchesAsset(this.path, LFM)) ? 'ready' : 'unprepared',
    }
  }
  prepare() {
    if (this.task || this.state.phase === 'ready') return
    this.abort = new AbortController()
    this.state = { phase: 'downloading', completedBytes: 0, totalBytes: LFM.bytes }
    this.task = this.download(this.abort.signal)
      .catch((error) => {
        this.state = {
          ...this.state,
          phase: this.abort.signal.aborted ? 'cancelled' : 'failed',
          message: error.message,
        }
      })
      .finally(() => {
        this.task = null
      })
  }
  async cancel() {
    this.abort?.abort()
    await this.task
  }
  async import(source) {
    if (this.task) throw new Error('Cancel the active download before importing')
    if (!(await matchesAsset(source, LFM)))
      throw new Error('Model size or SHA-256 does not match the pinned LFM model')
    await mkdir(this.directory, { recursive: true })
    const temp = `${this.path}.import`
    await copyFile(source, temp)
    await rename(temp, this.path)
    this.state = { phase: 'ready', completedBytes: LFM.bytes, totalBytes: LFM.bytes }
  }
  async download(signal) {
    await mkdir(this.directory, { recursive: true })
    const temp = `${this.path}.partial`
    let lastError
    for (const origin of ['https://huggingface.co', 'https://hf-mirror.com']) {
      signal.throwIfAborted()
      try {
        const response = await fetch(origin + LFM.path, { signal })
        if (!response.ok || !response.body)
          throw new Error(`Model download HTTP ${response.status}`)
        const hash = createHash('sha256')
        this.state = { phase: 'downloading', completedBytes: 0, totalBytes: LFM.bytes }
        const progress = new Transform({
          transform: (chunk, _, callback) => {
            hash.update(chunk)
            this.state.completedBytes += chunk.length
            callback(null, chunk)
          },
        })
        await pipeline(Readable.fromWeb(response.body), progress, createWriteStream(temp), {
          signal,
        })
        this.state.phase = 'checking'
        if (this.state.completedBytes !== LFM.bytes || hash.digest('hex') !== LFM.sha256)
          throw new Error('Model SHA-256 verification failed')
        await rename(temp, this.path)
        this.state.phase = 'ready'
        return
      } catch (error) {
        lastError = error
        await rm(temp, { force: true })
        signal.throwIfAborted()
      }
    }
    throw lastError
  }
}
