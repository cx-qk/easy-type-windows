import { Toggle } from './shared/Toggle'
import { isWindowsPlatform, useAppStore } from '../../stores/appStore'
import { LocalModelsPane } from '../LocalModelsPane'
import { useEffect, useState } from 'react'
import {
  defaultMicrophoneId,
  listMicrophones,
  previouslySelectedMicrophone,
} from '../../lib/microphone'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { NativeSelect } from '@/components/ui/native-select'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'

export function LocalSpeechPane() {
  const config = useAppStore((s) => s.config),
    update = useAppStore((s) => s.updateConfig)
  const microphone = config.microphone_device ??
    previouslySelectedMicrophone() ?? { id: '', label: '' }
  const [{ defaultLabel, devices }, setInputs] = useState<
    Awaited<ReturnType<typeof listMicrophones>>
  >({ defaultLabel: '', devices: [] })
  const selectedId = microphone.id === defaultMicrophoneId ? '' : microphone.id
  const pipelineState = useAppStore((s) => s.pipelineState)
  useEffect(() => {
    let active = true
    const media = navigator.mediaDevices
    const refresh = () => {
      void listMicrophones()
        .then((inputs) => {
          if (active) setInputs(inputs)
        })
        .catch(() => {})
    }
    refresh()
    media?.addEventListener('devicechange', refresh)
    return () => {
      active = false
      media?.removeEventListener('devicechange', refresh)
    }
  }, [pipelineState])
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader>
          <CardTitle>音频输入</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="speech-microphone">麦克风</FieldLabel>
              <NativeSelect
                id="speech-microphone"
                aria-label="麦克风"
                value={selectedId}
                onChange={(event) => {
                  const id = event.target.value
                  const next = {
                    id,
                    label: devices.find((device) => device.deviceId === id)?.label || '',
                  }
                  update({ microphone_device: next })
                }}
                className="w-full"
              >
                <option value="">
                  {defaultLabel ? `自动检测（${defaultLabel}）` : '自动检测（系统默认）'}
                </option>
                {selectedId && !devices.some((device) => device.deviceId === selectedId) ? (
                  <option value={selectedId}>{microphone.label || '已选麦克风'}</option>
                ) : null}
                {devices.map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `麦克风 ${index + 1}`}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {isWindowsPlatform() && (
              <Field>
                <Toggle
                  label="提前录入 0.8 秒"
                  checked={config.microphone_pre_roll}
                  onChange={(microphone_pre_roll) => update({ microphone_pre_roll })}
                />
                <p className="text-sm text-muted-foreground">
                  开启后，Easy Type 运行时会持续使用麦克风。待机时只在内存中保留最近 0.8 秒的声音，按下快捷键后将这段声音一起送去听写。
                </p>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="speech-language">识别语言</FieldLabel>
              <NativeSelect
                id="speech-language"
                aria-label="识别语言"
                value={config.stt_language}
                onChange={(event) => update({ stt_language: event.target.value })}
                className="w-full"
              >
                {[
                  ['multi', '自动识别'],
                  ['zh', '中文'],
                  ['en', '英语'],
                  ['yue', '粤语'],
                  ['ja', '日语'],
                  ['ko', '韩语'],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
      <LocalModelsPane showDetails />
    </div>
  )
}
