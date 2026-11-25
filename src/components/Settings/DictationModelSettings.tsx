import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../stores/appStore'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription } from '@/components/ui/alert'

export function DictationModelSettings() {
  const { dictation_cleanup_base_url: baseUrl, dictation_cleanup_model: model } = useAppStore(
    (s) => s.config,
  )
  const update = useAppStore((s) => s.updateConfig)
  const [apiKey, setApiKey] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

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
        setApiKey('')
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
    <FieldGroup className="gap-3">
      <Separator />
      <FieldDescription>
        听写整理和智能词典共用这个接口，会发送本次转写和匹配所需的词典数据。
      </FieldDescription>
      <Field>
        <FieldLabel htmlFor="dictation-endpoint">模型接口地址</FieldLabel>
        <Input
          id="dictation-endpoint"
          type="url"
          value={baseUrl}
          disabled={busy}
          placeholder="https://api.example.com/v1"
          onChange={(event) => {
            setApiKey('')
            setModels([])
            setMessage('')
            setError('')
            update({ dictation_cleanup_base_url: event.target.value, dictation_cleanup_model: '' })
          }}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="dictation-key">API Key</FieldLabel>
        <Input
          id="dictation-key"
          type="password"
          value={apiKey}
          disabled={busy}
          autoComplete="off"
          placeholder={hasKey ? '此地址的密钥已保存' : '填写接口密钥'}
          onChange={(event) => setApiKey(event.target.value)}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !baseUrl.trim() || (!apiKey.trim() && !hasKey)}
          onClick={() => void loadModels()}
        >
          {busy ? '正在读取模型' : apiKey.trim() ? '保存密钥并读取模型' : '读取模型'}
        </Button>
        {hasKey && !apiKey.trim() && (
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
