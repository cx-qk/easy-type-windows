import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const stage = process.argv.includes('--staged')
const base = new URL(stage ? '../.desktop-build/runtime/' : './', import.meta.url)
const { DictationHost } = await import(new URL('dictation-host.mjs', base))
const { SpeechService } = await import(new URL('speech.mjs', base))
const dataRoot = resolve(
  process.env.EASY_TYPE_DATA || join(process.env.APPDATA || 'runtime/data', 'com.easytype.desktop'),
)
const fixture = resolve(
  process.argv.slice(2).find((arg) => arg !== '--staged') ||
    'artifacts/desktop-capture-release/captured-dsh.wav',
)
const wav = await readFile(fixture)
assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
assert.equal(wav.toString('ascii', 36, 40), 'data', 'Pass a canonical 16 kHz mono PCM fixture')
assert.equal(wav.readUInt32LE(24), 16000, 'The speech fixture must be at 16 kHz')
const speech = new SpeechService(dataRoot)
const host = new DictationHost(speech)

try {
  await speech.initialize()
  assert.ok(
    ['standby', 'waking', 'ready'].includes(speech.snapshot().phase),
    'Prepare the speech engine and models in the application data directory first',
  )
  const result = await speech.transcribe(wav, 'zh')
  assert.match(
    result.text,
    /\p{Script=Han}{2}/u,
    'Expected recognizable text from the Chinese fixture',
  )
  const id = '00000000-0000-0000-0000-000000000001'
  await host.start(id, 'zh')
  for (let offset = 44; offset < wav.length; offset += 3200) {
    while (host.active?.queued > 16000) await delay(15)
    host.audio(id, (offset - 44) / 2, wav.subarray(offset, offset + 3200))
    if (offset % 32000 === 44) await delay(15)
  }
  host.finish(id, (wav.length - 44) / 2)
  await host.active?.job
  const final = host.result(id)
  assert.equal(final.state, 'finished', final.error)
  assert.equal(
    final.sealed
      .map((segment) => segment.text)
      .filter(Boolean)
      .join(' '),
    result.text,
  )
  const retry = '00000000-0000-0000-0000-000000000002'
  await host.start(retry, 'zh')
  host.cancel(retry)
  await host.active?.job
  assert.equal(host.result(retry).error, 'Dictation cancelled')
  const repeated = await speech.transcribe(wav, 'zh')
  assert.equal(repeated.text, result.text)
  console.log(
    JSON.stringify(
      {
        model: speech.info.name,
        fixture,
        text: result.text,
        audioSeconds: result.audioSeconds,
        streamingMatches: true,
        cancellationAndRetry: true,
      },
      null,
      2,
    ),
  )
} finally {
  await host.close()
  await speech.close()
}
