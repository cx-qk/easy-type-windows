import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'

const version = '1.13.8'
const packages = [
  ['sherpa-onnx-node', 'MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag=='],
  ['sherpa-onnx-win-x64', 'oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g=='],
]
const bundledRequire = createRequire(import.meta.url)
const extract = promisify(execFile)
const managed = process.platform === 'win32' && process.arch === 'x64'
const engineDir = (dataRoot) => join(dataRoot, 'runtime', `sherpa-onnx-${version}`)

function installed(directory) {
  return ['sherpa-onnx-node/sherpa-onnx.js', ...[
    'sherpa-onnx.node', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll',
    'sherpa-onnx-c-api.dll', 'sherpa-onnx-cxx-api.dll',
  ].map((file) => `sherpa-onnx-win-x64/${file}`)].every((file) =>
    existsSync(join(directory, 'node_modules', file)),
  )
}

export function speechEngineInstalled(dataRoot) {
  if (!managed) return true
  if (installed(engineDir(dataRoot))) return true
  try {
    bundledRequire.resolve('sherpa-onnx-win-x64/sherpa-onnx.node')
    return true
  } catch {
    return false
  }
}

export function loadSpeechEngine(dataRoot) {
  const directory = engineDir(dataRoot)
  const require = managed && installed(directory)
    ? createRequire(join(directory, 'package.json')) : bundledRequire
  return require('sherpa-onnx-node')
}

export async function installSpeechEngine(dataRoot, signal) {
  if (speechEngineInstalled(dataRoot)) return
  const directory = engineDir(dataRoot)
  const root = join(dataRoot, 'runtime')
  await mkdir(root, { recursive: true })
  const staging = await mkdtemp(join(root, 'sherpa-install-'))
  try {
    const stagedEngine = join(staging, 'engine')
    for (const [name, checksum] of packages) {
      signal.throwIfAborted()
      const url = `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error(`识别引擎下载失败（HTTP ${response.status}）`)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (createHash('sha512').update(bytes).digest('base64') !== checksum)
        throw new Error('识别引擎文件校验失败')
      const archive = join(staging, `${name}.tgz`)
      const destination = join(stagedEngine, 'node_modules', name)
      await writeFile(archive, bytes, { signal })
      await mkdir(destination, { recursive: true })
      await extract(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
        ['-xzf', archive, '--strip-components', '1', '-C', destination], { signal, windowsHide: true })
    }
    if (!installed(stagedEngine)) throw new Error('识别引擎文件不完整')
    signal.throwIfAborted()
    if ((await stat(directory).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })) && !installed(directory)) {
      await rename(directory, join(staging, 'previous-incomplete'))
    }
    try {
      await rename(stagedEngine, directory)
    } catch (error) {
      if (!installed(directory)) throw error
    }
  } finally {
    // mkdtemp creates this directory directly below the application data root.
    await rm(staging, { recursive: true, force: true }).catch(() => {})
  }
}
