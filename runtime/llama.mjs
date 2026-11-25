import { spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { randomBytes } from 'node:crypto'

export class LocalLlama {
  pending = null
  child = null
  url = null
  key = randomBytes(32).toString('hex')
  backend = 'pending'
  constructor(modelPath, options = {}) {
    this.modelPath = modelPath
    this.forceCpu = options.forceCpu || process.env.EASY_TYPE_FORCE_CPU === '1'
    this.device = options.device || process.env.EASY_TYPE_LLM_DEVICE || 'Vulkan0'
  }
  async start() {
    if (this.url) return this.url
    if (!this.pending)
      this.pending = this.launch().finally(() => {
        this.pending = null
      })
    return this.pending
  }
  async launch(useGpu = !this.forceCpu) {
    const vulkan =
      useGpu &&
      process.platform === 'win32' &&
      existsSync(join(import.meta.dirname, 'bin/llama-vulkan'))
    const directory = join(import.meta.dirname, vulkan ? 'bin/llama-vulkan' : 'bin/llama')
    const offload = useGpu && (vulkan || process.platform === 'darwin')
    this.backend = vulkan ? 'vulkan' : offload ? 'metal' : 'cpu'
    async function find(dir) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (
          entry.isFile() &&
          entry.name === (process.platform === 'win32' ? 'llama-server.exe' : 'llama-server')
        )
          return path
        if (entry.isDirectory()) {
          const match = await find(path)
          if (match) return match
        }
      }
    }
    const executable = await find(directory).catch(() => null)
    if (!executable)
      throw new Error('Local inference runtime is missing; run npm run runtime:prepare')
    const root = dirname(executable)
    const socket = createServer()
    await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve))
    const port = socket.address().port
    await new Promise((resolve) => socket.close(resolve))
    const url = `http://127.0.0.1:${port}`
    const child = spawn(
      executable,
      [
        '-m',
        this.modelPath,
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--ctx-size',
        '8192',
        '--parallel',
        '1',
        '--threads',
        '4',
        '--n-gpu-layers',
        offload ? '99' : '0',
        ...(vulkan ? ['--device', this.device] : []),
        '--api-key',
        this.key,
        '--jinja',
        '--no-webui',
      ],
      { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    )
    this.child = child
    let errorText = '',
      failed
    child.stderr.on('data', (chunk) => {
      errorText = (errorText + chunk.toString()).slice(-4000)
    })
    child.on('error', (error) => {
      failed = error
    })
    child.on('exit', () => {
      if (this.child === child) {
        this.url = null
        this.child = null
      }
    })
    try {
      for (let i = 0; i < 180; i++) {
        if (failed) throw failed
        if (child.exitCode !== null) throw new Error(`Local model failed to load: ${errorText}`)
        try {
          const response = await fetch(`${url}/health`, {
            headers: { authorization: `Bearer ${this.key}` },
            signal: AbortSignal.timeout(1000),
          })
          if (response.ok) {
            this.url = url
            return url
          }
        } catch {}
        await delay(500)
      }
      throw new Error('Local model startup timed out')
    } catch (error) {
      child.kill()
      await new Promise((resolve) => {
        if (child.exitCode !== null) resolve()
        else child.once('exit', resolve)
      })
      if (offload) return this.launch(false)
      throw error
    }
  }
  async close() {
    const child = this.child
    if (!child) return
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill()
    await Promise.race([exited, delay(3000)])
    if (child.exitCode === null) child.kill('SIGKILL')
    this.child = null
    this.url = null
  }
}
