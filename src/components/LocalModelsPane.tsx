import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Check, Download, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { NativeSelect } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import { Alert, AlertDescription } from '@/components/ui/alert'

interface Status {
  speech: {
    phase: string
    completedBytes?: number
    totalBytes?: number
    message?: string
  }
  modelDirectory: string
  speechProvider?: { name: string; downloadSources?: string[] }
  speechComponents?: { engine: boolean; sensevoice: boolean; vad: boolean }
}

const labels: Record<string, string> = {
  unprepared: '尚未下载',
  checking: '正在校验',
  downloading: '正在下载',
  waking: '正在唤醒',
  ready: '已就绪',
  standby: '已就绪',
  failed: '准备失败',
  cancelled: '已取消',
}
const sourceLabels: Record<string, string> = {
  'https://huggingface.co': 'Hugging Face',
  'https://hf-mirror.com': 'HF-Mirror（中国镜像）',
  'https://modelscope.cn': 'ModelScope（魔搭）',
}
const mb = (bytes = 0) => (bytes / 1_000_000).toFixed(1)

export function LocalModelsPane({
  showDetails = false,
  hideWhenReady = false,
}: {
  showDetails?: boolean
  hideWhenReady?: boolean
}) {
  const [status, setStatus] = useState<Status>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [downloadSource, setDownloadSource] = useState('')

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const next = await invoke<Status>('local_model_status')
        if (active) {
          setStatus(next)
          setError('')
        }
      } catch (cause) {
        if (active) setError(String(cause))
      }
      if (active) timer = setTimeout(poll, 2000)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])

  async function action(command: string, args?: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      await invoke(command, args)
      setStatus(await invoke<Status>('local_model_status'))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }

  const state = status?.speech
  const name = status?.speechProvider?.name ?? 'SenseVoiceSmall (INT8)'
  const ready = state?.phase === 'ready' || state?.phase === 'standby'
  const canPrepare = ['unprepared', 'failed', 'cancelled'].includes(state?.phase ?? '')
  const sources = status?.speechProvider?.downloadSources ?? []
  const title = showDetails ? '本地语音组件' : '语音识别'

  if (
    hideWhenReady &&
    !error &&
    (!state || ready || state.phase === 'checking' || state.phase === 'waking')
  ) {
    return null
  }

  return (
    <Card role="region" aria-label={title}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardAction>
          <Badge variant={ready ? 'secondary' : 'outline'}>
            {ready && <Check data-icon="inline-start" aria-hidden="true" />}
            {state ? labels[state.phase] || state.phase : '正在连接'}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {showDetails && status?.speechComponents ? (
          <dl className="divide-y divide-border border-y border-border">
            {(
              [
                ['engine', '识别引擎', 'sherpa-onnx'],
                ['sensevoice', '语音识别模型', name],
                ['vad', '语音活动检测', 'Silero VAD'],
              ] as const
            ).map(([key, label, detail]) => (
              <div key={key} className="flex items-center justify-between gap-3 py-2.5">
                <dt className="min-w-0 text-[13px]">
                  {label}
                  <span className="ml-2 text-xs text-muted-foreground">{detail}</span>
                </dt>
                <dd className="shrink-0">
                  <Badge variant={status.speechComponents?.[key] ? 'secondary' : 'outline'}>
                    {status.speechComponents?.[key] ? '已安装' : '未安装'}
                  </Badge>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">{name} · 在本机识别语音</p>
        )}
        {canPrepare && showDetails && sources.length > 0 && (
          <label className="flex items-center justify-between gap-3 text-sm">
            模型下载源
            <NativeSelect
              value={downloadSource}
              disabled={busy}
              onChange={(event) => setDownloadSource(event.target.value)}
            >
              <option value="">自动（推荐）</option>
              {sources.map((source) => (
                <option key={source} value={source}>
                  {sourceLabels[source] ?? source}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        {state?.phase === 'downloading' && state.totalBytes && (
          <div>
            <Progress
              value={Math.min(100, ((state.completedBytes ?? 0) / state.totalBytes) * 100)}
              aria-label="模型下载进度"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {mb(state.completedBytes)} / {mb(state.totalBytes)} MB
            </p>
          </div>
        )}
        {(error || state?.message) && (
          <Alert variant="destructive">
            <AlertDescription>{error || state?.message}</AlertDescription>
          </Alert>
        )}
        {(canPrepare ||
          state?.phase === 'downloading' ||
          (showDetails && status?.modelDirectory)) && (
          <div className="flex flex-wrap items-center gap-2">
            {canPrepare && (
              <Button
                disabled={busy}
                onClick={() =>
                  void action('prepare_local_models', {
                    component: 'speech',
                    ...(sources.includes(downloadSource) ? { downloadSource } : {}),
                  })
                }
              >
                <Download data-icon="inline-start" />{' '}
                {state?.phase === 'unprepared' ? '下载并准备' : '重新准备'}
              </Button>
            )}
            {state?.phase === 'downloading' && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void action('cancel_local_model_preparation')}
              >
                取消
              </Button>
            )}
            {showDetails && status?.modelDirectory && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void action('open_desktop_data_directory')}
              >
                <FolderOpen data-icon="inline-start" aria-hidden="true" /> 打开数据目录
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
