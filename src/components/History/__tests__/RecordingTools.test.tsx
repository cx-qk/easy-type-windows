import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { RecordingTools, UsageSummary } from '../RecordingTools'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('computes a rate and nonnegative saved time from the stored duration', () => {
  const { rerender } = render(<UsageSummary usage={{ words: 240, duration: 120000, clips: [] }} />)
  expect(screen.getByText('120 字/分')).toBeDefined()
  expect(screen.getByText('4 分钟')).toBeDefined()
  rerender(<UsageSummary usage={{ words: 0, duration: 0, clips: [] }} />)
  expect(screen.getByText('0 字/分')).toBeDefined()
  expect(screen.getByText('0 秒')).toBeDefined()
})

it('loads only the chosen recording and releases the playback URL on removal', async () => {
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:recording', revokeObjectURL })
  vi.mocked(invoke).mockResolvedValueOnce(new ArrayBuffer(64))
  const { container, unmount } = render(<RecordingTools id={7} />)
  expect(invoke).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('回放'))
  await screen.findByText('下载 WAV')
  expect(invoke).toHaveBeenCalledWith('history_audio', { id: 7 })
  expect(container.querySelector('audio')?.getAttribute('src')).toBe('blob:recording')
  unmount()
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:recording')
})

it('shows the retry transcript separately without overwriting the history entry', async () => {
  vi.mocked(invoke).mockResolvedValueOnce('新的识别结果')
  render(<RecordingTools id={9} />)
  fireEvent.click(screen.getByText('重新识别'))
  await screen.findByText('新的识别结果')
  expect(invoke).toHaveBeenCalledExactlyOnceWith('retry_recording', { id: 9 })
})
