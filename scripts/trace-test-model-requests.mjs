// Test-only Node preload: save model bodies from an explicitly instrumented
// fake-microphone run. No authorization headers or production audio are logged.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const directory = process.env.EASY_TYPE_TEST_MODEL_TRACE
if (directory) {
  const originalFetch = globalThis.fetch
  let count = 0
  globalThis.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.pathname === '/v1/chat/completions' && options?.body) {
      const body = JSON.parse(options.body)
      if (body.model === 'LFM2.5-1.2B-Instruct') {
        mkdirSync(directory, { recursive: true })
        writeFileSync(
          join(directory, `request-${process.pid}-${++count}.json`),
          JSON.stringify(body, null, 2),
        )
      }
    }
    return originalFetch(input, options)
  }
}
