import { LocalLlama } from '../runtime/llama.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const request = JSON.parse(await readFile(process.argv[2], 'utf8'))
const messagesHash = createHash('sha256').update(JSON.stringify(request.messages)).digest('hex')
const reports = []
for (const forceCpu of [true, false]) {
  const model = new LocalLlama(
    join(process.env.APPDATA, 'com.easytype.desktop/models/lfm/LFM2.5-1.2B-Instruct-Q4_K_M.gguf'),
    { forceCpu, device: process.argv[3] },
  )
  try {
    const base = await model.start()
    const profiles = forceCpu
      ? [['official', {}]]
      : [
          ['official', {}],
          ['official-warm', {}],
          ['top-p-0.1', { top_p: 0.1 }],
          ['greedy', { temperature: 0 }],
          ['repeat-1', { repeat_penalty: 1 }],
          ['openwhispr-local', { temperature: 0.7, top_k: 40, top_p: 0.95, repeat_penalty: 1 }],
        ]
    for (const [profile, override] of profiles) {
      const started = performance.now()
      const body = { ...request, ...override, stream: false, max_tokens: 512 }
      const value = await (
        await fetch(base + '/v1/chat/completions', {
          method: 'POST',
          headers: { authorization: `Bearer ${model.key}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json()
      const report = {
        backend: model.backend,
        profile,
        messagesHash,
        params: {
          temperature: body.temperature,
          top_k: body.top_k,
          top_p: body.top_p,
          repeat_penalty: body.repeat_penalty,
        },
        output: value.choices?.[0]?.message?.content,
        timings: value.timings,
        ms: performance.now() - started,
      }
      reports.push(report)
      console.log(JSON.stringify(report))
    }
  } finally {
    await model.close()
  }
}
await writeFile('artifacts/preserved-prompt-parameters.json', JSON.stringify(reports, null, 2))
