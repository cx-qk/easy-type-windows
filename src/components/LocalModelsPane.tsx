import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Download, Check, LoaderCircle, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import { Alert, AlertDescription } from '@/components/ui/alert'

interface ModelState {
  phase: string
  completedBytes?: number
  totalBytes?: number
  resource?: string
  message?: string
  step?: string
}
interface Status {
  speech: ModelState
  polish: ModelState
  modelDirectory: string
  llamaRunning: boolean
  speechProvider?: { name: string; downloadSources?: string[] }
  speechComponents?: { engine: boolean; sensevoice: boolean; vad: boolean } | null
}
const ready = (state?: ModelState) => state?.phase === 'ready' || state?.phase === 'standby'
const labels: Record<string, string> = {
  unprepared: '尚未下载',
  checking: '正在校验',
  downloading: '正在下载',
  loading: '正在加载',
  waking: '正在唤醒',
  ready: '已就绪',
  standby: '已就绪',
  failed: '准备失败',
  cancelled: '已取消',
  cancelling: '正在取消',
}
const mb = (bytes = 0) => `${(bytes / 1_000_000).toFixed(1)} MB`
export function LocalModelsPane({
  speechOnly = false,
  showDetails = false,
}: {
  speechOnly?: boolean
  showDetails?: boolean
}) {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [path, setPath] = useState('')
  const [downloadSource, setDownloadSource] = useState('')
  const refresh = useCallback(async () => {
    const next = await invoke<Status>('local_model_status')
    setStatus(next)
    setError('')
  }, [])
  useEffect(() => {
    let stopped = false,
      timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await invoke<Status>('local_model_status')
        if (!stopped) {
          setStatus(next)
          setError('')
        }
      } catch (error) {
        if (!stopped) setError(String(error))
      }
      if (!stopped) timer = setTimeout(poll, 2000)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
  const action = async (command: string, args?: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      await invoke(command, args)
      await refresh()
    } catch (error) {
      setError(String(error))
    } finally {
      setBusy(false)
    }
  }
  const states = speechOnly ? [status?.speech] : [status?.speech, status?.polish]
  const needsPreparation = (state?: ModelState) =>
    state && ['unprepared', 'failed', 'cancelled'].includes(state.phase)
  const preparing = states.some(
    (state) => state && ['downloading', 'loading'].includes(state.phase),
  )
  const sourceLabels: Record<string, string> = {
    'https://huggingface.co': 'Hugging Face',
    'https://hf-mirror.com': 'HF-Mirror（中国镜像）',
    'https://modelscope.cn': 'ModelScope（魔搭）',
  }
  const sources = status?.speechProvider?.downloadSources ?? []
  return (
    <div className="flex flex-col gap-3" aria-label={speechOnly ? '语音识别' : '本地模型'}>
      {(!showDetails || states.some(needsPreparation)) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!showDetails && (
            <div>
              <h2 className="text-base font-semibold">{speechOnly ? '语音识别' : '本地模型'}</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {speechOnly ? '在本机识别语音' : '首次下载完成后，断网也能识别和整理'}
              </p>
            </div>
          )}
          {states.some(needsPreparation) && (
            <Button
              disabled={busy || preparing}
              onClick={() =>
                action(
                  'prepare_local_models',
                  speechOnly
                    ? {
                        component: 'speech',
                        ...(sources.includes(downloadSource) ? { downloadSource } : {}),
                      }
                    : undefined,
                )
              }
            >
              <Download data-icon="inline-start" />
              {speechOnly
                ? status?.speech.phase === 'unprepared'
                  ? '下载并准备'
                  : '重新准备'
                : '准备全部模型'}
            </Button>
          )}
        </div>
      )}
      {showDetails && needsPreparation(status?.speech) && sources.length > 0 && (
        <label className="flex items-center justify-between gap-3 text-[13px]">
          模型下载源
          <NativeSelect
            value={sources.includes(downloadSource) ? downloadSource : ''}
            disabled={busy}
            onChange={(event) => setDownloadSource(event.target.value)}
            className="max-w-full"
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
      {(
        [
          [
            'speech',
            status?.speechProvider?.name ?? 'SenseVoiceSmall (INT8)',
            '语音识别',
            '约 241 MB',
          ],
          ['polish', 'LFM2.5 1.2B Instruct', '文字整理', '约 731 MB'],
        ] as const
      )
        .filter(([id]) => id === 'speech' || !speechOnly)
        .map(([id, name, role, size]) => {
          const state = status?.[id],
            isReady = ready(state),
            percent = state?.totalBytes
              ? Math.min(100, ((state.completedBytes || 0) / state.totalBytes) * 100)
              : 0
          const showSpeechDetails = showDetails && id === 'speech'
          const components = showSpeechDetails ? status?.speechComponents : null
          const title = showSpeechDetails ? '本地语音组件' : name
          return (
            <Card key={id} role="region" aria-label={title}>
              <CardHeader>
                <CardTitle>{title}</CardTitle>
                {(!showSpeechDetails || !components) && (
                  <CardDescription>
                    {showSpeechDetails ? name : role} · {size}
                  </CardDescription>
                )}
                <CardAction>
                  <Badge variant={isReady ? 'secondary' : 'outline'}>
                    {isReady ? (
                      <Check data-icon="inline-start" />
                    ) : state && !['unprepared', 'failed', 'cancelled'].includes(state.phase) ? (
                      <LoaderCircle data-icon="inline-start" className="animate-spin" />
                    ) : null}
                    {state ? labels[state.phase] || state.phase : '正在连接'}
                  </Badge>
                </CardAction>
              </CardHeader>
              {state?.totalBytes && state.phase === 'downloading' ? (
                <CardContent>
                  <Progress value={percent} aria-label="模型下载进度" />
                  <p className="text-[11px] text-text-tertiary mt-1">
                    {mb(state.completedBytes)} / {mb(state.totalBytes)}
                  </p>
                </CardContent>
              ) : null}
              {state?.message ? (
                <CardContent>
                  <Alert variant="destructive">
                    <AlertDescription>{state.message}</AlertDescription>
                  </Alert>
                </CardContent>
              ) : null}
              {!speechOnly && needsPreparation(state) && (
                <CardContent>
                  <Button
                    disabled={busy || !status}
                    variant="outline"
                    size="sm"
                    onClick={() => action('prepare_local_models', { component: id })}
                  >
                    下载 / 重试
                  </Button>
                </CardContent>
              )}
              {components && (
                <CardContent>
                  <dl className="divide-y divide-border border-t border-border">
                    {(
                      [
                        ['engine', 'sherpa-onnx', '识别引擎'],
                        ['sensevoice', name, `语音识别模型 · ${size}`],
                        ['vad', 'Silero VAD', '语音活动检测'],
                      ] as const
                    ).map(([key, componentName, description]) => (
                      <div key={key} className="flex items-center justify-between gap-3 py-2.5">
                        <dt className="min-w-0 text-[13px] font-medium">
                          {componentName}
                          <span className="mt-0.5 block text-[11px] font-normal text-text-secondary">
                            {description}
                          </span>
                        </dt>
                        <dd className="shrink-0">
                          <Badge variant={components[key] ? 'secondary' : 'outline'}>
                            {components[key] && (
                              <Check data-icon="inline-start" aria-hidden="true" />
                            )}
                            {components[key] ? '已安装' : '未安装'}
                          </Badge>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </CardContent>
              )}
              {showSpeechDetails && status?.modelDirectory && (
                <CardFooter className="flex-wrap justify-between gap-x-4 gap-y-2">
                  <p className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere] text-[11px] text-text-secondary">
                    {status.modelDirectory}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void action('open_desktop_data_directory')}
                  >
                    <FolderOpen data-icon="inline-start" aria-hidden="true" /> 打开数据目录
                  </Button>
                </CardFooter>
              )}
            </Card>
          )
        })}
      {(preparing || (!status && error)) && (
        <div className="flex items-center gap-3">
          {preparing && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !status}
              onClick={() => action('cancel_local_model_preparation')}
            >
              取消
            </Button>
          )}
          {!status && error && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void refresh().catch((error) => setError(String(error)))
              }}
            >
              刷新状态
            </Button>
          )}
        </div>
      )}
      {!speechOnly && (
        <details className="text-[12px] text-text-secondary">
          <summary className="cursor-pointer">导入已有的整理模型</summary>
          <label className="block mt-3" htmlFor="local-model-path">
            GGUF 文件完整路径
          </label>
          <div className="flex gap-2 mt-2">
            <Input
              id="local-model-path"
              value={path}
              onChange={(event) => setPath(event.target.value)}
              className="min-w-0 flex-1"
            />
            <Button
              variant="outline"
              disabled={busy || !path.trim()}
              onClick={() => action('import_local_polish_model', { path })}
            >
              校验并导入
            </Button>
          </div>
        </details>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
