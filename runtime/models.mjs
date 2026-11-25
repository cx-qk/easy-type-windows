import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, stat, rename, rm, copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import speechAssets from './speech-assets.json' with { type: 'json' }
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const downloadSources = [
  'https://huggingface.co',
  'https://hf-mirror.com',
  'https://modelscope.cn',
]
const mirrorRepo = 'WEAAEW/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const resources = [
  ['model', 'models/sensevoice-onnx', speechAssets.models.int8],
  ['tokens', 'models/sensevoice-onnx', speechAssets.tokens],
  ['vad', 'models/silero', speechAssets.vad],
]

export async function checkSpeechModels(root) {
  return Object.fromEntries(
    await Promise.all(
      resources.map(async ([key, directory, asset]) => [
        key,
        await matchesAsset(join(root, directory, asset.name), asset),
      ]),
    ),
  )
}

export const speechModelPaths = (root) =>
  Object.fromEntries(
    resources.map(([key, directory, asset]) => [key, join(root, directory, asset.name)]),
  )

function downloadUrl(origin, key, asset) {
  if (origin !== 'https://modelscope.cn') return new URL(new URL(asset.url).pathname, origin)
  if (key === 'vad') return new URL(new URL(asset.url).pathname, 'https://hf-mirror.com')
  return new URL('/models/' + mirrorRepo + '/resolve/master/' + asset.name, origin)
}

export async function downloadSpeechModels(root, existing, source, signal, progress) {
  const origins = source ? [source] : downloadSources
  const totalBytes = resources.reduce((sum, [, , asset]) => sum + asset.bytes, 0)
  let completed = 0
  for (const [key, directory, asset] of resources) {
    signal.throwIfAborted()
    if (existing[key]) {
      completed += asset.bytes
      continue
    }
    const folder = join(root, directory)
    await mkdir(folder, { recursive: true })
    const staging = await mkdtemp(join(folder, 'download-'))
    const temporary = join(staging, asset.name)
    try {
      let lastError
      for (const origin of origins) {
        try {
          const request = AbortSignal.any([signal, AbortSignal.timeout(300_000)])
          const response = await fetch(downloadUrl(origin, key, asset), { signal: request })
          if (!response.ok || !response.body) throw new Error('HTTP ' + response.status)
          const hash = createHash('sha256')
          let received = 0
          const meter = new Transform({
            transform(chunk, _, callback) {
              received += chunk.length
              if (received > asset.bytes) return callback(new Error('语音文件超过预期大小'))
              hash.update(chunk)
              progress({
                phase: 'downloading',
                resource: asset.name,
                totalBytes,
                completedBytes: completed + received,
              })
              callback(null, chunk)
            },
          })
          await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temporary), {
            signal: request,
          })
          if (received !== asset.bytes || hash.digest('hex') !== asset.sha256)
            throw new Error('语音文件校验失败')
          signal.throwIfAborted()
          await rename(temporary, join(folder, asset.name))
          completed += received
          lastError = undefined
          break
        } catch (error) {
          signal.throwIfAborted()
          lastError = error
        }
      }
      if (lastError) throw lastError
    } finally {
      // The operation owns this unique staging directory inside the model folder.
      await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }
}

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
export async function importSpeechModels(source, destination) {
  const lock = speechAssets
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
    if (!found) throw new Error(`Missing or mismatched speech asset: ${asset.name}`)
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
