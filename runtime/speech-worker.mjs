import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { DictationSegments, sampleRate } from './dictation-segments.mjs'
import { loadSpeechEngine } from './speech-engine.mjs'

const config = JSON.parse(process.argv[2])
const token = process.env.EASY_TYPE_SPEECH_TOKEN
if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw new Error('Speech worker requires a private token')
delete process.env.EASY_TYPE_SPEECH_TOKEN
const sherpa = loadSpeechEngine(config.dataRoot)
const expected = Buffer.from('Bearer ' + token)
const frameLength = 512
const languages = new Set(['auto', 'zh', 'en', 'yue', 'ja', 'ko'])
const native = {
  featConfig: { sampleRate, featureDim: 80 },
  modelConfig: {
    senseVoice: { model: config.model, language: 'auto', useInverseTextNormalization: 1 },
    tokens: config.tokens,
    numThreads: config.threads,
    provider: 'cpu',
    debug: 0,
  },
}
const recognizer = new sherpa.OfflineRecognizer(native)
function selectLanguage(language) {
  if (!languages.has(language)) throw new RequestError('Unsupported language')
  native.modelConfig.senseVoice.language = language
  recognizer.setConfig(native)
}

function detector(maxDuration) {
  return new sherpa.Vad(
    {
      sileroVad: {
        model: config.vad,
        threshold: config.vadThreshold,
        minSilenceDuration: config.minSilenceSeconds,
        minSpeechDuration: config.minSpeechSeconds,
        maxSpeechDuration: maxDuration,
        windowSize: frameLength,
      },
      sampleRate,
      numThreads: config.threads,
      provider: 'cpu',
      debug: 0,
    },
    maxDuration + config.minSilenceSeconds + 1,
  )
}

function decode(samples) {
  const stream = recognizer.createStream()
  stream.acceptWaveform({ sampleRate, samples })
  recognizer.decode(stream)
  return recognizer.getResult(stream).text
}

class RequestError extends Error {}

function recognizeCompleteAudio(samples) {
  const vad = detector(config.segmentSeconds)
  const sealed = []
  function drain() {
    while (!vad.isEmpty()) {
      const segment = vad.front(false)
      const onset = sealed.length === 0 ? Math.round(config.vadOnsetPaddingSeconds * sampleRate) : 0
      const start = Math.max(0, segment.start - onset)
      const end = segment.start + segment.samples.length
      sealed.push({
        id: sealed.length,
        start,
        end,
        text: decode(samples.subarray(start, end)).trim(),
      })
      vad.pop()
    }
  }
  for (let offset = 0; offset < samples.length; offset += frameLength) {
    vad.acceptWaveform(samples.subarray(offset, offset + frameLength))
    drain()
  }
  vad.flush()
  drain()
  return sealed
}

function transcribe(wav, language) {
  // The host supplies canonical WAV, using 16 kHz mono signed PCM.
  if (
    wav.length < 46 ||
    wav.length % 2 ||
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    wav.toString('ascii', 36, 40) !== 'data' ||
    wav.readUInt32LE(4) + 8 !== wav.length ||
    wav.readUInt32LE(40) + 44 !== wav.length ||
    !wav
      .subarray(20, 36)
      .equals(Buffer.from([1, 0, 1, 0, 128, 62, 0, 0, 0, 125, 0, 0, 2, 0, 16, 0]))
  ) {
    throw new RequestError('Invalid PCM WAV')
  }
  selectLanguage(language)
  const started = performance.now()
  const pcm = wav.subarray(44)
  const samples = Float32Array.from(
    { length: pcm.length / 2 },
    (_, index) => pcm.readInt16LE(index * 2) / 32768,
  )
  const texts = recognizeCompleteAudio(samples).map(({ text }) => text)
  return {
    text: texts.filter(Boolean).join(' ').trim(),
    audioSeconds: samples.length / sampleRate,
    inferenceSeconds: (performance.now() - started) / 1000,
  }
}

async function readBody(request, limit) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > limit) throw new RequestError('Speech audio exceeds the request limit')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, bytes)
}

let session = null
const server = createServer(async (request, response) => {
  const reply = (status, value) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
  const actual = Buffer.from(request.headers.authorization ?? '')
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    request.resume()
    return reply(401, { error: 'Unauthorized' })
  }
  const url = new URL(request.url, 'http://localhost')
  const language = url.searchParams.get('language') ?? 'auto'
  try {
    if (request.method !== 'POST') return reply(404, { error: 'Unknown endpoint' })
    if (url.pathname === '/transcribe') {
      const audio = await readBody(request, config.maxAudioBytes)
      if (session) return reply(409, { error: 'Dictation in progress' })
      return reply(200, transcribe(audio, language))
    }
    if (url.pathname === '/stream/start') {
      if (session) return reply(409, { error: 'Dictation in progress' })
      selectLanguage(language)
      session = new DictationSegments(detector(config.segmentSeconds), decode, {
        preRoll: Math.round(config.vadOnsetPaddingSeconds * sampleRate),
        onset: Math.round(config.minSpeechSeconds * sampleRate),
      })
      return reply(200, { started: true })
    }
    if (!session) return reply(404, { error: 'No active dictation' })
    if (url.pathname === '/stream/audio')
      return reply(200, session.push(await readBody(request, sampleRate * 4)))
    if (url.pathname === '/stream/preview') return reply(200, session.preview())
    if (url.pathname === '/stream/finish') {
      const total = url.searchParams.get('samples')
      if (total === null || Number(total) !== session.length)
        throw new RequestError('Missing dictation audio')
      const samples = session.audio.subarray(0, session.length)
      session = null
      return reply(200, { sealed: samples.length ? recognizeCompleteAudio(samples) : [] })
    }
    return reply(404, { error: 'Unknown endpoint' })
  } catch (error) {
    return reply(error instanceof RequestError ? 400 : 500, {
      error: error.message,
      code: error instanceof RequestError ? 'invalid-input' : 'inference-error',
    })
  }
})

await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n')

process.stdin.resume()
process.stdin.on('end', () => {
  server.close()
  server.closeAllConnections()
})
