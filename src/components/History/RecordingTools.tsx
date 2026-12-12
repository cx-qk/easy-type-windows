import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { toast } from '../toast-service'

type Usage = { clips: number[]; words: number; duration: number }

export function useUsage(history: unknown) {
  const [usage, setUsage] = useState<Usage>()
  useEffect(() => {
    let active = true
    void invoke<Usage>('history_usage').then((next) => {
      if (active) setUsage(next)
    }).catch(() => {})
    return () => { active = false }
  }, [history])
  return usage
}

export function UsageSummary({ usage }: { usage: Usage }) {
  const minutes = usage.duration / 60000
  const rate = minutes > 0 ? Math.round(usage.words / minutes) : 0
  const saved = Math.max(0, usage.words / 40 - minutes)
  return (
    <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-muted-foreground" title="按有录音时长的历史计算。中日韩文字按字计，英文按词计。节省时间按每分钟手打 40 字估算。">
      {[
        ['听写字数', usage.words.toLocaleString()],
        ['平均语速', rate + ' 字/分'],
        ['预计节省', saved < 1 ? Math.round(saved * 60) + ' 秒' : Math.round(saved) + ' 分钟'],
      ].map(([name, value]) => (
        <div key={name} className="rounded-lg bg-muted/60 px-3 py-2">
          {name}<div className="mt-1 text-sm font-semibold tabular-nums text-foreground">{value}</div>
        </div>
      ))}
    </div>
  )
}

export function RecordingTools({ id }: { id: number }) {
  const [audio, setAudio] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    return () => { if (audio) URL.revokeObjectURL(audio) }
  }, [audio])

  async function run(action: 'play' | 'download' | 'retry') {
    setBusy(true)
    try {
      if (action === 'play') {
        const wav = await invoke<ArrayBuffer>('history_audio', { id })
        setAudio(URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })))
      } else if (action === 'download') {
        const path = await invoke<string>('download_recording', { id })
        toast.success('录音已保存到 ' + path)
      } else {
        setResult(await invoke<string>('retry_recording', { id }))
      }
    } catch (error) { toast.error(String(error)) }
    finally { setBusy(false) }
  }

  return <div className="mt-2 space-y-2 text-xs">
    <div className="flex flex-wrap gap-3 text-muted-foreground [&_button:hover]:text-foreground">
      {!audio && <button disabled={busy} onClick={() => void run('play')}>回放</button>}
      <button disabled={busy} onClick={() => void run('download')}>下载 WAV</button>
      <button disabled={busy} onClick={() => void run('retry')}>重新识别</button>
      {busy && <span role="status">处理中…</span>}
    </div>
    {audio && <audio controls autoPlay className="h-9 w-full" src={audio} />}
    {result && <div className="rounded-md bg-muted p-3">
      <div className="flex items-center justify-between text-muted-foreground">重新识别结果
        <button onClick={() => void writeText(result).then(() => toast.success('已复制'), () => toast.error('复制失败'))}>复制</button>
      </div>
      <p className="mt-1 whitespace-pre-wrap break-words leading-5">{result}</p>
    </div>}
  </div>
}
