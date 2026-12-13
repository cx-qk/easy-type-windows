import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'

const executable = resolve(process.argv[2])
const output = resolve(process.argv[3] || 'artifacts/desktop-browser-dictation')
const repeats = Number(process.env.EASY_TYPE_BROWSER_BENCHMARK_RUNS || 0)
const exercise = process.env.EASY_TYPE_DESKTOP_EXERCISE
const testFocus = exercise === 'focus' || process.env.EASY_TYPE_TEST_FOCUS_CHANGE === '1'
const fixture = resolve(
  process.env.EASY_TYPE_TEST_WAV ||
    'artifacts/desktop-capture-release/official-chinese-fake-microphone.wav',
)
const helper = resolve('scripts/native-hotkey-fixture.py')
const title = 'EasyType test input ' + Date.now()
const executableSha256 = createHash('sha256')
  .update(await readFile(executable))
  .digest('hex')
await mkdir(output, { recursive: true })
const app = spawn(executable, [], {
  windowsHide: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    EASY_TYPE_OFFLINE: exercise === 'learning' ? '0' : '1',
    WEBVIEW2_USER_DATA_FOLDER: resolve(output, 'webview-profile'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
      '--remote-debugging-port=9447',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture="' + fixture + '%noloop"',
    ].join(' '),
  },
})

const report = { executable, executableSha256, passed: false, checks: [] }
let ownedBrowser, webview, get, original, originalRuleIds, modelFixture, modelFixtureUrl
async function until(read, accept, name, timeout = 18000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await read()
    if (accept(value)) return value
    await delay(60)
  }
  throw new Error(name + ' timed out')
}

function key(name, edge) {
  execFileSync('python', [helper, 'key', name, edge, '--title', title, '--title-prefix'], {
    windowsHide: true,
  })
}

function probeFocus() {
  const command = [
    'Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes',
    '$element = [System.Windows.Automation.AutomationElement]::FocusedElement',
    'if ($element) {',
    '  $value = $null',
    '  $isValue = $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$value)',
    '  [pscustomobject]@{ Type=$element.Current.ControlType.ProgrammaticName; Class=$element.Current.ClassName; Focus=$element.Current.HasKeyboardFocus; Native=$element.Current.NativeWindowHandle; Id=$element.GetRuntimeId(); Readonly=if ($isValue) {$value.Current.IsReadOnly} } | ConvertTo-Json -Compress',
    '}',
  ].join('\n')
  try {
    return JSON.parse(
      execFileSync('powershell.exe', ['-NoProfile', '-Command', command], {
        windowsHide: true,
        encoding: 'utf8',
      }),
    )
  } catch {
    return null
  }
}

function processTreeMemory(root) {
  const command = [
    '$all = @(Get-CimInstance Win32_Process)',
    '$ids = [System.Collections.Generic.HashSet[uint32]]::new()',
    '[void]$ids.Add(' + root + ')',
    'for ($i=0;$i -lt 7;$i++) { foreach ($p in $all) { if ($ids.Contains($p.ParentProcessId)) { [void]$ids.Add($p.ProcessId) } } }',
    '$stats = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object {$ids.Contains($_.IDProcess)})',
    '[pscustomobject]@{privateMiB=[math]::Round((($stats | Measure-Object WorkingSetPrivate -Sum).Sum)/1MB,1);cpuPercent=($stats | Measure-Object PercentProcessorTime -Sum).Sum;processes=$stats.Count} | ConvertTo-Json -Compress',
  ].join('\n')
  return JSON.parse(
    execFileSync('powershell.exe', ['-NoProfile', '-Command', command], {
      windowsHide: true,
      encoding: 'utf8',
    }),
  )
}

try {
  webview = await until(
    async () =>
      chromium.connectOverCDP('http://127.0.0.1:9447', { timeout: 400 }).catch(() => null),
    Boolean,
    'Packaged WebView',
    35000,
  )
  const windows = () => webview.contexts().flatMap((context) => context.pages())
  const main = await until(
    async () =>
      windows().find(
        (page) => page.url().includes('tauri.localhost') && !/#(capsule|ask)/.test(page.url()),
      ),
    Boolean,
    'Main WebView',
  )
  const capsule = await until(
    async () => windows().find((page) => page.url().endsWith('#capsule')),
    Boolean,
    'Recording capsule',
  )
  await main.getByRole('heading', { name: 'Easy Type', exact: true }).waitFor()
  get = (command, args) =>
    main.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
      command,
      args,
    })
  original = await get('get_config')
  const config = structuredClone(original)
  const mode = exercise ? 'toggle' : 'hold'
  Object.assign(config, {
    hotkey: 'RightAlt',
    hotkey_mode: mode,
    history_enabled: exercise === 'parity',
    retain_audio: exercise === 'parity',
    dictation_conversion_enabled: exercise === 'learning',
    dictation_cleanup_enabled: false,
    polish_enabled: true,
    translate_enabled: true,
  })
  if (exercise === 'cleanup-fallback') config.stt_language = 'en'
  Object.assign(config.hotkeys, {
    dictation: { primary: 'RightAlt', modifiers: [] },
    dictationBindings: [{ primary: 'RightAlt', modifiers: [] }],
    dictationMode: mode,
  })
  await get('update_config', { config })
  assert.equal((await get('get_config')).hotkeys.ask.primary, 'Space')
  assert.equal((await get('get_config')).hotkeys.translate.primary, 'RightShift')
  await until(
    () => get('local_model_status'),
    (s) => ['standby', 'ready'].includes(s.speech.phase),
    'Cached offline ASR',
  )
  await main.evaluate(async () => {
    window.dictationTest = {
      state: 'idle', previews: [], transcripts: [], insertions: [], errors: [], warnings: [],
    }
    for (const [event, field] of [
      ['pipeline:state', 'state'],
      ['pipeline:voice_mode', 'mode'],
      ['dictation:preview', 'previews'],
      ['stt:final', 'transcripts'],
      ['pipeline:insert_result', 'insertions'],
      ['pipeline:error', 'errors'],
      ['pipeline:warning', 'warnings'],
    ]) {
      await window.__TAURI_INTERNALS__.invoke('plugin:event|listen', {
        event,
        target: { kind: 'Any' },
        handler: window.__TAURI_INTERNALS__.transformCallback(({ payload }) => {
          if (field === 'state' || field === 'mode') window.dictationTest[field] = payload
          else window.dictationTest[field].push(payload)
        }),
      })
    }
  })
  await get('plugin:window|hide', { label: 'main' }).catch(() => {})
  ownedBrowser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: false,
    args: process.env.EASY_TYPE_FORCE_CHROME_A11Y === '1' ? ['--force-renderer-accessibility'] : [],
  })
  const page = await ownedBrowser.newPage()
  await page.goto(
    'data:text/html,' +
      encodeURIComponent(
        '<title>' +
          title +
          '</title><textarea autofocus aria-label="First input"></textarea><textarea aria-label="Second input"></textarea>',
      ),
  )
  await page.bringToFront()
  execFileSync('python', [helper, 'focus', 'browser', '--title', title, '--title-prefix'], {
    windowsHide: true,
  })
  const first = page.getByRole('textbox', { name: 'First input' })
  await first.click()
  const evidence = () => main.evaluate(() => window.dictationTest)
  if (exercise === 'onset') {
    assert.equal(process.env.USERNAME, 'WDAGUtilityAccount')
    assert.equal(process.env.EASY_TYPE_OFFLINE, '1')
    // Observe the same fake microphone used by the packaged app. Wait for real
    // speech amplitude before triggering the native key, independent of boot time.
    await main.evaluate(() => {
      const media = navigator.mediaDevices
      const open = media.getUserMedia.bind(media)
      window.probe = { tracks: [], packets: 0 }
      const probe = window.probe
      window.AudioWorkletNode = class extends AudioWorkletNode {
        constructor(...args) {
          super(...args)
          this.port.addEventListener('message', ({ data }) => {
            if (data.type === 'audio') probe.packets++
          })
        }
      }
      media.getUserMedia = async (constraints) => {
        const stream = await open(constraints)
        probe.tracks.push(stream.getAudioTracks()[0])
        if (!probe.context) {
          probe.context = new AudioContext({ sinkId: { type: 'none' } })
          probe.source = probe.context.createMediaStreamSource(stream)
          probe.analyser = probe.context.createAnalyser()
          probe.source.connect(probe.analyser)
          await probe.context.resume()
        }
        return stream
      }
    })
    await get('update_config', { config: {
      ...config, microphone_pre_roll: true, history_enabled: true, retain_audio: true,
    } })
    await until(() => main.evaluate(() => {
      const { analyser } = window.probe
      if (!analyser) return false
      const samples = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(samples)
      return samples.some((v) => Math.abs(v) > 0.08)
    }), Boolean, 'Speech before key press')
    const detected = Date.now()
    await delay(220)
    assert.equal(await main.evaluate(() => window.probe.packets), 0)
    const leadMs = Date.now() - detected
    key('rightalt', 'tap')
    await until(evidence, (s) => s.previews.length > 0, 'Offline preview')
    assert.equal(await main.evaluate(() => window.probe.tracks.length), 1)
    key('rightalt', 'tap')
    await until(evidence, (s) => s.state === 'idle' && s.transcripts.length, 'Final transcript')
    const text = await until(() => first.inputValue(), Boolean, 'Inserted dictation')
    assert.match(text, /^开放时间/)
    const [id] = (await get('history_usage')).clips
    const onsetMs = await main.evaluate(async (id) => {
      const buffer = await window.__TAURI_INTERNALS__.invoke('history_audio', { id })
      const audio = await window.probe.context.decodeAudioData(new Uint8Array(buffer).buffer)
      const start = audio.getChannelData(0).findIndex((v) => Math.abs(v) > 0.08)
      return Math.round(start * 1000 / audio.sampleRate)
    }, id)
    assert.ok(onsetMs >= 0 && onsetMs < 650)
    report.checks.push({ leadMs, onsetMs, text, idlePackets: 0, reusedStream: true })
    await until(() => main.evaluate(() => window.probe.tracks.length), (n) => n === 2, 'Rearm')
    await get('update_config', { config })
    await until(() => main.evaluate(() => window.probe.tracks.every((t) => t.readyState === 'ended')), Boolean, 'Release microphone')
    await main.evaluate(() => window.probe.context.close())
    await get('clear_history')
    report.checks.push({ rearmed: true, releasedOnDisable: true })
  } else if (exercise === 'parity') {
    assert.equal(process.env.USERNAME, 'WDAGUtilityAccount')
    assert.equal(process.env.EASY_TYPE_OFFLINE, '1')
    modelFixture = createServer(async (req, res) => {
      const pieces = []
      for await (const piece of req) pieces.push(piece)
      const {messages, model} = JSON.parse(Buffer.concat(pieces).toString())
      const payload = messages.at(-1).content
      const content = payload.includes('"selection"') ? '{"action":"replace","text":"Edited"}' :
        payload.includes('"transcript"') ? 'Translated' : 'Answer fixture'
      const event = (choice) => 'data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk',
        created: 42, model, choices: [{ index: 0, ...choice }] }) + '\n\n'
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(event({delta:{role:'assistant',content},finish_reason:null}))
      res.end(event({delta:{},finish_reason:'stop'})+'data: [DONE]\n\n')
    })
    await new Promise((resolve) => modelFixture.listen(0, '127.0.0.1', resolve))
    modelFixtureUrl = 'http://127.0.0.1:' + modelFixture.address().port
    const canonical = await get('save_dictation_model_key', { baseUrl:modelFixtureUrl, apiKey:'easytype-test-only' })
    await get('update_config', { config:{...config,dictation_cleanup_base_url:canonical,dictation_cleanup_model:'fixture'} })
    async function voice(combo, mode) {
      const prior = await evidence()
      key('rightalt','down')
      key(combo, 'tap')
      key('rightalt','up')
      await until(evidence, (s) => s.mode === mode && s.previews.length > prior.previews.length, 'Ready for ' + mode)
      key('rightalt','tap')
      await until(evidence, (s) => s.state === 'idle' && s.transcripts.length > prior.transcripts.length, 'Finish ' + mode)
    }
    const priorClips = (await get('history_usage')).clips.length
    await voice('rightshift', 'translate')
    await until(() => first.inputValue(), (v) => v === 'Translated', 'Translation output')
    report.checks.push({ translation: true })
    await first.fill('Original')
    await first.selectText()
    await voice('space', 'ask')
    await until(() => first.inputValue(), (v) => v === 'Edited', 'Selection output')
    report.checks.push({ rewrite: true })
    const usage = await get('history_usage')
    assert.equal(usage.clips.length, priorClips + 2)
    assert.ok(usage.words > 0 && usage.duration > 0)
    const id = usage.clips[0]
    const wav = await main.evaluate(async (id) => {
      const buffer = await window.__TAURI_INTERNALS__.invoke('history_audio', { id })
      const bytes = new Uint8Array(buffer)
      const audio = await new AudioContext().decodeAudioData(bytes.buffer.slice(0))
      return {header: new TextDecoder().decode(bytes.slice(0, 4)), duration: audio.duration}
    }, id)
    assert.equal(wav.header, 'RIFF')
    assert.ok(wav.duration > 0)
    assert.ok((await get('download_recording', {id})).endsWith('.wav'))
    const retry = await get('retry_recording', {id})
    assert.ok(retry.trim().length > 0)
    report.checks.push({ recording: true, download: true, stats: true, retry: true })
    await first.fill('')
    await voice('space', 'ask')
    await until(async () => windows().find((p) => p.url().endsWith('#ask'))?.locator('body').innerText(), (v) => v?.includes('Answer fixture'), 'Answer window')
    assert.equal(await first.inputValue(), '')
    report.checks.push({ answerPopup: true })
    await get('clear_history')
    assert.equal((await get('history_usage')).clips.length, 0)
    report.checks.push({ clearedAudio: true })
  } else if (testFocus) {
    const second = page.getByRole('textbox', { name: 'Second input' })
    await page.evaluate(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<button>Outside</button><div contenteditable="true"></div><input type="password"><textarea readonly>Locked</textarea>',
      )
    })
    const outside = page.getByRole('button', { name: 'Outside' })
    const password = page.locator('input[type=password]')
    const locked = page.locator('textarea[readonly]')
    const microphoneKey = (edge) => key('rightalt', mode === 'toggle' ? 'tap' : edge)
    const readClipboard = () => get('plugin:clipboard-manager|read_text').catch(() => null)
    const sandbox = process.env.USERNAME === 'WDAGUtilityAccount'
    if (sandbox) await get('plugin:clipboard-manager|write_text', {text: 'Saved clipboard fixture'})
    const originalClipboard = await readClipboard()
    if (sandbox) assert.equal(originalClipboard, 'Saved clipboard fixture')
    const listen = async (start, finish, name, blocked = false) => {
      const prior = await evidence()
      await start.focus()
      microphoneKey('down')
      await until(
        evidence,
        (state) => state.previews.slice(prior.previews.length).some((p) => p.current),
        name + ' recording',
      )
      await finish()
      microphoneKey('up')
      const final = await until(
        evidence,
        (state) => state.state === 'idle' && state.insertions.length > prior.insertions.length,
        name + ' output',
      )
      assert.equal(final.insertions.length, prior.insertions.length + 1)
      const result = final.insertions.at(-1)
      assert.equal(result.status, blocked ? 'failed' : 'inserted', JSON.stringify(result))
      assert.equal(result.charsInserted > 0, !blocked)
      assert.ok(final.transcripts.length > prior.transcripts.length)
      const transcript = final.transcripts.at(-1)
      if (!blocked) assert.equal(result.charsInserted, Array.from(transcript).length)
      report.checks.push({ name, mode, status: result.status })
      return transcript
    }
    const measure = async (field, expected) =>
      until(() => field.inputValue(), (value) => value === expected, 'Exact DOM output', 3000)
    if (mode === 'toggle' && sandbox) {
      key('rightalt', 'down')
      await until(evidence, (s) => s.state === 'preparing' || s.state === 'recording', 'Capture on key down', 580)
      await until(evidence, (s) => s.state === 'idle', 'Long hold cancelled', 3000)
      key('rightalt', 'up')
      assert.equal((await evidence()).insertions.length, 0)
      report.checks.push({downStartsCapture:true,longHoldCancelled:true})
    }
    const late = await listen(outside, () => first.click(), 'Focus after starting')
    const initial = await measure(first, late)
    if (sandbox) {
      await second.focus()
      key('leftcontrol','down')
      key('rightshift','down')
      key('v','tap')
      key('rightshift','up')
      key('leftcontrol','up')
      await measure(second, late)
      await second.fill('')
      report.checks.push({pasteLast:true})
    }
    const moved = await listen(first, () => second.focus(), 'Switch fields')
    await measure(second, moved)
    assert.equal(await first.inputValue(), initial)
    const rich = page.locator('[contenteditable]')
    const richText = await listen(second, () => rich.focus(), 'Switch to rich text editor')
    await until(() => rich.innerText(), (value) => value === richText, 'Rich text output', 3000)
    assert.equal(await second.inputValue(), moved)
    await first.fill('abcdef')
    const selected = await listen(
      first,
      () => first.evaluate((input) => input.setSelectionRange(0, 4, 'backward')),
      'Replace current selection',
    )
    const replaced = await measure(first, selected + 'ef')
    await listen(first, () => password.focus(), 'Password', true)
    assert.equal(await password.inputValue(), '')
    await listen(first, () => locked.focus(), 'Read only', true)
    assert.equal(await locked.inputValue(), 'Locked')
    const missedTranscript = await listen(first, () => outside.focus(), 'No editor at output', true)
    assert.equal(await first.inputValue(), replaced)
    await main.getByText(/未能完整写入当前输入框/).waitFor({ state: 'attached' })
    await capsule.getByRole('button', { name: /点击复制|Click to copy/ }).waitFor()
    assert.ok((await readClipboard()) === originalClipboard, 'Clipboard text was not restored')
    if (sandbox) {
      await capsule.getByRole('button', { name: /点击复制|Click to copy/ }).click()
      await until(readClipboard, (v) => v === missedTranscript, 'Copy action', 3000)
      await get('plugin:clipboard-manager|write_text', {text:originalClipboard})
    }
    report.checks.push({ copyOffered: true, clipboardUnchanged: true, copyVerified: sandbox })
    const prior = await evidence()
    await outside.focus()
    microphoneKey('down')
    await until(evidence, (state) => state.state === 'recording', 'Cancel test')
    await first.focus()
    key('escape', 'tap')
    if (mode === 'hold') key('rightalt', 'up')
    await until(evidence, (state) => state.state === 'idle', 'Cancel finished')
    await delay(650)
    assert.equal((await evidence()).insertions.length, prior.insertions.length)
    assert.equal(await first.inputValue(), replaced)
    report.checks.push({ cancelledWithoutPaste: true })

    // Start in Chrome, then end the same dictation in an owned Win32 EDIT control.
    const nativeTitle = 'Easy Type native target ' + Date.now()
    const nativeState = resolve(output, 'native-' + Date.now() + '.json')
    const nativeArgs = ['--title', nativeTitle, '--state', nativeState]
    const native = spawn('python', [helper, 'editor', nativeState, '--title', nativeTitle], {
      windowsHide: true,
    })
    try {
      const nativeText = async () =>
        readFile(nativeState, 'utf8').then((data) => JSON.parse(data).text, () => null)
      const prefix = await until(nativeText, Boolean, 'Native editor ready')
      await page.bringToFront()
      execFileSync('python', [helper, 'focus', 'browser', '--title', title, '--title-prefix'], {
        windowsHide: true,
      })
      await first.focus()
      const previous = await evidence()
      microphoneKey('down')
      await until(
        evidence,
        (state) => state.previews.slice(previous.previews.length).some((p) => p.current),
        'Cross-application recording',
      )
      execFileSync('python', [helper, 'focus', 'editor', ...nativeArgs], { windowsHide: true })
      execFileSync(
        'python',
        [helper, 'key', 'rightalt', mode === 'toggle' ? 'tap' : 'up', ...nativeArgs],
        { windowsHide: true },
      )
      const final = await until(
        evidence,
        (state) => state.state === 'idle' && state.insertions.length > previous.insertions.length,
        'Native output',
      )
      assert.equal(final.insertions.length, previous.insertions.length + 1)
      const inserted = final.insertions.at(-1)
      assert.equal(inserted.status, 'inserted')
      await until(
        nativeText,
        (value) => value === prefix + final.transcripts.at(-1),
        'Native text matches dictation',
      )
      assert.equal(await first.inputValue(), replaced)
      await delay(650)
      assert.ok((await readClipboard()) === originalClipboard, 'Clipboard text was not restored')
      report.checks.push({ switchedFromChromeToNative: true, clipboardRestored: true })
    } finally {
      native.kill()
    }
  } else if (exercise) {
    async function dictateOnce() {
      await first.fill('')
      const prior = await evidence()
      const began = Date.now()
      key('rightalt', 'tap')
      await until(
        evidence,
        (state) =>
          state.state === 'recording' &&
          state.previews.slice(prior.previews.length).some((preview) => preview.current),
        'Point-press live preview',
      )
      assert.equal(await first.inputValue(), '')
      await delay(
        Math.max(0, Number(process.env.EASY_TYPE_TEST_RECORD_MS || 7400) - (Date.now() - began)),
      )
      key('rightalt', 'tap')
      const final = await until(
        evidence,
        (state) =>
          state.state === 'idle' && state.insertions.length === prior.insertions.length + 1,
        'Point-press insertion',
        26000,
      )
      assert.equal(final.insertions.at(-1).status, 'inserted')
      const expected = final.insertions.at(-1).charsInserted
      const text = await until(
        () => first.inputValue(),
        (value) => Array.from(value).length === expected,
        'Complete Chrome DOM value',
        3000,
      ).catch(async (error) => {
        report.checks.push({ actualText: await first.inputValue(), expectedChars: expected })
        throw error
      })
      assert.equal(final.insertions.at(-1).charsInserted, Array.from(text).length)
      return {
        text,
        previews: final.previews.slice(prior.previews.length),
        warnings: final.warnings.slice(prior.warnings.length),
      }
    }
    if (exercise === 'pi-ai') {
      const calls = []
      let responseMode = 'success'
      let cancelled = false
      modelFixture = createServer(async (req, res) => {
        if (req.headers.authorization !== 'Bearer easytype-test-only') {
          res.writeHead(401, { 'content-type': 'application/json' })
          return res.end('{"error":{"message":"Fixture key missing"}}')
        }
        if (req.method === 'GET' && req.url === '/v1/models') {
          res.writeHead(200, { 'content-type': 'application/json' })
          return res.end('{"data":[{"id":"easytype-fixture-model"}]}')
        }
        if (req.url !== '/v1/chat/completions') {
          res.writeHead(404)
          return res.end()
        }
        const pieces = []
        for await (const piece of req) pieces.push(piece)
        calls.push(JSON.parse(Buffer.concat(pieces).toString()))
        if (responseMode === 'cancel') {
          res.on('close', () => {
            cancelled = !res.writableEnded
          })
          return
        }
        if (responseMode === 'error') {
          res.writeHead(401, { 'content-type': 'application/json' })
          return res.end('{"error":{"message":"Fixture rejected credentials"}}')
        }
        const event = (choice) =>
          'data: ' +
          JSON.stringify({
            id: 'fixture',
            object: 'chat.completion.chunk',
            created: 42,
            model: 'easytype-fixture-model',
            choices: [{ index: 0, ...choice }],
          }) +
          '\n\n'
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          event({
            delta: { role: 'assistant', content: '开饭时间，早上9点至下午5点。' },
            finish_reason: null,
          }),
        )
        res.end(event({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n')
      })
      await new Promise((resolve) => modelFixture.listen(0, '127.0.0.1', resolve))
      modelFixtureUrl = `http://127.0.0.1:${modelFixture.address().port}`
      const before = await dictateOnce()
      assert.equal(calls.length, 0)
      report.checks.push({ disabledMadeNoCompletion: true, text: before.text })
      const canonical = await get('save_dictation_model_key', {
        baseUrl: modelFixtureUrl,
        apiKey: 'easytype-test-only',
      })
      assert.equal(canonical, modelFixtureUrl + '/v1')
      assert.equal(await get('dictation_model_key_status', { baseUrl: canonical }), true)
      assert.equal(
        await get('dictation_model_key_status', { baseUrl: modelFixtureUrl + '/other/v1' }),
        false,
      )
      const ids = await get('list_dictation_models', { baseUrl: canonical })
      assert.deepEqual(ids, ['easytype-fixture-model'])
      await get('update_config', {
        config: {
          ...config,
          dictation_cleanup_enabled: true,
          dictation_cleanup_base_url: canonical,
          dictation_cleanup_model: ids[0],
        },
      })
      const polished = await dictateOnce()
      assert.equal(polished.text, '开饭时间，早上9点至下午5点。')
      assert.equal(calls.length, 1)
      assert.equal(calls[0].model, ids[0])
      assert.equal(calls[0].messages[0].role, 'system')
      assert.match(calls[0].messages[0].content, /EasyType 的语音听写整理器/)
      assert.match(calls[0].messages[1].content, /^<transcript>\n.+\n<\/transcript>$/s)
      const saved = await get('get_config')
      assert.ok(!JSON.stringify(saved).includes('easytype-test-only'))
      report.checks.push({
        configuredModel: ids[0],
        text: polished.text,
        keyBoundToAddress: true,
        localModelRunning: false,
        secretOutsideSettings: true,
      })

      responseMode = 'error'
      const fallback = await dictateOnce()
      assert.equal(calls.length, 2)
      assert.match(
        fallback.warnings.find((warning) => warning.code === 'dictation_cleanup_failed').details,
        /401|Fixture rejected credentials/,
      )
      assert.match(fallback.text, /时间早上9点至下午5点/)
      report.checks.push({ apiErrorKeptRawText: true, text: fallback.text })

      responseMode = 'cancel'
      await first.fill('')
      const previous = await evidence()
      key('rightalt', 'tap')
      await until(
        evidence,
        (state) => state.previews.slice(previous.previews.length).some((p) => p.current),
        'Cancel test recording',
      )
      await delay(3000)
      key('rightalt', 'tap')
      await until(
        () => calls.length,
        (count) => count === 3,
        'Pending pi-ai request',
      )
      key('escape', 'tap')
      await until(() => cancelled, Boolean, 'External request cancelled')
      assert.equal(await first.inputValue(), '')
      assert.equal((await evidence()).insertions.length, previous.insertions.length)
      report.checks.push({ pendingApiCancelledWithoutOutput: true })
    } else if (exercise === 'learning') {
      const rules = await get('get_correction_rules')
      originalRuleIds = new Set(rules.map((rule) => rule.id))
      assert.ok(
        !rules.some((rule) => /^Adam$/i.test(rule.pattern)),
        'Fixture requires an unused Adam correction',
      )
      const baseline = await dictateOnce()
      report.checks.push({ baseline })
      assert.match(baseline.text, /\bAdam\b/)
      await first.evaluate((input) => {
        const start = input.value.search(/\bAdam\b/)
        input.setSelectionRange(start, start + 4)
        input.addEventListener(
          'keydown',
          (event) => {
            window.fixtureCapsLock = event.getModifierState('CapsLock')
          },
          { once: true },
        )
      })
      key('shift', 'tap')
      const capsLock = await page.evaluate(() => window.fixtureCapsLock)
      assert.equal(typeof capsLock, 'boolean')
      if (!capsLock) key('shift', 'down')
      key('a', 'tap')
      if (!capsLock) key('shift', 'up')
      if (capsLock) key('shift', 'down')
      for (const ch of ['t', 'o', 'm']) key(ch, 'tap')
      if (capsLock) key('shift', 'up')
      assert.match(await first.inputValue(), /\bAtom\b/)
      const learned = await until(
        () => get('get_correction_rules'),
        (items) =>
          items.some(
            (rule) => rule.automatic && rule.pattern === 'Adam' && rule.replacement === 'Atom',
          ),
        'Automatic Adam-to-Atom rule',
        9000,
      )
      report.checks.push({ learned: learned.find((rule) => !originalRuleIds.has(rule.id)) })
      const corrected = await dictateOnce()
      report.checks.push({ corrected })
      assert.match(corrected.text, /\bAtom\b/)
      assert.ok(
        corrected.previews.some((preview) => /\bAtom\b/.test(preview.stable + preview.current)),
      )
      const second = page.getByRole('textbox', { name: 'Second input' })
      await second.focus()
      key('a', 'tap')
      await delay(950)
      assert.deepEqual(await get('get_correction_rules'), learned)
      report.checks.push({ focusChangeDidNotLearn: true })
    } else {
      throw new Error('Unknown desktop exercise')
    }
  } else if (repeats) {
    const latency = []
    const resources = []
    for (let run = 0; run <= repeats; run++) {
      await first.fill('')
      const prior = await evidence()
      key('rightalt', 'down')
      await until(evidence, (state) => state.state === 'recording', 'Benchmark capture started')
      const ready = performance.now()
      await until(
        evidence,
        (state) => state.previews.slice(prior.previews.length).some((preview) => preview.current),
        'Benchmark first preview',
      )
      await until(
        () => capsule.locator('div.whitespace-nowrap').allTextContents(),
        (texts) => texts.some((text) => text.trim()),
        'Benchmark first visible text',
      )
      const readyToVisibleMs = Math.round(performance.now() - ready)
      if ([1, 5, 10, 15, repeats].includes(run)) resources.push(processTreeMemory(app.pid))
      await delay(Math.max(0, 1900 - (performance.now() - ready)))
      const release = performance.now()
      key('rightalt', 'up')
      await until(() => first.inputValue(), Boolean, 'Benchmark text insertion')
      const releaseToTextMs = Math.round(performance.now() - release)
      const final = await until(
        evidence,
        (state) =>
          state.state === 'idle' && state.insertions.length === prior.insertions.length + 1,
        'Benchmark insertion completed',
      )
      const text = await first.inputValue()
      const insertion = final.insertions.at(-1)
      assert.equal(insertion.status, 'inserted')
      assert.equal(insertion.charsInserted, Array.from(text).length)
      latency.push({ readyToVisibleMs, releaseToTextMs, text })
    }
    const p95 = (values) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
    const warm = latency.slice(1)
    report.benchmark = {
      warmRuns: warm.length,
      cold: latency[0],
      warm,
      readyToVisibleP95Ms: p95(warm.map((run) => run.readyToVisibleMs)),
      releaseToTextP95Ms: p95(warm.map((run) => run.releaseToTextMs)),
      peakSampledPrivateMiB: Math.max(...resources.map((item) => item.privateMiB)),
      resources,
    }
    report.checks.push({ desktopBenchmark: true })
  } else {
    if (process.env.EASY_TYPE_TEST_FOCUS === '1') report.initialFocus = probeFocus()
    const start = performance.now()
    key('rightalt', 'down')
    await until(
      evidence,
      (state) => state.previews.some((preview) => preview.current),
      'Live preview',
    )
    assert.equal(await first.inputValue(), '')
    assert.ok(
      (await capsule.locator('div.whitespace-nowrap').allTextContents()).some((text) =>
        text.trim(),
      ),
    )
    const visiblePreviewMs = Math.round(performance.now() - start)
    await delay(Math.max(0, 7400 - (performance.now() - start)))
    const releaseAt = performance.now()
    key('rightalt', 'up')
    if (process.env.EASY_TYPE_TEST_FOCUS === '1') report.releaseFocus = probeFocus()
    await until(
      () => first.inputValue(),
      (value) => /时间早上9点至下午5点/.test(value),
      'Chrome dictation output',
    )
    const releaseToTextMs = Math.round(performance.now() - releaseAt)
    await until(
      evidence,
      (state) => state.state === 'idle' && state.insertions.length === 1,
      'Chrome insertion completed',
    )
    const text = await first.inputValue()
    assert.equal((await evidence()).insertions.length, 1)
    report.checks.push({
      text,
      visiblePreviewMs,
      releaseToTextMs,
      previews: (await evidence()).previews.length,
    })
  }
  report.passed = true
} catch (error) {
  report.error = error.stack || String(error)
} finally {
  execFileSync('python', [helper, 'release', 'all'], { windowsHide: true })
  if (get) {
    await get('abort_recording').catch(() => {})
    if (originalRuleIds) {
      const rules = await get('get_correction_rules')
      for (const rule of rules) {
        if (
          !originalRuleIds.has(rule.id) &&
          rule.automatic &&
          rule.pattern === 'Adam' &&
          rule.replacement === 'Atom'
        ) {
          await get('remove_correction_rule', { id: rule.id })
        }
      }
      report.rulesRestored =
        JSON.stringify(await get('get_correction_rules')) ===
        JSON.stringify(rules.filter((rule) => originalRuleIds.has(rule.id)))
    }
    report.evidence = await webview
      .contexts()
      .flatMap((context) => context.pages())
      .find((page) => page.url().includes('tauri.localhost') && !/#(capsule|ask)/.test(page.url()))
      ?.evaluate(() => window.dictationTest)
      .catch(() => null)
    if (original) {
      await get('update_config', { config: original })
      report.configRestored = JSON.stringify(await get('get_config')) === JSON.stringify(original)
    }
    if (modelFixtureUrl) {
      await get('remove_dictation_model_key', { baseUrl: modelFixtureUrl })
      report.fixtureCredentialRemoved = !(await get('dictation_model_key_status', {
        baseUrl: modelFixtureUrl,
      }))
    }
  }
  modelFixture?.closeAllConnections()
  modelFixture?.close()
  await ownedBrowser?.close()
  await webview?.close()
  app.kill()
  await writeFile(resolve(output, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n')
}
console.log(JSON.stringify({ passed: report.passed, checks: report.checks, error: report.error }))
if (!report.passed) process.exitCode = 1
