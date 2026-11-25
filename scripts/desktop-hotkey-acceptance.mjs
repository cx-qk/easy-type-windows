import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'

// Run with no other Easy Type instance. Uses an owned native editor, a file-backed
// microphone, and Win32 events through the app's existing synthetic-test opt-in.
// Never invokes the hotkey handler or the recording start/stop commands directly.
const executable = resolve(process.argv[2])
const output = resolve(process.argv[3] || 'artifacts/desktop-hotkey')
const fixture = resolve('artifacts/desktop-capture-release/official-chinese-fake-microphone.wav')
const helper = resolve('scripts/native-hotkey-fixture.py')
const port = 9447
await mkdir(output, { recursive: true })
await readFile(fixture)
const nativeState = join(output, `input-${Date.now()}.json`)
const editorTitle = `Easy Type acceptance input ${Date.now()}`
execFileSync('python', [helper, 'release', 'all'], { windowsHide: true })
const editor = spawn('python', [helper, 'editor', nativeState, '--title', editorTitle], {
  windowsHide: true,
  stdio: 'pipe',
})
const child = spawn(executable, [], {
  windowsHide: true,
  env: {
    ...process.env,
    OPENTYPELESS_ACCEPT_SYNTHETIC_HOTKEY_EVENTS: '1',
    EASY_TYPE_OFFLINE: '1',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
      `--remote-debugging-port=${port}`,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture="${fixture}%noloop"`,
    ].join(' '),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
const logs = []
const liveLog = join(output, 'desktop-live.log')
editor.stderr.on('data', (data) => logs.push(`Native editor: ${data}`))
child.stdout.on('data', (data) => {
  logs.push(data.toString())
  appendFileSync(liveLog, data)
})
child.stderr.on('data', (data) => {
  logs.push(data.toString())
  appendFileSync(liveLog, data)
})
const report = {
  checkedAt: new Date().toISOString(),
  executable,
  executableSha256: createHash('sha256')
    .update(await readFile(executable))
    .digest('hex'),
  scope:
    'Win32 injected keys, file-backed microphone and native editor output. Physical keyboard and live spoken audio remain separate checks.',
  checks: [],
  errors: [],
  passed: false,
  selection: process.env.EASY_TYPE_HOTKEY_CASE || 'all',
  polishEnabled: process.env.EASY_TYPE_TEST_POLISH === '1',
  nativeKeyEvents: [],
}
let browser, page, originalConfig, originalClipboard, invoke
let clipboardSaved = false
async function waitUntil(read, check, label, timeout = 15000) {
  const until = Date.now() + timeout
  let value
  do {
    value = await read()
    if (check(value)) return value
    await delay(70)
  } while (Date.now() < until)
  throw new Error(`${label}: ${JSON.stringify(value)}`)
}
const key = (name, edge = 'tap') => {
  const event = JSON.parse(
    execFileSync(
      'python',
      [helper, 'key', name, edge, '--title', editorTitle, '--state', nativeState],
      { windowsHide: true, encoding: 'utf8' },
    ),
  )
  report.nativeKeyEvents.push(event)
}
const input = async () => JSON.parse(await readFile(nativeState, 'utf8'))
const keyboardLog = async () => JSON.parse(await readFile(nativeState + '.keys.json', 'utf8'))
const focusEditor = () =>
  execFileSync(
    'python',
    [helper, 'focus', 'editor', '--title', editorTitle, '--state', nativeState],
    { windowsHide: true },
  )
const state = async () => page.evaluate(() => window.hotkeyEvidence.state)
const check = async (name, fn) => {
  if (
    process.env.EASY_TYPE_HOTKEY_CASE &&
    !process.env.EASY_TYPE_HOTKEY_CASE.split('|').some((part) => name.includes(part))
  )
    return
  try {
    focusEditor()
    await fn()
    report.checks.push({ name, passed: true })
  } catch (error) {
    report.checks.push({ name, passed: false, error: String(error) })
    execFileSync('python', [helper, 'release', 'all'], { windowsHide: true })
    await invoke?.('abort_recording').catch(() => {})
    await delay(200)
  }
}
try {
  await waitUntil(
    async () => {
      try {
        return await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 400 })
      } catch {
        return null
      }
    },
    (value) => (browser = value),
    'Desktop debugging endpoint',
  )
  page = await waitUntil(
    async () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find(
          (candidate) =>
            candidate.url().includes('tauri.localhost') && !/#(capsule|ask)/.test(candidate.url()),
        ),
    Boolean,
    'Main WebView',
  )
  await page.getByRole('heading', { name: 'Easy Type', exact: true }).waitFor()
  invoke = (command, args) =>
    page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
      command,
      args,
    })
  await page.evaluate(async () => {
    window.hotkeyEvidence = { state: 'idle', states: [], errors: [], transcripts: [], previews: [] }
    for (const name of ['pipeline:state', 'pipeline:error', 'stt:final', 'dictation:preview']) {
      await window.__TAURI_INTERNALS__.invoke('plugin:event|listen', {
        event: name,
        target: { kind: 'Any' },
        handler: window.__TAURI_INTERNALS__.transformCallback((event) => {
          const evidence = window.hotkeyEvidence
          if (name === 'pipeline:state') {
            evidence.state = event.payload
            evidence.states.push({ state: event.payload, at: performance.now() })
          } else if (name === 'stt:final') evidence.transcripts.push(event.payload)
          else if (name === 'dictation:preview')
            evidence.previews.push({ ...event.payload, at: performance.now() })
          else evidence.errors.push(event.payload)
        }),
      })
    }
  })
  page.on('pageerror', (error) => report.errors.push(String(error)))
  originalConfig = await invoke('get_config')
  originalClipboard = await invoke('plugin:clipboard-manager|read_text')
  assert.equal(typeof originalClipboard, 'string', 'Cannot preserve the current text clipboard')
  clipboardSaved = true
  const configured = structuredClone(originalConfig)
  Object.assign(configured, {
    hotkey: 'RightAlt',
    hotkey_mode: 'toggle',
    polish_enabled: report.polishEnabled,
    history_enabled: false,
    output_mode: 'keyboard',
    insertion_strategy: process.env.EASY_TYPE_TEST_INSERTION || 'auto',
  })
  Object.assign(configured.hotkeys, {
    dictation: { primary: 'RightAlt', modifiers: [] },
    dictationBindings: [{ primary: 'RightAlt', modifiers: [] }],
    dictationMode: 'toggle',
  })
  await invoke('update_config', { config: configured })
  await waitUntil(input, Boolean, 'Owned native editor')
  report.hotkeyStatus = await invoke('get_hotkey_status')
  await invoke('prepare_local_models', { component: 'speech' })
  await waitUntil(
    () => invoke('local_model_status'),
    (status) => ['ready', 'standby'].includes(status.speech.phase),
    'SenseVoice ready',
    60000,
  )
  execFileSync(
    'python',
    [helper, 'focus', 'editor', '--title', editorTitle, '--state', nativeState],
    { windowsHide: true },
  )
  // The application's foreground-context cache refreshes once per second.
  await delay(1400)
  await check('Idle Escape reaches the foreground editor', async () => {
    key('escape')
    await waitUntil(input, (value) => value.escapeCount === 1, 'Idle Escape pass-through')
  })
  await check('Left Alt does not start dictation', async () => {
    key('leftalt')
    await delay(250)
    assert.equal(await state(), 'idle')
    // A standalone left Alt normally enters Windows menu mode. Dismiss that
    // mode before testing text insertion into the editor in the next scenario.
    key('escape')
    await delay(100)
    assert.equal(report.nativeKeyEvents.at(-1).menuAfter, false)
  })
  await check(
    'Right Alt toggles recording without stealing editor focus and outputs Chinese into the original input',
    async () => {
      key('rightalt')
      await waitUntil(state, (value) => value === 'recording', 'Right Alt start')
      await delay(7500)
      key('rightalt')
      await waitUntil(state, (value) => value === 'idle', 'Right Alt stop and output', 30000)
      const raw = await page.evaluate(() => window.hotkeyEvidence.transcripts.at(-1))
      report.rawTranscript = raw
      assert.ok(
        typeof raw === 'string' && /时间早上9点至下午5点/.test(raw),
        `Fixture transcription: ${raw}`,
      )
      const result = await waitUntil(
        input,
        (value) =>
          report.polishEnabled
            ? /^Acceptance: 开饭时间(?:是)?早上9点(?:至|到)下午5点[。.]?$/.test(value.text)
            : value.text === `Acceptance: ${raw}`,
        'Native text output matches the complete transcript',
      )
      report.nativeOutput = result.text
    },
  )
  await check('Repeated right Alt down is ignored until a fresh press', async () => {
    key('rightalt', 'down')
    await waitUntil(state, (value) => value === 'recording', 'Start before repeat')
    key('rightalt', 'down')
    await delay(200)
    assert.equal(await state(), 'recording')
    key('rightalt', 'up')
    assert.equal(
      report.nativeKeyEvents.at(-1).altAfter,
      false,
      'Windows Alt state remains stuck after repeat/release',
    )
    await invoke('abort_recording')
  })
  await check(
    'Escape cancels a background recording without inserting or forwarding Escape to the editor',
    async () => {
      const before = await input()
      key('rightalt')
      await waitUntil(state, (value) => value === 'recording', 'Start before Escape')
      key('escape')
      await waitUntil(state, (value) => value === 'idle', 'Escape cancellation', 2500)
      await delay(250)
      assert.deepEqual(await input(), before)
    },
  )
  await check('A new right Alt recording starts after cancellation', async () => {
    key('rightalt')
    await waitUntil(state, (value) => value === 'recording', 'Restart after Escape')
    await invoke('abort_recording')
  })
  await check(
    'Changing shortcut settings during recording keeps Escape cancellation available',
    async () => {
      key('rightalt')
      await waitUntil(state, (value) => value === 'recording', 'Recording before shortcut refresh')
      const hold = structuredClone(configured)
      hold.hotkey_mode = 'hold'
      hold.hotkeys.dictationMode = 'hold'
      try {
        await invoke('update_config', { config: hold })
        key('escape')
        await waitUntil(state, (value) => value === 'idle', 'Escape after shortcut refresh')
      } finally {
        await invoke('update_config', { config: configured })
      }
    },
  )
  await check('Escape is returned to the foreground editor after cancellation', async () => {
    const before = await input()
    key('escape')
    await waitUntil(
      input,
      (value) => value.escapeCount === before.escapeCount + 1,
      'Escape release after idle',
    )
  })
  await check('Escape during microphone preparation also cancels late readiness', async () => {
    const before = await input()
    await page.evaluate(() => {
      window.savedGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async (...args) => {
        const stream = await window.savedGetUserMedia(...args)
        await new Promise((done) => setTimeout(done, 1200))
        return stream
      }
    })
    try {
      key('rightalt')
      await waitUntil(state, (value) => value === 'preparing', 'Microphone preparing')
      key('escape')
      await waitUntil(state, (value) => value === 'idle', 'Cancel preparation')
      await delay(1400)
      assert.equal(await state(), 'idle')
      assert.deepEqual(await input(), before)
    } finally {
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = window.savedGetUserMedia
      })
    }
  })
  await check('Right Alt hold mode starts on down and finishes on release', async () => {
    const before = await input()
    const hold = structuredClone(configured)
    hold.hotkey_mode = 'hold'
    hold.hotkeys.dictationMode = 'hold'
    await invoke('update_config', { config: hold })
    const baseline = await page.evaluate(() => window.hotkeyEvidence.previews.length)
    key('rightalt', 'down')
    await waitUntil(state, (value) => value === 'recording', 'Hold down')
    const firstPreview = await waitUntil(
      () =>
        page.evaluate(
          (from) => window.hotkeyEvidence.previews.slice(from).find((item) => item.current),
          baseline,
        ),
      Boolean,
      'Live transcript during capture',
      8000,
    )
    assert.equal((await input()).text, before.text)
    await delay(6000)
    key('rightalt', 'up')
    await waitUntil(state, (value) => value === 'idle', 'Hold release', 30000)
    const raw = await page.evaluate(() => window.hotkeyEvidence.transcripts.at(-1))
    assert.ok(/时间早上9点至下午5点/.test(raw), 'The full Mandarin fixture should reach the target')
    const after = await waitUntil(
      input,
      (value) => value.text === before.text + raw,
      'Hold mode output matches the complete transcript',
    )
    report.holdNativeOutput = after.text
    const updates = await page.evaluate(
      (from) => window.hotkeyEvidence.previews.slice(from),
      baseline,
    )
    assert.ok(
      new Set(updates.map((item) => item.current).filter(Boolean)).size > 1,
      'The current utterance was not revised',
    )
    report.holdPreview = { first: firstPreview, updates }
  })
  await check('Escape during transcription prevents late output', async () => {
    await invoke('update_config', { config: configured })
    const before = await input()
    await page.evaluate(() => {
      window.savedMessagePortPost = MessagePort.prototype.postMessage
      MessagePort.prototype.postMessage = function (message, ...args) {
        if (message === 'stop') {
          const port = this
          setTimeout(() => window.savedMessagePortPost.call(port, message, ...args), 1600)
          return
        }
        return window.savedMessagePortPost.call(this, message, ...args)
      }
    })
    try {
      key('rightalt')
      await waitUntil(state, (value) => value === 'recording', 'Recording before transcription')
      await delay(2000)
      key('rightalt')
      await waitUntil(state, (value) => value === 'transcribing', 'Transcription awaiting capture')
      key('escape')
      await waitUntil(state, (value) => value === 'idle', 'Escape during transcription')
      await delay(1900)
      assert.equal(await state(), 'idle')
      assert.deepEqual(await input(), before)
    } finally {
      await page.evaluate(() => {
        MessagePort.prototype.postMessage = window.savedMessagePortPost
      })
    }
  })
  await check(
    'Ctrl plus Right Alt stays an ordinary shortcut and never starts dictation',
    async () => {
      const before = await page.evaluate(() => window.hotkeyEvidence.states.length)
      const keyBefore = (await keyboardLog()).length
      try {
        key('control', 'down')
        key('rightalt', 'down')
        key('a')
        key('rightalt', 'up')
        key('control', 'up')
        await delay(300)
        const events = await page.evaluate(
          (start) => window.hotkeyEvidence.states.slice(start),
          before,
        )
        assert.ok(
          !events.some((event) => ['preparing', 'recording'].includes(event.state)),
          'An ordinary Ctrl+Alt shortcut was mistaken for voice input',
        )
        assert.equal(await state(), 'idle')
        const received = (await keyboardLog()).slice(keyBefore)
        assert.ok(
          received.some(
            (event) =>
              event.key === 0x41 &&
              [0x100, 0x104].includes(event.message) &&
              event.alt &&
              event.control,
          ),
          'The editor did not receive the complete Ctrl+Alt+A chord',
        )
        report.ctrlAltReceived = received
      } finally {
        execFileSync('python', [helper, 'release', 'control'], { windowsHide: true })
      }
    },
  )
  await check(
    'Right Alt followed by a normal shortcut cancels provisional capture and preserves Alt',
    async () => {
      const before = await input()
      const keyBefore = (await keyboardLog()).length
      key('rightalt', 'down')
      key('b')
      key('rightalt', 'up')
      await waitUntil(state, (value) => value === 'idle', 'Wrong-key cancellation')
      await delay(1500)
      assert.equal(await state(), 'idle', 'A cancelled shortcut started recording late')
      assert.deepEqual(await input(), before, 'An ordinary Alt chord inserted dictation text')
      const received = (await keyboardLog()).slice(keyBefore)
      assert.ok(
        received.some(
          (event) => event.key === 0x42 && [0x100, 0x104].includes(event.message) && event.alt,
        ),
        'The editor did not receive Alt+B',
      )
      assert.equal(report.nativeKeyEvents.at(-1).altAfter, false)
      report.altShortcutReceived = received
    },
  )
  await check('Shift and Right Alt remain ordinary modifiers in either press order', async () => {
    for (const order of [
      ['shift', 'rightalt'],
      ['rightalt', 'shift'],
    ]) {
      const keyBefore = (await keyboardLog()).length
      try {
        for (const name of order) key(name, 'down')
        key('b')
        for (const name of [...order].reverse()) key(name, 'up')
        await waitUntil(state, (value) => value === 'idle', 'Shift+Alt cancellation')
        await delay(200)
        const received = (await keyboardLog()).slice(keyBefore)
        assert.ok(
          received.some(
            (event) =>
              event.key === 0x42 &&
              [0x100, 0x104].includes(event.message) &&
              event.alt &&
              event.shift,
          ),
          `The editor lost Shift+Alt+B: ${order}`,
        )
      } finally {
        execFileSync('python', [helper, 'release', 'all'], { windowsHide: true })
      }
    }
  })
  await check(
    'Ordinary letters, space, backspace, copy and paste keys reach the input while idle',
    async () => {
      // The preceding unconfigured Alt/Shift chords belong to Windows and can
      // enter its normal menu mode, just like the separate left-Alt scenario.
      key('escape')
      await delay(100)
      const before = await page.evaluate(() => window.hotkeyEvidence.states.length)
      const keyBefore = (await keyboardLog()).length
      for (const name of ['a', 'space', 'b', 'backspace']) key(name)
      key('escape') // Finish/cancel any in-progress Chinese IME composition.
      await delay(100)
      const copyText = (await input()).text
      execFileSync(
        'python',
        [helper, 'select', 'all', '--title', editorTitle, '--state', nativeState],
        { windowsHide: true },
      )
      key('control', 'down')
      key('c')
      assert.equal(
        await invoke('plugin:clipboard-manager|read_text'),
        copyText,
        'Ctrl+C did not copy the selected fixture text',
      )
      key('v')
      key('control', 'up')
      await delay(200)
      const received = (await keyboardLog()).slice(keyBefore)
      for (const code of [0x41, 0x20, 0x42, 0x08, 0x43, 0x56]) {
        // Chinese IMEs deliver VK_PROCESSKEY to EDIT. Resolve its original key
        // from the scan code rather than treating IME processing as key loss.
        assert.ok(
          received.some((event) => event.physicalKey === code && event.message === 0x100),
          `Ordinary key ${code} was lost`,
        )
      }
      for (const code of [0x43, 0x56])
        assert.ok(
          received.some((event) => event.key === code && event.message === 0x100 && event.control),
          `Ctrl shortcut ${code} lost its modifier`,
        )
      const events = await page.evaluate(
        (start) => window.hotkeyEvidence.states.slice(start),
        before,
      )
      assert.ok(!events.some((event) => ['preparing', 'recording'].includes(event.state)))
      assert.equal(
        (await input()).text,
        copyText,
        'Ctrl+V did not preserve the copied fixture text',
      )
      report.ordinaryKeysReceived = received
    },
  )
  const evidence = await page.evaluate(() => window.hotkeyEvidence)
  report.timeline = evidence.states
  report.pipelineErrors = evidence.errors
  report.passed =
    report.checks.every((value) => value.passed) && !report.errors.length && !evidence.errors.length
} catch (error) {
  report.errors.push(String(error))
} finally {
  execFileSync('python', [helper, 'release', 'all'], { windowsHide: true })
  if (invoke) {
    await invoke('abort_recording').catch(() => {})
    if (originalConfig) {
      try {
        await invoke('update_config', { config: originalConfig })
        assert.deepEqual(await invoke('get_config'), originalConfig)
        report.configRestored = true
      } catch (error) {
        report.errors.push(`Configuration restore failed: ${String(error)}`)
        report.configRestored = false
      }
    }
    if (clipboardSaved) {
      try {
        await invoke('plugin:clipboard-manager|write_text', { text: originalClipboard })
        report.clipboardRestored =
          (await invoke('plugin:clipboard-manager|read_text')) === originalClipboard
      } catch (error) {
        report.errors.push(`Clipboard restore failed: ${String(error)}`)
        report.clipboardRestored = false
      }
    }
  }
  report.passed =
    report.passed &&
    report.configRestored === true &&
    report.clipboardRestored === true &&
    !report.errors.length
  await writeFile(join(output, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n')
  await writeFile(join(output, 'desktop.log'), logs.join(''))
  await browser?.close()
  child.kill()
  editor.kill()
}
console.log(
  JSON.stringify(
    {
      passed: report.passed,
      checks: report.checks,
      errors: report.errors,
      configRestored: report.configRestored,
    },
    null,
    2,
  ),
)
if (!report.passed) process.exitCode = 1
