import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useAppStore, type HistoryEntry } from '../../../stores/appStore'
import { HomePage } from '../index'

vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: vi.fn() }))
vi.mock('../../LocalModelsPane', () => ({ LocalModelsPane: () => null }))

const historyEntry: HistoryEntry = {
  id: 1,
  created_at: '2026-11-24T12:00:00',
  context_profile_id: '',
  context_label: '',
  context_icon_key: '',
  context_family: 'general',
  browser_access_status: 'not_applicable',
  provider_kind: 'local',
  raw_text: '识别文字',
  polished_text: '完整的听写结果',
  language: 'zh',
  duration_ms: 1500,
  active_scene_id: null,
  active_scene_source: null,
  active_scene_name: null,
  active_scene_prompt_chars: null,
  active_scene_prompt_truncated: false,
  output_status: 'failed',
  output_error: null,
}

describe('HomePage dictation result recovery', () => {
  afterEach(cleanup)

  beforeEach(() => {
    useAppStore.getState().resetRecording()
    useAppStore.setState({ history: [], pipelineState: 'idle' })
    vi.mocked(writeText).mockReset().mockResolvedValue(undefined)
  })

  it('introduces voice input before the practice controls', () => {
    render(<HomePage />)
    const headings = screen.getAllByRole('heading')
    expect(headings[0]).toHaveTextContent('开口说话，直接输入')
    expect(headings[1]).toHaveTextContent('试用听写')
    expect(screen.getByRole('textbox', { name: '试用听写输入框' })).toBeInTheDocument()
  })

  it('keeps the latest incomplete result available to copy after restarting', async () => {
    useAppStore.setState({ history: [historyEntry] })
    render(<HomePage />)

    expect(screen.getByText('未能完整写入当前输入框，可复制下方文字。')).toBeInTheDocument()
    expect(screen.getByText(historyEntry.polished_text)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(historyEntry.polished_text))
  })

  it('offers the current failed result even with history disabled', () => {
    useAppStore.setState({
      finalTranscript: '本次录音',
      lastInsertResult: {
        status: 'failed',
        strategyUsed: 'windowsSendInput',
        charsInserted: 0,
        charsCopied: 0,
        warningCode: null,
        message: null,
      },
    })
    render(<HomePage />)

    expect(screen.getByText('未能完整写入当前输入框，可复制下方文字。')).toBeInTheDocument()
    expect(screen.getByText('本次录音')).toBeInTheDocument()
  })
})
