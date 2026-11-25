import { mkdir, cp, readdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { existsSync, createWriteStream } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..'),
  bin = join(root, 'runtime/bin')
await mkdir(bin, { recursive: true })
const platform = process.platform === 'win32' ? 'win' : process.platform
if (!['win', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(process.arch))
  throw new Error('Unsupported desktop target')
const nodeVersion = '24.22.3',
  llamaVersion = 'b12359'
const provenance = { nodeVersion, llamaVersion, platform, arch: process.arch, files: [] }
async function download(url, destination) {
  console.log(`Downloading ${url}`)
  const response = await fetch(url, { signal: AbortSignal.timeout(600000) })
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}: ${url}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination))
  return createHash('sha256')
    .update(await readFile(destination))
    .digest('hex')
}
if (platform === 'win') {
  await cp(process.execPath, join(bin, 'node.exe'))
} else if (!existsSync(join(bin, 'node'))) {
  const filename = `node-v${nodeVersion}-${platform}-${process.arch}.tar.gz`
  const archive = join(bin, filename)
  const digest = await download(`https://nodejs.org/dist/v${nodeVersion}/${filename}`, archive)
  const checksums = await (
    await fetch(`https://nodejs.org/dist/v${nodeVersion}/SHASUMS256.txt`)
  ).text()
  if (!checksums.split('\n').some((line) => line.startsWith(digest) && line.endsWith(filename)))
    throw new Error('Node runtime checksum mismatch')
  execFileSync('tar', ['-xzf', archive, '-C', bin])
  await cp(
    join(bin, `node-v${nodeVersion}-${platform}-${process.arch}/bin/node`),
    join(bin, 'node'),
  )
  await chmod(join(bin, 'node'), 0o755)
}
const destination = join(bin, 'llama')
if (platform === 'darwin' && !existsSync(join(destination, 'llama-server'))) {
  const filename = `llama-${llamaVersion}-bin-macos-${process.arch}.tar.gz`
  const archive = join(bin, filename)
  await mkdir(destination, { recursive: true })
  const digest = await download(
    `https://github.com/ggml-org/llama.cpp/releases/download/${llamaVersion}/${filename}`,
    archive,
  )
  provenance.files.push({ name: filename, sha256: digest })
  execFileSync('tar', ['-xf', archive, '-C', destination])
  async function find(dir, target) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, item.name)
      if (item.isFile() && item.name === target) return dir
      if (item.isDirectory()) {
        const match = await find(path, target)
        if (match) return match
      }
    }
  }
  const target = 'llama-server'
  const actual = await find(destination, target)
  if (!actual) throw new Error('llama-server is absent from the release archive')
  await chmod(join(actual, target), 0o755)
}
const licenses = join(root, 'runtime/licenses')
await mkdir(licenses, { recursive: true })
await Promise.all(
  [
    ['Node-LICENSE', `https://raw.githubusercontent.com/nodejs/node/v${nodeVersion}/LICENSE`],
    [
      'llama-LICENSE',
      `https://raw.githubusercontent.com/ggml-org/llama.cpp/${llamaVersion}/LICENSE`,
    ],
    [
      'LFM-LICENSE',
      'https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/resolve/8ed288026e23958ad9dfa92d53ed773a8eee7125/LICENSE',
    ],
  ].filter(([name]) => platform !== 'win' || name === 'Node-LICENSE').map(async ([name, url]) => {
    const path = join(licenses, name)
    if (!existsSync(path)) await download(url, path)
  }),
)
await writeFile(join(bin, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n')
console.log(`Prepared ${platform}-${process.arch} desktop runtime`)
