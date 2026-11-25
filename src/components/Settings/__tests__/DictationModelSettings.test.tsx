import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../../stores/appStore'
import { DictationModelSettings } from '../DictationModelSettings'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

describe('dictation model settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.getState().updateConfig({
      dictation_cleanup_base_url: '',
      dictation_cleanup_model: '',
    })
  })

  it('connects an address and key, selects the only model, and keeps the key outside app config', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'save_dictation_model_key') return 'https://example.com/v1'
      if (command === 'list_dictation_models') return ['fixture-chat']
      return false
    })
    render(<DictationModelSettings />)
    fireEvent.click(screen.getByRole('button', { name: '自定义模型 API' }))
    fireEvent.change(screen.getByLabelText('模型接口地址'), {
      target: { value: 'https://example.com' },
    })
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'fixture-test-key' } })
    fireEvent.click(screen.getByRole('button', { name: '保存密钥并读取模型' }))
    await waitFor(() => expect(screen.getByLabelText('模型 ID')).toHaveValue('fixture-chat'))
    expect(invoke).toHaveBeenCalledWith('save_dictation_model_key', {
      baseUrl: 'https://example.com',
      apiKey: 'fixture-test-key',
    })
    expect(invoke).toHaveBeenCalledWith('list_dictation_models', {
      baseUrl: 'https://example.com/v1',
    })
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(JSON.stringify(useAppStore.getState().config)).not.toContain('fixture-test-key')
  })

  it('pre-fills the selected provider address and clears its draft key when the provider changes', async () => {
    vi.mocked(invoke).mockResolvedValue(false)
    render(<DictationModelSettings />)
    const provider = screen.getByRole('combobox', { name: '服务商' })
    fireEvent.change(provider, { target: { value: 'openai' } })
    expect(screen.getByLabelText('模型接口地址')).toHaveValue('https://api.openai.com/v1')
    expect(screen.getByLabelText('API 协议')).toHaveValue('OpenAI Chat Completions')
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'first-draft' } })
    fireEvent.change(screen.getByRole('combobox', { name: '服务商' }), {
      target: { value: 'deepseek' },
    })
    expect(screen.getByLabelText('模型接口地址')).toHaveValue('https://api.deepseek.com/v1')
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(invoke).not.toHaveBeenCalledWith('save_dictation_model_key', expect.anything())
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('dictation_model_key_status', {
        baseUrl: 'https://api.deepseek.com/v1',
      }),
    )
  })
})
