import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { LocalModelsPane } from '../LocalModelsPane'
import { LocalPolishPane } from '../Settings/LocalPolishPane'
import { useAppStore } from '../../stores/appStore'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const unprepared = {
  speech: { phase: 'unprepared' },
  polish: { phase: 'unprepared' },
  modelDirectory: '/local/models',
  llamaRunning: false,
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
  it('prepares both models through the native host without any credentials form', async () => {
    render(<LocalModelsPane />)
    const button = await screen.findByRole('button', { name: '准备全部模型' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('prepare_local_models', undefined))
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
    fireEvent.click(screen.getAllByRole('button', { name: '下载 / 重试' })[0])
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('prepare_local_models', { component: 'speech' }),
    )
  })
  it('keeps model paths literal when importing an existing GGUF', async () => {
    render(<LocalModelsPane showDetails />)
    await screen.findByText('/local/models')
    const path = 'C:\\模型文件\\LFM 2.5.gguf'
    fireEvent.change(screen.getByLabelText('GGUF 文件完整路径'), { target: { value: path } })
    fireEvent.click(screen.getAllByRole('button', { name: '校验并导入' })[0])
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('import_local_polish_model', { path }))
  })
  it('keeps speech readiness, installed components, and the data directory in one card', async () => {
    vi.mocked(invoke).mockResolvedValue({
      ...unprepared,
      speech: { phase: 'standby' },
      speechComponents: { engine: true, sensevoice: true, vad: true },
    })
    render(<LocalModelsPane speechOnly showDetails />)
    const card = within(screen.getByRole('region', { name: '本地语音组件' }))
    expect(await card.findAllByText('已安装')).toHaveLength(3)
    expect(card.getByText('已就绪')).toBeInTheDocument()
    expect(card.getByText('/local/models')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /准备|取消/ })).toBeNull()
    expect(screen.queryByText(/导入/)).toBeNull()
    fireEvent.click(card.getByRole('button', { name: '打开数据目录' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('open_desktop_data_directory', undefined))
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
  it('lets the user choose raw transcription without changing the local providers', async () => {
    render(<LocalPolishPane />)
    fireEvent.click(screen.getByRole('checkbox', { name: '自动整理文字' }))
    expect(useAppStore.getState().config.polish_enabled).toBe(false)
    expect(useAppStore.getState().config.stt_provider).toBe('dsh-local')
    expect(useAppStore.getState().config.llm_provider).toBe('lfm-local')
  })
})
