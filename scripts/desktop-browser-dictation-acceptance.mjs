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
    OPENTYPELESS_ACCEPT_SYNTHETIC_HOTKEY_EVENTS: '1',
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
    history_enabled: false,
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
  await assert.rejects(async () => get('start_ask_flow'), /Only speech transcription is available/)
  await until(
    () => get('local_model_status'),
    (s) => ['standby', 'ready'].includes(s.speech.phase),
    'Cached offline ASR',
  )
  await main.evaluate(async () => {
    window.dictationTest = { state: 'idle', previews: [], insertions: [], errors: [], warnings: [] }
    for (const [event, field] of [
      ['pipeline:state', 'state'],
      ['dictation:preview', 'previews'],
      ['pipeline:insert_result', 'insertions'],
      ['pipeline:error', 'errors'],
      ['pipeline:warning', 'warnings'],
    ]) {
      await window.__TAURI_INTERNALS__.invoke('plugin:event|listen', {
        event,
        target: { kind: 'Any' },
        handler: window.__TAURI_INTERNALS__.transformCallback(({ payload }) => {
          if (field === 'state') window.dictationTest.state = payload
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
  if (exercise) {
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
    if (process.env.EASY_TYPE_TEST_FOCUS_CHANGE === '1') {
      await until(evidence, (state) => state.state === 'idle', 'Previous session finished')
      const initialCount = (await evidence()).previews.length
      await first.click()
      key('rightalt', 'down')
      await until(
        evidence,
        (state) => state.previews.slice(initialCount).some((preview) => preview.current),
        'Second live preview',
      )
      const second = page.getByRole('textbox', { name: 'Second input' })
      await second.focus()
      key('rightalt', 'up')
      await until(
        evidence,
        (state) => state.insertions.length === 2 && state.state === 'idle',
        'Changed input rejected',
      )
      assert.equal(await first.inputValue(), text)
      assert.equal(await second.inputValue(), '')
      assert.equal((await evidence()).insertions.at(-1).status, 'failed')
      report.checks.push({ changedInputRejected: true })

      await first.fill('abcdef')
      await first.evaluate((input) => input.setSelectionRange(0, 0))
      const prior = await evidence()
      key('rightalt', 'down')
      await until(
        evidence,
        (state) => state.previews.slice(prior.previews.length).some((preview) => preview.current),
        'Selection test live preview',
      )
      const selection = await first.evaluate((input) => {
        input.setSelectionRange(0, 4, 'backward')
        return [input.selectionStart, input.selectionEnd, input.selectionDirection]
      })
      key('rightalt', 'up')
      const after = await until(
        evidence,
        (state) =>
          state.insertions.length === prior.insertions.length + 1 && state.state === 'idle',
        'Changed selection rejected',
      )
      assert.equal(await first.inputValue(), 'abcdef')
      assert.deepEqual(
        await first.evaluate((input) => [
          input.selectionStart,
          input.selectionEnd,
          input.selectionDirection,
        ]),
        selection,
      )
      assert.equal(after.insertions.at(-1).status, 'failed')
      assert.equal(after.insertions.at(-1).charsInserted, 0)
      report.checks.push({ changedSelectionRejected: true, selection })
    }
  }
  report.passed = true
} catch (error) {
  report.error = String(error)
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
