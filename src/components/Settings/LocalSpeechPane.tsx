import { useAppStore } from '../../stores/appStore'
import { LocalModelsPane } from '../LocalModelsPane'
import { useEffect, useState } from 'react'
import { previouslySelectedMicrophone } from '../../lib/microphone'
import { DictationModelSettings } from './DictationModelSettings'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { NativeSelect } from '@/components/ui/native-select'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Checkbox } from '@/components/ui/checkbox'
export function LocalSpeechPane() {
  const config = useAppStore((s) => s.config),
    update = useAppStore((s) => s.updateConfig)
  const microphone = config.microphone_device ??
    previouslySelectedMicrophone() ?? { id: '', label: '' }
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const pipelineState = useAppStore((s) => s.pipelineState)
  const dictationOnly = useAppStore((s) => s.platformCapabilities?.os === 'windows')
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
      <LocalModelsPane speechOnly={dictationOnly} showDetails />
      {dictationOnly && (
        <Card>
          <CardHeader>
            <CardTitle>转写后处理</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FieldGroup className="gap-4">
              <Field orientation="horizontal">
                <Checkbox
                  id="dictation-cleanup"
                  checked={config.dictation_cleanup_enabled}
                  onCheckedChange={(checked) =>
                    update({ dictation_cleanup_enabled: checked === true })
                  }
                />
                <div>
                  <FieldLabel htmlFor="dictation-cleanup">听写整理</FieldLabel>
                  <FieldDescription>去口头词，处理自我修正。</FieldDescription>
                </div>
              </Field>
              <Field orientation="horizontal">
                <Checkbox
                  id="dictation-dictionary"
                  checked={config.dictation_conversion_enabled}
                  onCheckedChange={(checked) =>
                    update({ dictation_conversion_enabled: checked === true })
                  }
                />
                <div>
                  <FieldLabel htmlFor="dictation-dictionary">智能词典</FieldLabel>
                  <FieldDescription>识别术语，从听写后的纠正中学词。</FieldDescription>
                </div>
              </Field>
            </FieldGroup>
            {(config.dictation_cleanup_enabled || config.dictation_conversion_enabled) && (
              <DictationModelSettings />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
