import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../stores/appStore'
import { LLM_DEFAULT_CONFIG } from '../../lib/constants'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Alert, AlertDescription } from '@/components/ui/alert'

const providers = [
  ['openai', 'OpenAI'],
  ['deepseek', 'DeepSeek'],
  ['moonshot', 'Kimi'],
  ['qwen', '通义千问'],
  ['openrouter', 'OpenRouter'],
  ['siliconflow', '硅基流动'],
] as const

type Mode = 'provider' | 'custom'

export function DictationModelSettings() {
  const { dictation_cleanup_base_url: baseUrl, dictation_cleanup_model: model } = useAppStore(
    (s) => s.config,
  )
  const update = useAppStore((s) => s.updateConfig)
  const [keyDraft, setKeyDraft] = useState({ address: '', value: '' })
  const apiKey = keyDraft.address === baseUrl ? keyDraft.value : ''
  const [hasKey, setHasKey] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [chosenMode, setChosenMode] = useState<Mode>()
  const provider = providers.find(([id]) => LLM_DEFAULT_CONFIG[id].baseUrl === baseUrl)?.[0]
  const mode = chosenMode ?? (baseUrl && !provider ? 'custom' : 'provider')
  const waitingForProvider = mode === 'provider' && !provider

  function changeAddress(address: string) {
    if (address === baseUrl) return
    setKeyDraft({ address: '', value: '' })
    setHasKey(false)
    setModels([])
    setMessage('')
    setError('')
    update({ dictation_cleanup_base_url: address, dictation_cleanup_model: '' })
  }

  useEffect(() => {
    let active = true
    setHasKey(false)
    if (baseUrl.trim()) {
      invoke<boolean>('dictation_model_key_status', { baseUrl })
        .then((saved) => {
          if (active) setHasKey(saved)
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [baseUrl])

  async function loadModels() {
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const address = apiKey.trim()
        ? await invoke<string>('save_dictation_model_key', { baseUrl, apiKey })
        : baseUrl
      if (apiKey.trim()) {
        setKeyDraft({ address: '', value: '' })
        setHasKey(true)
        if (address !== baseUrl) update({ dictation_cleanup_base_url: address })
      }
      const ids = await invoke<string[]>('list_dictation_models', { baseUrl: address })
      setModels(ids)
      if (ids.length === 1 && !model.trim()) update({ dictation_cleanup_model: ids[0] })
      setMessage(
        ids.length ? `已读取 ${ids.length} 个模型，可选择后保存更改` : '未返回模型，可手填模型 ID',
      )
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }

  async function removeKey() {
    setBusy(true)
    setMessage('')
    setError('')
    try {
      await invoke('remove_dictation_model_key', { baseUrl })
      setHasKey(false)
      setModels([])
      setMessage('已清除这个地址的密钥')
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <FieldGroup className="gap-4">
      <div
        role="group"
        aria-label="模型配置方式"
        className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
      >
        {(
          [
            ['provider', '第三方模型服务商'],
            ['custom', '自定义模型 API'],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            type="button"
            variant={mode === value ? 'outline' : 'ghost'}
            size="sm"
            aria-pressed={mode === value}
            disabled={busy}
            className={mode === value ? 'bg-background shadow-xs' : ''}
            onClick={() => setChosenMode(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      <FieldDescription>
        听写整理和智能词典共用这个接口，会发送本次转写和匹配所需的词典数据。
      </FieldDescription>
      {mode === 'provider' && (
        <Field>
          <FieldLabel htmlFor="dictation-provider">服务商</FieldLabel>
          <NativeSelect
            id="dictation-provider"
            value={provider ?? ''}
            disabled={busy}
            className="w-full"
            onChange={(event) =>
              changeAddress(LLM_DEFAULT_CONFIG[event.target.value]?.baseUrl ?? '')
            }
          >
            <option value="">选择服务商</option>
            {providers.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="dictation-endpoint">模型接口地址</FieldLabel>
        <Input
          id="dictation-endpoint"
          type="url"
          value={waitingForProvider ? '' : baseUrl}
          disabled={busy}
          readOnly={mode === 'provider'}
          placeholder="https://api.example.com/v1"
          onChange={(event) => changeAddress(event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="dictation-protocol">API 协议</FieldLabel>
        <Input id="dictation-protocol" value="OpenAI Chat Completions" readOnly />
      </Field>
      <Field>
        <FieldLabel htmlFor="dictation-key">API Key</FieldLabel>
        <Input
          key={baseUrl}
          id="dictation-key"
          type="password"
          value={apiKey}
          disabled={busy || waitingForProvider}
          autoComplete="off"
          placeholder={hasKey && !waitingForProvider ? '此地址的密钥已保存' : '填写接口密钥'}
          onChange={(event) => setKeyDraft({ address: baseUrl, value: event.target.value })}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !baseUrl.trim() || waitingForProvider || (!apiKey.trim() && !hasKey)}
          onClick={() => void loadModels()}
        >
          {busy ? '正在读取模型' : apiKey.trim() ? '保存密钥并读取模型' : '读取模型'}
        </Button>
        {hasKey && !waitingForProvider && !apiKey.trim() && (
          <Button
            type="button"
            disabled={busy}
            variant="ghost"
            size="sm"
            onClick={() => void removeKey()}
          >
            清除此地址的密钥
          </Button>
        )}
      </div>
      {message && (
        <p role="status" className="text-xs text-muted-foreground">
          {message}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Field>
        <FieldLabel htmlFor="dictation-model">模型 ID</FieldLabel>
        <Input
          id="dictation-model"
          list="dictation-model-ids"
          value={model}
          disabled={busy}
          placeholder="选择或手填模型 ID"
          onChange={(event) => update({ dictation_cleanup_model: event.target.value })}
        />
      </Field>
      <datalist id="dictation-model-ids">
        {models.map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
    </FieldGroup>
  )
}
