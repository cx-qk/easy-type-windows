import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { createDsh } from '../runtime/dsh.mjs'

// Developer acceptance test for our own Tauri/WebView2 app. Chromium supplies a
// file-backed microphone; the actual DSH MediaRecorder and resampler still run.
const root = resolve(import.meta.dirname, '..')
const argumentsList = process.argv.slice(2)
const option = (name, fallback) => {
  const index = argumentsList.indexOf(name)
  return index < 0 ? fallback : argumentsList[index + 1]
}
const output = resolve(option('--output', join(root, 'artifacts/desktop-capture')))
const port = Number(option('--port', '9445'))
const prepareOnly = argumentsList.includes('--prepare-fixture')
const polishEnabled = argumentsList.includes('--polish')
const executableArgument = argumentsList.find(
  (argument, index) =>
    !argument.startsWith('--') &&
    (index === 0 || !['--output', '--port'].includes(argumentsList[index - 1])),
)
if (!prepareOnly && !executableArgument) {
  throw new Error(
    'Usage: node scripts/desktop-capture-acceptance.mjs <easy-type.exe> [--polish] [--port 9445] [--output directory]',
  )
}
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, 'Invalid CDP port')
await mkdir(output, { recursive: true })
const sourceAudio = join(root, 'artifacts/zh.mp3')
assert.ok(existsSync(sourceAudio), 'Cache the official SenseVoice artifacts/zh.mp3 fixture first')
const pcm = execFileSync(
  process.env.EASY_TYPE_FFMPEG || 'ffmpeg',
  [
    '-v',
    'error',
    '-i',
    sourceAudio,
    '-af',
    'adelay=500:all=1,apad=pad_dur=1',
    '-ar',
    '48000',
    '-ac',
    '1',
    '-f',
    's16le',
    'pipe:1',
  ],
  { maxBuffer: 8 * 1024 * 1024, windowsHide: true },
)
function wave(samples, sampleRate) {
  const wav = Buffer.alloc(44 + samples.length)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples.length, 40)
  samples.copy(wav, 44)
  return wav
}
const microphoneFile = join(output, 'official-chinese-fake-microphone.wav')
const fixture = wave(pcm, 48000)
await writeFile(microphoneFile, fixture)
if (prepareOnly) {
  console.log(
    JSON.stringify({ microphoneFile, seconds: pcm.length / 96000, bytes: fixture.length }),
  )
  process.exit(0)
}

const executable = resolve(executableArgument)
assert.ok((await stat(executable)).isFile(), 'Desktop executable does not exist')
const asrTraceDirectory = join(output, 'asr-payloads')
const previousAsrTraceFiles = new Set(await readdir(asrTraceDirectory).catch(() => []))
process.env.EASY_TYPE_TEST_ASR_TRACE = asrTraceDirectory
await import('./trace-test-asr-payload.mjs')
const asrTraceModule = pathToFileURL(join(root, 'scripts/trace-test-asr-payload.mjs')).href
const traceDirectory = process.env.EASY_TYPE_TEST_MODEL_TRACE
const previousTraceFiles = new Set(
  traceDirectory ? await readdir(traceDirectory).catch(() => []) : [],
)
const started = performance.now()
const report = {
  checkedAt: new Date().toISOString(),
  executable,
  executableSha256: createHash('sha256')
    .update(await readFile(executable))
    .digest('hex'),
  fixture: {
    source: 'https://huggingface.co/FunAudioLLM/SenseVoiceSmall/resolve/main/example/zh.mp3',
    sourceSha256: createHash('sha256')
      .update(await readFile(sourceAudio))
      .digest('hex'),
    microphoneFile,
    microphoneSha256: createHash('sha256').update(fixture).digest('hex'),
    durationSeconds: pcm.length / 96000,
    format: '48000 Hz mono PCM16; 500 ms leading silence; 1 s trailing silence',
  },
  checks: [],
  polishEnabled,
  scope:
    'Browser capture, original DSH parity and native output transport; model quality is recorded separately',
  consoleErrors: [],
  passed: false,
}
const child = spawn(executable, [], {
  env: {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${asrTraceModule}`]
      .filter(Boolean)
      .join(' '),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
      `--remote-debugging-port=${port}`,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture="${microphoneFile}%noloop"`,
    ].join(' '),
    WEBVIEW2_USER_DATA_FOLDER: join(output, `webview-profile-${Date.now()}`),
    EASY_TYPE_OFFLINE: '1',
  },
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
})
let startup = ''
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    startup = (startup + chunk.toString()).slice(-16000)
  })
}
let browser, page, originalConfig, previousClipboard, originalDsh, invoke
let configChanged = false,
  clipboardSaved = false,
  microphoneStarted = false,
  testClipboard
const waitUntil = async (read, accept, label, milliseconds = 30000) => {
  const deadline = performance.now() + milliseconds
  let last
  while (performance.now() < deadline) {
    last = await read()
    if (accept(last)) return last
    await delay(100)
  }
  throw new Error(`${label} timed out: ${JSON.stringify(last)}`)
}
try {
  await waitUntil(
    async () => {
      if (child.exitCode !== null) throw new Error(`Desktop exited ${child.exitCode}: ${startup}`)
      try {
        return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok
      } catch {
        return false
      }
    },
    Boolean,
    'WebView2 CDP',
    45000,
  )
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  page = await waitUntil(
    async () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find(
          (candidate) =>
            candidate.url().includes('tauri.localhost') &&
            !/#(?:capsule|ask)/.test(candidate.url()),
        ),
    Boolean,
    'Main WebView',
  )
  page.on('pageerror', (error) => report.consoleErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text())
  })
  invoke = (command, args) =>
    page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
      command,
      args,
    })
  await page.getByRole('heading', { name: 'Easy Type', exact: true }).waitFor({ timeout: 30000 })
  originalConfig = await invoke('get_config')
  assert.equal(originalConfig.stt_provider, 'dsh-local')
  // Do not replace an image/file-only clipboard that the text API cannot restore.
  previousClipboard = await invoke('plugin:clipboard-manager|read_text')
  assert.equal(typeof previousClipboard, 'string', 'Cannot preserve the current clipboard text')
  clipboardSaved = true
  const config = {
    ...originalConfig,
    polish_enabled: polishEnabled,
    history_enabled: true,
    insertion_strategy: 'clipboardCopyOnly',
    output_mode: 'clipboard',
  }
  await invoke('update_config', { config })
  configChanged = true
  const effective = await invoke('get_config')
  assert.equal(effective.polish_enabled, polishEnabled)
  assert.equal(effective.insertion_strategy, 'clipboardCopyOnly')
  report.checks.push({
    name: `native settings select ${polishEnabled ? 'DSH plus local LFM' : 'raw DSH recognition'} and safe clipboard-only output`,
    passed: true,
  })
  const initialStatus = await invoke('local_model_status')
  report.initialModelStatus = initialStatus
  assert.ok(
    !['unprepared', 'failed', 'cancelled'].includes(initialStatus.speech.phase),
    'Speech models must already be prepared',
  )
  if (initialStatus.speech.phase === 'standby')
    await invoke('prepare_local_models', { component: 'speech' })
  const readyStatus = await waitUntil(
    () => invoke('local_model_status'),
    (status) => {
      if (['failed', 'cancelled', 'unprepared'].includes(status.speech.phase))
        throw new Error(JSON.stringify(status.speech))
      return status.speech.phase === 'ready'
    },
    'Original DSH worker readiness',
    120000,
  )
  report.readyModelStatus = readyStatus
  report.coldStartToSpeechReadySeconds = (performance.now() - started) / 1000
  await page.evaluate(() => {
    const evidence = {
      invocations: [],
      recordings: [],
      constraints: [],
      offlineRenders: [],
      stages: [],
      wavBase64: null,
    }
    window.__easyCaptureEvidence = evidence
    const observeInvocation = (command, args, carrier) => {
      if (command.startsWith('dsh_capture_') && command !== 'dsh_capture_volume') {
        evidence.invocations.push({
          command,
          id: args?.id,
          error: args?.error,
          carrier,
          at: performance.now(),
        })
        if (command === 'dsh_capture_complete')
          evidence.wavBase64 = args.wavBase64 ?? args.wav_base64
      }
    }
    const nativeInvoke = window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__)
    const monitoredInvoke = (command, args, ...rest) => {
      observeInvocation(command, args, 'invoke')
      return nativeInvoke(command, args, ...rest)
    }
    window.__TAURI_INTERNALS__.invoke = monitoredInvoke
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, options) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href)
      if (url.hostname === 'ipc.localhost' && typeof options?.body === 'string') {
        try {
          observeInvocation(
            decodeURIComponent(url.pathname.slice(1)),
            JSON.parse(options.body),
            'fetch',
          )
        } catch {}
      }
      return nativeFetch(input, options)
    }
    evidence.instrumentation = {
      invokeWritable: Object.getOwnPropertyDescriptor(window.__TAURI_INTERNALS__, 'invoke')
        ?.writable,
      invokeHookInstalled: window.__TAURI_INTERNALS__.invoke === monitoredInvoke,
    }
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      evidence.constraints.push(constraints)
      const stream = await getUserMedia(constraints)
      evidence.track = stream.getAudioTracks()[0]?.getSettings()
      return stream
    }
    const NativeRecorder = window.MediaRecorder
    window.MediaRecorder = new Proxy(NativeRecorder, {
      construct(Target, args) {
        const recorder = Reflect.construct(Target, args)
        const item = { type: recorder.mimeType }
        evidence.recordings.push(item)
        for (const operation of ['start', 'stop']) {
          const original = recorder[operation].bind(recorder)
          recorder[operation] = (...parameters) => {
            item[operation] = performance.now()
            return original(...parameters)
          }
        }
        return recorder
      },
    })
    const NativeOfflineContext = window.OfflineAudioContext
    window.OfflineAudioContext = new Proxy(NativeOfflineContext, {
      construct(Target, args) {
        evidence.offlineRenders.push(args)
        return Reflect.construct(Target, args)
      },
    })
    const heading = [...document.querySelectorAll('h2')].find(
      (element) => element.textContent === '随时开口',
    )
    const observer = new MutationObserver(() => {
      const text = heading?.textContent
      if (text && evidence.stages.at(-1)?.stage !== text)
        evidence.stages.push({ stage: text, at: performance.now() })
    })
    if (heading) observer.observe(heading, { childList: true, characterData: true, subtree: true })
    window.__easyCaptureObserver = observer
  })
  const previousEntries = await invoke('get_history', { limit: 200, offset: 0 })
  const previousIds = new Set(previousEntries.map((entry) => entry.id))
  const recordStarted = performance.now()
  await page.getByRole('button', { name: '开始录音', exact: true }).click()
  await page.getByRole('button', { name: '结束录音', exact: true }).waitFor({ timeout: 30000 })
  microphoneStarted = true
  await delay(Math.ceil((report.fixture.durationSeconds + 0.3) * 1000))
  const stopRequested = performance.now()
  await page.getByRole('button', { name: '结束录音', exact: true }).click()
  const entry = await waitUntil(
    () => invoke('get_history', { limit: 200, offset: 0 }),
    (entries) => entries.find((item) => !previousIds.has(item.id)),
    'Completed native history entry',
    120000,
  )
  const completed = entry.find((item) => !previousIds.has(item.id))
  microphoneStarted = false
  report.stopToHistorySeconds = (performance.now() - stopRequested) / 1000
  report.recordStartToHistorySeconds = (performance.now() - recordStarted) / 1000
  await page.getByRole('heading', { name: '随时开口', exact: true }).waitFor({ timeout: 10000 })
  const evidence = await page.evaluate(() => {
    window.__easyCaptureObserver?.disconnect()
    return window.__easyCaptureEvidence
  })
  report.capture = { ...evidence, wavBase64: undefined }
  assert.ok(
    evidence.invocations.some((item) => item.command === 'dsh_capture_ready'),
    'DSH browser capture did not become ready',
  )
  assert.ok(
    evidence.invocations.some((item) => item.command === 'dsh_capture_complete'),
    'DSH browser capture did not finish',
  )
  assert.ok(
    !evidence.invocations.some((item) => item.command === 'dsh_capture_failed'),
    JSON.stringify(evidence.invocations),
  )
  assert.equal(evidence.constraints[0]?.audio?.echoCancellation, true)
  assert.equal(evidence.constraints[0]?.audio?.noiseSuppression, true)
  assert.equal(evidence.recordings.length, 1)
  assert.ok(evidence.recordings[0].stop > evidence.recordings[0].start)
  assert.equal(evidence.offlineRenders[0]?.[0], 1)
  assert.equal(evidence.offlineRenders[0]?.[2], 16000)
  const capturedWav = Buffer.from(evidence.wavBase64 || '', 'base64')
  assert.ok(capturedWav.length > 44)
  assert.equal(capturedWav.subarray(0, 4).toString(), 'RIFF')
  assert.equal(capturedWav.readUInt32LE(24), 16000)
  await writeFile(join(output, 'captured-dsh.wav'), capturedWav)
  delete evidence.wavBase64
  report.capture = {
    ...evidence,
    wavBytes: capturedWav.length,
    wavSha256: createHash('sha256').update(capturedWav).digest('hex'),
    durationSeconds: (capturedWav.length - 44) / 32000,
  }
  report.stageDurations = evidence.stages.slice(0, -1).map((stage, index) => ({
    stage: stage.stage,
    milliseconds: evidence.stages[index + 1].at - stage.at,
  }))
  report.checks.push({
    name: 'real DSH MediaRecorder, echo cancellation, noise suppression and native 16k resampling',
    passed: true,
  })
  report.nativeResult = {
    id: completed.id,
    rawText: completed.raw_text,
    finalText: completed.polished_text,
    outputStatus: completed.output_status,
    outputError: completed.output_error,
    durationMs: completed.duration_ms,
  }
  testClipboard = completed.polished_text
  assert.ok(completed.raw_text.trim(), 'Native DSH recognized no speech')
  if (!polishEnabled)
    assert.equal(
      completed.polished_text,
      completed.raw_text,
      'Raw recognition mode changed the transcript',
    )
  else {
    assert.ok(completed.polished_text.trim(), 'Local LFM produced no output')
    report.languageRetention = {
      rawContainsChinese: /\p{Script=Han}/u.test(completed.raw_text),
      finalContainsChinese: /\p{Script=Han}/u.test(completed.polished_text),
    }
  }
  if (polishEnabled) {
    assert.ok(
      ['copied', 'clipboard_fallback'].includes(completed.output_status),
      'Polish output was not copied',
    )
    if (completed.output_error) report.intentionalClipboardOutputWarning = completed.output_error
  } else assert.equal(completed.output_status, 'copied')
  assert.equal(
    await invoke('plugin:clipboard-manager|read_text'),
    testClipboard,
    'Clipboard output differs from the native result',
  )
  console.log(
    JSON.stringify({
      phase: 'native_capture_complete',
      rawText: completed.raw_text,
      stopToHistorySeconds: report.stopToHistorySeconds,
      wavBytes: capturedWav.length,
    }),
  )
  const originalPath =
    process.env.EASY_TYPE_DSH_SOURCE ||
    'C:/Program Files/nodejs/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-experimental-speech-to-text-sensevoice/lib/index.js'
  assert.ok(existsSync(originalPath), 'Installed original DSH is required for parity acceptance')
  originalDsh = await createDsh(
    readyStatus.modelDirectory,
    await import(pathToFileURL(originalPath)),
  )
  await delay(300)
  await waitUntil(
    async () => originalDsh.provider.preparation.snapshot(),
    (state) => ['standby', 'ready'].includes(state.phase),
    'Installed DSH initial resource inspection',
    30000,
  )
  originalDsh.provider.preparation.prepare()
  await waitUntil(
    async () => originalDsh.provider.preparation.snapshot(),
    (state) => {
      if (state.phase === 'failed') throw new Error(JSON.stringify(state))
      return state.phase === 'ready'
    },
    'Installed DSH reference worker',
    120000,
  )
  const referenceStarted = performance.now()
  const reference = await originalDsh.provider.transcribe(
    {
      audio: capturedWav,
      language:
        originalConfig.stt_language === 'multi' ? 'auto' : originalConfig.stt_language || 'auto',
    },
    new AbortController().signal,
  )
  report.originalDshSeconds = (performance.now() - referenceStarted) / 1000
  report.referenceText = reference.text
  report.asrPayloads = await Promise.all(
    (await readdir(asrTraceDirectory))
      .filter((name) => !previousAsrTraceFiles.has(name))
      .map(async (name) => ({
        file: join(asrTraceDirectory, name),
        ...JSON.parse(await readFile(join(asrTraceDirectory, name), 'utf8')),
      })),
  )
  assert.ok(
    report.asrPayloads.some((payload) => payload.pid === process.pid),
    'Installed original DSH payload trace is missing',
  )
  assert.ok(
    report.asrPayloads.some((payload) => payload.pid !== process.pid),
    'Native DSH worker payload trace is missing',
  )
  for (const payload of report.asrPayloads) {
    assert.equal(payload.bytes, capturedWav.length, 'ASR input byte length changed')
    assert.equal(payload.sha256, report.capture.wavSha256, 'ASR input audio bytes changed')
  }
  assert.equal(
    completed.raw_text,
    reference.text,
    'Native recording pipeline differs from original DSH for the same captured WAV',
  )
  report.checks.push({
    name: 'browser-captured audio matches installed DSH; native final text matches clipboard',
    passed: true,
  })
  assert.deepEqual(report.consoleErrors, [])
  await page.screenshot({ path: join(output, 'complete.png') })
  report.passed = true
} catch (error) {
  report.error = error.stack || String(error)
  report.startupTail = startup
  if (page) {
    await page.screenshot({ path: join(output, 'error.png') }).catch(() => {})
    report.alerts = await page
      .getByRole('alert')
      .allTextContents()
      .catch(() => [])
  }
  process.exitCode = 1
} finally {
  if (invoke) {
    if (microphoneStarted) await invoke('abort_recording').catch(() => {})
    if (configChanged) {
      try {
        const current = await invoke('get_config')
        await invoke('update_config', {
          config: {
            ...current,
            polish_enabled: originalConfig.polish_enabled,
            history_enabled: originalConfig.history_enabled,
            insertion_strategy: originalConfig.insertion_strategy,
            output_mode: originalConfig.output_mode,
          },
        })
        report.configRestored = true
      } catch (error) {
        report.configRestoreError = String(error)
        report.passed = false
        process.exitCode = 1
      }
    }
    if (clipboardSaved) {
      try {
        const current = await invoke('plugin:clipboard-manager|read_text')
        if (current === previousClipboard) report.clipboardRestored = true
        else if (current === testClipboard) {
          await invoke('plugin:clipboard-manager|write_text', { text: previousClipboard })
          report.clipboardRestored = true
        } else
          report.clipboardRestoreSkipped =
            'Clipboard changed after the test; preserved the newer content'
      } catch (error) {
        report.clipboardRestoreError = String(error)
        report.passed = false
        process.exitCode = 1
      }
    }
    await invoke('plugin:process|exit', { code: 0 }).catch(() => {})
  }
  await originalDsh?.close().catch(() => {})
  await browser?.close().catch(() => {})
  if (child.exitCode === null) {
    await delay(1000)
    if (child.exitCode === null) child.kill()
  }
  const timings = [
    ...startup.matchAll(
      /\[Pipeline Timing\] Total stop\(\): (\d+)ms \(STT: (\d+)ms, LLM: (\d+)ms, Output\+Save: (\d+)ms\)/g,
    ),
  ].at(-1)
  if (timings)
    report.nativePipelineTiming = {
      totalStopMs: Number(timings[1]),
      sttMs: Number(timings[2]),
      llmMs: Number(timings[3]),
      outputAndSaveMs: Number(timings[4]),
    }
  if (traceDirectory)
    report.modelRequestTraces = (await readdir(traceDirectory).catch(() => []))
      .filter((name) => !previousTraceFiles.has(name))
      .map((name) => join(traceDirectory, name))
  await writeFile(join(output, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
}
