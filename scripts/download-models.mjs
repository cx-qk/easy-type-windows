// Development/acceptance cache preparation. The DSH downloader remains unmodified.
import { readFile, mkdir, stat, rm, rename } from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { LFM, matchesAsset } from '../runtime/models.mjs'

const root = resolve(import.meta.dirname, '..'),
  data = resolve(process.env.EASY_TYPE_DATA || join(root, 'runtime/data'))
const assets = JSON.parse(
  await readFile(
    join(root, 'runtime/vendor/dsh-experimental-speech-to-text-sensevoice/runtime/assets.json'),
  ),
)
const jobs = [
  { asset: assets.models.int8, directory: join(data, 'models/sensevoice-onnx') },
  { asset: assets.tokens, directory: join(data, 'models/sensevoice-onnx') },
  { asset: assets.vad, directory: join(data, 'models/silero') },
  {
    asset: { ...LFM, url: 'https://huggingface.co' + LFM.path },
    directory: join(data, 'models/lfm'),
  },
]
const queue = [],
  chunkSize = 8 * 1024 * 1024
let downloaded = 0
for (const job of jobs) {
  await mkdir(job.directory, { recursive: true })
  job.destination = join(job.directory, job.asset.name)
  if (await matchesAsset(job.destination, job.asset)) {
    console.log(`Verified ${job.asset.name}`)
    continue
  }
  job.parts = []
  for (let start = 0; start < job.asset.bytes; start += chunkSize) {
    const end = Math.min(job.asset.bytes - 1, start + chunkSize - 1),
      part = `${job.destination}.chunk-${start}`
    job.parts.push(part)
    queue.push(async () => {
      try {
        if ((await stat(part)).size === end - start + 1) return
      } catch {}
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const url = new URL(job.asset.url)
          if (attempt % 2 === 1) url.hostname = 'hf-mirror.com'
          url.searchParams.set('download', 'true')
          url.searchParams.set('part', String(start))
          const response = await fetch(url, {
            headers: { range: `bytes=${start}-${end}` },
            signal: AbortSignal.timeout(300000),
          })
          if (
            response.status !== 206 ||
            response.headers.get('content-range') !== `bytes ${start}-${end}/${job.asset.bytes}`
          ) {
            await response.body?.cancel()
            throw new Error(`Invalid range response ${response.status}`)
          }
          await pipeline(Readable.fromWeb(response.body), createWriteStream(part))
          if ((await stat(part)).size !== end - start + 1) throw new Error('Incomplete model chunk')
          downloaded += end - start + 1
          console.log(`Received ${(downloaded / 1e6).toFixed(1)} MB`)
          return
        } catch (error) {
          if (attempt === 3) throw error
          await delay(1000 * (attempt + 1))
        }
      }
    })
  }
}
const transfers = await Promise.allSettled(
  Array.from({ length: 16 }, async () => {
    while (queue.length) await queue.shift()()
  }),
)
const failed = transfers.find(result => result.status === 'rejected')
if (failed) throw failed.reason
for (const job of jobs) {
  if (!job.parts) continue
  const temp = `${job.destination}.verified`,
    stream = createWriteStream(temp),
    hash = createHash('sha256')
  for (const part of job.parts)
    for await (const chunk of createReadStream(part)) {
      hash.update(chunk)
      if (!stream.write(chunk)) await new Promise((resolve) => stream.once('drain', resolve))
    }
  await new Promise((resolve, reject) => {
    stream.on('error', reject)
    stream.end(resolve)
  })
  if (hash.digest('hex') !== job.asset.sha256)
    throw new Error(`Model SHA-256 mismatch: ${job.asset.name}`)
  await rename(temp, job.destination)
  for (const part of job.parts) await rm(part)
  console.log(`SHA-256 verified ${job.asset.name}`)
}
