import { Mic, Square, X, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useAppStore } from '../../stores/appStore'
import { startRecording, stopRecording, abortRecording } from '../../lib/tauri'
import { LocalModelsPane } from '../LocalModelsPane'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { Alert, AlertDescription } from '@/components/ui/alert'
export function HomePage() {
  const config = useAppStore((s) => s.config),
    state = useAppStore((s) => s.pipelineState)
  const raw = useAppStore((s) => s.finalTranscript),
    polished = useAppStore((s) => s.polishedText)
  const insertResult = useAppStore((s) => s.lastInsertResult)
  const latestHistory = useAppStore((s) => s.history[0])
  const [error, setError] = useState('')
  const practiceInput = useRef<HTMLTextAreaElement>(null)
  const practicing = useRef(false)
  const action = async (fn: () => Promise<void>) => {
    try {
      setError('')
      await fn()
    } catch (error) {
      setError(String(error))
    }
  }
  const recording = state === 'recording',
    idle = state === 'idle'
  useEffect(() => {
    if (idle) practicing.current = false
  }, [idle])
  const failedHistory =
    idle &&
    !raw &&
    !polished &&
    (latestHistory?.output_status === 'failed' || latestHistory?.output_status === 'partial')
      ? latestHistory
      : undefined
  const result = polished || raw || failedHistory?.polished_text || failedHistory?.raw_text
  const incompleteOutput =
    idle &&
    (insertResult?.status === 'failed' ||
      insertResult?.status === 'partiallyInserted' ||
      !!failedHistory)
  const states: Record<string, string> = {
    preparing: '准备录音',
    recording: '正在聆听',
    transcribing: '正在识别',
    polishing: '正在整理',
    outputting: '正在输入',
  }
  return (
    <div className="mx-auto flex max-w-[900px] flex-col gap-5 p-5 sm:p-6 lg:px-8">
      <header className="rounded-2xl border border-border bg-sidebar px-6 py-7 sm:px-8">
        <h2 className="text-[clamp(1.6rem,4vw,2.3rem)] leading-tight font-semibold tracking-tight">
          开口说话，直接输入
        </h2>
        <p className="mt-2.5 max-w-[44ch] text-sm leading-6 text-muted-foreground">
          可以先说话，再点进输入框。识别完成后，文字会写到光标所在的位置。
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border pt-4 text-sm leading-6">
          <kbd className="rounded-md border border-border bg-card px-2 py-0.5 text-xs font-semibold text-foreground">
            {config.hotkey === 'RightAlt' ? '右 Alt' : config.hotkey}
          </kbd>
          <span className="text-muted-foreground">
            {config.hotkey_mode === 'toggle'
              ? '按一下开始说话，再按一下完成输入。'
              : '按住说话，松开完成输入。'}
          </span>
        </div>
      </header>
      <LocalModelsPane hideWhenReady />
      <Card>
        <CardHeader>
          <CardTitle>
            <h3 className="font-semibold">试用听写</h3>
          </CardTitle>
          <CardAction role="status" className="text-xs leading-6 text-muted-foreground">
            {idle ? '' : states[state] || '正在处理'}
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor="dictation-practice" className="sr-only">
              试用听写输入框
            </FieldLabel>
            <Textarea
              id="dictation-practice"
              ref={practiceInput}
              rows={2}
              placeholder="在这里试说一句…"
              className="min-h-24 resize-y bg-background/60"
            />
          </Field>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </CardContent>
        <CardFooter className="gap-2">
          <Button
            type="button"
            size="lg"
            variant={recording ? 'destructive' : 'default'}
            disabled={!idle && !recording}
            onMouseDown={(event) => {
              if (recording) event.preventDefault()
            }}
            onClick={(event) =>
              action(async () => {
                if (recording) {
                  if (practicing.current && document.activeElement === event.currentTarget) {
                    practiceInput.current?.focus()
                  }
                  practicing.current = false
                  await stopRecording()
                } else {
                  practiceInput.current?.focus()
                  practicing.current = true
                  await startRecording()
                }
              })
            }
          >
            {recording ? <Square data-icon="inline-start" /> : <Mic data-icon="inline-start" />}
            {recording ? '结束录音' : '开始录音'}
          </Button>
          {!idle && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                practicing.current = false
                void action(abortRecording)
              }}
            >
              <X data-icon="inline-start" />
              取消
            </Button>
          )}
        </CardFooter>
      </Card>
      {result && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>最近结果</h3>
            </CardTitle>
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => action(() => writeText(result))}>
                <Copy data-icon="inline-start" />
                复制
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {incompleteOutput && (
              <p className="text-[12px] text-text-secondary mt-2">
                未能完整写入当前输入框，可复制下方文字。
              </p>
            )}
            <p className="whitespace-pre-wrap text-[13px] mt-3 leading-6">{result}</p>
            {raw && polished && raw !== polished && (
              <details className="mt-3 text-[12px] text-text-secondary">
                <summary>识别原文</summary>
                <p className="whitespace-pre-wrap mt-2">{raw}</p>
              </details>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
