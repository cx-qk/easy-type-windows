import { useAppStore } from '../../stores/appStore'
import { LocalModelsPane } from '../LocalModelsPane'
import { useEffect, useState } from 'react'
import { previouslySelectedMicrophone } from '../../lib/microphone'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { NativeSelect } from '@/components/ui/native-select'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'

export function LocalSpeechPane() {
  const config = useAppStore((s) => s.config),
    update = useAppStore((s) => s.updateConfig)
  const microphone = config.microphone_device ??
    previouslySelectedMicrophone() ?? { id: '', label: '' }
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const pipelineState = useAppStore((s) => s.pipelineState)
  useEffect(() => {
    let active = true
    const media = navigator.mediaDevices
    const refresh = () => {
      void media
        ?.enumerateDevices()
        .then((items) => {
          if (active)
            setDevices(
              items.filter(
                (d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default',
              ),
            )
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
                value={microphone.id}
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
                <option value="">系统默认麦克风</option>
                {microphone.id && !devices.some((device) => device.deviceId === microphone.id) ? (
                  <option value={microphone.id}>{microphone.label || '已选麦克风'}</option>
                ) : null}
                {devices.map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `麦克风 ${index + 1}`}
                  </option>
                ))}
              </NativeSelect>
            </Field>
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
