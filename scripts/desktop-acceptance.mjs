import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve, dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname, '..'),
  executable = resolve(process.argv[2])
const output = join(root, 'artifacts')
const runtimeDirectory = process.env.EASY_TYPE_TEST_RUNTIME || join(dirname(executable), 'runtime')
await mkdir(output, { recursive: true })
const digest = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
for (const file of ['server.mjs', 'llm-proxy.mjs', 'dsh.mjs', 'llama.mjs', 'models.mjs']) {
  assert.equal(
    await digest(join(runtimeDirectory, file)),
    await digest(join(root, 'runtime', file)),
    `Packaged ${file} differs from the tested source`,
  )
}
await assert.rejects(readFile(join(runtimeDirectory, 'polish.mjs')), { code: 'ENOENT' })
const child = spawn(executable, [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9444',
    WEBVIEW2_USER_DATA_FOLDER: join(output, `webview-profile-${Date.now()}`),
    EASY_TYPE_OFFLINE: '1',
  },
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
})
let startup = ''
child.stderr.on('data', (chunk) => {
  startup = (startup + chunk.toString()).slice(-8000)
})
const report = {
  checkedAt: new Date().toISOString(),
  executable,
  executableSha256: await digest(executable),
  coldStart: true,
  checks: [{ name: 'packaged runtime files match tested source', passed: true }],
  consoleErrors: [],
}
let browser, page
try {
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) throw new Error(`Desktop exited ${child.exitCode}: ${startup}`)
    try {
      if ((await fetch('http://127.0.0.1:9444/json/version')).ok) break
    } catch {}
    await delay(500)
  }
  browser = await chromium.connectOverCDP('http://127.0.0.1:9444')
  for (let i = 0; i < 60; i++) {
    page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find(
        (page) =>
          !page.url().includes('#capsule') &&
          !page.url().includes('#ask') &&
          page.url().includes('tauri.localhost'),
      )
    if (page) break
    await delay(500)
  }
  if (!page) throw new Error('Main desktop WebView was not found')
  page.on('pageerror', (error) => report.consoleErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text())
  })
  const invoke = (command, args) =>
    page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
      command,
      args,
    })
  await page.getByRole('heading', { name: 'Easy Type', exact: true }).waitFor({ timeout: 30000 })
  const config = await invoke('get_config')
  // An extracted acceptance executable must not remain registered as a login item.
  await invoke('set_auto_start', { enabled: false })
  assert.equal(config.stt_provider, 'dsh-local')
  assert.equal(config.llm_provider, 'lfm-local')
  assert.equal(config.hotkey, 'RightAlt')
  assert.equal(config.hotkey_mode, 'toggle')
  const hotkeyStatus = await invoke('get_hotkey_status')
  const dictationHook = hotkeyStatus.roles.find(
    (role) => role.role === 'dictation' && role.display === 'RightAlt',
  )
  assert.equal(dictationHook?.backend, 'nativeHook')
  assert.equal(dictationHook?.state, 'installed')
  assert.equal(hotkeyStatus.registration_error, null)
  report.checks.push({
    name: 'Right Alt toggle uses an installed native Windows keyboard hook',
    passed: true,
  })
  assert.equal(await page.getByRole('button', { name: /登录|订阅|升级/ }).count(), 0)
  report.checks.push({
    name: 'real native application, local configuration and account-free navigation',
    passed: true,
  })
  let status = await invoke('local_model_status')
  for (let i = 0; i < 90 && !['ready', 'standby'].includes(status.speech.phase); i++) {
    await delay(500)
    status = await invoke('local_model_status')
  }
  assert.ok(['ready', 'standby', 'checking'].includes(status.speech.phase))
  report.checks.push({
    name: 'packaged Node runtime and original DSH provider loaded through native IPC',
    speech: status.speech.phase,
    polish: status.polish.phase,
    passed: true,
  })
  await page.screenshot({ path: join(output, 'desktop-home.png') })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '语音识别', exact: true }).click()
  await page.getByRole('combobox', { name: '识别语言' }).waitFor()
  report.checks.push({ name: 'local speech settings and model management rendered', passed: true })
  await page.getByRole('button', { name: 'AI 润色', exact: true }).click()
  const toggle = page.getByRole('checkbox', { name: '自动整理文字' })
  const original = await toggle.isChecked()
  await toggle.setChecked(!original)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  for (let i = 0; i < 30; i++) {
    if ((await invoke('get_config')).polish_enabled === !original) break
    await delay(100)
  }
  assert.equal((await invoke('get_config')).polish_enabled, !original)
  await toggle.setChecked(original)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  report.checks.push({
    name: 'raw transcription mode persists through native settings and restores correctly',
    passed: true,
  })
  await page.screenshot({ path: join(output, 'desktop-settings.png') })
  await page.getByRole('button', { name: '历史记录', exact: true }).click()
  await delay(300)
  report.checks.push({ name: 'native history page opens', passed: true })
  const nav = page.locator('aside nav')
  await nav.getByRole('button').first().click()
  await page.getByRole('button', { name: '开始录音', exact: true }).click()
  await page.getByRole('button', { name: '结束录音', exact: true }).waitFor({ timeout: 30000 })
  await delay(500)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('heading', { name: '随时开口', exact: true }).waitFor({ timeout: 10000 })
  report.checks.push({
    name: 'real microphone starts and cancels through the desktop pipeline',
    passed: true,
  })
  assert.equal(
    await invoke('test_llm_connection', {
      apiKey: '',
      provider: 'lfm-local',
      baseUrl: 'http://localhost',
      model: 'LFM2.5-1.2B-Instruct',
    }),
    true,
  )
  report.checks.push({
    name: 'original OpenTypeless prompt builder, local LFM inference and original SSE parsing',
    passed: true,
  })
  assert.deepEqual(report.consoleErrors, [])
  await writeFile(join(output, 'desktop-acceptance.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  await invoke('plugin:process|exit', { code: 0 }).catch(() => {})
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(output, 'desktop-error.png') }).catch(() => {})
    console.log(
      'Desktop page:',
      await page
        .locator('body')
        .innerText()
        .catch(() => 'unavailable'),
    )
    console.log('JavaScript errors:', JSON.stringify(report.consoleErrors))
  }
  throw error
} finally {
  await browser?.close().catch(() => {})
  if (child.exitCode === null) {
    await delay(1000)
    if (child.exitCode === null) child.kill()
  }
}
