import { LocalLlama } from '../runtime/llama.mjs'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
const source = await readFile(new URL('../src-tauri/src/llm/prompt.rs', import.meta.url), 'utf8')
const system = source.match(/const BASE_PROMPT: &str = r#"([\s\S]*?)"#;/)[1]
const modelPath = join(
  process.env.APPDATA,
  'com.easytype.desktop/models/lfm/LFM2.5-1.2B-Instruct-Q4_K_M.gguf',
)
const reports = []
for (const forceCpu of [true, false]) {
  const model = new LocalLlama(modelPath, { forceCpu })
  try {
    let time = performance.now()
    const base = await model.start(),
      loadingMs = performance.now() - time
    const props = await (
      await fetch(base + '/props', { headers: { authorization: `Bearer ${model.key}` } })
    ).json()
    for (const raw of ['你好世界', '明天下午四点半开会预算是三千五百元不要改成五千元']) {
      time = performance.now()
      const value = await (
        await fetch(base + '/v1/chat/completions', {
          method: 'POST',
          headers: { authorization: `Bearer ${model.key}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: `<transcription>\n${raw}\n</transcription>` },
            ],
            temperature: 0.1,
            top_k: 50,
            repeat_penalty: 1.05,
            max_tokens: 512,
            stream: false,
          }),
        })
      ).json()
      const report = {
        backend: model.backend,
        loadingMs,
        raw,
        output: value.choices?.[0]?.message?.content,
        ms: performance.now() - time,
        timings: value.timings,
        usage: value.usage,
      }
      reports.push(report)
      console.log(JSON.stringify(report))
    }
    await writeFile(`artifacts/lfm-${model.backend}-props.json`, JSON.stringify(props, null, 2))
  } finally {
    await model.close()
  }
}
await writeFile('artifacts/lfm-runtime-comparison.json', JSON.stringify(reports, null, 2))
