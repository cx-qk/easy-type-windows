import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { LocalModelsPane } from '../LocalModelsPane'
import { DictationPolishPane } from '../Settings/DictationPolishPane'
import { useAppStore } from '../../stores/appStore'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const unprepared = {
  speech: { phase: 'unprepared' },

  modelDirectory: '/local/models',
}
beforeEach(() => {
  vi.mocked(invoke).mockReset()
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === 'local_model_status' ? unprepared : undefined,
  )
  useAppStore.setState(useAppStore.getInitialState())
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
describe('local model preparation and recovery', () => {
  it('prepares speech through the native host without any credentials form', async () => {
    render(<LocalModelsPane />)
    const button = await screen.findByRole('button', { name: '下载并准备' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('prepare_local_models', { component: 'speech' }),
    )
    expect(screen.queryByLabelText(/API/)).toBeNull()
  })
  it('shows a real failure and retries only the requested component', async () => {
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === 'local_model_status'
        ? { ...unprepared, speech: { phase: 'failed', message: 'Model checksum mismatch' } }
        : undefined,
    )
    render(<LocalModelsPane />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Model checksum mismatch')
    fireEvent.click(screen.getAllByRole('button', { name: '重新准备' })[0])
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('prepare_local_models', { component: 'speech' }),
    )
  })
  it('hides the homepage setup prompt when speech becomes ready', async () => {
    let status = unprepared
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'prepare_local_models') {
        status = { ...unprepared, speech: { phase: 'ready' } }
      }
      return command === 'local_model_status' ? status : undefined
    })
    render(<LocalModelsPane hideWhenReady />)
    const prepare = await screen.findByRole('button', { name: '下载并准备' })
    fireEvent.click(prepare)
    await waitFor(() => expect(screen.queryByRole('region', { name: '语音识别' })).toBeNull())
  })
  it('keeps speech readiness, installed components, and the data directory in one card', async () => {
    vi.mocked(invoke).mockResolvedValue({
      ...unprepared,
      speech: { phase: 'standby' },
      speechComponents: { engine: true, sensevoice: true, vad: true },
    })
    render(<LocalModelsPane showDetails />)
    const card = within(screen.getByRole('region', { name: '本地语音组件' }))
    expect(await card.findAllByText('已安装')).toHaveLength(3)
    expect(card.getByText('已就绪')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /准备|取消/ })).toBeNull()
    expect(screen.queryByText(/导入/)).toBeNull()
    fireEvent.click(card.getByRole('button', { name: '打开数据目录' }))
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('open_desktop_data_directory', undefined),
    )
  })
  it('stops polling when the settings pane closes', async () => {
    vi.useFakeTimers()
    const view = render(<LocalModelsPane />)
    await act(async () => {
      await Promise.resolve()
    })
    view.unmount()
    const count = vi.mocked(invoke).mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(vi.mocked(invoke).mock.calls.length).toBe(count)
  })
  it('switches on optional cleanup and keeps on-device recognition', async () => {
    render(<DictationPolishPane />)
    fireEvent.click(screen.getByRole('checkbox', { name: '听写整理' }))
    expect(useAppStore.getState().config.dictation_cleanup_enabled).toBe(true)
    expect(useAppStore.getState().config.stt_provider).toBe('sensevoice-local')
    expect(useAppStore.getState().config.llm_provider).toBe('')
  })
})
