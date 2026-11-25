// Test-only preload for a file-backed microphone acceptance run. Keep only
// payload length and hash; never record headers, authentication or audio bytes.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const directory = process.env.EASY_TYPE_TEST_ASR_TRACE
if (directory) {
  const originalFetch = globalThis.fetch
  let count = 0
  globalThis.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      url.pathname === '/transcribe' &&
      ArrayBuffer.isView(options?.body)
    ) {
      const bytes = Buffer.from(
        options.body.buffer,
        options.body.byteOffset,
        options.body.byteLength,
      )
      mkdirSync(directory, { recursive: true })
      writeFileSync(
        join(directory, `payload-${process.pid}-${++count}.json`),
        JSON.stringify(
          {
            pid: process.pid,
            bytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          },
          null,
          2,
        ),
      )
    }
    return originalFetch(input, options)
  }
}
